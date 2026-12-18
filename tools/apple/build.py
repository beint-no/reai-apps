#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.15"
# dependencies = []
# ///
import argparse
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[2]
APPS = {key: app for key, app in json.loads((ROOT / 'apps.json').read_text()).items()
        if app.get('platform', 'apple') == 'apple'}


def run(*args, **kwargs):
    result = subprocess.run([str(arg) for arg in args], **kwargs)
    if result.returncode:
        raise RuntimeError(f'{Path(args[0]).name} failed with exit code {result.returncode}')
    return result


def output(*args, **kwargs):
    return run(*args, capture_output=True, text=True, **kwargs).stdout.strip()


def configuration(app_id, version=None):
    app = APPS[app_id].copy()
    app['version'] = version or '0.0.0'
    # Preserve Sparkle's increasing build numbers across the repository reset.
    run_number = os.environ.get('GITHUB_RUN_NUMBER')
    app['build'] = str(235 + int(run_number)) if run_number else '1'
    if not re.fullmatch(r'\d+\.\d+\.\d+', app['version']):
        raise ValueError('Version must be major.minor.patch')
    return app


def checksum(path):
    (path.parent / 'SHA256SUMS').write_text(f'{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}\n')


def build(app_id, version=None):
    app = configuration(app_id, version)
    source = ROOT / app['path']
    swift = os.environ.get('SWIFT_BIN', 'swift')
    swift_version = (ROOT / '.swift-version').read_text().strip()
    if not re.search(r'Swift version ' + re.escape(swift_version) + r'(?:[ .]|$)', output(swift, '--version')):
        raise ValueError(f'Swift {swift_version} is required; set SWIFT_BIN to its executable')
    lockfile = source / 'Package.resolved'
    resolve_flags = ['--only-use-versions-from-resolved-file'] if lockfile.exists() else []
    run(swift, 'build', '-c', 'release', '--arch', 'arm64', *resolve_flags, cwd=source)
    binary_directory = Path(output(swift, 'build', '-c', 'release', '--arch', 'arm64', *resolve_flags, '--show-bin-path', cwd=source))
    destination = ROOT / 'dist' / app_id
    destination.mkdir(parents=True, exist_ok=True)
    bundle = destination / (app['name'] + '.app')
    if bundle.exists():
        shutil.rmtree(bundle)
    resources = bundle / 'Contents' / 'Resources'
    resources.mkdir(parents=True)
    (bundle / 'Contents' / 'MacOS').mkdir()
    binary = bundle / 'Contents' / 'MacOS' / app['executable']
    shutil.copy2(binary_directory / app['executable'], binary)
    for resource in binary_directory.glob('*.bundle'):
        shutil.copytree(resource, resources / resource.name)
    if (source / 'Resources').is_dir():
        shutil.copytree(source / 'Resources', resources, dirs_exist_ok=True)
    if lockfile.exists():
        notices = resources / 'ThirdPartyNotices'
        notices.mkdir()
        checkouts = {path.name.casefold(): path for path in (source / '.build/checkouts').glob('*')}
        for pin in json.loads(lockfile.read_text())['pins']:
            checkout = checkouts.get(pin['identity'].casefold())
            licenses = [path for path in checkout.glob('LICENSE*') if path.is_file()] if checkout else []
            if not licenses:
                raise ValueError(f"Missing dependency license: {pin['identity']}")
            for license in licenses:
                shutil.copy2(license, notices / f"{pin['identity']}-{license.name}")
    if output('lipo', '-archs', binary) != 'arm64':
        raise ValueError('Release executable must contain only arm64')
    info = plistlib.loads((source / 'Info.plist').read_bytes())
    if info['CFBundleIdentifier'] != app['bundle_id'] or info['CFBundleExecutable'] != app['executable']:
        raise ValueError('Bundle identity does not match apps.json')
    if info.get('CFBundleName') != app['name'] or info.get('CFBundleDisplayName') != app['name']:
        raise ValueError('Bundle display name does not match apps.json')
    if app.get('sparkle', False):
        expected_feed = f'https://apps.reai.no/updates/{app_id}.xml'
        if info.get('SUFeedURL') != expected_feed:
            raise ValueError(f'SUFeedURL must be {expected_feed}')
        if not str(info.get('SUPublicEDKey', '')).strip():
            raise ValueError('Sparkle app is missing SUPublicEDKey in Info.plist')
        if info.get('SURequireSignedFeed') is not True or info.get('SUVerifyUpdateBeforeExtraction') is not True:
            raise ValueError('Sparkle app must enable SURequireSignedFeed and SUVerifyUpdateBeforeExtraction')
        from sparkle import SPARKLE_URL
        pins = {pin['identity'].casefold(): pin['state'].get('version') for pin in json.loads(lockfile.read_text())['pins']} if lockfile.exists() else {}
        sparkle_version = pins.get('sparkle')
        if not sparkle_version or f'/download/{sparkle_version}/Sparkle-{sparkle_version}.tar.xz' not in SPARKLE_URL:
            raise ValueError(f'Sparkle Package.resolved version ({sparkle_version}) does not match tools/apple/sparkle.py')
    elif 'SUFeedURL' in info or 'SUPublicEDKey' in info:
        raise ValueError('Non-Sparkle app must not declare Sparkle keys in Info.plist')
    info['CFBundleShortVersionString'] = app['version']
    info['CFBundleVersion'] = app['build']
    (bundle / 'Contents' / 'Info.plist').write_bytes(plistlib.dumps(info))
    iconset = source / '.build' / 'AppIcon.iconset'
    iconset.mkdir(exist_ok=True)
    icon_tool = source / '.build' / 'make-icon'
    swiftc = str(Path(swift).with_name('swiftc')) if '/' in swift else 'swiftc'
    run(swiftc, source / app['icon'], '-sdk', output('xcrun', '--sdk', 'macosx', '--show-sdk-path'), '-o', icon_tool, '-framework', 'AppKit')
    run(icon_tool, iconset)
    run('iconutil', '-c', 'icns', iconset, '-o', resources / 'AppIcon.icns')
    if app.get('sparkle', False):
        frameworks = list((source / '.build' / 'artifacts').glob('sparkle/Sparkle/Sparkle.xcframework/macos-*/Sparkle.framework'))
        if len(frameworks) != 1:
            raise ValueError('Expected one pinned Sparkle framework')
        embedded = bundle / 'Contents' / 'Frameworks' / 'Sparkle.framework'
        embedded.parent.mkdir()
        run('ditto', frameworks[0], embedded)
        shutil.copy2(frameworks[0].parents[2] / 'LICENSE', resources / 'Sparkle-LICENSE')
        from sparkle import sign_framework
        sign_framework(embedded, '-')
    # Ad-hoc development builds cannot load nested code under library validation.
    options = [] if app.get('sparkle', False) else ['--options', 'runtime']
    run('codesign', '--force', *options, '--sign', '-', bundle)
    run('codesign', '--verify', '--strict', bundle)
    archive = destination / 'unsigned.zip'
    archive.unlink(missing_ok=True)
    run('ditto', '-c', '-k', '--sequesterRsrc', '--keepParent', bundle, archive)
    print(f'Built {bundle}')
    return bundle


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('app', choices=APPS)
    parser.add_argument('--version')
    args = parser.parse_args()
    build(args.app, args.version)
