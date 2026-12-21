import test from 'node:test';
import assert from 'node:assert';
import {
  ComposerMenuEntry,
  applyMenuEntry,
  composerMenuEntries,
  composerMenuHint,
  composerMenuKeyAction,
  firstEnabledMenuIndex,
  isMenuEntryDisabled,
  looksLikeTicket,
  moveMenuActive,
  resolveMenuActive
} from '../../../shared/composer/menu.js';
import { FileItem, MentionItem } from '../../../shared/trackers/mentions.js';
import { SlashCommand } from '../../../shared/composer/slashCommands.js';
import { atTrigger, slashTrigger } from '../../../shared/composer/triggers.js';

const ticket: MentionItem = {
  kind: 'jira',
  id: 'WEB-53',
  title: 'Broken filter',
  url: 'https://example.atlassian.net/browse/WEB-53'
};

function file(path: string): FileItem {
  return { path, name: path.split('/').pop() || path };
}

function command(id: string, extra: Partial<SlashCommand> = {}): SlashCommand {
  return { id, label: id, description: `the ${id} command`, insert: `/${id} `, ...extra };
}

test('what the trigger menu offers', async (t) => {
  await t.test('`/` lists commands and nothing else', () => {
    const entries = composerMenuEntries({
      kind: 'slash',
      query: '',
      commands: [command('review')],
      files: [file('src/app.ts')],
      mentions: [ticket]
    });
    assert.deepStrictEqual(entries.map((e) => e.kind), ['command']);
  });

  await t.test('a plain `@` query is looking for a file', () => {
    const entries = composerMenuEntries({
      kind: 'at',
      query: 'app',
      commands: [],
      files: [file('src/app.ts')],
      mentions: [ticket]
    });
    assert.deepStrictEqual(entries.map((e) => e.kind), ['file', 'mention']);
  });

  await t.test('one shaped like a ticket key is not', () => {
    const entries = composerMenuEntries({
      kind: 'at',
      query: 'WEB-5',
      commands: [],
      files: [file('src/web-53.ts')],
      mentions: [ticket]
    });
    assert.deepStrictEqual(entries.map((e) => e.kind), ['mention', 'file']);
    assert.ok(looksLikeTicket('WEB-5'));
    assert.ok(looksLikeTicket('web-app#94'));
    assert.ok(!looksLikeTicket('src/App'));
  });

  await t.test('the file list is capped so the tickets stay reachable', () => {
    const entries = composerMenuEntries({
      kind: 'at',
      query: 'a',
      commands: [],
      files: Array.from({ length: 40 }, (_, i) => file(`src/f${i}.ts`)),
      mentions: [ticket],
      fileLimit: 3
    });
    assert.strictEqual(entries.filter((e) => e.kind === 'file').length, 3);
    assert.strictEqual(entries.filter((e) => e.kind === 'mention').length, 1);
  });

  await t.test('every row has an id of its own', () => {
    const entries = composerMenuEntries({
      kind: 'at',
      query: '',
      commands: [],
      files: [file('src/a.ts'), file('src/b.ts')],
      mentions: [ticket]
    });
    assert.strictEqual(new Set(entries.map((e) => e.id)).size, entries.length);
  });
});

test('picking a row', async (t) => {
  const text = 'look at @app';
  const trigger = atTrigger(text, text.length);
  assert.ok(trigger);

  await t.test('a file becomes its path', () => {
    const entry: ComposerMenuEntry = { kind: 'file', id: 'f', file: file('src/app.ts') };
    assert.deepStrictEqual(applyMenuEntry(entry, text, trigger, text.length), {
      text: 'look at @src/app.ts ',
      cursor: 20
    });
  });

  await t.test('a ticket becomes one link, and nothing of its body', () => {
    const entry: ComposerMenuEntry = { kind: 'mention', id: 'm', mention: ticket };
    const next = applyMenuEntry(entry, text, trigger, text.length);
    assert.ok(next);
    assert.strictEqual(next.text, `look at [WEB-53 — Broken filter](${ticket.url}) `);
    assert.strictEqual(next.cursor, next.text.length);
  });

  await t.test('a command inserts what it says it inserts', () => {
    const slash = slashTrigger('/rev', 4);
    assert.ok(slash);
    const entry: ComposerMenuEntry = { kind: 'command', id: 'c', command: command('review') };
    assert.deepStrictEqual(applyMenuEntry(entry, '/rev', slash, 4), { text: '/review ', cursor: 8 });
  });

  await t.test('a disabled command is listed to be seen, not run', () => {
    const slash = slashTrigger('/rev', 4);
    assert.ok(slash);
    const off: ComposerMenuEntry = {
      kind: 'command',
      id: 'c',
      command: command('review', { disabled: true, insert: '' })
    };
    assert.strictEqual(applyMenuEntry(off, '/rev', slash, 4), null);
  });
});

