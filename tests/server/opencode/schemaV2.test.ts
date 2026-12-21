import test from 'node:test';
import assert from 'node:assert';
import { DatabaseSync } from 'node:sqlite';
import { installV2Views, isV2Schema } from '../../../server/opencode/schemaV2.js';
import { closeReadDb } from '../../../server/opencode/db.js';
import { loadSessionHistory } from '../../../server/opencode/history.js';
import { getOpenCodeSession, listOpenCodeSessions } from '../../../server/opencode/sessionList.js';
import { activeRootSessionIds, activeSessionIds } from '../../../server/opencode/liveTurns.js';
import { forkableMessageId } from '../../../shared/transcript/forkPoint.js';
import { findRootSessionId, listChildSessionIds, listChildSessions } from '../../../server/opencode/subagents.js';
import { cloneOpenCodeSession } from '../../../server/opencode/clone.js';
import { boardSpend } from '../../../server/opencode/spend.js';
import { catalogFromDb, loadModelCatalog } from '../../../server/opencode/models.js';
import { makeFixture } from '../../fixtures/opencodeDb.js';
import { CHILD, ROOT, RUNNING, V2_NOW, makeV2Fixture } from '../../fixtures/opencodeDbV2.js';

/**
 * The board's readers are written against OpenCode 1's tables. On a 2.x
 * database they read the views `schemaV2.ts` installs, so these tests drive the
 * same readers the 1.x tests do, over a 2.x layout with the frozen 1.x tables
 * still beside it.
 */

