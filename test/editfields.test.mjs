// parseEditMeta and editValue, bundled for node.
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';

let jira;
let fields;
before(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hj-edit-'));
  // Herdr's runtime module isn't on node; these functions never call it, so an empty stand-in will do.
  const herdr = { name: 'herdr', setup: (b) => { b.onResolve({ filter: /^herdr$/ }, () => ({ path: 'herdr', namespace: 'stub' })); b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const exec = 0, readTextFile = 0, writeTextFile = 0;' })); } };
  const load = async (name) => {
    const outfile = join(dir, `${name}.mjs`);
    await build({ entryPoints: [`src/${name}.ts`], outfile, bundle: true, format: 'esm', platform: 'node', logLevel: 'silent', plugins: [herdr] });
    return import(outfile);
  };
  jira = await load('jira');
  fields = await load('fields');
});

const CUSTOM = 'com.atlassian.jira.plugin.system.customfieldtypes';
const meta = {
  fields: {
    sel: { schema: { type: 'option', custom: `${CUSTOM}:select` }, operations: ['set'], allowedValues: [{ id: '1', value: 'Yes' }, { id: '2', value: 'No' }] },
    multi: { schema: { type: 'array', items: 'option', custom: `${CUSTOM}:multicheckboxes` }, operations: ['add', 'set', 'remove'], allowedValues: [{ id: '5', value: 'A' }] },
    line: { schema: { type: 'string', custom: `${CUSTOM}:textfield` }, operations: ['set'] },
    area: { schema: { type: 'string', custom: `${CUSTOM}:textarea` }, operations: ['set'] },
    num: { schema: { type: 'number', custom: `${CUSTOM}:float` }, operations: ['set'] },
    user: { schema: { type: 'user' }, operations: ['set'] },
    cascade: { schema: { type: 'option-with-child' }, operations: ['set'], allowedValues: [] },
    labels: { schema: { type: 'array', items: 'string' }, operations: ['add', 'set', 'remove'] },
    locked: { schema: { type: 'number' }, operations: [] },
    other: { schema: { type: 'string' }, operations: ['set'] },
    environment: { schema: { type: 'string', system: 'environment' }, operations: ['set'] },
  },
};

describe('parseEditMeta', () => {
  const ids = Object.keys(meta.fields).concat('missing');
  const parsed = () => jira.parseEditMeta(meta, ids);
  it('maps each supported schema to its editor', () => {
    const m = parsed();
    assert.deepEqual(m.get('sel'), { kind: 'select', options: [{ id: '1', value: 'Yes' }, { id: '2', value: 'No' }] });
    assert.deepEqual(m.get('multi'), { kind: 'multi', options: [{ id: '5', value: 'A' }] });
    assert.deepEqual(m.get('line'), { kind: 'text', adf: false });
    assert.deepEqual(m.get('area'), { kind: 'text', adf: true });
    assert.deepEqual(m.get('num'), { kind: 'number' });
    assert.deepEqual(m.get('environment'), { kind: 'text', adf: true }); // a system field that v3 also takes as a document
  });
  it('leaves out unsupported, read-only, and absent fields', () => {
    const m = parsed();
    for (const id of ['user', 'cascade', 'labels', 'locked', 'missing']) assert.equal(m.has(id), false, id);
    assert.equal(m.has('other'), true);
  });
  it('only reports the ids asked for', () => {
    assert.deepEqual([...jira.parseEditMeta(meta, ['num']).keys()], ['num']);
  });
  it('survives malformed bodies', () => {
    for (const j of [null, 'x', [], {}, { fields: null }, { fields: { sel: 3 } }]) assert.equal(jira.parseEditMeta(j, ['sel']).size, 0);
    assert.deepEqual(jira.parseEditMeta({ fields: { sel: { schema: { type: 'option' }, allowedValues: [null, { id: 1 }, { id: '3', value: 'ok' }] } } }, ['sel']).get('sel'), { kind: 'select', options: [{ id: '3', value: 'ok' }] });
  });
});

describe('editValue', () => {
  const options = [{ id: '1', value: 'Yes' }, { id: '2', value: 'No' }];
  it('select: an option id, or null for none', () => {
    assert.deepEqual(fields.editValue({ kind: 'select', options }, '1'), { id: '1' });
    assert.equal(fields.editValue({ kind: 'select', options }, null), null);
    assert.throws(() => fields.editValue({ kind: 'select', options }, '9'), /isn't one of/);
  });
  it('multi: a list of option ids', () => {
    assert.deepEqual(fields.editValue({ kind: 'multi', options }, ['2', '1']), [{ id: '2' }, { id: '1' }]);
    assert.deepEqual(fields.editValue({ kind: 'multi', options }, []), []);
    assert.throws(() => fields.editValue({ kind: 'multi', options }, ['9']), /isn't one of/);
  });
  it('text: the trimmed string, null when empty', () => {
    assert.equal(fields.editValue({ kind: 'text', adf: false }, ' hi '), 'hi');
    assert.equal(fields.editValue({ kind: 'text', adf: false }, '  '), null);
  });
  it('text with adf: a document, null when empty', () => {
    const doc = fields.editValue({ kind: 'text', adf: true }, 'one\n\ntwo');
    assert.equal(doc.type, 'doc');
    assert.equal(doc.content.length, 2);
    assert.equal(fields.editValue({ kind: 'text', adf: true }, ' \n'), null);
  });
  it('number: a number, null when empty, an error otherwise', () => {
    const n = { kind: 'number' };
    assert.equal(fields.editValue(n, '5'), 5);
    assert.equal(fields.editValue(n, ' -2.5 '), -2.5);
    assert.equal(fields.editValue(n, '1e3'), 1000);
    assert.equal(fields.editValue(n, ''), null);
    for (const bad of ['abc', '0x10', 'Infinity', '1,5', '5 5']) assert.throws(() => fields.editValue(n, bad), /isn't a number/, bad);
  });
});

describe('renderField of an ADF text field', () => {
  it('shows the document as text', () => {
    const doc = fields.editValue({ kind: 'text', adf: true }, 'one\n\ntwo');
    assert.equal(fields.renderField('customfield_1', { id: '1', key: 'A-1', statusId: '', fields: { customfield_1: doc } }), 'one\n\ntwo');
  });
});
