import {office} from './logic.js';
import {agentsSeed,profileSeed} from '../public/agents.js';
import {assets} from './assets.js';
const response=(status,error)=>Response.json({error},{status,headers:{'Cache-Control':'no-store'}});
async function hash(value){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))].map(x=>x.toString(16).padStart(2,'0')).join('')}
function equal(a,b){let n=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)n|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return n===0}
const initial=()=>({kv:{agents:agentsSeed,profile:profileSeed,config:{provider:'none',model:'',external:false,rpm:3,auto:false}},jobs:[],reports:[]});
async function idleConversation(env,store,revision){
 const controller=new AbortController();let finished=false;
 const monitor=(async()=>{while(!finished){await new Promise(r=>setTimeout(r,500));if(finished)break;let row=await env.DB.prepare('SELECT revision,lease_until FROM office WHERE id=1').first();if(row.revision!==revision||row.lease_until>Date.now()){controller.abort();break}}})().catch(()=>controller.abort());
 try{await office(new Request('https://office.invalid/api/tick',{method:'POST'}),{...env,chatSignal:controller.signal},store,'chat');
 if(!controller.signal.aborted)await env.DB.prepare('UPDATE office SET value=?,revision=revision+1 WHERE id=1 AND revision=? AND lease_until<?').bind(JSON.stringify(store),revision,Date.now()).run();
 }catch(e){if(!controller.signal.aborted){store.kv.idleTalkError='گفت‌وگوی خودکار ناموفق بود؛ نوبت بعدی پس از پنج دقیقه است.';await env.DB.prepare('UPDATE office SET value=?,revision=revision+1 WHERE id=1 AND revision=? AND lease_until<?').bind(JSON.stringify(store),revision,Date.now()).run()}}
 finally{finished=true;await monitor}
}
async function run(request,env,background=false){
 const now=Date.now(),token=crypto.randomUUID();
 const acquired=await env.DB.prepare('UPDATE office SET lease=?, lease_until=? WHERE id=1 AND lease_until<?').bind(token,now+90000,now).run();
 if(!acquired.meta.changes)return response(409,'پردازش دیگری فعال است؛ چند لحظه بعد تلاش کنید.');
 try{
  const row=await env.DB.prepare('SELECT value,revision FROM office WHERE id=1').first();
  const store=row.value?JSON.parse(row.value):initial();
  if(background&&store.kv.config?.external&&store.kv.config?.model&&store.kv.secret&&Date.now()>=(store.kv.nextModelAt||0)&&!(store.kv.break?.until>Date.now())){let job=store.jobs.find(j=>['queued','waiting','running'].includes(j.status));if(job){job.status='running';await env.DB.prepare('UPDATE office SET value=? WHERE id=1 AND revision=? AND lease=?').bind(JSON.stringify(store),row.revision,token).run()}}
  const result=await office(request,env,store,background);
  const saved=await env.DB.prepare('UPDATE office SET value=?,revision=revision+1,lease=NULL,lease_until=0 WHERE id=1 AND revision=? AND lease=?').bind(JSON.stringify(store),row.revision,token).run();
  if(!saved.meta.changes)return response(409,'ذخیره هم‌زمان انجام نشد؛ دوباره تلاش کنید.');
  if(background&&(await result.clone().json()).autoTalk)await idleConversation(env,store,row.revision+1);
  return result;
 }finally{await env.DB.prepare('UPDATE office SET lease=NULL,lease_until=0 WHERE id=1 AND lease=?').bind(token).run()}
}
async function queueSnapshot(env){const row=await env.DB.prepare('SELECT value,revision,lease_until FROM office WHERE id=1').first();const store=row.value?JSON.parse(row.value):initial(),c=store.kv.config||{};return {row,store,ready:!!(c.external&&store.kv.secret&&c.model&&['openai','gemini','openrouter','claude'].includes(c.provider)),pending:store.jobs.some(j=>['queued','waiting','running'].includes(j.status))}}
async function scheduleQueue(env,ctx,budget=20000){
 const q=await queueSnapshot(env);if(!q.ready||!q.pending||q.row.lease_until>Date.now()||(q.store.kv.break?.until>Date.now()))return;
 if(!env.SELF_ACCESS_TOKEN||!env.SELF_ORIGIN)return;
 ctx.waitUntil((async()=>{const delay=Math.min(Math.max(0,budget),Math.max(0,(q.store.kv.nextModelAt||0)-Date.now()));if(delay)await new Promise(r=>setTimeout(r,delay));try{const r=await fetch(env.SELF_ORIGIN+'/api/wake',{method:'POST',headers:{'OAI-Sites-Authorization':'Bearer '+env.SELF_ACCESS_TOKEN},signal:AbortSignal.timeout(3000)});if(!r.ok)throw Error('wake')}catch{console.error('SAMS cloud continuation failed')}})());
}
async function processBackground(env,ctx){const started=Date.now();const r=await run(new Request('https://office.invalid/api/tick',{method:'POST'}),env,true);if(r.ok)await scheduleQueue(env,ctx,Math.max(0,24000-(Date.now()-started)));return r}
export default {
 async fetch(request,env,ctx){try{
  const u=new URL(request.url),p=u.pathname;
  if(request.method!=='GET'&&request.headers.get('Origin')&&request.headers.get('Origin')!==u.origin)return response(403,'مبدأ نامعتبر');
  if(p==='/api/wake'){if(request.method!=='POST')return response(405,'درخواست نامعتبر');ctx.waitUntil(processBackground(env,ctx));return Response.json({accepted:true},{status:202})}
  if(p==='/api/runner-check'&&request.method==='POST'){if(!env.SELF_ACCESS_TOKEN||!env.SELF_ORIGIN)return response(503,'ادامهٔ ابری تنظیم نشده است.');const check=await fetch(env.SELF_ORIGIN+'/api/session',{headers:{'OAI-Sites-Authorization':'Bearer '+env.SELF_ACCESS_TOKEN},redirect:'manual',signal:AbortSignal.timeout(5000)});return Response.json({cloudContinuation:check.status===200},{status:check.status===200?200:503})}
  if(p==='/api/tick'){
   // This endpoint is protected by the owner-only Sites audience, including service access.
   if(request.method!=='POST')return response(405,'درخواست نامعتبر');
   return processBackground(env,ctx);
  }
  const session=(request.headers.get('Cookie')||'').match(/(?:^|;\s*)sams=([^;]+)/)?.[1];
  const authenticated=session&&await env.DB.prepare('SELECT id FROM sessions WHERE id=? AND expires>?').bind(await hash(session),Date.now()).first();
  if(p==='/api/session')return Response.json({setup:false,authenticated:!!authenticated},{headers:{'Cache-Control':'no-store'}});
  if(p==='/api/login'&&request.method==='POST'){
   if(!env.APP_PASSWORD)return response(503,'رمز سرور تنظیم نشده است.');
   const ip=await hash(request.headers.get('CF-Connecting-IP')||'owner');
   await env.DB.prepare('DELETE FROM attempts WHERE expires<?').bind(Date.now()).run();
   const at=await env.DB.prepare('SELECT count FROM attempts WHERE id=?').bind(ip).first();
   if(at?.count>=8)return response(429,'تلاش بیش از حد؛ ده دقیقه بعد امتحان کنید.');
   const text=await request.text();if(text.length>4096)return response(413,'حجم نامعتبر');
   const {password}=JSON.parse(text);
   if(typeof password!=='string'||!equal(await hash(password),await hash(env.APP_PASSWORD))){
    await env.DB.prepare('INSERT INTO attempts VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET count=count+1').bind(ip,Date.now()+600000).run();
    return response(401,'رمز عبور نادرست است.');
   }
   const id=crypto.randomUUID()+crypto.randomUUID();
   await env.DB.batch([env.DB.prepare('DELETE FROM attempts WHERE id=?').bind(ip),env.DB.prepare('DELETE FROM sessions WHERE expires<?').bind(Date.now()),env.DB.prepare('INSERT INTO sessions VALUES(?,?)').bind(await hash(id),Date.now()+12*3600000)]);
   return Response.json({ok:true},{headers:{'Cache-Control':'no-store','Set-Cookie':`sams=${id}; HttpOnly; Secure; SameSite=Strict; Path=/`}});
  }
  if(p.startsWith('/api/')){
   if(!authenticated)return response(401,'ورود لازم است.');
   if(p==='/api/logout'){
    await env.DB.prepare('DELETE FROM sessions WHERE id=?').bind(await hash(session)).run();
    return Response.json({ok:true},{headers:{'Set-Cookie':'sams=; Max-Age=0; HttpOnly; Secure; SameSite=Strict; Path=/'}});
   }
   if(request.method==='GET'){
    const row=await env.DB.prepare('SELECT value FROM office WHERE id=1').first();
    const result=await office(request,env,row.value?JSON.parse(row.value):initial());if(p==='/api/state'){const data=await result.clone().json();if(data.ready&&((data.break?.automatic&&Date.now()>=data.break.nextTalkAt)||data.jobs.some(j=>['queued','waiting'].includes(j.status))))ctx.waitUntil(processBackground(env,ctx))}return result;
   }
   const result=await run(request,env);
   if(result.ok)ctx.waitUntil(processBackground(env,ctx));
   return result;
  }
  const asset=assets[p==='/'?'/index.html':p];if(!asset)return response(404,'مسیر پیدا نشد.');
  const bytes=Uint8Array.from(atob(asset.data),c=>c.charCodeAt(0));
  return new Response(bytes,{headers:{'Content-Type':asset.type,'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'}});
 }catch(e){console.error('SAMS request failed',e.name);return response(500,'خطای سرور؛ دوباره تلاش کنید.')}},
 async scheduled(event,env,ctx){ctx.waitUntil(processBackground(env,ctx))}
};