test('OpenCode 2 database', async (t) => {
  const { file, dir } = makeV2Fixture();
  closeReadDb();
  process.env.OPENCODE_DB = file;
  t.after(() => closeReadDb());

  await t.test('a 1.x database gets no views', () => {
    const v1 = new DatabaseSync(makeFixture().file, { readOnly: true });
    try {
      assert.strictEqual(isV2Schema(v1), false);
      assert.strictEqual(installV2Views(v1), false);
    } finally {
      v1.close();
    }
  });

  await t.test('the views shadow the tables a migration left behind', () => {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      assert.strictEqual(installV2Views(db), true);
      const row = db.prepare('SELECT title, cost FROM session WHERE id = ?').get(ROOT) as any;
      assert.deepStrictEqual({ ...row }, { title: 'Fix the build', cost: 0.5 });
      const ids = (db.prepare('SELECT id FROM message WHERE session_id = ?').all(ROOT) as any[]).map((r) => r.id);
      assert.ok(!ids.includes('msg_stale'));
      assert.strictEqual(ids.length, 3, 'the idle row is not a message');
      // Installing twice on one connection is harmless.
      assert.strictEqual(installV2Views(db), true);
    } finally {
      db.close();
    }
  });

  await t.test('parts come out in the order they were written', () => {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      installV2Views(db);
      const parts = db.prepare('SELECT data FROM part WHERE session_id = ? ORDER BY time_created, id').all(ROOT) as any[];
      const types = parts.map((p) => JSON.parse(p.data).type + ':' + (JSON.parse(p.data).tool ?? ''));
      assert.deepStrictEqual(types, ['text:', 'reasoning:', 'tool:shell', 'tool:subagent', 'tool:execute', 'text:']);
      const shell = JSON.parse(parts[2].data);
      assert.strictEqual(shell.state.output, 'built\n');
      assert.strictEqual(shell.state.time.start, V2_NOW - 84);
      assert.strictEqual(shell.state.time.end, V2_NOW - 70);
    } finally {
      db.close();
    }
  });

  await t.test('history reads prompts, thinking, tools and answers', () => {
    const history = loadSessionHistory(ROOT);
    const types = history.logs.map((l) => l.type);
    assert.deepStrictEqual(types, ['user_say', 'thought', 'tool_call', 'tool_call', 'tool_call', 'agent_say']);
    assert.strictEqual(history.logs[0]!.text, 'Please fix the build.');
    assert.strictEqual(history.logs[1]!.text, 'Check the compiler first.');
    assert.strictEqual(history.logs[2]!.toolCall?.status, 'completed');
    assert.strictEqual(history.logs[5]!.text, 'The build is green.');
    assert.strictEqual(history.logs[5]!.metadata?.model, 'stub/m');
    assert.strictEqual(history.logs[5]!.metadata?.agent, 'build');
    assert.ok(!history.logs.some((l) => l.text === 'stale prompt'));
  });

  await t.test('a Code Mode call keeps what it reported running', () => {
    const call = loadSessionHistory(ROOT).logs[4]!;
    assert.strictEqual(call.toolCall?.name, 'execute');
    assert.deepStrictEqual(call.toolCall?.codeModeCalls, ['echo-board.echo']);
  });

  await t.test('a subagent call links to the session it started', () => {
    const call = loadSessionHistory(ROOT).logs[3]!;
    assert.strictEqual(call.toolCall?.name, 'subagent');
    assert.strictEqual(call.toolCall?.subagentSessionId, CHILD);
  });

  await t.test('the session list finds the model in the answers', async () => {
    const summary = getOpenCodeSession(ROOT);
    assert.ok(summary);
    assert.strictEqual(summary.title, 'Fix the build');
    assert.strictEqual(summary.model, 'stub/m');
    assert.strictEqual(summary.agent, 'build');
    assert.strictEqual(summary.durationMs, 60);
    assert.strictEqual(summary.lastTurnDurationMs, 80);
    const listed = await listOpenCodeSessions({ cwd: dir });
    const ids = listed.sessions.map((s) => s.sessionId);
    assert.ok(ids.includes(ROOT) && ids.includes(RUNNING));
    assert.ok(!ids.includes(CHILD), 'subagents are not listed as sessions of their own');
  });

  await t.test('subagents hang off their caller', () => {
    assert.deepStrictEqual(listChildSessionIds(ROOT), [CHILD]);
    assert.strictEqual(listChildSessions(ROOT)[0]?.agent, 'general');
    assert.strictEqual(findRootSessionId(CHILD), ROOT);
  });

  await t.test('a session with a tool still running is live; a finished one is not', () => {
    const live = activeRootSessionIds([ROOT, RUNNING], V2_NOW, V2_NOW - 1_000_000);
    assert.ok(live.has(RUNNING));
    assert.ok(!live.has(ROOT));
  });

  await t.test('spend counts each answer once, by model and agent', () => {
    const spend = boardSpend([{ id: 'p1', name: 'web-app', path: dir, createdAt: 0 }], V2_NOW + 1_000, 'en-US', 'UTC');
    assert.strictEqual(spend.month.cost, 0.75);
    assert.strictEqual(spend.month.messages, 3);
    assert.deepStrictEqual(spend.byModel.map((b) => b.key), ['stub/m']);
    assert.deepStrictEqual(spend.byAgent.map((b) => [b.key, b.cost]), [['build', 0.5], ['general', 0.25]]);
  });

  await t.test("the model list is the catalog 2.x cached last, when there is no models.json", () => {
    const missing = `${dir}/no-models.json`;
    const catalog = loadModelCatalog(missing, []);
    assert.strictEqual(catalog.get('stub/m')?.contextLimit, 54_321);
    assert.strictEqual(catalog.get('stub/m')?.output, 2);
    assert.ok(catalogFromDb()?.stamp.startsWith('kv:'));
    // Nothing cached and no file: an empty list, not an error.
    assert.strictEqual(loadModelCatalog(missing, [], () => null).size, 0);
  });

  await t.test('a copy keeps every row, its order, and the sequence counter', () => {
    const copy = cloneOpenCodeSession(ROOT, 'Side chat');
    assert.ok(copy);
    assert.strictEqual(copy.costAtFork, 0.5);
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const session = db.prepare('SELECT * FROM session_v2 WHERE id = ?').get(copy.sessionId) as any;
      assert.strictEqual(session.title, 'Side chat');
      assert.strictEqual(session.parent_id, null);
      assert.strictEqual(session.fork_session_id, null);
      assert.strictEqual(session.version, '2.0.24');
      const rows = (sessionId: string) =>
        (db.prepare('SELECT id, type, seq, data FROM session_message WHERE session_id = ? ORDER BY seq').all(sessionId) as any[])
          .map((r) => ({ ...r }));
      const original = rows(ROOT);
      const copied = rows(copy.sessionId);
      assert.deepStrictEqual(copied.map(({ type, seq, data }) => ({ type, seq, data })), original.map(({ type, seq, data }) => ({ type, seq, data })));
      const copiedIds = copied.map((r) => r.id);
      assert.deepStrictEqual([...copiedIds].sort(), copiedIds, 'ids ascend with seq');
      assert.ok(copiedIds.every((id) => !original.some((r) => r.id === id)));
      const counter = db.prepare('SELECT seq FROM event_sequence WHERE aggregate_id = ?').get(copy.sessionId) as any;
      assert.strictEqual(counter?.seq, 21);
    } finally {
      db.close();
    }
    closeReadDb();
    assert.deepStrictEqual(
      loadSessionHistory(copy.sessionId).logs.map((l) => l.text),
      loadSessionHistory(ROOT).logs.map((l) => l.text)
    );
  });

  await t.test('forking at a specific V2 message slices by seq and seeds event_sequence', () => {
    const history = loadSessionHistory(ROOT);
    const firstUserMsgId = history.logs[0]?.messageId;
    assert.ok(firstUserMsgId, 'history exposes messageId on V2 entries');

    const branch = cloneOpenCodeSession(ROOT, 'Early branch', { upToMessageId: firstUserMsgId });
    assert.ok(branch);
    closeReadDb();
    assert.deepStrictEqual(
      loadSessionHistory(branch.sessionId).logs.map((l) => l.text),
      ['Please fix the build.']
    );

    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const rows = db.prepare('SELECT seq FROM session_message WHERE session_id = ? ORDER BY seq').all(branch.sessionId) as { seq: number }[];
      const counter = db.prepare('SELECT seq FROM event_sequence WHERE aggregate_id = ?').get(branch.sessionId) as { seq: number };
      assert.strictEqual(counter.seq, rows[rows.length - 1]!.seq);
    } finally {
      db.close();
    }

    assert.strictEqual(cloneOpenCodeSession(ROOT, 'Bad anchor', { upToMessageId: 'msg_missing' }), null);
  });

  await t.test('structured V2 tool errors expose state.error.message', () => {
    const db = new DatabaseSync(file);
    db.prepare(
      `INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data) VALUES (?, ?, 'assistant', 99, ?, ?, ?)`
    ).run(
      'msg_v2_tool_err',
      ROOT,
      V2_NOW,
      V2_NOW,
      JSON.stringify({
        agent: 'build',
        model: { id: 'm', providerID: 'stub' },
        content: [
          {
            type: 'tool',
            id: 'call_err',
            name: 'shell',
            state: {
              status: 'error',
              input: { command: 'false' },
              error: { type: 'tool.execution', message: 'command failed cleanly' }
            },
            time: { created: V2_NOW, completed: V2_NOW }
          }
        ]
      })
    );
    db.close();
    closeReadDb();
    const history = loadSessionHistory(ROOT);
    const errCall = history.logs.find((log) => log.toolCall?.toolCallId === 'call_err');
    assert.strictEqual(errCall?.toolCall?.status, 'failed');
    assert.strictEqual(errCall?.toolCall?.output, 'command failed cleanly');
  });
});

