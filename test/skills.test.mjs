// src/skills.ts and how src/agent.ts places its section in the task, bundled for node.
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';

let skills, agent;
before(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hj-skills-'));
  const bundle = async (entry) => {
    const outfile = join(dir, entry.replace(/.*\//, '').replace('.ts', '.mjs'));
    await build({ entryPoints: [entry], outfile, bundle: true, format: 'esm', platform: 'node', logLevel: 'silent' });
    return import(outfile);
  };
  skills = await bundle('src/skills.ts');
  agent = await bundle('src/agent.ts');
});

describe('parseSkill', () => {
  it('reads name and description from the front matter', () => {
    assert.deepEqual(skills.parseSkill('---\nname: triage\ndescription: Sort bugs\nother: x\n---\n# Body\nname: no\n', 'f'), { name: 'triage', description: 'Sort bugs' });
  });
  it('unquotes values and keeps colons in them', () => {
    assert.deepEqual(skills.parseSkill('---\nname: "dev-loop"\ndescription: \'Use when: it\'\'s big\'\n---\n', 'f'), { name: 'dev-loop', description: "Use when: it's big" });
  });
  it('folds > and | blocks into one line', () => {
    assert.deepEqual(skills.parseSkill('---\nname: a\ndescription: >\n  First line\n  second line\nnext: 1\n---\n', 'f').description, 'First line second line');
    assert.equal(skills.parseSkill('---\ndescription: |-\n  One\n\n  Two\n---\n', 'f').description, 'One Two');
  });
  it('falls back to the folder name without a name or front matter, and copes with CRLF', () => {
    assert.deepEqual(skills.parseSkill('---\ndescription: d\n---\n', 'folder'), { name: 'folder', description: 'd' });
    assert.deepEqual(skills.parseSkill('# Just text\n', 'folder'), { name: 'folder', description: '' });
    assert.deepEqual(skills.parseSkill('---\r\nname: crlf\r\ndescription: x\r\n---\r\n', 'f'), { name: 'crlf', description: 'x' });
  });
});

// A fake disk: files by path, folders by listing, and links (path prefix -> target prefix).
function fakeFs(files, links = {}) {
  const real = (p) => { for (const [from, to] of Object.entries(links)) if (p === from || p.startsWith(from + '/')) return to + p.slice(from.length); return p; };
  const dirs = new Set(Object.keys(files).flatMap((f) => { const parts = f.split('/'); return parts.slice(1, -1).map((_, i) => parts.slice(0, i + 2).join('/')); }));
  const children = (d) => [...new Set([...Object.keys(files), ...dirs].map(real).filter((f) => f.startsWith(real(d) + '/')).map((f) => f.slice(real(d).length + 1).split('/')[0]))];
  return {
    async list(d) { if (!dirs.has(real(d))) throw new Error('ENOENT'); return children(d); },
    async read(p) { return files[real(p)] ?? null; },
    async resolve(ps) { return ps.map(real); },
  };
}
const md = (name, description = '') => `---\nname: ${name}\ndescription: ${description}\n---\n`;

describe('findSkills', () => {
  const files = {
    '/agents/skills/triage/SKILL.md': md('triage', 'Sort bugs'),
    '/agents/skills/dev-loop/SKILL.md': md('dev-loop'),
    '/agents/skills/notes/README.md': 'not a skill',
    '/repo/.agents/skills/triage/SKILL.md': md('triage', 'Repo triage'),
    '/repo/.agents/skills/alpha/SKILL.md': '# no front matter',
  };
  const roots = [
    { dir: '/missing', group: 'global' },
    { dir: '/claude/skills', group: 'global' }, // a link to /agents/skills
    { dir: '/agents/skills', group: 'global' },
    { dir: '/repo/.claude/skills', group: 'local' },
    { dir: '/repo/.agents/skills', group: 'local' },
  ];
  it('finds skills per group, sorted by name, skipping missing roots and folders without SKILL.md', async () => {
    const found = await skills.findSkills(roots, fakeFs(files, { '/claude/skills': '/agents/skills' }));
    assert.deepEqual(found.map((s) => [s.group, s.name]), [['global', 'dev-loop'], ['global', 'triage'], ['local', 'alpha'], ['local', 'triage']]);
    assert.equal(found[1].path, '/agents/skills/triage/SKILL.md');
    assert.equal(found[1].description, 'Sort bugs');
    assert.equal(found[2].name, 'alpha', 'the folder name stands in for a missing name');
  });
  it('lists a skill reached through two links once, under the first root', async () => {
    const found = await skills.findSkills(roots, fakeFs(files, { '/claude/skills/triage': '/agents/skills/triage', '/claude/skills/dev-loop': '/agents/skills/dev-loop' }));
    assert.equal(found.filter((s) => s.path === '/agents/skills/triage/SKILL.md').length, 1);
    assert.equal(found.length, 4);
  });
  it('keeps the same name in both groups as two skills', async () => {
    const found = await skills.findSkills(roots, fakeFs(files));
    assert.deepEqual(found.filter((s) => s.name === 'triage').map((s) => s.group), ['global', 'local']);
  });
});

describe('defaultSelection', () => {
  const all = [
    { name: 'triage', description: '', path: '/g/triage/SKILL.md', group: 'global' },
    { name: 'dev-loop', description: '', path: '/g/dev-loop/SKILL.md', group: 'global' },
    { name: 'triage', description: '', path: '/r/triage/SKILL.md', group: 'local' },
  ];
  it('picks named skills by path, preferring the local one of a shared name', () => {
    assert.deepEqual([...skills.defaultSelection(all, ['triage', 'dev-loop', 'ghost'])].sort(), ['/g/dev-loop/SKILL.md', '/r/triage/SKILL.md']);
    assert.equal(skills.defaultSelection(all, []).size, 0);
  });
});

describe('the skills section of a task', () => {
  const sk = [{ name: 'triage', description: '', path: '/h/.claude/skills/triage/SKILL.md', group: 'global' }, { name: 'dev-loop', description: '', path: '/r/.agents/skills/dev-loop/SKILL.md', group: 'local' }];
  it('lists name and path, and is empty for no skills', () => {
    assert.equal(skills.skillsSection(sk), 'Use these skills for this task:\n- triage: /h/.claude/skills/triage/SKILL.md\n- dev-loop: /r/.agents/skills/dev-loop/SKILL.md');
    assert.equal(skills.skillsSection([]), '');
  });
  it('goes after the prompt and before the issue', () => {
    const card = { key: 'K-1', statusId: '1', fields: { summary: 'S' } };
    const task = agent.buildTask(card, 'https://x', [], 'Prompt.', 'Extra.', sk);
    assert.equal(task, `Prompt.\n\n${skills.skillsSection(sk)}\n\nJira issue K-1: S\nLink: https://x/browse/K-1\n\nExtra.`);
    assert.equal(agent.buildTask(card, 'https://x', [], 'Prompt.', '', []), 'Prompt.\n\nJira issue K-1: S\nLink: https://x/browse/K-1');
  });
});
