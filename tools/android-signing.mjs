import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const folder=path.resolve('.android-tools/signing');fs.mkdirSync(folder,{recursive:true});
const key=path.join(folder,'screen-translator.p12'),password=path.join(folder,'password.txt');
if(!fs.existsSync(key)){
  if(!fs.existsSync(password))fs.writeFileSync(password,randomBytes(32).toString('base64url'),{flag:'wx'});
  const result=spawnSync('C:/Program Files/Android/Android Studio/jbr/bin/keytool.exe',['-genkeypair','-keystore',key,'-storetype','PKCS12','-storepass:file',password,'-keypass:file',password,'-alias','screen-translator','-keyalg','RSA','-keysize','3072','-validity','10000','-dname','CN=Screen Translator Personal Build'],{stdio:'inherit',windowsHide:true});
  if(result.status!==0)process.exit(result.status??1);
}
console.log('Personal APK signing key ready; private signing files stay outside release packages.');
