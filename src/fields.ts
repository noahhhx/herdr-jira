// What a card can show. Each field id maps to the Jira field to request and a
// renderer. Ids not in the table (e.g. "customfield_10016") request that Jira
// field and render generically.

import type { Card } from "./jira";

interface FieldDef {
  jiraField: string;
  render(value: unknown): string;
}

// Strings, numbers, {name} / {value} / {displayName} objects, and arrays of those.
export function renderGeneric(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(renderGeneric).filter(Boolean).join(", ");
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    for (const k of ["displayName", "name", "value"]) if (typeof o[k] === "string") return o[k] as string;
  }
  return "";
}

const generic = (jiraField: string): FieldDef => ({ jiraField, render: renderGeneric });

const FIELDS: Record<string, FieldDef> = {
  key: generic("key"),
  summary: generic("summary"),
  status: generic("status"),
  assignee: { jiraField: "assignee", render: (v) => renderGeneric(v) || "Unassigned" },
  priority: generic("priority"),
  issuetype: generic("issuetype"),
  labels: generic("labels"),
};

// Ids with a built-in renderer, offered by the settings panel.
export const KNOWN_FIELDS: string[] = Object.keys(FIELDS);

const def = (id: string): FieldDef => (Object.hasOwn(FIELDS, id) ? FIELDS[id]! : generic(id));

// Jira fields to request for a card layout; status is always needed to place cards.
export const jiraFields = (card: readonly string[]): string[] => [...new Set([...card.map((id) => def(id).jiraField), "status"])];

export function renderField(id: string, card: Card): string {
  const d = def(id);
  return d.render(d.jiraField === "key" ? card.key : card.fields[d.jiraField]);
}
