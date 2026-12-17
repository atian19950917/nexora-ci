import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const root=fileURLToPath(new URL('../',import.meta.url));
if(!process.argv[2])throw Error('Supply the path of a clean ChatGPT site source copy');
const dest=resolve(process.argv[2]);
const manifest=JSON.parse(readFileSync(resolve(root,'integration/manifest.json'),'utf8'));
const read=p=>readFileSync(p,'utf8').replaceAll('\r\n','\n');
if(!existsSync(resolve(dest,'app/chatgpt-auth.ts')) || existsSync(resolve(dest,'app/auth.ts')))throw Error('Wrong project');
const changes=[];
for(const [p,{src,before,accepted=[]}] of Object.entries(manifest)){
  const path=resolve(dest,p), content=read(resolve(root,src));
  const old=existsSync(path)?read(path):null;
  if(old===content)continue;
  const digest=old===null?null:createHash('sha256').update(old).digest('hex');
  if(digest!==before&&!accepted.includes(digest))throw Error('Local changes: '+p);
  changes.push({path,content});
}
for(const {path,content} of changes){
  mkdirSync(dirname(path),{recursive:true});
  writeFileSync(path,content);
}
console.log('Updated files:',changes.length);
