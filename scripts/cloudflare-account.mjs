import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Resolve only the pinned zone. Never select the first account visible to a token.
export async function resolveAccount(token, configured, zone, request = fetch) {
  const id = (configured || '').trim();
  const valid = value => /^[a-f0-9]{32}$/i.test(value || '');
  if (!token || !valid(zone)) throw new Error('Missing Cloudflare credential or invalid zone ID');
  const get = path => request('https://api.cloudflare.com/client/v4/' + path, {
    headers: { Authorization: 'Bearer ' + token.trim() }, redirect: 'error',
    signal: AbortSignal.timeout(15000)
  });
  let account = id;
  if (valid(id)) {
    const current = await get('accounts/' + id + '/workers/services/nexora-ci');
    if (current.ok) return id;
    const error = await current.json();
    if (!error.errors?.some(e => e.code === 7003)) throw new Error('Cloudflare Worker lookup failed: HTTP ' + current.status);
  }
  const response = await get('zones/' + zone);
  const data = await response.json();
  if (!response.ok || !data.success || data.result?.name !== 'sahamia.com' ||
      data.result.id !== zone || !valid(data.result.account?.id)) {
    throw new Error('Cannot verify sahamia.com zone ownership. Check account ID and Zone Read permission.');
  }
  account = data.result.account.id;
  const worker = await get('accounts/' + account + '/workers/services/nexora-ci');
  if (!worker.ok) throw new Error('Existing nexora-ci Worker not verified in the zone account');
  return account;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const account = await resolveAccount(process.env.CLOUDFLARE_API_TOKEN,
    process.env.CLOUDFLARE_ACCOUNT_ID, process.argv[2]);
  console.log('::add-mask::' + account);
  appendFileSync(process.env.GITHUB_ENV, 'CLOUDFLARE_ACCOUNT_ID=' + account + '\n');
}
