import test from 'node:test';
import assert from 'node:assert';
import {
  extractSpokenSentences,
  splitSpokenChunks,
  stripMarkdownForSpeech
} from '../../../shared/voice/speechFormat.js';

/** Unit tests for markdown speech sanitization, noise filtering, and streaming sentence extraction. */

test('stripMarkdownForSpeech removes code blocks, URLs, tables, and path prefixes', () => {
  const input = [
    'Here is what changed in [App.tsx](file:///Volumes/project/src/app/App.tsx):',
    '',
    '```ts',
    'const x = 42;',
    '```',
    '',
    '| Column | Status |',
    '| --- | --- |',
    '| CI | Passed |',
    '',
    '- Check **tests** in `/Volumes/project/tests/voice.test.ts`',
    '- See https://example.com/docs for details.'
  ].join('\n');

  const spoken = stripMarkdownForSpeech(input);
  assert.equal(
    spoken,
    'Here is what changed in App.tsx: Check tests in voice.test.ts'
  );

  assert.equal(
    stripMarkdownForSpeech('```bash\nnpm test\n```'),
    "I've put the code on screen."
  );
});

test('stripMarkdownForSpeech filters PR numbers, ticket keys, SHAs, UUIDs, diff stats, and line numbers', () => {
  assert.equal(
    stripMarkdownForSpeech('Merged [PR #9605](https://github.com/org/repo/pull/9605) for voice mode (#412).'),
    'Merged the PR for voice mode.'
  );
  assert.equal(
    stripMarkdownForSpeech('PR #9605 is ready and PRs #12 and #13 were closed.'),
    'The PR is ready and PRs were closed.'
  );
  assert.equal(
    stripMarkdownForSpeech('TASK-104: Fixed login (PROJ-4821) [ENG-42] while keeping UTF-8, SHA-256, and #1 priority intact.'),
    'Fixed login while keeping UTF-8, SHA-256, and #1 priority intact.'
  );
  assert.equal(
    stripMarkdownForSpeech('Landed in commit `a1b02ea` (cb9d206) (+142/-38) on shared/voice/speechFormat.ts#L10-L25.'),
    'Landed in the commit on speechFormat.ts.'
  );
  assert.equal(
    stripMarkdownForSpeech('Checked App.tsx:42 and Agent Master 3000.app with facade 1234567 at github.com/org/repo/issues/5.'),
    'Checked App.tsx and Agent Master 3000.app with facade 1234567.'
  );
});

test('stripMarkdownForSpeech strips bare domains, emojis, arrows, and visual footers below ---', () => {
  assert.equal(
    stripMarkdownForSpeech('✅ Kokoro → Parakeet works cleanly. Check github.com/dino-keskic/acp-board for details.'),
    'Kokoro to Parakeet works cleanly.'
  );
  assert.equal(
    stripMarkdownForSpeech('Trace 550e8400-e29b-41d4-a716-446655440000 in `server/routes/manager.ts:18` completed.'),
    'Trace in manager.ts completed.'
  );

  const withFooter = [
    'The authentication fix is tested and ready to ship.',
    '',
    '---',
    '- PR #9605: https://github.com/org/repo/pull/9605',
    '- Commit a1b02ea'
  ].join('\n');
  assert.equal(stripMarkdownForSpeech(withFooter), 'The authentication fix is tested and ready to ship.');
});

test('splitSpokenChunks keeps versions, filenames, and abbreviations intact', () => {
  const chunks = splitSpokenChunks(
    'Release v2.10.0 passed e.g. 1529 tests. Edit tts.ts now! Ready to ship?'
  );
  assert.deepEqual(chunks, [
    'Release v2.10.0 passed e.g. 1529 tests.',
    'Edit tts.ts now!',
    'Ready to ship?'
  ]);
});

test('extractSpokenSentences streams completed sentences, holds back open code fences, stops at --- footer, and flushes at end', () => {
  const s1 = extractSpokenSentences('First sentence done. Second sentence done. Working on the thi', 0, false);
  assert.deepEqual(s1.sentences, ['First sentence done.', 'Second sentence done.']);
  assert.equal(s1.nextEmittedCount, 2);

  const s2 = extractSpokenSentences(
    'First sentence done. Second sentence done. Working on the third.\n```ts\nconst fail = 1;',
    s1.nextEmittedCount,
    false
  );
  assert.equal(s2.nextEmittedCount, 2);

  const s3 = extractSpokenSentences(
    'First sentence done. Second sentence done. Working on the third.\n```ts\nconst fail = 1;\n```\nAll green.',
    s2.nextEmittedCount,
    true
  );
  assert.deepEqual(s3.sentences, ['Working on the third.', 'All green.']);
  assert.equal(s3.nextEmittedCount, 4);

  const sFooter = extractSpokenSentences(
    'All tests passed cleanly.\n\n---\nPR #9605: https://github.com/org/repo/pull/9605',
    0,
    false
  );
  assert.deepEqual(sFooter.sentences, ['All tests passed cleanly.']);
  assert.equal(sFooter.nextEmittedCount, 1);
});

test('extractSpokenSentences emits single completed sentence with trailing whitespace without waiting for turn end', () => {
  const s1 = extractSpokenSentences('All tests pass. ', 0, false);
  assert.deepEqual(s1.sentences, ['All tests pass.']);
  assert.equal(s1.nextEmittedCount, 1);

  const s2 = extractSpokenSentences('All tests pass.\n', s1.nextEmittedCount, true);
  assert.deepEqual(s2.sentences, []);
  assert.equal(s2.nextEmittedCount, 1);
});

test('stripMarkdownForSpeech and extractSpokenSentences suppress DCP reminders and markers', () => {
  const ignored =
    '[[AM3000_NO_REPLY]]\n\n<dcp-system-reminder> Evaluate the conversation for compressible ranges.\n\nActive compressed blocks in this session: 0 (none)\n</dcp-system-reminder>\n\n@113@';
  assert.equal(stripMarkdownForSpeech(ignored), '');
  assert.deepEqual(extractSpokenSentences(ignored, 0, false).sentences, []);
  assert.deepEqual(extractSpokenSentences(ignored, 0, true).sentences, []);

  const dcpOnly = '<dcp-system-reminder>Use `compress` on [old](https://example.com).</dcp-system-reminder>\n@113@';
  assert.equal(stripMarkdownForSpeech(dcpOnly), '');

  const realWithStreamingDcp = 'The tests are passing now. <dcp-system-reminder> Evaluate the conversation';
  assert.equal(stripMarkdownForSpeech(realWithStreamingDcp), 'The tests are passing now.');
  assert.deepEqual(
    extractSpokenSentences(realWithStreamingDcp, 0, false).sentences,
    ['The tests are passing now.']
  );

  const realWithClosedDcp = 'Done.\n\n<dcp-system-reminder>Compress old turns.</dcp-system-reminder>\n\n@113@';
  assert.equal(stripMarkdownForSpeech(realWithClosedDcp), 'Done.');
  assert.deepEqual(extractSpokenSentences(realWithClosedDcp, 0, true).sentences, ['Done.']);
});
