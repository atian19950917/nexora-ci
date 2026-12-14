// 把 vinext 生成的 dist/server/wrangler.json 改成部署到本账号的配置。
// 用法: node scripts/prepare-deploy.mjs [--domain nexora.example.com]
import { readFileSync, writeFileSync } from 'node:fs';

const CONFIG = 'dist/server/wrangler.json';
const WORKER = 'nexora-ci';
const D1_NAME = 'nexora-ci';
const D1_ID = '8537f86b-c788-4c3f-a62b-e235017f2743';
const ZONE_ID = '4c2eae48184d18ee70ae9672488c6774';

const domainIndex = process.argv.indexOf('--domain');
const domain = domainIndex > -1 ? process.argv[domainIndex + 1] : null;

const config = JSON.parse(readFileSync(CONFIG, 'utf8'));

config.name = WORKER;
config.topLevelName = WORKER;
config.workers_dev = !domain;
config.d1_databases = [{ binding: 'DB', database_name: D1_NAME, database_id: D1_ID }];
config.observability = { enabled: true };
// 登录会话与导出接口都按请求处理，避免边缘缓存。
config.minify = false;
if (domain) {
  config.routes = [{ pattern: domain, custom_domain: true }];
  // 主域之外的别名入口（如 www）用普通路由接管并重定向。
  if (ZONE_ID) config.routes.push({ pattern: `www.${domain}/*`, zone_id: ZONE_ID });
} else {
  delete config.routes;
}

writeFileSync(CONFIG, JSON.stringify(config, null, 2) + '\n');
console.log(`prepared ${CONFIG}: name=${config.name} d1=${D1_ID} domain=${domain ?? '(workers.dev)'}`);
