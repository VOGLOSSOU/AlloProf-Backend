const { Op } = require('sequelize');
const { Seance, Assignation, CreneauHebdo, Demande } = require('../models');
const { modifierAssignation } = require('../services/modifierAssignation');
const { notify, notifyAdmins } = require('../services/notificationService');
const planning = require('../services/planningService');
const { today, maintenantHeure, timeToMinutes, formatDateFr } = require('../utils/dates');
const AppError = require('../utils/AppError');

function verifieFamille(a, user) {
  if (String(a.demande.clientId) !== String(user.id)) throw AppError.notFound();
  if (a.statut !== 'ACTIVE' || (a.dateFin && a.dateFin < today())) {
    throw AppError.conflict('Cette mission n’est pas active');
  }
}

async function prevenir(a, message, transaction, seanceId) {
  const notification = {
    type: 'PLANNING_MODIFIE', titre: seanceId ? 'Cours décalé par la famille' : 'Planning modifié par la famille',
    message: `Mission #${a.id} · ${message} (heure de Paris)`,
    data: { demandeId: a.demandeId, assignationId: a.id, seanceId },
  };
  await notify(a.professeurId, notification, { transaction });
  await notifyAdmins(notification, { transaction });
}

const duree = (c) => timeToMinutes(c.heureFin) - timeToMinutes(c.heureDebut);
const aVenir = (date, heure) => date > today() || (date === today() && heure > maintenantHeure());

async function modifierSemaine(req, res) {
  const { creneaux } = req.body;
  planning.assertNoInternalOverlap(creneaux);
  await modifierAssignation(req.params.id, async (a, transaction) => {
    verifieFamille(a, req.user);
    const anciens = await CreneauHebdo.findAll({ where: { assignationId: a.id }, transaction });
    const durees = (liste) => liste.map(duree).sort().join(',');
    if (durees(anciens) !== durees(creneaux)) {
      throw AppError.badRequest('Conservez le nombre et la durée des cours convenus avec le professeur');
    }
    await planning.assertNoProfConflict({
      professeurId: a.professeurId, dateDebut: [today(), a.dateDebut].sort().pop(),
      dateFin: a.dateFin, creneaux, excludeAssignationId: a.id,
    }, { transaction });
    await planning.replaceCreneaux(a, creneaux, { transaction });
    const jours = ['', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'];
    await prevenir(a, creneaux.map((c) =>
      `${jours[c.jourSemaine]} ${c.heureDebut.slice(0, 5)} – ${c.heureFin.slice(0, 5)}`).join(', '), transaction);
  });
  res.status(204).end();
}

async function decaler(req, res) {
  const { dateSeance, heureDebut } = req.body;
  const initial = await Seance.findByPk(req.params.id, {
    include: [{ model: Assignation, as: 'assignation', required: true,
      include: [{ model: Demande, as: 'demande', where: { clientId: req.user.id } }] }],
  });
  if (!initial) throw AppError.notFound();
  await modifierAssignation(initial.assignationId, async (a, transaction) => {
    verifieFamille(a, req.user);
    const s = await Seance.findOne({ where: { id: initial.id, assignationId: a.id }, transaction, lock: true });
    if (!s || s.statut !== 'PREVUE' || s.tentativesEchouees >= 5 || !aVenir(s.dateSeance, s.heureDebut)
      || s.dateSeance !== initial.dateSeance || s.heureDebut !== initial.heureDebut) {
      throw AppError.conflict('Seule une séance à venir et inchangée peut être décalée');
    }
    if (!aVenir(dateSeance, heureDebut) || dateSeance < a.dateDebut || (a.dateFin && dateSeance > a.dateFin)) {
      throw AppError.badRequest('Choisissez une date future dans la période de la mission');
    }
    if (dateSeance === s.dateSeance && heureDebut === s.heureDebut) throw AppError.badRequest('Choisissez un nouvel horaire');
    const fin = timeToMinutes(heureDebut) + duree(s);
    if (fin >= 1440) throw AppError.badRequest('Le cours doit finir avant minuit');
    const heureFin = `${String(Math.floor(fin / 60)).padStart(2, '0')}:${String(fin % 60).padStart(2, '0')}:00`;
    const jourSemaine = new Date(dateSeance).getUTCDay() || 7;
    const cible = { jourSemaine, heureDebut, heureFin };
    await planning.assertNoProfConflict({
      professeurId: a.professeurId, dateDebut: dateSeance, dateFin: dateSeance,
      creneaux: [cible], excludeAssignationId: a.id, excludeSeanceId: s.id,
    }, { transaction });
    const autres = await Seance.findAll({
      where: { dateSeance, id: { [Op.ne]: s.id } },
      include: [{ model: Assignation, as: 'assignation', where: { professeurId: a.professeurId, statut: 'ACTIVE' } }],
      transaction,
    });
    const habituels = await CreneauHebdo.findAll({ where: { assignationId: a.id, jourSemaine }, transaction });
    const origine = s.origine || `${s.dateSeance} ${s.heureDebut}`;
    const recouvre = (c) => c.heureDebut < heureFin && c.heureFin > heureDebut;
    if (autres.some((c) => (c.statut !== 'ANNULEE' && recouvre(c))
        || (c.assignationId === a.id && c.heureDebut === heureDebut))
      || habituels.some((c) => recouvre(c) && origine !== `${dateSeance} ${c.heureDebut}`)) {
      throw AppError.conflict('Ce créneau est déjà occupé');
    }
    const avant = `${formatDateFr(s.dateSeance)} à ${s.heureDebut.slice(0, 5)}`;
    await s.update({
      origine: origine === `${dateSeance} ${heureDebut}` ? null : origine,
      dateSeance, heureDebut, heureFin, codeSecret: null, codeGenereLe: null,
    }, { transaction });
    await prevenir(a, `Cours du ${avant} déplacé au ${formatDateFr(dateSeance)} à ${heureDebut.slice(0, 5)}`, transaction, s.id);
  });
  res.status(204).end();
}

module.exports = { modifierSemaine, decaler, verifieFamille };
