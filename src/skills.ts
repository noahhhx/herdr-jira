// Skills for "Send to agent": finding the SKILL.md files under the configured folders, reading their front matter,
// and the section of the task that names the chosen ones. No herdr or gpui imports, so test/skills.test.mjs can
// run it under node.

export type SkillGroup = "global" | "local";
// `path` is the resolved absolute path of the skill's SKILL.md, and the skill's identity.
export interface Skill {
  name: string;
  description: string;
  path: string;
  group: SkillGroup;
}

const unquote = (v: string): string => {
  const s = v.trim();
  if (s.length >= 2 && ((s[0] === '"' && s.endsWith('"')) || (s[0] === "'" && s.endsWith("'")))) {
    const inner = s.slice(1, -1);
    return s[0] === '"' ? inner.replace(/\\(["\\])/g, "$1") : inner.replace(/''/g, "'");
  }
  return s;
};

// The name and description in the YAML front matter of a SKILL.md: `key: value` lines, quoted values, and `>` / `|`
// block values (folded to one line). No name means the folder's name.
export function parseSkill(text: string, folderName: string): { name: string; description: string } {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const fields: Record<string, string> = {};
  if (lines[0]?.trim() === "---") {
    for (let i = 1; i < lines.length && lines[i]!.trim() !== "---"; i++) {
      const m = /^([A-Za-z_][\w-]*):[ \t]*(.*)$/.exec(lines[i]!);
      if (!m) continue;
      const key = m[1]!;
      const value = m[2]!.trim();
      if (/^[>|][+-]?$/.test(value)) {
        const block: string[] = [];
        while (i + 1 < lines.length && (/^[ \t]/.test(lines[i + 1]!) || lines[i + 1]!.trim() === "") && lines[i + 1]!.trim() !== "---") block.push(lines[++i]!.trim());
        fields[key] = block.filter(Boolean).join(" ");
      } else {
        fields[key] = unquote(value);
      }
    }
  }
  return { name: fields.name || folderName, description: fields.description ?? "" };
}

// The part of the task that points at the chosen skills; empty when there are none.
export const skillsSection = (skills: readonly Skill[]): string =>
  skills.length === 0 ? "" : ["Use these skills for this task:", ...skills.map((s) => `- ${s.name}: ${s.path}`)].join("\n");

// The skills that start selected: those whose name is in `names`, but a name found in both groups picks the local one.
export function defaultSelection(skills: readonly Skill[], names: readonly string[]): Set<string> {
  const wanted = new Set(names);
  const picked = new Set<string>();
  for (const s of skills) {
    if (!wanted.has(s.name)) continue;
    if (s.group === "global" && skills.some((o) => o.group === "local" && o.name === s.name)) continue;
    picked.add(s.path);
  }
  return picked;
}

export interface SkillFs {
  list(dir: string): Promise<string[]>; // the names in a folder; rejects when it doesn't exist
  read(path: string): Promise<string | null>; // null when there is no such file
  resolve(paths: readonly string[]): Promise<string[]>; // the real path of each, links followed (same order)
}

// Each immediate subfolder of a root that holds a SKILL.md is a skill. A skill reached twice (a root linked to
// another, or a skill folder that is a link) counts once, by resolved path: the first root wins. Missing roots are
// skipped. Globals come first, each group sorted by name.
export async function findSkills(roots: readonly { dir: string; group: SkillGroup }[], fs: SkillFs): Promise<Skill[]> {
  const found = await Promise.all(roots.map(async (root) => {
    let names: string[];
    try {
      names = await fs.list(root.dir);
    } catch {
      return [];
    }
    const dir = root.dir.replace(/(.)\/+$/, "$1");
    const files = names.filter((n) => !n.startsWith(".")).map((n) => ({ folder: n, file: `${dir}/${n}/SKILL.md` }));
    const texts = await Promise.all(files.map((f) => fs.read(f.file).catch(() => null)));
    return files.flatMap((f, i) => (texts[i] === null || texts[i] === undefined ? [] : [{ ...f, text: texts[i]!, group: root.group }]));
  }));
  const all = found.flat();
  const real = all.length ? await fs.resolve(all.map((f) => f.file)) : [];
  const seen = new Set<string>();
  const skills: Skill[] = [];
  all.forEach((f, i) => {
    const path = real[i] || f.file;
    if (seen.has(path)) return;
    seen.add(path);
    skills.push({ ...parseSkill(f.text, f.folder), path, group: f.group });
  });
  const byName = (a: Skill, b: Skill) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return [...skills.filter((s) => s.group === "global").sort(byName), ...skills.filter((s) => s.group === "local").sort(byName)];
}
