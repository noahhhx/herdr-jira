// Self-update from GitHub releases: find the latest tag over `exec("curl", ...)`
// and replace the installed mod files with the files committed at that tag.

import { appHome, exec } from "herdr";
import { version } from "../package.json";

export const VERSION: string = version;

const REPO = "noahhhx/herdr-jira";
const CACHE_KEY = "jira.latestRelease";
const CACHE_MS = 6 * 3600 * 1000;
const FAILURE_MS = 10 * 60 * 1000; // a failed check is retried after this long

function parts(v: string): [number, number, number] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

// Whether `latest` is a higher version than `current`. Unparseable input is never newer.
export function newer(latest: string, current: string): boolean {
  const a = parts(latest);
  const b = parts(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i]! !== b[i]!) return a[i]! > b[i]!;
  return false;
}

// The newest release tag, or null when GitHub can't be reached. Cached for six hours.
export async function latestVersion(): Promise<string | null> {
  const now = Date.now();
  try {
    const c: unknown = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null");
    if (c && typeof c === "object") {
      const { at, tag } = c as { at?: unknown; tag?: unknown };
      if (typeof at === "number" && now - at < (tag ? CACHE_MS : FAILURE_MS) && now >= at) return typeof tag === "string" ? tag : null;
    }
  } catch { /* a bad cache is a miss */ }
  let tag: string | null = null;
  try {
    // The site redirects /releases/latest to /releases/tag/<tag>. Unlike api.github.com, it has no
    // 60-an-hour limit per IP shared with every other tool on the machine.
    const r = await exec("curl", ["-sS", "-o", "/dev/null", "--max-time", "10", "-w", "%{redirect_url}", `https://github.com/${REPO}/releases/latest`]);
    const t = r.code === 0 ? /\/releases\/tag\/([^/?#]+)$/.exec(r.stdout.trim())?.[1] : undefined;
    if (t && parts(t)) tag = t;
  } catch { /* offline */ }
  localStorage.setItem(CACHE_KEY, JSON.stringify({ at: now, tag }));
  return tag;
}

// Download mod.json then main.js at `tag` into the installed mod folder. Each file goes to a unique
// temp file first and is moved into place, so a reader never sees a partial file. main.js goes last
// because replacing it makes Herdr reload the mod.
export async function install(tag: string): Promise<void> {
  if (!parts(tag)) throw new Error(`"${tag}" is not a release tag`);
  const dir = appHome() + "/mods/jira";
  const temps: string[] = [];
  try {
    const staged: [string, string][] = [];
    for (const name of ["mod.json", "main.js"]) {
      const made = await exec("mktemp", [`${dir}/.${name}.XXXXXX`]);
      const tmp = made.stdout.trim();
      if (made.code !== 0 || !tmp) throw new Error(`couldn't create a temporary file in ${dir}: ${made.stderr.trim()}`);
      temps.push(tmp);
      await exec("chmod", ["644", tmp]); // mktemp makes it 600; installed mod files are 644
      const got = await exec("curl", ["-fsSL", "--max-time", "60", "-o", tmp, `https://raw.githubusercontent.com/${REPO}/${tag}/mods/jira/${name}`]);
      if (got.code !== 0) throw new Error(`downloading ${name} at ${tag} failed: ${got.stderr.trim() || `curl exited ${got.code}`}`);
      const size = await exec("test", ["-s", tmp]);
      if (size.code !== 0) throw new Error(`${name} at ${tag} downloaded empty`);
      if (name === "mod.json") {
        const text = await exec("cat", [tmp]);
        try { JSON.parse(text.stdout); } catch { throw new Error(`mod.json at ${tag} is not valid JSON`); }
      }
      staged.push([tmp, `${dir}/${name}`]);
    }
    for (const [tmp, dest] of staged) {
      const moved = await exec("mv", ["-f", tmp, dest]);
      if (moved.code !== 0) throw new Error(`couldn't replace ${dest}: ${moved.stderr.trim()}`);
    }
  } catch (e) {
    if (temps.length) await exec("rm", ["-f", ...temps]).catch(() => undefined);
    throw e instanceof Error ? e : new Error(String(e));
  }
}
