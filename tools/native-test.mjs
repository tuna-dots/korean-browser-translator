import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
import {FrameDecoder,encodeFrame} from '../host/protocol.mjs';
import {VERSION} from '../shared/policy.mjs';
const release=path.resolve('dist/한국어 번역기');const folder=path.resolve(`.verification/native-data-${Date.now()}`);await fs.mkdir(folder,{recursive:true});const id=(await fs.readFile(path.join(release,'extension-id.txt'),'utf8')).trim();
if(process.platform==='win32'){
  // Simulate an old lock whose PID now belongs to another Node process.
  const lock=path.join(folder,'host.lock');
  await fs.writeFile(lock,String(process.pid));
  const past=new Date(Date.now()-86_400_000);
  await fs.utimes(lock,past,past);
}
const child=spawn(path.join(release,'KoreanTranslatorHost.exe'),[`chrome-extension://${id}/`,'--parent-window=0'],{windowsHide:true,env:{...process.env,KBT_DATA_DIR:folder},stdio:['pipe','pipe','pipe']});
const waiting=new Map();const messages=[];const decoder=new FrameDecoder(message=>{messages.push(message);if(message.id&&waiting.has(message.id)){waiting.get(message.id)(message);waiting.delete(message.id);}});child.stdout.on('data',chunk=>decoder.push(chunk));child.stderr.resume();
function send(id,action,extra={}){return new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Native response timeout: '+action)),15000);waiting.set(id,message=>{clearTimeout(timer);resolve(message);});child.stdin.write(encodeFrame({id,action,...extra}));});}
try{
  const ping=await send('1','ping');assert.equal(ping.ok,true);assert.equal(ping.result.version,VERSION);const status=await send('2','status');assert.equal(status.result.connected,false);assert.equal(status.result.queue.paused,true);
  const denied=await send('4','translate',{texts:['Hello']});assert.equal(denied.ok,false);assert.equal(denied.error.code,'paused');const settings=await send('5','settings',{settings:{style:'faithful',enabled:false,fontSize:20}});assert.equal(settings.ok,true);assert.equal(settings.result.settings.fontSize,20);const encrypted=await fs.readFile(path.join(folder,'credentials.dpapi'),'utf8');assert.equal(encrypted.includes('faithful'),false);
  const limits=await send('6','settings',{settings:{requestsPerMinuteUnlimited:true,maxConcurrentUnlimited:true,maxQueueUnlimited:true,batchSizeUnlimited:true,requestsPerMinute:24,batchSize:7,maxQueue:60,maxConcurrent:3,autoDomains:['https://www.Reddit.com/r/example']}});assert.equal(limits.ok,true);assert.deepEqual(limits.result.settings.autoDomains,['reddit.com']);for(const key of ['requestsPerMinuteUnlimited','maxConcurrentUnlimited','maxQueueUnlimited','batchSizeUnlimited'])assert.equal(limits.result.settings[key],true);
  const restored=await send('7','settings',{settings:{requestsPerMinuteUnlimited:false}});assert.equal(restored.result.settings.requestsPerMinute,24);assert.equal(restored.result.settings.requestsPerMinuteUnlimited,false);assert.equal(restored.result.settings.maxConcurrentUnlimited,true);assert.equal(restored.result.settings.batchSize,7);
  assert.equal(status.result.settings.targetLanguage,'ko');const language=await send('8','settings',{settings:{targetLanguage:'en'}});assert.equal(language.ok,true);assert.equal(language.result.settings.targetLanguage,'en');const invalid=await send('9','settings',{settings:{targetLanguage:'auto'}});assert.equal(invalid.ok,false);assert.equal(invalid.error.code,'invalid_settings');const persisted=await send('10','status');assert.equal(persisted.result.settings.targetLanguage,'en');
  assert.equal(JSON.stringify(messages).includes('access_token'),false);console.log('NATIVE_EXE_PASS: stdio framing, Unicode, safe status, auth guard, settings and DPAPI storage. No account login or inference.');
}finally{child.stdin.end();await new Promise(resolve=>child.once('exit',resolve));}
