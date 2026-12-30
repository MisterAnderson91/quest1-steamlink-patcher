// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MisterAnderson91
//
// Patch Steam Link VR for the Quest 1:
//   - manifest: cut com.oculus.supportedDevices down to names the Quest 1
//     runtime knows, and point the launcher activity at our subclass
//     com.valvesoftware.steamlink.SteamLinkQ1 (in classes2.dex), which
//     starts the VR activity on display 0
//   - assets/config: a Quest 1 headset entry and Quest 1 Touch controllers
//   - in-VR panels: their scripts are rewritten for the Quest 1's old WebView,
//     and a small fix in libvrlink_scene.so stops a crash when a
//     panel sends a message (the only change to Valve's own code)
// Everything else is copied byte-for-byte.

import { unzipSync } from 'https://cdn.jsdelivr.net/npm/fflate@0.8.3/esm/browser.js';

const ACTIVITY = 'com.valvesoftware.steamlink.SteamLink';
const ACTIVITY_Q1 = 'com.valvesoftware.steamlink.SteamLinkQ1';
const QUEST1_KNOWN_DEVICES = ['quest', 'quest2', 'questpro'];
const SIGNATURE_FILE = /^META-INF\/[^/]+\.(SF|RSA|DSA|EC|MF)$/i;

export class PatchError extends Error {}

/** Valve's APK has changed in a way this patcher doesn't know yet. */
export class UnsupportedApk extends PatchError {}

export const REPO = 'https://github.com/MisterAnderson91/quest1-steamlink-patcher';

/** A new bug report, filled in for a Steam Link version that isn't supported yet. */
export function reportUrl(version, logText = '') {
  const fields = {
    template: 'bug_report.yml', title: `Steam Link VR ${version} isn't supported yet`,
    tool: 'The web page', stage: 'Patching or signing', steamlink: version,
  };
  if (logText) fields.log = logText;
  return `${REPO}/issues/new?` + Object.entries(fields)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
}

const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder();

// --- Binary manifest string pool ---------------------------------------------

const RES_STRING_POOL_TYPE = 0x0001;
const RES_XML_START_ELEMENT_TYPE = 0x0102;
const UTF8_FLAG = 0x100;

function readLen(buf, pos, isUtf8) {
  if (isUtf8) {
    const n = buf[pos];
    return n & 0x80 ? [((n & 0x7f) << 8) | buf[pos + 1], pos + 2] : [n, pos + 1];
  }
  const v = new DataView(buf.buffer, buf.byteOffset);
  const n = v.getUint16(pos, true);
  return n & 0x8000 ? [((n & 0x7fff) << 16) | v.getUint16(pos + 2, true), pos + 4] : [n, pos + 2];
}

function readStringPool(axml) {
  const v = new DataView(axml.buffer, axml.byteOffset, axml.byteLength);
  const pos = v.getUint16(2, true);
  const type = v.getUint16(pos, true);
  const hdr = v.getUint16(pos + 2, true);
  const size = v.getUint32(pos + 4, true);
  if (type !== RES_STRING_POOL_TYPE) throw new UnsupportedApk('manifest: first chunk is not a string pool');
  const count = v.getUint32(pos + 8, true);
  const styles = v.getUint32(pos + 12, true);
  const flags = v.getUint32(pos + 16, true);
  const stringsStart = v.getUint32(pos + 20, true);
  if (styles) throw new UnsupportedApk('manifest: string pool has styles; not handled');
  const pool = axml.subarray(pos, pos + size);
  const isUtf8 = !!(flags & UTF8_FLAG);
  const strings = [];
  for (let i = 0; i < count; i++) {
    let p = stringsStart + v.getUint32(pos + hdr + 4 * i, true);
    if (isUtf8) {
      [, p] = readLen(pool, p, true);
      let blen;
      [blen, p] = readLen(pool, p, true);
      strings.push(fromUtf8.decode(pool.subarray(p, p + blen)));
    } else {
      let clen;
      [clen, p] = readLen(pool, p, false);
      strings.push(new TextDecoder('utf-16le').decode(pool.subarray(p, p + clen * 2)));
    }
  }
  return { strings, pos, hdr, size, count, flags, isUtf8, pool };
}

