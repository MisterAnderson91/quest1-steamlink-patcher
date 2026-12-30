#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 MisterAnderson91
"""Regression test for the patcher. Run it with every Steam Link APK you have,
straight from SteamVR (drivers/vrlink/resources/android-steamlinkvr-release.apk):

    python3 tests/test_patcher.py APK [APK ...]

For each APK it checks that:
  - the script patches it with no problems (no warnings, no errors);
  - for builds in tests/known_versions.json, the in-VR panel patch is exactly
    the one checked by hand;
  - broken copies of it (a renamed field in the library, a changed controller
    config) are refused with a clear reason rather than patched wrongly;
  - the web page's apkpatch.js, run in headless Chrome, gives the same version,
    problems and byte-identical patched files as the script.

The JS check needs Chrome or Chromium (set CHROME=/path/to/chrome if it isn't
found) and internet access for fflate from jsdelivr; --no-js skips it. The APKs
are Valve's, so they aren't in the repo.
"""
import argparse
import hashlib
import html
import http.server
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import urllib.parse
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import quest1_patcher as q  # noqa: E402

q.log = lambda msg: None   # keep the patcher quiet; the test prints its own results
KNOWN = {v['lib_sha256']: v for v in json.loads((ROOT / 'tests' / 'known_versions.json').read_text())['versions']}

failures = []


def check(ok, what):
    print(f'  {"ok  " if ok else "FAIL"} {what}')
    if not ok:
        failures.append(what)


def python_result(apk):
    """What the script makes of an APK, in the same form as js-check.html."""
    version, _ = q.inspect_apk(apk)
    try:
        entries, problems = q._patch_entries(apk)
    except q.UnsupportedApk as e:
        return {'error': str(e), 'unsupported': True, 'version': version}
    except q.PatchError as e:
        return {'error': str(e), 'unsupported': False, 'version': version}
    digests = {name: hashlib.sha256(data).hexdigest() for name, data, _ in entries}
    return {'version': version, 'problems': problems, 'digests': digests}


def broken_copy(apk, out, name, old, new):
    """A copy of apk with old replaced by new in the entry name."""
    with zipfile.ZipFile(apk) as z, zipfile.ZipFile(out, 'w') as o:
        for info in z.infolist():
            data = z.read(info.filename)
            if info.filename == name:
                if old not in data:
                    raise SystemExit(f'{apk}: {old!r} not in {name}; update the test')
                data = data.replace(old, new)
            o.writestr(info, data)
    return out


def find_chrome():
    candidates = [os.environ.get('CHROME'),
                  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
                  '/Applications/Chromium.app/Contents/MacOS/Chromium',
                  r'C:\Program Files\Google\Chrome\Application\chrome.exe',
                  r'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe']
    candidates += [shutil.which(n) for n in ('google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser')]
    return next((c for c in candidates if c and Path(c).is_file()), None)


def js_results(chrome, apks):
    """Run tests/js-check.html on the APKs in headless Chrome."""
    files = {f'/apk/{i}.apk': Path(a).resolve() for i, a in enumerate(apks)}

    class Handler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(ROOT), **kwargs)

        def translate_path(self, path):
            path = urllib.parse.urlparse(path).path
            return str(files[path]) if path in files else super().translate_path(path)

        def end_headers(self):
            self.send_header('Cache-Control', 'no-store')
            super().end_headers()

        def log_message(self, *args):
            pass

    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        query = '&'.join('apk=' + urllib.parse.quote(f) for f in files)
        url = f'http://127.0.0.1:{server.server_port}/tests/js-check.html?{query}'
        with tempfile.TemporaryDirectory() as profile:
            dom = subprocess.run([chrome, '--headless=new', '--disable-gpu', f'--user-data-dir={profile}',
                                  '--virtual-time-budget=300000', '--dump-dom', url],
                                 capture_output=True, text=True, timeout=600).stdout
    finally:
        server.shutdown()
    found = re.findall(r'<pre id="result">(.*?)</pre>', dom, re.S)
    if not found or found[-1] == 'running':
        raise SystemExit('the JS check didn\'t finish in headless Chrome:\n' + dom[-2000:])
    return json.loads(html.unescape(found[-1]))


