// UI adapter for `q5m sessions` (schema 1). Only the installed CLI handles
// credentials, API endpoints, authorization and remote execution.
import { execFile } from 'node:child_process';

export class SessionError extends Error {}

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const slug = /^[a-z0-9][a-z0-9-]{0,199}$/;
export const isId = value => typeof value === 'string' && uuid.test(value);

function check(condition) {
  if (!condition) throw new SessionError('Unexpected q5m session response or destination. Stopped.');
}

// Don't pass terminal escapes, directional overrides or extra lines to pickers.
export function text(value) {
  return typeof value === 'string'
    ? value.replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\p{Bidi_Control}\u2028\u2029]/gu, ' ')
    : '';
}

function label(value) {
  return text(value).replace(/\s+/g, ' ').trim().slice(0, 72).toWellFormed();
}

function homeId(id) {
  check(id === null || isId(id)); // Missing Home must never mean Personal.
  return id === null ? 'personal' : id;
}

function homeLabel(id, name) {
  return id === 'personal' ? 'Personal' : `Space: ${label(name) || 'Unnamed'} (${id})`;
}

function checkRequest(target) {
  check(isId(target.requestId) && typeof target.agent === 'string' && slug.test(target.agent));
  check(target.home === 'personal' || isId(target.home));
  check(target.id === undefined || isId(target.id));
}

function session(row, expected) {
  check(isId(row?.id) && typeof row.agent_slug === 'string' && slug.test(row.agent_slug));
  const home = homeId(row.home?.group_id);
  check((!expected.id || row.id === expected.id) && (!expected.home || home === expected.home)
    && (!expected.agent || row.agent_slug === expected.agent));
  const url = URL.parse(row.web_url);
  const link = url?.protocol === 'https:' && !url.username && !url.password && !url.hash
    && url.pathname === `/${row.agent_slug}/chat` && url.searchParams.size === 2
    && url.searchParams.get('session') === row.id && url.searchParams.get('ctx') === home
    ? url.href : undefined;
  return {
    id: row.id, agent: row.agent_slug, home, homeLabel: homeLabel(home, row.home.name),
    title: label(row.title) || 'Untitled', state: label(row.inbox_state), link,
  };
}

function cursor(page) {
  if (!page.has_more) return undefined;
  check(typeof page.next_cursor === 'string' && /^[a-zA-Z0-9_-]{1,2048}$/.test(page.next_cursor));
  return page.next_cursor;
}

function execute(args, input) {
  return new Promise(resolve => {
    const child = execFile('q5m', args, {
      shell: false, windowsHide: true, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024,
      timeout: input === undefined ? 30_000 : 150_000,
    }, (error, stdout, stderr) => resolve({ code: error ? error.code ?? 1 : 0, stdout, stderr }));
    // A failed spawn/early exit can also close the pipe. Never retry a send.
    child.stdin.on('error', () => resolve({ code: 1 }));
    child.stdin.end(input);
  });
}

function parse(source) {
  try { return JSON.parse(source); } catch { return null; }
}

const active = ['queued', 'running'];
const failed = ['failed', 'cancelled', 'interrupted', 'recovery_required', 'unavailable'];

// Even a successful `get` may describe a failed turn. Never display a reply
// from an unrelated request, a partial stream or an unverified destination.
function outcome(data, target) {
  check(data?.schema_version === 1 && data.request?.id === target.requestId);
  const conversation = session(data.session, target);
  const state = data.execution?.state;
  const accepted = data.request.admission === 'accepted';
  if (accepted && failed.includes(state)) return { conversation, state };
  if (!accepted || data.error) return { conversation, state: 'unknown' };
  if (active.includes(state)) return { conversation, state };
  const result = data.result;
  if (state !== 'completed' || result?.partial !== false || typeof result.text !== 'string') {
    return { conversation, state: 'unknown' };
  }
  return {
    conversation, state, reply: text(result.text),
    hasExtras: Boolean(result.choices?.length || result.items?.some(item => item?.role !== 'assistant')),
  };
}

export function sessionClient(run = execute) {
  async function call(args, input) {
    const { code, stdout, stderr } = await run(['sessions', ...args, '--json'], input);
    if (code === 0) {
      const data = parse(stdout);
      check(data?.schema_version === 1);
      return data;
    }
    // A nonzero exit may still identify accepted work. Only use its verified
    // identity and state, never raw diagnostics or an echoed prompt.
    const result = parse(stderr)?.error?.result;
    if (input !== undefined && result?.session) return { ...result, error: true };
    if (code === 'ENOENT') throw new SessionError('q5m not found on PATH. See docs/setup.md.');
    if (code === 2) throw new SessionError('Check `q5m sessions --help` (requires q5m CLI 0.3+).');
    if (code === 3) throw new SessionError('q5m access denied. Check sign-in and Home access.');
    throw new SessionError('q5m session request failed. Check the connection and CLI version.');
  }

  return {
    async homes() {
      const data = await call(['launch-options']);
      check(Array.isArray(data.agents));
      const homes = new Map();
      for (const agent of data.agents) {
        check(typeof agent?.slug === 'string' && slug.test(agent.slug) && Array.isArray(agent.contexts));
        for (const context of agent.contexts) {
          const home = homeId(context?.group_id);
          // Only offer existing installs. Starting with a new Personal agent
          // would also install it, which isn't part of handing off a note.
          if (context.installed !== true) continue;
          if (!homes.has(home)) homes.set(home, {
            home, homeLabel: homeLabel(home, context.group_name), agents: [],
          });
          homes.get(home).agents.push({ agent: agent.slug, name: label(agent.name) });
        }
      }
      return [...homes.values()];
    },
    async list(home, after) {
      check(home === 'personal' || isId(home));
      const data = await call(['list', '--home', home, '--limit', '15', ...(after ? ['--cursor', after] : [])]);
      check(Array.isArray(data.sessions));
      return { rows: data.sessions.map(row => session(row, { home })), next: cursor(data) };
    },
    async get(target) {
      check(isId(target.id));
      const data = await call(['get', target.id]);
      return session(data.session, target);
    },
    async history(id, before) {
      check(isId(id));
      const data = await call(['history', id, '--limit', '20', ...(before ? ['--before', before] : [])]);
      check(Array.isArray(data.messages));
      const lines = data.messages.flatMap(message => {
        if (!['user', 'assistant'].includes(message?.role)) return [];
        const body = text(message.content).trim();
        return body ? [`${message.role === 'user' ? 'You' : 'Agent'}: ${body}`] : [];
      });
      const body = lines.join('\n\n');
      const excerpt = body.length > 8000 ? `[Earlier text clipped]\n${body.slice(-8000).toWellFormed()}` : body;
      return { excerpt, next: cursor(data) };
    },
    async submit(target, prompt) {
      checkRequest(target);
      check(typeof prompt === 'string' && prompt.trim() && prompt.isWellFormed());
      const command = target.id ? ['send', target.id] : ['start', '--agent', target.agent, '--home', target.home];
      const data = await call([...command, '--request-id', target.requestId, '--origin', 'q-pi',
        '--input-file', '-', '--timeout', '15'], prompt);
      return outcome(data, target);
    },
    async status(target) {
      checkRequest(target);
      check(isId(target.id));
      return outcome(await call(['get', target.id, '--request-id', target.requestId]), target);
    },
  };
}