function encodeString(s, isUtf8) {
  if (isUtf8) {
    const len8 = (n) => (n < 0x80 ? [n] : [0x80 | (n >> 8), n & 0xff]);
    const b = utf8.encode(s);
    return Uint8Array.from([...len8(s.length), ...len8(b.length), ...b, 0]);
  }
  const out = [];
  const n = s.length;
  if (n < 0x8000) out.push(n & 0xff, n >> 8);
  else out.push((0x8000 | (n >> 16)) & 0xff, (0x8000 | (n >> 16)) >> 8, n & 0xff, (n >> 8) & 0xff);
  for (let i = 0; i < n; i++) out.push(s.charCodeAt(i) & 0xff, s.charCodeAt(i) >> 8);
  out.push(0, 0);
  return Uint8Array.from(out);
}

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

function writeStringPool(axml, sp, strings) {
  const encoded = strings.map((s) => encodeString(s, sp.isUtf8));
  let dataLen = encoded.reduce((n, e) => n + e.length, 0);
  const pad = -dataLen & 3;
  const newStart = sp.hdr + 4 * sp.count;
  const header = new Uint8Array(newStart);
  const hv = new DataView(header.buffer);
  header.set(sp.pool.subarray(0, sp.hdr)); // type/size fields fixed below; keeps any extra header bytes
  hv.setUint16(0, RES_STRING_POOL_TYPE, true);
  hv.setUint16(2, sp.hdr, true);
  hv.setUint32(4, newStart + dataLen + pad, true);
  hv.setUint32(8, sp.count, true);
  hv.setUint32(12, 0, true);
  hv.setUint32(16, sp.flags, true);
  hv.setUint32(20, newStart, true);
  hv.setUint32(24, 0, true);
  let off = 0;
  encoded.forEach((e, i) => { hv.setUint32(sp.hdr + 4 * i, off, true); off += e.length; });
  const pool = concat([header, ...encoded, new Uint8Array(pad)]);
  const rest = axml.subarray(sp.pos + sp.size);
  const out = concat([axml.subarray(0, sp.pos), pool, rest]);
  new DataView(out.buffer).setUint32(4, out.length, true);
  return out;
}

export function manifestVersion(axml) {
  const sp = readStringPool(axml);
  const v = new DataView(axml.buffer, axml.byteOffset, axml.byteLength);
  let pos = sp.pos + sp.size;
  while (pos < axml.length) {
    const type = v.getUint16(pos, true);
    const size = v.getUint32(pos + 4, true);
    if (type === RES_XML_START_ELEMENT_TYPE && sp.strings[v.getUint32(pos + 20, true)] === 'manifest') {
      const attrStart = v.getUint16(pos + 24, true);
      const attrSize = v.getUint16(pos + 26, true);
      const attrCount = v.getUint16(pos + 28, true);
      for (let i = 0; i < attrCount; i++) {
        const a = pos + 16 + attrStart + i * attrSize;
        const raw = v.getUint32(a + 8, true);
        if (sp.strings[v.getUint32(a + 4, true)] === 'versionName' && raw !== 0xffffffff) return sp.strings[raw];
      }
      return 'unknown';
    }
    pos += size;
  }
  return 'unknown';
}

function patchManifest(axml, log) {
  const sp = readStringPool(axml);
  const strings = [...sp.strings];

  const lists = strings.map((s, i) => i).filter((i) => {
    const s = strings[i];
    return s.includes('|') && s.split('|').every((t) => /^quest\w*$/.test(t));
  });
  if (lists.length !== 1) throw new UnsupportedApk(`manifest: expected one supportedDevices list, found ${lists.length}`);
  const old = strings[lists[0]];
  const kept = old.split('|').filter((d) => QUEST1_KNOWN_DEVICES.includes(d) && d !== 'quest');
  strings[lists[0]] = ['quest', ...kept].join('|');
  log(`supportedDevices: ${old} -> ${strings[lists[0]]}`);

  const acts = strings.map((s, i) => i).filter((i) => strings[i] === ACTIVITY);
  if (acts.length !== 1) throw new UnsupportedApk(`manifest: expected the ${ACTIVITY} activity once, found ${acts.length}`);
  strings[acts[0]] = ACTIVITY_Q1;
  log('launcher activity: SteamLinkQ1 (starts the VR part on display 0)');

  return writeStringPool(axml, sp, strings);
}