test('disabled state and initial active row resolution', async (t) => {
  const disabledCmd: ComposerMenuEntry = {
    kind: 'command',
    id: 'cmd:disabled',
    command: command('address-comments', { disabled: true, insert: '' })
  };
  const emptyInsertCmd: ComposerMenuEntry = {
    kind: 'command',
    id: 'cmd:empty',
    command: command('empty', { insert: '' })
  };
  const enabledCmd: ComposerMenuEntry = {
    kind: 'command',
    id: 'cmd:review',
    command: command('review')
  };
  const fileEntry: ComposerMenuEntry = { kind: 'file', id: 'f:a', file: file('src/a.ts') };
  const mentionEntry: ComposerMenuEntry = { kind: 'mention', id: 'm:1', mention: ticket };

  await t.test('identifies disabled commands vs selectable entries', () => {
    assert.strictEqual(isMenuEntryDisabled(disabledCmd), true);
    assert.strictEqual(isMenuEntryDisabled(emptyInsertCmd), true);
    assert.strictEqual(isMenuEntryDisabled(enabledCmd), false);
    assert.strictEqual(isMenuEntryDisabled(fileEntry), false);
    assert.strictEqual(isMenuEntryDisabled(mentionEntry), false);
  });

  await t.test('skips leading disabled row such as empty /address comments', () => {
    const entries = [disabledCmd, enabledCmd, fileEntry];
    assert.strictEqual(firstEnabledMenuIndex(entries), 1);
    assert.strictEqual(resolveMenuActive(entries, -1), 1);
    assert.strictEqual(resolveMenuActive(entries, 0), 1);
    assert.strictEqual(resolveMenuActive(entries, 2), 2);
  });

  await t.test('clamps out-of-bounds candidates and handles empty or all-disabled lists', () => {
    const entries = [disabledCmd, enabledCmd];
    assert.strictEqual(resolveMenuActive(entries, 5), 1);
    assert.strictEqual(resolveMenuActive([disabledCmd, emptyInsertCmd], 0), -1);
    assert.strictEqual(resolveMenuActive([], 0), -1);
  });
});

test('moving through the rows skips disabled entries and wraps at both ends', async (t) => {
  const disabled = (id: string): ComposerMenuEntry => ({
    kind: 'command',
    id: `c:${id}`,
    command: command(id, { disabled: true, insert: '' })
  });
  const enabled = (id: string): ComposerMenuEntry => ({
    kind: 'command',
    id: `c:${id}`,
    command: command(id)
  });

  await t.test('plain list wraps forward and backward', () => {
    const entries = [enabled('a'), enabled('b'), enabled('c')];
    assert.strictEqual(moveMenuActive(entries, 0, 1), 1);
    assert.strictEqual(moveMenuActive(entries, 2, 1), 0);
    assert.strictEqual(moveMenuActive(entries, 0, -1), 2);
  });

  await t.test('skips leading, middle, and trailing disabled rows', () => {
    const entries = [disabled('d0'), enabled('a'), disabled('d2'), enabled('b'), disabled('d4')];
    assert.strictEqual(moveMenuActive(entries, 1, 1), 3);
    assert.strictEqual(moveMenuActive(entries, 3, 1), 1);
    assert.strictEqual(moveMenuActive(entries, 1, -1), 3);
    assert.strictEqual(moveMenuActive(entries, 3, -1), 1);
  });

  await t.test('moves from unset (-1) to first enabled forward or last enabled backward', () => {
    const entries = [disabled('d0'), enabled('a'), enabled('b'), disabled('d3')];
    assert.strictEqual(moveMenuActive(entries, -1, 1), 1);
    assert.strictEqual(moveMenuActive(entries, -1, -1), 2);
  });

  await t.test('single enabled entry surrounded by disabled rows stays on itself', () => {
    const entries = [disabled('d0'), enabled('only'), disabled('d2')];
    assert.strictEqual(moveMenuActive(entries, 1, 1), 1);
    assert.strictEqual(moveMenuActive(entries, 1, -1), 1);
  });

  await t.test('empty or all-disabled menu returns -1', () => {
    assert.strictEqual(moveMenuActive([], 0, 1), -1);
    assert.strictEqual(moveMenuActive([disabled('d0'), disabled('d1')], 0, -1), -1);
  });
});

test('composerMenuKeyAction handles menu keys without breaking submit or composing', () => {
  const open = { open: true, hasEntries: true, hasActive: true };
  assert.strictEqual(composerMenuKeyAction({ key: 'ArrowDown' }, open), 'next');
  assert.strictEqual(composerMenuKeyAction({ key: 'ArrowUp' }, open), 'prev');
  assert.strictEqual(composerMenuKeyAction({ key: 'n', ctrlKey: true }, open), 'next');
  assert.strictEqual(composerMenuKeyAction({ key: 'p', ctrlKey: true }, open), 'prev');
  assert.strictEqual(composerMenuKeyAction({ key: 'Enter' }, open), 'pick');
  assert.strictEqual(composerMenuKeyAction({ key: 'Tab' }, open), 'pick');
  assert.strictEqual(composerMenuKeyAction({ key: 'Escape' }, open), 'dismiss');
  assert.strictEqual(
    composerMenuKeyAction({ key: 'Escape' }, { open: true, hasEntries: false, hasActive: false }),
    'dismiss'
  );
  assert.strictEqual(
    composerMenuKeyAction({ key: 'Enter' }, { open: true, hasEntries: true, hasActive: false }),
    'noop'
  );

  // Modified keys, IME composition, and closed menus stay untouched.
  assert.strictEqual(composerMenuKeyAction({ key: 'Enter', metaKey: true }, open), null);
  assert.strictEqual(composerMenuKeyAction({ key: 'Enter', ctrlKey: true }, open), null);
  assert.strictEqual(composerMenuKeyAction({ key: 'Enter', shiftKey: true }, open), null);
  assert.strictEqual(composerMenuKeyAction({ key: 'ArrowDown', shiftKey: true }, open), null);
  assert.strictEqual(composerMenuKeyAction({ key: 'Enter', isComposing: true }, open), null);
  assert.strictEqual(composerMenuKeyAction({ key: 'ArrowDown' }, { open: false, hasEntries: true, hasActive: true }), null);
});

test('an empty menu says what it was able to search', () => {
  assert.match(composerMenuHint('slash', true), /command or skill/);
  assert.match(composerMenuHint('at', true), /file/);
  assert.doesNotMatch(composerMenuHint('at', false), /file/);
});
