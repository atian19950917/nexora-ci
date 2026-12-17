import {readFileSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
const fields={clients:'key',staff:'name',history:'id'};
function read(file) {
  const b=JSON.parse(readFileSync(file,'utf8'));
  if(b.format!=='nexora-ci-database-backup'||b.version!==1)throw Error('Invalid format');
  const tables={};
  for(const [k,id] of Object.entries(fields)){
    const rows=b.tables[k];
    if(!Array.isArray(rows)||rows.length!==b.counts[k])throw Error('Count mismatch');
    tables[k]=new Map();
    for(const row of rows){
      if(typeof row[id]!=='string'||!row[id]||tables[k].has(row[id]))throw Error('Invalid key');
      if(k==='clients')JSON.parse(row.profile);
      tables[k].set(row[id],row);
    }
  }
  return tables;
}
try {
  const a=read(process.argv[2]), b=read(process.argv[3]);
  for(const k of Object.keys(fields)){
    const changed=[...a[k]].filter(([id,v])=>b[k].has(id)&&!isDeepStrictEqual(v,b[k].get(id))).length;
    const left=[...a[k].keys()].filter(id=>!b[k].has(id)).length;
    const right=[...b[k].keys()].filter(id=>!a[k].has(id)).length;
    console.log(k,{source:a[k].size,destination:b[k].size,onlySource:left,onlyDestination:right,changed});
    if(left||right||changed)process.exitCode=1;
  }
} catch {
  console.error('Invalid backup. Usage: node integration/compare.mjs source.json destination.json');
  process.exitCode=2;
}
