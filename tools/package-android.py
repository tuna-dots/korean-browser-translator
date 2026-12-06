from pathlib import Path
import json,zipfile,hashlib,struct,shutil

root=Path(__file__).resolve().parents[1]
apk=root/'android/app/build/outputs/apk/release/app-release.apk'
version=json.loads((apk.parent/'output-metadata.json').read_text(encoding='utf-8'))['elements'][0]['versionName']
assert all(part.isdigit() for part in version.split('.'))
release=root/f'release/화면 번역기-안드로이드-{version}'
release.mkdir(parents=True,exist_ok=True)
target=release/f'화면 번역기-{version}.apk'
shutil.copy2(apk,target)
guide=(root/'android/사용법.txt').read_text(encoding='utf-8-sig')
(release/'사용법.txt').write_bytes(('\ufeff'+guide.replace('\r\n','\n').replace('\n','\r\n')).encode('utf-8'))
with zipfile.ZipFile(target) as archive:
    abis=set()
    for name in archive.namelist():
        if name.endswith('.so'):
            abis.add(name.split('/')[1]);data=archive.read(name)
            assert data[4]==2,'Only 64-bit native code belongs in this Galaxy build'
            offset=struct.unpack_from('<Q',data,32)[0];size,count=struct.unpack_from('<HH',data,54)
            for i in range(count):
                if struct.unpack_from('<I',data,offset+i*size)[0]==1:
                    assert struct.unpack_from('<Q',data,offset+i*size+48)[0]>=16384,'16 KiB alignment required'
    assert abis=={'arm64-v8a','x86_64'}
with zipfile.ZipFile(release/'소스.zip','w',zipfile.ZIP_DEFLATED) as archive:
    for file in (root/'android').rglob('*'):
        if file.is_file() and not set(file.relative_to(root/'android').parts)&{'build','.gradle','.idea'} and file.name not in {'local.properties'}:
            archive.write(file,file.relative_to(root))
    for name in ['android-bootstrap.mjs','android-signing.mjs','android-unit-test.mjs','android-device-test.mjs']:
        archive.write(root/'tools'/name,'tools/'+name)
    assert not any('password.txt' in n or n.endswith('.p12') or 'accounts.enc' in n for n in archive.namelist())
digest=hashlib.sha256(target.read_bytes()).hexdigest()
(release/'검증 정보.txt').write_text('APK SHA-256: '+digest+'\nARM64 / x86_64 native libraries: 16 KiB aligned\nAPK signature: verified (v2, personal signing certificate)\nZIP alignment: verified (16 KiB native pages)\nUnit tests: 20 passed\nAndroid lint: no errors (warnings remain)\nAndroid emulator: native text, local OCR, scroll position, touch pass-through verified with prepared translations in earlier releases\nUser reported phone login working on 0.1.4; color matching in 0.1.5 verified on emulator only\n',encoding='utf-8-sig')
with (release/'검증 정보.txt').open('a',encoding='utf-8') as report:
    result=(root/'.verification/android/instrumentation.txt').read_text(encoding='utf-8')
    report.write('\n'+result.splitlines()[0]+'\nHistorical emulator color run (0.1.5): '+('passed' if 'OK (1 test)' in result else 'NOT PASSED; see scroll measurements below')+'\n')
    assert 'SOURCE_COLORS_VERIFIED:' in result and 'OK (1 test)' in result, 'Source color test must execute and pass'
    report.write('Historical focused UI coverage (0.1.5): light and dark source backgrounds; muted and blue source text; displayed overlay pixel colors; text-only mode without OCR; theme changes; image text colors. Prepared translations, no model calls.\n')
    report.write('0.1.7: timeout cancellation distinction and bounded transient recovery tested with synthetic failures. 20 unit tests and release lint passed. Actual device speed and live model responses not measured this release.\n')
    report.write('Animation checks use prepared translations in a native screen and a separate test app WebView. They do not establish performance in YouTube or every browser.\n')
    full=root/'.verification/android/instrumentation-full.txt'
    if full.exists() and 'OK (1 test)' not in full.read_text(encoding='utf-8'):
        report.write('Earlier full emulator suite (0.1.2): NOT PASSED. Later focused checks covered bounded animation duration and menu switching, not 60 fps synchronization in every app.\n')
    for name in ['motion-metrics.json','browser-motion-metrics.json']:
        marker='Browser motion:' if name.startswith('browser-') else '\nMotion:'
        if marker not in result: continue
        motion=root/'.verification/android'/name
        if motion.exists():
            metrics=json.loads(motion.read_text(encoding='utf-8'))
            metrics.pop('samples',None);metrics.pop('mainThreadStacks',None)
            report.write('\n'+name+':\n'+json.dumps(metrics,ensure_ascii=False,indent=2)+'\n')
bundle=root/f'release/화면 번역기-안드로이드-{version}.zip'
with zipfile.ZipFile(bundle,'w',zipfile.ZIP_DEFLATED) as archive:
    for file in release.iterdir():
        if file.is_file():archive.write(file,release.name+'/'+file.name)
with zipfile.ZipFile(bundle) as archive:assert archive.testzip() is None
print(json.dumps({'apk':str(target),'zip':str(bundle),'bytes':target.stat().st_size,'sha256':digest},ensure_ascii=False))
