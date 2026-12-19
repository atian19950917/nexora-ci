// Node 24. Local-only integration test. No Cloudflare bindings or live credentials.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {Script} from 'node:vm';
const read=f=>readFileSync(f,'utf8');
for(const f of ['public/workbench.html','integration/site/public/workbench.html.txt']){
  new Script(read(f).split('<script>')[1].split('</script>')[0]);
  assert.ok(read(f).includes('revision:db.staff[index].revision'));
}
const sql=new DatabaseSync(':memory:');
sql.exec(read('integration/bridge.sql'));
sql.exec(read('integration/bridge.sql'));
sql.exec(`CREATE TABLE clients(key TEXT PRIMARY KEY,customer_id TEXT UNIQUE,owner TEXT,version INTEGER,profile TEXT,deleted_at TEXT);
CREATE TABLE staff(name TEXT PRIMARY KEY,email TEXT UNIQUE,permissions TEXT);
CREATE TABLE history(id TEXT PRIMARY KEY,actor TEXT,date TEXT,action TEXT);
CREATE TABLE staff_auth(email TEXT PRIMARY KEY);
INSERT INTO staff VALUES('青山','staff@example.org','["客户档案","积分权益"]');`);
const DB={
 prepare(q){
   const stmt=sql.prepare(q); let args=[];
   return {bind(...a){args=a;return this},first(){return stmt.get(...args)},run(){return stmt.run(...args)},all(){return stmt.columns().length ? {success:true,results:stmt.all(...args)} : {meta:stmt.run(...args)}}};
 },
 batch(stmts){sql.exec('BEGIN');try{const out=stmts.map(s=>s.all());sql.exec('COMMIT');return out}catch(e){sql.exec('ROLLBACK');throw e}}
};
const admin='admin@example.org', staff='staff@example.org';
globalThis.mockEnv={DB,NEXORA_CARD_KEY:randomBytes(32).toString('base64'),NEXORA_ADMIN_EMAIL:admin,WORKBENCH_BRIDGE_KEY:randomBytes(32).toString('hex')};
const bundle=await build({stdin:{contents:`export { POST } from './app/api/shared/route';
 export { readWorkbench, writeWorkbench } from './app/workbench-service';
 export * from './lib/bridge';
 export {forward} from './app/forward';`,resolveDir:process.cwd()},
 bundle:true,format:'esm',platform:'node',write:false,plugins:[{name:'fixtures',setup(b){
 b.onResolve({filter:/^(cloudflare:workers|\.\/chatgpt-auth|\.\/auth|\.\/app\/forward)$/},a=>({path:a.path,namespace:'fake'}));
 b.onLoad({filter:/.*/,namespace:'fake'},a=>a.path==='./app/forward'?
 {contents:read('integration/site/forward.ts.txt'),loader:'ts',resolveDir:process.cwd()+'/app'}:
 {contents:'export const env=globalThis.mockEnv,getChatGPTUser=()=>globalThis.identity,hashPassword=()=>{throw Error()}'});
 }}]});
