import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FrameDecoder, encodeFrame } from './protocol.mjs';
import { Service } from './service.mjs';
import { publicError } from '../shared/policy.mjs';
import { runPowerShell } from './windows.mjs';
const folder=path.dirname(fileURLToPath(import.meta.url));
const config=JSON.parse(await fs.readFile(path.join(folder,'config.json'),'utf8'));
if(process.argv[2]!==`chrome-extension://${config.extensionId}/`) process.exit(2);
const dataFolder=process.env.KBT_DATA_DIR??path.join(process.env.LOCALAPPDATA,'KoreanBrowserTranslator');
await fs.mkdir(dataFolder,{recursive:true});
const lockPath=path.join(dataFolder,'host.lock');
let lock;
try { lock=await fs.open(lockPath,'wx'); }
catch(error) {
  if(error.code!=='EEXIST') throw error;
  const stat=await fs.stat(lockPath);
  const ownerText=await fs.readFile(lockPath,'utf8');
  const owner=Number(ownerText);
  let alive=!owner&&Date.now()-stat.mtimeMs<10000;
  if(Number.isSafeInteger(owner)&&owner>0) {
    try {process.kill(owner,0);alive=true;} catch(err){alive=err.code!=='ESRCH';}
    if(alive&&process.platform==='win32') {
      const identity=await runPowerShell('lock-owner.ps1',{owner,writtenAt:stat.mtimeMs},5000).catch(()=>null);
      if(identity?.active===false)alive=false;
    }
  }
  // Another launch may have replaced the lock during the Windows process lookup.
  const current=await fs.stat(lockPath).catch(()=>null);
  if(!current||current.ino!==stat.ino||current.mtimeMs!==stat.mtimeMs)alive=true;
  if(alive) {process.stdout.write(encodeFrame({event:{type:'error',error:{code:'host_busy',message:'다른 브라우저에서 번역기가 실행 중입니다. 먼저 해당 연결을 종료해 주세요.'}}}));process.exit(3);}
  await fs.unlink(lockPath); lock=await fs.open(lockPath,'wx');
}
await lock.writeFile(String(process.pid));
const send=value=>{try{process.stdout.write(encodeFrame(value));}catch{process.stdout.write(encodeFrame({event:{type:'error',error:{code:'output_limit',message:'응답 크기를 초과했습니다.'}}}));}};
const service=new Service(dataFolder,event=>send({event}));
await service.init();
let shutting=false; let handling=0; const ids=new Set();
async function shutdown(){if(shutting)return;shutting=true;service.close();await service.persistTail.catch(()=>{});await lock.close();await fs.unlink(lockPath).catch(()=>{});process.exit(0);}
const decoder=new FrameDecoder(message=>{
  if(typeof message?.id!=='string'||message.id.length>80||ids.has(message.id)) return;
  if(handling>=100){send({id:message.id,ok:false,error:{code:'queue_full',message:'처리 중인 요청이 너무 많습니다.'}});return;}
  handling++;ids.add(message.id);
  service.dispatch(message).then(result=>send({id:message.id,ok:true,result}),error=>send({id:message.id,ok:false,error:publicError(error)})).finally(()=>{handling--;ids.delete(message.id);});
});
process.stdin.on('data',chunk=>{try{decoder.push(chunk);}catch{shutdown();}});
process.stdin.on('end',shutdown);process.stdin.on('error',shutdown);
process.on('SIGTERM',shutdown);process.on('SIGINT',shutdown);
process.on('uncaughtException',()=>shutdown());
