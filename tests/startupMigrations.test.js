const { migrateOnStartup, pendingMigrations } = require('../services/startupMigrations');
const { baseline, approved } = require('../config/startupMigrations.json');

const names = Object.keys(approved);
const complete = [...baseline, ...names];

function fixture({ history = baseline, lock = 1, fail } = {}) {
  const query = jest.fn(async (sql) => {
    if (fail && sql.startsWith(fail)) throw new Error('Interruption simulée');
    if (sql.startsWith('SELECT GET_LOCK')) return [[{ acquired: lock }]];
    if (sql.startsWith('SELECT name')) return [history.map((name) => ({ name }))];
    return [];
  });
  const connection = { promise: () => ({ query }) };
  const connectionManager = {
    getConnection: jest.fn().mockResolvedValue(connection),
    destroyConnection: jest.fn().mockResolvedValue(undefined),
  };
  const sequelize = { connectionManager, getDatabaseName: () => 'test' };
  return {
    run: () => migrateOnStartup(sequelize),
    statements: () => query.mock.calls.map(([sql]) => sql),
    close: connectionManager.destroyConnection,
  };
}

beforeEach(() => jest.spyOn(console, 'log').mockImplementation(() => {}));
afterEach(() => jest.restoreAllMocks());

test('exécute les migrations dans l’ordre et journalise chaque succès', async () => {
  const f = fixture();
  await expect(f.run()).resolves.toEqual(names);
  const sql = f.statements();
  const creation = sql.findIndex((s) => s.startsWith('CREATE TABLE tarifs_assignation'));
  expect(creation).toBeGreaterThan(0);
  expect(sql[creation + 1]).toMatch(/^INSERT INTO .SequelizeMeta/);
  expect(f.close).toHaveBeenCalledTimes(1);
});

test('aucune écriture après un redémarrage', async () => {
  const f = fixture({ history: complete });
  await expect(f.run()).resolves.toEqual([]);
  expect(f.statements().every((sql) => /^(SELECT|SET) /.test(sql))).toBe(true);
  expect(f.close).toHaveBeenCalledTimes(1);
});

test.each([0, null])('abandon si le verrou est indisponible (%s)', async (lock) => {
  const f = fixture({ lock });
  await expect(f.run()).rejects.toThrow('Verrou');
  expect(f.statements()).toHaveLength(1);
  expect(f.close).toHaveBeenCalledTimes(1);
});

test('ne rejoue pas les migrations historiques si la base est inconnue ou incomplète', () => {
  for (const history of [[], baseline.slice(1), [...baseline, 'inconnue.js'], [...baseline.slice(1), ...names]]) {
    expect(() => pendingMigrations(history)).toThrow('SequelizeMeta');
  }
});

test('refuse une migration non validée avant toute écriture', async () => {
  const spy = jest.spyOn(require('node:fs'), 'readdirSync').mockReturnValueOnce([...complete, '20990101-test.js']);
  try {
    expect(() => pendingMigrations(baseline)).toThrow('non validé');
  } finally {
    spy.mockRestore();
  }
});

test('en cas d’échec du DDL, ne marque pas la migration comme appliquée', async () => {
  const f = fixture({ fail: 'CREATE TABLE' });
  await expect(f.run()).rejects.toThrow('Interruption');
  expect(f.statements().some((sql) => /^(INSERT|DROP|DELETE)/.test(sql))).toBe(false);
  expect(f.close).toHaveBeenCalledTimes(1);
});
