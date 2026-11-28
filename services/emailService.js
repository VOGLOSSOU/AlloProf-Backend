const nodemailer = require('nodemailer');

let transporter;

function getTransporter() {
  if (!process.env.SMTP_HOST) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
    });
  }
  return transporter;
}

// Seul le reset de mot de passe passe par l'email (fonctionnalite en attente).
// Sans SMTP configure, l'email est simplement affiche dans la console.
async function sendMail({ to, subject, text }) {
  const smtp = getTransporter();
  if (!smtp) {
    console.log(`[email non envoye : SMTP non configure]\nA : ${to}\nObjet : ${subject}\n\n${text}\n`);
    return false;
  }
  await smtp.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, text });
  return true;
}

function frontUrl(path) {
  return `${(process.env.FRONT_URL || 'http://localhost:3000').replace(/\/$/, '')}${path}`;
}

function invitationLink(token) {
  return frontUrl(`/invitation?token=${encodeURIComponent(token)}`);
}

function sendPasswordReset(user, token) {
  return sendMail({
    to: user.email,
    subject: 'Trouve Un Prof - réinitialisation de votre mot de passe',
    text: [
      `Bonjour ${user.prenom},`,
      '',
      'Pour choisir un nouveau mot de passe, cliquez sur ce lien (valable 1 heure) :',
      frontUrl(`/reset-password?token=${encodeURIComponent(token)}`),
      '',
      "Si vous n'etes pas a l'origine de cette demande, ignorez cet email.",
    ].join('\n'),
  });
}

module.exports = { sendPasswordReset, invitationLink };