// --- Config JSON ---------------------------------------------------------------

const HMD_ANCHOR = '    "unknown": {\n';
const HMD_ENTRY = `    "vr_monterey": {
      "sTrackingSystem": "oculus",
      "sSerialNumber": "VRLINKHMDQUEST1",
      "sManufacturerName": "Oculus",
      "sModelNumber": "Oculus Quest",
      "sRenderModelName": "generic_hmd",
      "sResourceRoot": "vrlink",
      "sInputProfilePath": "{oculus}/input/rift_profile.json",
      "flLaserMouseHmdAngleDegrees": 0,
      "sControllerType": "rift",
      "sDeviceType": "oculus/VRLINKHMDQUEST1"
    },
`;

const CONTROLLER_REPLACEMENTS = [
  ['"VRLINKQ2_Controller_Left"', '"VRLINKQ1_Controller_Left"'],
  ['"VRLINKQ2_Controller_Right"', '"VRLINKQ1_Controller_Right"'],
  ['"oculus/VRLINKQ2_Controller_Left"', '"oculus/VRLINKQ1_Controller_Left"'],
  ['"oculus/VRLINKQ2_Controller_Right"', '"oculus/VRLINKQ1_Controller_Right"'],
  ['"Oculus Quest2 (Left Controller)"', '"Oculus Quest (Left Controller)"'],
  ['"Oculus Quest2 (Right Controller)"', '"Oculus Quest (Right Controller)"'],
  ['"oculus_quest2_controller_left"', '"oculus_quest_controller_left"'],
  ['"oculus_quest2_controller_right"', '"oculus_quest_controller_right"'],
];

function count(text, s) {
  return text.split(s).length - 1;
}

function patchHmdConfig(bytes) {
  let text = fromUtf8.decode(bytes);
  if (!text.includes('"vr_monterey"')) {
    if (count(text, HMD_ANCHOR) !== 1) throw new UnsupportedApk('hmd_config.json: expected exactly one "unknown" entry');
    text = text.replace(HMD_ANCHOR, HMD_ENTRY + HMD_ANCHOR);
  }
  JSON.parse(text);
  return utf8.encode(text);
}

function patchControllerConfig(bytes) {
  let text = fromUtf8.decode(bytes);
  for (const [old, now] of CONTROLLER_REPLACEMENTS) {
    if (count(text, old) !== 1) throw new UnsupportedApk(`controller_config.json: expected one ${old}`);
    text = text.replace(old, now);
  }
  JSON.parse(text);
  return utf8.encode(text);
}

