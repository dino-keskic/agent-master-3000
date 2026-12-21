import test from 'node:test';
import assert from 'node:assert';
import {
  MAX_CODE_LINES,
  MAX_GRAPH_NODES,
  normalizeVisualInput,
  parseCodeLines,
  removeVisual,
  upsertVisual
} from '../../../shared/vr/visuals.js';

test('normalizeVisualInput validates all five visual kinds and rejects bad payloads', () => {
  const bad = normalizeVisualInput({ kind: 'video', title: 'Nope' }, 100, 'v1');
  assert.strictEqual(bad.ok, false);

  const missingTitle = normalizeVisualInput({ kind: 'card', title: '   ', summary: 'Hi' }, 100, 'v1');
  assert.strictEqual(missingTitle.ok, false);

  const graph = normalizeVisualInput(
    {
      kind: 'graph',
      title: 'Architecture',
      slot: 'center',
      graph: {
        nodes: [
          { id: 'api', label: 'API', status: 'running' },
          { id: 'api', label: 'Duplicate' },
          { id: 'db', label: 'SQLite', status: 'done', detail: 'OpenCode DB' }
        ],
        edges: [
          { from: 'api', to: 'db', label: 'reads' },
          { from: 'api', to: 'missing', label: 'dropped' }
        ]
      }
    },
    100,
    'fallback-1',
    'TASK-4'
  );
  assert.strictEqual(graph.ok, true);
  if (graph.ok) {
    assert.strictEqual(graph.visual.id, 'fallback-1');
    assert.strictEqual(graph.visual.taskId, 'TASK-4');
    assert.strictEqual(graph.visual.graph?.nodes.length, 2);
    assert.strictEqual(graph.visual.graph?.edges.length, 1);
    assert.strictEqual(graph.visual.graph?.edges[0]?.to, 'db');
  }

  const chart = normalizeVisualInput(
    {
      kind: 'chart',
      title: 'Weekly Spend',
      chart: {
        series: [
          { label: 'Mon', value: 1.5, unit: 'USD' },
          { label: 'Bad', value: Number.NaN }
        ]
      }
    },
    101,
    'c1'
  );
  assert.strictEqual(chart.ok, true);
  if (chart.ok) {
    assert.strictEqual(chart.visual.chart?.series.length, 1);
    assert.strictEqual(chart.visual.chart?.series[0]?.unit, 'USD');
  }

  const checklist = normalizeVisualInput(
    {
      kind: 'checklist',
      title: 'Deploy Steps',
      checklist: {
        items: [
          { label: 'Build APK', status: 'done' },
          { label: 'Install', status: 'bogus' as never }
        ]
      }
    },
    102,
    'chk-1'
  );
  assert.strictEqual(checklist.ok, true);
  if (checklist.ok) {
    assert.strictEqual(checklist.visual.checklist?.items[1]?.status, 'pending');
  }

  const card = normalizeVisualInput(
    {
      kind: 'card',
      title: 'Summary',
      summary: 'Ready for review.',
      card: { metrics: [{ label: 'Files', value: 4 }], highlights: ['All tests pass'] }
    },
    103,
    'card-1'
  );
  assert.strictEqual(card.ok, true);
  if (card.ok) {
    assert.strictEqual(card.visual.card?.body, 'Ready for review.');
    assert.strictEqual(card.visual.card?.metrics?.[0]?.value, '4');
  }
});

test('parseCodeLines and normalizeVisualInput parse raw unified diffs and enforce caps', () => {
  const lines = parseCodeLines('--- a/foo.ts\n+++ b/foo.ts\n ctx\n-old()\n+new()\n');
  assert.deepStrictEqual(
    lines.map((l) => [l.kind, l.text]),
    [
      ['ctx', '--- a/foo.ts'],
      ['ctx', '+++ b/foo.ts'],
      ['ctx', ' ctx'],
      ['del', '-old()'],
      ['add', '+new()']
    ]
  );

  const manyLines = Array.from({ length: MAX_CODE_LINES + 25 }, (_, i) => `line ${i}`).join('\n');
  const code = normalizeVisualInput(
    { kind: 'code', title: 'Big Diff', code: { filePath: 'src/app.ts', content: manyLines } },
    200,
    'code-1'
  );
  assert.strictEqual(code.ok, true);
  if (code.ok) {
    assert.strictEqual(code.visual.code?.lines.length, MAX_CODE_LINES);
    assert.strictEqual(code.visual.code?.filePath, 'src/app.ts');
  }

  const manyNodes = Array.from({ length: MAX_GRAPH_NODES + 10 }, (_, i) => ({ id: `n${i}`, label: `N${i}` }));
  const graph = normalizeVisualInput({ kind: 'graph', title: 'Big Graph', graph: { nodes: manyNodes } }, 201, 'g1');
  assert.strictEqual(graph.ok, true);
  if (graph.ok) {
    assert.strictEqual(graph.visual.graph?.nodes.length, MAX_GRAPH_NODES);
  }
});

test('upsertVisual replaces matching id, evicts oldest past cap, and removeVisual drops by id', () => {
  const mk = (id: string, updatedAt: number) => {
    const res = normalizeVisualInput({ kind: 'card', title: id, summary: id, id }, updatedAt, id);
    if (!res.ok) throw new Error(res.error);
    return res.visual;
  };

  let list = [mk('a', 10), mk('b', 20), mk('c', 30)];
  list = upsertVisual(list, mk('b', 5), 3);
  assert.deepStrictEqual(list.map((v) => v.id), ['a', 'b', 'c']);
  assert.strictEqual(list[1]?.updatedAt, 5);

  list = upsertVisual(list, mk('d', 40), 3);
  assert.deepStrictEqual(list.map((v) => v.id), ['a', 'c', 'd']);

  const removed = removeVisual(list, 'c');
  assert.strictEqual(removed.removed, true);
  assert.deepStrictEqual(removed.visuals.map((v) => v.id), ['a', 'd']);

  const missing = removeVisual(removed.visuals, 'nope');
  assert.strictEqual(missing.removed, false);
});
