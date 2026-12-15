// src/update.ts's version comparison, bundled for node.
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';

let update;
before(async () => {
  const outfile = join(mkdtempSync(join(tmpdir(), 'hj-update-')), 'update.mjs');
  await build({ entryPoints: ['src/update.ts'], outfile, bundle: true, format: 'esm', platform: 'node',
    plugins: [{ name: 'herdr-stub', setup: (b) => { b.onResolve({ filter: /^herdr$/ }, () => ({ path: 'herdr', namespace: 'stub' })); b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const exec = async () => ({ code: 1, stdout: "", stderr: "" }); export const appHome = () => "/x";' })); } }], logLevel: 'silent' });
  update = await import(outfile);
});

describe('newer', () => {
  it('compares versions numerically, with or without the v', () => {
    assert.equal(update.newer('v0.1.0', '0.0.9'), true);
    assert.equal(update.newer('0.0.10', 'v0.0.9'), true);
    assert.equal(update.newer('v1.0.0', 'v0.99.99'), true);
    assert.equal(update.newer('v0.0.2', '0.0.2'), false);
    assert.equal(update.newer('v0.0.1', '0.0.2'), false);
  });
  it('is false for anything unparseable', () => {
    assert.equal(update.newer('latest', '0.0.2'), false);
    assert.equal(update.newer('v1.0', '0.0.2'), false);
    assert.equal(update.newer('v1.0.0-rc1', '0.0.2'), false);
    assert.equal(update.newer('v1.0.0', ''), false);
  });
  it('knows the running version', () => {
    assert.match(update.VERSION, /^\d+\.\d+\.\d+$/);
  });
});