const mod=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
let last;
globalThis.fetch=async(url,opts)=>{
 assert.equal(url,mod.endpoint);
 last=new Request(url,opts);
 return mod.POST(last.clone());
};
const request=data=>new Request('https://test.invalid/api/workbench',{method:'POST',headers:{origin:'https://test.invalid','content-type':'application/json'},body:JSON.stringify(data)});
const via=async(email,op='read',data)=>{
 globalThis.identity=email?{email}:null;
 return mod.forward(op,data?request(data):undefined);
};
const status=async(p,n)=>{const res=await p;assert.equal(res.status,n,await res.text())};
await status(via(null),401);
await status(via('unknown@example.org'),403);
await status(via(staff,'backup'),403);
await status(via(admin,'write',{action:'password'}),403);
const draft={id:'fixture',owner:'青山',name:'Test',phone:'12345',date:'2026-01-01',credit:100,records:[{type:'入金',amount:100,currency:'XOF'},{type:'出金',amount:5,currency:'XOF'}],cards:[{bank:'Fixture',holder:'Test',number:'0'.repeat(16)}],stages:[false,false,false]};
await status(via(admin,'write',{action:'profile',draft}),200);
await status(mod.POST(last.clone()),409);
const changed=new Request(last.url,{method:'POST',headers:last.headers,body:'{}'});
await status(mod.POST(changed),401);
const expired=JSON.stringify({op:'read',body:'',email:admin,nonce:crypto.randomUUID(),time:Date.now()-90000});
assert.equal(await mod.authenticate(mockEnv.WORKBENCH_BRIDGE_KEY,expired,await mod.sign(mockEnv.WORKBENCH_BRIDGE_KEY,expired),Date.now()),null);
const local=async()=> (await mod.readWorkbench({email:admin})).json();
const {key,version}= (await local()).clients[0];
const point={action:'points',operation:'invite',amount:1,key,version};
await status(mod.writeWorkbench(request(point),{email:admin}),200);
const view=await (await via(staff)).json();
assert.equal(view.clients[0].invited,1);
assert.deepEqual(view.clients[0].records.map(r=>r.amount),[100,5]);
assert.equal(view.clients[0].cards[0].last,'0000');
assert.equal(view.clients[0].cards[0].ciphertext,undefined);
assert.equal(view.clients[0].cards[0].number,undefined);
assert.ok(JSON.parse(sql.prepare('SELECT profile FROM clients').get().profile).cards[0].ciphertext);
await status(via(admin,'write',{action:'profile',draft}),409);
assert.equal((await local()).clients.length,1);
assert.equal(view.invitationCodes['青山'],'0068608');
await status(via(staff,'write',point),409);
await status(via(admin,'write',{action:'trash',key,version:version+1}),200);
assert.equal((await local()).clients.length,0);
await status(mod.writeWorkbench(request({action:'restore',key,version:version+2}),{email:admin}),200);
assert.equal((await (await via(staff)).json()).clients.length,1);
const row=(await local()).staff.find(s=>s.email===staff);
const change={...row,action:'staff',permissions:['交易看板']};
await status(via(staff,'write',change),403);
await status(via(admin,'write',change),200);
await status(via(admin,'write',change),409);
await status(via(staff,'write',{...point,version:version+3}),403);
const backup=await (await via(admin,'backup')).json();
assert.equal(backup.counts.clients,1);
assert.equal(backup.counts.history,5);
const rpc={method:'tools/call',params:{name:'activate_staff_login',arguments:{staff_name:'测试',email:'test@example.org'}}};
assert.equal((await (await via(staff,'mcp',rpc)).json()).result.isError,true);
assert.equal((await (await via(admin,'mcp',rpc)).json()).result.isError,false);
assert.equal((await via('test@example.org')).status,200);
assert.equal((await (await via('test@example.org')).json()).clients.length,0);
await status(via('test@example.org','write',point),404);
globalThis.identity={email:admin};
const foreign=request(point);
foreign.headers.set('origin','https://other.invalid');
await status(mod.forward('write',foreign),403);
for (const gptFirst of [true,false]) {
  const base=(await local()).clients[0];
  const edit=(gpt)=>({
    action:'profile',key:base.key,version:base.version,base,
    draft:{...base,name:(gpt?'GPT':'Web')+base.version,...(gpt?{note:'GPT note'+base.version}:{phone:'56789'+base.version}),
      records:[{...base.records[0],amount:(gpt?455:444)+base.version},...base.records.slice(1),
        {type:'入金',kind:'续充',currency:'XOF',amount:gpt?34:56}]}
  });
  const save=gpt=>gpt?via(admin,'write',edit(true)):mod.writeWorkbench(request(edit(false)),{email:admin});
  await status(save(gptFirst),200);
  await status(save(!gptFirst),200);
  const stored=(await local()).clients[0];
  assert.deepEqual(stored,(await (await via(admin)).json()).clients[0]);
  assert.equal(stored.name,'GPT'+base.version);
  assert.equal(stored.phone,'56789'+base.version);
  assert.equal(stored.note,'GPT note'+base.version);
  assert.equal(stored.records[0].amount,455+base.version);
  assert.deepEqual(stored.records.slice(-2).map(x=>x.amount).sort(),[34,56]);
}
{
  const base=(await local()).clients[0];
  const payload=(name)=>({action:'profile',base,key:base.key,version:base.version,draft:{...base,name}});
  await Promise.all([
    status(mod.writeWorkbench(request(payload('Web race')),{email:admin}),200),
    status(via(admin,'write',payload('GPT race')),200),
  ]);
  const current=(await local()).clients[0];
  assert.equal(current.name,'GPT race');
  assert.equal(current.version,base.version+2);
}
const phones=['+225 07 00 00 00 01','+225-0123','0000 1234-56','0700000001','2250700000001','002250700000001','07000001','700000001'];
for (const number of [...phones,'0','0012','00001','1'.repeat(16),'1'.repeat(20),'0'.repeat(150000)]) {
  const client=(await local()).clients[0];
  const card={...client.cards[0],number};
  await status(via(admin,'write',{action:'profile',key,version:client.version,draft:{...client,cards:[card]}}),200);
  const saved=(await local()).clients[0];
  const digits=number.replace(/[ -]/g,'');
  const reveal={action:'viewCardPhone',key,cardId:saved.cards[0].id};
  await status(via(staff,'write',reveal),403);
  await status(via('test@example.org','write',reveal),404);
  const result=await via(admin,'write',reveal);
  if(phones.includes(number)){
    assert.equal((await result.json()).phone,digits);
    sql.prepare('UPDATE staff SET permissions=? WHERE email=?').run('["客户档案"]',staff);
    const employeeView=await via(staff,'write',reveal);
    assert.equal(employeeView.status,200);
    assert.equal((await employeeView.json()).phone,digits);
    sql.prepare('UPDATE staff SET permissions=? WHERE email=?').run('["交易看板"]',staff);
    assert.ok(!(await local()).logs.some(l=>l.text.includes(digits)));
  }else assert.equal(result.status,422);
  assert.equal(saved.cards[0].last,digits.replace(/^\+225/, "").length<=4?'****':digits.slice(-4));
  assert.equal(saved.cards[0].number,undefined);
  const cipher=()=>JSON.parse(sql.prepare('SELECT profile FROM clients').get().profile).cards[0].ciphertext;
  const before=cipher();
  assert.equal(Buffer.from(before,'base64').length,digits.length+16);
  await status(mod.writeWorkbench(request({action:'profile',key,version:saved.version,draft:saved}),{email:admin}),200);
  assert.equal(cipher(),before);
}
for(const number of ['','+225','+22601','++22501','12+225','---','12ABC']){
  const client=(await local()).clients[0];
  await status(via(admin,'write',{action:'profile',key,version:client.version,draft:{...client,cards:[{bank:'test',holder:'test',number}]}}),400);
}
globalThis.fetch=()=>{throw Error('offline')};
await status(via(admin),503);
delete mockEnv.WORKBENCH_BRIDGE_KEY;
await status(via(admin),503);
console.log('PASS: shared reads/writes, role checks, replay, expiry, conflicts, recovery, invitation codes, MCP, backup and offline handling');
