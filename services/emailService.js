const nodemailer = require('nodemailer');

const MARQUE = 'Trouve Un Prof';
const COULEURS = { petrole: '#0F5C63', ambre: '#F2A93B', fond: '#FAF8F3', texte: '#14292B', secondaire: '#566769' };

let transporter;

// Actif seulement si le serveur ET les identifiants sont renseignes
function isConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASSWORD);
}

function getTransporter() {
  if (!isConfigured()) return null;
  if (!transporter) {
    const port = Number(process.env.SMTP_PORT) || 465;
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
    });
  }
  return transporter;
}

// Sans SMTP configure, l'email n'est pas envoye : en dev il est affiche dans la
// console (pratique pour recuperer un code), en production une ligne suffit.
async function sendMail({ to, subject, text, html }) {
  const smtp = getTransporter();
  if (!smtp) {
    if (process.env.NODE_ENV === 'production') {
      console.warn(`[email non envoye : SMTP non configure] ${to} : ${subject}`);
    } else {
      console.log(`[email non envoye : SMTP non configure]\nA : ${to}\nObjet : ${subject}\n\n${text}\n`);
    }
    return false;
  }
  await smtp.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, text, html });
  return true;
}

function frontUrl(path = '/') {
  return `${(process.env.FRONT_URL || 'http://localhost:3000').replace(/\/$/, '')}${path}`;
}

function invitationLink(token) {
  return frontUrl(`/invitation?token=${encodeURIComponent(token)}`);
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Mise en page commune : texte brut (toujours envoye) + HTML aux couleurs de la marque.
// paragraphes : textes (echappes en HTML) ; code : gros code a afficher ; bouton : { label, url }
function composer({ prenom, paragraphes, code, bouton, mention }) {
  const salutation = `Bonjour ${prenom},`;

  const text = [
    salutation,
    '',
    ...paragraphes,
    ...(code ? ['', code] : []),
    ...(bouton ? ['', `${bouton.label} : ${bouton.url}`] : []),
    ...(mention ? ['', mention] : []),
    '',
    `L'équipe ${MARQUE}`,
  ].join('\n');

  const p = (contenu) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.5;color:${COULEURS.texte}">${contenu}</p>`;
  const accueil = frontUrl();
  const html = `<!doctype html>
<html lang="fr">
<body style="margin:0;padding:0;background:${COULEURS.fond};font-family:Arial,Helvetica,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COULEURS.fond};padding:24px 12px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:10px;overflow:hidden">
        <tr><td style="background:${COULEURS.petrole};padding:20px 24px;font-size:20px;font-weight:bold;color:#ffffff">${MARQUE}</td></tr>
        <tr><td style="padding:28px 24px 12px">
          ${p(escapeHtml(salutation))}
          ${paragraphes.map((texte) => p(escapeHtml(texte))).join('\n          ')}
          ${code ? `<p style="margin:8px 0 24px;font-size:34px;font-weight:bold;letter-spacing:8px;color:${COULEURS.petrole};font-family:'Courier New',monospace">${escapeHtml(code)}</p>` : ''}
          ${bouton ? `<p style="margin:8px 0 24px"><a href="${escapeHtml(bouton.url)}" style="display:inline-block;background:${COULEURS.petrole};color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:8px">${escapeHtml(bouton.label)}</a></p>` : ''}
          ${mention ? `<p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:${COULEURS.secondaire}">${escapeHtml(mention)}</p>` : ''}
          ${p(`L'équipe ${MARQUE}`)}
        </td></tr>
        <tr><td style="border-top:3px solid ${COULEURS.ambre};padding:14px 24px;font-size:12px;color:${COULEURS.secondaire}">
          Email envoyé automatiquement par ${MARQUE} - <a href="${escapeHtml(accueil)}" style="color:${COULEURS.secondaire}">${escapeHtml(accueil.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</a>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  return { text, html };
}

function sendVerificationCode(user, code) {
  return sendMail({
    to: user.email,
    subject: `${code} est votre code de vérification ${MARQUE}`,
    ...composer({
      prenom: user.prenom,
      paragraphes: ['Bienvenue ! Pour confirmer votre adresse email, saisissez ce code dans l\'application :'],
      code,
      mention: 'Ce code est valable 15 minutes. Si vous n\'êtes pas à l\'origine de cette inscription, ignorez cet email.',
    }),
  });
}

function sendInvitation(user, lien) {
  return sendMail({
    to: user.email,
    subject: `Votre compte professeur ${MARQUE}`,
    ...composer({
      prenom: user.prenom,
      paragraphes: [
        `Votre compte professeur ${MARQUE} a été créé.`,
        'Pour l\'activer, choisissez votre mot de passe en cliquant sur le bouton ci-dessous.',
      ],
      bouton: { label: 'Activer mon compte', url: lien },
      mention: 'Ce lien est valable 7 jours et ne peut servir qu\'une fois.',
    }),
  });
}

function sendPasswordReset(user, token) {
  return sendMail({
    to: user.email,
    subject: `${MARQUE} - réinitialisation de votre mot de passe`,
    ...composer({
      prenom: user.prenom,
      paragraphes: ['Vous avez demandé à changer votre mot de passe. Cliquez sur le bouton ci-dessous pour en choisir un nouveau.'],
      bouton: { label: 'Choisir un nouveau mot de passe', url: frontUrl(`/reset-password?token=${encodeURIComponent(token)}`) },
      mention: 'Ce lien est valable 1 heure. Si vous n\'êtes pas à l\'origine de cette demande, ignorez cet email : votre mot de passe ne change pas.',
    }),
  });
}

// Email qui double une notification de l'application (voir notificationService)
function sendNotification(user, { titre, message, chemin }) {
  return sendMail({
    to: user.email,
    subject: `${titre} - ${MARQUE}`,
    ...composer({
      prenom: user.prenom,
      paragraphes: [titre, ...(message ? [message] : [])],
      bouton: { label: `Voir sur ${MARQUE}`, url: frontUrl(chemin) },
    }),
  });
}

module.exports = {
  isConfigured,
  frontUrl,
  invitationLink,
  escapeHtml,
  composer,
  sendVerificationCode,
  sendInvitation,
  sendPasswordReset,
  sendNotification,
};
