// ~/.config/herdr-jira/config.json and the credentials file it points at,
// parsed at the boundary into typed values. A dev.json next to the installed
// main.js (written by `scripts/dev-load --fake`) is read instead when present.

import { THEME_COLORS, type ThemeColor } from "./theme";
import { appHome, exec, home, readTextFile, writeTextFile } from "herdr";

// How "Send to agent" starts an agent: its argv (the task is appended as the last argument), text put before every task,
// the folder it starts in unless one was used before, and the issue fields its task carries.
export interface AgentConfig {
  command: string[];
  prompt: string;
  folder: string;
  context: string[];
  skills: SkillsConfig;
}

// Where "Send to agent" looks for skills: absolute folders (`~/` works) and folders relative to the one picked,
// and the names of the skills that start selected.
export interface SkillsConfig {
  global: string[];
  local: string[];
  default: string[];
}

// A color for a status: a Herdr theme name, "#rrggbb", or "none" for no color.
export type ColorSpec = ThemeColor | `#${string}` | "none";

// Colors for the column headers, card stripes and status pills: by Jira status category key, with per-status-name overrides.
export interface ColorsConfig {
  categories: Record<"new" | "indeterminate" | "done", ColorSpec>;
  statuses: Record<string, ColorSpec>;
}

export interface Config {
  credentials: string;
  boards: number[];
  card: string[];
  detail: string[];
  detailShowEmpty: string[]; // field ids whose detail rows show, as "None", even when empty
  detailEditable: string[]; // field ids in `detail` that the overlay can edit, when Jira's edit screen allows it
  detailWidth: number; // the issue overlay's width, in percent of the pane
  filters: string[];
  names: Record<string, string>; // display names by field id, shown instead of the id or the built-in label
  colors: ColorsConfig;
  agent: AgentConfig;
}

export interface Credentials {
  site: string;
  email: string;
  token: string;
  project: string;
}

export const DEFAULT_CONFIG: Config = {
  credentials: "~/.config/herdr-jira/credentials.json",
  boards: [],
  card: ["key", "summary", "assignee", "priority"],
  detail: ["summary", "status", "assignee", "reporter", "priority", "issuetype", "labels", "created", "updated", "description", "comment"],
  detailShowEmpty: [],
  detailEditable: [],
  detailWidth: 75,
  filters: ["assignee"],
  names: {},
  colors: { categories: { new: "accent", indeterminate: "working", done: "ansi2" }, statuses: {} },
  agent: { command: ["pi"], prompt: "", folder: "~", context: ["issuetype", "status", "priority", "labels", "description", "comment"], skills: { global: ["~/.claude/skills", "~/.agents/skills"], local: [".claude/skills", ".agents/skills"], default: [] } },
};

export class ConfigError extends Error {}

export const expand = (path: string) => (path === "~" ? home() : path.startsWith("~/") ? home() + path.slice(1) : path);

function parseJson(text: string, source: string): Record<string, unknown> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new ConfigError(`${source}: invalid JSON (${(e as Error).message})`);
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new ConfigError(`${source}: expected a JSON object`);
  return raw as Record<string, unknown>;
}

