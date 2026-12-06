import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULTS,validateSettings} from '../shared/policy.mjs';
import {reasoningEfforts,validateReasoning} from '../shared/reasoning.mjs';
import {TranslationAPI} from '../host/api.mjs';
import {Scheduler} from '../host/scheduler.mjs';
import {Service} from '../host/service.mjs';
const tick=()=>new Promise(resolve=>setTimeout(resolve,10));
function response(value){return new Response(`data: ${JSON.stringify({type:'response.output_text.delta',delta:JSON.stringify(value)})}\n\ndata: ${JSON.stringify({type:'response.completed'})}\n\n`);}
function setup(infer){
  let settings={...DEFAULTS,model:'gpt-6-luna'};const account={id:'a'};const bodies=[];const scheduler=new Scheduler(settings);
  const api=new TranslationAPI({active:async()=>account,settings:async()=>settings},{token:async()=> 'fixture-token'},scheduler,async(url,options)=>{
    if(url.endsWith('/models'))return Response.json({models:[{slug:'gpt-6-luna',visibility:'list'},{slug:'gpt-6-astra',visibility:'list'}]});
    const body=JSON.parse(options.body);bodies.push(body);return infer?infer(body):response({translations:[{id:0,text:'안녕하세요',source_language:'en'}]});
  });return{api,scheduler,bodies,set:values=>settings={...settings,...values}};
}
test('reasoning capabilities permit none for Luna, omit it for Astra, and keep unknown models on their default',()=>{
  assert.deepEqual(reasoningEfforts('gpt-6-luna'),['default','none','low','medium','high','xhigh','max']);assert.equal(reasoningEfforts('gpt-6-astra').includes('none'),false);assert.deepEqual(reasoningEfforts('unverified-model'),['default']);
  assert.equal(validateSettings({reasoningEffort:'none'}).reasoningEffort,'none');assert.throws(()=>validateSettings({reasoningEffort:'off'}),{code:'invalid_settings'});assert.throws(()=>validateReasoning('gpt-6-astra','none'),{code:'reasoning_unsupported'});
});
test('default omits reasoning; explicit none/low/max reach Responses and segregate cached translations',async()=>{
  const {api,scheduler,bodies,set}=setup();
  await api.translate(['Hello']);assert.equal('reasoning' in bodies[0],false);
  for(const effort of ['none','low','max']){set({reasoningEffort:effort});await api.translate(['Hello']);assert.deepEqual(bodies.at(-1).reasoning,{effort});}
  assert.equal(bodies.length,4);await api.translate(['Hello']);assert.equal(bodies.length,4);
  set({reasoningEffort:'default'});await api.translate(['Hello']);assert.equal(bodies.length,4);
  for(const body of bodies){assert.equal(body.store,false);assert.equal(body.stream,true);assert.equal(body.model,'gpt-6-luna');assert.equal('reasoning_effort' in body,false);assert.equal('temperature' in body,false);}
  set({model:'gpt-6-astra',reasoningEffort:'none'});await assert.rejects(()=>api.translate(['Another']),{code:'reasoning_unsupported'});assert.equal(bodies.length,4);assert.equal(scheduler.paused,true);scheduler.pause();
});
test('image recognition and Korean correction use the chosen effort; a server rejection stops instead of silently changing it',async()=>{
  let calls=0;const image=setup(body=>{calls++;return response(calls===1?{original:'HELLO',translation:'Hello',source_language:'en',regions:[{box:[10,10,800,300],original:'HELLO',translation:'Hello'}]}:{translations:[{id:0,text:'안녕하세요',source_language:'en'}]});});image.set({reasoningEffort:'none'});
  assert.equal((await image.api.image('data:image/png;base64,AAAA',true)).translation,'안녕하세요');assert.equal(image.bodies.length,2);image.bodies.forEach(body=>assert.deepEqual(body.reasoning,{effort:'none'}));image.scheduler.pause();
  const denied=setup(()=>Response.json({error:{code:'unsupported_value',param:'reasoning.effort'}},{status:400}));denied.set({reasoningEffort:'none'});await assert.rejects(()=>denied.api.translate(['Hello']),{code:'reasoning_unsupported'});assert.equal(denied.bodies.length,1);assert.equal(denied.scheduler.paused,true);assert.equal(denied.api.cache.size,0);assert.equal((await denied.api.vault.settings()).reasoningEffort,'none');denied.scheduler.pause();
});
test('saving an effort aborts old work and clears its cache; incompatible model changes fail before settings are mutated',async()=>{
  const state={active:'a',accounts:[{id:'a'}],settings:{...DEFAULTS,model:'gpt-6-luna'}};let saves=0;
  const vault={load:async()=>state,settings:async()=>({...state.settings}),save:async()=>{saves++;},snapshot:async()=>({settings:{...state.settings}})};
  const service=new Service('fixture',()=>{},{vault});service.api.models=async()=>[{slug:'gpt-6-luna'},{slug:'gpt-6-astra'}];service.api.context=async()=>({});await service.init();
  service.api.cache.set('previous',{});let oldSignal;const old=service.scheduler.enqueue(signal=>new Promise((resolve,reject)=>{oldSignal=signal;signal.addEventListener('abort',()=>reject(new Error('cancelled previous work')),{once:true});}));await tick();const aborted=assert.rejects(old,/cancelled/);
  await service.dispatch({action:'settings',settings:{reasoningEffort:'none',enabled:true}});await aborted;assert.equal(oldSignal.aborted,true);assert.equal(service.api.cache.size,0);assert.equal(state.settings.reasoningEffort,'none');assert.equal(service.scheduler.paused,false);
  await tick();await service.persistTail;const before=saves;await assert.rejects(()=>service.dispatch({action:'settings',settings:{model:'gpt-6-astra'}}),{code:'reasoning_unsupported'});assert.equal(state.settings.model,'gpt-6-luna');assert.equal(state.settings.reasoningEffort,'none');assert.equal(saves,before);
  await service.dispatch({action:'settings',settings:{model:'gpt-6-astra',reasoningEffort:'low',enabled:true}});assert.equal(state.settings.reasoningEffort,'low');service.close();await service.persistTail;
});
