// Fails when the native fingerprint differs from the committed baseline
// (fingerprint.json). Run with --write to accept the current one.
//
//   pnpm fingerprint:check
//   pnpm fingerprint:write
//
// runtimeVersion uses the "appVersion" policy, so an OTA reaches every build
// with the same app.json "version". A PR that touches something shipped in
// the binary (native module, SDK, config plugin, permissions) without bumping
// that version would push JS to builds that lack the native side, and crash.
// The baseline keeps every source so the failure names the file that moved.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const projectRoot = resolve(new URL('..', import.meta.url).pathname);
const require = createRequire(resolve(projectRoot, 'package.json'));
const { createFingerprintAsync, diffFingerprints } = require('@expo/fingerprint');

const PLATFORMS = ['ios', 'android'];
const baselinePath = resolve(projectRoot, 'fingerprint.json');
const write = process.argv.includes('--write');

const current = {};
for (const platform of PLATFORMS) {
  current[platform] = await createFingerprintAsync(projectRoot, {
    platforms: [platform],
    silent: true,
  });
}

if (write) {
  writeFileSync(baselinePath, JSON.stringify(current, null, 2) + '\n');
  for (const platform of PLATFORMS) console.log(`${platform}: ${current[platform].hash} (written)`);
  process.exit(0);
}

if (!existsSync(baselinePath)) {
  console.error(`No baseline at ${baselinePath}. Run: pnpm fingerprint:write`);
  process.exit(1);
}
const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
let failed = false;
for (const platform of PLATFORMS) {
  const before = baseline[platform];
  const after = current[platform];
  if (before?.hash === after.hash) {
    console.log(`${platform}: ${after.hash} ✓`);
    continue;
  }
  failed = true;
  console.error(`${platform}: ${before?.hash ?? '(none)'} → ${after.hash}`);
  if (before) {
    for (const change of diffFingerprints(before, after)) {
      const src = change.addedSource ?? change.removedSource ?? change.afterSource;
      const what = src.type === 'file' || src.type === 'dir' ? src.filePath : src.id;
      console.error(`  ${change.op.padEnd(8)} ${what} (${src.reasons.join(', ')})`);
    }
  }
}
if (failed) {
  console.error(`
The native fingerprint moved. Decide which case this is:
  - native change (module, SDK, config plugin, permissions): bump "version"
    in app.json (it is the runtimeVersion), run \`pnpm fingerprint:write\`,
    and ship a TestFlight build: OTAs after this merge only reach that build.
  - not native (eas.json, package.json scripts, tooling): run
    \`pnpm fingerprint:write\` and commit.`);
  process.exit(1);
}
