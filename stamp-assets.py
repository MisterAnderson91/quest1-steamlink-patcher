#!/usr/bin/env python3
"""Build docs/ipv6-workaround/ and stamp the pages' links with content hashes.

docs/ipv6-workaround/index.html is generated from docs/index.html (don't
edit it by hand): the same page and scripts, but with its own classes2.dex
(source in payload/ipv6-workaround/) and a notice at the top.

GitHub Pages lets browsers cache every file for 10 minutes (and Chrome can
keep an ES module longer), so after an update a page could run an old
apkpatch.js or classes2.dex. Each reference gets "?v=<first 10 hex digits
of the file's sha256>", so a changed file has a new URL. Run before
committing changes under docs/ (after build-module.sh, if the module changed:
versions shown on the pages are set below).
"""
import hashlib
import re
import zipfile
from pathlib import Path

DOCS = Path(__file__).resolve().parent / 'docs'
ASSETS = ('apkpatch.js', 'apksign.js', 'adb.js', 'classes2.dex', 'q1_steamlink_usb.zip')
REF = re.compile(r"""(['"])((?:\.\.?/)?)(%s)(?:\?v=[0-9a-f]*)?\1""" % '|'.join(map(re.escape, ASSETS)))

# Shown at the top of the pages: (version, release date). Raise a version, and
# set its date, whenever what it makes or installs changes; not for page text.
PATCHER = ('1.1', '30 December 2026')
WORKAROUND_VERSION = ('1.1', '31 December 2026')
MODULE = ('1.4', '31 December 2026')

NOTICE = '''  <div class="card warning" id="workaround-notice">
    <p><strong>Only use this version if the one on the <a href="../">main page</a> isn't working</strong>
      and Steam Link shows error 450, "Host not responding". It gets around a temporary Steam Link bug by
      using your PC's IPv4 address instead of its IPv6 one. Choose the original app from SteamVR
      in step 1, not one you've already patched. Once Valve fixes the bug, go back to the main version; it
      installs over this one.</p>
    <p class="muted"><strong>Notice dated 31 December 2026.</strong> The earliest report we found is from
      <a href="https://steamcommunity.com/app/250820/discussions/3/650367628957835414/">12 November 2026</a>
      (SteamVR 2.18.4, Steam Link 2.0.25), and it still happened on 31 December 2026 (SteamVR 2.19.7, Steam
      Link 2.0.25). If you have newer versions, it may already be fixed, so try the main page first.</p>
  </div>

'''

# (text on the main page, text on the workaround page, times it appears)
WORKAROUND = (
    (f'<strong>patcher v{PATCHER[0]}</strong> ({PATCHER[1]}), ',
     f'<strong>patcher v{PATCHER[0]}</strong> ({PATCHER[1]}), <strong>IPv6 workaround '
     f'v{WORKAROUND_VERSION[0]}</strong> ({WORKAROUND_VERSION[1]}), ', 1),
    ('<title>Quest 1 Steam Link Patcher</title>\n',
     '<title>Quest 1 Steam Link Patcher (IPv6 workaround)</title>\n<meta name="robots" content="noindex">\n', 1),
    ('  <div class="card warning" id="browser-warning" hidden>\n',
     NOTICE + '  <div class="card warning" id="browser-warning" hidden>\n', 1),
    ("'./", "'../", None),
    ('q1_steamlink_usb.zip', '../q1_steamlink_usb.zip', 2),
    ('href="signing-key.pem"', 'href="../signing-key.pem"', 1),
    ('loadProjectKey()', "loadProjectKey('../signing-key.pem')", 1),
    ('href="previous-version/"', 'href="../previous-version/"', 1),
    ('-quest1.apk`', '-quest1-ipv6-workaround.apk`', 1),
    ('''If that isn't an option, use the
          <a href="ipv6-workaround/">IPv6 workaround version</a> of this page.</p>
''', '''This version of the patcher
          should make that unnecessary.</p>
''', 1),
    ('''        <h3>Quest 1 identity</h3>
''', '''        <h3>IPv4 instead of IPv6 (this version only)</h3>
        <p>When Steam gives the headset both an IPv4 and an IPv6 address for your PC on the same connection
          (Wi-Fi or a USB cable), the IPv6 one is dropped, unless the PC says SteamVR's IPv4 port is closed.
          A connection that only has IPv6 is left alone.</p>
      </div>
      <div>
        <h3>Quest 1 identity</h3>
''', 1),
)


def build_workaround_page():
    text = (DOCS / 'index.html').read_text()
    for old, new, times in WORKAROUND:
        found = text.count(old)
        if not found or (times and found != times):
            raise SystemExit(f'ipv6-workaround: expected {times or "some"} of {old!r} in index.html, found {found}')
        text = text.replace(old, new)
    (DOCS / 'ipv6-workaround' / 'index.html').write_text(text)


def stamp_page(page):
    text = page.read_text()

    def stamp(m):
        file = page.parent / (m.group(2) + m.group(3))
        if not file.exists():
            raise SystemExit(f'{page.relative_to(DOCS)}: {m.group(3)} is referenced but missing')
        digest = hashlib.sha256(file.read_bytes()).hexdigest()[:10]
        return f'{m.group(1)}{m.group(2)}{m.group(3)}?v={digest}{m.group(1)}'

    new, count = REF.subn(stamp, text)
    if new != text:
        page.write_text(new)
    print(f'{page.relative_to(DOCS)}: {count} references{" (updated)" if new != text else ""}')


def stamp_versions():
    page = DOCS / 'index.html'
    with zipfile.ZipFile(DOCS / 'q1_steamlink_usb.zip') as z:
        module = re.search(r'^version=v(\S+)$', z.read('module.prop').decode(), re.M).group(1)
    if module != MODULE[0]:
        raise SystemExit(f'the module zip is v{module}: update MODULE (version and date) in stamp-assets.py')
    script = re.search(r"^VERSION = '([^']+)'", (DOCS.parent / 'quest1_patcher.py').read_text(), re.M).group(1)
    if script != PATCHER[0]:
        raise SystemExit(f'quest1_patcher.py is v{script}, PATCHER in stamp-assets.py is v{PATCHER[0]}')
    line = (f'Current versions: <strong>patcher v{PATCHER[0]}</strong> ({PATCHER[1]}), '
            f'<strong>wired streaming module v{module}</strong> ({MODULE[1]})')
    text, count = re.subn(r'(id="versions">).*?(</p>)', lambda m: m.group(1) + line + m.group(2), page.read_text())
    if count != 1:
        raise SystemExit(f'index.html: expected one versions line, found {count}')
    page.write_text(text)
    print(f'patcher v{PATCHER[0]}, workaround v{WORKAROUND_VERSION[0]}, module v{module}')


stamp_versions()
stamp_page(DOCS / 'index.html')
build_workaround_page()
stamp_page(DOCS / 'ipv6-workaround' / 'index.html')
