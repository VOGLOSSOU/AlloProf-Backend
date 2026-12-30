const { archiverTarif } = require('../services/tarifService');
const { Op } = require('sequelize');
const {
  sequelize, Assignation, CreneauHebdo, Demande, Professeur, User, Seance, Paiement,
} = require('../models');
const planning = require('../services/planningService');
const { recapMensuel } = require('../services/paiementService');
const { notify } = require('../services/notificationService');
const q = require('../utils/query');
const { today, formatDateFr } = require('../utils/dates');
const AppError = require('../utils/AppError');

const MOTIF_SUSPENSION = 'Assignation suspendue';
const MOTIF_FIN = 'Assignation terminée';

function findAssignation(id, { transaction } = {}) {
  return Assignation.findByPk(id, {
    include: [q.demandeComplete(), q.professeurAvecUser(), q.creneaux()],
    order: q.ORDRE_CRENEAUX,
    transaction,
  });
}

async function findOr404(id) {
  const assignation = await Assignation.findByPk(id, { include: [{ model: Demande, as: 'demande' }] });
  if (!assignation) throw AppError.notFound('Assignation introuvable');
  return assignation;
}

function notifierParties(assignation, notification, { transaction } = {}) {
  return notify(
    [assignation.professeurId, assignation.demande.clientId],
    { ...notification, data: { assignationId: assignation.id, demandeId: assignation.demandeId } },
    { transaction },
  );
}

async function create(req, res) {
  const { creneaux, ...data } = req.body;

  const demande = await Demande.findByPk(data.demandeId);
  if (!demande) throw AppError.notFound('Demande introuvable');
  if (!['EN_ATTENTE', 'EN_RECHERCHE', 'ASSIGNEE'].includes(demande.statut)) {
    throw AppError.conflict(`Impossible d'assigner une demande ${{ ANNULEE: 'annulée', REJETEE: 'refusée' }[demande.statut] ?? demande.statut.toLowerCase()}`);
  }
  const active = await Assignation.findOne({ where: { demandeId: demande.id, statut: 'ACTIVE' } });
  if (active) {
    throw AppError.conflict(`Cette demande a déjà une assignation active (#${active.id}) : terminez-la d'abord`);
  }

  const professeur = await Professeur.findByPk(data.professeurId, { include: [{ model: User, as: 'user' }] });
  if (!professeur) throw AppError.notFound('Professeur introuvable');
  if (professeur.user.statut !== 'ACTIF') throw AppError.conflict('Le compte de ce professeur est suspendu');
  if (professeur.disponibilite !== 'DISPONIBLE') throw AppError.conflict("Ce professeur est marqué indisponible");

  planning.assertNoInternalOverlap(creneaux);

  const id = await sequelize.transaction(async (transaction) => {
    await Professeur.findByPk(data.professeurId, { transaction, lock: true });
    await planning.assertNoProfConflict({ ...data, creneaux }, { transaction });

    const assignation = await Assignation.create(data, { transaction });
    assignation.creneaux = await CreneauHebdo.bulkCreate(
      creneaux.map((creneau) => ({ ...creneau, assignationId: assignation.id })),
      { transaction },
    );
    await planning.generateUpcoming(assignation, { transaction });
    await demande.update({ statut: 'ASSIGNEE', traiteePar: req.user.id }, { transaction });

    // Un message adapte a chacun : le client a trouve son prof, le prof a une nouvelle mission
    const lien = { assignationId: assignation.id, demandeId: demande.id };
    const debut = formatDateFr(assignation.dateDebut);
    await notify(demande.clientId, {
      type: 'NOUVELLE_ASSIGNATION',
      titre: 'Nous avons trouvé votre professeur',
      message: `Un professeur a été assigné à votre demande #${demande.id}. Début des cours le ${debut}.`,
      data: lien,
    }, { transaction });
    await notify(assignation.professeurId, {
      type: 'NOUVELLE_ASSIGNATION',
      titre: 'Nouvelle mission',
      message: `Une nouvelle mission vous a été confiée. Début des cours le ${debut}.`,
      data: lien,
    }, { transaction });
    return assignation.id;
  });

  res.status(201).json(await findAssignation(id));
}

