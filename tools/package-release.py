from pathlib import Path
import hashlib
import json
import zipfile

root = Path(__file__).resolve().parents[1]
source = root / 'dist' / '한국어 번역기'
manifest = json.loads((source / 'extension' / 'manifest.json').read_text(encoding='utf-8'))
version = manifest['version']
assert version == json.loads((root / 'package.json').read_text(encoding='utf-8'))['version']
target = root / 'release' / f'한국어 번역기-{version}-친구공유용.zip'
target.parent.mkdir(exist_ok=True)
guide = (source / '사용법.txt').read_text(encoding='utf-8-sig')
assert guide.startswith(f'한국어 번역기 {version} 사용법')
assert manifest['key']
excluded = {'native-host.json', 'credentials.dpapi', 'host.lock'}
with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
    for file in sorted(source.rglob('*')):
        if file.is_file() and file.name not in excluded and '.verification' not in file.parts:
            archive.write(file, Path('한국어 번역기') / file.relative_to(source))
with zipfile.ZipFile(target) as archive:
    assert archive.testzip() is None
    assert not any(Path(name).name in excluded for name in archive.namelist())
    assert f'한국어 번역기 {version} 사용법' in archive.read('한국어 번역기/사용법.txt').decode('utf-8-sig')
    count = len(archive.namelist())
print(json.dumps({'path': str(target), 'version': version, 'files': count, 'bytes': target.stat().st_size, 'sha256': hashlib.sha256(target.read_bytes()).hexdigest()}, ensure_ascii=False))
