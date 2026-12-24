import test from 'node:test';
import assert from 'node:assert';
import { changeBlocks, diffBlocks, markdownBlocks, plainInline, splitReply, visualBlocks } from '../../../shared/vr/content.js';

test('what is under the rule is for the eyes, and a rule inside a fence is not one', () => {
  assert.deepStrictEqual(splitReply('All green.\n\n---\n\n`npm test`'), { spoken: 'All green.', visual: '`npm test`' });
  assert.deepStrictEqual(splitReply('```\na\n---\nb\n```').visual, '');
  assert.equal(splitReply('---\nHello').visual, '');
});

test('a spoken-only reply puts nothing in front of the user', () => {
  assert.deepStrictEqual(visualBlocks('It is **done**.'), []);
  assert.deepStrictEqual(visualBlocks(undefined), []);
});

test('code is shown even when the agent forgot the rule', () => {
  assert.deepStrictEqual(visualBlocks('Run this:\n```sh\nnpm test\n```\nthen push.'), [
    { type: 'code', lines: [{ text: 'npm test', kind: 'ctx' }] }
  ]);
});

test('markdown becomes headings, bullets, tables and coloured diffs', () => {
  const md = '## Results\nTwo **files**\nchanged\n- `a.ts`\n1. first\n\n| Test | Time |\n|---|---|\n| login | 2s |\n\n```diff\n@@ -1 +1 @@\n-old\n+new\n same\n```';
  assert.deepStrictEqual(markdownBlocks(md), [
    { type: 'heading', text: 'Results' },
    { type: 'text', text: 'Two files changed' },
    { type: 'bullet', text: 'a.ts' },
    { type: 'bullet', text: '1. first' },
    { type: 'table', rows: [['Test', 'Time'], ['login', '2s']] },
    {
      type: 'code',
      lines: [
        { text: '@@ -1 +1 @@', kind: 'meta' },
        { text: '-old', kind: 'del' },
        { text: '+new', kind: 'add' },
        { text: ' same', kind: 'ctx' }
      ]
    }
  ]);
});

test('an unclosed fence, as a cut-off reply leaves it, still ends', () => {
  assert.equal(markdownBlocks('```\na\nb').length, 1);
});

test('inline markup goes, snake_case and arithmetic stay', () => {
  assert.equal(plainInline('see [the PR](https://x.y/1), *now*'), 'see the PR, now');
  assert.equal(plainInline('run_state and 2 * 3 * 4'), 'run_state and 2 * 3 * 4');
});

test('a new file has no empty line above it', () => {
  const lines = [{ kind: 'add' as const, text: 'a' }];
  const [, code] = diffBlocks([{ path: 'a.ts', status: 'added', additions: 1, deletions: 0, binary: false, hunks: [{ header: '', oldStart: 0, newStart: 1, lines }] }]);
  assert.deepStrictEqual(code, { type: 'code', lines: [{ text: '+a', kind: 'add' }] });
});

test('a long diff is cut and says by how much', () => {
  const lines = Array.from({ length: 80 }, (_, i) => ({ kind: 'add' as const, text: `l${i}` }));
  const blocks = diffBlocks([
    { path: 'a.ts', status: 'modified', additions: 80, deletions: 0, binary: false, hunks: [{ header: '@@', oldStart: 1, newStart: 1, lines }] },
    { path: 'b.png', status: 'added', additions: 0, deletions: 0, binary: true, hunks: [] }
  ]);
  assert.equal(blocks[1]!.type === 'code' && blocks[1]!.lines.length, 60);
  assert.deepStrictEqual(blocks[2], { type: 'text', text: '21 more lines on the board', tone: 'soft' });
  assert.deepStrictEqual(blocks[4], { type: 'text', text: 'Binary file', tone: 'soft' });
});

test('changes are the uncommitted ones, then the branch, and say which', () => {
  const file = { path: 'a.ts', status: 'modified' as const, additions: 1, deletions: 0, binary: false, hunks: [] };
  const first = (blocks: ReturnType<typeof changeBlocks>) => blocks[0]!.type === 'text' && blocks[0]!.text;
  assert.equal(first(changeBlocks([{ files: [file] }])), 'Not committed yet');
  assert.equal(first(changeBlocks([{ files: [] }], [{ files: [file] }])), 'Committed on its branch');
  assert.deepStrictEqual(changeBlocks([{ files: [] }], [{ files: [] }]), []);
  assert.equal(first(changeBlocks([{ files: [], error: 'Not a git repo' }], [{ files: [], error: 'Not a git repo' }])), 'Not a git repo');
  assert.deepStrictEqual(changeBlocks([{ files: [] }], [{ files: [], error: 'No base branch' }]), [
    { type: 'text', text: 'Nothing uncommitted. Its branch could not be compared: No base branch.', tone: 'soft' }
  ]);
});
