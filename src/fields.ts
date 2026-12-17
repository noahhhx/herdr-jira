// What a card can show. Each field id maps to the Jira field to request and a
// renderer. Ids not in the table (e.g. "customfield_10016") request that Jira
// field and render generically.

import type { Adf, Card, DevSummary, FieldEditor } from "./jira";

interface FieldDef {
  jiraField: string;
  label: string;
  render(value: unknown, card: Card): string;
}

// Strings, numbers, {name} / {value} / {displayName} objects, and arrays of those.
export function renderGeneric(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(renderGeneric).filter(Boolean).join(", ");
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    if (o.type === "doc") return adfText(o); // a multi-line text field
    for (const k of ["displayName", "name", "value"]) if (typeof o[k] === "string") return o[k] as string;
  }
  return "";
}

interface AdfNode {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
}

const attr = (n: AdfNode, k: string) => (typeof n.attrs?.[k] === "string" ? (n.attrs[k] as string) : "");
const nodes = (v: unknown): AdfNode[] => (Array.isArray(v) ? v.filter((n): n is AdfNode => typeof n === "object" && n !== null) : []); // Jira's bodies aren't trusted to be well-formed
const blocks = (list: unknown, sep: string) => nodes(list).map(adfText).filter(Boolean).join(sep);

// Atlassian Document Format to plain text: blocks split by a blank line, list items by a line.
function adfText(n: AdfNode): string {
  switch (n.type) {
    case "text": return typeof n.text === "string" ? n.text : "";
    case "hardBreak": return "\n";
    case "mention": return attr(n, "text");
    case "emoji": return attr(n, "text") || attr(n, "shortName");
    case "inlineCard": return attr(n, "url");
    case "bulletList":
    case "orderedList":
      return nodes(n.content).map((li, i) => (n.type === "orderedList" ? `${i + 1}. ` : "• ") + blocks(li.content, "\n").replaceAll("\n", "\n  ")).join("\n");
    case "doc": case "blockquote": case "panel": case "expand": return blocks(n.content, "\n\n");
    default: return blocks(n.content, "");
  }
}

const renderDescription = (v: unknown) => (typeof v === "string" ? v : typeof v === "object" && v !== null ? adfText(v as AdfNode) : "");

// The plain text of a card's description, for prefilling the editor.
export const descriptionOf = (card: Card): string => renderDescription(card.fields.description);

// Plain text to ADF: paragraphs split by a blank line, single newlines as hard breaks. Empty text is null (clears a description).
export function textToAdf(text: string): Adf | null {
  const paras = text.replace(/\r\n?/g, "\n").split(/\n[ \t]*\n\s*/).map((p) => p.replace(/^\n+|\s+$/g, "")).filter((p) => p.trim());
  if (!paras.length) return null;
  return {
    version: 1,
    type: "doc",
    content: paras.map((p) => ({
      type: "paragraph",
      content: p.split("\n").flatMap((line, i) => [...(i ? [{ type: "hardBreak" as const }] : []), ...(line ? [{ type: "text" as const, text: line }] : [])]),
    })),
  };
}

// What a person entered for a field, as the value Jira's edit endpoint takes. A select takes an option id (null: none),
// a multi-select its option ids, text and number the typed text. Empty text is null, which clears the field.
// Throws an Error with a message for the person when the input can't be a value.
export function editValue(editor: FieldEditor, input: string | string[] | null): unknown {
  const known = (id: string) => {
    if (editor.kind === "text" || editor.kind === "number" || !editor.options.some((o) => o.id === id)) throw new Error(`"${id}" isn't one of this field's options.`);
    return { id };
  };
  switch (editor.kind) {
    case "select": return input === null || input === "" ? null : known(String(input));
    case "multi": return (Array.isArray(input) ? input : []).map(known);
    case "text": {
      const text = String(input ?? "");
      return editor.adf ? textToAdf(text) : text.trim() || null;
    }
    case "number": {
      const text = String(input ?? "").trim();
      if (!text) return null;
      if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text)) throw new Error(`"${text}" isn't a number.`);
      return Number(text);
    }
  }
}

// "2026-12-14T09:30:00.000+0000" to "2026-12-14 09:30"; anything else as given.
const renderDate = (v: unknown) => {
  const s = renderGeneric(v);
  return /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(s) ? s.slice(0, 10) + " " + s.slice(11, 16) : s;
};

