// "Send to agent", minus the UI: the task an agent is given, which terminals
// are working on which issue, and the `hc run` argv that starts one. No herdr
// or gpui imports, so test/agent.test.mjs can run it under node.

import { commentsOf, descriptionOf, label, renderField } from "./fields";
import type { Card } from "./jira";
import { skillsSection } from "./skills";
import type { Skill } from "./skills";

export type AgentStatus = "working" | "blocked" | "done" | "idle";
export interface TrackedAgent {
  address: string;
  status: AgentStatus | null;
  program: string;
}

// The header carries these already; the long ones get their own block.
const HEADER_FIELDS = new Set(["key", "summary"]);

// The agent's first message: the prompt, the chosen skills, the issue (its key, summary and link, then the chosen fields in the order given;
// the description and comments are blocks of their own), then the extra instructions. Empty parts are skipped.
export function buildTask(card: Card, site: string, context: readonly string[], prompt: string, extra: string, skills: readonly Skill[] = [], names: Readonly<Record<string, string>> = {}): string {
  const parts: string[] = [prompt.trim(), skillsSection(skills)];
  let group = [`Jira issue ${card.key}: ${renderField("summary", card)}`, `Link: ${site}/browse/${card.key}`];
  const flush = () => {
    if (group.length > 0) parts.push(group.join("\n"));
    group = [];
  };
  for (const id of context) {
    if (HEADER_FIELDS.has(id)) continue;
    if (id === "description") {
      const description = descriptionOf(card).trim();
      if (description) { flush(); parts.push(`Description:\n${description}`); }
    } else if (id === "comment") {
      const comments = commentsOf(card).map((c) => `- ${c.author} (${c.created}): ${c.body}`);
      if (comments.length > 0) { flush(); parts.push(`Comments:\n${comments.join("\n")}`); }
    } else {
      const value = renderField(id, card);
      if (value) group.push(`${label(id, names)}: ${value}`);
    }
  }
  flush();
  parts.push(extra.trim());
  return parts.filter(Boolean).join("\n\n");
}

const URGENCY: (AgentStatus | null)[] = [null, "idle", "working", "done", "blocked"];
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const object = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});

// The live terminals started for an issue of this site, by issue key; the most urgent one when several share a key.
export function trackAgents(terminals: unknown[], site: string): Map<string, TrackedAgent> {
  const found = new Map<string, TrackedAgent>();
  for (const raw of terminals) {
    const t = object(raw);
    const labels = object(t.labels);
    const key = labels["herdr-jira.issue"];
    if (t.state !== "live" || typeof key !== "string" || !key || labels["herdr-jira.site"] !== site || typeof t.address !== "string") continue;
    const status = URGENCY.find((s) => s !== null && s === t.status) ?? null;
    // The shell outlives the agent (`--keep`), so a shell with no status is a finished agent, not a running one.
    if (object(t.program).shell === true && status === null) continue;
    const program = text(object(t.program).name) || text(t.agent);
    const seen = found.get(key);
    if (!seen || URGENCY.indexOf(status) > URGENCY.indexOf(seen.status)) found.set(key, { address: t.address, status, program });
  }
  return found;
}

// "sp" or "tb" and 32 hex characters, the shape of Herdr's own ids; Herdr adopts an unknown one.
export const newId = (prefix: "sp" | "tb"): string =>
  prefix + Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");

const trimSlash = (p: string): string => p.replace(/(.)\/+$/, "$1");

// The local space that already has a terminal in `folder` (the first such pane's), if there is one.
// `folder` is expanded; a space's own `folder` says where its new terminals start, not where they are.
export function spaceFor(
  spaces: readonly { id: string; machine: string | null; tabs: readonly { id: string }[] }[],
  panes: readonly { tab: string; terminal: string | null; cwd: string | null }[],
  folder: string,
): string | undefined {
  const want = trimSlash(folder);
  for (const p of panes) {
    if (p.terminal === null || p.cwd === null || trimSlash(p.cwd) !== want) continue;
    const space = spaces.find((s) => s.machine === null && s.tabs.some((t) => t.id === p.tab));
    if (space) return space.id;
  }
  return undefined;
}

// Split a command line into argv: whitespace separates, single quotes are literal, double quotes allow \" and \\,
// and a backslash outside quotes escapes the next character.
export function splitCommand(line: string): string[] {
  const argv: string[] = [];
  let cur = "";
  let has = false;
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quote === "'") {
      if (c === "'") quote = null;
      else cur += c;
    } else if (quote === '"') {
      if (c === '"') quote = null;
      else if (c === "\\" && (line[i + 1] === '"' || line[i + 1] === "\\")) cur += line[++i];
      else cur += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      has = true;
    } else if (c === "\\") {
      if (i + 1 >= line.length) throw new Error("The command ends with a lone backslash.");
      cur += line[++i];
      has = true;
    } else if (/\s/.test(c)) {
      if (has || cur) argv.push(cur);
      cur = "";
      has = false;
    } else {
      cur += c;
    }
  }
  if (quote) throw new Error(`The command has an unclosed ${quote} quote.`);
  if (has || cur) argv.push(cur);
  return argv;
}

// The inverse of splitCommand: arguments that need it are double-quoted.
export const joinCommand = (argv: readonly string[]): string =>
  argv.map((a) => (/^[\w\-.,:/=@%+]+$/.test(a) ? a : `"${a.replace(/(["\\])/g, "\\$1")}"`)).join(" ");

export interface Launch {
  folder: string;
  spaceId: string;
  tabId: string;
  key: string;
  site: string;
  shell: string;
  command: readonly string[];
  task: string;
}

// What runs the agent and then keeps a shell open, by the shell's kind: the user's own shell, interactive so
// its rc files (PATH, aliases) apply. Shells that aren't sh-like get the closest working form.
function wrapper(shell: string): string[] {
  const name = shell.replace(/.*\//, "");
  if (["sh", "bash", "zsh", "dash", "ksh"].includes(name)) return [shell, "-ic", '"$@"; exec "$0" -i', shell];
  if (name === "fish") return [shell, "-ic", "and $argv; set -l f (status fish-path); exec $f -i"];
  return ["/bin/sh", "-c", '"$@"; exec "$0" -i', shell];
}

// `hc run` arguments. The agent runs in the user's interactive shell, as Herdr's own tab.new does,
// and the shell stays when it exits. The task is the agent's last argument.
export const launchArgs = (l: Launch): string[] => [
  "run", "--json", "--bg", "--keep", "--no-parent", "--cwd", l.folder,
  "--label", `herdr.space=${l.spaceId}`, "--label", `herdr.tab=${l.tabId}`,
  "--label", `herdr-jira.issue=${l.key}`, "--label", `herdr-jira.site=${l.site}`,
  "--", ...wrapper(l.shell), ...l.command, l.task,
];
