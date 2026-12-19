import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

function unquote(value) {
  return value.trim().replace(/^(['"])(.*)\1$/, '$2').trim();
}
export function tokenValue(raw) {
  const value = unquote(unquote(raw || '').replace(/^(?:CLOUDFLARE_API_TOKEN\s*=\s*|(?:Authorization:\s*)?Bearer\s+)/i,''));
  if (!/^[A-Za-z0-9._~-]+$/.test(value)) throw new Error('Invalid API token format. Store a single raw Cloudflare API token.');
  return value;
}

// Resolve only the pinned zone. Never select the first account visible to a token.
export async function resolveAccount(token, configured, zone, request = fetch, config) {
  const id = unquote(unquote(configured || '').replace(/^CLOUDFLARE_ACCOUNT_ID\s*=\s*/i,''));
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
  let data = await response.json();
  if (!response.ok || !data.success || data.result?.name !== 'sahamia.com' ||
      data.result.id !== zone || !valid(data.result.account?.id)) {
    const list = await get('zones?name=sahamia.com&status=active');
    const lookup = await list.json();
    const matches = Array.isArray(lookup.result) ? lookup.result.filter(z =>
      z.name === 'sahamia.com' && z.status === 'active' && valid(z.id) && valid(z.account?.id)) : [];
    if (!config || !list.ok || !lookup.success || matches.length !== 1) {
      const code = obj => Number(obj.errors?.[0]?.code) || 'none';
      throw new Error('Cannot verify zone ownership. Zone details HTTP '+response.status+
        ' code '+code(data)+', zone list HTTP '+list.status+' code '+code(lookup)+
        ', exact matches '+matches.length+'. Check Account ID, Zone Read and token scope.');
    }
    data = {result:matches[0]};
  }
  account = data.result.account.id;
  const worker = await get('accounts/' + account + '/workers/services/nexora-ci');
  if (!worker.ok) throw new Error('Existing nexora-ci Worker not verified: HTTP '+worker.status);
  if (config) {
    const db = config.d1_databases.find(binding => binding.binding === 'DB');
    const res = await get('accounts/'+account+'/d1/database/'+db.database_id);
    const info = await res.json();
    if (!res.ok || !info.success || info.result?.uuid !== db.database_id || info.result.name !== db.database_name)
      throw new Error('Cannot verify configured D1 database in zone account: HTTP '+res.status);
    for (const route of config.routes) if (route.zone_id === zone) route.zone_id = data.result.id;
  }
  return account;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = 'dist/server/wrangler.json';
  const config = JSON.parse(readFileSync(file,'utf8'));
  const token = tokenValue(process.env.CLOUDFLARE_API_TOKEN);
  console.log('::add-mask::' + token);
  const account = await resolveAccount(token,
    process.env.CLOUDFLARE_ACCOUNT_ID, process.argv[2],fetch,config);
  writeFileSync(file,JSON.stringify(config,null,2)+'\n');
  console.log('::add-mask::' + account);
  appendFileSync(process.env.GITHUB_ENV, 'CLOUDFLARE_ACCOUNT_ID=' + account + '\n');
  appendFileSync(process.env.GITHUB_ENV, 'CLOUDFLARE_API_TOKEN=' + token + '\n');
}