export function parseConfig(text: string | null, source: string): Config {
  if (text === null) return DEFAULT_CONFIG;
  const raw = parseJson(text, source);
  const unknown = Object.keys(raw).filter((k) => !Object.hasOwn(DEFAULT_CONFIG, k));
  if (unknown.length) throw new ConfigError(`${source}: unknown key "${unknown[0]}" (expected credentials, boards, card, detail, detailShowEmpty, detailEditable, detailWidth, filters, names, colors, agent)`);
  const credentials = raw.credentials ?? DEFAULT_CONFIG.credentials;
  if (typeof credentials !== "string" || !credentials) throw new ConfigError(`${source}: "credentials" must be a file path`);
  const boards = raw.boards ?? DEFAULT_CONFIG.boards;
  if (!Array.isArray(boards) || !boards.every((b) => Number.isInteger(b) && (b as number) > 0)) throw new ConfigError(`${source}: "boards" must be an array of board ids (positive integers)`);
  const card = raw.card ?? DEFAULT_CONFIG.card;
  if (!Array.isArray(card) || !card.length || !card.every((f) => typeof f === "string" && f)) throw new ConfigError(`${source}: "card" must be a non-empty array of field ids`);
  const detail = raw.detail ?? DEFAULT_CONFIG.detail;
  if (!Array.isArray(detail) || !detail.length || !detail.every((f) => typeof f === "string" && f)) throw new ConfigError(`${source}: "detail" must be a non-empty array of field ids`);
  const detailShowEmpty = raw.detailShowEmpty ?? DEFAULT_CONFIG.detailShowEmpty;
  if (!Array.isArray(detailShowEmpty) || !detailShowEmpty.every((f) => typeof f === "string" && f)) throw new ConfigError(`${source}: "detailShowEmpty" must be an array of field ids`);
  const detailEditable = raw.detailEditable ?? DEFAULT_CONFIG.detailEditable;
  if (!Array.isArray(detailEditable) || !detailEditable.every((f) => typeof f === "string" && f)) throw new ConfigError(`${source}: "detailEditable" must be an array of field ids`);
  const detailWidth = raw.detailWidth ?? DEFAULT_CONFIG.detailWidth;
  if (typeof detailWidth !== "number" || !(detailWidth >= 30 && detailWidth <= 100)) throw new ConfigError(`${source}: "detailWidth" must be a number from 30 to 100 (percent of the pane's width)`);
  const filters = raw.filters ?? DEFAULT_CONFIG.filters;
  if (!Array.isArray(filters) || !filters.every((f) => typeof f === "string" && f)) throw new ConfigError(`${source}: "filters" must be an array of field ids`);
  const names = raw.names ?? DEFAULT_CONFIG.names;
  if (typeof names !== "object" || names === null || Array.isArray(names) || !Object.values(names).every((n) => typeof n === "string" && n.trim())) throw new ConfigError(`${source}: "names" must be an object that maps field ids to display names (non-empty strings)`);
  return { credentials, boards: boards as number[], card: card as string[], detail: detail as string[], detailShowEmpty: detailShowEmpty as string[], detailEditable: detailEditable as string[], detailWidth, filters: filters as string[], names: names as Record<string, string>, colors: parseColors(raw.colors, source), agent: parseAgent(raw.agent, source) };
}

function parseColor(v: unknown, key: string, source: string): ColorSpec {
  if (typeof v === "string" && (v === "none" || (THEME_COLORS as readonly string[]).includes(v) || /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v))) return v as ColorSpec;
  throw new ConfigError(`${source}: "${key}" must be a Herdr theme color name (such as accent or ansi2), "#rrggbb", "#rrggbbaa", or "none"`);
}

function parseColors(raw: unknown, source: string): ColorsConfig {
  const d = DEFAULT_CONFIG.colors;
  if (raw === undefined) return d;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new ConfigError(`${source}: "colors" must be an object`);
  const o = raw as Record<string, unknown>;
  const unknown = Object.keys(o).filter((k) => !Object.hasOwn(d, k));
  if (unknown.length) throw new ConfigError(`${source}: unknown key "colors.${unknown[0]}" (expected categories, statuses)`);
  const objectOf = (k: string): Record<string, unknown> => {
    const v = o[k] ?? {};
    if (typeof v !== "object" || v === null || Array.isArray(v)) throw new ConfigError(`${source}: "colors.${k}" must be an object`);
    return v as Record<string, unknown>;
  };
  const cats = objectOf("categories");
  const badCat = Object.keys(cats).find((k) => !Object.hasOwn(d.categories, k));
  if (badCat) throw new ConfigError(`${source}: unknown key "colors.categories.${badCat}" (expected new, indeterminate, done)`);
  const categories = { ...d.categories };
  for (const k of Object.keys(cats) as (keyof ColorsConfig["categories"])[]) categories[k] = parseColor(cats[k], `colors.categories.${k}`, source);
  const statuses: [string, ColorSpec][] = [];
  const seen = new Map<string, string>();
  for (const [name, v] of Object.entries(objectOf("statuses"))) {
    const first = seen.get(name.toLowerCase());
    if (first !== undefined) throw new ConfigError(`${source}: "colors.statuses.${first}" and "colors.statuses.${name}" name the same status (names are case-insensitive)`);
    seen.set(name.toLowerCase(), name);
    statuses.push([name, parseColor(v, `colors.statuses.${name}`, source)]);
  }
  return { categories, statuses: Object.fromEntries(statuses) }; // fromEntries keeps a status named "__proto__" as an own key
}

// The spec for a status: a per-name entry (case-insensitive) beats its category's; an unknown category counts as "new".
export function pickColorSpec(colors: ColorsConfig, name: string, category: string): ColorSpec {
  const lc = name.toLowerCase();
  const byName = Object.entries(colors.statuses).find(([n]) => n.toLowerCase() === lc)?.[1];
  return byName ?? (Object.hasOwn(colors.categories, category) ? colors.categories[category as keyof ColorsConfig["categories"]] : colors.categories.new);
}