async function list(req, res) {
  const {
    statut, professeurId, demandeId, page, limit,
  } = req.query;
  const result = await Assignation.findAndCountAll({
    where: {
      ...(statut && { statut }),
      ...(professeurId && { professeurId }),
      ...(demandeId && { demandeId }),
    },
    include: [q.demandeComplete(), q.professeurAvecUser()],
    order: [['createdAt', 'DESC']],
    distinct: true,
    ...q.paginate({ page, limit }),
  });
  res.json(q.pageResponse(result, { page, limit }));
}

async function get(req, res) {
  const assignation = await findAssignation(req.params.id);
  if (!assignation) throw AppError.notFound('Assignation introuvable');
  const paiements = await Paiement.findAll({
    where: { assignationId: assignation.id },
    order: [['annee', 'DESC'], ['mois', 'DESC'], ['createdAt', 'DESC']],
  });
  res.json({ ...assignation.toJSON(), paiements });
}

// Sérialiser les écritures de planning pour un même professeur avant toute lecture des créneaux.
async function modifierAssignation(id, operation) {
  const initial = await findOr404(id);
  return sequelize.transaction(async (transaction) => {
    await Professeur.findByPk(initial.professeurId, { transaction, lock: true });
    const assignation = await Assignation.findByPk(id, {
      include: [{ model: Demande, as: 'demande' }], transaction, lock: true,
    });
    if (!assignation) throw AppError.notFound('Assignation introuvable');
    return operation(assignation, transaction);
  });
}

async function update(req, res) {
  await modifierAssignation(req.params.id, async (assignation, transaction) => {
    if (assignation.statut === 'TERMINEE') throw AppError.conflict('Assignation terminée : modification impossible');

    const values = q.defined(req.body);
    if (values.dateFin && values.dateFin < assignation.dateDebut) {
      throw AppError.badRequest('La date de fin doit être après la date de début');
    }

    if (assignation.statut === 'ACTIVE' && 'dateFin' in values && assignation.dateFin
        && (!values.dateFin || values.dateFin > assignation.dateFin)) {
      const creneaux = await CreneauHebdo.findAll({ where: { assignationId: assignation.id }, transaction });
      await planning.assertNoProfConflict({
        professeurId: assignation.professeurId, dateDebut: assignation.dateDebut,
        dateFin: values.dateFin, creneaux, excludeAssignationId: assignation.id,
      }, { transaction });
    }
    await archiverTarif(assignation, values, transaction);
    await assignation.update(values, { transaction });
    if ('dateFin' in values) {
      if (values.dateFin) {
        await Seance.destroy({
          where: { assignationId: assignation.id, statut: 'PREVUE', codeSecret: null, dateSeance: { [Op.gt]: values.dateFin } },
          transaction,
        });
      }
      if (assignation.statut === 'ACTIVE') await planning.generateUpcoming(assignation, { transaction });
    }
  });

  res.json(await findAssignation(req.params.id));
}

