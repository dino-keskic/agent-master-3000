import test from 'node:test';
import assert from 'node:assert';
import {
  appBundlePathFromExe,
  buildInstallScript,
  compareSemver,
  isNewerVersion,
  isTrustedReleaseUrl,
  parseSemver,
  parseSha256Sums,
  selectMacUpdate,
  shellQuote
} from '../../../shared/desktop/updater.js';

test('parses and compares semantic versions including v-prefixes and prereleases', () => {
  assert.deepStrictEqual(parseSemver('v2.10.1'), { major: 2, minor: 10, patch: 1, prerelease: [] });
  assert.deepStrictEqual(parseSemver('2.10.1-beta.2'), {
    major: 2,
    minor: 10,
    patch: 1,
    prerelease: ['beta', '2']
  });
  assert.strictEqual(parseSemver('not-a-version'), undefined);

  assert.strictEqual(compareSemver('2.10.1', '2.10.0'), 1);
  assert.strictEqual(compareSemver('2.10.0', '2.10.0'), 0);
  assert.strictEqual(compareSemver('2.9.9', '2.10.0'), -1);
  assert.strictEqual(compareSemver('2.10.0', '2.10.0-rc.1'), 1);
  assert.strictEqual(compareSemver('2.10.0-rc.2', '2.10.0-rc.1'), 1);
  assert.ok(isNewerVersion('v2.11.0', '2.10.0'));
  assert.ok(!isNewerVersion('v2.10.0', '2.10.0'));
  assert.ok(!isNewerVersion('v2.9.0', '2.10.0'));
});

test('trusts only HTTPS URLs on GitHub release hosts', () => {
  assert.ok(isTrustedReleaseUrl('https://github.com/dino-keskic/agent-master-3000/releases/download/v2.11.0/app.dmg'));
  assert.ok(isTrustedReleaseUrl('https://objects.githubusercontent.com/github-production-release-asset/foo.dmg'));
  assert.ok(!isTrustedReleaseUrl('http://github.com/dino-keskic/agent-master-3000/releases/download/v2.11.0/app.dmg'));
  assert.ok(!isTrustedReleaseUrl('https://evil.example.com/app.dmg'));
  assert.ok(!isTrustedReleaseUrl('not a url'));
});

test('selectMacUpdate picks the matching arch DMG and SHA256SUMS.txt when newer', () => {
  const release = {
    tag_name: 'v2.11.0',
    html_url: 'https://github.com/dino-keskic/agent-master-3000/releases/tag/v2.11.0',
    body: 'Bug fixes and improvements',
    draft: false,
    prerelease: false,
    assets: [
      {
        name: 'agent-master-3000-2.11.0.tgz',
        browser_download_url: 'https://github.com/dino-keskic/agent-master-3000/releases/download/v2.11.0/agent-master-3000-2.11.0.tgz',
        size: 1000
      },
      {
        name: 'agent-master-3000-2.11.0-arm64.dmg',
        browser_download_url: 'https://github.com/dino-keskic/agent-master-3000/releases/download/v2.11.0/agent-master-3000-2.11.0-arm64.dmg',
        size: 95_000_000
      },
      {
        name: 'SHA256SUMS.txt',
        browser_download_url: 'https://github.com/dino-keskic/agent-master-3000/releases/download/v2.11.0/SHA256SUMS.txt',
        size: 200
      }
    ]
  };

  const update = selectMacUpdate(release, '2.10.0', 'arm64');
  assert.ok(update);
  assert.strictEqual(update.version, '2.11.0');
  assert.strictEqual(update.tag, 'v2.11.0');
  assert.strictEqual(update.dmgAsset.name, 'agent-master-3000-2.11.0-arm64.dmg');
  assert.strictEqual(
    update.checksumsUrl,
    'https://github.com/dino-keskic/agent-master-3000/releases/download/v2.11.0/SHA256SUMS.txt'
  );

  // Same version or drafts/prereleases return null.
  assert.strictEqual(selectMacUpdate(release, '2.11.0', 'arm64'), null);
  assert.strictEqual(selectMacUpdate({ ...release, draft: true }, '2.10.0', 'arm64'), null);
  assert.strictEqual(selectMacUpdate({ ...release, prerelease: true }, '2.10.0', 'arm64'), null);
});

test('parseSha256Sums matches the requested filename in standard sha256sum output', () => {
  const hashA = 'a'.repeat(64);
  const hashB = 'B'.repeat(64);
  const content = [
    `${hashA}  agent-master-3000-2.11.0.tgz`,
    `${hashB} *agent-master-3000-2.11.0-arm64.dmg`
  ].join('\n');

  assert.strictEqual(parseSha256Sums(content, 'agent-master-3000-2.11.0-arm64.dmg'), 'b'.repeat(64));
  assert.strictEqual(parseSha256Sums(content, 'missing.dmg'), undefined);
});

test('appBundlePathFromExe finds the installed .app bundle and ignores dev Electron.app', () => {
  assert.strictEqual(
    appBundlePathFromExe('/Applications/Agent Master 3000.app/Contents/MacOS/Agent Master 3000'),
    '/Applications/Agent Master 3000.app'
  );
  assert.strictEqual(
    appBundlePathFromExe('/Users/me/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'),
    undefined
  );
  assert.strictEqual(appBundlePathFromExe('/usr/local/bin/node'), undefined);
});

test('buildInstallScript safely quotes paths with spaces and includes rollback + relaunch', () => {
  assert.strictEqual(shellQuote("a'b c"), "'a'\\''b c'");
  const script = buildInstallScript({
    pid: 4242,
    appBundlePath: '/Applications/Agent Master 3000.app',
    stagedAppPath: '/tmp/am3000/Agent Master 3000.app',
    tempDir: '/tmp/am3000'
  });

  assert.ok(script.includes('PID=4242'));
  assert.ok(script.includes("APP_PATH='/Applications/Agent Master 3000.app'"));
  assert.ok(script.includes("BACKUP_PATH='/Applications/Agent Master 3000.app.backup'"));
  assert.ok(script.includes('ditto "$STAGED_PATH" "$APP_PATH"'));
  assert.ok(script.includes('xattr -dr com.apple.quarantine "$APP_PATH"'));
  assert.ok(script.includes('open -n "$APP_PATH"'));
});