def compare(py, js, label):
    """The page must agree with the script (classes2.dex is a stub in the JS check)."""
    if 'digests' in py and 'digests' in js:
        py_d = {k: v for k, v in py['digests'].items() if k != 'classes2.dex'}
        js_d = {k: v for k, v in js['digests'].items() if k != 'classes2.dex'}
        differ = sorted(k for k in set(py_d) | set(js_d) if py_d.get(k) != js_d.get(k))
        check(not differ, f'{label}: page and script give identical files'
              + (f' (differ: {", ".join(differ[:5])})' if differ else ''))
        check(py['problems'] == js['problems'], f'{label}: page and script report the same problems')
    else:
        check(py.get('unsupported') == js.get('unsupported') and py.get('version') == js.get('version'),
              f'{label}: page and script both refuse it the same way')


def main():
    p = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    p.add_argument('apks', nargs='+', help='Steam Link APKs from SteamVR')
    p.add_argument('--no-js', action='store_true', help="don't run the web page's code in headless Chrome")
    args = p.parse_args()

    with tempfile.TemporaryDirectory() as tmp:
        cases = []   # (label, apk, what to expect: 'clean', 'panels' or 'unsupported')
        for i, apk in enumerate(args.apks):
            version, already = q.inspect_apk(apk)
            if already:
                raise SystemExit(f'{apk} is already patched; give the APK straight from SteamVR')
            cases.append((f'{version}', apk, 'clean'))
            cases.append((f'{version} with a renamed field', broken_copy(
                apk, Path(tmp, f'{i}-lib.apk'), q.WEBVIEW_LIB, b'Ljava/lang/String;\0', b'Ljava/lang/Strinx;\0'), 'panels'))
            cases.append((f'{version} with a changed controller config', broken_copy(
                apk, Path(tmp, f'{i}-cfg.apk'), 'assets/config/controller_config.json',
                b'"oculus_quest2_controller_left"', b'"oculus_quest2_ctl_left"'), 'unsupported'))

        py = {}
        for label, apk, expect in cases:
            print(label)
            r = py[label] = python_result(apk)
            if expect == 'clean':
                check('digests' in r and not r['problems'], 'patched with no problems'
                      + (f': {r.get("problems") or r.get("error")}' if r.get('problems') or r.get('error') else ''))
                with zipfile.ZipFile(apk) as z:
                    lib = z.read(q.WEBVIEW_LIB)
                known = KNOWN.get(hashlib.sha256(lib).hexdigest())
                if known:
                    at, patch = q.find_webview_patch(lib)
                    check(at == int(known['offset'], 16) and patch.hex() == known['patch'],
                          f'panel patch matches the one checked by hand for {known["version"]}')
                else:
                    print('  note: this libvrlink_scene.so isn\'t in tests/known_versions.json yet; '
                          'check the patch by hand, then add it')
            elif expect == 'panels':
                check('digests' in r and any('panel fix couldn\'t be applied' in p for p in r['problems']),
                      'the panel fix is refused, the rest still patched')
            else:
                check(r.get('unsupported') is True, 'refused as an unsupported version')

        if args.no_js:
            print('JS check skipped (--no-js)')
        else:
            chrome = find_chrome()
            if not chrome:
                raise SystemExit('Chrome not found: set CHROME=/path/to/chrome, or use --no-js')
            print('Web page (headless Chrome)')
            js = js_results(chrome, [apk for _, apk, _ in cases])
            for (label, _, _), r in zip(cases, js):
                compare(py[label], r, label)

    print(f'\n{len(failures)} failure(s)' if failures else '\nAll passed')
    return 1 if failures else 0


if __name__ == '__main__':
    sys.exit(main())
