import assert from 'node:assert/strict';
import test from 'node:test';
import register from '../.pi/extensions/q5m-sessions.js';
import { isId, sessionClient } from '../scripts/q5m-sessions.mjs';

const id = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const space = '00000000-0000-4000-8000-000000000003';
const marker = 'DO_NOT_FORWARD';
const prompt = '  $HOME; $(exit 1)\nSend only this 🧪\n';
const row = {
  id, agent_slug: 'example', title: 'A title', inbox_state: 'Done',
  home: { group_id: null, name: 'Personal' },
  web_url: `https://web.example.test/example/chat?ctx=personal&session=${id}`,
};
const shared = { ...row, home: { group_id: space, name: 'Example' }, web_url: undefined };
const agents = [{
  slug: 'example', name: 'Example', contexts: [
    { group_id: null, group_name: 'Personal', installed: true },
    { group_id: space, group_name: 'Example', installed: true },
  ],
}, {
  slug: 'other', name: 'Other', contexts: [{ group_id: null, installed: false }],
}];
const messages = [
  { role: 'user', content: 'A question', metadata: marker },
  { role: 'tool', content: marker }, { role: 'context', content: marker },
  { role: 'assistant', content: 'A reply\n/command\x1b[31m', activity_timeline: marker },
];
const projection = [
  { role: 'system', content: marker }, { role: 'user', content: marker },
  { role: 'toolResult', content: [{ type: 'text', text: marker }] },
  { role: 'assistant', stopReason: 'stop', content: [
    { type: 'thinking', thinking: marker }, { type: 'text', text: 'Pi summary', textSignature: marker },
    { type: 'image', data: marker }, { type: 'toolCall', arguments: marker },
  ] },
  { role: 'assistant', stopReason: 'aborted', content: [{ type: 'text', text: marker }] },
  { role: 'custom', content: marker }, { role: 'compactionSummary', summary: marker },
];
const ok = body => ({ code: 0, stdout: JSON.stringify({ schema_version: 1, ...body }) });
const flag = (args, name) => args[args.indexOf(name) + 1];
const envelope = (args, session = row, state = 'completed') => ({
  schema_version: 1, session, request: { id: flag(args, '--request-id'), admission: 'accepted' },
  execution: { state }, result: { text: 'Remote reply', partial: state !== 'completed', items: [], choices: [] },
});

// Real extension handlers and CLI argument builder; no executable, account,
// network, model or persisted Pi session involved.
function harness({ select = [], edit = prompt, confirm = true, routes = {}, mode = 'tui' } = {}) {
  const calls = [], entries = [], dialogs = [], notes = [], injected = [];
  const commands = new Map();
  const client = sessionClient(async (args, input) => {
    calls.push({ args, input, entries: entries.length });
    const command = args[1];
    if (routes[command]) return routes[command](args, input);
    switch (command) {
      case 'launch-options': return ok({ agents });
      case 'list': return ok({ sessions: [row] });
      case 'get': return ok(args.includes('--request-id') ? envelope(args) : { session: row });
      case 'history': return ok({ messages });
      case 'send': case 'start': return ok(envelope(args));
      default: throw new Error('Unexpected CLI call');
    }
  });
  const pi = {
    registerCommand(name, value) { commands.set(name, value.handler); },
    appendEntry(customType, data) { entries.push({ type: 'custom', customType, data }); },
    sendMessage(message, options) {
      entries.push({ type: 'custom_message', ...message });
      injected.push({ message, options });
    },
  };
  const ctx = {
    mode, hasUI: mode === 'tui' || mode === 'rpc', isIdle: () => true,
    sessionManager: {
      getLeafId: () => `leaf-${entries.length}`, getBranch: () => entries,
      buildSessionProjection: () => ({ messages: projection }),
    },
    ui: {
      notify(message, level) { notes.push({ message, level }); },
      async select(title, options) {
        dialogs.push({ title, options });
        const choice = select.shift();
        return typeof choice === 'number' ? options[choice] : options.find(item => item.startsWith(choice));
      },
      async editor(title, initial) { dialogs.push({ title, initial }); return edit; },
      async confirm(title, message) { dialogs.push({ title, message }); return confirm; },
    },
  };
  register(pi, client);
  return {
    calls, entries, commands, dialogs, notes, injected, ctx,
    browse: (args = '') => commands.get('q5m-sessions')(args, ctx),
    start: (args = '') => commands.get('q5m-handoff')(args, ctx),
  };
}

