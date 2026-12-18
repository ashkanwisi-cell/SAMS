import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
const db=new DatabaseSync(':memory:');db.exec(fs.readFileSync('drizzle/0000_office.sql','utf8').replaceAll('--> statement-breakpoint',''));
const adapter={prepare(sql){let args=[];return {bind(...v){args=v;return this},async first(){return db.prepare(sql).get(...args)},async run(){let r=db.prepare(sql).run(...args);return {meta:{changes:Number(r.changes)}}}}},async batch(items){return Promise.all(items.map(x=>x.run()))}};
const env={DB:adapter,APP_PASSWORD:crypto.randomUUID(),ENCRYPTION_KEY:Buffer.alloc(32,1).toString('base64')};let pending=[];const ctx={waitUntil(p){pending.push(p)}};
let cookie='';async function call(path,data){let r=await worker.fetch(new Request('https://office.test'+path,{method:data===undefined?'GET':'POST',headers:{cookie,'Content-Type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})}),env,ctx);await Promise.all(pending.splice(0));return r}
assert.equal((await call('/api/state')).status,401);
assert.equal((await call('/api/login',{password:'incorrect'})).status,401);
let r=await call('/api/login',{password:env.APP_PASSWORD});assert.equal(r.status,200);cookie=r.headers.get('set-cookie').split(';')[0];assert.match(r.headers.get('set-cookie'),/Secure/);assert.doesNotMatch(r.headers.get('set-cookie'),/Max-Age/);
let state=await (await call('/api/state')).json();assert.equal(state.ready,false);assert.equal(state.config.external,false);assert.ok(state.agents.some(a=>a.id==='manager'));assert.equal(state.break.automatic,true);assert.equal(state.agents.filter(a=>a.status==='break').length,3);
r=await call('/api/task',{topic:'آزمون ذخیره دائمی',agent:'manager'});assert.equal(r.status,201);state=await(await call('/api/state')).json();assert.equal(state.jobs[0].status,'waiting');assert.equal(state.reports.length,0);assert.equal(state.break.active,false);assert.equal(state.agents.filter(a=>a.status==='break').length,0);let legacy=JSON.parse(db.prepare('SELECT value FROM office').get().value);legacy.jobs[0].fast=false;db.prepare('UPDATE office SET value=?').run(JSON.stringify(legacy));
await call('/api/notes',{zone:'whiteboard',text:'حافظه آزمایشی'});assert.equal((await(await call('/api/state')).json()).notes.whiteboard,'حافظه آزمایشی');
r=await call('/api/tick',{});assert.equal(r.status,200);assert.equal((await(await call('/api/state')).json()).reports.length,0);
assert.equal((await call('/api/break',{action:'start',minutes:10})).status,200);
state=await(await call('/api/state')).json();assert.equal(state.break.active,true);assert.equal(state.agents.filter(a=>a.status==='break').length,3);
assert.equal((await call('/api/break',{action:'talk'})).status,400);
assert.equal((await(await call('/api/state')).json()).break.messages.length,0);
assert.equal((await(await call('/api/tick',{})).json()).paused,'break');
await call('/api/break',{action:'end'});
// A test double exercises the API contract without any real key or paid request.
const originalFetch=globalThis.fetch;let requests=[];
globalThis.fetch=async(url,options)=>{requests.push({url,options});return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:'پاسخ آزمایشی تست اتصال'}]}]})};
try{
 r=await call('/api/config',{provider:'openai',model:'test-model',key:'test-only-key',external:false,auto:false});assert.equal(r.status,200);
 await call('/api/tick',{});assert.equal(requests.length,0,'Saving a key must not enable paid usage');
 state=await(await call('/api/state')).json();assert.equal(state.ready,false);assert.equal(state.config.hasKey,true);assert.equal(state.config.external,false);assert.ok(!JSON.stringify(state).includes('test-only-key'));
 r=await call('/api/config',{provider:'openai',model:'test-model',external:true,auto:false});assert.equal(r.status,200);assert.equal(requests.length,1);
 assert.equal(requests[0].url,'https://api.openai.com/v1/responses');assert.equal(requests[0].options.headers.Authorization,'Bearer test-only-key');
 const payload=JSON.parse(requests[0].options.body);assert.equal(payload.model,'test-model');assert.equal(payload.store,false);assert.ok(payload.input.includes('آزمون ذخیره دائمی'));
 assert.ok(!db.prepare('SELECT value FROM office').get().value.includes('test-only-key'));
 await call('/api/break',{action:'start',minutes:10,topic:'رسپی ساده'});
 globalThis.fetch=async()=>Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({turns:[{id:state.break.participants[0],text:'پیشنهاد آزمایشی'}],lessons:[{text:'متن هر نما را با عمل همان نما هماهنگ کن.',scope:'سناریو و تدوین',caution:'پیشنهاد مدل؛ نیازمند بازبینی',turnIndex:0}]})}]}]});
 assert.equal((await call('/api/break',{action:'talk'})).status,200);
 assert.equal((await(await call('/api/state')).json()).break.messages.length,1);let learningState=await(await call('/api/state')).json();assert.equal(learningState.learning.length,1);assert.equal(learningState.learning[0].verified,false);assert.equal(learningState.learning[0].sourceMessage,learningState.break.messages[0].id);
 await call('/api/break',{action:'end'});
 // Automatic idle chat, cooldown, and interruption by a new task.
 let savedOffice=JSON.parse(db.prepare('SELECT value FROM office').get().value);
 savedOffice.jobs.forEach(j=>j.status='cancelled');savedOffice.kv.break.until=0;savedOffice.kv.break.snoozeUntil=0;savedOffice.kv.idleTalkLastAttempt=0;savedOffice.kv.nextModelAt=0;
 db.prepare('UPDATE office SET value=?').run(JSON.stringify(savedOffice));
 let autoCalls=0;globalThis.fetch=async()=>{autoCalls++;return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({turns:[{id:state.break.participants[0],text:'گفت‌وگوی خودکار آزمایشی'}]})}]}]})};
 await call('/api/tick',{});assert.equal(autoCalls,1);await call('/api/tick',{});assert.equal(autoCalls,1,'Cooldown must prevent repeated calls');
 let beforeInterrupt=JSON.parse(db.prepare('SELECT value FROM office').get().value);assert.equal(beforeInterrupt.kv.break.messages.length,2);beforeInterrupt.kv.idleTalkLastAttempt=0;beforeInterrupt.kv.nextModelAt=0;db.prepare('UPDATE office SET value=?').run(JSON.stringify(beforeInterrupt));
 let startedResolve;const started=new Promise(r=>startedResolve=r);let interrupted=false;
 globalThis.fetch=async(url,options)=>{if(JSON.parse(options.body).input.startsWith('یک گفت‌وگوی')){startedResolve();return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>{interrupted=true;reject(new DOMException('Aborted','AbortError'))},{once:true}))}return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:'پاسخ مرحلهٔ آزمایشی'}]}]})};
 const chatInFlight=call('/api/tick',{});await started;
 assert.equal((await call('/api/task',{topic:'کار جدید برای توقف گفت‌وگو',agent:'manager'})).status,201);
 await chatInFlight;assert.equal(interrupted,true);assert.equal(JSON.parse(db.prepare('SELECT value FROM office').get().value).kv.break.messages.length,2,'Cancelled conversation must not be published');
 assert.equal(JSON.parse(db.prepare('SELECT value FROM office').get().value).kv.learnings.length,1);
 let reuseState=JSON.parse(db.prepare('SELECT value FROM office').get().value);reuseState.kv.nextModelAt=0;reuseState.jobs.at(-1).status='queued';reuseState.jobs.at(-1).fast=false;reuseState.jobs.at(-1).index=0;reuseState.jobs.at(-1).steps=[];db.prepare('UPDATE office SET value=?').run(JSON.stringify(reuseState));let reusedPrompt='';
 globalThis.fetch=async(url,options)=>{reusedPrompt=JSON.parse(options.body).input;return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:'خروجی تخصصی آزمایشی'}]}]})};await call('/api/tick',{});assert.ok(reusedPrompt.includes('متن هر نما را با عمل همان نما هماهنگ کن.'));
 // Follow cloud continuations end to end with no real network or paid provider.
 let queueTest=JSON.parse(db.prepare('SELECT value FROM office').get().value);queueTest.jobs=[{...queueTest.jobs[0],id:'prior-queue-test',fast:true,status:'queued',index:0,steps:[],cancelRequested:false}];queueTest.kv.idleBreakEnabled=false;queueTest.kv.break.until=0;queueTest.kv.nextModelAt=0;db.prepare('UPDATE office SET value=?').run(JSON.stringify(queueTest));
 env.SELF_ORIGIN='https://office.test';env.SELF_ACCESS_TOKEN='test-service-only';let modelCalls=0,wakes=0;const realNow=Date.now;let fakeNow=realNow();Date.now=()=>fakeNow;
 try{globalThis.fetch=async(url,options)=>{if(url==='https://office.test/api/wake'){wakes++;assert.equal(options.headers['OAI-Sites-Authorization'],'Bearer test-service-only');return worker.fetch(new Request(url,options),env,ctx)}modelCalls++;fakeNow+=60001;const prompt=JSON.parse(options.body).input;const text=prompt.startsWith('اجرای هماهنگ تیم:')?(()=>{const packet=JSON.parse(prompt.split('دادهٔ درخواست:\n')[1]);return JSON.stringify({steps:packet.team.filter(a=>a.id!=='manager').map(a=>({id:a.id,output:'خروجی تخصصی '+a.name})),report:{topic:'گزارش آزمون',explanation:['آزمون تیمی','خروجی کنترل‌شده'],sections:[{channel:'پیش‌نویس',text:'نتیجهٔ آزمایشی'}],fixes:[],decisions:[]}})})():prompt.includes('مدیر:')?JSON.stringify({topic:'گزارش آزمون',explanation:['آزمون زنجیره','خروجی کنترل‌شده'],sections:[{channel:'پیش‌نویس',text:'نتیجهٔ آزمایشی'}],fixes:[],decisions:[]}):'خروجی تخصصی آزمایشی';return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text}]}]})};
 assert.equal((await call('/api/task',{topic:'آزمون اجرای پیوستهٔ زنجیره',agent:'manager'})).status,201);for(let n=0;pending.length&&n<40;n++)await Promise.all(pending.splice(0));
 const completed=JSON.parse(db.prepare('SELECT value FROM office').get().value);assert.equal(completed.jobs[0].status,'done');assert.equal(completed.jobs[0].index,completed.jobs[0].chain.length);assert.equal(modelCalls,2);assert.ok(wakes>0);assert.ok(completed.jobs.every(j=>j.status==='done'));assert.equal(completed.jobs[0].steps.length,completed.jobs[0].chain.length-1);assert.equal(completed.reports.at(-1).reviewed,true);globalThis.fetch=async()=>Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:'خروجی ناقص'}]}]});fakeNow+=60001;await call('/api/task',{topic:'آزمون پاسخ ناقص تیم',agent:'manager'});for(let n=0;pending.length&&n<40;n++)await Promise.all(pending.splice(0));assert.equal(JSON.parse(db.prepare('SELECT value FROM office').get().value).jobs.at(-1).status,'partial');
 }finally{Date.now=realNow;delete env.SELF_ORIGIN;delete env.SELF_ACCESS_TOKEN}
 const learnedId=JSON.parse(db.prepare('SELECT value FROM office').get().value).kv.learnings[0].id;
 assert.equal((await call('/api/learning',{action:'delete',id:learnedId})).status,200);assert.equal((await(await call('/api/state')).json()).learning.length,0);
 await call('/api/config',{provider:'openai',model:'test-model',external:false,auto:false,clearKey:true});
}finally{globalThis.fetch=originalFetch}
await call('/api/logout',{});assert.equal((await call('/api/state')).status,401);
assert.equal((await call('/')).status,200);
console.log('PASS: authentication, session cookie, D1 persistence, task chains, no fabricated AI output, cloud tick, logout, assets');
