// "Send to agent", minus the UI: the task an agent is given, which terminals
// are working on which issue, and the `hc run` argv that starts one. No herdr
// or gpui imports, so test/agent.test.mjs can run it under node.

import { commentsOf, descriptionOf, label, renderField } from "./fields";
import type { Card } from "./jira";

export type AgentStatus = "working" | "blocked" | "done" | "idle";
export interface TrackedAgent {
  address: string;
  status: AgentStatus | null;
  program: string;
}

// The header carries these already; the long ones get their own block.
const HEADER_FIELDS = new Set(["key", "summary"]);
const BLOCK_FIELDS = new Set(["description", "comment"]);

// The agent's first message: the prompt, the issue, the chosen fields, then the extra instructions. Empty parts are skipped.
export function buildTask(card: Card, site: string, context: readonly string[], prompt: string, extra: string): string {
  const lines = context.filter((id) => !HEADER_FIELDS.has(id) && !BLOCK_FIELDS.has(id))
    .map((id) => [label(id), renderField(id, card)]).filter(([, v]) => v).map(([l, v]) => `${l}: ${v}`);
  const description = context.includes("description") ? descriptionOf(card).trim() : "";
  const comments = context.includes("comment") ? commentsOf(card).map((c) => `- ${c.author} (${c.created}): ${c.body}`) : [];
  return [
    prompt.trim(),
    [`Jira issue ${card.key}: ${renderField("summary", card)}`, `Link: ${site}/browse/${card.key}`, ...lines].join("\n"),
    description && `Description:\n${description}`,
    comments.length > 0 && `Comments:\n${comments.join("\n")}`,
    extra.trim(),
  ].filter(Boolean).join("\n\n");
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
    const program = text(object(t.program).name) || text(t.agent);
    const seen = found.get(key);
    if (!seen || URGENCY.indexOf(status) > URGENCY.indexOf(seen.status)) found.set(key, { address: t.address, status, program });
  }
  return found;
}

// "sp" or "tb" and 32 hex characters, the shape of Herdr's own ids; Herdr adopts an unknown one.
export const newId = (prefix: "sp" | "tb"): string =>
  prefix + Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");

// The id of the local space whose folder is `folder`, if there is one.
export const spaceIn = (spaces: readonly { id: string; folder: string; machine: string | null }[], folder: string): string | undefined =>
  spaces.find((s) => s.machine === null && s.folder === folder)?.id;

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

// `hc run` arguments. The agent runs in the user's interactive shell, as Herdr's own tab.new does,
// and the shell stays when it exits. The task is the agent's last argument.
export const launchArgs = (l: Launch): string[] => [
  "run", "--json", "--bg", "--keep", "--no-parent", "--cwd", l.folder,
  "--label", `herdr.space=${l.spaceId}`, "--label", `herdr.tab=${l.tabId}`,
  "--label", `herdr-jira.issue=${l.key}`, "--label", `herdr-jira.site=${l.site}`,
  "--", l.shell, "-ic", '"$@"; exec "$0" -i', l.shell, ...l.command, l.task,
];
