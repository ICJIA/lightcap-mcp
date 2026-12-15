import { readFileSync } from 'fs';
import { createRequire } from 'module';
import { execFile } from 'child_process';

export const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));

// Resolve through Node's module algorithm rather than a fixed relative path:
// under npx/npm flat installs, lighthouse is hoisted to a parent node_modules
// (not ./node_modules/lighthouse), so a '../node_modules/...' path fails there
// and version reporting silently degrades to "unknown".
export function installedLighthouseVersion() {
  try {
    const lhPkg = JSON.parse(readFileSync(createRequire(import.meta.url).resolve('lighthouse/package.json')));
    return lhPkg.version;
  } catch {
    return 'unknown';
  }
}

// axe-core is not a direct dependency: Lighthouse pins and bundles its own
// copy, so resolve it from Lighthouse's location (which also handles nested
// installs where axe-core is not hoisted).
export function installedAxeVersion() {
  try {
    const req = createRequire(import.meta.url);
    const fromLh = createRequire(req.resolve('lighthouse/package.json'));
    return JSON.parse(readFileSync(fromLh.resolve('axe-core/package.json'))).version;
  } catch {
    return 'unknown';
  }
}

// Only accept semver-shaped strings — a malicious .npmrc could otherwise
// inject arbitrary text into status output.
export function parseNpmVersionOutput(err, stdout) {
  const raw = err ? 'unknown' : String(stdout).trim();
  return /^\d+\.\d+\.\d+/.test(raw) ? raw : 'unknown';
}

// Use execFile to avoid shell interpretation.
export function latestNpmVersion(name) {
  return new Promise((resolve) => {
    execFile('npm', ['view', name, 'version'], { timeout: 5000 }, (err, stdout) => {
      resolve(parseNpmVersionOutput(err, stdout));
    });
  });
}

// Numeric x.y.z comparison (prerelease suffixes ignored): true only when
// `latest` is strictly newer, so a dev checkout ahead of npm never shows
// "update available".
export function isNewer(latest, current) {
  const parse = v => String(v).split('-')[0].split('.').map(Number);
  const a = parse(latest), b = parse(current);
  if (a.length < 3 || b.length < 3 || [...a, ...b].some(Number.isNaN)) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

function updateNote(latest, current, hint = '') {
  return (latest !== 'unknown' && isNewer(latest, current))
    ? `(latest: v${latest} — update available${hint})`
    : '(latest)';
}

// selfUpdateCommand comes from update-check.js (how this copy was installed);
// passed in rather than imported to keep this module free of that dependency.
export function statusText({ serverVersion, lhVersion, latestLh, latestSelf = 'unknown', selfUpdateCommand = '', axeVersion = installedAxeVersion() }) {
  return [
    'lightcap status',
    `  Server:     @icjia/lightcap v${serverVersion} ${updateNote(latestSelf, serverVersion, selfUpdateCommand ? `; update: ${selfUpdateCommand}` : '')}`,
    `  Lighthouse: v${lhVersion} ${updateNote(latestLh, lhVersion)}`,
    `  axe-core:   v${axeVersion} (bundled by Lighthouse)`,
    `  Node:       v${process.versions.node}`,
    `  Platform:   ${process.platform} ${process.arch}`,
  ].join('\n');
}
