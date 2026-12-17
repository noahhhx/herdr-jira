// Property-based tests (fast-check) for the parsers that take external data: Jira responses, config text, user input.
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import * as fc from 'fast-check';

let jira;
let fields;
let config;
let skills;
let update;
before(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hj-fuzz-'));
  // Herdr's runtime module isn't on node; these functions never call it, so an empty stand-in will do.
  const herdr = { name: 'herdr', setup: (b) => { b.onResolve({ filter: /^herdr$/ }, () => ({ path: 'herdr', namespace: 'stub' })); b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const appHome = () => ""; export const home = () => ""; export const theme = () => ({}); export const exec = 0, readTextFile = 0, writeTextFile = 0;' })); } };
  const load = async (name) => {
    const outfile = join(dir, `${name}.mjs`);
    await build({ entryPoints: [`src/${name}.ts`], outfile, bundle: true, format: 'esm', platform: 'node', logLevel: 'silent', plugins: [herdr] });
    return import(outfile);
  };
  [jira, fields, config, skills, update] = await Promise.all(['jira', 'fields', 'config', 'skills', 'update'].map(load));
});

const json = fc.jsonValue();
const isOptions = (o) => Array.isArray(o) && o.every((x) => typeof x.id === 'string' && x.id && typeof x.value === 'string' && x.value);

describe('parseConfig', () => {
  it('on arbitrary text returns a Config or throws ConfigError, never anything else', async () => {
    await fc.assert(fc.property(fc.string(), (text) => {
      try { assert.equal(typeof config.parseConfig(text, 'c.json'), 'object'); } catch (e) { assert.ok(e instanceof config.ConfigError, String(e)); }
    }));
  });
  it('on arbitrary JSON values returns a Config or throws ConfigError', async () => {
    await fc.assert(fc.property(json, (v) => {
      try { config.parseConfig(JSON.stringify(v), 'c.json'); } catch (e) { assert.ok(e instanceof config.ConfigError, String(e)); }
    }));
  });
  it('on arbitrary JSON objects (including the real keys) returns a well-formed Config or ConfigError', async () => {
    const keys = fc.constantFrom('credentials', 'boards', 'card', 'detail', 'detailShowEmpty', 'detailEditable', 'detailWidth', 'filters', 'names', 'colors', 'agent');
    await fc.assert(fc.property(fc.dictionary(keys, json), (o) => {
      let c;
      try { c = config.parseConfig(JSON.stringify(o), 'c.json'); } catch (e) { assert.ok(e instanceof config.ConfigError, String(e)); return; }
      assert.ok(typeof c.credentials === 'string' && c.credentials);
      assert.ok(c.boards.every((b) => Number.isInteger(b) && b > 0));
      assert.ok(c.card.length > 0 && c.detail.length > 0);
      assert.ok(c.detailWidth >= 30 && c.detailWidth <= 100);
      assert.ok(Object.values(c.names).every((n) => typeof n === 'string' && n.trim()));
    }));
  });
  it('a missing file is the default config; "{}" is the same', async () => {
    assert.deepEqual(config.parseConfig(null, 'c'), config.DEFAULT_CONFIG);
    assert.deepEqual(config.parseConfig('{}', 'c'), config.DEFAULT_CONFIG);
  });
  it('accepts any #rrggbb / #rrggbbaa status color and keeps the name', async () => {
    const hex = fc.oneof(fc.stringMatching(/^#[0-9a-fA-F]{6}$/), fc.stringMatching(/^#[0-9a-fA-F]{8}$/));
    await fc.assert(fc.property(fc.string({ minLength: 1 }), hex, (name, color) => {
      const c = config.parseConfig(JSON.stringify({ colors: { statuses: { [name]: color } } }), 'c.json');
      assert.equal(Object.getOwnPropertyDescriptor(c.colors.statuses, name)?.value, color);
    }), { examples: [['__proto__', '#00a0aa']] });
  });
});

describe('parseEditMeta', () => {
  it('on arbitrary JSON never throws and only returns requested ids with well-formed editors', async () => {
    await fc.assert(fc.property(json, fc.array(fc.string()), (j, ids) => {
      const m = jira.parseEditMeta(j, ids);
      for (const [id, e] of m) {
        assert.ok(ids.includes(id));
        if (e.kind === 'select' || e.kind === 'multi') assert.ok(isOptions(e.options));
        else if (e.kind === 'text') assert.equal(typeof e.adf, 'boolean');
        else assert.equal(e.kind, 'number');
      }
    }));
  });
  it('on edit-meta-shaped input never throws', async () => {
    const field = fc.record({ schema: fc.oneof(json, fc.record({ type: fc.constantFrom('option', 'array', 'string', 'number', 'user'), items: fc.constantFrom('option', 'string'), custom: fc.string(), system: fc.string() }, { requiredKeys: [] })), operations: fc.oneof(json, fc.array(fc.constantFrom('set', 'add', 'remove'))), allowedValues: json }, { requiredKeys: [] });
    await fc.assert(fc.property(fc.dictionary(fc.string(), field), (fs) => {
      jira.parseEditMeta({ fields: fs }, Object.keys(fs));
    }));
  });
});

describe('editValue', () => {
  const option = fc.record({ id: fc.string({ minLength: 1 }), value: fc.string({ minLength: 1 }) });
  it('select: an offered id gives {id}; any other id throws an Error', async () => {
    await fc.assert(fc.property(fc.array(option), fc.string(), (options, id) => {
      const editor = { kind: 'select', options };
      if (id === '') return assert.equal(fields.editValue(editor, id), null);
      if (options.some((o) => o.id === id)) assert.deepEqual(fields.editValue(editor, id), { id });
      else assert.throws(() => fields.editValue(editor, id), /isn't one of/);
    }));
  });
  it('multi: ids that are all offered map one-to-one, in order', async () => {
    await fc.assert(fc.property(fc.array(option, { minLength: 1 }).chain((os) => fc.tuple(fc.constant(os), fc.array(fc.constantFrom(...os.map((o) => o.id))))), ([options, ids]) => {
      assert.deepEqual(fields.editValue({ kind: 'multi', options }, ids), ids.map((id) => ({ id })));
    }));
  });
  it('number: finite numeric text round-trips; other text throws an Error, never anything else', async () => {
    await fc.assert(fc.property(fc.double({ noNaN: true, noDefaultInfinity: true }), (n) => {
      assert.ok(fields.editValue({ kind: 'number' }, ` ${n} `) === n); // === so that -0 (written "0") equals 0
    }));
    await fc.assert(fc.property(fc.string(), (s) => {
      try { const v = fields.editValue({ kind: 'number' }, s); assert.ok(v === null || typeof v === 'number'); } catch (e) { assert.ok(e instanceof Error && /isn't a number/.test(e.message)); }
    }));
  });
  it('text: plain text is trimmed or null; adf is null or a doc with a paragraph per block', async () => {
    await fc.assert(fc.property(fc.string(), (s) => {
      assert.equal(fields.editValue({ kind: 'text', adf: false }, s), s.trim() || null);
      const doc = fields.editValue({ kind: 'text', adf: true }, s);
      if (s.trim() === '') assert.equal(doc, null);
      else assert.ok(doc === null || (doc.type === 'doc' && doc.version === 1 && doc.content.length > 0 && doc.content.every((p) => p.type === 'paragraph')));
    }));
  });
  it('textToAdf keeps all non-space characters', async () => {
    await fc.assert(fc.property(fc.string(), (s) => {
      const doc = fields.textToAdf(s);
      const out = (doc?.content ?? []).flatMap((p) => p.content.map((n) => n.text ?? '')).join('');
      assert.equal(out.replace(/\s/g, ''), s.replace(/\s/g, ''));
    }));
  });
});

describe('Jira response parsers', () => {
  it('parseDevSummary never throws and returns non-negative integer counts', async () => {
    await fc.assert(fc.property(json, (j) => {
      const d = jira.parseDevSummary(j);
      for (const k of ['prs', 'branches', 'commits']) assert.ok(Number.isInteger(d[k]) && d[k] >= 0, k);
      assert.ok([null, 'OPEN', 'MERGED', 'DECLINED'].includes(d.prState));
      if (d.prs === 0) assert.equal(d.prState, null);
      assert.ok(d.instances.every((i) => typeof i === 'string'));
    }));
  });
  it('parseDevDetail never throws and returns strings throughout', async () => {
    await fc.assert(fc.property(json, (j) => {
      const d = jira.parseDevDetail(j);
      for (const p of d.pullRequests) for (const k of ['title', 'source', 'destination', 'url', 'repo']) assert.equal(typeof p[k], 'string');
      for (const b of d.branches) for (const k of ['name', 'repo', 'url']) assert.equal(typeof b[k], 'string');
    }));
  });
  it('renderGeneric returns a string for any JSON value', async () => {
    await fc.assert(fc.property(json, (j) => assert.equal(typeof fields.renderGeneric(j), 'string')));
  });
  it('commentsOf and descriptionOf never throw on arbitrary field values', async () => {
    await fc.assert(fc.property(json, json, (comment, description) => {
      const card = { fields: { comment, description } };
      assert.equal(typeof fields.descriptionOf(card), 'string');
      for (const c of fields.commentsOf(card)) assert.ok([c.author, c.created, c.body].every((s) => typeof s === 'string'));
    }));
  });
  it('renderGeneric and descriptionOf survive ADF-shaped documents with arbitrary node fields', async () => {
    const types = fc.constantFrom('doc', 'paragraph', 'text', 'hardBreak', 'mention', 'emoji', 'inlineCard', 'bulletList', 'orderedList', 'listItem', 'blockquote', 'panel', 'expand', 'other');
    const node = fc.letrec((tie) => ({
      node: fc.record({ type: fc.oneof(types, json), text: json, attrs: json, content: fc.oneof(fc.array(tie('node'), { maxLength: 4 }), json) }, { requiredKeys: [] }),
    })).node;
    await fc.assert(fc.property(node, (n) => {
      assert.equal(typeof fields.renderGeneric({ ...n, type: 'doc' }), 'string');
      assert.equal(typeof fields.descriptionOf({ fields: { description: n } }), 'string');
    }));
  });
  it('mayHaveDev is a boolean for any development value', async () => {
    await fc.assert(fc.property(json, (v) => assert.equal(typeof fields.mayHaveDev({ fields: { customfield_10000: v } }), 'boolean')));
  });
  it('renderDev never throws on partial summaries', async () => {
    await fc.assert(fc.property(fc.record({ prs: fc.nat(), branches: fc.nat(), commits: fc.nat(), prState: fc.constantFrom(null, 'OPEN', 'MERGED', 'DECLINED'), instances: fc.constant([]) }), (d) => {
      const s = fields.renderDev(d);
      assert.equal(s === '', d.prs + d.branches + d.commits === 0);
    }));
  });
});

describe('parseSkill', () => {
  it('on arbitrary text returns a non-empty name (the folder at worst) and a string description', async () => {
    await fc.assert(fc.property(fc.string(), fc.string({ minLength: 1 }), (text, folder) => {
      const s = skills.parseSkill(text, folder);
      assert.ok(typeof s.name === 'string' && s.name);
      assert.equal(typeof s.description, 'string');
    }));
  });
  it('front matter lines without quotes round-trip', async () => {
    const word = fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,20}[A-Za-z0-9]$/);
    await fc.assert(fc.property(word, word, (name, desc) => {
      assert.deepEqual(skills.parseSkill(`---\nname: ${name}\ndescription: ${desc}\n---\nbody`, 'f'), { name, description: desc });
    }));
  });
});

describe('newer', () => {
  const v = fc.tuple(fc.nat(1000), fc.nat(1000), fc.nat(1000));
  const str = ([a, b, c]) => `${a}.${b}.${c}`;
  it('is irreflexive and antisymmetric, and agrees with tuple order', async () => {
    await fc.assert(fc.property(v, v, (x, y) => {
      assert.equal(update.newer(str(x), str(x)), false);
      assert.ok(!(update.newer(str(x), str(y)) && update.newer(str(y), str(x))));
      const cmp = x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
      assert.equal(update.newer(str(x), str(y)), cmp > 0);
    }));
  });
  it('ignores a leading v and never throws on arbitrary strings', async () => {
    await fc.assert(fc.property(v, v, (x, y) => assert.equal(update.newer('v' + str(x), str(y)), update.newer(str(x), str(y)))));
    await fc.assert(fc.property(fc.string(), fc.string(), (a, b) => assert.equal(typeof update.newer(a, b), 'boolean')));
  });
});
