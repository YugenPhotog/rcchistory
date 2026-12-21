import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './src/worker.mjs';
const valid={turn:0,choice:1,observer:false,text:'The commandments regulate ritual practice and worship in each household (Sources 220). The guards will have to explain exceptions to new arrivals because families need to understand why one kind of ritual is still permitted and another is forbidden.'};
const env={TUTOR:{fetch:(url,options)=>fetch(url,options)},LIMIT:{limit:async()=>({success:true})}};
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
 for(const header of ['Name: Sample Learner','My full name is Sample Learner','STUDENT ID: 1234567','123-555-0123','name@example.org','Submitted by Sample Learner','Ｎａｍｅ： Sample Learner','First Name = Sample','student # 12345','I am Sample Learner.', 'Name-Example Learner', 'My name’s Sample Learner.', 'Sample Learner, HIST270', 'sample [at] example.edu', 'Student Name Sample Learner']){
  assert.equal((await call({...valid,text:header+'\n'+valid.text})).status,400,header);
 }
 for(const text of [valid.text.replace('Sources 220','Unknown 999'),valid.text.replace('Sources 220','Spence 186'),valid.text.replace('. The',' and the'),'Two sentences. Too short (Sources 220).']){
  assert.equal((await call({...valid,text})).status,400);
 }
 assert.equal(fake.mock.callCount(),0);
 for(const phrase of ['In 1856 the court was divided.', 'The 1856 Taiping court split over authority.', 'The account was written by Hong Xiuquan.', '(Sources 220–222). 1856 brought trouble.']){
  assert.equal((await call({...valid,text:phrase+' '+valid.text})).status,200,phrase);
 }
 for(const turn of [0,2,4,6])for(const choice of [0,1])for(const observer of [true,false])for(const topic of 'ABCD'){
  answer=turn+'/'+topic;
  const r=await call({...valid,turn,choice,observer});
  assert.equal(r.status,200);
  const data=await r.json();assert.deepEqual(Object.keys(data),['feedback']);assert.ok(data.feedback.length>20);
 }
 const [url,opts]=fake.mock.calls[0].arguments;
 assert.equal(url,'https://tutor-proxy.stvastn.workers.dev/chat');
 assert.equal(opts.headers.Origin,'https://austin-academics.com');
 assert.deepEqual(Object.keys(JSON.parse(JSON.parse(opts.body).messages[0].content)),['turn','topic','decision','observer','options','rationale']);
 for(const txt of ['Grade A','100%','2/D','0/A plus extra text']){
  answer=txt;assert.equal((await call()).status,502);
 }
});