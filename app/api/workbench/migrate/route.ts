import {env} from 'cloudflare:workers';
import {getSessionUser} from '../../../auth';
import {isAdminEmail} from '../../../workbench-admin';
export const dynamic='force-dynamic';
async function allowed(){
 const u=await getSessionUser();
 return u && isAdminEmail(u.email.trim().toLowerCase());
}
export async function GET(){
 if(!await allowed())return new Response('Forbidden',{status:403});
 return new Response('<meta charset=utf-8><h1>迁移已核验的 ChatGPT 备份</h1><form method=post enctype="multipart/form-data"><input required type=file name=backup><button>导入已核验备份</button></form>',{headers:{'Content-Type':'text/html;charset=UTF-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; form-action 'self'"}});
}
async function digest(data:unknown){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(data)));
 return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
}
export async function POST(req:Request){
 if(req.headers.get('origin')!=='https://sahamia.com'||!await allowed())return new Response('Forbidden',{status:403});
 const f=(await req.formData()).get('backup');
 if(!f||typeof f==='string'||f.size>500000)return new Response('Invalid file',{status:400});
 const data=JSON.parse(await f.text());
 if(await digest(data)!=='f04c3a8db31a15fc77dab2d334446d6d5773f3bf60e550d6d1a35ec245d17b62')return new Response('Source changed',{status:409});
 const db=env.DB;
 const [clients,staff,history]=await db.batch(['clients','staff','history'].map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid')));
 const before={clients:clients.results,staff:staff.results,history:history.results};
 if(await digest(before)!=='b362d819544769a814084b8f0c26464cf59a0781840fba629a86e0696e3ca270')return new Response('Destination changed',{status:409});
 // Abort the atomic batch on any intervening change.
 const guard=db.prepare(`SELECT CASE WHEN
 (SELECT count(*) FROM clients)=42 AND (SELECT count(*) FROM history)=134 AND (SELECT count(*) FROM staff)=8
 AND NOT EXISTS(SELECT 1 FROM clients c WHERE NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE c.key=j.value->>'$.key' AND c.version=j.value->>'$.version' AND c.profile=j.value->>'$.profile' AND c.deleted_at IS (j.value->>'$.deleted_at') AND c.owner=j.value->>'$.owner' AND c.customer_id=j.value->>'$.customer_id'))
 AND NOT EXISTS(SELECT 1 FROM staff s WHERE NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE s.name=j.value->>'$.name' AND s.email IS (j.value->>'$.email') AND s.permissions=j.value->>'$.permissions'))
 THEN 1 ELSE json('abort') END`).bind(JSON.stringify(before.clients),JSON.stringify(before.staff));
 const ops=[guard];
 for(const c of data.tables.clients){
 if(before.clients.some(x=>JSON.stringify(x)===JSON.stringify(c)))continue;
 ops.push(db.prepare('INSERT INTO clients(key,customer_id,owner,version,profile,deleted_at) VALUES(?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET customer_id=excluded.customer_id,owner=excluded.owner,version=excluded.version,profile=excluded.profile,deleted_at=excluded.deleted_at').bind(c.key,c.customer_id,c.owner,c.version,c.profile,c.deleted_at));
 }
 for(const h of data.tables.history)if(!before.history.some(x=>x.id===h.id))ops.push(db.prepare('INSERT INTO history(id,actor,date,action) VALUES(?,?,?,?)').bind(h.id,h.actor,h.date,h.action));
 await db.batch(ops);
 return new Response('Import complete');
}