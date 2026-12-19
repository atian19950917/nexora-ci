import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveAccount,tokenValue} from '../scripts/cloudflare-account.mjs';
test('normalize one authorization header and reject extra lines',()=>{
  assert.equal(tokenValue('  Authorization: Bearer test_value-1 '),'test_value-1');
  assert.equal(tokenValue('CLOUDFLARE_API_TOKEN="test"'),'test');
  assert.throws(()=>tokenValue('test\nOTHER=1'));
});
const id='a'.repeat(32), zone='b'.repeat(32), old='c'.repeat(32);
const zoneData={success:true,result:{name:'sahamia.com',id:zone,account:{id}}};
test('trim account and verify existing service',async()=>{
  assert.equal(await resolveAccount('test',id+'\n',zone,async url=>{
    assert.ok(url.endsWith('/accounts/'+id+'/workers/services/nexora-ci'));
    return Response.json({});
  }),id);
});
test('7003 resolves pinned zone and confirms worker',async()=>{
  const queue=[Response.json({errors:[{code:7003}]},{status:404}),Response.json(zoneData),Response.json({})];
  assert.equal(await resolveAccount('test',old,zone,async()=>queue.shift()),id);
  assert.equal(queue.length,0);
});
test('reject unknown zone and permission failures',async()=>{
  await assert.rejects(resolveAccount('test','bad',zone,async()=>Response.json({success:true,result:{...zoneData.result,name:'example.com'}})),/ownership/);
  await assert.rejects(resolveAccount('test',id,zone,async()=>Response.json({errors:[]},{status:403})),/403/);
});
test('obsolete zone ID requires one active domain, existing worker and matching D1',async()=>{
  const config={routes:[{zone_id:zone}],d1_databases:[{binding:'DB',database_id:'fixture',database_name:'nexora-ci'}]};
  const active={...zoneData.result,id:'d'.repeat(32),status:'active'};
  const responses=[{}, {success:true,result:[active]}, {}, {success:true,result:{uuid:'fixture',name:'nexora-ci'}}];
  assert.equal(await resolveAccount('test','bad',zone,async()=>Response.json(responses.shift()),config),id);
  assert.equal(config.routes[0].zone_id,active.id);
  assert.equal(responses.length,0);
});
