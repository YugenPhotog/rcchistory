import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './src/worker.mjs';
const valid={turn:0,choice:1,observer:false,text:'The commandments regulate ritual practice (Sources 220). The guards will have to explain exceptions.'};
const env={ANTHROPIC_API_KEY:'test',LIMIT:{limit:async()=>({success:true})}};
function call(v=valid,origin='https://austin-academics.com',bindings=env){
 const body=JSON.stringify(v);
 return worker.fetch(new Request('https://test.invalid/feedback',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','Content-Length':String(Buffer.byteLength(body))},body}),bindings);
}
test('allow only reviewed feedback, never grades',async t=>{
 let answer='0/A';
 const fake=t.mock.method(globalThis,'fetch',async()=>Response.json({content:[{type:'text',text:answer}]}));
 assert.equal((await call(valid,'https://example.org')).status,403);
 assert.equal((await call({...valid,text:valid.text+' name@example.org'})).status,400);
 assert.equal((await call({...valid,turn:1})).status,400);
 assert.equal((await call({...valid,grade:100})).status,400);
 assert.equal((await call(valid,undefined,{})).status,503);
 assert.equal((await call(valid,undefined,{...env,LIMIT:{limit:async()=>({success:false})}})).status,429);
 assert.equal(fake.mock.callCount(),0);
 for(const turn of [0,2,4,6])for(const choice of [0,1])for(const observer of [true,false])for(const topic of 'ABCD'){
  answer=turn+'/'+topic;
  const r=await call({...valid,turn,choice,observer});
  assert.equal(r.status,200);
  const data=await r.json();assert.deepEqual(Object.keys(data),['feedback']);assert.ok(data.feedback.length>20);
 }
 for(const txt of ['Grade A','100%','2/D','0/A plus extra text']){
  answer=txt;assert.equal((await call()).status,502);
 }
});