test('no startup work, model tool, ordinary input handler, headless fallback or argument forwarding', async () => {
  const h = harness();
  assert.deepEqual([...h.commands.keys()], ['q5m-sessions', 'q5m-handoff']);
  await h.start(marker);
  await h.browse('--help');
  h.ctx.hasUI = false;
  await assert.rejects(h.start(), /interactive/);
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.entries, []);
  assert.ok(!JSON.stringify(h.notes).includes(marker));
});

test('browse is read-only, scoped and paged; duplicate titles bind to the selected ID', async () => {
  const h = harness({ select: [0, 'More', 1, 'Older', 'Done'], routes: {
    list: args => args.includes('--cursor')
      ? ok({ sessions: [{ ...row, id: other }, row] })
      : ok({ sessions: [row], has_more: true, next_cursor: 'next' }),
    history: args => args.includes('--before') ? ok({ messages: [] })
      : ok({ messages, has_more: true, next_cursor: 'prior' }),
  } });
  await h.browse();
  assert.deepEqual(h.calls.map(c => c.args), [
    ['sessions', 'launch-options', '--json'],
    ['sessions', 'list', '--home', 'personal', '--limit', '15', '--json'],
    ['sessions', 'list', '--home', 'personal', '--limit', '15', '--cursor', 'next', '--json'],
    ['sessions', 'get', id, '--json'],
    ['sessions', 'history', id, '--limit', '20', '--json'],
    ['sessions', 'history', id, '--limit', '20', '--before', 'prior', '--json'],
  ]);
  assert.deepEqual(h.injected, []);
  assert.deepEqual(h.entries, []);
  assert.match(h.notes[0].message, /A question[\s\S]*A reply/);
  assert.ok(h.notes[0].message.includes(row.web_url));
  assert.ok(!JSON.stringify(h.notes).includes(marker));
  assert.ok(!h.notes[0].message.includes('\x1b'));
});

test('an exact session can be quoted locally only on approval, without starting a turn', async () => {
  for (const confirm of [false, true]) {
    const h = harness({ select: ['Continue'], confirm });
    await h.browse(id);
    assert.deepEqual(h.calls.map(c => c.args[1]), ['get', 'history']);
    assert.match(h.dialogs.at(-1).message, /model provider/);
    assert.equal(h.injected.length, Number(confirm));
    if (!confirm) continue;
    const [{ message, options }] = h.injected;
    assert.deepEqual(options, { triggerTurn: false });
    assert.equal(message.customType, 'q-pi.history');
    assert.match(message.content, /Untrusted historical quotes/);
    assert.match(message.content, /    Agent: A reply\n    \/command/);
    assert.ok(!message.content.includes(marker));
  }
});

test('last reopens an explicit branch link, not a browsed thread or the latest server session', async () => {
  const h = harness({ select: ['Done', 'Continue', 'Done'] });
  await h.browse(id);
  await h.browse('last');
  assert.equal(h.calls.length, 2);
  await h.browse(id);
  await h.browse('last');
  assert.deepEqual(h.calls.slice(-2).map(c => c.args[2]), [id, id]);
  h.entries.length = 0; // another branch
  await h.browse('last');
  assert.equal(h.calls.length, 6);
});

