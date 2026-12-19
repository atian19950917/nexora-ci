// Compare two administrator backups; optionally write a private SQL file for missing active clients.
// node scripts/plan-client-sync.mjs SOURCE.json TARGET.json [NEW-OUTPUT.sql]
import { readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

const [sourcePath, targetPath, outputPath, ...extra] = process.argv.slice(2);
if (!sourcePath || !targetPath || extra.length) {
  throw new Error('Usage: node scripts/plan-client-sync.mjs SOURCE.json TARGET.json [NEW-OUTPUT.sql]');
}

function readClients(file) {
  const backup = JSON.parse(readFileSync(file, 'utf8'));
  const rows = backup.tables?.clients;
  if (backup.format !== 'nexora-ci-database-backup' || backup.version !== 1 ||
      !Array.isArray(rows) || rows.length !== backup.counts?.clients) {
    throw new Error('Expected a complete Nexora CI v1 administrator backup.');
  }
  for (const row of rows) {
    if (!row || !['key', 'customer_id', 'owner', 'profile'].every(field =>
      typeof row[field] === 'string' && !row[field].includes('\0')) ||
      !row.key || !row.customer_id || !Number.isSafeInteger(row.version) ||
      row.version < 1 || !(row.deleted_at === null || typeof row.deleted_at === 'string')) {
      throw new Error('Invalid customer row in backup.');
    }
    const profile = JSON.parse(row.profile);
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
      throw new Error('Invalid customer profile in backup.');
    }
  }
  for (const field of ['key', 'customer_id']) {
    if (new Set(rows.map(row => row[field])).size !== rows.length) {
      throw new Error('Duplicate customer identity in backup.');
    }
  }
  return rows;
}

const source = readClients(sourcePath).filter(row => !row.deleted_at);
const target = readClients(targetPath);
const byId = new Map(target.map(row => [row.customer_id, row]));
const byKey = new Map(target.map(row => [row.key, row]));
const sourceIds = new Set(source.map(row => row.customer_id));
const missing = source.filter(row => !byId.has(row.customer_id) && !byKey.has(row.key));
const conflicts = source.filter(row => {
  const match = byId.get(row.customer_id);
  return match ? match.key !== row.key || Boolean(match.deleted_at) : byKey.has(row.key);
});
const different = source.filter(row => {
  const match = byId.get(row.customer_id);
  return match && !match.deleted_at && match.key === row.key &&
    (row.owner !== match.owner || !isDeepStrictEqual(JSON.parse(row.profile), JSON.parse(match.profile)));
});
const targetActive = target.filter(row => !row.deleted_at);
// Compare business IDs even when the two workbenches generated different local keys.
// Keep key conflicts above for the SQL safety check. Never emit customer details.
function ledger(row) {
  const { records = [] } = JSON.parse(row.profile);
  if (!Array.isArray(records)) throw new Error('Invalid ledger');
  const entries = { 入金: [], 出金: [] };
  for (const { type, currency, amount, date, kind } of records) {
    const scale = currency === 'XOF' ? 1 : 100;
    const units = Math.round(Number(amount) * scale);
    if (!['入金', '出金'].includes(type) || !['XOF', 'EUR', 'USD'].includes(currency) ||
        !Number.isSafeInteger(units) || units <= 0 || units / scale !== Number(amount)) {
      throw new Error('Invalid transaction');
    }
    entries[type].push(JSON.stringify([currency, units, date, kind]));
  }
  entries.入金.sort();
  entries.出金.sort();
  return entries;
}
const shared = source.filter(row => {
  const other = byId.get(row.customer_id);
  return other && !other.deleted_at;
}).map(row => [ledger(row), ledger(byId.get(row.customer_id))]);
function differences(type) {
  return shared.filter(([a, b]) => !isDeepStrictEqual(a[type], b[type])).length;
}
const encrypted = missing.filter(row => JSON.parse(row.profile).cards?.some(card => card.ciphertext));
console.log(JSON.stringify({
  sourceActive: source.length,
  targetActive: targetActive.length,
  sharedActive: shared.length,
  depositLedgerDifferences: differences('入金'),
  withdrawalLedgerDifferences: differences('出金'),
  missing: missing.length,
  targetOnly: targetActive.filter(row => !sourceIds.has(row.customer_id)).length,
  existingDifferences: different.length,
  identityConflicts: conflicts.length,
  missingWithEncryptedCards: encrypted.length,
}, null, 2));

if (outputPath && missing.length) {
  if (encrypted.length) {
    throw new Error('Resolve encrypted cards on missing profiles before generating inserts.');
  }
  const sqlText = text => "'" + text.replaceAll("'", "''") + "'";
  const statements = missing.map(row =>
    'INSERT INTO clients (key, customer_id, owner, version, profile, deleted_at) VALUES (' +
    [sqlText(row.key), sqlText(row.customer_id), sqlText(row.owner), row.version, sqlText(row.profile), 'NULL'].join(', ') +
    ') ON CONFLICT DO NOTHING;');
  writeFileSync(outputPath, statements.join('\n') + '\n', { flag: 'wx', mode: 0o600 });
}
