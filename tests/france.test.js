const { rechercher, selectionner } = require('../services/communes');
const { verifieFamille } = require('../controllers/clientPlanningController');
const { associerCreneaux, generateSeances } = require('../services/planningService');
const { cheminNotification } = require('../services/notificationService');
const { Seance } = require('../models');
const { buildRecap } = require('../services/paiementService');

afterEach(() => jest.restoreAllMocks());

test('France par défaut, départements et codes postaux des grandes villes', () => {
  expect(rechercher('')[0].nom).toBe('Paris');
  expect(rechercher('75015')[0].code).toBe('75056');
  expect(rechercher('69002')[0].nom).toBe('Lyon');
  expect(rechercher('saint etienne').some((c) => c.nom === 'Saint-Étienne')).toBe(true);
  expect(rechercher('Cotonou')).toEqual([]);
  expect(rechercher('Fort-de-France')[0].departement).toBe('972');
});

test('un code inconnu ou une commune désactivée est refusé', async () => {
  const Ville = { findOrCreate: jest.fn().mockResolvedValue([{ estActive: false }]) };
  await expect(selectionner('XXXXX', Ville)).rejects.toMatchObject({ status: 400 });
  expect(Ville.findOrCreate).not.toHaveBeenCalled();
  await expect(selectionner('75056', Ville)).rejects.toMatchObject({ status: 409 });
});

test('une famille ne modifie que sa propre mission active', () => {
  const a = { demande: { clientId: 1 }, statut: 'ACTIVE' };
  expect(() => verifieFamille(a, { id: 1 })).not.toThrow();
  expect(() => verifieFamille(a, { id: 2 })).toThrow();
  expect(() => verifieFamille({ ...a, statut: 'SUSPENDUE' }, { id: 1 })).toThrow();
});

test('les deux destinataires reçoivent les liens du report', () => {
  const data = { seanceId: 4, assignationId: 7 };
  expect(cheminNotification('PLANNING_MODIFIE', 'ADMIN', data)).toBe('/admin/assignations/7?onglet=seances');
  expect(cheminNotification('PLANNING_MODIFIE', 'PROFESSEUR', data)).toBe('/prof/calendrier');
});

test('le renouvellement du calendrier ne recrée pas une séance déplacée', async () => {
  jest.spyOn(Seance, 'findAll').mockResolvedValue([{ origine: '2027-01-04 10:00:00' }]);
  const insert = jest.spyOn(Seance, 'bulkCreate').mockResolvedValue([]);
  const lundi = { jourSemaine: 1, heureDebut: '10:00:00', heureFin: '11:00:00' };
  await generateSeances({ id: 1, dateDebut: '2027-01-01', statut: 'ACTIVE', creneaux: [lundi] }, { annee: 2027, mois: 1 });
  expect(insert.mock.calls[0][0].map((s) => s.dateSeance)).toEqual(['2027-01-11', '2027-01-18', '2027-01-25']);
  const mardi = { ...lundi, jourSemaine: 2 };
  const jeudi = { ...lundi, jourSemaine: 4 };
  const liens = associerCreneaux([lundi, mardi], [mardi, jeudi]);
  expect(liens.get('1 10:00:00')).toBe(jeudi);
  expect(liens.get('2 10:00:00')).toBe(mardi);
});

test('les anciens tarifs gardent leur devise, les nouveaux acceptent les centimes', () => {
  const calcul = (devise) => buildRecap({ uniteTarif: 'MOIS', devise, tarifClient: 120.5, tarifProf: 80.25 },
    { mois: 1, annee: 2027 }, [{ statut: 'PREVUE' }], []);
  expect(calcul(null).devise).toBe('XOF');
  expect(calcul('EUR')).toMatchObject({ devise: 'EUR', marge: 40.25 });
});
