import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULTS,LIMITS,requestLimits,validateSettings,validateTexts} from '../shared/policy.mjs';
import {Scheduler} from '../host/scheduler.mjs';
import {Vault} from '../host/vault.mjs';
const tick=()=>new Promise(resolve=>setTimeout(resolve,10));
const flags=['requestsPerMinuteUnlimited','batchSizeUnlimited','maxQueueUnlimited','maxConcurrentUnlimited'];

test('each limit flag is independent, defaults stay enabled, and technical input limits cannot be disabled',async()=>{
  const vault=new Vault('unused');vault.state={settings:{requestsPerMinute:20,batchSize:7,maxQueue:60,maxConcurrent:3}};
  const legacy=await vault.settings();for(const flag of flags)assert.equal(legacy[flag],false);
  assert.deepEqual(requestLimits(legacy),{requestsPerMinute:20,batchSize:7,maxQueue:60,maxConcurrent:3});
  for(const flag of flags){
    assert.deepEqual(validateSettings({[flag]:true}),{[flag]:true});assert.throws(()=>validateSettings({[flag]:'true'}));
    const settings={...legacy,[flag]:true},limits=requestLimits(settings);const field=flag.replace('Unlimited','');
    assert.equal(limits[field],field==='batchSize'?24:Infinity);for(const other of Object.keys(limits))if(other!==field)assert.equal(limits[other],requestLimits(legacy)[other]);
    settings[flag]=false;assert.deepEqual(requestLimits(settings),requestLimits(legacy));
  }
  assert.throws(()=>validateTexts(Array(LIMITS.batch+1).fill('Hello')));assert.throws(()=>validateTexts(['x'.repeat(LIMITS.text+1)]));assert.throws(()=>validateSettings({requestsPerMinuteUnlimited:true,requestsPerMinute:Infinity}));
});

test('disabling only the minute limit releases rate-limited work and re-enabling keeps the recent request history',async()=>{
  const settings={...DEFAULTS,requestsPerMinute:1,maxConcurrent:1};const scheduler=new Scheduler(settings);
  await scheduler.enqueue(async()=> 'first');await tick();let ran=false;
  const next=scheduler.enqueue(async()=>{ran=true;return 'second';});await tick();assert.equal(ran,false);
  scheduler.configure({...settings,requestsPerMinuteUnlimited:true});assert.equal(await next,'second');await tick();assert.equal(scheduler.started.length,2);
  scheduler.configure(settings);const pending=scheduler.enqueue(async()=> 'third');await tick();assert.equal(scheduler.status().active,0);assert.equal(scheduler.status().queued,1);
  const cancelled=assert.rejects(pending,{code:'paused'});scheduler.pause();await cancelled;
});

test('disabling the queue cap accepts more waiting items while concurrency stays limited',async()=>{
  const settings={...DEFAULTS,maxConcurrent:1,maxQueue:12};const scheduler=new Scheduler(settings);let release;
  const first=scheduler.enqueue(()=>new Promise(resolve=>{release=resolve;}));await tick();
  await assert.rejects(scheduler.enqueue(async()=> 'too many',13),{code:'queue_full'});
  scheduler.configure({...settings,maxQueueUnlimited:true});const waiting=scheduler.enqueue(async()=> 'next',20);await tick();assert.equal(scheduler.status().queued,20);assert.equal(scheduler.status().active,1);
  release('first');assert.equal(await first,'first');assert.equal(await waiting,'next');await tick();scheduler.pause();
});

test('disabling concurrency allows more active jobs, but the minute limit still blocks new starts',async()=>{
  const scheduler=new Scheduler({...DEFAULTS,maxConcurrent:1,requestsPerMinute:2,maxConcurrentUnlimited:true});const releases=[];
  const jobs=Array.from({length:3},()=>scheduler.enqueue(()=>new Promise(resolve=>releases.push(resolve))));await tick();
  assert.equal(scheduler.status().active,2);assert.equal(scheduler.status().queued,1);assert.equal(scheduler.started.length,2);
  const results=Promise.allSettled(jobs);scheduler.pause();releases.forEach(resolve=>resolve('done'));assert.ok((await results).every(result=>result.status==='rejected'));await tick();assert.equal(scheduler.status().active,0);
});

test('all local caps may be disabled without defeating pause and cancellation',async()=>{
  const scheduler=new Scheduler({...DEFAULTS,maxConcurrent:1,requestsPerMinute:1,maxQueue:12,...Object.fromEntries(flags.map(flag=>[flag,true]))});
  const jobs=Array.from({length:40},()=>scheduler.enqueue(signal=>new Promise(resolve=>signal.addEventListener('abort',()=>resolve('aborted'),{once:true}))));
  const results=Promise.allSettled(jobs);await tick();assert.equal(scheduler.status().active,40);assert.equal(scheduler.started.length,40);
  scheduler.pause({code:'subscription_sharing_usage_limit_exceeded',message:'test'});assert.ok((await results).every(result=>result.status==='rejected'));await tick();assert.equal(scheduler.status().paused,true);assert.equal(scheduler.status().active,0);assert.equal(scheduler.status().queued,0);
});
