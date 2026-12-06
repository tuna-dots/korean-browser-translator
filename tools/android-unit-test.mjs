// The Windows JVM launcher misreads non-ASCII paths in Gradle's @argfile.
// Pass the compiled test classpath as a Unicode process argument instead.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const classpath=fs.readFileSync('android/app/build/unit-test-classpath.txt','utf8').trim();
const result=spawnSync('C:/Program Files/Android/Android Studio/jbr/bin/java.exe',['-Dfile.encoding=UTF-8','-cp',classpath,'org.junit.runner.JUnitCore','kr.screenbridge.translator.ProtocolTest'],{stdio:'inherit',windowsHide:true});
process.exitCode=result.status??1;
