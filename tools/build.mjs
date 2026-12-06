import fs from 'node:fs/promises';
import path from 'node:path';
import { generateKeyPairSync,createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { build } from 'esbuild';
async function copyIfChanged(source,target){
  const incoming=await fs.readFile(source);const existing=await fs.readFile(target).catch(()=>null);
  if(existing&&incoming.equals(existing))return;
  try{await fs.copyFile(source,target);}
  catch(error){
    if(error?.code==='EBUSY'&&process.platform==='win32'&&target.endsWith('.exe')){
      spawnSync('taskkill',['/F','/IM',path.basename(target)],{windowsHide:true});
      await new Promise(r=>setTimeout(r,250));
      await fs.copyFile(source,target);
    }else throw error;
  }
}
const root=process.cwd();const out=path.join(root,'dist','한국어 번역기');await fs.mkdir(out,{recursive:true});
const manifest=JSON.parse(await fs.readFile('extension/manifest.json','utf8'));
if(!manifest.key){manifest.key=generateKeyPairSync('rsa',{modulusLength:2048}).publicKey.export({type:'spki',format:'der'}).toString('base64');await fs.writeFile('extension/manifest.json',JSON.stringify(manifest,null,2)+'\n');}
const extensionId=[...createHash('sha256').update(Buffer.from(manifest.key,'base64')).digest('hex').slice(0,32)].map(c=>String.fromCharCode(97+parseInt(c,16))).join('');
const ext=path.join(out,'extension');await fs.mkdir(ext,{recursive:true});
await build({entryPoints:['extension/background.mjs','extension/options.mjs','extension/popup.mjs','extension/result.mjs'],outdir:ext,entryNames:'[name]',bundle:true,format:'esm',target:'chrome120',minify:true});
await build({entryPoints:['extension/content.mjs'],outfile:path.join(ext,'content.js'),bundle:true,format:'iife',target:'chrome120',minify:true});
for(const name of ['manifest.json','options.html','popup.html','result.html','ui.css','content.css'])await fs.copyFile(path.join('extension',name),path.join(ext,name));
await fs.mkdir(path.join(ext,'icons'),{recursive:true});for(const size of [16,48,128])await copyIfChanged(path.join('extension','icons',`${size}.png`),path.join(ext,'icons',`${size}.png`));
await fs.mkdir(path.join(out,'host'),{recursive:true});
// Keep source modules so native scripts resolve beside the bundled dependency.
await fs.cp('host',path.join(out,'host'),{recursive:true});await fs.cp('shared',path.join(out,'shared'),{recursive:true});
await build({entryPoints:['host/index.mjs'],outfile:path.join(out,'host','index.mjs'),bundle:true,packages:'bundle',platform:'node',format:'esm',target:'node24',external:['node:*']});
await fs.writeFile(path.join(out,'host','config.json'),JSON.stringify({extensionId}));
await fs.writeFile('host/config.json',JSON.stringify({extensionId}));
await copyIfChanged(process.execPath,path.join(out,'node.exe'));
const launcher=spawnSync('dotnet',['publish','native-launcher/NativeHost.csproj','-c','Release','-r','win-x64','-o',path.join(root,'.verification','launcher')],{stdio:'inherit',windowsHide:true});if(launcher.status!==0)throw new Error('Native launcher build failed');
await copyIfChanged(path.join(root,'.verification','launcher','KoreanTranslatorHost.exe'),path.join(out,'KoreanTranslatorHost.exe'));
for(const [source,dest]of[['setup/install.ps1','install.ps1'],['setup/uninstall.ps1','uninstall.ps1'],['setup/install.cmd','설치.cmd'],['setup/uninstall.cmd','제거.cmd'],['setup/사용법.txt','사용법.txt'],['README.md','사용 안내.md'],['THIRD-PARTY-NOTICES.txt','THIRD-PARTY-NOTICES.txt']])await fs.copyFile(source,path.join(out,dest));
await fs.copyFile('node_modules/jose/LICENSE.md',path.join(out,'jose-LICENSE.txt'));
for(const [url,name]of[['https://raw.githubusercontent.com/nodejs/node/v24.19.0/LICENSE','Node-LICENSE.txt'],['https://raw.githubusercontent.com/dotnet/runtime/v10.0.2/LICENSE.TXT','.NET-LICENSE.txt'],['https://raw.githubusercontent.com/dotnet/runtime/v10.0.2/THIRD-PARTY-NOTICES.TXT','.NET-THIRD-PARTY-NOTICES.txt']]){
  const response=await fetch(url);if(!response.ok)throw new Error('Required runtime license unavailable: '+name);await fs.writeFile(path.join(out,name),await response.text());
}
await fs.writeFile(path.join(out,'extension-id.txt'),extensionId+'\n');
console.log(`BUILD_OK\nDirectory: ${out}\nExtension ID: ${extensionId}`);