async function changeStatut(req, res) {
  const { statut, relancerDemande } = req.body;
  await modifierAssignation(req.params.id, async (assignation, transaction) => {
    if (assignation.statut === statut) return;
    if (assignation.statut === 'TERMINEE') throw AppError.conflict('Une assignation terminée ne peut pas être réactivée');

    const seancesFutures = { assignationId: assignation.id, dateSeance: { [Op.gte]: today() } };

    if (statut === 'ACTIVE') {
      const autre = await Assignation.findOne({
        where: { demandeId: assignation.demandeId, statut: 'ACTIVE', id: { [Op.ne]: assignation.id } },
        transaction,
      });
      if (autre) throw AppError.conflict(`La demande a déjà une autre assignation active (#${autre.id})`);

      const creneaux = await CreneauHebdo.findAll({ where: { assignationId: assignation.id }, transaction });
      await planning.assertNoProfConflict({
        professeurId: assignation.professeurId,
        dateDebut: assignation.dateDebut,
        dateFin: assignation.dateFin,
        creneaux,
        excludeAssignationId: assignation.id,
      }, { transaction });

      await assignation.update({ statut }, { transaction });
      await Seance.update(
        { statut: 'PREVUE', motifAnnulation: null },
        { where: {
          ...seancesFutures, statut: 'ANNULEE', motifAnnulation: MOTIF_SUSPENSION,
          dateSeance: { [Op.gte]: today(), ...(assignation.dateFin && { [Op.lte]: assignation.dateFin }) },
        }, transaction },
      );
      assignation.creneaux = creneaux;
      await planning.generateUpcoming(assignation, { transaction });
    } else {
      const fin = statut === 'TERMINEE';
      const dateFin = [assignation.dateDebut, today()].sort().pop();
      await assignation.update({
        statut,
        ...(fin && (!assignation.dateFin || assignation.dateFin > dateFin) && { dateFin }),
      }, { transaction });
      await Seance.update(
        { statut: 'ANNULEE', motifAnnulation: fin ? MOTIF_FIN : MOTIF_SUSPENSION },
        { where: { ...seancesFutures, statut: 'PREVUE' }, transaction },
      );
      if (fin && relancerDemande) {
        await assignation.demande.update({ statut: 'EN_RECHERCHE' }, { transaction });
      }
    }

    const titres = { ACTIVE: 'Les cours reprennent', SUSPENDUE: 'Les cours sont suspendus', TERMINEE: 'Les cours sont terminés' };
    await notifierParties(assignation, {
      type: 'ASSIGNATION_STATUT',
      titre: titres[statut],
      message: `Cela concerne les cours de la demande #${assignation.demandeId}.`,
    }, { transaction });
  });

  res.json(await findAssignation(req.params.id));
}

async function replaceCreneaux(req, res) {
  await modifierAssignation(req.params.id, async (assignation, transaction) => {
    if (assignation.statut === 'TERMINEE') throw AppError.conflict('Assignation terminée : modification impossible');
    const { creneaux } = req.body;
    planning.assertNoInternalOverlap(creneaux);

    if (assignation.statut === 'ACTIVE') {
      await planning.assertNoProfConflict({
        professeurId: assignation.professeurId,
        dateDebut: assignation.dateDebut,
        dateFin: assignation.dateFin,
        creneaux,
        excludeAssignationId: assignation.id,
      }, { transaction });
    }
    if (assignation.statut === 'SUSPENDUE') {
      // Les anciens créneaux ne doivent pas réapparaître à la reprise.
      await Seance.destroy({ where: {
        assignationId: assignation.id, dateSeance: { [Op.gte]: today() },
        statut: 'ANNULEE', motifAnnulation: MOTIF_SUSPENSION,
      }, transaction });
    }
    await planning.replaceCreneaux(assignation, creneaux, { transaction });
    await notifierParties(assignation, {
      type: 'PLANNING_MODIFIE',
      titre: 'Planning modifié',
      message: `Le planning des cours de la demande #${assignation.demandeId} a été modifié.`,
    }, { transaction });
  });

  res.json(await findAssignation(req.params.id));
}

// Planifier un mois plus lointain a l'avance (le mois courant et le suivant sont automatiques)
async function genererSeances(req, res) {
  const total = await modifierAssignation(req.params.id, async (assignation, transaction) => {
    if (assignation.statut !== 'ACTIVE') throw AppError.conflict("L'assignation n'est pas active");
    return planning.generateSeances(assignation, req.body, { from: today(), transaction });
  });
  res.json({ seancesPlanifiees: total });
}

async function recap(req, res) {
  const assignation = await findOr404(req.params.id);
  res.json(await recapMensuel(assignation, req.query));
}

module.exports = {
  create, list, get, update, changeStatut, replaceCreneaux, genererSeances, recap,
};
