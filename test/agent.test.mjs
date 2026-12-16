// src/agent.ts and src/config.ts's agent key, bundled for node (config.ts imports Herdr's runtime, stubbed here).
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';

let agent, config;
before(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hj-agent-'));
  const bundle = async (entry) => {
    const outfile = join(dir, entry.replace(/.*\//, '').replace('.ts', '.mjs'));
    await build({
      entryPoints: [entry], outfile, bundle: true, format: 'esm', platform: 'node', logLevel: 'silent',
      plugins: [{ name: 'herdr-stub', setup: (b) => b.onResolve({ filter: /^herdr$/ }, () => ({ path: 'herdr', namespace: 'stub' })) },
        { name: 'herdr-stub-load', setup: (b) => b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const theme = () => ({}); export const home = () => "/home/u"; export const appHome = () => "/app"; export const readTextFile = async () => null; export const writeTextFile = async () => null; export const exec = async () => ({ code: 0, stdout: "", stderr: "" });' })) }],
    });
    return import(outfile);
  };
  agent = await bundle('src/agent.ts');
  config = await bundle('src/config.ts');
});

const doc = (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const card = {
  key: 'DEMO-7',
  statusId: '1',
  fields: {
    summary: 'Fix the login redirect',
    status: { name: 'In Progress' },
    issuetype: { name: 'Bug' },
    priority: { name: 'High' },
    labels: ['auth', 'web'],
    assignee: null,
    description: doc('Users land on /undefined after login.'),
    comment: { comments: [{ author: { displayName: 'Ada' }, created: '2026-12-01T10:00:00.000+0000', body: doc('Seen on Safari too.') }] },
  },
};
const SITE = 'https://x.atlassian.net';

describe('buildTask', () => {
  it('lays out prompt, header, fields, description, comments and extra', () => {
    const task = agent.buildTask(card, SITE, ['issuetype', 'status', 'priority', 'labels', 'description', 'comment'], 'Work in TDD.', 'Open a PR.');
    assert.equal(task, [
      'Work in TDD.',
      'Jira issue DEMO-7: Fix the login redirect\nLink: https://x.atlassian.net/browse/DEMO-7\nType: Bug\nStatus: In Progress\nPriority: High\nLabels: auth, web',
      'Description:\nUsers land on /undefined after login.',
      'Comments:\n- Ada (2026-12-01 10:00): Seen on Safari too.',
      'Open a PR.',
    ].join('\n\n'));
  });
  it('follows the order of the context', () => {
    const task = agent.buildTask(card, SITE, ['description', 'status'], '', '');
    assert.equal(task, 'Jira issue DEMO-7: Fix the login redirect\nLink: https://x.atlassian.net/browse/DEMO-7\n\nDescription:\nUsers land on /undefined after login.\n\nStatus: In Progress');
  });
  it('skips what is empty or not selected', () => {
    const task = agent.buildTask(card, SITE, ['assignee', 'reporter', 'summary'], '', '  ');
    assert.equal(task, 'Jira issue DEMO-7: Fix the login redirect\nLink: https://x.atlassian.net/browse/DEMO-7\nAssignee: Unassigned');
    assert.ok(!agent.buildTask({ ...card, fields: { summary: 'S' } }, SITE, ['description', 'comment'], '', '').includes('Description'));
  });
  it('labels fields by their configured names', () => {
    const c = { ...card, fields: { ...card.fields, customfield_10062: { value: 'Yes' } } };
    const task = agent.buildTask(c, SITE, ['customfield_10062', 'status', 'priority'], '', '', [], { customfield_10062: 'Document Update', priority: 'Urgency' });
    assert.equal(task, 'Jira issue DEMO-7: Fix the login redirect\nLink: https://x.atlassian.net/browse/DEMO-7\nDocument Update: Yes\nStatus: In Progress\nUrgency: High');
  });
});

describe('trackAgents', () => {
  const t = (address, key, status, extra = {}) => ({ address, state: 'live', status, program: { name: 'pi' }, labels: { 'herdr-jira.issue': key, 'herdr-jira.site': SITE }, ...extra });
  it('keeps live terminals of this site, by key', () => {
    const m = agent.trackAgents([
      t('t1', 'DEMO-1', 'working'),
      t('t2', 'DEMO-2', null, { state: 'finished' }),
      t('t3', 'DEMO-3', 'idle', { labels: { 'herdr-jira.issue': 'DEMO-3', 'herdr-jira.site': 'https://other' } }),
      { address: 't4', state: 'live', labels: {} },
      { address: 't5', state: 'live' },
      null,
    ], SITE);
    assert.deepEqual([...m], [['DEMO-1', { address: 't1', status: 'working', program: 'pi' }]]);
  });
  it('drops a shell with no status (its agent has exited) but keeps a plain command', () => {
    const m = agent.trackAgents([
      t('s1', 'K-1', null, { program: { name: 'zsh', shell: true } }),
      t('s2', 'K-2', 'working', { program: { name: 'zsh', shell: true } }),
      t('s3', 'K-3', null, { program: { name: 'sleep', shell: false } }),
    ], SITE);
    assert.deepEqual([...m.keys()], ['K-2', 'K-3']);
  });
  it('keeps the most urgent of several for one key', () => {
    const m = agent.trackAgents([t('a', 'K-1', 'idle'), t('b', 'K-1', 'blocked'), t('c', 'K-1', 'working'), t('d', 'K-1', null)], SITE);
    assert.equal(m.get('K-1').address, 'b');
    assert.equal(agent.trackAgents([t('a', 'K-1', null), t('b', 'K-1', 'idle')], SITE).get('K-1').address, 'b');
    assert.equal(agent.trackAgents([t('a', 'K-1', 'working'), t('b', 'K-1', 'done')], SITE).get('K-1').address, 'b');
  });
});

describe('launch', () => {
  it('launchArgs builds the hc run argv', () => {
    assert.deepEqual(agent.launchArgs({ folder: '/w', spaceId: 'sp1', tabId: 'tb1', key: 'K-1', site: SITE, shell: '/bin/zsh', command: ['pi', '--x'], task: 'do it' }), [
      'run', '--json', '--bg', '--keep', '--no-parent', '--cwd', '/w',
      '--label', 'herdr.space=sp1', '--label', 'herdr.tab=tb1', '--label', 'herdr-jira.issue=K-1', '--label', `herdr-jira.site=${SITE}`,
      '--', '/bin/zsh', '-ic', '"$@"; exec "$0" -i', '/bin/zsh', 'pi', '--x', 'do it',
    ]);
  });
  it('newId has Herdr\'s shape', () => {
    assert.match(agent.newId('sp'), /^sp[0-9a-f]{32}$/);
    assert.match(agent.newId('tb'), /^tb[0-9a-f]{32}$/);
  });
  it('launchArgs wraps by the shell: fish, other shells, sh family', () => {
    const l = { folder: '/w', spaceId: 'sp1', tabId: 'tb1', key: 'K-1', site: SITE, command: ['pi'], task: 't' };
    const tail = (shell) => agent.launchArgs({ ...l, shell }).slice(agent.launchArgs({ ...l, shell }).indexOf('--') + 1);
    assert.deepEqual(tail('/usr/bin/fish'), ['/usr/bin/fish', '-ic', 'and $argv; set -l f (status fish-path); exec $f -i', 'pi', 't']);
    assert.deepEqual(tail('/bin/nu'), ['/bin/sh', '-c', '"$@"; exec "$0" -i', '/bin/nu', 'pi', 't']);
    for (const sh of ['bash', 'zsh', 'sh', 'dash', 'ksh']) assert.deepEqual(tail(`/x/${sh}`).slice(0, 4), [`/x/${sh}`, '-ic', '"$@"; exec "$0" -i', `/x/${sh}`]);
  });
});

describe('spaceFor', () => {
  const spaces = [
    { id: 'remote', machine: 'vps', tabs: [{ id: 't0' }] },
    { id: 'a', machine: null, folder: '/elsewhere', tabs: [{ id: 't1' }] },
    { id: 'b', machine: null, folder: '/x', tabs: [{ id: 't2' }, { id: 't3' }] },
  ];
  const pane = (tab, cwd, terminal = 'tm') => ({ tab, cwd, terminal });
  it('reuses the space of the first local pane in the folder, ignoring trailing slashes', () => {
    assert.equal(agent.spaceFor(spaces, [pane('t1', '/other'), pane('t3', '/w/p/'), pane('t1', '/w/p')], '/w/p'), 'b');
    assert.equal(agent.spaceFor(spaces, [pane('t1', '/w/p')], '/w/p/'), 'a');
  });
  it('skips remote spaces, mod panes and panes without a folder; none means undefined', () => {
    assert.equal(agent.spaceFor(spaces, [pane('t0', '/w'), pane('t1', '/w', null), pane('t2', null)], '/w'), undefined);
    assert.equal(agent.spaceFor(spaces, [], '/w'), undefined);
    assert.equal(agent.spaceFor(spaces, [pane('t2', '/w/p')], '/'), undefined);
  });
});

describe('command parsing', () => {
  const cases = [
    ['pi --model x', ['pi', '--model', 'x']],
    ['  a   b ', ['a', 'b']],
    ['sh -c "echo \\"hi\\" there" sh', ['sh', '-c', 'echo "hi" there', 'sh']],
    ["a 'b  c' d", ['a', 'b  c', 'd']],
    ['a b\\ c', ['a', 'b c']],
    ["a '' \"\"", ['a', '', '']],
    ["it\\'s\\ ok\"x y\"", ["it's okx y"]],
    ['"C:\\\\dir" \'a\\b\'', ['C:\\dir', 'a\\b']],
  ];
  for (const [line, argv] of cases) it(`splits ${line}`, () => assert.deepEqual(agent.splitCommand(line), argv));
  it('rejects an unclosed quote or a lone backslash', () => {
    assert.throws(() => agent.splitCommand('a "b'), /unclosed/);
    assert.throws(() => agent.splitCommand("a 'b"), /unclosed/);
    assert.throws(() => agent.splitCommand('a\\'), /backslash/);
  });
  it('joinCommand round-trips, quoting what needs it', () => {
    const argv = ['sh', '-c', 'echo "hi" there; $x', 'a b', '', "it's", 'back\\slash', 'plain/path:1=2'];
    assert.deepEqual(agent.splitCommand(agent.joinCommand(argv)), argv);
    assert.equal(agent.joinCommand(['pi', 'a b']), 'pi "a b"');
  });
});

describe('agent config', () => {
  const parse = (o) => config.parseConfig(JSON.stringify(o), 'c.json');
  it('defaults, partial overrides and the serialized round trip', () => {
    const d = parse({});
    assert.deepEqual(d.agent, { command: ['pi'], prompt: '', folder: '~', context: ['issuetype', 'status', 'priority', 'labels', 'description', 'comment'], skills: { global: ['~/.claude/skills', '~/.agents/skills'], local: ['.claude/skills', '.agents/skills'], default: [] } });
    assert.deepEqual(parse({ agent: { command: ['claude', '--model', 'opus'] } }).agent.command, ['claude', '--model', 'opus']);
    assert.deepEqual(parse(JSON.parse(config.serializeConfig(d))), d);
  });
  it('rejects unknown keys and bad values', () => {
    for (const agent of [{ nope: 1 }, { command: [] }, { command: 'pi' }, { command: [''] }, { prompt: 1 }, { folder: '' }, { context: 'x' }, []]) {
      assert.throws(() => parse({ agent }), config.ConfigError, JSON.stringify(agent));
    }
  });
  it('reads agent.skills, a missing sub-key keeping its default, and round-trips it', () => {
    const c = parse({ agent: { skills: { local: ['skills'], default: ['triage'] } } });
    assert.deepEqual(c.agent.skills, { global: ['~/.claude/skills', '~/.agents/skills'], local: ['skills'], default: ['triage'] });
    assert.deepEqual(parse(JSON.parse(config.serializeConfig(c))), c);
  });
  it('rejects bad agent.skills, naming the key', () => {
    for (const skills of [{ nope: [] }, { global: 'x' }, { local: [''] }, { default: [1] }, []]) {
      assert.throws(() => parse({ agent: { skills } }), config.ConfigError, JSON.stringify(skills));
    }
    assert.throws(() => parse({ agent: { skills: { x: 1 } } }), /agent\.skills\.x/);
  });
  it('expands ~', () => {
    assert.deepEqual([config.expand('~'), config.expand('~/a'), config.expand('/a'), config.expand('~a')], ['/home/u', '/home/u/a', '/a', '~a']);
  });
});
