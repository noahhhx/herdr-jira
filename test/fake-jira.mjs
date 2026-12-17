// Stateful fake of the Jira Cloud REST v3 subset herdr-jira uses; every Jira response is checked against the OpenAPI spec.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { validateRequest, validateResponse } from './validate.mjs';

const SEED = JSON.parse(readFileSync(new URL('./fixtures/seed.json', import.meta.url), 'utf8'));
const API = '/rest/api/3';
const AGILE = '/rest/agile/1.0';

class HttpError extends Error {
  constructor(status, ...messages) {
    super(messages.join('; '));
    this.status = status;
    this.messages = messages;
  }
}
const bad = (...m) => new HttpError(400, ...m);
const notFound = () => new HttpError(404, 'Issue does not exist or you do not have permission to see it.');
const LOGIN_REQUIRED = 'Client must be authenticated to access this resource.';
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
  // 'me' is the authenticated user; any other ref names one of the seed's people.
  const userDetails = (ref = 'me') => {
    const { accountId, accountType, active, displayName, emailAddress, timeZone } = ref === 'me' ? model.user : model.people[ref];
    return { self: `${base}${API}/user?accountId=${accountId}`, accountId, accountType, active, displayName, emailAddress, timeZone };
  };
  const person = (ref) => (ref ? userDetails(ref) : null);

  // The Development field (customfield_10000) as Jira serializes it: a Java-style map in a string, `{}` when there is nothing.
  const devField = (i) => {
    const prs = i.dev?.pullRequests ?? [];
    if (!prs.length && !i.dev?.branches?.length) return '{}';
    const state = prs.length ? prs.some((p) => p.status === 'OPEN') ? 'OPEN' : prs[0].status : null;
    return state ? `{pullrequest={dataType=pullrequest, state=${state}, stateCount=${prs.length}}, json={}}` : '{repository={dataType=repository}, json={}}';
  };

  const devSummary = (i) => {
    const d = i.dev;
    const prs = d?.pullRequests ?? [];
    const branches = d?.branches ?? [];
    const group = (count, extra = {}) => ({ overall: { count, lastUpdated: count ? i.updated : null, ...extra }, byInstanceType: count ? { [d.instance]: { count, name: 'Bitbucket Server' } } : {} });
    const state = prs.length ? (prs.some((p) => p.status === 'OPEN') ? 'OPEN' : prs[0].status) : null;
    const empty = { overall: { count: 0, lastUpdated: null }, byInstanceType: {} };
    return {
      errors: [],
      configErrors: [],
      summary: {
        pullrequest: group(prs.length, { state, stateCount: prs.length, open: prs.filter((p) => p.status === 'OPEN').length, dataType: 'pullrequest' }),
        repository: group(d?.commits ?? 0, { dataType: 'repository' }),
        branch: group(branches.length),
        build: empty,
        review: empty,
      },
    };
  };

  const devDetail = (i, instance, dataType) => {
    const d = i.dev;
    const mine = d && d.instance === instance;
    const instanceInfo = { id: instance, name: 'Bitbucket Server', type: instance, baseUrl: 'https://git.example.com', singleInstance: true };
    const repoOf = (name) => ({ name, url: `https://git.example.com/projects/DEMO/repos/${name}` });
    return {
      errors: [],
      detail: [{
        pullRequests: mine && dataType === 'pullrequest' ? d.pullRequests.map((p) => ({
          id: p.id, name: p.name, url: p.url, status: p.status, lastUpdate: i.updated, repositoryName: p.repo,
          author: { name: p.author }, source: { branch: p.source, url: '' }, destination: { branch: p.destination, url: '' },
        })) : [],
        branches: mine && dataType === 'branch' ? d.branches.map((b) => ({ name: b.name, url: b.url, repository: repoOf(b.repo), lastCommit: { id: 'abc123', displayId: 'abc123' } })) : [],
        repositories: [],
        _instance: instanceInfo,
      }],
    };
  };

  // ---- custom fields: model.customFields defines them, each issue's `custom` holds the raw values (option ids, text, numbers) ----
  const adfOf = (text) => ({
    version: 1,
    type: 'doc',
    content: text.split(/\n\s*\n/).map((p) => ({ type: 'paragraph', content: p.split('\n').flatMap((line, n) => [...(n ? [{ type: 'hardBreak' }] : []), { type: 'text', text: line }]) })),
  });
  const optionBody = (_def, o) => ({ self: `${base}${API}/customFieldOption/${o.id}`, value: o.value, id: o.id });
  const customValue = (def, raw) => {
    switch (def.type) {
      case 'select': {
        const o = def.options.find((x) => x.id === raw);
        return o ? optionBody(def, o) : null;
      }
      case 'multi': return (raw ?? []).map((id) => optionBody(def, def.options.find((x) => x.id === id)));
      case 'textarea': return typeof raw === 'string' && raw.trim() ? adfOf(raw) : (raw ?? null);
      default: return raw ?? null;
    }
  };
  const customFieldsOf = (i) => Object.fromEntries(model.customFields.map((def) => [def.id, customValue(def, i.custom?.[def.id])]));

  const editMetaField = (def) => ({
    required: false,
    schema: {
      type: { select: 'option', multi: 'array', number: 'number' }[def.type] ?? 'string',
      ...(def.type === 'multi' && { items: 'option' }),
      custom: def.custom,
      customId: Number(def.id.replace('customfield_', '')),
    },
    name: def.name,
    key: def.id,
    operations: ['set'],
    ...(def.options && { allowedValues: def.options.map((o) => optionBody(def, o)) }),
  });

  // The option a PUT value names, by id or (as Jira allows) by value.
  const optionOf = (def, v) => v && typeof v === 'object' && !Array.isArray(v) && (def.options.find((o) => o.id === v.id) ?? (v.id === undefined && def.options.find((o) => o.value === v.value)));

  // What the PUT accepts for a custom field; throws Jira's 400 with the message under the field's id. null clears.
  const checkCustom = (def, value) => {
    const reject = (message) => { throw Object.assign(new HttpError(400), { errors: { [def.id]: message } }); };
    const known = (v) => optionOf(def, v) || reject(v?.id !== undefined || v?.value !== undefined ? `Option id '${v.id ?? v.value}' is not valid` : "Could not find valid 'id' or 'value' in the Parent Option object.");
    if (value === null) return;
    switch (def.type) {
      case 'select': return void known(value);
      case 'multi': return void (Array.isArray(value) ? value.forEach(known) : reject('Operation value must be an array'));
      case 'text': return void (typeof value === 'string' || reject('Operation value must be a string'));
      case 'textarea': return void (value.type === 'doc' && Array.isArray(value.content) || reject('Operation value must be an Atlassian Document'));
      case 'number': return void (typeof value === 'number' || reject('Operation value must be a number'));
    }
  };
  const applyCustom = (def, issue, value) => {
    issue.custom ??= {};
    issue.custom[def.id] = value === null ? (def.type === 'multi' ? [] : null)
      : def.type === 'select' ? optionOf(def, value).id
      : def.type === 'multi' ? value.map((v) => optionOf(def, v).id)
      : value;
  };

  const fieldsOf = (i, devNull = false) => ({
    summary: i.summary,
    status: statusDetails(statusOf(i.status)),
    assignee: person(i.assignee),
    reporter: userDetails(),
    description: i.description,
    issuetype: { id: '1', name: i.type, subtask: false },
    priority: { id: '3', name: i.priority },
    project: { id: model.project.id, key: model.project.key, name: model.project.name, projectTypeKey: model.project.projectTypeKey },
    labels: i.labels,
    comment: commentPage(i),
    created: i.created,
    updated: i.updated,
    customfield_10000: devNull ? null : devField(i),
    ...customFieldsOf(i),
  });

  // `devNull`: search/jql returns null for the Development field, as Jira does; the other endpoints return its string.
  const renderIssue = (i, wanted, devNull = false) => {
    const all = fieldsOf(i, devNull);
    // Like Jira: a search without `fields` returns bare ids; anything else adds self, and key only when asked for.
    const out = { id: i.id };
    if (!wanted.some((k) => k !== 'id')) return out;
    const everything = wanted.includes('*all') || wanted.includes('*navigable');
    out.expand = 'operations,versionedRepresentations,editmeta,changelog,renderedFields';
    out.self = `${base}${API}/issue/${i.id}`;
    if (everything || wanted.includes('key')) out.key = i.key;
    const keys = everything ? Object.keys(all) : wanted.filter((k) => k in all);
    if (keys.length) out.fields = Object.fromEntries(keys.map((k) => [k, all[k]]));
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

  const devIssue = (q) => {
    const id = q.get('issueId');
    if (!id || !/^\d+$/.test(id)) throw bad('Issue id is required and must be numeric.');
    const i = model.issues.find((x) => x.id === id);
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
  const KNOWN_FIELDS = ['project', 'status', 'assignee'];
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
      while (toks[p]?.v === '(' && toks[p].t === 'op') p++;
      if (p >= toks.length) throw fail('Expecting a field name at the end of the query.');
      const f = toks[p++];
      const op = toks[p++];
      const v = toks[p++];
      if (f.t !== 'word') throw fail(`Expecting a field name but got '${f.v}'.`);
      const field = f.v.toLowerCase();
      // Jira treats a field it can't resolve as matching nothing rather than as an error.
      if (!KNOWN_FIELDS.includes(field)) {
        clauses.push({ field, unknown: true });
        continue;
      }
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
        if (!['key', 'updated', 'created'].includes(field)) throw fail(`ORDER BY supports only key, updated and created, got '${f?.v ?? ''}'.`);
        let dir = 'asc';
        if (kw('ASC') || kw('DESC')) dir = toks[p++].v.toLowerCase();
        order.push({ field, dir });
      } while (toks[p]?.v === ',');
      if (p < toks.length) throw fail(`unexpected '${toks[p].v}' after ORDER BY.`);
    }
    return { clauses, order };
  };

  const matcher = (c) => {
    if (c.unknown) return () => false;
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
        const d = field === 'key' ? issueNum(a) - issueNum(b) : a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0;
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

  // ---- agile helpers ----
  const findBoard = (id) => {
    const b = /^\d+$/.test(id) && model.boards.find((x) => x.id === Number(id));
    if (!b) throw new HttpError(404, 'Board does not exist or you do not have permission to see it.');
    return b;
  };
  const findSprint = (id) => {
    const s = /^\d+$/.test(id) && model.sprints.find((x) => x.id === Number(id));
    if (!s) throw new HttpError(404, 'Sprint does not exist or you do not have permission to see it.');
    return s;
  };
  const boardBody = (b) => ({
    id: b.id,
    self: `${base}${AGILE}/board/${b.id}`,
    name: b.name,
    type: b.type,
    location: { projectId: Number(model.project.id), displayName: `${model.project.name} (${model.project.key})`, projectName: model.project.name, projectKey: model.project.key, projectTypeKey: model.project.projectTypeKey, name: `${model.project.name} (${model.project.key})` },
  });
  const pageOf = (q, all) => {
    const startAt = intParam(q, 'startAt', 0, 0);
    const maxResults = intParam(q, 'maxResults', 50, 1);
    return { startAt, maxResults, total: all.length, slice: all.slice(startAt, startAt + maxResults), isLast: startAt + maxResults >= all.length };
  };
  const issuePage = (q, list) => {
    const { startAt, maxResults, total, slice } = pageOf(q, sortIssues(list, []));
    const wanted = [...(fieldList(q) ?? ['*navigable']), 'key']; // agile always returns key
    return { status: 200, body: { expand: 'schema,names', startAt, maxResults, total, issues: slice.map((i) => renderIssue(i, wanted)) } };
  };
  const agileAnonymous = () => ({ status: 401, body: LOGIN_REQUIRED });

  // ---- routes ----
  const routes = [
    {
      method: 'GET',
      template: `${AGILE}/board`,
      anonymous: agileAnonymous,
      handle: ({ q }) => {
        const project = q.get('projectKeyOrId')?.toLowerCase();
        let boards = model.boards;
        if (project !== undefined && ![model.project.key, model.project.id].some((x) => x.toLowerCase() === project)) boards = [];
        if (q.has('type')) boards = boards.filter((b) => q.get('type').split(',').includes(b.type));
        const { startAt, maxResults, slice, isLast } = pageOf(q, boards);
        return { status: 200, body: { maxResults, startAt, total: boards.length, isLast, values: slice.map(boardBody) } };
      },
    },
    {
      method: 'GET',
      template: `${AGILE}/board/{boardId}/configuration`,
      anonymous: agileAnonymous,
      handle: ({ params }) => {
        const b = findBoard(params.boardId);
        return {
          status: 200,
          body: {
            id: b.id,
            name: b.name,
            type: b.type,
            self: `${base}${AGILE}/board/${b.id}/configuration`,
            location: { type: 'project', key: model.project.key, id: model.project.id, self: `${base}/rest/api/2/project/${model.project.id}`, name: model.project.name },
            filter: { id: '10000', self: `${base}${API}/filter/10000` },
            subQuery: { query: 'fixVersion in unreleasedVersions() OR fixVersion is EMPTY' },
            columnConfig: {
              columns: b.columns.map((c) => ({ name: c.name, statuses: c.statuses.map((id) => ({ id, self: `${base}${API}/status/${id}` })) })),
              constraintType: 'none',
            },
            ranking: { rankCustomFieldId: 10019 },
          },
        };
      },
    },
    {
      method: 'GET',
      template: `${AGILE}/board/{boardId}/sprint`,
      anonymous: agileAnonymous,
      handle: ({ params, q }) => {
        const b = findBoard(params.boardId);
        if (b.type !== 'scrum') throw bad('The board does not support sprints');
        const states = q.has('state') ? q.get('state').split(',') : null;
        const sprints = model.sprints.filter((s) => s.boardId === b.id && (!states || states.includes(s.state)));
        const { startAt, maxResults, slice, isLast } = pageOf(q, sprints);
        const values = slice.map(({ id, name, state, startDate, endDate, boardId }) => ({
          id, self: `${base}${AGILE}/sprint/${id}`, state, name, ...(startDate && { startDate }), ...(endDate && { endDate }), originBoardId: boardId,
        }));
        return { status: 200, body: { maxResults, startAt, isLast, values } };
      },
    },
    {
      method: 'GET',
      template: `${AGILE}/board/{boardId}/issue`,
      anonymous: agileAnonymous,
      handle: ({ params, q }) => {
        findBoard(params.boardId);
        return issuePage(q, model.issues);
      },
    },
    {
      method: 'GET',
      template: `${AGILE}/sprint/{sprintId}/issue`,
      anonymous: agileAnonymous,
      handle: ({ params, q }) => {
        const s = findSprint(params.sprintId);
        return issuePage(q, model.issues.filter((i) => i.sprint === s.id));
      },
    },
    {
      method: 'GET',
      template: `${API}/myself`,
      anonymous: () => ({ status: 401, body: LOGIN_REQUIRED }),
      handle: () => ({ status: 200, body: { ...userDetails(), self: `${base}${API}/user?accountId=${model.user.accountId}` } }),
    },
    {
      method: 'GET',
      template: `${API}/status`,
      anonymous: () => ({ status: 401, body: LOGIN_REQUIRED }),
      handle: () => ({ status: 200, body: model.statuses.map(statusDetails) }),
    },
    {
      method: 'GET',
      template: `${API}/search/jql`,
      handle: ({ q, principal }) => {
        const token = q.get('nextPageToken');
        const page = token ? decodeToken(token) : null;
        const jql = page ? page.jql : (q.get('jql') ?? '');
        const { clauses, order } = parseJql(jql);
        if (!clauses.length) throw bad('Unbounded JQL queries are not allowed here. Please add a search restriction to your query.');
        const max = intParam(q, 'maxResults', 50, 1);
        const tests = principal === 'anonymous' ? [() => false] : clauses.map(matcher);
        const hits = sortIssues(model.issues.filter((i) => tests.every((t) => t(i))), order);
        const offset = page?.offset ?? 0;
        const slice = hits.slice(offset, offset + max);
        const wanted = fieldList(q) ?? ['id'];
        const body = { issues: slice.map((i) => renderIssue(i, wanted, true)) };
        const more = offset + max < hits.length;
        if (more) body.nextPageToken = encodeToken({ offset: offset + max, jql });
        body.isLast = !more;
        return { status: 200, body };
      },
    },
    {
      method: 'GET',
      template: `${API}/issue/{issueIdOrKey}`,
      anonymous: () => { throw notFound(); },
      handle: ({ params, q }) => ({ status: 200, body: renderIssue(findIssue(params.issueIdOrKey), fieldList(q) ?? ['*all']) }),
    },
    {
      method: 'GET',
      template: `${API}/issue/{issueIdOrKey}/editmeta`,
      anonymous: () => { throw notFound(); },
      handle: ({ params }) => {
        findIssue(params.issueIdOrKey);
        const system = (key, name, type, extra = {}) => [key, { required: key === 'summary', schema: { type, ...extra }, name, key, operations: ['set'] }];
        return {
          status: 200,
          body: {
            fields: {
              ...Object.fromEntries([
                system('summary', 'Summary', 'string', { system: 'summary' }),
                system('description', 'Description', 'string', { system: 'description' }),
                ['labels', { required: false, schema: { type: 'array', items: 'string', system: 'labels' }, name: 'Labels', key: 'labels', operations: ['add', 'set', 'remove'] }],
              ]),
              ...Object.fromEntries(model.customFields.filter((def) => def.editable !== false).map((def) => [def.id, editMetaField(def)])),
            },
          },
        };
      },
    },
    // Jira's undocumented dev-status endpoints take the numeric issue id and are absent from Atlassian's OpenAPI specs (`specless`).
    {
      method: 'GET',
      template: '/rest/dev-status/latest/issue/summary',
      specless: true,
      anonymous: () => ({ status: 401, body: LOGIN_REQUIRED }),
      handle: ({ q }) => ({ status: 200, body: devSummary(devIssue(q)) }),
    },
    {
      method: 'GET',
      template: '/rest/dev-status/latest/issue/detail',
      specless: true,
      anonymous: () => ({ status: 401, body: LOGIN_REQUIRED }),
      handle: ({ q }) => {
        const i = devIssue(q);
        if (!q.get('applicationType') || !q.get('dataType')) throw bad('applicationType and dataType are required.');
        return { status: 200, body: devDetail(i, q.get('applicationType'), q.get('dataType')) };
      },
    },
    {
      method: 'PUT',
      template: `${API}/issue/{issueIdOrKey}`,
      anonymous: () => { throw notFound(); },
      handle: ({ params, json }) => {
        const i = findIssue(params.issueIdOrKey);
        const v = validateRequest('PUT', `${API}/issue/{issueIdOrKey}`, json);
        if (v.length) throw bad(`Invalid request body: ${v.join('; ')}`);
        const checkLabels = (labels) => {
          const spaced = labels.find((l) => typeof l !== 'string' || /\s/.test(l));
          if (spaced !== undefined) throw Object.assign(new HttpError(400), { errors: { labels: `The label '${spaced}' contains spaces, which Jira does not allow.` } });
        };
        // Validate everything before applying anything: Jira rejects the whole edit.
        const { fields = {}, update = {} } = json;
        if ('description' in fields && fields.description !== null && (fields.description?.type !== 'doc' || !Array.isArray(fields.description.content))) throw bad('Operation value must be an Atlassian Document');
        if ('labels' in fields) checkLabels(fields.labels);
        if ('summary' in fields && (typeof fields.summary !== 'string' || !fields.summary.trim())) throw bad('You must specify a summary of the issue.');
        // Custom fields: only the ones on the edit screen can be set.
        const editable = model.customFields.filter((def) => def.editable !== false);
        const customs = Object.keys(fields).filter((k) => k.startsWith('customfield_') && k !== 'customfield_10000');
        for (const id of customs) {
          const def = editable.find((d) => d.id === id);
          if (!def) throw Object.assign(new HttpError(400), { errors: { [id]: `Field '${id}' cannot be set. It is not on the appropriate screen, or unknown.` } });
          checkCustom(def, fields[id]);
        }
        const ops = update.labels ?? [];
        for (const op of ops) checkLabels([op.add ?? op.remove ?? ''].concat(op.set ?? []));
        if ('description' in fields) i.description = fields.description;
        if ('summary' in fields) i.summary = fields.summary;
        if ('labels' in fields) i.labels = [...new Set(fields.labels)];
        for (const id of customs) applyCustom(editable.find((d) => d.id === id), i, fields[id]);
        for (const op of ops) {
          if (op.set) i.labels = [...new Set(op.set)];
          else if (op.add !== undefined) i.labels = [...new Set([...i.labels, op.add])];
          else if (op.remove !== undefined) i.labels = i.labels.filter((l) => l !== op.remove);
        }
        i.updated = now();
        return { status: 204 };
      },
    },
    {
      method: 'GET',
      template: `${API}/user/assignable/search`,
      anonymous: () => ({ status: 401, body: LOGIN_REQUIRED }),
      handle: ({ q }) => {
        findIssue(q.get('issueKey') ?? '');
        const max = intParam(q, 'maxResults', 50, 1);
        const needle = (q.get('query') ?? '').toLowerCase();
        const users = ['me', ...Object.keys(model.people)].map((ref) => userDetails(ref))
          .filter((u) => !needle || [u.displayName, u.emailAddress].some((x) => x.toLowerCase().includes(needle)));
        return { status: 200, body: users.slice(0, max) };
      },
    },
    {
      method: 'PUT',
      template: `${API}/issue/{issueIdOrKey}/assignee`,
      anonymous: () => { throw notFound(); },
      handle: ({ params, json }) => {
        const i = findIssue(params.issueIdOrKey);
        const v = validateRequest('PUT', `${API}/issue/{issueIdOrKey}/assignee`, json);
        if (v.length) throw bad(`Invalid request body: ${v.join('; ')}`);
        const id = json.accountId;
        if (id === null) i.assignee = null;
        else {
          const ref = id === model.user.accountId ? 'me' : Object.keys(model.people).find((k) => model.people[k].accountId === id);
          if (!ref) throw bad(`User '${id}' cannot be assigned issues.`);
          i.assignee = ref;
        }
        i.updated = now();
        return { status: 204 };
      },
    },
    {
      method: 'GET',
      template: `${API}/issue/{issueIdOrKey}/transitions`,
      anonymous: () => { throw notFound(); },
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
      anonymous: () => { throw notFound(); },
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
      anonymous: () => { throw notFound(); },
      handle: ({ params, q }) => {
        const i = findIssue(params.issueIdOrKey);
        const startAt = intParam(q, 'startAt', 0, 0);
        const maxResults = intParam(q, 'maxResults', 5000, 1);
        let all = commentsOf(i);
        if (q.get('orderBy') === '-created') all = [...all].reverse();
        const comments = all.slice(startAt, startAt + maxResults).map(renderComment);
        return { status: 200, body: { startAt, maxResults, total: all.length, comments } };
      },
    },
    {
      method: 'POST',
      template: `${API}/issue/{issueIdOrKey}/comment`,
      anonymous: () => { throw notFound(); },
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

  const commentsOf = (i) => model.comments.filter((c) => c.issue === i.key);
  // Like Jira's `comment` issue field: every comment, oldest first, as one page.
  const commentPage = (i) => {
    const comments = commentsOf(i).map(renderComment);
    return { comments, maxResults: comments.length, total: comments.length, startAt: 0 };
  };

  const renderComment = (c) => ({
    self: `${base}${API}/issue/${findIssue(c.issue).id}/comment/${c.id}`,
    id: c.id,
    author: userDetails(c.author),
    body: c.body,
    updateAuthor: userDetails(c.author),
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
    const text = typeof body === 'string';
    const payload = body === undefined ? '' : text ? body : JSON.stringify(body);
    res.writeHead(status, { 'content-type': text ? 'text/plain' : 'application/json', ...headers });
    res.end(payload);
  };

  const faultResponse = (status) => ({
    status,
    headers: status === 429 ? { 'retry-after': '1' } : {},
    body: status === 401 ? LOGIN_REQUIRED : errBody([status === 429 ? 'Rate limit exceeded.' : 'Injected fault.']),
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
        // Missing or wrong credentials make an anonymous principal, as in Jira: it is not rejected, it just sees nothing.
        const principal = req.headers.authorization === expected ? 'user' : 'anonymous';
        if (principal === 'anonymous' && matched.anonymous) {
          out = matched.anonymous();
        } else {
          let json;
          if (req.method === 'POST' || req.method === 'PUT') {
            try {
              json = raw ? JSON.parse(raw) : undefined;
            } catch {
              throw bad('Invalid JSON in request body.');
            }
            if (json === undefined || json === null || typeof json !== 'object') throw bad('Request body is required.');
          }
          out = matched.handle({ params: url.pathname.match(matched.re).groups, q: url.searchParams, json, principal });
        }
      }
    } catch (e) {
      if (!(e instanceof HttpError)) {
        console.error('fake-jira: internal error', e);
        return send(res, 500, errBody(['Internal server error.']));
      }
      out = { status: e.status, body: errBody(e.messages, e.errors) };
    }

    // Plain-text bodies (the 401) have no schema to check.
    if (matched && !matched.specless && typeof out.body !== 'string') {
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
