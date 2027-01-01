import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, mkdtempSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

const read = (path) => readFileSync(path, 'utf8');

function markdownFiles(directory = '.') {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (['.git', 'node_modules', 'private'].includes(entry.name)) return [];
    const path = join(directory, entry.name);
    return entry.isDirectory() ? markdownFiles(path) : entry.name.endsWith('.md') ? [path] : [];
  });
}

test('portable startup contract and fallback skill exist', () => {
  const contract = read('AGENTS.md');
  assert.match(contract, /user should not have to say/i);
  assert.match(contract, /private\/AGENTS\.md/);
  assert.match(contract, /Never bypass/);
  const skill = read('.agents/skills/q5m-workflows/SKILL.md');
  assert.match(skill, /^---\nname: q5m-workflows\ndescription: .+\n---\n/);
  for (const command of ['catalog', 'agents', 'route', 'agent', 'tools']) {
    assert.ok(skill.includes(`q5m ${command}`));
  }
});

test('agent-led onboarding is discoverable and bounded by install approval', () => {
  const contract = read('AGENTS.md');
  const setup = read('docs/setup.md');
  const skill = read('.agents/skills/q5m-workflows/SKILL.md');
  const install = 'npm install --global --ignore-scripts @q5m-ai/cli';
  for (const text of [contract, setup, skill]) {
    assert.ok(text.includes(install));
    assert.match(text, /approval/i);
    assert.match(text, /sudo/);
  }
  assert.match(contract, /already supplies this approval/);
  assert.match(contract, /A successful install is not a successful login/);
  assert.match(contract, /resume the original task/);
  assert.match(skill, /\[the setup guide\]\(\.\.\/\.\.\/\.\.\/docs\/setup\.md\)/);
  assert.match(read('README.md'), /Set up q5m for me/);
});

test('Pi prompt files have descriptions and are discoverable without custom settings', () => {
  const files = readdirSync('.pi/prompts');
  assert.deepEqual(files.sort(), ['build-workflow.md', 'day-plan.md', 'weekly-review.md']);
  for (const file of files) {
    const text = read(join('.pi/prompts', file));
    assert.match(text, /^---\ndescription: .+\n/);
    assert.match(text, /private\//);
  }
});

test('Paseo project icon preserves the original Q agent PNG', () => {
  const png = readFileSync('favicon.png');
  assert.ok(png.length <= 32 * 1024, 'Paseo limits icons to 32 KB');
  assert.deepEqual(png.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  assert.equal(png.toString('ascii', 12, 16), 'IHDR');
  assert.equal(png.readUInt32BE(16), 120);
  assert.equal(png.readUInt32BE(20), 120);
  // q5m-platform agents/q/icon.png, source commit recorded in docs/setup.md.
  assert.equal(createHash('sha256').update(png).digest('hex'),
    'fb8cd731e5546fd7b7f45467095e59e99ebd45137179823191c40f446279380c');
  assert.ok(!existsSync('favicon.svg'), 'A root SVG would shadow Q’s PNG in Paseo');
});

test('local Markdown links resolve', () => {
  for (const file of markdownFiles()) {
    for (const match of read(file).matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
      const target = match[1];
      if (/^(https?:|#|mailto:)/.test(target)) continue;
      assert.ok(existsSync(resolve(dirname(file), target.split('#')[0])), `${file}: missing ${target}`);
    }
  }
});

test('public docs contain no host-specific checkout paths', () => {
  for (const file of markdownFiles()) {
    assert.doesNotMatch(read(file), /\/(?:home|Users)\/[^\s/]+\/|\/opt\/q5m\//, file);
  }
});

test('ignore rules protect personal artifacts but retain public resources', () => {
  // Independent of the caller checkout/index; also works in a source archive.
  const directory = mkdtempSync(join(tmpdir(), 'q-pi-ignore-'));
  try {
    const init = spawnSync('git', ['init', '-q', directory], { encoding: 'utf8' });
    assert.equal(init.status, 0, init.stderr);
    copyFileSync('.gitignore', join(directory, '.gitignore'));
    const ignored = ['private/AGENTS.md', 'private/report.html', '.env', '.env.local',
      '.pi/auth.json', '.pi/settings.json', '.pi/npm/cache.json', '.pi/git/package/file',
      '.pi/extensions/private.js', '.pi/extensions/custom/index.ts',
      'exports/calendar.csv', 'sessions/session.json', 'conversation.jsonl', 'debug.log'];
    const publicPaths = ['AGENTS.md', 'README.md', 'favicon.png', '.pi/prompts/day-plan.md',
      '.agents/skills/q5m-workflows/SKILL.md', 'scripts/doctor.mjs', 'examples/private-AGENTS.md',
      '.pi/extensions/q5m-sessions.js'];
    for (const [paths, expected] of [[ignored, 0], [publicPaths, 1]]) {
      for (const path of paths) {
        const result = spawnSync('git', ['check-ignore', '--no-index', '-q', path], { cwd: directory });
        assert.equal(result.status, expected, path);
      }
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
