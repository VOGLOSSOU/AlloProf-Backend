const { Router } = require('express');
const referentiels = require('../controllers/referentielController');
const notifications = require('../controllers/notificationController');
const notificationSchemas = require('../validators/notification');
const validate = require('../middleware/validate');
const { rechercher, selectionner } = require('../services/communes');
const { Ville } = require('../models');
const { authenticate, requireRole } = require('../middleware/auth');

const router = Router();

router.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Catalogue français pour les demandes et les zones des professeurs.
router.get('/communes', authenticate, requireRole('CLIENT', 'ADMIN'), async (req, res) => {
  const resultats = rechercher(String(req.query.q || '').slice(0, 100));
  const inactives = await Ville.findAll({
    where: { estActive: false, codeInsee: resultats.map((c) => c.code) }, attributes: ['codeInsee'],
  });
  const masquees = new Set(inactives.map((v) => v.codeInsee));
  res.json(resultats.filter((c) => !masquees.has(c.code)));
});
router.post('/communes', authenticate, requireRole('CLIENT', 'ADMIN'), async (req, res) => {
  res.json(await selectionner(req.body?.code, Ville));
});
router.get('/referentiels', referentiels.listActifs);

router.use('/auth', require('./auth'));

router.get('/notifications', authenticate, validate(notificationSchemas.list, 'query'), notifications.list);
router.post('/notifications/lire-tout', authenticate, notifications.toutMarquerLu);
router.post('/notifications/:id/lire', authenticate, notifications.marquerLue);

router.use('/client', require('./client'));
router.use('/prof', require('./prof'));
router.use('/admin', require('./admin'));

module.exports = router;
