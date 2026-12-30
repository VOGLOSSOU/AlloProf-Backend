const { User, Notification } = require('../models');
const emailService = require('./emailService');

// Notifications doublees par un email. SEANCE_VALIDEE reste dans l'application
// seulement : un email a chaque cours, ce serait trop.
const TYPES_AVEC_EMAIL = new Set([
  'NOUVELLE_DEMANDE',
  'DEMANDE_ANNULEE',
  'SEANCE_BLOQUEE',
  'DEMANDE_STATUT',
  'NOUVELLE_ASSIGNATION',
  'ASSIGNATION_STATUT',
  'PLANNING_MODIFIE',
  'PAIEMENT_ENREGISTRE',
  'PAIEMENT_RECU',
]);

// Page du front ouverte par le bouton de l'email (memes liens que la cloche, voir docs/frontend/03)
function cheminNotification(type, role, data = {}) {
  if (role === 'ADMIN') {
    if (type === 'PLANNING_MODIFIE' && data.assignationId) return `/admin/assignations/${data.assignationId}?onglet=${data.seanceId ? 'seances' : 'planning'}`;
    if (type === 'SEANCE_BLOQUEE' && data.assignationId) return `/admin/assignations/${data.assignationId}`;
    if (data.demandeId) return `/admin/demandes/${data.demandeId}`;
    return '/admin';
  }
  if (role === 'PROFESSEUR') {
    if (type === 'PLANNING_MODIFIE' && data.seanceId) return '/prof/calendrier';
    if (type === 'PAIEMENT_RECU') return '/prof/paiements';
    return '/prof/missions';
  }
  if (type === 'PAIEMENT_ENREGISTRE') return '/client/paiements';
  if (data.demandeId) return `/client/demandes/${data.demandeId}`;
  return '/client';
}

// Envoi un par un (pas de rafale sur le SMTP). Une erreur d'envoi ne remonte jamais :
// la notification est deja enregistree, l'email n'est qu'un complement.
async function envoyerEmails(userIds, { type, titre, message, data }) {
  const users = await User.findAll({
    where: { id: userIds, statut: 'ACTIF' },
    attributes: ['id', 'email', 'prenom', 'role'],
  });
  for (const user of users) {
    try {
      await emailService.sendNotification(user, { titre, message, chemin: cheminNotification(type, user.role, data || {}) });
    } catch (err) {
      console.error(`[email] echec de l'envoi "${type}" a l'utilisateur #${user.id} :`, err.message);
    }
  }
}

// Lance les emails une fois les donnees enregistrees : apres le commit si on est
// dans une transaction (rien ne part si elle est annulee), sinon tout de suite.
function planifierEmails(userIds, notification, transaction) {
  if (!TYPES_AVEC_EMAIL.has(notification.type)) return;
  const lancer = () => {
    envoyerEmails(userIds, notification).catch((err) => console.error('[email]', err));
  };
  if (transaction) transaction.afterCommit(lancer);
  else setImmediate(lancer);
}

async function notify(userIds, { type, titre, message, data }, { transaction } = {}) {
  const ids = [...new Set([].concat(userIds).filter(Boolean))];
  if (!ids.length) return;
  await Notification.bulkCreate(
    ids.map((userId) => ({ userId, type, titre, message, data })),
    { transaction },
  );
  planifierEmails(ids, { type, titre, message, data }, transaction);
}

async function notifyAdmins(notification, { transaction } = {}) {
  const admins = await User.findAll({ where: { role: 'ADMIN', statut: 'ACTIF' }, attributes: ['id'], transaction });
  await notify(admins.map((admin) => admin.id), notification, { transaction });
}

module.exports = { notify, notifyAdmins, cheminNotification, TYPES_AVEC_EMAIL };