function parseAgent(raw: unknown, source: string): AgentConfig {
  const d = DEFAULT_CONFIG.agent;
  if (raw === undefined) return d;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new ConfigError(`${source}: "agent" must be an object`);
  const o = raw as Record<string, unknown>;
  const unknown = Object.keys(o).filter((k) => !Object.hasOwn(d, k));
  if (unknown.length) throw new ConfigError(`${source}: unknown key "agent.${unknown[0]}" (expected command, prompt, folder, context, skills)`);
  const command = o.command ?? d.command;
  if (!Array.isArray(command) || !command.length || !command.every((a) => typeof a === "string" && a)) throw new ConfigError(`${source}: "agent.command" must be a non-empty array of strings (the program and its arguments)`);
  const prompt = o.prompt ?? d.prompt;
  if (typeof prompt !== "string") throw new ConfigError(`${source}: "agent.prompt" must be a string`);
  const folder = o.folder ?? d.folder;
  if (typeof folder !== "string" || !folder) throw new ConfigError(`${source}: "agent.folder" must be a folder path`);
  const context = o.context ?? d.context;
  if (!Array.isArray(context) || !context.every((f) => typeof f === "string" && f)) throw new ConfigError(`${source}: "agent.context" must be an array of field ids`);
  return { command: command as string[], prompt, folder, context: context as string[], skills: parseSkills(o.skills, source) };
}

function parseSkills(raw: unknown, source: string): SkillsConfig {
  const d = DEFAULT_CONFIG.agent.skills;
  if (raw === undefined) return d;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new ConfigError(`${source}: "agent.skills" must be an object`);
  const o = raw as Record<string, unknown>;
  const unknown = Object.keys(o).filter((k) => !Object.hasOwn(d, k));
  if (unknown.length) throw new ConfigError(`${source}: unknown key "agent.skills.${unknown[0]}" (expected global, local, default)`);
  const list = (k: keyof SkillsConfig, what: string): string[] => {
    const v = o[k] ?? d[k];
    if (!Array.isArray(v) || !v.every((x) => typeof x === "string" && x)) throw new ConfigError(`${source}: "agent.skills.${k}" must be an array of ${what}`);
    return v as string[];
  };
  return { global: list("global", "folders"), local: list("local", "folders relative to the chosen one"), default: list("default", "skill names") };
}

// The config as read from the file in use; `text` is the compare-and-swap snapshot saveConfig writes against.
export interface LoadedConfig {
  config: Config;
  path: string;
  text: string | null;
}

// Which file is in use (dev.json when present, else config.json) and its raw text.
export async function locateConfig(): Promise<{ path: string; text: string | null }> {
  const dev = appHome() + "/mods/jira/dev.json";
  const devText = await readTextFile(dev);
  if (devText !== null) return { path: dev, text: devText };
  const path = home() + "/.config/herdr-jira/config.json";
  return { path, text: await readTextFile(path) };
}

export async function loadConfig(): Promise<LoadedConfig> {
  const { path, text } = await locateConfig();
  return { config: parseConfig(text, path), path, text };
}

export const serializeConfig = (c: Config): string =>
  JSON.stringify({ credentials: c.credentials, boards: c.boards, card: c.card, detail: c.detail, detailShowEmpty: c.detailShowEmpty, detailEditable: c.detailEditable, detailWidth: c.detailWidth, filters: c.filters, names: c.names, colors: c.colors, agent: c.agent }, null, 2) + "\n";

// Validate by round-tripping through the parser, then write only if the file is still what we read.
export async function saveConfig(loaded: { path: string; text: string | null }, next: Config): Promise<void> {
  const text = serializeConfig(parseConfig(serializeConfig(next), loaded.path));
  try {
    // Herdr sandboxes fs/promises mkdir outside granted roots; a desktop mod can't get a grant, so shell out.
    const made = await exec("mkdir", ["-p", loaded.path.slice(0, loaded.path.lastIndexOf("/"))]);
    if (made.code !== 0) throw new Error(made.stderr.trim() || `mkdir exited ${made.code}`);
    await writeTextFile(loaded.path, text, loaded.text);
  } catch (e) {
    throw new ConfigError(`can't write ${loaded.path} (${(e as Error).message}); if it changed on disk, reopen settings`);
  }
}

export async function loadCredentials(config: Config): Promise<Credentials> {
  const path = expand(config.credentials);
  const text = await readTextFile(path);
  if (text === null) throw new ConfigError(`credentials file not found: ${path} (see Install in the herdr-jira README)`);
  const raw = parseJson(text, path);
  const field = (k: string): string => {
    const v = raw[k];
    if (typeof v !== "string" || !v) throw new ConfigError(`${path}: "${k}" must be a non-empty string`);
    return v;
  };
  return { site: field("site").replace(/\/$/, ""), email: field("email"), token: field("token"), project: field("project") };
}
