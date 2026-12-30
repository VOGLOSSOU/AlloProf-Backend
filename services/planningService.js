const { Op } = require('sequelize');
const { Assignation, CreneauHebdo, Seance } = require('../models');
const {
  today, maintenantHeure, monthOf, addMonths, monthBounds, daysOfMonth, timeToMinutes,
} = require('../utils/dates');
const AppError = require('../utils/AppError');

const JOURS = ['', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const FIN_INDEFINIE = '9999-12-31';

function overlaps(a, b) {
  return a.jourSemaine === b.jourSemaine
    && timeToMinutes(a.heureDebut) < timeToMinutes(b.heureFin)
    && timeToMinutes(b.heureDebut) < timeToMinutes(a.heureFin);
}

function describe(creneau) {
  return `${JOURS[creneau.jourSemaine]} ${creneau.heureDebut.slice(0, 5)}-${creneau.heureFin.slice(0, 5)}`;
}

// Les creneaux d'un meme planning ne doivent pas se chevaucher
function assertNoInternalOverlap(creneaux) {
  for (let i = 0; i < creneaux.length; i += 1) {
    for (let j = i + 1; j < creneaux.length; j += 1) {
      if (overlaps(creneaux[i], creneaux[j])) {
        throw new AppError(
          400,
          `Créneaux qui se chevauchent : ${describe(creneaux[i])} et ${describe(creneaux[j])}`,
          undefined,
          'CONFLIT_PLANNING',
        );
      }
    }
  }
}

// Le prof ne peut pas avoir deux cours en meme temps sur des assignations actives
// dont les periodes se recouvrent
async function assertNoProfConflict({ professeurId, dateDebut, dateFin, creneaux, excludeAssignationId, excludeSeanceId }, { transaction } = {}) {
  const others = await Assignation.findAll({
    where: {
      professeurId,
      statut: 'ACTIVE',
      ...(excludeAssignationId && { id: { [Op.ne]: excludeAssignationId } }),
      dateDebut: { [Op.lte]: dateFin || FIN_INDEFINIE },
      [Op.or]: [{ dateFin: null }, { dateFin: { [Op.gte]: dateDebut } }],
    },
    include: [{ model: CreneauHebdo, as: 'creneaux' }],
    transaction,
  });

  for (const other of others) {
    for (const existing of other.creneaux) {
      const conflict = creneaux.find((creneau) => overlaps(creneau, existing));
      if (conflict) {
        throw new AppError(
          409,
          `Le professeur a déjà cours le ${describe(existing)} (assignation #${other.id})`,
          { assignationId: other.id, creneau: describe(conflict) },
          'CONFLIT_PLANNING',
        );
      }
    }
  }
  // Les exceptions ponctuelles ne figurent pas dans le planning hebdomadaire.
  const reports = await Seance.findAll({
    where: {
      origine: { [Op.ne]: null }, statut: 'PREVUE',
      dateSeance: { [Op.between]: [[today(), dateDebut].sort().pop(), dateFin || FIN_INDEFINIE] },
      ...(excludeSeanceId && { id: { [Op.ne]: excludeSeanceId } }),
    },
    include: [{ model: Assignation, as: 'assignation', where: { professeurId, statut: 'ACTIVE' } }],
    transaction,
  });
  for (const s of reports) {
    const cible = { jourSemaine: new Date(s.dateSeance).getUTCDay() || 7, heureDebut: s.heureDebut, heureFin: s.heureFin };
    if (creneaux.some((c) => overlaps(c, cible))) throw AppError.conflict('Un cours décalé occupe ce créneau');
  }
}

// Cree les seances d'un mois a partir des creneaux (idempotent : les seances
// existantes sont ignorees grace a l'index unique uq_seance).
// apresHeure : le jour `from`, ne cree que les seances qui commencent apres cette heure.
async function generateSeances(assignation, periode, { from, apresHeure, transaction } = {}) {
  if (assignation.statut !== 'ACTIVE') return 0;
  const creneaux = assignation.creneaux
    || await CreneauHebdo.findAll({ where: { assignationId: assignation.id }, transaction });
  const debut = [assignation.dateDebut, from].filter(Boolean).sort().pop();
  const fin = assignation.dateFin || FIN_INDEFINIE;

  const reports = await Seance.findAll({
    attributes: ['origine'], where: { assignationId: assignation.id, origine: { [Op.ne]: null } }, transaction,
  });
  const deplaces = new Set(reports.map((s) => s.origine));
  const rows = [];
  for (const day of daysOfMonth(periode)) {
    if (day.date < debut || day.date > fin) continue;
    for (const creneau of creneaux) {
      if (deplaces.has(`${day.date} ${creneau.heureDebut}`)) continue;
      const dejaCommencee = apresHeure && day.date === from && creneau.heureDebut <= apresHeure;
      if (creneau.jourSemaine === day.jourSemaine && !dejaCommencee) {
        rows.push({
          assignationId: assignation.id,
          dateSeance: day.date,
          heureDebut: creneau.heureDebut,
          heureFin: creneau.heureFin,
        });
      }
    }
  }

  if (rows.length) await Seance.bulkCreate(rows, { ignoreDuplicates: true, transaction });
  return rows.length;
}

// Mois courant + mois suivant : le prof et le client voient toujours la suite du calendrier
async function generateUpcoming(assignation, { apresHeure, transaction } = {}) {
  const current = monthOf(today());
  await generateSeances(assignation, current, { from: today(), apresHeure, transaction });
  await generateSeances(assignation, addMonths(current, 1), { transaction });
}

// Un report remplace une occurrence de la semaine type. Si le créneau change,
// déplacer aussi la réservation d'origine pour ne pas facturer deux cours.
function associerCreneaux(anciens, nouveaux) {
  const restants = [...nouveaux];
  const resultat = new Map();
  const duree = (c) => timeToMinutes(c.heureFin) - timeToMinutes(c.heureDebut);
  for (const identique of [true, false]) {
    for (const ancien of anciens) {
      const cle = `${ancien.jourSemaine} ${ancien.heureDebut}`;
      if (resultat.has(cle)) continue;
      const index = restants.findIndex((c) => duree(c) === duree(ancien)
        && (!identique || (c.jourSemaine === ancien.jourSemaine && c.heureDebut === ancien.heureDebut)));
      if (index >= 0) resultat.set(cle, restants.splice(index, 1)[0]);
    }
  }
  return resultat;
}

async function conserverExceptions(assignationId, creneaux, transaction) {
  const exceptions = await Seance.findAll({
    where: {
      assignationId,
      [Op.or]: [
        { origine: { [Op.gte]: today() } },
        { dateSeance: today(), codeSecret: { [Op.ne]: null } },
      ],
    },
    transaction, lock: true,
  });
  if (!exceptions.length) return;
  const anciens = await CreneauHebdo.findAll({ where: { assignationId }, transaction });
  const liens = associerCreneaux(anciens, creneaux);
  for (const s of exceptions) {
    const [jour, heure] = (s.origine || `${s.dateSeance} ${s.heureDebut}`).split(' ');
    const date = new Date(jour);
    const numero = date.getUTCDay() || 7;
    const cible = liens.get(`${numero} ${heure}`);
    if (!cible) continue;
    date.setUTCDate(date.getUTCDate() + cible.jourSemaine - numero);
    const nouvelle = `${date.toISOString().slice(0, 10)} ${cible.heureDebut}`;
    const origine = nouvelle === `${s.dateSeance} ${s.heureDebut}` ? null : nouvelle;
    if (s.origine !== origine) await s.update({ origine }, { transaction });
  }
}

// Remplace le planning type : les seances non commencees (a venir, y compris
// celles du jour dont l'heure n'est pas passee) sont supprimees puis recreees.
// Une seance dont le client a deja affiche le code est conservee.
async function replaceCreneaux(assignation, creneaux, { transaction } = {}) {
  await conserverExceptions(assignation.id, creneaux, transaction);
  await CreneauHebdo.destroy({ where: { assignationId: assignation.id }, transaction });
  const created = await CreneauHebdo.bulkCreate(
    creneaux.map((creneau) => ({ ...creneau, assignationId: assignation.id })),
    { transaction },
  );

  const jour = today();
  const heure = maintenantHeure();
  await Seance.destroy({
    where: {
      assignationId: assignation.id,
      statut: 'PREVUE',
      codeSecret: null,
      origine: null,
      [Op.or]: [
        { dateSeance: { [Op.gt]: jour } },
        { dateSeance: jour, heureDebut: { [Op.gt]: heure } },
      ],
    },
    transaction,
  });

  assignation.creneaux = created;
  await generateUpcoming(assignation, { apresHeure: heure, transaction });
  return created;
}

module.exports = {
  associerCreneaux,
  overlaps,
  assertNoInternalOverlap,
  assertNoProfConflict,
  generateSeances,
  generateUpcoming,
  replaceCreneaux,
  monthBounds,
};
