// Separate Workers, both deny unconfigured deployments. No request/response logging.
const origins=new Set(['https://austin-academics.com','https://austin-academics.pages.dev']);
export function service(path, maxBytes, prepare, output, timeout){
 return {async fetch(request,env){
  const origin=request.headers.get('Origin');
  if(!origins.has(origin)||new URL(request.url).pathname!==path)return new Response(null,{status:403});
  const headers={'Access-Control-Allow-Origin':origin,'Vary':'Origin','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Cache-Control':'no-store','Content-Type':'application/json'};
  const reply=(body,status=200)=>new Response(body?JSON.stringify(body):null,{status,headers});
  const fail=status=>reply({error:{message:'Feedback unavailable. Please try again.'}},status);
  if(request.method==='OPTIONS')return reply(null,204);
  if(request.method!=='POST')return fail(405);
  if(!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')||''))return fail(415);
  if(!env.ANTHROPIC_API_KEY||!env.LIMIT)return fail(503);
  const bytes=Number(request.headers.get('Content-Length'));
  if(!bytes||bytes>maxBytes)return fail(413);
  let payload;
  try{
   const raw=await request.text();
   if(raw.length>maxBytes)return fail(413);
   payload=await prepare(JSON.parse(raw),env);
  }catch{return fail(400)}
  if(!payload)return fail(400);
  try{
   if(!(await env.LIMIT.limit({key:path})).success)return fail(429);
   const upstream=await fetch('https://api.anthropic.com/v1/messages',{
    method:'POST',headers:{'content-type':'application/json','x-api-key':env.ANTHROPIC_API_KEY,'anthropic-version':'2023-06-01'},
    body:JSON.stringify(payload),signal:AbortSignal.timeout(timeout)
   });
   if(!upstream.ok)return fail(upstream.status===429?429:502);
   const body=output(await upstream.json(),payload);
   return body?reply(body):fail(502);
  }catch{return fail(503)}
 }};
}