// The in-VR panels (preflight warnings, loading, dashboard) are web pages shown
// in the system WebView. The Quest 1's is Chrome 74, which can't parse optional
// chaining (Chrome 80+), so every script, including the shared ipc.js that
// fills in the text and handles laser clicks, fails to load: blank panels with
// dead buttons. Rewrite each chain `x?.y.z()` as
// `(x == null ? void 0 : x.y.z())`, which short-circuits the same way.
const WEBUI_JS = /^assets\/webui\/.+\.js$/;
const OPTIONAL_CHAIN = /\?\.(?![0-9])/g;
// Other things Chrome 74 can't run, which aren't rewritten, only reported (in
// code, not strings or comments). quest1_patcher.py has the same list.
const TOO_NEW_JS = [
  ['??', /\?\?/g],                     // also ??=
  ['||=', /\|\|=/g],
  ['&&=', /&&=/g],
  ['?.', /\?\.(?![0-9])/g],            // optional chaining the rewrite left alone
  ['1_000', /(?<![\w$.])[0-9][0-9_]*_[0-9]/g],   // numeric separators
  ['#method()', /#[A-Za-z_$][\w$]*\s*\(/g],      // private methods (fields are fine)
  ['static {', /\bstatic\s*\{/g],
  ['.at()', /\.at\(/g],
  ['.replaceAll()', /\.replaceAll\(/g],
  ['.findLast()', /\.findLast(?:Index)?\(/g],
  ['Object.hasOwn()', /\bObject\.hasOwn\(/g],
  ['structuredClone()', /\bstructuredClone\(/g],
  ['Promise.any()', /\bPromise\.any\(/g],
];
const IDENT = /[A-Za-z0-9_$]/;
const BEFORE_REGEX = '(,=:[!&|?{};+-*%<>~^';
const isSpace = (c) => c !== undefined && /\s/.test(c);

/** 1 for each character of text that is code; 0 inside strings, template
 *  text, regex literals and comments. */
function codeMask(text) {
  const n = text.length;
  const mask = new Uint8Array(n);
  const depth = []; // per template being interpolated: open braces inside its ${ }
  let prev = '';    // the last code character that isn't whitespace

  // Skip template text; returns the index after its closing ` or after a ${
  // (then noted in depth).
  const template = (i) => {
    while (i < n) {
      if (text[i] === '\\') i += 2;
      else if (text[i] === '`') return i + 1;
      else if (text.startsWith('${', i)) { depth.push(0); return i + 2; }
      else i++;
    }
    return n;
  };

  let i = 0;
  while (i < n) {
    const c = text[i];
    if (text.startsWith('//', i)) {
      const j = text.indexOf('\n', i);
      i = j < 0 ? n : j;
    } else if (text.startsWith('/*', i)) {
      const j = text.indexOf('*/', i + 2);
      i = j < 0 ? n : j + 2;
    } else if (c === '"' || c === "'") {
      i++;
      while (i < n && text[i] !== c && text[i] !== '\n') i += text[i] === '\\' ? 2 : 1;
      i++;
      prev = c;
    } else if (c === '`') {
      i = template(i + 1);
      prev = c;
    } else if (c === '/' && (prev === '' || BEFORE_REGEX.includes(prev))) { // a regex, not a division
      i++;
      let inClass = false;
      while (i < n && text[i] !== '\n' && (inClass || text[i] !== '/')) {
        if (text[i] === '\\') i++;
        else if (text[i] === '[') inClass = true;
        else if (text[i] === ']') inClass = false;
        i++;
      }
      i++;
      prev = ')';
    } else if (c === '}' && depth.length && depth[depth.length - 1] === 0) { // the end of a ${ }
      depth.pop();
      i = template(i + 1);
      prev = '`';
    } else {
      if (depth.length && c === '{') depth[depth.length - 1]++;
      else if (depth.length && c === '}') depth[depth.length - 1]--;
      mask[i] = 1;
      if (!isSpace(c)) prev = c;
      i++;
    }
  }
  return mask;
}

/** Start of the member expression (a.b[c](d)...) that ends just before end. */
function receiverStart(text, mask, end) {
  let i = end;
  while (i > 0) {
    const c = text[i - 1];
    if (!mask[i - 1]) break;
    if (c === ')' || c === ']') {
      let depth = 0;
      while (i > 0) {
        i--;
        if (!mask[i]) continue;
        if (text[i] === ')' || text[i] === ']') depth++;
        else if (text[i] === '(' || text[i] === '[') {
          depth--;
          if (depth === 0) break;
        }
      }
      if (depth) throw new PatchError('webui: unbalanced brackets before ?.');
    } else if (IDENT.test(c) || c === '.') {
      i--;
    } else if (isSpace(c)) { // a chain can go on after a line break, before or after the dot
      let j = i - 1;
      while (j > 0 && isSpace(text[j - 1])) j--;
      if (j === 0 || !(text[i] === '.' || text[j - 1] === '.')) break;
      i = j;
    } else {
      break;
    }
  }
  if (text[i] === '.') throw new PatchError('webui: unsupported expression before ?.');
  return i;
}

/** Is there a `.name` or `?.` (not `...`, not a ternary like `a?.5:b`) at i? */
function isChainLink(text, i) {
  if (text.startsWith('?.', i)) return !/[0-9]/.test(text[i + 2] || '');
  return text[i] === '.' && text[i + 1] !== '.';
}

/** End of the rest of the chain (.b[c](d)?.e ...) that starts at i. */
function chainEnd(text, mask, i) {
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (!mask[i]) break;
    if (c === '(' || c === '[') {
      let depth = 0;
      while (i < n) {
        if (mask[i] && (text[i] === '(' || text[i] === '[')) depth++;
        else if (mask[i] && (text[i] === ')' || text[i] === ']')) {
          depth--;
          if (depth === 0) break;
        }
        i++;
      }
      if (depth) throw new PatchError('webui: unbalanced brackets after ?.');
      i++;
    } else if (IDENT.test(c)) {
      i++;
    } else if (isChainLink(text, i)) {
      i += c === '?' ? 2 : 1;
    } else {
      let j = i;
      while (j < n && isSpace(text[j])) j++;
      if (j === i || !isChainLink(text, j)) break; // a chain can go on after a line break
      i = j;
    }
  }
  return i;
}

// The scripts send messages back to libvrlink_scene.so, whose WebView thread
// reads them off its Looper queue by poking at the WebView's own classes:
// newer WebViews (obfuscated z5/U4/Z5) have the encoded message in a byte[]
// field "a"; otherwise it expects msg.obj to be a Pair whose first has a String
// field "b". On Chrome 74, Pair.first is the encoded byte[] itself, so that
// lookup aborts the app (JNI "fid == null") as soon as the page sends anything,
// e.g. a haptic when the laser touches a button. Patch the Pair branch to hand
// Pair.first straight to the byte[] decoder.
//
// The two code paths are found by what they do, not by their exact bytes, so a
// rebuild by Valve (new stack slots, registers or addresses; 2.0.25 moved the
// stack slots) doesn't break it. In the code, every JNIEnv call is
//   ldr xT, [x0]; ldr xT, [xT, #<function table offset>]; blr xT
// and the offsets are fixed by the JNI spec. Field names and signatures are
// found by following the adrp/add that load x2 and x3.
//   byte[] path: GetFieldID(cls, "a", "[B"); GetObjectField(obj, fid) -> mov xB, x0;
//                GetArrayLength(that result)...   <- the decoder starts here
//   Pair path:   GetObjectField(obj, Pair.first) -> mov xP, x0;   <- patched
//                GetObjectClass(that result); GetFieldID(cls, "b", "Ljava/lang/String;")
// The patch replaces `mov xP, x0` and the next instruction with
// `mov xB, x0; b <decoder>`. Each path must appear exactly once, both must read
// the same object (msg.obj), and the overwritten instruction must not be a
// branch target; otherwise nothing is patched. Same as quest1_patcher.py.
const WEBVIEW_LIB = 'lib/arm64-v8a/libvrlink_scene.so';
const JNI_GET_OBJECT_CLASS = 31 * 8;
const JNI_GET_FIELD_ID = 94 * 8;
const JNI_GET_OBJECT_FIELD = 95 * 8;
const JNI_GET_ARRAY_LENGTH = 171 * 8;

/** Does (w & mask) equal value? Unsigned, as JS bit operators are signed. */
const is = (w, mask, value) => ((w & mask) >>> 0) === value >>> 0;
const signExtend = (v, bits) => (v ^ (2 ** (bits - 1))) - 2 ** (bits - 1);

/** { segments: [{ off, vaddr, size }] of the executable segments, toOffset(vaddr) },
 *  or null if data isn't a 64-bit ARM ELF file. */
function elfCode(data) {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length < 64 || v.getUint32(0) !== 0x7f454c46 || data[4] !== 2 || data[5] !== 1
      || v.getUint16(18, true) !== 183) return null;
  const u64 = (pos) => Number(v.getBigUint64(pos, true));
  const phoff = u64(32);
  const phentsize = v.getUint16(54, true);
  const phnum = v.getUint16(56, true);
  const loads = [];
  for (let i = 0; i < phnum; i++) {
    const p = phoff + i * phentsize;
    const [type, flags, off, vaddr, size] = [v.getUint32(p, true), v.getUint32(p + 4, true), u64(p + 8), u64(p + 16), u64(p + 32)];
    if (type === 1 && off + size <= data.length) loads.push({ off, vaddr, size, flags }); // PT_LOAD
  }
  const toOffset = (va) => {
    const l = loads.find((s) => s.vaddr <= va && va < s.vaddr + s.size);
    return l ? l.off + va - l.vaddr : null;
  };
  return { segments: loads.filter((l) => l.flags & 1), toOffset };
}

/** Word indexes that a direct branch jumps to. */
function branchTargets(words) {
  const targets = new Set();
  words.forEach((w, i) => {
    if (is(w, 0x7c000000, 0x14000000)) targets.add(i + signExtend(w & 0x3ffffff, 26));                 // b, bl
    else if (is(w, 0x7e000000, 0x34000000) || is(w, 0xff000010, 0x54000000)) targets.add(i + signExtend((w >>> 5) & 0x7ffff, 19)); // cbz, cbnz, b.cond
    else if (is(w, 0x7e000000, 0x36000000)) targets.add(i + signExtend((w >>> 5) & 0x3fff, 14));       // tbz, tbnz
  });
  return targets;
}

/**
 * Every JNIEnv call: { i: word index of its blr, fn: function table offset,
 * args: what x1..x3 hold, ret: the register its result is moved to (null if
 * the next instruction isn't `mov xN, x0`) }. A register value is 'reg:n' (what
 * register n held when the block began), 'ret:i' (the result of the call at
 * i), 'str:s' (the address of string s), { addr } or undefined.
 */
function jniCalls(words, vaddr, targets, readString) {
  const calls = [];
  let regs = {};
  words.forEach((w, i) => {
    if (targets.has(i)) regs = {}; // a join: values from before it may not hold
    const rd = w & 31;
    if (is(w, 0x9f000000, 0x90000000)) {                         // adrp
      const imm = signExtend(((w >>> 29) & 3) | (((w >>> 5) & 0x7ffff) << 2), 21);
      regs[rd] = { addr: Math.floor((vaddr + 4 * i) / 4096) * 4096 + imm * 4096 };
    } else if (is(w, 0xffc00000, 0x91000000)) {                  // add xd, xn, #imm
      const src = regs[(w >>> 5) & 31];
      regs[rd] = src && src.addr !== undefined ? { addr: src.addr + ((w >>> 10) & 0xfff) } : undefined;
    } else if (is(w, 0xffe0ffe0, 0xaa0003e0)) {                  // mov xd, xm
      const m = (w >>> 16) & 31;
      regs[rd] = m in regs ? regs[m] : `reg:${m}`;
    } else if (is(w, 0xfffffc1f, 0xd63f0000)) {                  // blr xT
      const t = (w >>> 5) & 31;
      if (i >= 2 && words[i - 2] === (0xf9400000 | t) >>> 0
          && is(words[i - 1], 0xffc003ff, 0xf9400000 | (t << 5) | t)) {
        const args = {};
        for (const r of [1, 2, 3]) {
          const val = regs[r];
          args[r] = val && val.addr !== undefined ? `str:${readString(val.addr)}` : val;
        }
        const next = i + 1 < words.length ? words[i + 1] : 0;
        calls.push({ i, fn: ((words[i - 1] >>> 10) & 0xfff) * 8, args,
          ret: is(next, 0xffffffe0, 0xaa0003e0) ? next & 31 : null });
      }
      regs = { 0: `ret:${i}` };
    } else if (is(w, 0xfc000000, 0x94000000)) {                  // bl
      regs = { 0: `ret:${i}` };
    } else if (is(w, 0xfc000000, 0x14000000) || is(w, 0xfffffc1f, 0xd61f0000) || is(w, 0xfffffc1f, 0xd65f0000)) {
      regs = {};                                                 // b, br, ret
    } else {
      delete regs[rd]; // anything else may write its Rd/Rt
    }
  });
  return calls;
}

/** { at: file offset, patch: the 8 bytes to write there } or { why } it can't be patched. */
function findWebviewPatch(data) {
  const elf = elfCode(data);
  if (!elf) return { why: 'not a 64-bit ARM library' };
  const readString = (va) => {
    const off = elf.toOffset(va);
    if (off === null) return null;
    const end = data.subarray(off, off + 256).indexOf(0);
    return end < 0 ? null : String.fromCharCode(...data.subarray(off, off + end));
  };
  const isReg = (val) => typeof val === 'string' && val.startsWith('reg:');
  const decoders = [];
  const pairs = [];
  for (const { off, vaddr, size } of elf.segments) {
    const v = new DataView(data.buffer, data.byteOffset + off, size - (size % 4));
    const words = new Uint32Array(v.byteLength / 4);
    for (let i = 0; i < words.length; i++) words[i] = v.getUint32(4 * i, true);
    const targets = branchTargets(words);
    const calls = jniCalls(words, vaddr, targets, readString);
    calls.forEach((c, k) => {
      if (c.fn !== JNI_GET_FIELD_ID) return;
      if (c.args[2] === 'str:a' && c.args[3] === 'str:[B' && k + 2 < calls.length) {
        const [get, length] = [calls[k + 1], calls[k + 2]];
        if (get.fn === JNI_GET_OBJECT_FIELD && get.ret !== null && isReg(get.args[1])
            && length.fn === JNI_GET_ARRAY_LENGTH && length.args[1] === `ret:${get.i}`) {
          decoders.push({ off, target: get.i + 2, reg: get.ret, obj: get.args[1] });
        }
      } else if (c.args[2] === 'str:b' && c.args[3] === 'str:Ljava/lang/String;' && k >= 2) {
        const [get, cls] = [calls[k - 2], calls[k - 1]];
        if (get.fn === JNI_GET_OBJECT_FIELD && get.ret !== null && isReg(get.args[1])
            && cls.fn === JNI_GET_OBJECT_CLASS && cls.args[1] === `ret:${get.i}` && !targets.has(get.i + 2)) {
          pairs.push({ off, at: get.i + 1, obj: get.args[1] });
        }
      }
    });
  }
  if (decoders.length !== 1 || pairs.length !== 1) {
    return { why: `expected one byte[] and one Pair code path, found ${decoders.length} and ${pairs.length}` };
  }
  const [dec, pair] = [decoders[0], pairs[0]];
  if (dec.off !== pair.off || dec.obj !== pair.obj) return { why: "the byte[] and Pair code paths don't match" };
  const patch = new Uint8Array(8);
  const pv = new DataView(patch.buffer);
  pv.setUint32(0, (0xaa0003e0 | dec.reg) >>> 0, true);                                  // mov xB, x0
  pv.setUint32(4, (0x14000000 | ((dec.target - (pair.at + 1)) & 0x3ffffff)) >>> 0, true); // b decoder
  return { at: pair.off + 4 * pair.at, patch };
}

/** { data: the patched library } or { why } it couldn't be patched. */
function patchWebviewLib(data) {
  const { at, patch, why } = findWebviewPatch(data);
  if (why) return { why };
  const out = data.slice();
  out.set(patch, at);
  return { data: out };
}

/** Returns { data: the rewritten script, tooNew: syntax in it that is still too new }. */
function patchWebuiJs(bytes) {
  let text = fromUtf8.decode(bytes);
  let mask;
  for (;;) {
    mask = codeMask(text);
    let m;
    let recvEnd;
    OPTIONAL_CHAIN.lastIndex = 0;
    while ((m = OPTIONAL_CHAIN.exec(text))) {
      recvEnd = m.index;
      while (recvEnd > 0 && isSpace(text[recvEnd - 1])) recvEnd--;
      if (mask[m.index] && recvEnd > 0 && mask[recvEnd - 1] && /[A-Za-z0-9_$)\]]/.test(text[recvEnd - 1])) break;
    }
    if (!m) break;
    const after = m.index + 2;
    const start = receiverStart(text, mask, recvEnd);
    const end = chainEnd(text, mask, after);
    const recv = text.slice(start, recvEnd);
    const dot = text[after] === '(' || text[after] === '[' ? '' : '.';
    text = `${text.slice(0, start)}(${recv} == null ? void 0 : ${recv}${dot}${text.slice(after, end)})${text.slice(end)}`;
  }
  const tooNew = TOO_NEW_JS.filter(([, pattern]) => [...text.matchAll(pattern)].some((m) => mask[m.index]))
    .map(([label]) => label);
  return { data: utf8.encode(text), tooNew };
}

// --- APK ---------------------------------------------------------------------

/**
 * Inspect an APK without patching it: { version, patched }. patched is true
 * for an APK already patched and signed by this page or quest1_patcher.py
 * (both sign as META-INF/QUEST1.SF); it can be installed as it is.
 */
export function inspectApk(apkBytes) {
  const names = [];
  let files;
  try {
    files = unzipSync(apkBytes, { filter: (f) => { names.push(f.name); return f.name === 'AndroidManifest.xml'; } });
  } catch (e) {
    throw new PatchError(`not a valid APK (zip): ${e.message}`);
  }
  if (!files['AndroidManifest.xml']) throw new PatchError('not an APK: no AndroidManifest.xml');
  return {
    version: manifestVersion(files['AndroidManifest.xml']),
    patched: names.includes('META-INF/QUEST1.SF'),
  };
}

/**
 * Patch a Steam Link VR APK. Returns { version, entries, problems }, where
 * entries is an ordered list of { name, data, store } (store: keep
 * uncompressed), without any old signature files, and problems lists what
 * couldn't be patched (the APK still works, but its in-VR panels may be blank).
 * Sign with apksign.js before installing. Throws UnsupportedApk (with .version)
 * if Valve's APK has changed so much it can't be patched at all.
 */
export function patchApk(apkBytes, classes2Dex, log = () => {}) {
  const compression = {};
  let files;
  try {
    files = unzipSync(apkBytes, { filter: (f) => { compression[f.name] = f.compression; return true; } });
  } catch (e) {
    throw new PatchError(`not a valid APK (zip): ${e.message}`);
  }
  const manifest = files['AndroidManifest.xml'];
  if (!manifest || !files['classes.dex']) throw new PatchError('not an APK: no AndroidManifest.xml or classes.dex');
  if ('classes2.dex' in files) throw new PatchError('this APK already has classes2.dex; is it already patched?');

  const version = manifestVersion(manifest);
  log(`Steam Link VR ${version}`);

  let patched;
  try {
    for (const name of ['assets/config/controller_config.json', 'assets/config/hmd_config.json']) {
      if (!files[name]) throw new UnsupportedApk(`${name} not found in the APK`);
    }
    patched = {
      'AndroidManifest.xml': patchManifest(manifest, log),
      'assets/config/hmd_config.json': patchHmdConfig(files['assets/config/hmd_config.json']),
      'assets/config/controller_config.json': patchControllerConfig(files['assets/config/controller_config.json']),
    };
  } catch (e) {
    if (e instanceof UnsupportedApk) e.version = version;
    throw e;
  }
  log('headset and controllers: identify as Oculus Quest (Quest 1)');

  // Problems that leave the in-VR panels blank; the APK is still usable.
  const problems = [];
  const lib = files[WEBVIEW_LIB] ? patchWebviewLib(files[WEBVIEW_LIB]) : { why: `${WEBVIEW_LIB} not found in the APK` };
  if (lib.data) {
    patched[WEBVIEW_LIB] = lib.data;
    for (const name of Object.keys(files)) {
      if (!WEBUI_JS.test(name)) continue;
      try {
        const js = patchWebuiJs(files[name]);
        patched[name] = js.data;
        for (const tok of js.tooNew) problems.push(`${name} uses "${tok}", which the Quest 1 WebView can't run`);
      } catch (e) {
        if (!(e instanceof PatchError)) throw e;
        problems.push(`${name} couldn't be rewritten (${e.message})`);
      }
    }
    log(problems.length ? 'in-VR panels: patched, with WARNINGS (see below)'
      : 'in-VR panels: made to work with the Quest 1 WebView');
  } else {
    problems.unshift(`the in-VR panel fix couldn't be applied: ${lib.why}`);
    log('in-VR panels: NOT patched (see below)');
  }

  const entries = [];
  for (const name of Object.keys(files)) {
    if (SIGNATURE_FILE.test(name) || name.endsWith('/')) continue;
    entries.push({ name, data: patched[name] || files[name], store: compression[name] === 0 });
  }
  entries.push({ name: 'classes2.dex', data: classes2Dex, store: false });
  return { version, entries, problems };
}
