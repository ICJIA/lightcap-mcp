import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, statSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';
import {
  CHECK_INTERVAL_MS, RETRY_AFTER_FAILURE_MS, updateCachePath, updateCheckDisabled,
  installMethod, updateCommand, noticeText, latestVersion, updateNotice, withNotice,
} from '../src/update-check.js';

const DAY = CHECK_INTERVAL_MS;
let dir, path, calls;
const fetchAs = v => async () => { calls++; return v; };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'lightcap-update-'));
  path = join(dir, 'lightcap', 'update-check.json');
  calls = 0;
});

describe('updateCheckDisabled', () => {
  it('is on by default and off via LIGHTCAP_NO_UPDATE_CHECK or CI', () => {
    assert.equal(updateCheckDisabled({}), false);
    assert.equal(updateCheckDisabled({ LIGHTCAP_NO_UPDATE_CHECK: '1' }), true);
    assert.equal(updateCheckDisabled({ CI: 'true' }), true);
    assert.equal(updateCheckDisabled({ LIGHTCAP_NO_UPDATE_CHECK: '0' }), false);
    assert.equal(updateCheckDisabled({ CI: 'false' }), false);
  });
});

describe('updateCachePath', () => {
  it('honors XDG_CACHE_HOME', () => {
    assert.equal(updateCachePath({ XDG_CACHE_HOME: '/x' }), join('/x', 'lightcap', 'update-check.json'));
  });
});

describe('installMethod / updateCommand', () => {
  it('detects npx from the _npx cache path', () => {
    const url = pathToFileURL('/home/u/.npm/_npx/abc/node_modules/@icjia/lightcap/src/update-check.js');
    const m = installMethod(url, () => false);
    assert.equal(m.method, 'npx');
    assert.match(updateCommand(m), /@icjia\/lightcap@latest/);
  });

  it('detects a git clone and gives pull + install for that folder', () => {
    const url = pathToFileURL('/work/lightcap-mcp/src/update-check.js');
    const m = installMethod(url, p => p === join('/work/lightcap-mcp', '.git'));
    assert.deepEqual(m, { method: 'clone', root: '/work/lightcap-mcp' });
    assert.equal(updateCommand(m), 'cd "/work/lightcap-mcp" && git pull && npm install');
  });

  it('falls back to npm install -g for other installs', () => {
    const url = pathToFileURL('/usr/lib/node_modules/@icjia/lightcap/src/update-check.js');
    const m = installMethod(url, () => false);
    assert.equal(updateCommand(m), 'npm install -g @icjia/lightcap@latest');
  });

  it('this checkout is a clone', () => {
    assert.equal(installMethod().method, 'clone');
  });
});

