// Development info: src/jira.ts's dev-status client against the fake Jira, and src/fields.ts's badge.
// Both are bundled for node; Herdr's `exec` is stubbed to run only curl, for real.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { startFakeJira } from './fake-jira.mjs';

let jira, fields, fake, client;
before(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hj-dev-'));
  const bundle = async (entry) => {
    const outfile = join(dir, entry.replace(/.*\//, '').replace('.ts', '.mjs'));
    await build({
      entryPoints: [entry], outfile, bundle: true, format: 'esm', platform: 'node', logLevel: 'silent',
      plugins: [{ name: 'herdr-stub', setup: (b) => {
        b.onResolve({ filter: /^herdr$/ }, () => ({ path: 'herdr', namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: `
          import { execFile } from "node:child_process";
          export const home = () => "/home/u"; export const appHome = () => "/app";
          export const readTextFile = async () => null; export const writeTextFile = async () => null;
          export const exec = (cmd, args) => new Promise((resolve) => {
            if (cmd !== "curl") return resolve({ code: 1, stdout: "", stderr: "stub" });
            execFile(cmd, args, { maxBuffer: 1 << 24 }, (e, stdout, stderr) => resolve({ code: e ? (e.code ?? 1) : 0, stdout, stderr }));
          });` }));
      } }],
    });
    return import(outfile);
  };
  jira = await bundle('src/jira.ts');
  fields = await bundle('src/fields.ts');
  fake = await startFakeJira();
  client = new jira.JiraClient({ site: fake.url, email: 'fake@example.com', token: 'fake-token', project: 'DEMO' });
});
after(() => fake?.close());

describe('dev-status client', () => {
  it('summarizes a merged PR, a branch and commits', async () => {
    assert.deepEqual(await client.devSummary('10001'), { prs: 1, prState: 'MERGED', branches: 1, commits: 11, instances: ['stash'] });
  });

  it('summarizes an open PR with no branches', async () => {
    assert.deepEqual(await client.devSummary('10002'), { prs: 1, prState: 'OPEN', branches: 0, commits: 2, instances: ['stash'] });
  });

  it('an issue with nothing is all zeros', async () => {
    assert.deepEqual(await client.devSummary('10003'), { prs: 0, prState: null, branches: 0, commits: 0, instances: [] });
  });

  it('detail merges pull requests and branches across calls', async () => {
    const d = await client.devDetail('10001', ['stash']);
    assert.deepEqual(d.pullRequests.map((p) => [p.title, p.status, p.source, p.destination, p.repo]), [['Add CI workflow', 'MERGED', 'feature/DEMO-1-ci', 'main', 'app']]);
    assert.match(d.pullRequests[0].url, /pull-requests\/42$/);
    assert.deepEqual(d.branches.map((b) => [b.name, b.repo]), [['feature/DEMO-1-ci', 'app']]);
  });

  it('detail for an instance that holds nothing is empty, and for no instances makes no call', async () => {
    assert.deepEqual(await client.devDetail('10001', ['github']), { pullRequests: [], branches: [] });
    assert.deepEqual(await client.devDetail('10001', []), { pullRequests: [], branches: [] });
  });

  it('a wrong token is a 401 error', async () => {
    const bad = new jira.JiraClient({ site: fake.url, email: 'fake@example.com', token: 'nope', project: 'DEMO' });
    await assert.rejects(bad.devSummary('10001'), /401/);
  });

  it('an unknown issue id is a 404 error', async () => {
    await assert.rejects(client.devSummary('99999'), /404/);
  });

  it('parses malformed bodies defensively', () => {
    assert.deepEqual(jira.parseDevSummary(null), { prs: 0, prState: null, branches: 0, commits: 0, instances: [] });
    assert.deepEqual(jira.parseDevSummary({ summary: { pullrequest: { overall: { count: 'x', state: 'WEIRD' } } } }).prState, null);
    assert.deepEqual(jira.parseDevDetail({ detail: [{ pullRequests: [{ name: 5 }], branches: 'x' }, null] }).pullRequests[0].title, '');
  });

  it('the card keeps the numeric id; the gate field comes as Jira serializes it', async () => {
    const cards = await client.issues({ id: 1, name: 'x', type: 'scrum' }, [{ id: 1, name: 's', state: 'active' }], ['customfield_10000', 'status']);
    const byKey = Object.fromEntries(cards.map((c) => [c.key, c]));
    assert.equal(byKey['DEMO-1'].id, '10001');
    assert.equal(fields.mayHaveDev(byKey['DEMO-1']), true);
    assert.equal(fields.mayHaveDev(byKey['DEMO-3']), false); // "{}"
  });
});

describe('development badge', () => {
  const card = (dev, extra = {}) => ({ id: '1', key: 'K-1', statusId: '1', fields: {}, dev, ...extra });
  const dev = (o) => ({ prs: 0, prState: null, branches: 0, commits: 0, instances: ['stash'], ...o });
  const render = (d) => fields.renderField('development', card(d));

  it('PR state and commits', () => assert.equal(render(dev({ prs: 1, prState: 'MERGED', commits: 11 })), '⑂ 1 PR merged · 11 commits'));
  it('pluralizes', () => assert.equal(render(dev({ prs: 2, prState: 'OPEN', commits: 1 })), '⑂ 2 PRs open · 1 commit'));
  it('branches when there are no PRs', () => assert.equal(render(dev({ branches: 2, commits: 3 })), '⑂ 2 branches · 3 commits'));
  it('one branch, no commits', () => assert.equal(render(dev({ branches: 1 })), '⑂ 1 branch'));
  it('commits alone', () => assert.equal(render(dev({ commits: 4 })), '⑂ 4 commits'));
  it('nothing renders as empty', () => assert.equal(render(dev({})), ''));
  it('not loaded renders as empty', () => assert.equal(render(undefined), ''));

  it('requests customfield_10000 from Jira', () => assert.ok(fields.jiraFields(['key', 'development']).includes('customfield_10000')));

  it('the gate skips only clearly empty values', () => {
    const gate = (v) => fields.mayHaveDev(card(undefined, { fields: { customfield_10000: v } }));
    assert.equal(gate('{}'), false);
    assert.equal(gate({}), false);
    assert.equal(gate(null), true); // search returns null: unknown
    assert.equal(gate(undefined), true);
    assert.equal(gate('{pullrequest={dataType=pullrequest, state=OPEN, stateCount=1}, json={}}'), true);
  });
});
