// parseConfig's `colors` section, bundled for node.
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';

let config;
before(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hj-config-'));
  const outfile = join(dir, 'config.mjs');
  // Herdr's runtime module isn't on node; the parser never calls it, so an empty stand-in will do.
  const herdr = { name: 'herdr', setup: (b) => { b.onResolve({ filter: /^herdr$/ }, () => ({ path: 'herdr', namespace: 'stub' })); b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const appHome = () => ""; export const home = () => ""; export const theme = () => ({}); export const exec = 0, readTextFile = 0, writeTextFile = 0;' })); } };
  await build({ entryPoints: ['src/config.ts'], outfile, bundle: true, format: 'esm', platform: 'node', logLevel: 'silent', plugins: [herdr] });
  config = await import(outfile);
});

const colors = (c) => config.parseConfig(JSON.stringify({ colors: c }), 'c.json').colors;
const DEFAULTS = { categories: { new: 'accent', indeterminate: 'working', done: 'ansi2' }, statuses: {} };

describe('parseConfig colors', () => {
  it('defaults when absent or empty', () => {
    assert.deepEqual(config.parseConfig('{}', 'c.json').colors, DEFAULTS);
    assert.deepEqual(colors({}), DEFAULTS);
  });
  it('overrides one category and keeps the other defaults', () => {
    assert.deepEqual(colors({ categories: { done: 'blocked' } }), { ...DEFAULTS, categories: { ...DEFAULTS.categories, done: 'blocked' } });
  });
  it('maps status names to colors', () => {
    assert.deepEqual(colors({ statuses: { 'In Review': 'ansi5' } }).statuses, { 'In Review': 'ansi5' });
  });
  it('accepts "none" and #rrggbb', () => {
    const c = colors({ categories: { new: 'none' }, statuses: { Blocked: '#ff8800' } });
    assert.equal(c.categories.new, 'none');
    assert.equal(c.statuses.Blocked, '#ff8800');
  });
  it('accepts #rrggbbaa', () => {
    assert.equal(colors({ statuses: { Blocked: '#FF880080' } }).statuses.Blocked, '#FF880080');
    assert.throws(() => colors({ statuses: { Blocked: '#ff88' } }), /colors\.statuses\.Blocked/);
  });
  it('rejects status names that differ only by case, naming both', () => {
    assert.throws(() => colors({ statuses: { 'In Review': 'ansi5', 'in review': 'ansi6' } }), /"colors\.statuses\.In Review" and "colors\.statuses\.in review"/);
  });
  it('rejects a bad theme name, naming the key', () => {
    assert.throws(() => colors({ categories: { new: 'teal' } }), /colors\.categories\.new.*theme color/);
    assert.throws(() => colors({ statuses: { Done: '#fff' } }), /colors\.statuses\.Done/);
  });
  it('rejects unknown keys', () => {
    assert.throws(() => colors({ categories: { todo: 'accent' } }), /unknown key "colors\.categories\.todo"/);
    assert.throws(() => colors({ look: 'rail' }), /unknown key "colors\.look"/);
    assert.throws(() => colors('red'), /"colors" must be an object/);
  });
  it('survives a serialize round trip', () => {
    const c = config.parseConfig(JSON.stringify({ colors: { categories: { new: 'none' }, statuses: { X: '#00ff00' } } }), 'c.json');
    assert.deepEqual(config.parseConfig(config.serializeConfig(c), 'c.json').colors, c.colors);
  });
});

describe('pickColorSpec', () => {
  let c;
  before(() => { c = colors({ categories: { done: 'blocked' }, statuses: { 'In Review': 'ansi5', Parked: 'none' } }); });
  it('a status name beats its category, case-insensitively', () => {
    assert.equal(config.pickColorSpec(c, 'in review', 'indeterminate'), 'ansi5');
    assert.equal(config.pickColorSpec(c, 'IN REVIEW', 'done'), 'ansi5');
  });
  it('falls back to the category', () => {
    assert.equal(config.pickColorSpec(c, 'Done', 'done'), 'blocked');
    assert.equal(config.pickColorSpec(c, 'Doing', 'indeterminate'), 'working');
  });
  it('"none" is returned as-is, for a name too', () => {
    assert.equal(config.pickColorSpec(c, 'Parked', 'done'), 'none');
  });
  it('an unknown category counts as new', () => {
    assert.equal(config.pickColorSpec(c, 'X', 'undefined'), 'accent');
    assert.equal(config.pickColorSpec(c, 'X', 'toString'), 'accent');
  });
});

describe('parseConfig detailWidth', () => {
  const width = (w) => config.parseConfig(JSON.stringify({ detailWidth: w }), 'c.json').detailWidth;
  it('defaults to 75', () => assert.equal(config.parseConfig('{}', 'c.json').detailWidth, 75));
  it('accepts 30 to 100', () => { assert.equal(width(30), 30); assert.equal(width(97.5), 97.5); assert.equal(width(100), 100); });
  it('rejects anything else', () => {
    for (const w of [29, 101, '90', 'wide']) assert.throws(() => width(w), config.ConfigError, JSON.stringify(w));
  });
});

describe('parseConfig names', () => {
  const names = (n) => config.parseConfig(JSON.stringify({ names: n }), 'c.json').names;
  it('defaults to none and reads a map of field ids to names', () => {
    assert.deepEqual(config.parseConfig('{}', 'c.json').names, {});
    assert.deepEqual(names({ customfield_10062: 'Document Update' }), { customfield_10062: 'Document Update' });
  });
  it('rejects anything but an object of non-empty strings', () => {
    for (const n of [[], 'x', { a: '' }, { a: ' ' }, { a: 1 }]) assert.throws(() => names(n), /"names" must be an object/, JSON.stringify(n));
  });
  it('survives a serialize round trip', () => {
    const c = config.parseConfig(JSON.stringify({ names: { customfield_10062: 'Document Update' } }), 'c.json');
    assert.deepEqual(config.parseConfig(config.serializeConfig(c), 'c.json').names, c.names);
  });
});

describe('parseConfig detailShowEmpty', () => {
  const parse = (v) => config.parseConfig(JSON.stringify({ detailShowEmpty: v }), 'c.json').detailShowEmpty;
  it('defaults to empty', () => assert.deepEqual(config.parseConfig('{}', 'c.json').detailShowEmpty, []));
  it('accepts field ids and round-trips through the serializer', () => {
    assert.deepEqual(parse(['customfield_10062']), ['customfield_10062']);
    const c = config.parseConfig(JSON.stringify({ detailShowEmpty: ['a'] }), 'c.json');
    assert.deepEqual(JSON.parse(config.serializeConfig(c)).detailShowEmpty, ['a']);
  });
  it('rejects non-arrays and empty ids', () => {
    assert.throws(() => parse('x'), /detailShowEmpty/);
    assert.throws(() => parse(['']), /detailShowEmpty/);
  });
});

describe('parseConfig detailEditable', () => {
  const parse = (v) => config.parseConfig(JSON.stringify({ detailEditable: v }), 'c.json').detailEditable;
  it('defaults to empty', () => assert.deepEqual(config.parseConfig('{}', 'c.json').detailEditable, []));
  it('accepts field ids and round-trips through the serializer', () => {
    assert.deepEqual(parse(['customfield_10062']), ['customfield_10062']);
    const c = config.parseConfig(JSON.stringify({ detailEditable: ['a'] }), 'c.json');
    assert.deepEqual(JSON.parse(config.serializeConfig(c)).detailEditable, ['a']);
  });
  it('rejects non-arrays and empty ids', () => {
    assert.throws(() => parse('x'), /detailEditable/);
    assert.throws(() => parse(['']), /detailEditable/);
  });
  it('is listed among the expected keys', () => {
    assert.throws(() => config.parseConfig('{"nope":1}', 'c.json'), /detailEditable/);
  });
});
