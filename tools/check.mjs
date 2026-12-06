import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
async function walk(dir){const files=[];for(const entry of await fs.readdir(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);if(entry.isDirectory())files.push(...await walk(file));else files.push(file);}return files;}
const files=(await Promise.all(['host','shared','extension','tools','tests'].map(walk))).flat();
for(const file of files.filter(f=>f.endsWith('.mjs'))){const result=spawnSync(process.execPath,['--check',file],{encoding:'utf8'});if(result.status!==0){console.error(result.stderr);process.exit(1);}}
const manifest=JSON.parse(await fs.readFile('extension/manifest.json','utf8'));if(manifest.manifest_version!==3)throw new Error('Expected MV3');
console.log(`Syntax verified: ${files.filter(f=>f.endsWith('.mjs')).length} JavaScript modules; Manifest V3 valid.`);