test('on OpenCode 2 a tool still running in an earlier answer keeps the session live', () => {
  const { file } = makeV2Fixture();
  // A prompt queued behind the running tool: the newest message is no longer
  // the unfinished answer, so only the tool itself says the turn is going.
  const db = new DatabaseSync(file);
  db.prepare(
    `INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data) VALUES (?, ?, 'user', 8, ?, ?, ?)`
  ).run('msg_queued', RUNNING, V2_NOW - 1, V2_NOW - 1, JSON.stringify({ time: { created: V2_NOW - 1 }, text: 'and then lint' }));
  db.close();
  closeReadDb();
  process.env.OPENCODE_DB = file;
  try {
    const later = V2_NOW + 200_000;
    assert.ok(activeRootSessionIds([RUNNING], later, V2_NOW - 1_000_000).has(RUNNING));
    // Past the window, the same running entry is debris.
    assert.ok(!activeRootSessionIds([RUNNING], V2_NOW + 2 * 24 * 60 * 60 * 1000, V2_NOW - 1_000_000).has(RUNNING));
  } finally {
    closeReadDb();
  }
});

test('on OpenCode 2 a tool left running behind a finished answer is not live', () => {
  const { file } = makeV2Fixture();
  // The running tool's answer is followed by one that finished: the turn ended,
  // and only the newest answer is unpacked to look for running tools.
  const db = new DatabaseSync(file);
  db.prepare(
    `INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data) VALUES (?, ?, 'assistant', 9, ?, ?, ?)`
  ).run('msg_done', RUNNING, V2_NOW - 1, V2_NOW - 1, JSON.stringify({ time: { created: V2_NOW - 1, completed: V2_NOW - 1 }, content: [] }));
  db.close();
  closeReadDb();
  process.env.OPENCODE_DB = file;
  try {
    assert.ok(!activeRootSessionIds([RUNNING], V2_NOW + 200_000, V2_NOW - 1_000_000).has(RUNNING));
  } finally {
    closeReadDb();
  }
});

