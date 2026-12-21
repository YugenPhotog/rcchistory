import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const root=new URL('../../',import.meta.url), entries=JSON.parse(readFileSync(new URL('clients.json',import.meta.url)));
const oldURL='https://phil120tutor.val.run/',replacement='https://austin-course-tutor.stvastn.workers.dev/messages';
function prompts(input) {
 const html=input.replace(/\r\n?/g,'\n');
 if(html.includes('const SYSTEM_PROMPTS = {')){
   const long=html.match(/const LONG_REPLY_NOTE = '(.+)';/)[1].replaceAll("\\n","\n").replaceAll("\\'","'");
   const all=[];
   for(const name of ['macartney','qianlong']){
     const line=html.split('\n').find(s=>s.trim().startsWith(name+': "You are'));
     const text=JSON.parse(line.trim().slice(name.length+1).trim().replace(/,$/,''));
     for(let n=1;n<4;n++){
      const state="\n\n[Session state: The student has just submitted turn #"+n+" in this room (follow-up turns after the 3rd are numbered 3). "+(n===3?"This is their 3rd or later substantive turn: affirm what they got right from the text, note any nuance, and give a concise in-character closing inviting them to move to the next step.]":"Respond to their point and guide them to Flashpoint "+(n+1)+" with one focused question.]");
      all.push(text+state,text+state+long);
     }
   }
   return all;
 }
 const src=html.split(/(?:let|var|const)\s+SYSTEM_PROMPT\s*=\s*/)[1]||html.split(/system:\s*\[\{\s*type: 'text', text: /)[1];
 if(src.startsWith('['))return [JSON.parse(src.slice(0,src.indexOf('].join')+1)).join('\n')];
 if(src.startsWith('"'))return [JSON.parse(src.match(/^"(?:[^"\\]|\\.)*"/s)[0])];
 if(!src.startsWith('`'))throw Error('Unrecognized prompt format');
 const literal=src.split('`')[1].replace(/\$\{(MODEL_ANSWER|TRANSCRIPT)\}/g,(_,key)=>html.split('const '+key+' = `')[1].split('`')[0]);
 if(/\$\{|\\/.test(literal))throw Error('Review new template syntax');
 return [literal];
}
const approved={},edits=[],targets=new Set();
let total=0;
for(const {path,model,limit} of entries){
 assert(/^public\/[\w.\/-]+\.html$/.test(path)&&!path.includes('..'));
 const url=new URL(path,root);
 const original=readFileSync(url,'utf8');targets.add(original.includes(oldURL)?oldURL:replacement);
 assert.equal(original.split(oldURL).length+original.split(replacement).length,3,'Unexpected proxy address count in '+path);
 for(const text of prompts(original)){
  assert(text.length>1200&&text.length<=120000);
  const id=createHash('sha256').update(text).digest('hex');
  if(approved[id])assert.deepEqual(approved[id],{model,limit});
  approved[id]={model,limit};
  total++;
 }
 edits.push([url,original.replace(oldURL,replacement)]);
}
assert.equal(total,45);assert.equal(targets.size,1);
assert.equal(edits.length,34);
const manifest=new URL('src/approved.json',import.meta.url);
if(process.argv.includes('--switch')){
 assert.deepEqual(JSON.parse(readFileSync(manifest)),approved,'Prompt changes require a new proxy review');
 for(const [url,text] of edits)writeFileSync(url,text);
 console.log('Updated 34 working-tree files only. Review the diff before publishing.');
}else{
 writeFileSync(manifest,JSON.stringify(approved,null,2)+'\n');
 console.log('Checked '+edits.length+' clients and '+total+' prompt variants. No client edits.');
}