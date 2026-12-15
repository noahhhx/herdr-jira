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