export interface Comment {
  author: string;
  created: string; // as renderDate shows it
  body: string; // plain text, paragraphs split by a blank line
}

// Jira's `comment` field (a page of comments, oldest first) as typed comments; anything malformed is skipped.
function parseComments(v: unknown): Comment[] {
  const list = typeof v === "object" && v !== null ? (v as { comments?: unknown }).comments : undefined;
  if (!Array.isArray(list)) return [];
  return list.filter((c): c is Record<string, unknown> => typeof c === "object" && c !== null)
    .map((c) => ({ author: renderGeneric(c.author) || "Unknown", created: renderDate(c.created), body: renderDescription(c.body) }));
}

const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

// "⑂ 1 PR merged · 11 commits"; with no pull requests, "⑂ 2 branches · 3 commits"; "" when there is nothing (or not yet known).
export function renderDev(dev: DevSummary | undefined): string {
  if (!dev) return "";
  const first = dev.prs ? plural(dev.prs, "PR") + (dev.prState ? ` ${dev.prState.toLowerCase()}` : "") : dev.branches ? plural(dev.branches, "branch", "branches") : "";
  const parts = [first, dev.commits ? plural(dev.commits, "commit") : ""].filter(Boolean);
  return parts.length ? `⑂ ${parts.join(" · ")}` : "";
}

// Whether a card may have development info. The Development field (customfield_10000) is only a gate:
// Jira serializes "nothing" as "{}", and search returns null, which means unknown.
export function mayHaveDev(card: Card): boolean {
  const v = card.fields.customfield_10000;
  if (typeof v === "string") return v.trim() !== "{}" && v.trim() !== "";
  if (typeof v === "object" && v !== null) return Object.keys(v).length > 0;
  return true;
}

const generic = (jiraField: string, label: string): FieldDef => ({ jiraField, label, render: renderGeneric });

const FIELDS: Record<string, FieldDef> = {
  development: { jiraField: "customfield_10000", label: "Development", render: (_, card) => renderDev(card.dev) },
  key: generic("key", "Key"),
  summary: generic("summary", "Summary"),
  status: generic("status", "Status"),
  assignee: { jiraField: "assignee", label: "Assignee", render: (v) => renderGeneric(v) || "Unassigned" },
  reporter: generic("reporter", "Reporter"),
  priority: generic("priority", "Priority"),
  issuetype: generic("issuetype", "Type"),
  labels: generic("labels", "Labels"),
  created: { jiraField: "created", label: "Created", render: renderDate },
  updated: { jiraField: "updated", label: "Updated", render: renderDate },
  description: { jiraField: "description", label: "Description", render: renderDescription },
  comment: { jiraField: "comment", label: "Comments", render: (v) => {
    const n = parseComments(v).length;
    return n ? `${n} comment${n === 1 ? "" : "s"}` : "";
  } },
};

export const commentsOf = (card: Card): Comment[] => parseComments(card.fields.comment);

// Ids with a built-in renderer, offered by the settings panel.
export const KNOWN_FIELDS: string[] = Object.keys(FIELDS);

const def = (id: string): FieldDef => (Object.hasOwn(FIELDS, id) ? FIELDS[id]! : generic(id, id));

// A field's display name: the config's `names` entry, else the built-in label, else the id as-is.
export const label = (id: string, names: Readonly<Record<string, string>>): string => (Object.hasOwn(names, id) ? names[id]! : def(id).label);

// Jira fields to request for a card layout; status is always needed to place cards.
export const jiraFields = (card: readonly string[]): string[] => [...new Set([...card.map((id) => def(id).jiraField), "status"])];

// What a card offers a board filter on: one value per array element, else the rendered value; "None" when empty.
export function filterValues(id: string, card: Card): string[] {
  const raw = card.fields[def(id).jiraField];
  const values = Array.isArray(raw) ? raw.map(renderGeneric).filter(Boolean) : [renderField(id, card)].filter(Boolean);
  return values.length ? values : ["None"];
}

export function renderField(id: string, card: Card): string {
  const d = def(id);
  return d.render(d.jiraField === "key" ? card.key : card.fields[d.jiraField], card);
}
