'use strict';

const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { baseline, approved } = require('../config/startupMigrations.json');

const directory = path.join(__dirname, '..', 'migrations');

// Ne jamais rejouer le schéma initial ni les anciennes reprises de données.
function pendingMigrations(applied) {
  const files = fs.readdirSync(directory).filter((name) => /\.(js|cjs|ts|cts)$/.test(name)).sort();
  const expected = [...baseline, ...Object.keys(approved)];
  if (files.length !== expected.length || files.some((name, i) => name !== expected[i])) {
    throw new Error('Fichier de migration absent, non validé ou dans le mauvais ordre');
  }
  const history = [...applied].sort();
  if (history.length < baseline.length || history.some((name, i) => name !== expected[i])) {
    throw new Error('Historique SequelizeMeta incomplet ou incompatible. Vérifier la base avant toute intervention.');
  }
  return files.slice(history.length);
}

// Préparer tout le lot avant la première écriture. Une seule instruction additive
// par fichier, contrôlée par empreinte après revue, sans accès au pool depuis up.
async function prepareMigration(name) {
  const file = path.join(directory, name);
  const hash = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  if (approved[name] !== hash) throw new Error(`Migration modifiée sans validation : ${name}`);
  const statements = [];
  await require(file).up({ sequelize: { query: async (sql) => { statements.push(sql); } } });
  const sql = statements[0]?.trim();
  if (statements.length !== 1 || !sql || /;|\/\*|--|#/.test(sql)
      || !/^(CREATE TABLE \w+\s*\(|ALTER TABLE \w+ ADD COLUMN \w+ )/i.test(sql)
      || /\b(DROP|DELETE|TRUNCATE|UPDATE|INSERT|REPLACE|MODIFY|CHANGE|RENAME|SELECT|PARTITION|IGNORE)\b/i.test(sql)) {
    throw new Error(`Migration non admissible au démarrage : ${name}`);
  }
  return { name, sql };
}

async function migrateOnStartup(sequelize) {
  // GET_LOCK est lié à la session MySQL. Garder la même connexion pour le
  // verrou, les DDL et SequelizeMeta, même si plusieurs instances démarrent.
  const manager = sequelize.connectionManager;
  const connection = await manager.getConnection({ type: 'WRITE' });
  try {
    const db = connection.promise();
    const lock = 'tup:' + createHash('sha256').update(sequelize.getDatabaseName()).digest('hex').slice(0, 56);
    const [[row]] = await db.query('SELECT GET_LOCK(?, 30) AS acquired', [lock]);
    if (Number(row.acquired) !== 1) throw new Error('Verrou de migration indisponible');
    await db.query('SET SESSION lock_wait_timeout = 30');
    const [history] = await db.query('SELECT name FROM `SequelizeMeta`');
    const pending = pendingMigrations(history.map(({ name }) => name));
    const plan = await Promise.all(pending.map(prepareMigration));
    for (const { name, sql } of plan) {
      console.log('[migration] Application de', name);
      await db.query(sql);
      // MySQL valide les DDL implicitement. En cas de coupure, ne jamais
      // masquer une table déjà présente ni tenter un down automatique.
      await db.query('INSERT INTO `SequelizeMeta` (name) VALUES (?)', [name]);
    }
    await db.query('SELECT assignation_id, fin, ponctuel, unite_tarif, tarif_client, tarif_prof FROM tarifs_assignation LIMIT 0');
    console.log('[migration] Schéma à jour, migrations appliquées :', plan.length);
    return pending;
  } finally {
    // Fermer la session libère son verrou même après une erreur ou un timeout.
    await manager.destroyConnection(connection);
  }
}

module.exports = { migrateOnStartup, pendingMigrations };
