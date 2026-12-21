import test from 'node:test';
import assert from 'node:assert';
import { contextMenuItems } from '../../../shared/desktop/contextMenu.js';

test('editable fields offer cut, copy, paste, paste and match style, and select all', () => {
  const items = contextMenuItems({
    isEditable: true,
    selectionText: 'hello',
    editFlags: { canCut: true, canCopy: true, canPaste: true, canSelectAll: true }
  });

  assert.deepStrictEqual(items, [
    { kind: 'role', role: 'cut', enabled: true },
    { kind: 'role', role: 'copy', enabled: true },
    { kind: 'role', role: 'paste', enabled: true },
    { kind: 'role', role: 'pasteAndMatchStyle', enabled: true },
    { kind: 'separator' },
    { kind: 'role', role: 'selectAll', enabled: true }
  ]);
});

test('editable fields keep copy and cut disabled when nothing is selected, while paste stays enabled', () => {
  const items = contextMenuItems({
    isEditable: true,
    selectionText: '',
    editFlags: { canCut: false, canCopy: false, canPaste: true, canSelectAll: false }
  });

  assert.deepStrictEqual(items, [
    { kind: 'role', role: 'cut', enabled: false },
    { kind: 'role', role: 'copy', enabled: false },
    { kind: 'role', role: 'paste', enabled: true },
    { kind: 'role', role: 'pasteAndMatchStyle', enabled: true },
    { kind: 'separator' },
    { kind: 'role', role: 'selectAll', enabled: false }
  ]);
});

test('non-editable text selection offers copy and select all', () => {
  const items = contextMenuItems({
    isEditable: false,
    selectionText: 'selected log line',
    editFlags: { canCopy: true, canSelectAll: true }
  });

  assert.deepStrictEqual(items, [
    { kind: 'role', role: 'copy', enabled: true },
    { kind: 'role', role: 'selectAll', enabled: true }
  ]);
});

test('right-clicking a link appends copy link, with a separator when text is also selected', () => {
  const linkOnly = contextMenuItems({
    isEditable: false,
    selectionText: '',
    linkURL: 'https://example.com/pr/42',
    editFlags: {}
  });
  assert.deepStrictEqual(linkOnly, [{ kind: 'copyLink', url: 'https://example.com/pr/42' }]);

  const withSelection = contextMenuItems({
    isEditable: false,
    selectionText: 'PR #42',
    linkURL: 'https://example.com/pr/42',
    editFlags: { canCopy: true }
  });
  assert.deepStrictEqual(withSelection, [
    { kind: 'role', role: 'copy', enabled: true },
    { kind: 'separator' },
    { kind: 'copyLink', url: 'https://example.com/pr/42' }
  ]);
});

test('plain non-editable background with no selection or link returns no menu items', () => {
  const items = contextMenuItems({
    isEditable: false,
    selectionText: '',
    editFlags: { canCopy: false, canSelectAll: true }
  });
  assert.deepStrictEqual(items, []);
});
