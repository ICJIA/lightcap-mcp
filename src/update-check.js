import { readFileSync, writeFileSync, mkdirSync, renameSync, existsSync } from 'fs';
import { homedir } from 'os';
import { join, dirname, sep } from 'path';
import { fileURLToPath } from 'url';
import { pkg, latestNpmVersion, isNewer } from './versions.js';

// Daily "newer lightcap available" notice for audit output.
//
// Launching with `npx -y @icjia/lightcap@latest` already picks up new releases
// on every start. This covers the other ways of running lightcap: an MCP entry
// registered without @latest, a global npm install, or a clone that hasn't
// been pulled. Those users would otherwise only find out by running `status`.
//
// - At most one registry check a day, cached in ~/.cache/lightcap, so audits
//   don't pay for it. The check runs alongside the audit, never before it.
// - Offline or registry errors are silent, and retried an hour later rather
//   than on every run.
// - LIGHTCAP_NO_UPDATE_CHECK=1 turns it off; so does CI.

export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const RETRY_AFTER_FAILURE_MS = 60 * 60 * 1000;
const SEMVER = /^\d+\.\d+\.\d+$/;

export function updateCachePath(env = process.env) {
  const base = env.XDG_CACHE_HOME || join(homedir(), '.cache');
  return join(base, 'lightcap', 'update-check.json');
}

export function updateCheckDisabled(env = process.env) {
  const off = v => v !== undefined && v !== '' && v !== '0' && v.toLowerCase() !== 'false';
  return off(env.LIGHTCAP_NO_UPDATE_CHECK) || off(env.CI);
}

// How this copy of lightcap is being run, from where its files live.
export function installMethod(moduleUrl = import.meta.url, exists = existsSync) {
  const file = fileURLToPath(moduleUrl);
  if (file.includes(`${sep}_npx${sep}`)) return { method: 'npx' };
  const root = dirname(dirname(file)); // src/update-check.js -> package root
  if (exists(join(root, '.git'))) return { method: 'clone', root };
  return { method: 'npm' };
}

export function updateCommand({ method, root }) {
  switch (method) {
    case 'npx':
      return 'restart it, launched as npx -y @icjia/lightcap@latest so every start uses the newest release';
    case 'clone':
      return `cd "${root}" && git pull && npm install`;
    default:
      return 'npm install -g @icjia/lightcap@latest';
  }
}

export function noticeText(latest, current, install = installMethod()) {
  return `⚠ lightcap v${latest} is available (running v${current}). Update: ${updateCommand(install)}. ` +
    'Set LIGHTCAP_NO_UPDATE_CHECK=1 to hide this.';
}

function readCache(path) {
  try {
    const data = JSON.parse(readFileSync(path, 'utf8'));
    const checkedAt = Number(data?.checkedAt);
    const latest = SEMVER.test(data?.latest) ? data.latest : null;
    return Number.isFinite(checkedAt) ? { checkedAt, latest } : null;
  } catch {
    return null;
  }
}

function writeCache(path, entry) {
  try {
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(entry), { mode: 0o600 });
    renameSync(tmp, path);
  } catch {
    // A cache we can't write just means checking again next run.
  }
}

// The newest published version: from the cache when it is under a day old,
// otherwise from npm (then cached). Returns null when unknown.
export async function latestVersion({
  path = updateCachePath(),
  now = Date.now(),
  fetchLatest = () => latestNpmVersion(pkg.name),
} = {}) {
  const cached = readCache(path);
  if (cached && now - cached.checkedAt >= 0 && now - cached.checkedAt < CHECK_INTERVAL_MS) {
    return cached.latest;
  }
  const fetched = await fetchLatest();
  if (SEMVER.test(fetched)) {
    writeCache(path, { checkedAt: now, latest: fetched });
    return fetched;
  }
  // Offline or the registry failed: keep what we knew, try again in an hour.
  writeCache(path, {
    checkedAt: now - CHECK_INTERVAL_MS + RETRY_AFTER_FAILURE_MS,
    latest: cached?.latest ?? null,
  });
  return cached?.latest ?? null;
}

// The notice line, or null when up to date, disabled, or unknown. Never throws.
export async function updateNotice({ env = process.env, current = pkg.version, install, ...opts } = {}) {
  try {
    if (updateCheckDisabled(env)) return null;
    const latest = await latestVersion({ path: updateCachePath(env), ...opts });
    return latest && isNewer(latest, current) ? noticeText(latest, current, install) : null;
  } catch {
    return null;
  }
}

// Append the notice (if any) after the report, separated by a blank line.
export function withNotice(text, notice) {
  return notice ? `${text}\n\n${notice}` : text;
}
