import {service} from '../../common/service.mjs';
import approved from './approved.json';
async function prepare(v){
 if(!v||!Array.isArray(v.system)||v.system.length!==1||!Array.isArray(v.messages)||v.messages.length<1||v.messages.length>48)return null;
 const text=v.system[0]?.text;
 if(typeof text!=='string'||text.length>120000)return null;
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
 const key=Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
 const spec=approved[key];
 if(!spec||v.model!==spec.model||!Number.isInteger(v.max_tokens)||v.max_tokens<1||v.max_tokens>spec.limit)return null;
 if(!v.messages.every(m=>m&&['user','assistant'].includes(m.role)&&typeof m.content==='string'&&m.content.length<=18000))return null;
 const body={model:spec.model,max_tokens:v.max_tokens,system:[{type:'text',text,cache_control:{type:'ephemeral',ttl:'1h'}}],messages:v.messages.map(({role,content})=>({role,content}))};
 if(v.thinking?.type==='between_tools')body.thinking={type:'between_tools'};
 return body;
}
function output(data){
 const content=data.content.filter(c=>c.type==='text'&&typeof c.text==='string').map(({type,text})=>({type,text}));
 return content.length?{content,usage:data.usage,stop_reason:data.stop_reason}:null;
}
export default service('/messages',540000,prepare,output,29000);