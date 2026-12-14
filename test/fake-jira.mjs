// Stateful fake of the Jira Cloud REST v3 subset herdr-jira uses; every Jira response is checked against the OpenAPI spec.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { validateRequest, validateResponse } from './validate.mjs';

const SEED = JSON.parse(readFileSync(new URL('./fixtures/seed.json', import.meta.url), 'utf8'));
const API = '/rest/api/3';

class HttpError extends Error {
  constructor(status, ...messages) {
    super(messages.join('; '));
    this.status = status;
    this.messages = messages;
  }
}
const bad = (...m) => new HttpError(400, ...m);
const notFound = () => new HttpError(404, 'Issue does not exist or you do not have permission to see it.');
const errBody = (messages, errors = {}) => ({ errorMessages: messages, errors });

export async function startFakeJira({ port = 0 } = {}) {
  let model, faults, lastTick;
  const reset = () => {
    model = structuredClone(SEED);
    model.nextCommentId = 20000 + model.comments.length + 1;
    faults = [];
    lastTick = 0;
  };
  reset();

  const now = () => {
    lastTick = Math.max(Date.now(), lastTick + 1);
    return new Date(lastTick).toISOString().replace('Z', '+0000');
  };

  let base = '';
  const statusOf = (id) => model.statuses.find((s) => s.id === id);
  const statusDetails = (s) => ({
    self: `${base}${API}/status/${s.id}`,
    description: '',
    iconUrl: `${base}/images/icons/status.gif`,
    id: s.id,
    name: s.name,
    statusCategory: { self: `${base}${API}/statuscategory/${s.category.id}`, ...s.category },
  });
  const userDetails = () => {
    const { accountId, accountType, active, displayName, emailAddress, timeZone } = model.user;
    return { self: `${base}${API}/user?accountId=${accountId}`, accountId, accountType, active, displayName, emailAddress, timeZone };
  };
  const person = (ref) => (ref === 'me' ? userDetails() : null);

  const fieldsOf = (i) => ({
    summary: i.summary,
    status: statusDetails(statusOf(i.status)),
    assignee: person(i.assignee),
    reporter: userDetails(),
    description: i.description,
    issuetype: { id: '1', name: i.type, subtask: false },
    priority: { id: '3', name: i.priority },
    project: { id: model.project.id, key: model.project.key, name: model.project.name, projectTypeKey: model.project.projectTypeKey },
    labels: i.labels,
    created: i.created,
    updated: i.updated,
  });

  const renderIssue = (i, wanted) => {
    const all = fieldsOf(i);
    const out = { id: i.id, key: i.key, self: `${base}${API}/issue/${i.id}` };
    if (wanted) {
      const keys = wanted.includes('*all') || wanted.includes('*navigable') ? Object.keys(all) : wanted.filter((k) => k in all);
      out.fields = Object.fromEntries(keys.map((k) => [k, all[k]]));
    }
    return out;
  };

  const fieldList = (q) => {
    const vals = q.getAll('fields').flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean);
    return vals.length ? vals : null;
  };

  const findIssue = (idOrKey) => {
    const i = model.issues.find((x) => x.id === idOrKey || x.key.toLowerCase() === idOrKey.toLowerCase());
    if (!i) throw notFound();
    return i;
  };

  const intParam = (q, name, def, min) => {
    if (!q.has(name)) return def;
    const raw = q.get(name);
    const n = Number(raw);
    if (!/^\d+$/.test(raw) || n < min) throw bad(`'${name}' must be a ${min === 0 ? 'non-negative' : 'positive'} integer.`);
    return n;
  };

  // ---- minimal JQL ----
  const tokenize = (src) => {
    const re = /\s*(?:("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(!=|=|,|\(|\))|([^\s=!(),"']+(?:\(\))?))/y;
    const out = [];
    let pos = 0;
    while (pos < src.length) {
      re.lastIndex = pos;
      const m = re.exec(src);
      if (!m) {
        if (!src.slice(pos).trim()) break;
        throw bad(`Error in the JQL Query: unexpected character at position ${pos}.`);
      }
      pos = re.lastIndex;
      if (m[1] !== undefined) out.push({ t: 'str', v: m[1].slice(1, -1).replace(/\\(.)/g, '$1') });
      else if (m[2]) out.push({ t: 'op', v: m[2] });
      else out.push({ t: 'word', v: m[3] });
    }
    return out;
  };

  const parseJql = (jql) => {
    const toks = tokenize(jql);
    let p = 0;
    const kw = (k) => toks[p]?.t === 'word' && toks[p].v.toUpperCase() === k;
    const clauses = [];
    const order = [];
    const fail = (what) => bad(`Error in the JQL Query: ${what}`);
    while (p < toks.length && !(kw('ORDER') && toks[p + 1]?.v?.toUpperCase() === 'BY')) {
      if (clauses.length) {
        if (!kw('AND')) throw fail(`expecting AND but got '${toks[p].v}'.`);
        p++;
      }
      const f = toks[p++];
      const op = toks[p++];
      const v = toks[p++];
      if (f?.t !== 'word') throw fail('expecting a field name.');
      const field = f.v.toLowerCase();
      if (!['project', 'status', 'assignee'].includes(field)) throw fail(`The field '${f.v}' does not exist or you do not have permission to view it.`);
      if (op?.t !== 'op' || !['=', '!='].includes(op.v)) throw fail(`The operator '${op?.v ?? ''}' is not supported by this fake; use = or !=.`);
      if (!v || v.t === 'op') throw fail('expecting a value.');
      clauses.push({ field, neg: op.v === '!=', value: v.v, quoted: v.t === 'str' });
    }
    if (p < toks.length) {
      p += 2;
      do {
        if (order.length) p++;
        const f = toks[p++];
        const field = f?.v?.toLowerCase();
        if (!['key', 'updated'].includes(field)) throw fail(`ORDER BY supports only key and updated, got '${f?.v ?? ''}'.`);
        let dir = 'asc';
        if (kw('ASC') || kw('DESC')) dir = toks[p++].v.toLowerCase();
        order.push({ field, dir });
      } while (toks[p]?.v === ',');
      if (p < toks.length) throw fail(`unexpected '${toks[p].v}' after ORDER BY.`);
    }
    return { clauses, order };
  };

  const matcher = (c) => {
    const lc = c.value.toLowerCase();
    const isEmpty = !c.quoted && lc === 'empty';
    let test;
    if (c.field === 'project') {
      const ok = [model.project.key, model.project.name, model.project.id].some((x) => x.toLowerCase() === lc);
      if (!ok) throw bad(`The value '${c.value}' does not exist for the field 'project'.`);
      test = () => true;
    } else if (c.field === 'status') {
      const s = model.statuses.find((x) => x.name.toLowerCase() === lc || x.id === c.value);
      if (!s) throw bad(`The value '${c.value}' does not exist for the field 'status'.`);
      test = (i) => i.status === s.id;
    } else if (isEmpty) {
      test = (i) => i.assignee === null;
    } else {
      const me = lc === 'currentuser()' || [model.user.accountId, model.user.displayName, model.user.emailAddress].some((x) => x.toLowerCase() === lc);
      if (!me) throw bad(`The user '${c.value}' does not exist.`);
      test = (i) => i.assignee === 'me';
    }
    return (i) => test(i) !== c.neg;
  };

  const issueNum = (i) => Number(i.key.split('-')[1]);
  const sortIssues = (list, order) => {
    const specs = order.length ? order : [{ field: 'key', dir: 'asc' }];
    return [...list].sort((a, b) => {
      for (const { field, dir } of specs) {
        const d = field === 'key' ? issueNum(a) - issueNum(b) : a.updated < b.updated ? -1 : a.updated > b.updated ? 1 : 0;
        if (d) return dir === 'desc' ? -d : d;
      }
      return 0;
    });
  };

  const encodeToken = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const decodeToken = (t) => {
    try {
      const o = JSON.parse(Buffer.from(t, 'base64url').toString());
      if (Number.isInteger(o.offset) && typeof o.jql === 'string') return o;
    } catch {}
    throw bad('Invalid nextPageToken.');
  };

  // ---- routes ----
  const routes = [
    {
      method: 'GET',
      template: `${API}/myself`,
      handle: () => ({ status: 200, body: { ...userDetails(), self: `${base}${API}/user?accountId=${model.user.accountId}` } }),
    },
    {
      method: 'GET',
      template: `${API}/search/jql`,
      handle: ({ q }) => {
        const token = q.get('nextPageToken');
        const page = token ? decodeToken(token) : null;
        const jql = page ? page.jql : q.get('jql');
        if (jql === null) throw bad("The 'jql' query parameter is required.");
        const { clauses, order } = parseJql(jql);
        if (!clauses.length) throw bad('Unbounded JQL queries are not allowed here. Please add a search restriction to your query.');
        const max = intParam(q, 'maxResults', 50, 1);
        const tests = clauses.map(matcher);
        const hits = sortIssues(model.issues.filter((i) => tests.every((t) => t(i))), order);
        const offset = page?.offset ?? 0;
        const slice = hits.slice(offset, offset + max);
        const wanted = fieldList(q) ?? ['id'];
        const body = { issues: slice.map((i) => renderIssue(i, wanted.length === 1 && wanted[0] === 'id' ? null : wanted)) };
        const more = offset + max < hits.length;
        if (more) body.nextPageToken = encodeToken({ offset: offset + max, jql });
        body.isLast = !more;
        return { status: 200, body };
      },
    },
    {
      method: 'GET',
      template: `${API}/issue/{issueIdOrKey}`,
      handle: ({ params, q }) => ({ status: 200, body: renderIssue(findIssue(params.issueIdOrKey), fieldList(q) ?? ['*all']) }),
    },
    {
      method: 'GET',
      template: `${API}/issue/{issueIdOrKey}/transitions`,
      handle: ({ params }) => {
        const i = findIssue(params.issueIdOrKey);
        const transitions = model.transitions
          .filter((t) => t.from.includes(i.status))
          .map((t) => ({
            id: t.id,
            name: t.name,
            to: statusDetails(statusOf(t.to)),
            hasScreen: false,
            isGlobal: false,
            isInitial: false,
            isAvailable: true,
            isConditional: false,
            isLooped: false,
          }));
        return { status: 200, body: { expand: 'transitions', transitions } };
      },
    },
    {
      method: 'POST',
      template: `${API}/issue/{issueIdOrKey}/transitions`,
      handle: ({ params, json }) => {
        const i = findIssue(params.issueIdOrKey);
        const v = validateRequest('POST', `${API}/issue/{issueIdOrKey}/transitions`, json);
        if (v.length) throw bad(`Invalid request body: ${v.join('; ')}`);
        const id = json.transition?.id;
        if (id === undefined) throw bad('Transition id is required.');
        const t = model.transitions.find((x) => x.id === id && x.from.includes(i.status));
        if (!t) throw bad(`Transition id '${id}' is not valid for this issue.`);
        i.status = t.to;
        i.updated = now();
        return { status: 204 };
      },
    },
    {
      method: 'GET',
      template: `${API}/issue/{issueIdOrKey}/comment`,
      handle: ({ params, q }) => {
        const i = findIssue(params.issueIdOrKey);
        const startAt = intParam(q, 'startAt', 0, 0);
        const maxResults = intParam(q, 'maxResults', 5000, 1);
        let all = model.comments.filter((c) => c.issue === i.key);
        if (q.get('orderBy') === '-created') all = [...all].reverse();
        const comments = all.slice(startAt, startAt + maxResults).map(renderComment);
        return { status: 200, body: { startAt, maxResults, total: all.length, comments } };
      },
    },
    {
      method: 'POST',
      template: `${API}/issue/{issueIdOrKey}/comment`,
      handle: ({ params, json }) => {
        const i = findIssue(params.issueIdOrKey);
        const v = validateRequest('POST', `${API}/issue/{issueIdOrKey}/comment`, json);
        if (v.length) throw bad(`Invalid request body: ${v.join('; ')}`);
        if (json.body?.type !== 'doc' || !Array.isArray(json.body.content)) throw bad('Comment body is not valid!');
        const c = { id: String(model.nextCommentId++), issue: i.key, author: 'me', created: now(), body: json.body };
        model.comments.push(c);
        i.updated = c.created;
        return { status: 201, body: renderComment(c) };
      },
    },
  ].map((r) => ({
    ...r,
    re: new RegExp('^' + r.template.replace(/\{(\w+)\}/g, '(?<$1>[^/]+)') + '$'),
  }));

  const renderComment = (c) => ({
    self: `${base}${API}/issue/${findIssue(c.issue).id}/comment/${c.id}`,
    id: c.id,
    author: userDetails(),
    body: c.body,
    updateAuthor: userDetails(),
    created: c.created,
    updated: c.created,
    jsdPublic: true,
  });

  // ---- server ----
  const readBody = (req) =>
    new Promise((resolve) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks).toString()));
    });

  const send = (res, status, body, headers = {}) => {
    const payload = body === undefined ? '' : JSON.stringify(body);
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(payload);
  };

  const faultResponse = (status) => ({
    status,
    headers: status === 429 ? { 'retry-after': '1' } : {},
    body: errBody([status === 429 ? 'Rate limit exceeded.' : status === 401 ? 'Client must be authenticated to access this resource.' : 'Injected fault.']),
  });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://fake');
    const raw = await readBody(req);

    if (url.pathname.startsWith('/__fake/')) {
      if (req.method !== 'POST') return send(res, 405, errBody(['POST only']));
      let json = {};
      try {
        json = raw ? JSON.parse(raw) : {};
      } catch {
        return send(res, 400, errBody(['invalid JSON']));
      }
      if (url.pathname === '/__fake/reset') {
        reset();
        return send(res, 200, { ok: true });
      }
      if (url.pathname === '/__fake/fault') {
        if (!Number.isInteger(json.status)) return send(res, 400, errBody(['status required']));
        faults.push({ status: json.status, count: json.count ?? 1, path: json.path });
        return send(res, 200, { ok: true });
      }
      return send(res, 404, errBody(['unknown control endpoint']));
    }

    const matched = routes.find((r) => r.method === req.method && r.re.test(url.pathname));
    let out;
    try {
      if (!matched) throw new HttpError(404, 'Not found.');
      const fault = faults.find((f) => f.count > 0 && (!f.path || url.pathname.startsWith(f.path)));
      if (fault) {
        fault.count--;
        out = faultResponse(fault.status);
      } else {
        const expected = 'Basic ' + Buffer.from(`${model.auth.email}:${model.auth.token}`).toString('base64');
        if (req.headers.authorization !== expected) {
          out = faultResponse(401);
        } else {
          let json;
          if (req.method === 'POST') {
            try {
              json = raw ? JSON.parse(raw) : undefined;
            } catch {
              throw bad('Invalid JSON in request body.');
            }
            if (json === undefined || json === null || typeof json !== 'object') throw bad('Request body is required.');
          }
          out = matched.handle({ params: url.pathname.match(matched.re).groups, q: url.searchParams, json });
        }
      }
    } catch (e) {
      if (!(e instanceof HttpError)) {
        console.error('fake-jira: internal error', e);
        return send(res, 500, errBody([String(e)]));
      }
      out = { status: e.status, body: errBody(e.messages) };
    }

    if (matched) {
      const violations = validateResponse(matched.method, matched.template, out.status, out.body);
      if (violations.length) {
        console.error(`fake-jira: SPEC VIOLATION in ${req.method} ${url.pathname} -> ${out.status}:\n  ${violations.join('\n  ')}`);
        return send(res, 500, { specViolation: violations, status: out.status });
      }
    }
    send(res, out.status, out.body, out.headers);
  });

  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  return {
    url: base,
    close: () => new Promise((resolve) => (server.closeAllConnections(), server.close(resolve))),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--port');
  const { url } = await startFakeJira({ port: i > 0 ? Number(process.argv[i + 1]) : 8737 });
  console.log(`fake jira listening on ${url} (${SEED.auth.email} / ${SEED.auth.token})`);
}
