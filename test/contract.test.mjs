// Contract test for the Jira REST subset: runs against the fake by default, read-only against a real site with JIRA_LIVE=1.
import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { startFakeJira } from './fake-jira.mjs';
import { validateRequest, validateResponse } from './validate.mjs';

const LIVE = process.env.JIRA_LIVE === '1';
const A = '/rest/api/3';
const G = '/rest/agile/1.0';
const T = {
  myself: `${A}/myself`,
  statuses: `${A}/status`,
  search: `${A}/search/jql`,
  issue: `${A}/issue/{issueIdOrKey}`,
  editmeta: `${A}/issue/{issueIdOrKey}/editmeta`,
  transitions: `${A}/issue/{issueIdOrKey}/transitions`,
  comment: `${A}/issue/{issueIdOrKey}/comment`,
  assignable: `${A}/user/assignable/search`,
  assignee: `${A}/issue/{issueIdOrKey}/assignee`,
  boards: `${G}/board`,
  boardConfig: `${G}/board/{boardId}/configuration`,
  boardSprints: `${G}/board/{boardId}/sprint`,
  boardIssues: `${G}/board/{boardId}/issue`,
  sprintIssues: `${G}/sprint/{sprintId}/issue`,
};
const doc = (text) => ({ version: 1, type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

function loadCredentials() {
  const file = process.env.HERDR_JIRA_CREDENTIALS ?? join(homedir(), '.config/herdr-jira/credentials.json');
  let st;
  try {
    st = statSync(file);
  } catch {
    return { skip: `no credentials file at ${file} (run scripts/creds-init)` };
  }
  if (st.mode & 0o077) throw new Error(`${file} is group/world-readable; run: chmod 600 ${file}`);
  const c = JSON.parse(readFileSync(file, 'utf8'));
  const project = process.env.JIRA_PROJECT ?? c.project;
  for (const [k, v] of Object.entries({ site: c.site, email: c.email, token: c.token, project })) {
    if (!v || /example|REPLACE/i.test(v)) return { skip: `credentials file has no real "${k}" yet` };
  }
  return { url: c.site.replace(/\/$/, ''), email: c.email, token: c.token, project };
}

let target;
let fake;
if (LIVE) target = loadCredentials();
else {
  fake = await startFakeJira();
  target = { url: fake.url, email: 'fake@example.com', token: 'fake-token', project: 'DEMO' };
  after(() => fake.close());
}
const fakeOnly = LIVE ? 'fake only' : undefined;

const basic = (t = target) => 'Basic ' + Buffer.from(`${t.email}:${t.token}`).toString('base64');
const control = (path, body) => fetch(target.url + path, { method: 'POST', body: JSON.stringify(body ?? {}) });

async function call(method, template, { path = template, query, body, auth = basic(), expect } = {}) {
  const qs = query ? '?' + new URLSearchParams(query) : '';
  const res = await fetch(target.url + path + qs, {
    method,
    headers: { accept: 'application/json', ...(auth && { authorization: auth }), ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  // Jira's 401 body is plain text whatever its content-type says, so fall back to the raw text.
  let json = text || undefined;
  let isJson = false;
  try {
    if (text) (json = JSON.parse(text)), (isJson = true);
  } catch {}
  if (expect !== undefined) assert.equal(res.status, expect, text);
  if (isJson || !text) assert.deepEqual(validateResponse(method, template, res.status, json), [], `${method} ${path} -> ${res.status} violates the spec`);
  return { status: res.status, body: json, headers: res.headers };
}

const issuePath = (key) => `${A}/issue/${key}`;
const jqlAll = () => `project = ${target.project}`;

async function searchAll(jql, maxResults, fields = 'key,summary,status') {
  const keys = [];
  let pages = 0;
  let token;
  do {
    const query = { jql, maxResults: String(maxResults), fields, ...(token && { nextPageToken: token }) };
    const { body } = await call('GET', T.search, { query, expect: 200 });
    pages++;
    keys.push(...body.issues.map((i) => i.key));
    token = body.nextPageToken;
    assert.equal(body.isLast, !token);
    assert.ok(pages < 1000);
  } while (token);
  return { keys, pages };
}

if (target.skip) it('live contract', { skip: target.skip }, () => {});

describe('jira contract', { skip: Boolean(target.skip) }, () => {
  beforeEach(async () => {
    if (fake) await control('/__fake/reset');
  });

  it('GET myself returns the authenticated user', async () => {
    const { body } = await call('GET', T.myself, { expect: 200 });
    assert.ok(body.accountId);
    if (!LIVE) assert.equal(body.emailAddress, 'fake@example.com');
  });

  it('myself without credentials is a plain-text 401', async () => {
    const r = await call('GET', T.myself, { auth: null, expect: 401 });
    assert.equal(r.body, 'Client must be authenticated to access this resource.');
  });

  it('search with wrong credentials is anonymous: 200 and no issues', async () => {
    const { body } = await call('GET', T.search, { auth: basic({ ...target, token: 'wrong' }), query: { jql: jqlAll(), fields: 'key' }, expect: 200 });
    assert.deepEqual(body, { issues: [], isLast: true });
  });

  it('search pages through every issue exactly once', async () => {
    const { keys, pages } = await searchAll(jqlAll(), 3);
    assert.equal(new Set(keys).size, keys.length);
    const all = await searchAll(jqlAll(), 100);
    assert.deepEqual([...keys].sort(), [...all.keys].sort());
    if (!LIVE) {
      assert.equal(keys.length, 7);
      assert.equal(pages, 3);
      assert.equal(all.pages, 1);
    }
  });

  it('search honors fields and ORDER BY', async () => {
    const { body } = await call('GET', T.search, { query: { jql: `${jqlAll()} ORDER BY key DESC`, fields: 'key,summary', maxResults: '2' }, expect: 200 });
    for (const i of body.issues) assert.deepEqual(Object.keys(i.fields), ['summary']);
    if (!LIVE) assert.deepEqual(body.issues.map((i) => i.key), ['DEMO-7', 'DEMO-6']);
  });

  it('search without fields returns only issue ids', async () => {
    const { body } = await call('GET', T.search, { query: { jql: jqlAll(), maxResults: '2' }, expect: 200 });
    for (const i of body.issues) assert.deepEqual(Object.keys(i), ['id']);
  });

  it('search with fields=key returns key and self but no fields', async () => {
    const { body } = await call('GET', T.search, { query: { jql: jqlAll(), fields: 'key', maxResults: '2' }, expect: 200 });
    for (const i of body.issues) {
      assert.match(i.key, /^[A-Z][A-Z0-9]*-\d+$/);
      assert.ok(i.id && i.self);
      assert.equal(i.fields, undefined);
    }
  });

  it('unbounded JQL is 400', async () => {
    const unbounded = 'Unbounded JQL queries are not allowed here. Please add a search restriction to your query.';
    for (const query of [undefined, { jql: 'ORDER BY created DESC' }]) {
      const { body } = await call('GET', T.search, { query, expect: 400 });
      assert.deepEqual(body, { errorMessages: [unbounded], errors: {} });
    }
  });

  it('JQL syntax error is 400', async () => {
    const { body } = await call('GET', T.search, { query: { jql: `${jqlAll()} AND ((` }, expect: 400 });
    assert.deepEqual(body, { errorMessages: ['Error in the JQL Query: Expecting a field name at the end of the query.'], errors: {} });
  });

  it('unknown JQL field matches nothing instead of failing', async () => {
    const { body } = await call('GET', T.search, { query: { jql: `${jqlAll()} AND nosuchfield = 1` }, expect: 200 });
    assert.deepEqual(body, { issues: [], isLast: true });
  });

  it('GET issue, transitions and comments for a real issue', async () => {
    const { body: found } = await call('GET', T.search, { query: { jql: jqlAll(), fields: 'key', maxResults: '1' }, expect: 200 });
    if (!found.issues.length) return;
    const key = found.issues[0].key;
    const { body: issue } = await call('GET', T.issue, { path: issuePath(key), query: { fields: 'key,summary,status,assignee' }, expect: 200 });
    assert.equal(issue.key, key);
    assert.ok(issue.fields.status.name);
    const { body: tr } = await call('GET', T.transitions, { path: `${issuePath(key)}/transitions`, expect: 200 });
    assert.ok(Array.isArray(tr.transitions));
    const { body: cm } = await call('GET', T.comment, { path: `${issuePath(key)}/comment`, expect: 200 });
    assert.equal(cm.total, cm.comments.length);
  });

  it('GET editmeta lists the editable fields with a schema', async () => {
    const { body: found } = await call('GET', T.search, { query: { jql: jqlAll(), fields: 'key', maxResults: '1' }, expect: 200 });
    if (!found.issues.length) return;
    const { body } = await call('GET', T.editmeta, { path: `${issuePath(found.issues[0].key)}/editmeta`, expect: 200 });
    for (const f of Object.values(body.fields)) assert.ok(f.schema.type && f.key && f.name);
    await call('GET', T.editmeta, { path: `${issuePath(`${target.project}-999999`)}/editmeta`, expect: 404 });
  });

  it('unknown issue is 404', async () => {
    await call('GET', T.issue, { path: issuePath(`${target.project}-999999`), expect: 404 });
  });

  describe('agile boards', () => {
    const boardsOf = async () => (await call('GET', T.boards, { query: { projectKeyOrId: target.project }, expect: 200 })).body.values;

    it('board list is paged and filtered by project', async () => {
      const { body } = await call('GET', T.boards, { query: { projectKeyOrId: target.project }, expect: 200 });
      assert.equal(body.total >= body.values.length, true);
      for (const b of body.values) assert.ok(b.id && b.name && b.type);
      if (!LIVE) {
        assert.deepEqual(body.values.map((b) => [b.id, b.name, b.type]), [[1, 'DEMO Scrum', 'scrum'], [2, 'DEMO Kanban', 'kanban']]);
        const page = (await call('GET', T.boards, { query: { projectKeyOrId: 'DEMO', maxResults: '1', startAt: '1' }, expect: 200 })).body;
        assert.deepEqual([page.values.length, page.isLast, page.total], [1, true, 2]);
        const other = (await call('GET', T.boards, { query: { projectKeyOrId: 'NOPE' }, expect: 200 })).body;
        assert.deepEqual(other.values, []);
        const kanban = (await call('GET', T.boards, { query: { type: 'kanban' }, expect: 200 })).body;
        assert.deepEqual(kanban.values.map((b) => b.id), [2]);
      }
    });

    it('board configuration lists columns with status ids', async () => {
      for (const b of await boardsOf()) {
        const { body } = await call('GET', T.boardConfig, { path: `${G}/board/${b.id}/configuration`, expect: 200 });
        assert.ok(Array.isArray(body.columnConfig.columns));
        for (const c of body.columnConfig.columns) {
          assert.ok(c.name);
          for (const st of c.statuses) assert.match(st.id, /^\d+$/);
        }
      }
      if (!LIVE) {
        const { body } = await call('GET', T.boardConfig, { path: `${G}/board/1/configuration`, expect: 200 });
        assert.deepEqual(body.columnConfig.columns.map((c) => [c.name, c.statuses.map((x) => x.id)]), [['To Do', ['10']], ['In Progress', ['20']], ['In Review', ['30']], ['Done', ['40']]]);
      }
    });

    it('lists every status with its category', async () => {
      const { body } = await call('GET', T.statuses, { expect: 200 });
      assert.ok(body.length);
      for (const st of body) {
        assert.match(st.id, /^\d+$/);
        assert.ok(st.name);
        assert.ok(['new', 'indeterminate', 'done', 'undefined'].includes(st.statusCategory.key));
      }
      if (!LIVE) assert.deepEqual(body.map((s) => [s.id, s.name, s.statusCategory.key]).sort(), [['10', 'To Do', 'new'], ['20', 'In Progress', 'indeterminate'], ['30', 'In Review', 'indeterminate'], ['40', 'Done', 'done']]);
    });

    it('unknown board is 404', async () => {
      await call('GET', T.boardConfig, { path: `${G}/board/999999/configuration`, expect: 404 });
    });

    it('sprints and their issues, kanban rejects sprints', async () => {
      for (const b of await boardsOf()) {
        const path = `${G}/board/${b.id}/sprint`;
        if (b.type !== 'scrum') {
          await call('GET', T.boardSprints, { path, expect: 400 });
          continue;
        }
        const { body } = await call('GET', T.boardSprints, { path, query: { state: 'active,future' }, expect: 200 });
        for (const sp of body.values) {
          assert.ok(['active', 'future'].includes(sp.state));
          const { body: page } = await call('GET', T.sprintIssues, { path: `${G}/sprint/${sp.id}/issue`, query: { fields: 'summary,status' }, expect: 200 });
          assert.equal(page.total >= page.issues.length, true);
          for (const i of page.issues) assert.ok(i.key && i.fields.status.id);
        }
      }
      if (!LIVE) {
        const { body } = await call('GET', T.boardSprints, { path: `${G}/board/1/sprint`, query: { state: 'active,future' }, expect: 200 });
        assert.deepEqual(body.values.map((x) => [x.id, x.name, x.state]), [[1, 'Sprint 1', 'active'], [2, 'Sprint 2', 'future']]);
        const active = (await call('GET', T.boardSprints, { path: `${G}/board/1/sprint`, query: { state: 'active' }, expect: 200 })).body;
        assert.deepEqual(active.values.map((x) => x.id), [1]);
        const issues = (await call('GET', T.sprintIssues, { path: `${G}/sprint/1/issue`, query: { fields: 'summary,status,assignee' }, expect: 200 })).body;
        assert.deepEqual(issues.issues.map((i) => i.key), ['DEMO-1', 'DEMO-2', 'DEMO-3', 'DEMO-4', 'DEMO-5']);
        assert.deepEqual(Object.keys(issues.issues[0].fields).sort(), ['assignee', 'status', 'summary']);
        const paged = (await call('GET', T.sprintIssues, { path: `${G}/sprint/1/issue`, query: { maxResults: '2', startAt: '4' }, expect: 200 })).body;
        assert.deepEqual([paged.issues.length, paged.total, paged.startAt], [1, 5, 4]);
        await call('GET', T.sprintIssues, { path: `${G}/sprint/999/issue`, expect: 404 });
      }
    });

    it('board issues page through every board issue', async () => {
      const [b] = await boardsOf();
      if (!b) return;
      const path = `${G}/board/${b.id}/issue`;
      const seen = [];
      for (let startAt = 0; ; ) {
        const { body } = await call('GET', T.boardIssues, { path, query: { startAt: String(startAt), maxResults: '3', fields: 'status' }, expect: 200 });
        seen.push(...body.issues.map((i) => i.key));
        startAt += body.issues.length;
        if (!body.issues.length || startAt >= body.total) break;
      }
      assert.equal(new Set(seen).size, seen.length);
      if (!LIVE && b.id === 1) assert.equal(seen.length, 7);
    });

    it('agile endpoints without credentials are 401', async () => {
      await call('GET', T.boards, { auth: null, expect: 401 });
    });
  });

  describe('custom fields (fake only)', { skip: fakeOnly }, () => {
    const path = issuePath('DEMO-2');
    const put = (fields, expect = 204) => call('PUT', T.issue, { path, body: { fields }, expect });
    const get = async (...ids) => (await call('GET', T.issue, { path, query: { fields: ids.join(',') }, expect: 200 })).body.fields;
    const meta = async () => (await call('GET', T.editmeta, { path: `${path}/editmeta`, expect: 200 })).body.fields;
    const SELECT = 'customfield_10062', MULTI = 'customfield_10063', TEXT = 'customfield_10064', AREA = 'customfield_10065', NUMBER = 'customfield_10066', READONLY = 'customfield_10067';

    it('editmeta describes each custom field and omits the one not on the edit screen', async () => {
      const f = await meta();
      assert.deepEqual(f[SELECT].schema.type, 'option');
      assert.deepEqual(f[SELECT].allowedValues.map((o) => [o.id, o.value]), [['10100', 'Yes'], ['10101', 'No']]);
      assert.deepEqual([f[MULTI].schema.type, f[MULTI].schema.items], ['array', 'option']);
      assert.equal(f[MULTI].allowedValues.length, 3);
      assert.equal(f[TEXT].schema.type, 'string');
      assert.match(f[AREA].schema.custom, /:textarea$/);
      assert.equal(f[NUMBER].schema.type, 'number');
      assert.equal(READONLY in f, false);
      assert.equal((await get(READONLY))[READONLY], 'REF-102'); // still on the issue, just read-only
    });

    it('a single select is set by option id, read back, and cleared with null', async () => {
      assert.deepEqual(validateRequest('PUT', T.issue, { fields: { [SELECT]: { id: '10100' } } }), []);
      assert.equal((await get(SELECT))[SELECT].value, 'No');
      await put({ [SELECT]: { id: '10100' } });
      const set = (await get(SELECT))[SELECT];
      assert.deepEqual([set.id, set.value], ['10100', 'Yes']);
      await put({ [SELECT]: null });
      assert.equal((await get(SELECT))[SELECT], null);
    });

    it('a multi-select is set to a list of option ids and cleared with null', async () => {
      await put({ [MULTI]: [{ id: '10112' }, { id: '10110' }] });
      assert.deepEqual((await get(MULTI))[MULTI].map((o) => o.value), ['Windows', 'Linux']);
      await put({ [MULTI]: [] });
      assert.deepEqual((await get(MULTI))[MULTI], []);
      await put({ [MULTI]: [{ id: '10111' }] });
      await put({ [MULTI]: null });
      assert.deepEqual((await get(MULTI))[MULTI], []);
    });

    it('text, multi-line text and number are set and cleared', async () => {
      await put({ [TEXT]: 'Initech', [NUMBER]: 8.5, [AREA]: doc('first') });
      const f = await get(TEXT, NUMBER, AREA);
      assert.equal(f[TEXT], 'Initech');
      assert.equal(f[NUMBER], 8.5);
      assert.deepEqual(f[AREA], doc('first'));
      await put({ [TEXT]: null, [NUMBER]: null, [AREA]: null });
      assert.deepEqual(await get(TEXT, NUMBER, AREA), { [TEXT]: null, [NUMBER]: null, [AREA]: null });
    });

    it('rejects an unknown option, a wrong type, and a field off the edit screen with the message under the field id, changing nothing', async () => {
      const reject = async (fields, id, pattern) => {
        const r = await put(fields, 400);
        assert.match(r.body.errors[id], pattern);
      };
      await reject({ [SELECT]: { id: '99999' } }, SELECT, /not valid/);
      await reject({ [SELECT]: 'Yes' }, SELECT, /Could not find valid/);
      await reject({ [MULTI]: { id: '10110' } }, MULTI, /array/);
      await reject({ [MULTI]: [{ id: '10110' }, { id: 'zz' }] }, MULTI, /not valid/);
      await reject({ [TEXT]: 5 }, TEXT, /string/);
      await reject({ [AREA]: 'plain' }, AREA, /Atlassian Document/);
      await reject({ [NUMBER]: '5' }, NUMBER, /number/);
      await reject({ [READONLY]: 'x' }, READONLY, /cannot be set/);
      await reject({ customfield_99999: 'x' }, 'customfield_99999', /cannot be set/);
      await reject({ [TEXT]: 'changed', [NUMBER]: 'bad' }, NUMBER, /number/);
      const f = await get(SELECT, TEXT, NUMBER);
      assert.equal(f[SELECT].value, 'No');
      assert.equal(f[TEXT], null);
      assert.equal(f[NUMBER], null);
    });
  });

  describe('state changes (fake only)', { skip: fakeOnly }, () => {
    const trPath = issuePath('DEMO-3') + '/transitions';

    it('transition changes status on GET and in search', async () => {
      const before = (await call('GET', T.issue, { path: issuePath('DEMO-3'), expect: 200 })).body;
      assert.equal(before.fields.status.name, 'To Do');
      const { body: tr } = await call('GET', T.transitions, { path: trPath, expect: 200 });
      const start = tr.transitions.find((t) => t.to.name === 'In Progress');
      assert.ok(start);
      const req = { transition: { id: start.id } };
      assert.deepEqual(validateRequest('POST', T.transitions, req), []);
      await call('POST', T.transitions, { path: trPath, body: req, expect: 204 });
      const after = (await call('GET', T.issue, { path: issuePath('DEMO-3'), expect: 200 })).body;
      assert.equal(after.fields.status.name, 'In Progress');
      assert.ok((await searchAll('project = DEMO AND status = "In Progress"', 50)).keys.includes('DEMO-3'));
      assert.ok(!(await searchAll('project = DEMO AND status = "To Do"', 50)).keys.includes('DEMO-3'));
    });

    it('a transition moves the issue between board columns in sprint and board views', async () => {
      const { body: tr } = await call('GET', T.transitions, { path: trPath, expect: 200 });
      await call('POST', T.transitions, { path: trPath, body: { transition: { id: tr.transitions[0].id } }, expect: 204 });
      const { body } = await call('GET', T.sprintIssues, { path: `${G}/sprint/1/issue`, query: { fields: 'status' }, expect: 200 });
      assert.equal(body.issues.find((i) => i.key === 'DEMO-3').fields.status.id, '20');
      const all = (await call('GET', T.boardIssues, { path: `${G}/board/2/issue`, query: { fields: 'status' }, expect: 200 })).body;
      assert.equal(all.issues.find((i) => i.key === 'DEMO-3').fields.status.id, '20');
    });

    it('invalid transition id is 400 and changes nothing', async () => {
      await call('POST', T.transitions, { path: trPath, body: { transition: { id: '999' } }, expect: 400 });
      await call('POST', T.transitions, { path: trPath, body: { transition: { id: '31' } }, expect: 400 });
      const issue = (await call('GET', T.issue, { path: issuePath('DEMO-3'), expect: 200 })).body;
      assert.equal(issue.fields.status.name, 'To Do');
    });

    it('comment POST appears on GET with paging metadata', async () => {
      const path = `${issuePath('DEMO-1')}/comment`;
      const req = { body: doc('hello from the contract test') };
      assert.deepEqual(validateRequest('POST', T.comment, req), []);
      const { body: before } = await call('GET', T.comment, { path, expect: 200 });
      const { body: created } = await call('POST', T.comment, { path, body: req, expect: 201 });
      const { body: page } = await call('GET', T.comment, { path, expect: 200 });
      assert.equal(page.total, before.total + 1);
      assert.equal(page.comments.at(-1).id, created.id);
      assert.deepEqual(page.comments.at(-1).body, req.body);
      const { body: second } = await call('GET', T.comment, { path, query: { startAt: '1', maxResults: '1' }, expect: 200 });
      assert.equal(second.startAt, 1);
      assert.equal(second.comments.length, 1);
      assert.equal(second.total, before.total + 1);
      await call('POST', T.comment, { path, body: { body: 'plain string' }, expect: 400 });
    });

    it('PUT issue edits the description', async () => {
      const path = issuePath('DEMO-1');
      const req = { fields: { description: doc('rewritten by the contract test') } };
      assert.deepEqual(validateRequest('PUT', T.issue, req), []);
      const { body: before } = await call('GET', T.issue, { path, query: { fields: 'description,updated' }, expect: 200 });
      await call('PUT', T.issue, { path, body: req, expect: 204 });
      const { body: after } = await call('GET', T.issue, { path, query: { fields: 'description,updated' }, expect: 200 });
      assert.deepEqual(after.fields.description, req.fields.description);
      assert.ok(after.fields.updated > before.fields.updated);
    });

    it('assignable search lists users and filters by query', async () => {
      const { body: all } = await call('GET', T.assignable, { query: { issueKey: 'DEMO-3', maxResults: '50' }, expect: 200 });
      assert.ok(all.length >= 1);
      assert.ok(all.every((u) => u.accountId && u.displayName));
      if (LIVE) return;
      const { body: some } = await call('GET', T.assignable, { query: { issueKey: 'DEMO-3', query: 'maya' }, expect: 200 });
      assert.deepEqual(some.map((u) => u.displayName), ['Maya Lindqvist']);
    });

    it('PUT assignee assigns, reads back, and unassigns', { skip: fakeOnly }, async () => {
      const path = `${issuePath('DEMO-3')}/assignee`;
      const assignee = async () => (await call('GET', T.issue, { path: issuePath('DEMO-3'), query: { fields: 'assignee' }, expect: 200 })).body.fields.assignee;
      const { body: users } = await call('GET', T.assignable, { query: { issueKey: 'DEMO-3' }, expect: 200 });
      const maya = users.find((u) => u.displayName === 'Maya Lindqvist');
      const req = { accountId: maya.accountId };
      assert.deepEqual(validateRequest('PUT', T.assignee, req), []);
      await call('PUT', T.assignee, { path, body: req, expect: 204 });
      assert.equal((await assignee()).accountId, maya.accountId);
      assert.deepEqual(validateRequest('PUT', T.assignee, { accountId: null }), []);
      await call('PUT', T.assignee, { path, body: { accountId: null }, expect: 204 });
      assert.equal(await assignee(), null);
      await call('PUT', T.assignee, { path, body: { accountId: 'nobody' }, expect: 400 });
    });

    it('PUT issue adds and removes a label', async () => {
      const path = issuePath('DEMO-3');
      const labels = async () => (await call('GET', T.issue, { path, query: { fields: 'labels' }, expect: 200 })).body.fields.labels;
      const start = await labels();
      const add = { update: { labels: [{ add: 'fresh' }] } };
      assert.deepEqual(validateRequest('PUT', T.issue, add), []);
      await call('PUT', T.issue, { path, body: add, expect: 204 });
      await call('PUT', T.issue, { path, body: add, expect: 204 }); // adding twice keeps one
      assert.deepEqual(await labels(), [...start, 'fresh']);
      await call('PUT', T.issue, { path, body: { update: { labels: [{ remove: 'fresh' }] } }, expect: 204 });
      assert.deepEqual(await labels(), start);
    });

    it('PUT issue rejects a label with a space and changes nothing', async () => {
      const path = issuePath('DEMO-3');
      const before = (await call('GET', T.issue, { path, query: { fields: 'labels' }, expect: 200 })).body.fields.labels;
      const r = await call('PUT', T.issue, { path, body: { update: { labels: [{ add: 'two words' }] } }, expect: 400 });
      assert.ok(r.body.errors.labels);
      await call('PUT', T.issue, { path, body: { fields: { labels: ['ok', 'not ok'] } }, expect: 400 });
      const after = (await call('GET', T.issue, { path, query: { fields: 'labels' }, expect: 200 })).body.fields.labels;
      assert.deepEqual(after, before);
    });

    it('fault yields 429 then recovers', async () => {
      await control('/__fake/fault', { status: 429, count: 2 });
      const r = await call('GET', T.myself, { expect: 429 });
      assert.ok(r.headers.get('retry-after'));
      await call('GET', T.myself, { expect: 429 });
      await call('GET', T.myself, { expect: 200 });
    });

    it('fault honors path and status', async () => {
      await control('/__fake/fault', { status: 500, path: `${A}/search` });
      await call('GET', T.myself, { expect: 200 });
      await call('GET', T.search, { query: { jql: jqlAll() }, expect: 500 });
      await call('GET', T.search, { query: { jql: jqlAll() }, expect: 200 });
      await control('/__fake/fault', { status: 401 });
      await call('GET', T.myself, { expect: 401 });
    });

    it('reset restores the seed and clears faults', async () => {
      const { body: seeded } = await call('GET', T.comment, { path: `${issuePath('DEMO-1')}/comment`, expect: 200 });
      await call('POST', T.transitions, { path: trPath, body: { transition: { id: '11' } }, expect: 204 });
      await call('POST', T.comment, { path: `${issuePath('DEMO-1')}/comment`, body: { body: doc('x') }, expect: 201 });
      await control('/__fake/fault', { status: 500, count: 5 });
      await control('/__fake/reset');
      const issue = (await call('GET', T.issue, { path: issuePath('DEMO-3'), expect: 200 })).body;
      assert.equal(issue.fields.status.name, 'To Do');
      const { body: page } = await call('GET', T.comment, { path: `${issuePath('DEMO-1')}/comment`, expect: 200 });
      assert.equal(page.total, seeded.total);
    });
  });
});
