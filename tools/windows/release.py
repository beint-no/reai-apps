#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.15"
# dependencies = []
# ///
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import struct
import zipfile

root = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser()
parser.add_argument('app')
parser.add_argument('--version', required=True)
parser.add_argument('--directory', type=Path, required=True)
args = parser.parse_args()
app = json.loads((root / 'apps.json').read_text()).get(args.app)
if not app or app.get('platform') != 'windows' or not re.fullmatch(r'\d+\.\d+\.\d+', args.version):
    raise SystemExit('A Windows app and numeric release version are required')
asset = app['asset']
path = args.directory / asset
with zipfile.ZipFile(path) as archive:
    if archive.testzip() is not None:
        raise SystemExit(f'Corrupt ZIP: {asset}')
    names = archive.namelist()
    if len(names) != len(set(names)):
        raise SystemExit(f'Duplicate archive paths: {asset}')
    for name in names:
        normalized = name.replace('\\', '/')
        if PurePosixPath(normalized).is_absolute() or '..' in PurePosixPath(normalized).parts or ':' in normalized:
            raise SystemExit(f'Unsafe archive path: {asset}')
    required = [app['executable'], Path(app['executable']).with_suffix('.dll').name,
                Path(app['executable']).with_suffix('.runtimeconfig.json').name,
                'resources.pri', 'coreclr.dll', 'LICENSE.txt', 'README.md']
    if not all(name in names for name in required):
        raise SystemExit(f'Incomplete app archive: {asset}')
    binary = archive.read(app['executable'])
    if len(binary) < 64 or binary[:2] != b'MZ':
        raise SystemExit(f'Invalid Windows executable: {asset}')
    offset = struct.unpack_from('<I', binary, 0x3C)[0]
    if offset + 6 > len(binary) or binary[offset:offset + 4] != b'PE\0\0' or struct.unpack_from('<H', binary, offset + 4)[0] != 0x8664:
        raise SystemExit(f'Wrong executable architecture: {asset}')
checksum = hashlib.sha256(path.read_bytes()).hexdigest()
(args.directory / 'SHA256SUMS').write_text(f'{checksum}  {asset}\n')
instruction = {
    'physio-windows': 'Open a fictional case. This offline preview needs no account. **Never enter real patient data.**',
    'terminal-check-windows': 'Open the app and click **Run self-test**. The self-test uses no account. A SmartPOS pilot paired to a live server can move real money.',
}.get(args.app, 'Click **Connect to ReAI**, compare the browser code, choose a company and approve.')
notes = f'''Windows 11 25H2 or newer. For **x64** Intel/AMD PCs.

**Unsigned download.** Windows may show “Unknown publisher” or block this app. If SmartScreen offers **More info → Run anyway**, you can choose it after confirming that you downloaded this release from beint-no/reai-apps and trust it. Smart App Control, S mode, or workplace policy can prevent it from running; there may be no per-app override. Do not disable Windows security features to install it.

1. Download **{app['asset']}**.
2. Right-click the ZIP → **Extract All**. Keep the entire extracted folder together.
3. Open **{app['executable']}**. No .NET installation, build tools or administrator access is needed.
4. {instruction}

{"To update, click **Check for updates** in the app; it downloads the new version and restarts into it. Updates also download in the background and install when you quit the app." if app.get('updates') else "To update, quit the app and extract the new version over the old folder."} {"" if args.app in ('terminal-check-windows', 'physio-windows') else "Account keys and app data stay in your Windows user profile."} To remove the app, quit it and delete its extracted folder; see the app README for stored data and access revocation.

`SHA256SUMS` contains download checksums. These detect changed downloads; they are not a publisher signature or a way around Windows security policy.

Built from the main-branch source by GitHub Actions. The .NET runtime is bundled. The ZIP and native startup are checked for Windows x64.

[App instructions](https://github.com/beint-no/reai-apps/tree/main/{app['path']}) · [All apps](https://apps.reai.no/en/desktop/)
'''
(args.directory / 'release-notes.md').write_text(notes)
print(f'Verified x64 archive for {args.app} {args.version}; wrote checksums and release notes')
