const models = require('../models');
const emailService = require('../services/emailService');
const { cheminNotification, TYPES_AVEC_EMAIL } = require('../services/notificationService');
const { formatDateFr, formatMoisFr } = require('../utils/dates');

afterAll(() => models.sequelize.close());

describe('emails de notification', () => {
  it('ne double pas la seance validee par un email', () => {
    expect(TYPES_AVEC_EMAIL.has('SEANCE_VALIDEE')).toBe(false);
    expect(TYPES_AVEC_EMAIL.has('NOUVELLE_DEMANDE')).toBe(true);
    expect(TYPES_AVEC_EMAIL.size).toBe(9);
  });

  it('ouvre la bonne page selon le role', () => {
    expect(cheminNotification('NOUVELLE_DEMANDE', 'ADMIN', { demandeId: 7 })).toBe('/admin/demandes/7');
    expect(cheminNotification('SEANCE_BLOQUEE', 'ADMIN', { assignationId: 3 })).toBe('/admin/assignations/3');
    expect(cheminNotification('NOUVELLE_ASSIGNATION', 'CLIENT', { demandeId: 7 })).toBe('/client/demandes/7');
    expect(cheminNotification('PAIEMENT_ENREGISTRE', 'CLIENT', {})).toBe('/client/paiements');
    expect(cheminNotification('NOUVELLE_ASSIGNATION', 'PROFESSEUR', { demandeId: 7 })).toBe('/prof/missions');
    expect(cheminNotification('PAIEMENT_RECU', 'PROFESSEUR', {})).toBe('/prof/paiements');
  });
});

describe('mise en page des emails', () => {
  it('echappe le contenu saisi par les utilisateurs', () => {
    const { html, text } = emailService.composer({ prenom: '<script>x</script>', paragraphes: ['A & B'] });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('A &amp; B');
    expect(text).toContain('Bonjour <script>x</script>,');
  });

  it('inclut le code et le bouton dans les deux versions', () => {
    const { html, text } = emailService.composer({
      prenom: 'Awa', paragraphes: ['Bienvenue'], code: '123456', bouton: { label: 'Ouvrir', url: 'https://exemple.test/a?b=1&c=2' },
    });
    expect(text).toContain('123456');
    expect(text).toContain('Ouvrir : https://exemple.test/a?b=1&c=2');
    expect(html).toContain('href="https://exemple.test/a?b=1&amp;c=2"');
  });

  it("n'est actif qu'avec le serveur et les identifiants", () => {
    const sauvegarde = { ...process.env };
    process.env.SMTP_HOST = 'smtp.hostinger.com';
    delete process.env.SMTP_USER;
    expect(emailService.isConfigured()).toBe(false);
    process.env.SMTP_USER = 'a@b.c';
    process.env.SMTP_PASSWORD = 'x';
    expect(emailService.isConfigured()).toBe(true);
    process.env = sauvegarde;
  });
});

describe('dates en francais', () => {
  it('formate les dates et les mois', () => {
    expect(formatDateFr('2026-11-03')).toBe('3 novembre 2026');
    expect(formatDateFr('2027-02-01')).toBe('1 février 2027');
    expect(formatMoisFr({ annee: 2026, mois: 8 })).toBe('août 2026');
  });
});
