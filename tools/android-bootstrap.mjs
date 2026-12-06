import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const folder=path.resolve('.android-tools');await fs.mkdir(folder,{recursive:true});
const version='9.5.0',name=`gradle-${version}-bin.zip`,base=`https://services.gradle.org/distributions/${name}`;
const zip=path.join(folder,name),installed=path.join(folder,`gradle-${version}`);
if(!await fs.stat(installed).catch(()=>null)){
 const checksum=await(await fetch(base+'.sha256')).text();
 let bytes=await fs.readFile(zip).catch(()=>null);
 if(!bytes||createHash('sha256').update(bytes).digest('hex')!==checksum.trim()){
  const res=await fetch(base);if(!res.ok)throw new Error('Gradle download '+res.status);bytes=Buffer.from(await res.arrayBuffer());
  if(createHash('sha256').update(bytes).digest('hex')!==checksum.trim())throw new Error('Gradle checksum mismatch');await fs.writeFile(zip,bytes);
 }
 const bundled=path.join(process.env.USERPROFILE??'','.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe');
 const python=process.env.PYTHON_EXECUTABLE??(await fs.stat(bundled).catch(()=>null)?bundled:'python');
 const extraction=spawnSync(python,['-c','import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])',zip,folder],{stdio:'inherit',windowsHide:true});if(extraction.error||extraction.status!==0)throw extraction.error??new Error('Gradle extraction failed. Install Python 3 or set PYTHON_EXECUTABLE.');
}
console.log('Verified Gradle '+version+' ready in project tools folder.');
