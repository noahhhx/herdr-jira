// ~/.config/herdr-jira/config.json and the credentials file it points at,
// parsed at the boundary into typed values. A dev.json next to the installed
// main.js (written by `scripts/dev-load --fake`) is read instead when present.

import { mkdir } from "fs/promises";
import { appHome, home, readTextFile, writeTextFile } from "herdr";

export interface Config {
  credentials: string;
  boards: number[];
  card: string[];
  detail: string[];
  filters: string[];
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
  filters: ["assignee"],
};

export class ConfigError extends Error {}

const expand = (path: string) => (path.startsWith("~/") ? home() + path.slice(1) : path);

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
  if (unknown.length) throw new ConfigError(`${source}: unknown key "${unknown[0]}" (expected credentials, boards, card, detail, filters)`);
  const credentials = raw.credentials ?? DEFAULT_CONFIG.credentials;
  if (typeof credentials !== "string" || !credentials) throw new ConfigError(`${source}: "credentials" must be a file path`);
  const boards = raw.boards ?? DEFAULT_CONFIG.boards;
  if (!Array.isArray(boards) || !boards.every((b) => Number.isInteger(b) && (b as number) > 0)) throw new ConfigError(`${source}: "boards" must be an array of board ids (positive integers)`);
  const card = raw.card ?? DEFAULT_CONFIG.card;
  if (!Array.isArray(card) || !card.length || !card.every((f) => typeof f === "string" && f)) throw new ConfigError(`${source}: "card" must be a non-empty array of field ids`);
  const detail = raw.detail ?? DEFAULT_CONFIG.detail;
  if (!Array.isArray(detail) || !detail.length || !detail.every((f) => typeof f === "string" && f)) throw new ConfigError(`${source}: "detail" must be a non-empty array of field ids`);
  const filters = raw.filters ?? DEFAULT_CONFIG.filters;
  if (!Array.isArray(filters) || !filters.every((f) => typeof f === "string" && f)) throw new ConfigError(`${source}: "filters" must be an array of field ids`);
  return { credentials, boards: boards as number[], card: card as string[], detail: detail as string[], filters: filters as string[] };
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
  JSON.stringify({ credentials: c.credentials, boards: c.boards, card: c.card, detail: c.detail, filters: c.filters }, null, 2) + "\n";

// Validate by round-tripping through the parser, then write only if the file is still what we read.
export async function saveConfig(loaded: { path: string; text: string | null }, next: Config): Promise<void> {
  const text = serializeConfig(parseConfig(serializeConfig(next), loaded.path));
  try {
    await mkdir(loaded.path.slice(0, loaded.path.lastIndexOf("/")), { recursive: true });
    await writeTextFile(loaded.path, text, loaded.text);
  } catch (e) {
    throw new ConfigError(`can't write ${loaded.path} (${(e as Error).message}); if it changed on disk, reopen settings`);
  }
}

export async function loadCredentials(config: Config): Promise<Credentials> {
  const path = expand(config.credentials);
  const text = await readTextFile(path);
  if (text === null) throw new ConfigError(`credentials file not found: ${path} (create it with scripts/creds-init)`);
  const raw = parseJson(text, path);
  const field = (k: string): string => {
    const v = raw[k];
    if (typeof v !== "string" || !v) throw new ConfigError(`${path}: "${k}" must be a non-empty string`);
    return v;
  };
  return { site: field("site").replace(/\/$/, ""), email: field("email"), token: field("token"), project: field("project") };
}