function createSessionPartTable(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS session_part (
      message_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      ordinal INTEGER NOT NULL,
      type TEXT NOT NULL,
      call_id TEXT,
      time_created INTEGER NOT NULL,
      time_updated INTEGER NOT NULL,
      data TEXT NOT NULL,
      PRIMARY KEY (message_id, ordinal)
    );
    CREATE INDEX IF NOT EXISTS session_part_session_message_idx ON session_part (session_id, message_id, ordinal);
  `);
}

test('OpenCode 2 split session_part table', async (t) => {
  const { file, dir } = makeV2Fixture();
  const db = new DatabaseSync(file);
  createSessionPartTable(db);

  // Move ROOT's and CHILD's assistant content into `session_part`, leaving `data.content: []`.
  const messages = db.prepare(`SELECT id, session_id, data FROM session_message WHERE type = 'assistant'`).all() as {
    id: string;
    session_id: string;
    data: string;
  }[];
  const insertPart = db.prepare(`
    INSERT INTO session_part (message_id, session_id, ordinal, type, call_id, time_created, time_updated, data)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const updateMsg = db.prepare(`UPDATE session_message SET data = ? WHERE id = ?`);

  for (const msg of messages) {
    const parsed = JSON.parse(msg.data) as { content?: Array<Record<string, unknown>>; time?: { created?: number } };
    const content = Array.isArray(parsed.content) ? parsed.content : [];
    const createdAt = Number(parsed.time?.created) || V2_NOW;
    content.forEach((part, ordinal) => {
      const partType = typeof part.type === 'string' ? part.type : '';
      const callId = partType === 'tool' && typeof part.id === 'string' ? part.id : null;
      insertPart.run(
        msg.id,
        msg.session_id,
        ordinal,
        partType,
        callId,
        createdAt,
        createdAt,
        JSON.stringify(part)
      );
    });
    updateMsg.run(JSON.stringify({ ...parsed, content: [] }), msg.id);
  }

  // Add a structured tool error part in ROOT's first assistant message and a multi-part turn in CHILD.
  const rootAssistant = messages.find((m) => m.session_id === ROOT)!;
  insertPart.run(
    rootAssistant.id,
    ROOT,
    99,
    'tool',
    'call_split_err',
    V2_NOW - 41,
    V2_NOW - 41,
    JSON.stringify({
      type: 'tool',
      id: 'call_split_err',
      name: 'shell',
      state: { status: 'error', input: { command: 'exit 1' }, error: { message: 'split tool failed' } },
      time: { created: V2_NOW - 41, completed: V2_NOW - 40 }
    })
  );

  const childAssistant = messages.find((m) => m.session_id === CHILD)!;
  const childParsed = JSON.parse(childAssistant.data) as Record<string, unknown>;
  updateMsg.run(JSON.stringify({ ...childParsed, content: [] }), childAssistant.id);
  // Rebuild CHILD's assistant parts in ordinal order: reasoning -> tool -> text (missing inline type).
  db.prepare(`DELETE FROM session_part WHERE message_id = ?`).run(childAssistant.id);
  insertPart.run(
    childAssistant.id,
    CHILD,
    0,
    'reasoning',
    null,
    V2_NOW - 54,
    V2_NOW - 54,
    JSON.stringify({ type: 'reasoning', text: 'Inspecting files.', time: { created: V2_NOW - 54, completed: V2_NOW - 53 } })
  );
  insertPart.run(
    childAssistant.id,
    CHILD,
    1,
    'tool',
    'call_child_read',
    V2_NOW - 53,
    V2_NOW - 52,
    JSON.stringify({
      type: 'tool',
      id: 'call_child_read',
      name: 'read',
      state: { status: 'completed', input: { filePath: `${dir}/README.md` }, content: [{ type: 'text', text: 'ok' }] },
      time: { created: V2_NOW - 53, completed: V2_NOW - 52 }
    })
  );
  insertPart.run(
    childAssistant.id,
    CHILD,
    2,
    'text',
    null,
    V2_NOW - 51,
    V2_NOW - 50,
    JSON.stringify({ text: 'Done from subagent' })
  );

  db.close();
  closeReadDb();
  process.env.OPENCODE_DB = file;
  t.after(() => closeReadDb());

  await t.test('reads root and subagent transcripts (reasoning, tools, subagent link, Code Mode, error, answer)', () => {
    const rootHistory = loadSessionHistory(ROOT);
    assert.deepStrictEqual(
      rootHistory.logs.map((l) => l.type),
      ['user_say', 'thought', 'tool_call', 'tool_call', 'tool_call', 'tool_call', 'agent_say']
    );
    const subagentCall = rootHistory.logs[3]!;
    assert.strictEqual(subagentCall.toolCall?.name, 'subagent');
    assert.strictEqual(subagentCall.toolCall?.subagentSessionId, CHILD);
    const codeModeCall = rootHistory.logs[4]!;
    assert.strictEqual(codeModeCall.toolCall?.name, 'execute');
    assert.deepStrictEqual(codeModeCall.toolCall?.codeModeCalls, ['echo-board.echo']);
    const errCall = rootHistory.logs[5]!;
    assert.strictEqual(errCall.toolCall?.status, 'failed');
    assert.strictEqual(errCall.toolCall?.output, 'split tool failed');

    const childHistory = loadSessionHistory(CHILD);
    assert.deepStrictEqual(
      childHistory.logs.map((l) => l.type),
      ['user_say', 'thought', 'tool_call', 'agent_say']
    );
    assert.strictEqual(childHistory.logs[0]!.text, 'child-task');
    assert.strictEqual(childHistory.logs[1]!.text, 'Inspecting files.');
    assert.strictEqual(childHistory.logs[2]!.toolCall?.name, 'read');
    assert.strictEqual(childHistory.logs[3]!.text, 'Done from subagent');
    assert.strictEqual(forkableMessageId(childHistory.logs[3]!), childAssistant.id);
  });

  await t.test('mixed assistant message reads session_part rows before trailing inline content', () => {
    const wdb = new DatabaseSync(file);
    wdb.prepare(
      `INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data) VALUES (?, ?, 'assistant', 50, ?, ?, ?)`
    ).run(
      'msg_mixed',
      CHILD,
      V2_NOW - 10,
      V2_NOW - 10,
      JSON.stringify({
        time: { created: V2_NOW - 10, completed: V2_NOW - 9 },
        agent: 'general',
        model: { id: 'm', providerID: 'stub' },
        content: [{ type: 'text', text: 'Inline tail' }]
      })
    );
    wdb.prepare(
      `INSERT INTO session_part (message_id, session_id, ordinal, type, call_id, time_created, time_updated, data) VALUES (?, ?, 0, 'text', NULL, ?, ?, ?)`
    ).run('msg_mixed', CHILD, V2_NOW - 10, V2_NOW - 10, JSON.stringify({ type: 'text', text: 'Split head' }));
    wdb.close();
    closeReadDb();

    const mixedLogs = loadSessionHistory(CHILD).logs.filter((l) => l.messageId === 'msg_mixed');
    assert.deepStrictEqual(mixedLogs.map((l) => l.text), ['Split head', 'Inline tail']);
    assert.strictEqual(forkableMessageId(mixedLogs[0]!), 'msg_mixed');
  });

  await t.test('incremental read detects session_part.time_updated even when session_message.time_updated is unchanged', () => {
    const initial = loadSessionHistory(CHILD);
    const watermark = initial.watermark ?? 0;

    const wdb = new DatabaseSync(file);
    const bumped = watermark + 500;
    wdb.prepare(`UPDATE session_part SET time_updated = ?, data = ? WHERE message_id = ? AND ordinal = 2`).run(
      bumped,
      JSON.stringify({ type: 'text', text: 'Updated subagent reply' }),
      childAssistant.id
    );
    wdb.close();

    const incremental = loadSessionHistory(CHILD, watermark);
    assert.strictEqual(incremental.logs.length, 1);
    assert.strictEqual(incremental.logs[0]!.text, 'Updated subagent reply');
    assert.strictEqual(incremental.watermark, bumped);
  });

  await t.test('liveTurns detects streaming/running tools in session_part and tracks part writes', () => {
    const wdb = new DatabaseSync(file);
    // Mark RUNNING's assistant message completed=null in session_message but older time_updated,
    // while its active streaming tool lives in session_part with a fresher timestamp.
    const runningMsgId = wdb.prepare(`SELECT id FROM session_message WHERE session_id = ? AND type = 'assistant'`).get(RUNNING) as {
      id: string;
    };
    wdb.prepare(`UPDATE session_message SET time_updated = ?, data = ? WHERE id = ?`).run(
      V2_NOW - 30,
      JSON.stringify({
        time: { created: V2_NOW - 25 },
        agent: 'build',
        model: { id: 'm', providerID: 'stub' },
        content: []
      }),
      runningMsgId.id
    );
    wdb.prepare(`UPDATE session_part SET time_updated = ?, data = ? WHERE message_id = ?`).run(
      V2_NOW - 2,
      JSON.stringify({
        type: 'tool',
        id: 'call_9',
        name: 'shell',
        state: { status: 'streaming', input: '{"command":"npm test"}' },
        time: { created: V2_NOW - 20 }
      }),
      runningMsgId.id
    );
    // Also add a fresh running tool in a subagent whose own message timestamp is within window.
    wdb.prepare(
      `INSERT INTO session_v2 (id, project_id, parent_id, slug, directory, title, version, time_created, time_updated)
       VALUES ('ses_sub_live', 'global', ?, 'sub-live', ?, 'Live subagent', '2.0.24', ?, ?)`
    ).run(ROOT, dir, V2_NOW - 10, V2_NOW - 2);
    wdb.prepare(
      `INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data) VALUES (?, ?, 'assistant', 1, ?, ?, ?)`
    ).run(
      'msg_sub_live',
      'ses_sub_live',
      V2_NOW - 10,
      V2_NOW - 10,
      JSON.stringify({ time: { created: V2_NOW - 10 }, agent: 'general', model: { id: 'm', providerID: 'stub' }, content: [] })
    );
    wdb.prepare(
      `INSERT INTO session_part (message_id, session_id, ordinal, type, call_id, time_created, time_updated, data) VALUES (?, ?, 0, 'tool', 'call_sub_1', ?, ?, ?)`
    ).run(
      'msg_sub_live',
      'ses_sub_live',
      V2_NOW - 10,
      V2_NOW - 1,
      JSON.stringify({ type: 'tool', id: 'call_sub_1', name: 'bash', state: { status: 'running', input: {} }, time: { created: V2_NOW - 10 } })
    );
    wdb.close();
    closeReadDb();

    const active = activeSessionIds([ROOT, RUNNING], V2_NOW + 200_000, V2_NOW - 1_000_000);
    assert.ok(active.has(RUNNING));
    assert.ok(active.has('ses_sub_live'));
    const roots = activeRootSessionIds([ROOT, RUNNING], V2_NOW + 200_000, V2_NOW - 1_000_000);
    assert.ok(roots.has(RUNNING));
    assert.ok(roots.has(ROOT));
  });

  await t.test('cloneOpenCodeSession copies session_part rows for full clones and mid-session forks', () => {
    const fullCopy = cloneOpenCodeSession(ROOT, 'Split copy');
    assert.ok(fullCopy);
    closeReadDb();
    assert.deepStrictEqual(
      loadSessionHistory(fullCopy.sessionId).logs.map((l) => l.text),
      loadSessionHistory(ROOT).logs.map((l) => l.text)
    );

    const rootHistory = loadSessionHistory(ROOT);
    const firstAssistant = rootHistory.logs.find((l) => l.type === 'tool_call')!;
    const sliced = cloneOpenCodeSession(ROOT, 'Mid split fork', { upToMessageId: firstAssistant.messageId });
    assert.ok(sliced);
    closeReadDb();
    const slicedHistory = loadSessionHistory(sliced.sessionId);
    assert.ok(slicedHistory.logs.some((l) => l.type === 'thought' && l.text === 'Check the compiler first.'));
    assert.ok(!slicedHistory.logs.some((l) => l.text === 'The build is green.'));
  });

  await t.test('installV2Views(db, { replace: true }) rebuilds temp.part after session_part is created', () => {
    const { file: upgradeFile } = makeV2Fixture();
    const conn = new DatabaseSync(upgradeFile);
    try {
      assert.strictEqual(installV2Views(conn), true);
      createSessionPartTable(conn);
      const rootMsg = conn.prepare(`SELECT id FROM session_message WHERE session_id = ? AND type = 'assistant' LIMIT 1`).get(ROOT) as {
        id: string;
      };
      conn.prepare(
        `INSERT INTO session_part (message_id, session_id, ordinal, type, call_id, time_created, time_updated, data) VALUES (?, ?, 0, 'text', NULL, ?, ?, ?)`
      ).run(rootMsg.id, ROOT, V2_NOW, V2_NOW, JSON.stringify({ type: 'text', text: 'Upgraded split part' }));

      assert.strictEqual(installV2Views(conn, { replace: true }), true);
      const parts = conn.prepare(`SELECT data FROM part WHERE message_id = ?`).all(rootMsg.id) as { data: string }[];
      assert.ok(parts.some((p) => JSON.parse(p.data).text === 'Upgraded split part'));
    } finally {
      conn.close();
    }
  });
});
