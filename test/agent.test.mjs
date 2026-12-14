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
      external: ['fs/promises'],
      plugins: [{ name: 'herdr-stub', setup: (b) => b.onResolve({ filter: /^herdr$/ }, () => ({ path: 'herdr', namespace: 'stub' })) },
        { name: 'herdr-stub-load', setup: (b) => b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const home = () => "/home/u"; export const appHome = () => "/app"; export const readTextFile = async () => null; export const writeTextFile = async () => null;' })) }],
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
  it('skips what is empty or not selected', () => {
    const task = agent.buildTask(card, SITE, ['assignee', 'reporter', 'summary'], '', '  ');
    assert.equal(task, 'Jira issue DEMO-7: Fix the login redirect\nLink: https://x.atlassian.net/browse/DEMO-7\nAssignee: Unassigned');
    assert.ok(!agent.buildTask({ ...card, fields: { summary: 'S' } }, SITE, ['description', 'comment'], '', '').includes('Description'));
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
  it('spaceIn matches a local space by folder', () => {
    const spaces = [{ id: 'a', folder: '/w', machine: 'vps' }, { id: 'b', folder: '/w', machine: null }];
    assert.equal(agent.spaceIn(spaces, '/w'), 'b');
    assert.equal(agent.spaceIn(spaces, '/other'), undefined);
  });
});

describe('agent config', () => {
  const parse = (o) => config.parseConfig(JSON.stringify(o), 'c.json');
  it('defaults, partial overrides and the serialized round trip', () => {
    const d = parse({});
    assert.deepEqual(d.agent, { command: ['pi'], prompt: '', folder: '~', context: ['issuetype', 'status', 'priority', 'labels', 'description', 'comment'] });
    assert.deepEqual(parse({ agent: { command: ['claude', '--model', 'opus'] } }).agent.command, ['claude', '--model', 'opus']);
    assert.deepEqual(parse(JSON.parse(config.serializeConfig(d))), d);
  });
  it('rejects unknown keys and bad values', () => {
    for (const agent of [{ nope: 1 }, { command: [] }, { command: 'pi' }, { command: [''] }, { prompt: 1 }, { folder: '' }, { context: 'x' }, []]) {
      assert.throws(() => parse({ agent }), config.ConfigError, JSON.stringify(agent));
    }
  });
  it('expands ~', () => {
    assert.deepEqual([config.expand('~'), config.expand('~/a'), config.expand('/a'), config.expand('~a')], ['/home/u', '/home/u/a', '/a', '~a']);
  });
});