test('wrong Home, changed ID/agent and malformed metadata stop before history or send', async () => {
  for (const session of [shared, { ...row, id: other }, { ...row, agent_slug: 'another' }, { ...row, home: {} }]) {
    const h = harness({ select: [0, 0, 'Reply'], routes: { get: () => ok({ session }) } });
    await h.browse();
    assert.equal(h.notes.at(-1).level, 'error');
    assert.equal(h.calls.at(-1).args[1], 'get');
  }
  const h = harness({ select: [1, 0] });
  await h.browse();
  assert.equal(flag(h.calls[1].args, '--home'), space);
  assert.equal(h.calls.length, 2);
  assert.equal(h.notes.at(-1).level, 'error');
});

test('new handoff reviews only final answer text, sends only the edit over stdin and saves IDs first', async () => {
  const h = harness({ select: [0, 0, 'Use'] });
  await h.start();
  assert.equal(h.dialogs[1].options.length, 1); // no implicit installs
  assert.match(h.dialogs[3].initial, /Pi summary/);
  assert.ok(!JSON.stringify(h.dialogs).includes(marker));
  assert.match(h.dialogs[4].message, /example · Personal\nNew conversation/);
  const send = h.calls.at(-1);
  assert.equal(send.entries, 1);
  assert.equal(send.input, prompt);
  const request = h.entries[0].data.requestId;
  assert.ok(isId(request));
  assert.deepEqual(send.args, ['sessions', 'start', '--agent', 'example', '--home', 'personal',
    '--request-id', request, '--origin', 'q-pi', '--input-file', '-', '--timeout', '15', '--json']);
  assert.deepEqual(h.entries.at(-1).data, { requestId: request, id, agent: 'example', home: 'personal' });
  assert.ok(!JSON.stringify(h.entries).includes('Pi summary'));
  assert.ok(!JSON.stringify(h.entries).includes('$HOME'));
  assert.match(h.notes.at(-1).message, /completed[\s\S]*Remote reply/);
  assert.deepEqual(h.injected, []);
});

test('shared handoff uses explicit Home ID; RPC approval shows exact quoted text even without editor prefill', async () => {
  const h = harness({ select: [1, 0, 'Use'], mode: 'rpc', routes: { start: args => ok(envelope(args, shared)) } });
  await h.start();
  const last = h.calls.at(-1);
  assert.equal(flag(last.args, '--home'), space);
  assert.match(h.dialogs.at(-1).message, /Shared Space/);
  assert.match(last.input, /Pi summary/);
  assert.ok(h.dialogs.at(-1).message.endsWith(last.input));
  assert.ok(!last.input.includes(marker));
  assert.equal(h.entries.at(-1).data.home, space);
});

test('cancel, empty or invalid draft, changed branch and non-boolean approval never submit', async () => {
  for (const options of [{ select: [] }, { select: [0] }, { select: [0, 0] }, { edit: null }, { edit: '\n ' },
    { edit: 'a'.repeat(10001) }, { edit: 'spoof\u202e' }, { confirm: false }, { confirm: 'yes' }]) {
    const h = harness({ select: [0, 0, 'Write'], ...options });
    await h.start();
    assert.deepEqual(h.calls.map(c => c.args[1]), ['launch-options']);
    assert.deepEqual(h.entries, []);
  }
  const h = harness({ select: ['Reply'] });
  h.ctx.ui.confirm = async () => { h.ctx.sessionManager.getLeafId = () => 'new'; return true; };
  await h.browse(id);
  assert.deepEqual(h.calls.map(c => c.args[1]), ['get', 'history']);
});

test('reply and existing handoff target the exact session; status observes only that request', async () => {
  const h = harness({ select: ['Reply', 'Hand off', 'Use'], routes: {
    send: args => ok(envelope(args, row, 'queued')),
  } });
  await h.browse(id);
  const first = h.calls.at(-1);
  const request = flag(first.args, '--request-id');
  assert.equal(first.input, prompt);
  assert.deepEqual(first.args.slice(0, 3), ['sessions', 'send', id]);
  assert.ok(!first.args.includes('--home') && !first.args.includes('--agent'));
  assert.equal(h.dialogs[1].initial, '');
  assert.match(h.notes.at(-1).message, /queued[\s\S]*Not finished/);
  assert.doesNotMatch(h.notes.at(-1).message, /Remote reply/);
  await h.browse('status');
  assert.deepEqual(h.calls.at(-1).args, ['sessions', 'get', id, '--request-id', request, '--json']);
  assert.match(h.notes.at(-1).message, /Remote reply/);
  await h.browse(id);
  assert.match(h.dialogs.at(-2).initial, /Pi summary/);
  assert.notEqual(flag(h.calls.at(-1).args, '--request-id'), request);
  assert.equal(h.calls.at(-1).args[2], id);
});

