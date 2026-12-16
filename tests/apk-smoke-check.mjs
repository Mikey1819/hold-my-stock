// Verifies that a built HoldMyStock.apk contains all critical reflection-loaded
// Expo/Android native classes in its DEX bytecode and the bundled Hermes payload,
// catching R8 class-stripping crashes before the APK is ever published.
// Usage: node tests/apk-smoke-check.mjs HoldMyStock.apk
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import zlib from 'node:zlib';

const [apkPath] = process.argv.slice(2);
if (!apkPath || !fs.existsSync(apkPath)) {
  console.error('Usage: node tests/apk-smoke-check.mjs <path-to-apk>');
  process.exit(1);
}

/** Minimal zero-dependency ZIP central-directory reader (works on Windows & Linux). */
function readZipEntries(filePath) {
  const buf = fs.readFileSync(filePath);
  // Locate End of Central Directory (EOCD) signature 0x06054b50 from end of file
  let eocd = -1;
  const minPos = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Invalid APK/ZIP archive (missing EOCD)');

  const cdCount = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  const entries = new Map();

  for (let i = 0; i < cdCount; i++) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error('Corrupt ZIP central directory');
    }
    const method = buf.readUInt16LE(offset + 10);
    const compSize = buf.readUInt32LE(offset + 20);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localOff = buf.readUInt32LE(offset + 42);
    const name = buf.toString('utf8', offset + 46, offset + 46 + nameLen);
    entries.set(name, { method, compSize, localOff });
    offset += 46 + nameLen + extraLen + commentLen;
  }

  return {
    names: Array.from(entries.keys()),
    read(name) {
      const e = entries.get(name);
      if (!e) return null;
      const lNameLen = buf.readUInt16LE(e.localOff + 26);
      const lExtraLen = buf.readUInt16LE(e.localOff + 28);
      const dataStart = e.localOff + 30 + lNameLen + lExtraLen;
      const slice = buf.subarray(dataStart, dataStart + e.compSize);
      if (e.method === 0) return slice;
      if (e.method === 8) return zlib.inflateRawSync(slice);
      throw new Error(`Unsupported ZIP compression method ${e.method} for ${name}`);
    },
  };
}

/** Parse class descriptor table directly from a DEX binary buffer. */
function readDexClasses(data) {
  const strCnt = data.readUInt32LE(56);
  const strOff = data.readUInt32LE(60);
  const typCnt = data.readUInt32LE(64);
  const typOff = data.readUInt32LE(68);
  const clsCnt = data.readUInt32LE(96);
  const clsOff = data.readUInt32LE(100);

  const strings = new Array(strCnt);
  for (let i = 0; i < strCnt; i++) {
    let p = data.readUInt32LE(strOff + i * 4);
    while (data[p] & 0x80) p += 1;
    p += 1;
    const end = data.indexOf(0, p);
    strings[i] = data.toString('utf8', p, end);
  }

  const types = new Array(typCnt);
  for (let i = 0; i < typCnt; i++) {
    types[i] = strings[data.readUInt32LE(typOff + i * 4)];
  }

  const classes = new Set();
  for (let i = 0; i < clsCnt; i++) {
    const desc = types[data.readUInt32LE(clsOff + i * 32)];
    if (desc && desc.startsWith('L') && desc.endsWith(';')) {
      classes.add(desc.slice(1, -1).replace(/\//g, '.'));
    }
  }
  return classes;
}

const zip = readZipEntries(apkPath);
const dexNames = zip.names.filter((n) => /^classes\d*\.dex$/.test(n)).sort();
const allClasses = new Set();
for (const d of dexNames) {
  for (const c of readDexClasses(zip.read(d))) {
    allClasses.add(c);
  }
}

const bundle = zip.read('assets/index.android.bundle');
const requiredClasses = [
  'com.personal.holdmystock.MainApplication',
  'com.personal.holdmystock.MainActivity',
  'expo.modules.ExpoModulesPackageList',
  'expo.modules.ExpoModulesV2ModuleList',
  'expo.modules.sqlite.SQLiteModule',
  'expo.modules.sqlite.NativeDatabase',
  'expo.modules.securestore.SecureStoreModule',
  'expo.modules.splashscreen.SplashScreenModule',
  'expo.modules.taskmanager.TaskManagerModule',
  'expo.modules.backgroundtask.BackgroundTaskModule',
  'expo.modules.notifications.NotificationsPackage',
];

let failed = 0;
const check = (label, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}  (${detail})`);
  if (!ok) failed += 1;
};

check(
  'Hermes Android JS bundle present',
  Boolean(bundle && bundle.length > 500_000),
  bundle ? `${(bundle.length / 1024 / 1024).toFixed(2)} MB` : 'missing'
);
check(
  'SQLite DB filename bundled (holdmystock.db)',
  Boolean(bundle && bundle.includes(Buffer.from('holdmystock.db'))),
  'checked in index.android.bundle'
);

const missingClasses = requiredClasses.filter((cls) => !allClasses.has(cls));
check(
  'critical Expo/Android runtime classes unstripped in DEX',
  missingClasses.length === 0,
  missingClasses.length === 0
    ? `all ${requiredClasses.length} present across ${dexNames.length} DEX file(s)`
    : `MISSING: ${missingClasses.join(', ')}`
);

// Optional sanity print of package badging if ANDROID_HOME/aapt2 is available
if (process.env.ANDROID_HOME) {
  try {
    const btDir = `${process.env.ANDROID_HOME}/build-tools`;
    const latest = fs.readdirSync(btDir).sort().pop();
    const out = execFileSync(`${btDir}/${latest}/aapt2`, ['dump', 'badging', apkPath], {
      encoding: 'utf8',
    });
    const pkgLine = out.split('\n')[0]?.trim();
    if (pkgLine) console.log(`INFO  ${pkgLine}`);
  } catch {
    // optional
  }
}

console.log(
  failed
    ? '\nAPK smoke check FAILED: refusing to publish an APK missing critical runtime classes.'
    : '\nAPK smoke check PASSED: all reflection-loaded native classes and JS bundle verified.'
);
process.exit(failed ? 1 : 0);
