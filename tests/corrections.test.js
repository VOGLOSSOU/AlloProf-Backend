const { sequelize, Assignation, Professeur, CreneauHebdo, Seance, Paiement } = require('../models');
const { buildRecap, verifierPaiement } = require('../services/paiementService');
const { archiverTarif, tarifDuMois } = require('../services/tarifService');
const planning = require('../services/planningService');
const admin = require('../controllers/adminAssignationController');
const paiements = require('../controllers/adminPaiementController');

const a = {
  id: 1, professeurId: 2, statut: 'ACTIVE', dateDebut: '2026-01-01', dateFin: '2026-12-31',
  uniteTarif: 'MOIS', tarifClient: 40000, tarifProf: 30000,
};
const periode = { annee: 2026, mois: 6 };
const virement = { ...periode, sens: 'ADMIN_VERS_PROF', statut: 'PAYE', assignationId: 1 };
const creneau = { jourSemaine: 2, heureDebut: '10:00', heureFin: '11:00' };
beforeEach(() => {
  jest.useFakeTimers().setSystemTime(new Date('2026-06-15T12:00:00Z'));
  jest.spyOn(sequelize, 'transaction').mockImplementation((fn) => fn({}));
});
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

test.each([2025, 2027])('pas de forfait hors période en %i', (annee) => {
  const r = buildRecap(a, { annee, mois: 6 }, [{ statut: 'PREVUE' }], []);
  expect([r.client.du, r.prof.du, r.moisComplet]).toEqual([0, 0, false]);
});

test('prorata et mois sans séance', () => {
  const r = buildRecap(a, periode, [{ statut: 'PREVUE' }, { statut: 'ANNULEE' }], []);
  expect([r.client.du, r.prof.du]).toEqual([20000, 15000]);
  expect(buildRecap(a, periode, [], []).client.du).toBe(0);
});

test('archive les mois passés et isolément le mois payé en avance', async () => {
  jest.spyOn(Paiement, 'findAll').mockResolvedValue([{ annee: 2026, mois: 8 }]);
  const query = jest.spyOn(sequelize, 'query').mockResolvedValue([]);
  await archiverTarif(a, { tarifClient: 50000 }, {});
  expect(query.mock.calls.map(([, o]) => o.replacements)).toEqual([
    [1, '2026-05-31', false, 'MOIS', 40000, 30000],
    [1, '2026-08-31', true, 'MOIS', 40000, 30000],
  ]);
  query.mockResolvedValue([{ tarifClient: 40000 }]);
  const ancien = await tarifDuMois({ id: 1, get: () => ({ ...a, tarifClient: 50000 }) }, periode);
  expect(ancien.tarifClient).toBe(40000);
});

test('bloque le paiement anticipé en création et en modification', async () => {
  jest.spyOn(Assignation, 'findByPk').mockResolvedValue(a);
  jest.spyOn(Paiement, 'findByPk').mockResolvedValue({ statut: 'EN_ATTENTE', assignationId: 1, get: () => virement });
  await expect(paiements.create({ body: virement })).rejects.toMatchObject({ status: 409 });
  await expect(paiements.update({ params: { id: 2 }, body: { statut: 'PAYE' } })).rejects.toMatchObject({ status: 409 });
  await verifierPaiement(a, { ...virement, statut: 'EN_ATTENTE' });
});

test('un mois passé ne peut être réglé au prof tant que des séances restent prévues', async () => {
  jest.spyOn(Seance, 'count').mockResolvedValueOnce(1).mockResolvedValueOnce(0);
  const mai = { ...virement, mois: 5 };
  await expect(verifierPaiement(a, mai)).rejects.toMatchObject({ status: 409 });
  await verifierPaiement(a, mai);
});

test.each([null, '2027-01-31'])('contrôle les conflits si la fin devient %s', async (dateFin) => {
  jest.spyOn(Assignation, 'findByPk').mockResolvedValue(a);
  jest.spyOn(Professeur, 'findByPk').mockResolvedValue({});
  jest.spyOn(CreneauHebdo, 'findAll').mockResolvedValue([creneau]);
  jest.spyOn(Assignation, 'findAll').mockResolvedValue([{ id: 4, creneaux: [creneau] }]);
  await expect(admin.update({ params: { id: 1 }, body: { dateFin } })).rejects.toMatchObject({ code: 'CONFLIT_PLANNING' });
});

test('aucune séance créée pendant la suspension', async () => {
  const insert = jest.spyOn(Seance, 'bulkCreate').mockResolvedValue([]);
  await planning.generateUpcoming({ ...a, statut: 'SUSPENDUE', creneaux: [creneau] });
  expect(insert).not.toHaveBeenCalled();
});