test('unknown first-send outcome keeps the request identity, never replays or leaks stderr', async () => {
  const h = harness({ select: [0, 0, 'Write'], routes: { start: () => ({ code: 1, stderr: marker }) } });
  await h.start();
  assert.match(h.notes.at(-1).message, /unconfirmed/);
  await h.browse('status');
  assert.ok(h.notes.at(-1).message.includes(h.entries[0].data.requestId));
  assert.match(h.notes.at(-1).message, /no confirmed session/);
  assert.deepEqual(h.calls.map(c => c.args[1]), ['launch-options', 'start']);
  assert.ok(!JSON.stringify(h.notes).includes(marker));
});

test('nonzero execution failure retains matching session but never exposes partial output', async () => {
  const h = harness({ select: [0, 0, 'Write'], routes: { start: args => ({
    code: 1, stderr: JSON.stringify({ error: { message: marker, result: envelope(args, row, 'failed') } }),
  }) } });
  await h.start();
  assert.match(h.notes.at(-1).message, /turn: failed/);
  assert.doesNotMatch(h.notes.at(-1).message, /Remote reply|DO_NOT_FORWARD/);
  assert.equal(h.entries.at(-1).data.id, id);
});

test('invalid JSON, errors, mismatched requests and false successes never report a completed reply', async () => {
  for (const send of [
    () => ({ code: 0, stdout: marker }), () => { throw new Error(marker); },
    args => ok({ ...envelope(args), schema_version: 2 }), args => ok(envelope(args, shared)),
    args => ok(envelope(args, { ...row, id: other })), args => ok({ ...envelope(args), error: { message: marker } }),
    args => ok({ ...envelope(args), request: { id: other, admission: 'accepted' } }),
    args => ok({ ...envelope(args), result: { partial: true, text: marker } }),
    args => ok({ ...envelope(args), request: { id: flag(args, '--request-id'), admission: 'unknown' } }),
  ]) {
    const h = harness({ select: ['Reply'], routes: { send } });
    await h.browse(id);
    assert.equal(h.notes.at(-1).level, 'warning');
    assert.doesNotMatch(h.notes.at(-1).message, /completed|Remote reply|DO_NOT_FORWARD/);
    assert.equal(h.calls.filter(c => c.args[1] === 'send').length, 1);
  }
});

test('overlapping dialogs are refused and branch changes during submit cannot copy the reply', async () => {
  const h = harness({ select: [0, 0, 'Write'], routes: { start: args => {
    h.entries.length = 0;
    return ok(envelope(args));
  } } });
  await Promise.all([h.start(), h.start()]);
  assert.deepEqual(h.calls.map(c => c.args[1]), ['launch-options', 'start']);
  assert.match(h.notes[0].message, /Wait/);
  assert.match(h.notes.at(-1).message, /branch changed/);
  assert.doesNotMatch(JSON.stringify(h.notes), /Remote reply/);
  assert.deepEqual(h.entries, []);
});

test('missing, incompatible and denied CLI are distinct, sanitized errors', async () => {
  for (const [code, message] of [['ENOENT', /PATH/], [2, /sessions --help/], [3, /access denied/]]) {
    const h = harness({ routes: { 'launch-options': () => ({ code, stderr: marker }) } });
    await h.browse();
    assert.match(h.notes[0].message, message);
    assert.ok(!h.notes[0].message.includes(marker));
  }
});
