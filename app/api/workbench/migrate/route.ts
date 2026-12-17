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
 if(await digest(data)!=='2d480a7d4cdb6ffc5190098bca7900f4728974086289a0c3921916bf9a6179cd')return new Response('Source changed',{status:409});
 const db=env.DB;
 if (!db) return new Response('Unavailable',{status:503});
 type Client={key:string;customer_id:string;version:number;profile:string;owner:string;deleted_at:string|null};
 const before=(await db.prepare('SELECT * FROM clients ORDER BY rowid').all<Client>()).results;
 const conflict=()=>new Response('Destination changed',{status:409});
 if(await digest(before)!=='8b44c1f47dc262f7474fde3df6d9463c0ab0c92aed11487453ebb2099ab43e20')return conflict();
 const ops=[];
 let added=0,updated=0;
 for(const c of data.tables.clients as Client[]){
  const old=before.find(x=>x.customer_id===c.customer_id);
  if(old && JSON.stringify(old)===JSON.stringify(c))continue;
  if(c.deleted_at || old?.deleted_at || (old && (old.version>=c.version || old.owner!==c.owner)))return conflict();
  if(old && old.key!==c.key && JSON.parse(c.profile).cards.length)return conflict();
  if(old){
   updated++;
   ops.push(db.prepare('UPDATE clients SET profile=?,version=? WHERE key=? AND customer_id=? AND version=? AND profile=? AND owner=? AND deleted_at IS NULL')
     .bind(c.profile,c.version,old.key,old.customer_id,old.version,old.profile,old.owner));
  }else{
   added++;
   ops.push(db.prepare('INSERT INTO clients(key,customer_id,owner,version,profile) VALUES(?,?,?,?,?)')
     .bind(c.key,c.customer_id,c.owner,c.version,c.profile));
  }
  // Abort the entire D1 batch if a concurrent update changed the matched row.
  ops.push(db.prepare("SELECT CASE WHEN changes()=1 THEN 1 ELSE json('abort') END"));
  ops.push(db.prepare('INSERT INTO history(id,actor,date,action) VALUES (?,?,?,?)')
   .bind(crypto.randomUUID(),'总管理',new Date().toISOString(),(old?'按 GPT 核对更新':'从 GPT 补录')+' · '+c.customer_id));
 }
 if(added!==4||updated!==6)return conflict();
 await db.batch(ops);
 return Response.json({added,updated});
}