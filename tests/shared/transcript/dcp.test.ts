import test from 'node:test';
import assert from 'node:assert';
import { hasDcpArtifacts, stripDcpArtifacts } from '../../../shared/transcript/dcp.js';

const USER_DCP_REMINDER = `<dcp-system-reminder> Evaluate the conversation for compressible ranges.

If any messages are cleanly closed and unlikely to be needed again, use the compress tool on them. If direction has shifted, compress earlier ranges that are now less relevant.

The goal is to filter noise and distill key information so context accumulation stays under control. Keep active context uncompressed.

Compressed block context:

Active compressed blocks in this session: 0 (none)

If your selected compression range includes any listed block, include each required placeholder exactly once in the summary using @b1@. </dcp-system-reminder>`;

test('stripDcpArtifacts reduces DCP-wrapped ignore replies cleanly to the sentinel', () => {
  const payload = `[[AM3000_NO_REPLY]]\n\n${USER_DCP_REMINDER}\n\n@113@`;
  assert.strictEqual(stripDcpArtifacts(payload), '[[AM3000_NO_REPLY]]');
  assert.strictEqual(hasDcpArtifacts(payload), true);
});

test('stripDcpArtifacts handles unclosed streaming DCP tags and partial tag prefixes', () => {
  const unclosed = '[[AM3000_NO_REPLY]]\n\n<dcp-system-reminder> Evaluate the conversation';
  assert.strictEqual(stripDcpArtifacts(unclosed), '[[AM3000_NO_REPLY]]');

  const partial = 'Done.\n\n<dcp-sys';
  assert.strictEqual(stripDcpArtifacts(partial), 'Done.');
});

test('stripDcpArtifacts strips message-id tags, compact markers, parameter suffixes, and DCP banners', () => {
  const mixed = [
    'The build passed.',
    '',
    '<dcp-message-id>m42</dcp-message-id>',
    '@b1@ [low]',
    '@blocked@',
    'm12</parameter>'
  ].join('\n');
  assert.strictEqual(stripDcpArtifacts(mixed), 'The build passed.');

  const banner = '▣ DCP | ~12K tokens saved total\n\n▣ Compress #1\n→ Topic: Auth cleanup';
  assert.strictEqual(stripDcpArtifacts(banner), '');
});

test('stripDcpArtifacts preserves normal emails and non-DCP HTML/XML tags', () => {
  const normal = 'Contact alice@example.com about `<Button>` and `@123` (no trailing at-sign).';
  assert.strictEqual(stripDcpArtifacts(normal), normal);
  assert.strictEqual(hasDcpArtifacts(normal), false);
});
