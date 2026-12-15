import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { pkg, installedLighthouseVersion, installedAxeVersion, isNewer, parseNpmVersionOutput, statusText } from '../src/versions.js';

describe('pkg', () => {
  it('exposes the package version', () => {
    assert.match(pkg.version, /^\d+\.\d+\.\d+/);
  });
});

describe('installedLighthouseVersion', () => {
  it('resolves the real lighthouse version via Node module resolution', () => {
    // Must work in both dev checkouts and hoisted npx/flat installs —
    // a fixed '../node_modules/...' path only works in the former.
    const v = installedLighthouseVersion();
    assert.match(v, /^\d+\.\d+\.\d+/);
  });
});

describe('installedAxeVersion', () => {
  it('resolves the axe-core version bundled by Lighthouse', () => {
    assert.match(installedAxeVersion(), /^\d+\.\d+\.\d+/);
  });
});

describe('parseNpmVersionOutput', () => {
  it('accepts semver output', () => {
    assert.equal(parseNpmVersionOutput(null, '13.4.0\n'), '13.4.0');
  });

  it('returns unknown on error', () => {
    assert.equal(parseNpmVersionOutput(new Error('offline'), ''), 'unknown');
  });

  it('rejects non-semver output (npmrc injection guard)', () => {
    assert.equal(parseNpmVersionOutput(null, 'malicious text\n'), 'unknown');
  });
});

describe('isNewer', () => {
  it('compares x.y.z numerically', () => {
    assert.equal(isNewer('0.3.10', '0.3.9'), true);
    assert.equal(isNewer('0.4.0', '0.3.9'), true);
    assert.equal(isNewer('0.3.4', '0.3.4'), false);
    assert.equal(isNewer('0.3.3', '0.3.4'), false); // dev checkout ahead of npm
    assert.equal(isNewer('unknown', '0.3.4'), false);
  });
});

describe('statusText', () => {
  it('flags a newer published lightcap with how to update', () => {
    const text = statusText({ serverVersion: '0.3.3', lhVersion: '13.8.0', latestLh: '13.8.0', latestSelf: '0.3.4',
      selfUpdateCommand: 'npm install -g @icjia/lightcap@latest' });
    assert.ok(text.includes('@icjia/lightcap v0.3.3 (latest: v0.3.4 — update available; update: npm install -g @icjia/lightcap@latest)'), text);
  });

  it('shows lightcap (latest) when current, ahead, or registry unreachable', () => {
    for (const latestSelf of ['0.3.4', '0.3.3', 'unknown']) {
      const text = statusText({ serverVersion: '0.3.4', lhVersion: '13.8.0', latestLh: '13.8.0', latestSelf });
      assert.ok(text.includes('@icjia/lightcap v0.3.4 (latest)'), text);
    }
  });

  it('formats the status block with an update note', () => {
    const text = statusText({ serverVersion: '0.2.0', lhVersion: '13.4.0', latestLh: '13.5.0' });
    assert.ok(text.includes('@icjia/lightcap v0.2.0'));
    assert.ok(text.includes('Lighthouse: v13.4.0 (latest: v13.5.0 — update available)'));
    assert.ok(/axe-core:   v(\d+\.\d+\.\d+|unknown) \(bundled by Lighthouse\)/.test(text));
    assert.ok(text.includes(`Node:       v${process.versions.node}`));
    assert.ok(text.includes(`Platform:   ${process.platform} ${process.arch}`));
  });

  it('shows (latest) when up to date or when the registry is unreachable', () => {
    const upToDate = statusText({ serverVersion: '0.2.0', lhVersion: '13.4.0', latestLh: '13.4.0' });
    assert.ok(upToDate.includes('v13.4.0 (latest)'));
    const unknown = statusText({ serverVersion: '0.2.0', lhVersion: '13.4.0', latestLh: 'unknown' });
    assert.ok(unknown.includes('v13.4.0 (latest)'));
  });
});
