import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const serial=process.argv[2];if(!/^emulator-\d+$/.test(serial??''))throw Error('Pass the confirmed test emulator serial. Physical devices are not accepted.');
const loginOnly=process.argv.includes('--login-only');
const colorsOnly=process.argv.includes('--colors-only');
const adb='C:/Users/khj/AppData/Local/Android/Sdk/platform-tools/adb.exe';const out=path.resolve('.verification/android');fs.mkdirSync(out,{recursive:true});
function run(args,options={}){const r=spawnSync(adb,['-s',serial,...args],{encoding:'utf8',windowsHide:true,timeout:options.timeout??120000,maxBuffer:4000000});if(r.error||r.status!==0)throw Error(r.error?.message??r.stderr??'ADB failed');return r.stdout.trim();}
const component='kr.screenbridge.translator/.ScreenTranslationService';const previous={services:run(['shell','settings','get','secure','enabled_accessibility_services']),enabled:run(['shell','settings','get','secure','accessibility_enabled'])};fs.writeFileSync(path.join(out,'device-settings.json'),JSON.stringify({serial,...previous}));
try{
  console.log(run(['install','-r',(process.argv[3]&&!process.argv[3].startsWith('--')?process.argv[3]:'android/app/build/outputs/apk/debug/app-debug.apk')]));console.log(run(['install','-r','android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk']));
  run(['shell','pm','grant','kr.screenbridge.translator','android.permission.POST_NOTIFICATIONS']);
  const result=run(['shell','am','instrument','-w',...(colorsOnly?['-e','motionOnly','colors']:process.argv.includes('--browser-only')?['-e','motionOnly','external']:process.argv.includes('--controls-only')?['-e','motionOnly','controls']:[]),'-e','class',loginOnly?'kr.screenbridge.translator.LoginTest':'kr.screenbridge.translator.OverlayTest','kr.screenbridge.translator.test/androidx.test.runner.AndroidJUnitRunner'],{timeout:150000});const log='Test scope: '+(colorsOnly?'original foreground and background colors':loginOnly?'login recovery with simulated network errors':process.argv.includes('--browser-only')?'external WebView only':process.argv.includes('--controls-only')?'menu and translation scope':'full')+'\n'+result;fs.writeFileSync(path.join(out,'instrumentation.txt'),log);fs.writeFileSync(path.join(out,colorsOnly?'instrumentation-colors.txt':loginOnly?'instrumentation-login.txt':process.argv.includes('--browser-only')?'instrumentation-browser.txt':process.argv.includes('--controls-only')?'instrumentation-controls.txt':'instrumentation-full.txt'),log);console.log(result);
  for(const image of (colorsOnly?['source-colors-text-only.png','source-colors-all.png']:loginOnly?['login-retry.png']:['overlay-before.png','overlay-scrolled.png','settings-light.png','motion-metrics.json','overlay-image-failure.png','toolbar-collapsed.png','browser-overlay.png','browser-motion-metrics.json','translation-scope.png','toolbar-text-only.png','toolbar-all-text.png']))try{run(['pull','/sdcard/Android/data/kr.screenbridge.translator/files/'+image,path.join(out,image)]);}catch{}
  if(!/OK \(1 test\)/.test(result)||(loginOnly&&!result.includes('LOGIN_RECOVERY_VERIFIED:'))||(colorsOnly&&!result.includes('SOURCE_COLORS_VERIFIED:')))process.exitCode=1;
}finally{
  for(const [key,value]of [['enabled_accessibility_services',previous.services],['accessibility_enabled',previous.enabled]])try{run(value==='null'?['shell','settings','delete','secure',key]:['shell','settings','put','secure',key,value]);}catch(e){console.error('Restore setting failed:',key,e.message);}
}
