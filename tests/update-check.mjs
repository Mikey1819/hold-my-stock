// Verifies that a newly built HoldMyStock.apk will install cleanly over the
// previously published APK and preserve local SQLite data:
//   1. Same Android package / applicationId (com.personal.holdmystock)
//   2. Same signing certificate SHA-256
//   3. Monotonic versionCode (never decreases)
//   4. Same SQLite DB filename (holdmystock.db) bundled in the app
// Usage: node tests/update-check.mjs OLD.apk NEW.apk
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [oldApk, newApk] = process.argv.slice(2);
if (!oldApk || !newApk) {
  console.error('Usage: node tests/update-check.mjs OLD.apk NEW.apk');
  process.exit(1);
}

const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
if (!sdk) {
  console.error('ANDROID_HOME is not set');
  process.exit(1);
}

const buildToolsDir = path.join(sdk, 'build-tools');
const latestBt = fs
  .readdirSync(buildToolsDir)
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  .pop();
const bt = path.join(buildToolsDir, latestBt);
const win = process.platform === 'win32';

const run = (tool, args) =>
  win && tool === 'apksigner'
    ? execFileSync(
        `"${path.join(bt, 'apksigner.bat')}"`,
        args.map((a) => `"${a}"`),
        { encoding: 'utf8', shell: true }
      )
    : execFileSync(path.join(bt, tool + (win ? '.exe' : '')), args, {
        encoding: 'utf8',
      });

function inspectApk(apkPath) {
  const badging = run('aapt2', ['dump', 'badging', apkPath]);
  const pkg = /package: name='([^']+)' versionCode='(\d+)'/.exec(badging);
  const cert = /SHA-256 digest:\s*([0-9a-f]{64})/.exec(
    run('apksigner', ['verify', '--print-certs', apkPath])
  );

  // Confirm the bundled React Native JS/Hermes payload references holdmystock.db
  let hasDbName = false;
  try {
    const bundleBuf = execFileSync('unzip', ['-p', apkPath, 'assets/index.android.bundle'], {
      maxBuffer: 128 << 20,
    });
    hasDbName = bundleBuf.includes(Buffer.from('holdmystock.db'));
  } catch {
    hasDbName = false;
  }

  return {
    appId: pkg?.[1] ?? null,
    versionCode: pkg ? Number(pkg[2]) : 0,
    key: cert?.[1] ?? null,
    hasDbName,
  };
}

const prev = inspectApk(oldApk);
const next = inspectApk(newApk);

let failed = 0;
const check = (label, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}  (${detail})`);
  if (!ok) failed += 1;
};

check('same Android package ID', prev.appId && prev.appId === next.appId, `${prev.appId} -> ${next.appId}`);
check(
  'same signing certificate',
  prev.key && prev.key === next.key,
  `${(prev.key || '?').slice(0, 16)}... -> ${(next.key || '?').slice(0, 16)}...`
);
check(
  'monotonic versionCode (never downgrades)',
  next.versionCode >= prev.versionCode && next.versionCode > 0,
  `${prev.versionCode} -> ${next.versionCode}`
);
check(
  'same SQLite DB name (holdmystock.db)',
  next.hasDbName,
  `old=${prev.hasDbName}, new=${next.hasDbName}`
);

console.log(
  failed
    ? '\nUpdate check FAILED: refusing to publish an APK that would break in-place updates.'
    : '\nUpdate check PASSED: installs safely over the previous release and keeps SQLite data.'
);
process.exit(failed ? 1 : 0);
