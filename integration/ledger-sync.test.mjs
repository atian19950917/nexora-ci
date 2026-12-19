import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('compare deposits and withdrawals independently across local customer keys', t => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const deposit = { type: '入金', currency: 'USD', amount: 1.15, date: '2026-01-02' };
  const withdrawal = { type: '出金', currency: 'XOF', amount: 900, date: '2026-01-03' };
  function backup(name, lists) {
    const clients = lists.map((records, i) => ({
      key: name + i, customer_id: String(i), version: 1, owner: 'test',
      profile: JSON.stringify({ records }), deleted_at: null
    }));
    const path = join(dir, name);
    writeFileSync(path, JSON.stringify({ format: 'nexora-ci-database-backup', version: 1,
      tables: { clients }, counts: { clients: clients.length } }));
    return path;
  }
  const a = backup('a', [[deposit, withdrawal], [deposit, deposit], [withdrawal], []]);
  const b = backup('b', [[withdrawal, deposit], [deposit], []]);
  const script = fileURLToPath(new URL('../scripts/plan-client-sync.mjs', import.meta.url));
  const result = JSON.parse(execFileSync(process.execPath, [script, a, b]));
  assert.equal(result.sharedActive, 3);
  assert.equal(result.missing, 1);
  assert.equal(result.depositLedgerDifferences, 1);
  assert.equal(result.withdrawalLedgerDifferences, 1);
});