describe('latestVersion (daily cache)', () => {
  it('fetches when there is no cache, then serves from cache for a day', async () => {
    const t0 = 1_000_000_000_000;
    assert.equal(await latestVersion({ path, now: t0, fetchLatest: fetchAs('0.4.0') }), '0.4.0');
    assert.equal(await latestVersion({ path, now: t0 + DAY - 1, fetchLatest: fetchAs('9.9.9') }), '0.4.0');
    assert.equal(calls, 1);
    assert.equal(await latestVersion({ path, now: t0 + DAY, fetchLatest: fetchAs('0.5.0') }), '0.5.0');
    assert.equal(calls, 2);
  });

  it('writes an owner-only cache file', async () => {
    await latestVersion({ path, now: 1, fetchLatest: fetchAs('0.4.0') });
    assert.equal(statSync(path).mode & 0o777, 0o600);
  });

  it('when offline keeps the last known version and retries after an hour, not every run', async () => {
    const t0 = 1_000_000_000_000;
    await latestVersion({ path, now: t0, fetchLatest: fetchAs('0.4.0') });
    // A day later the registry is unreachable.
    assert.equal(await latestVersion({ path, now: t0 + DAY, fetchLatest: fetchAs('unknown') }), '0.4.0');
    assert.equal(await latestVersion({ path, now: t0 + DAY + 1000, fetchLatest: fetchAs('9.9.9') }), '0.4.0');
    assert.equal(calls, 2);
    assert.equal(await latestVersion({ path, now: t0 + DAY + RETRY_AFTER_FAILURE_MS, fetchLatest: fetchAs('0.5.0') }), '0.5.0');
  });

  it('returns null when offline with no cache', async () => {
    assert.equal(await latestVersion({ path, now: 1, fetchLatest: fetchAs('unknown') }), null);
  });

  it('ignores a corrupt or tampered cache file', async () => {
    await latestVersion({ path, now: 1, fetchLatest: fetchAs('0.4.0') });
    // A non-semver version is never used or echoed: treated as unknown.
    writeFileSync(path, JSON.stringify({ checkedAt: 2, latest: '1.0.0; rm -rf ~' }));
    assert.equal(await latestVersion({ path, now: 3, fetchLatest: fetchAs('0.4.1') }), null);
    writeFileSync(path, 'not json');
    assert.equal(await latestVersion({ path, now: 4, fetchLatest: fetchAs('0.4.2') }), '0.4.2');
  });

  it('refetches if the cached time is in the future (clock change)', async () => {
    writeFileSync(join(dir, 'f.json'), JSON.stringify({ checkedAt: 10 * DAY, latest: '0.1.0' }));
    assert.equal(await latestVersion({ path: join(dir, 'f.json'), now: DAY, fetchLatest: fetchAs('0.4.0') }), '0.4.0');
  });
});

describe('updateNotice', () => {
  const env = () => ({ XDG_CACHE_HOME: dir });
  const install = { method: 'npm' };

  it('returns one line when npm has a newer version', async () => {
    const n = await updateNotice({ env: env(), current: '0.3.5', install, fetchLatest: fetchAs('0.3.6') });
    assert.equal(n, '⚠ lightcap v0.3.6 is available (running v0.3.5). Update: npm install -g @icjia/lightcap@latest. Set LIGHTCAP_NO_UPDATE_CHECK=1 to hide this.');
    assert.ok(!n.includes('\n'));
  });

  it('is null when current, ahead (dev checkout), offline, or disabled', async () => {
    assert.equal(await updateNotice({ env: env(), current: '0.3.6', install, fetchLatest: fetchAs('0.3.6') }), null);
    dir = mkdtempSync(join(tmpdir(), 'lightcap-update-'));
    assert.equal(await updateNotice({ env: env(), current: '0.4.0', install, fetchLatest: fetchAs('0.3.6') }), null);
    dir = mkdtempSync(join(tmpdir(), 'lightcap-update-'));
    assert.equal(await updateNotice({ env: env(), current: '0.3.5', install, fetchLatest: fetchAs('unknown') }), null);
    assert.equal(await updateNotice({ env: { ...env(), LIGHTCAP_NO_UPDATE_CHECK: '1' }, current: '0.3.5', install, fetchLatest: fetchAs('9.0.0') }), null);
    assert.equal(calls, 3); // disabled: no registry call at all
  });

  it('never throws, even if the check itself fails', async () => {
    const boom = async () => { throw new Error('boom'); };
    assert.equal(await updateNotice({ env: env(), current: '0.3.5', install, fetchLatest: boom }), null);
  });
});

describe('withNotice', () => {
  it('appends after a blank line, or leaves the text alone', () => {
    assert.equal(withNotice('report', null), 'report');
    assert.equal(withNotice('report', '⚠ x'), 'report\n\n⚠ x');
  });
});

describe('noticeText', () => {
  it('names both versions and the update command', () => {
    const t = noticeText('1.0.0', '0.9.0', { method: 'clone', root: '/r' });
    assert.ok(t.includes('v1.0.0 is available (running v0.9.0)'));
    assert.ok(t.includes('cd "/r" && git pull && npm install'));
  });
});
