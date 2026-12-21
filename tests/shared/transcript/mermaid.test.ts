import test from 'node:test';
import assert from 'node:assert';
import {
  isMermaidLanguage,
  mermaidRenderKey,
  mermaidThemeConfig,
  normalizeMermaidError
} from '../../../shared/transcript/mermaid.js';

test('recognizes mermaid and mmd fence languages regardless of case or whitespace', () => {
  assert.ok(isMermaidLanguage('mermaid'));
  assert.ok(isMermaidLanguage('Mermaid'));
  assert.ok(isMermaidLanguage('  mmd  '));
  assert.ok(!isMermaidLanguage('typescript'));
  assert.ok(!isMermaidLanguage(''));
  assert.ok(!isMermaidLanguage(undefined));
});

test('produces strict, non-auto-loading Mermaid config matching the active color scheme', () => {
  const dark = mermaidThemeConfig('dark');
  assert.strictEqual(dark.theme, 'dark');
  assert.strictEqual(dark.securityLevel, 'strict');
  assert.strictEqual(dark.startOnLoad, false);
  assert.strictEqual(dark.suppressErrorRendering, true);

  const light = mermaidThemeConfig('light');
  assert.strictEqual(light.theme, 'default');
  assert.strictEqual(light.securityLevel, 'strict');
});

test('keys cached renders by scheme and trimmed source', () => {
  const a = mermaidRenderKey('graph TD\n  A --> B\n', 'dark');
  const b = mermaidRenderKey('  graph TD\n  A --> B  ', 'dark');
  const c = mermaidRenderKey('graph TD\n  A --> B', 'light');
  assert.strictEqual(a, b);
  assert.notStrictEqual(a, c);
});

test('normalizes multi-line or long Mermaid errors into a short single line', () => {
  assert.strictEqual(
    normalizeMermaidError(new Error('\n  Syntax error in text\n  mermaid version 11.0.0\n')),
    'Syntax error in text'
  );
  assert.strictEqual(normalizeMermaidError(''), 'Could not render Mermaid diagram.');
  const long = 'x'.repeat(240);
  const formatted = normalizeMermaidError(long);
  assert.ok(formatted.length <= 180);
  assert.ok(formatted.endsWith('…'));
});
