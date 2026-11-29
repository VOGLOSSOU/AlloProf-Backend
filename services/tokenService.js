const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { UserToken } = require('../models');
const AppError = require('../utils/AppError');

const TTL = {
  INVITATION: 7 * 24 * 60 * 60 * 1000,
  RESET_PASSWORD: 60 * 60 * 1000,
};

function jwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET manquant dans .env');
  return secret;
}

function signAccessToken(user) {
  return jwt.sign({ role: user.role }, jwtSecret(), {
    subject: String(user.id),
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  });
}

function verifyAccessToken(token) {
  return jwt.verify(token, jwtSecret());
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

// Cree un jeton a usage unique (invitation, reset...) et invalide les precedents du meme type.
// Retourne le jeton en clair : il n'est jamais stocke, seule son empreinte l'est.
async function issueUserToken(userId, type, { transaction } = {}) {
  await UserToken.destroy({ where: { userId, type, usedAt: null }, transaction });

  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + TTL[type]);
  await UserToken.create({ userId, type, tokenHash: hashToken(token), expiresAt }, { transaction });

  return { token, expiresAt };
}

// Verifie et consomme un jeton. Retourne l'id de l'utilisateur concerne.
async function consumeUserToken(token, type, { transaction } = {}) {
  const record = await UserToken.findOne({
    where: { tokenHash: hashToken(token), type },
    transaction,
    lock: transaction ? transaction.LOCK.UPDATE : undefined,
  });

  if (!record || record.usedAt || record.expiresAt < new Date()) {
    throw AppError.badRequest('Lien invalide ou expire');
  }

  await record.update({ usedAt: new Date() }, { transaction });
  return record.userId;
}

// ---------------------------------------------------------------------------
// Code de verification de l'email (6 chiffres, envoye a l'inscription)
// ---------------------------------------------------------------------------
const CODE_EMAIL = {
  TTL: 15 * 60 * 1000,
  MAX_TENTATIVES: 5,
  DELAI_RENVOI: 60 * 1000,
};

// Le code est court : on le lie a l'utilisateur dans l'empreinte pour que deux
// utilisateurs ayant le meme code n'aient pas la meme empreinte (index unique).
function hashCodeEmail(userId, code) {
  return hashToken(`verification-email:${userId}:${code}`);
}

// Secondes a attendre avant de pouvoir redemander un code (0 = possible tout de suite)
async function attenteRenvoiCodeEmail(userId) {
  const dernier = await UserToken.findOne({
    where: { userId, type: 'VERIFICATION_EMAIL' },
    order: [['createdAt', 'DESC']],
  });
  if (!dernier) return 0;
  const restant = dernier.createdAt.getTime() + CODE_EMAIL.DELAI_RENVOI - Date.now();
  return restant > 0 ? Math.ceil(restant / 1000) : 0;
}

// Cree un nouveau code (les anciens sont supprimes) et le retourne en clair pour l'envoi
async function issueEmailCode(userId, { transaction } = {}) {
  await UserToken.destroy({ where: { userId, type: 'VERIFICATION_EMAIL' }, transaction });
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  await UserToken.create({
    userId,
    type: 'VERIFICATION_EMAIL',
    tokenHash: hashCodeEmail(userId, code),
    expiresAt: new Date(Date.now() + CODE_EMAIL.TTL),
  }, { transaction });
  return code;
}

// Verifie le code. Retourne { ok: true } ou { ok: false, restantes }.
// Un echec est enregistre : l'appelant doit valider la transaction avant de lever l'erreur.
async function checkEmailCode(userId, code, { transaction } = {}) {
  const record = await UserToken.findOne({
    where: { userId, type: 'VERIFICATION_EMAIL', usedAt: null },
    order: [['createdAt', 'DESC']],
    transaction,
    lock: transaction ? transaction.LOCK.UPDATE : undefined,
  });

  if (!record || record.expiresAt < new Date()) {
    throw AppError.badRequest('Code expire : demandez un nouveau code');
  }
  if (record.tentatives >= CODE_EMAIL.MAX_TENTATIVES) {
    throw AppError.badRequest("Trop d'essais : demandez un nouveau code");
  }

  const attendu = Buffer.from(record.tokenHash);
  const recu = Buffer.from(hashCodeEmail(userId, code));
  if (!crypto.timingSafeEqual(attendu, recu)) {
    await record.increment('tentatives', { transaction });
    return { ok: false, restantes: CODE_EMAIL.MAX_TENTATIVES - (record.tentatives + 1) };
  }

  await record.update({ usedAt: new Date() }, { transaction });
  return { ok: true };
}

module.exports = {
  signAccessToken,
  verifyAccessToken,
  issueUserToken,
  consumeUserToken,
  CODE_EMAIL,
  attenteRenvoiCodeEmail,
  issueEmailCode,
  checkEmailCode,
};
