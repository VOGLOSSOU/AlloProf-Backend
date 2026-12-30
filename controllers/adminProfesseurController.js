const { Op } = require('sequelize');
const {
  sequelize, User, Professeur, Specialite, Ville, Niveau, Assignation,
} = require('../models');
const { issueUserToken } = require('../services/tokenService');
const { assertActiveIds } = require('../services/referentielService');
const emailService = require('../services/emailService');
const { findUserWithProfile } = require('./authController');
const q = require('../utils/query');
const AppError = require('../utils/AppError');

// compteActive = le prof a choisi son mot de passe (invitation acceptee)
const userAvecActivation = () => ({
  ...q.user(),
  attributes: [...q.USER_PUBLIC, [sequelize.literal('`user`.`password_hash` IS NOT NULL'), 'compteActive']],
});

// Filtre "le prof est lie a cet element" sans tronquer la liste renvoyee
function lieA(table, colonne, id) {
  return sequelize.literal(
    `\`Professeur\`.\`user_id\` IN (SELECT professeur_id FROM ${table} WHERE ${colonne} = ${sequelize.escape(id)})`,
  );
}

async function assertReferentiels({ specialiteIds, villeIds, niveauIds }, professeur) {
  if (specialiteIds) await assertActiveIds(Specialite, specialiteIds, 'specialiteIds');
  if (villeIds) {
    // Les anciennes zones restent liées au profil, sans être proposées à l'ajout.
    const anciennes = professeur ? await professeur.getVilles({ attributes: ['id'] }) : [];
    const ajouts = villeIds.filter((id) => !anciennes.some((v) => v.id === id));
    if (ajouts.length) {
      const count = await Ville.count({ where: { id: ajouts, estActive: true, codeInsee: { [Op.ne]: null } } });
      if (count !== ajouts.length) throw AppError.badRequest('Sélectionnez des communes françaises actives');
    }
  }
  if (niveauIds) await assertActiveIds(Niveau, niveauIds, 'niveauIds');
}

// L'invitation part par email, et l'admin recoit aussi le lien (et un message pret
// a coller) pour l'envoyer par WhatsApp. Un echec d'email ne bloque pas la creation.
async function invitationPourAdmin(user, { token, expiresAt }) {
  const lien = emailService.invitationLink(token);
  let emailEnvoye = false;
  try {
    emailEnvoye = await emailService.sendInvitation(user, lien);
  } catch (err) {
    console.error(`[email] invitation du prof #${user.id} :`, err.message);
  }
  return {
    lien,
    expireLe: expiresAt,
    message: `Bonjour ${user.prenom}, votre compte professeur Trouve Un Prof a été créé. `
      + `Activez-le en choisissant votre mot de passe avec ce lien (valable 7 jours) : ${lien}`,
    emailEnvoye,
  };
}

async function list(req, res) {
  const {
    q: recherche, disponibilite, sexe, compteActive, villeId, specialiteId, niveauId, page, limit,
  } = req.query;

  const filtres = [
    villeId && lieA('professeur_villes', 'ville_id', villeId),
    specialiteId && lieA('professeur_specialites', 'specialite_id', specialiteId),
    niveauId && lieA('professeur_niveaux', 'niveau_id', niveauId),
  ].filter(Boolean);

  const like = recherche && { [Op.like]: `%${recherche}%` };

  // 1) ids tries et pagines (jointure 1-1 uniquement : le tri sur user.nom reste possible)
  // 2) details de ces profs. En une seule requete, Sequelize place la pagination dans une
  //    sous-requete a cause des relations N-N et ne peut plus trier sur user.nom.
  const page1 = await Professeur.findAndCountAll({
    where: { ...q.defined({ disponibilite, sexe }), ...(filtres.length && { [Op.and]: filtres }) },
    attributes: ['userId'],
    include: [{
      model: User,
      as: 'user',
      attributes: [],
      where: {
        ...(like && { [Op.or]: [{ nom: like }, { prenom: like }, { email: like }, { telephone: like }] }),
        ...(compteActive !== undefined && { passwordHash: compteActive ? { [Op.ne]: null } : null }),
      },
    }],
    order: [[{ model: User, as: 'user' }, 'nom', 'ASC'], [{ model: User, as: 'user' }, 'prenom', 'ASC']],
    ...q.paginate({ page, limit }),
  });

  const ids = page1.rows.map((row) => row.userId);
  const details = await Professeur.findAll({
    where: { userId: { [Op.in]: ids } },
    include: [userAvecActivation(), ...q.referentielsProf()],
  });
  const parId = new Map(details.map((prof) => [prof.userId, prof]));

  res.json(q.pageResponse({ rows: ids.map((id) => parId.get(id)), count: page1.count }, { page, limit }));
}

async function get(req, res) {
  const professeur = await Professeur.findByPk(req.params.id, {
    include: [
      userAvecActivation(),
      ...q.referentielsProf(),
      { model: Assignation, as: 'assignations', include: [q.demandeComplete(), q.creneaux()] },
    ],
    order: [[{ model: Assignation, as: 'assignations' }, 'dateDebut', 'DESC']],
  });
  if (!professeur) throw AppError.notFound('Professeur introuvable');
  res.json(professeur);
}

async function create(req, res) {
  const { specialiteIds, villeIds, niveauIds, bio, sexe, ...data } = req.body;
  await assertReferentiels(req.body);

  const { user, invitation } = await sequelize.transaction(async (transaction) => {
    const created = await User.create({ ...data, role: 'PROFESSEUR', passwordHash: null }, { transaction });
    const professeur = await Professeur.create({ userId: created.id, bio, sexe }, { transaction });
    await professeur.setSpecialites(specialiteIds, { transaction });
    await professeur.setVilles(villeIds, { transaction });
    await professeur.setNiveaux(niveauIds, { transaction });
    return { user: created, invitation: await issueUserToken(created.id, 'INVITATION', { transaction }) };
  });

  res.status(201).json({
    professeur: await findUserWithProfile(user.id),
    invitation: await invitationPourAdmin(user, invitation),
  });
}

async function update(req, res) {
  const professeur = await Professeur.findByPk(req.params.id, { include: [{ model: User, as: 'user' }] });
  if (!professeur) throw AppError.notFound('Professeur introuvable');

  const {
    nom, prenom, email, telephone, bio, sexe, disponibilite, specialiteIds, villeIds, niveauIds,
  } = req.body;
  await assertReferentiels(req.body, professeur);

  await sequelize.transaction(async (transaction) => {
    await professeur.user.update(q.defined({ nom, prenom, email, telephone }), { transaction });
    await professeur.update(q.defined({ bio, sexe, disponibilite }), { transaction });
    if (specialiteIds) await professeur.setSpecialites(specialiteIds, { transaction });
    if (villeIds) await professeur.setVilles(villeIds, { transaction });
    if (niveauIds) await professeur.setNiveaux(niveauIds, { transaction });
  });

  res.json(await findUserWithProfile(professeur.userId));
}

async function resendInvitation(req, res) {
  const user = await User.findOne({ where: { id: req.params.id, role: 'PROFESSEUR' } });
  if (!user) throw AppError.notFound('Professeur introuvable');
  if (user.passwordHash) throw AppError.conflict('Ce professeur a déjà activé son compte');

  const invitation = await issueUserToken(user.id, 'INVITATION');
  res.json({ invitation: await invitationPourAdmin(user, invitation) });
}

module.exports = { list, get, create, update, resendInvitation };
