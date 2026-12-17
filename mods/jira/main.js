// src/main.ts
import { View, div } from "gpui-kit";
import { Input, InputState, Textarea, TextareaState, TextView, h_flex, v_flex } from "gpui-base";
import { checking, exec as exec4, hc, knownAgents, nextCommand, notify, panes, pickFolder, readTextFile as readTextFile3, run, settings, spaces, terminals } from "herdr";

// src/fields.ts
function renderGeneric(value) {
  if (value === null || value === void 0) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(renderGeneric).filter(Boolean).join(", ");
  if (typeof value === "object") {
    const o = value;
    if (o.type === "doc") return adfText(o);
    for (const k of ["displayName", "name", "value"]) if (typeof o[k] === "string") return o[k];
  }
  return "";
}
var attr = (n, k) => typeof n.attrs?.[k] === "string" ? n.attrs[k] : "";
var nodes = (v) => Array.isArray(v) ? v.filter((n) => typeof n === "object" && n !== null) : [];
var blocks = (list, sep) => nodes(list).map(adfText).filter(Boolean).join(sep);
function adfText(n) {
  switch (n.type) {
    case "text":
      return typeof n.text === "string" ? n.text : "";
    case "hardBreak":
      return "\n";
    case "mention":
      return attr(n, "text");
    case "emoji":
      return attr(n, "text") || attr(n, "shortName");
    case "inlineCard":
      return attr(n, "url");
    case "bulletList":
    case "orderedList":
      return nodes(n.content).map((li, i) => (n.type === "orderedList" ? `${i + 1}. ` : "\u2022 ") + blocks(li.content, "\n").replaceAll("\n", "\n  ")).join("\n");
    case "doc":
    case "blockquote":
    case "panel":
    case "expand":
      return blocks(n.content, "\n\n");
    default:
      return blocks(n.content, "");
  }
}
var renderDescription = (v) => typeof v === "string" ? v : typeof v === "object" && v !== null ? adfText(v) : "";
var descriptionOf = (card) => renderDescription(card.fields.description);
function textToAdf(text2) {
  const paras = text2.replace(/\r\n?/g, "\n").split(/\n[ \t]*\n\s*/).map((p) => p.replace(/^\n+|\s+$/g, "")).filter((p) => p.trim());
  if (!paras.length) return null;
  return {
    version: 1,
    type: "doc",
    content: paras.map((p) => ({
      type: "paragraph",
      content: p.split("\n").flatMap((line, i) => [...i ? [{ type: "hardBreak" }] : [], ...line ? [{ type: "text", text: line }] : []])
    }))
  };
}
function editValue(editor, input) {
  const known = (id) => {
    if (editor.kind === "text" || editor.kind === "number" || !editor.options.some((o) => o.id === id)) throw new Error(`"${id}" isn't one of this field's options.`);
    return { id };
  };
  switch (editor.kind) {
    case "select":
      return input === null || input === "" ? null : known(String(input));
    case "multi":
      return (Array.isArray(input) ? input : []).map(known);
    case "text": {
      const text2 = String(input ?? "");
      return editor.adf ? textToAdf(text2) : text2.trim() || null;
    }
    case "number": {
      const text2 = String(input ?? "").trim();
      if (!text2) return null;
      if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text2)) throw new Error(`"${text2}" isn't a number.`);
      return Number(text2);
    }
  }
}
var renderDate = (v) => {
  const s = renderGeneric(v);
  return /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(s) ? s.slice(0, 10) + " " + s.slice(11, 16) : s;
};
function parseComments(v) {
  const list = typeof v === "object" && v !== null ? v.comments : void 0;
  if (!Array.isArray(list)) return [];
  return list.filter((c) => typeof c === "object" && c !== null).map((c) => ({ author: renderGeneric(c.author) || "Unknown", created: renderDate(c.created), body: renderDescription(c.body) }));
}
var plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
function renderDev(dev) {
  if (!dev) return "";
  const first = dev.prs ? plural(dev.prs, "PR") + (dev.prState ? ` ${dev.prState.toLowerCase()}` : "") : dev.branches ? plural(dev.branches, "branch", "branches") : "";
  const parts2 = [first, dev.commits ? plural(dev.commits, "commit") : ""].filter(Boolean);
  return parts2.length ? `\u2442 ${parts2.join(" \xB7 ")}` : "";
}
function mayHaveDev(card) {
  const v = card.fields.customfield_10000;
  if (typeof v === "string") return v.trim() !== "{}" && v.trim() !== "";
  if (typeof v === "object" && v !== null) return Object.keys(v).length > 0;
  return true;
}
var generic = (jiraField, label2) => ({ jiraField, label: label2, render: renderGeneric });
var FIELDS = {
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
  } }
};
var commentsOf = (card) => parseComments(card.fields.comment);
var KNOWN_FIELDS = Object.keys(FIELDS);
var def = (id) => Object.hasOwn(FIELDS, id) ? FIELDS[id] : generic(id, id);
var label = (id, names) => Object.hasOwn(names, id) ? names[id] : def(id).label;
var jiraFields = (card) => [.../* @__PURE__ */ new Set([...card.map((id) => def(id).jiraField), "status"])];
function filterValues(id, card) {
  const raw = card.fields[def(id).jiraField];
  const values = Array.isArray(raw) ? raw.map(renderGeneric).filter(Boolean) : [renderField(id, card)].filter(Boolean);
  return values.length ? values : ["None"];
}
function renderField(id, card) {
  const d = def(id);
  return d.render(d.jiraField === "key" ? card.key : card.fields[d.jiraField], card);
}

// src/skills.ts
var unquote = (v) => {
  const s = v.trim();
  if (s.length >= 2 && (s[0] === '"' && s.endsWith('"') || s[0] === "'" && s.endsWith("'"))) {
    const inner = s.slice(1, -1);
    return s[0] === '"' ? inner.replace(/\\(["\\])/g, "$1") : inner.replace(/''/g, "'");
  }
  return s;
};
function parseSkill(text2, folderName) {
  const lines = text2.replace(/^\uFEFF/, "").split(/\r?\n/);
  const fields = {};
  if (lines[0]?.trim() === "---") {
    for (let i = 1; i < lines.length && lines[i].trim() !== "---"; i++) {
      const m = /^([A-Za-z_][\w-]*):[ \t]*(.*)$/.exec(lines[i]);
      if (!m) continue;
      const key = m[1];
      const value = m[2].trim();
      if (/^[>|][+-]?$/.test(value)) {
        const block = [];
        while (i + 1 < lines.length && (/^[ \t]/.test(lines[i + 1]) || lines[i + 1].trim() === "") && lines[i + 1].trim() !== "---") block.push(lines[++i].trim());
        fields[key] = block.filter(Boolean).join(" ");
      } else {
        fields[key] = unquote(value);
      }
    }
  }
  return { name: fields.name || folderName, description: fields.description ?? "" };
}
var skillsSection = (skills) => skills.length === 0 ? "" : ["Use these skills for this task:", ...skills.map((s) => `- ${s.name}: ${s.path}`)].join("\n");
function defaultSelection(skills, names) {
  const wanted = new Set(names);
  const picked = /* @__PURE__ */ new Set();
  for (const s of skills) {
    if (!wanted.has(s.name)) continue;
    if (s.group === "global" && skills.some((o) => o.group === "local" && o.name === s.name)) continue;
    picked.add(s.path);
  }
  return picked;
}
async function findSkills(roots, fs) {
  const found = await Promise.all(roots.map(async (root) => {
    let names;
    try {
      names = await fs.list(root.dir);
    } catch {
      return [];
    }
    const dir = root.dir.replace(/(.)\/+$/, "$1");
    const files = names.filter((n) => !n.startsWith(".")).map((n) => ({ folder: n, file: `${dir}/${n}/SKILL.md` }));
    const texts = await Promise.all(files.map((f) => fs.read(f.file).catch(() => null)));
    return files.flatMap((f, i) => texts[i] === null || texts[i] === void 0 ? [] : [{ ...f, text: texts[i], group: root.group }]);
  }));
  const all = found.flat();
  const real = all.length ? await fs.resolve(all.map((f) => f.file)) : [];
  const seen = /* @__PURE__ */ new Set();
  const skills = [];
  all.forEach((f, i) => {
    const path = real[i] || f.file;
    if (seen.has(path)) return;
    seen.add(path);
    skills.push({ ...parseSkill(f.text, f.folder), path, group: f.group });
  });
  const byName = (a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  return [...skills.filter((s) => s.group === "global").sort(byName), ...skills.filter((s) => s.group === "local").sort(byName)];
}

// src/agent.ts
var HEADER_FIELDS = /* @__PURE__ */ new Set(["key", "summary"]);
function buildTask(card, site, context, prompt, extra, skills = [], names = {}) {
  const parts2 = [prompt.trim(), skillsSection(skills)];
  let group = [`Jira issue ${card.key}: ${renderField("summary", card)}`, `Link: ${site}/browse/${card.key}`];
  const flush = () => {
    if (group.length > 0) parts2.push(group.join("\n"));
    group = [];
  };
  for (const id of context) {
    if (HEADER_FIELDS.has(id)) continue;
    if (id === "description") {
      const description = descriptionOf(card).trim();
      if (description) {
        flush();
        parts2.push(`Description:
${description}`);
      }
    } else if (id === "comment") {
      const comments = commentsOf(card).map((c) => `- ${c.author} (${c.created}): ${c.body}`);
      if (comments.length > 0) {
        flush();
        parts2.push(`Comments:
${comments.join("\n")}`);
      }
    } else {
      const value = renderField(id, card);
      if (value) group.push(`${label(id, names)}: ${value}`);
    }
  }
  flush();
  parts2.push(extra.trim());
  return parts2.filter(Boolean).join("\n\n");
}
var URGENCY = [null, "idle", "working", "done", "blocked"];
var text = (v) => typeof v === "string" ? v : "";
var object = (v) => typeof v === "object" && v !== null ? v : {};
function trackAgents(terminals2, site) {
  const found = /* @__PURE__ */ new Map();
  for (const raw of terminals2) {
    const t = object(raw);
    const labels = object(t.labels);
    const key = labels["herdr-jira.issue"];
    if (t.state !== "live" || typeof key !== "string" || !key || labels["herdr-jira.site"] !== site || typeof t.address !== "string") continue;
    const status = URGENCY.find((s) => s !== null && s === t.status) ?? null;
    if (object(t.program).shell === true && status === null) continue;
    const program = text(object(t.program).name) || text(t.agent);
    const seen = found.get(key);
    if (!seen || URGENCY.indexOf(status) > URGENCY.indexOf(seen.status)) found.set(key, { address: t.address, status, program });
  }
  return found;
}
var newId = (prefix) => prefix + Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
var trimSlash = (p) => p.replace(/(.)\/+$/, "$1");
function spaceFor(spaces2, panes2, folder) {
  const want = trimSlash(folder);
  for (const p of panes2) {
    if (p.terminal === null || p.cwd === null || trimSlash(p.cwd) !== want) continue;
    const space = spaces2.find((s) => s.machine === null && s.tabs.some((t) => t.id === p.tab));
    if (space) return space.id;
  }
  return void 0;
}
function splitCommand(line) {
  const argv = [];
  let cur = "";
  let has = false;
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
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
var joinCommand = (argv) => argv.map((a) => /^[\w\-.,:/=@%+]+$/.test(a) ? a : `"${a.replace(/(["\\])/g, "\\$1")}"`).join(" ");
function wrapper(shell) {
  const name = shell.replace(/.*\//, "");
  if (["sh", "bash", "zsh", "dash", "ksh"].includes(name)) return [shell, "-ic", '"$@"; exec "$0" -i', shell];
  if (name === "fish") return [shell, "-ic", "and $argv; set -l f (status fish-path); exec $f -i"];
  return ["/bin/sh", "-c", '"$@"; exec "$0" -i', shell];
}
var launchArgs = (l) => [
  "run",
  "--json",
  "--bg",
  "--keep",
  "--no-parent",
  "--cwd",
  l.folder,
  "--label",
  `herdr.space=${l.spaceId}`,
  "--label",
  `herdr.tab=${l.tabId}`,
  "--label",
  `herdr-jira.issue=${l.key}`,
  "--label",
  `herdr-jira.site=${l.site}`,
  "--",
  ...wrapper(l.shell),
  ...l.command,
  l.task
];

// src/theme.ts
import { theme as herdrTheme } from "herdr";
var THEME_COLORS = [
  "background",
  "canvas",
  "chrome",
  "surface",
  "popover",
  "raised",
  "hover",
  "selected",
  "border",
  "input",
  "foreground",
  "muted",
  "dim",
  "accent",
  "accent_foreground",
  "solid",
  "solid_foreground",
  "selection",
  "working",
  "blocked",
  "done",
  "idle",
  "unknown",
  "ansi0",
  "ansi1",
  "ansi2",
  "ansi3",
  "ansi4",
  "ansi5",
  "ansi6",
  "ansi7",
  "ansi8",
  "ansi9",
  "ansi10",
  "ansi11",
  "ansi12",
  "ansi13",
  "ansi14",
  "ansi15"
];
var theme = () => herdrTheme();

// src/config.ts
import { appHome, exec, home, readTextFile, writeTextFile } from "herdr";
var DEFAULT_CONFIG = {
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
  agent: { command: ["pi"], prompt: "", folder: "~", context: ["issuetype", "status", "priority", "labels", "description", "comment"], skills: { global: ["~/.claude/skills", "~/.agents/skills"], local: [".claude/skills", ".agents/skills"], default: [] } }
};
var ConfigError = class extends Error {
};
var expand = (path) => path === "~" ? home() : path.startsWith("~/") ? home() + path.slice(1) : path;
function parseJson(text2, source) {
  let raw;
  try {
    raw = JSON.parse(text2);
  } catch (e) {
    throw new ConfigError(`${source}: invalid JSON (${e.message})`);
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new ConfigError(`${source}: expected a JSON object`);
  return raw;
}
function parseConfig(text2, source) {
  if (text2 === null) return DEFAULT_CONFIG;
  const raw = parseJson(text2, source);
  const unknown = Object.keys(raw).filter((k) => !Object.hasOwn(DEFAULT_CONFIG, k));
  if (unknown.length) throw new ConfigError(`${source}: unknown key "${unknown[0]}" (expected credentials, boards, card, detail, detailShowEmpty, detailEditable, detailWidth, filters, names, colors, agent)`);
  const credentials = raw.credentials ?? DEFAULT_CONFIG.credentials;
  if (typeof credentials !== "string" || !credentials) throw new ConfigError(`${source}: "credentials" must be a file path`);
  const boards = raw.boards ?? DEFAULT_CONFIG.boards;
  if (!Array.isArray(boards) || !boards.every((b) => Number.isInteger(b) && b > 0)) throw new ConfigError(`${source}: "boards" must be an array of board ids (positive integers)`);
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
  return { credentials, boards, card, detail, detailShowEmpty, detailEditable, detailWidth, filters, names, colors: parseColors(raw.colors, source), agent: parseAgent(raw.agent, source) };
}
function parseColor(v, key, source) {
  if (typeof v === "string" && (v === "none" || THEME_COLORS.includes(v) || /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v))) return v;
  throw new ConfigError(`${source}: "${key}" must be a Herdr theme color name (such as accent or ansi2), "#rrggbb", "#rrggbbaa", or "none"`);
}
function parseColors(raw, source) {
  const d = DEFAULT_CONFIG.colors;
  if (raw === void 0) return d;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new ConfigError(`${source}: "colors" must be an object`);
  const o = raw;
  const unknown = Object.keys(o).filter((k) => !Object.hasOwn(d, k));
  if (unknown.length) throw new ConfigError(`${source}: unknown key "colors.${unknown[0]}" (expected categories, statuses)`);
  const objectOf = (k) => {
    const v = o[k] ?? {};
    if (typeof v !== "object" || v === null || Array.isArray(v)) throw new ConfigError(`${source}: "colors.${k}" must be an object`);
    return v;
  };
  const cats = objectOf("categories");
  const badCat = Object.keys(cats).find((k) => !Object.hasOwn(d.categories, k));
  if (badCat) throw new ConfigError(`${source}: unknown key "colors.categories.${badCat}" (expected new, indeterminate, done)`);
  const categories = { ...d.categories };
  for (const k of Object.keys(cats)) categories[k] = parseColor(cats[k], `colors.categories.${k}`, source);
  const statuses = [];
  const seen = /* @__PURE__ */ new Map();
  for (const [name, v] of Object.entries(objectOf("statuses"))) {
    const first = seen.get(name.toLowerCase());
    if (first !== void 0) throw new ConfigError(`${source}: "colors.statuses.${first}" and "colors.statuses.${name}" name the same status (names are case-insensitive)`);
    seen.set(name.toLowerCase(), name);
    statuses.push([name, parseColor(v, `colors.statuses.${name}`, source)]);
  }
  return { categories, statuses: Object.fromEntries(statuses) };
}
function pickColorSpec(colors, name, category) {
  const lc = name.toLowerCase();
  const byName = Object.entries(colors.statuses).find(([n]) => n.toLowerCase() === lc)?.[1];
  return byName ?? (Object.hasOwn(colors.categories, category) ? colors.categories[category] : colors.categories.new);
}
function parseAgent(raw, source) {
  const d = DEFAULT_CONFIG.agent;
  if (raw === void 0) return d;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new ConfigError(`${source}: "agent" must be an object`);
  const o = raw;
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
  return { command, prompt, folder, context, skills: parseSkills(o.skills, source) };
}
function parseSkills(raw, source) {
  const d = DEFAULT_CONFIG.agent.skills;
  if (raw === void 0) return d;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new ConfigError(`${source}: "agent.skills" must be an object`);
  const o = raw;
  const unknown = Object.keys(o).filter((k) => !Object.hasOwn(d, k));
  if (unknown.length) throw new ConfigError(`${source}: unknown key "agent.skills.${unknown[0]}" (expected global, local, default)`);
  const list = (k, what) => {
    const v = o[k] ?? d[k];
    if (!Array.isArray(v) || !v.every((x) => typeof x === "string" && x)) throw new ConfigError(`${source}: "agent.skills.${k}" must be an array of ${what}`);
    return v;
  };
  return { global: list("global", "folders"), local: list("local", "folders relative to the chosen one"), default: list("default", "skill names") };
}
async function locateConfig() {
  const dev = appHome() + "/mods/jira/dev.json";
  const devText = await readTextFile(dev);
  if (devText !== null) return { path: dev, text: devText };
  const path = home() + "/.config/herdr-jira/config.json";
  return { path, text: await readTextFile(path) };
}
async function loadConfig() {
  const { path, text: text2 } = await locateConfig();
  return { config: parseConfig(text2, path), path, text: text2 };
}
var serializeConfig = (c) => JSON.stringify({ credentials: c.credentials, boards: c.boards, card: c.card, detail: c.detail, detailShowEmpty: c.detailShowEmpty, detailEditable: c.detailEditable, detailWidth: c.detailWidth, filters: c.filters, names: c.names, colors: c.colors, agent: c.agent }, null, 2) + "\n";
async function saveConfig(loaded, next) {
  const text2 = serializeConfig(parseConfig(serializeConfig(next), loaded.path));
  try {
    const made = await exec("mkdir", ["-p", loaded.path.slice(0, loaded.path.lastIndexOf("/"))]);
    if (made.code !== 0) throw new Error(made.stderr.trim() || `mkdir exited ${made.code}`);
    await writeTextFile(loaded.path, text2, loaded.text);
  } catch (e) {
    throw new ConfigError(`can't write ${loaded.path} (${e.message}); if it changed on disk, reopen settings`);
  }
}
async function loadCredentials(config) {
  const path = expand(config.credentials);
  const text2 = await readTextFile(path);
  if (text2 === null) throw new ConfigError(`credentials file not found: ${path} (see Install in the herdr-jira README)`);
  const raw = parseJson(text2, path);
  const field = (k) => {
    const v = raw[k];
    if (typeof v !== "string" || !v) throw new ConfigError(`${path}: "${k}" must be a non-empty string`);
    return v;
  };
  return { site: field("site").replace(/\/$/, ""), email: field("email"), token: field("token"), project: field("project") };
}

// src/jira.ts
import { exec as exec2, writeTextFile as writeTextFile2, readTextFile as readTextFile2 } from "herdr";
var JiraError = class extends Error {
};
var count = (v) => typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
var str = (v) => typeof v === "string" ? v : "";
var obj = (v) => typeof v === "object" && v !== null && !Array.isArray(v) ? v : {};
var prState = (v) => v === "OPEN" || v === "MERGED" || v === "DECLINED" ? v : null;
function parseDevSummary(json) {
  const s = obj(obj(json).summary);
  const instances = /* @__PURE__ */ new Set();
  for (const k of ["pullrequest", "branch", "repository"]) for (const [name, v] of Object.entries(obj(obj(s[k]).byInstanceType))) if (count(obj(v).count)) instances.add(name);
  const pr = obj(s.pullrequest).overall;
  const prs = count(obj(pr).count);
  return { prs, prState: prs ? prState(obj(pr).state) : null, branches: count(obj(obj(s.branch).overall).count), commits: count(obj(obj(s.repository).overall).count), instances: [...instances] };
}
function parseDevDetail(json) {
  const out = { pullRequests: [], branches: [] };
  const detail = obj(json).detail;
  for (const d of Array.isArray(detail) ? detail : []) {
    for (const p of Array.isArray(obj(d).pullRequests) ? obj(d).pullRequests : []) {
      out.pullRequests.push({ title: str(obj(p).name) || str(obj(p).id), status: prState(obj(p).status), source: str(obj(obj(p).source).branch), destination: str(obj(obj(p).destination).branch), url: str(obj(p).url), repo: str(obj(p).repositoryName) });
    }
    for (const b of Array.isArray(obj(d).branches) ? obj(d).branches : []) {
      out.branches.push({ name: str(obj(b).name), repo: str(obj(obj(b).repository).name), url: str(obj(b).url) || str(obj(obj(b).repository).url) });
    }
  }
  return out;
}
function parseEditMeta(json, ids) {
  const fields = obj(obj(json).fields);
  const editors = /* @__PURE__ */ new Map();
  for (const id of ids) {
    if (!Object.hasOwn(fields, id)) continue;
    const f = obj(fields[id]);
    if (Array.isArray(f.operations) && !f.operations.includes("set")) continue;
    const schema = obj(f.schema);
    const options = (Array.isArray(f.allowedValues) ? f.allowedValues : []).map((v) => ({ id: str(obj(v).id), value: str(obj(v).value) })).filter((o) => o.id && o.value);
    if (schema.type === "option") editors.set(id, { kind: "select", options });
    else if (schema.type === "array" && schema.items === "option") editors.set(id, { kind: "multi", options });
    else if (schema.type === "string") editors.set(id, { kind: "text", adf: str(schema.custom).endsWith(":textarea") || schema.system === "description" || schema.system === "environment" });
    else if (schema.type === "number") editors.set(id, { kind: "number" });
  }
  return editors;
}
var PAGE = 100;
var JiraClient = class {
  constructor(creds) {
    this.creds = creds;
  }
  creds;
  authArgs = null;
  // curl config file (mode 600, in the 0700 runtime dir) holding the credentials; null if Herdr won't write it.
  async prepareAuth() {
    const { email, token } = this.creds;
    const basic = ["-u", `${email}:${token}`];
    try {
      const uid = (await exec2("id", ["-u"])).stdout.trim();
      const dir = `/run/user/${uid}/herdr-jira`;
      const made = await exec2("mkdir", ["-p", "-m", "700", dir]);
      if (made.code !== 0) return basic;
      const file = `${dir}/curl-auth.conf`;
      const esc = (s) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      await writeTextFile2(file, `user = "${esc(`${email}:${token}`)}"
`, await readTextFile2(file));
      await exec2("chmod", ["600", file]);
      return ["-K", file];
    } catch {
      return basic;
    }
  }
  async request(method, path, query = {}, body) {
    this.authArgs ??= this.prepareAuth();
    const auth = await this.authArgs;
    const qs = Object.entries(query).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
    const url = this.creds.site + path + (qs ? "?" + qs : "");
    const args = ["-sS", ...auth, "-X", method, "-H", "Accept: application/json", "-w", "\n%{http_code}"];
    if (body !== void 0) args.push("-H", "Content-Type: application/json", "--data-binary", JSON.stringify(body));
    const r = await exec2("curl", [...args, url]);
    if (r.code !== 0) throw new JiraError(`curl failed (${r.code}): ${r.stderr.trim() || "no output"}`);
    const nl = r.stdout.lastIndexOf("\n");
    const status = Number(r.stdout.slice(nl + 1));
    const text2 = r.stdout.slice(0, nl);
    let json;
    try {
      json = text2 ? JSON.parse(text2) : void 0;
    } catch {
      json = void 0;
    }
    if (status < 200 || status >= 300) {
      const msgs = [...json?.errorMessages ?? [], ...Object.values(json?.errors ?? {})];
      throw new JiraError(`Jira ${status} for ${method} ${path}: ${msgs.join("; ") || text2.trim() || "no details"}`);
    }
    return json;
  }
  async pages(path, query, pick) {
    const out = [];
    for (let startAt = 0; ; ) {
      const page = await this.request("GET", path, { ...query, startAt: String(startAt), maxResults: String(PAGE) });
      const items = pick(page);
      out.push(...items);
      startAt += items.length;
      if (!items.length || page.isLast === true || typeof page.total === "number" && startAt >= page.total) return out;
    }
  }
  toBoard(b) {
    const type = b.type === "scrum" || b.type === "kanban" ? b.type : "simple";
    return { id: b.id, name: String(b.name), type };
  }
  async listBoards(project) {
    const raw = await this.pages("/rest/agile/1.0/board", { projectKeyOrId: project }, (p) => p.values ?? []);
    return raw.map((b) => this.toBoard(b));
  }
  // Name and type come with the configuration, so a configured board id needs no list call.
  async boardConfiguration(id) {
    const c = await this.request("GET", `/rest/agile/1.0/board/${id}/configuration`);
    const columns = (c.columnConfig?.columns ?? []).map((col) => ({ name: String(col.name), statusIds: (col.statuses ?? []).map((s) => String(s.id)) }));
    return { board: this.toBoard(c), columns };
  }
  // Every status of the site by id; the board configuration lists ids only.
  async statuses() {
    const raw = await this.request("GET", "/rest/api/3/status");
    return new Map(raw.map((s) => [String(s.id), { name: String(s.name), category: String(s.statusCategory?.key ?? "new") }]));
  }
  async sprints(boardId) {
    const raw = await this.pages(`/rest/agile/1.0/board/${boardId}/sprint`, { state: "active,future" }, (p) => p.values ?? []);
    return raw.map((s) => ({ id: s.id, name: String(s.name), state: String(s.state) }));
  }
  // A scrum board shows the union of the picked sprints' issues (deduped by key,
  // first wins); a kanban/simple board has no sprints, so `sprints` is empty.
  async issues(board, sprints, fields) {
    const paths = sprints.length ? sprints.map((s) => `/rest/agile/1.0/sprint/${s.id}/issue`) : [`/rest/agile/1.0/board/${board.id}/issue`];
    const lists = await Promise.all(paths.map((path) => this.pages(path, { fields: fields.join(",") }, (p) => p.issues ?? [])));
    const seen = /* @__PURE__ */ new Set();
    return lists.flat().filter((i) => !seen.has(i.key) && !!seen.add(i.key)).map((i) => this.toCard(i));
  }
  toCard(i) {
    return { id: String(i.id ?? ""), key: String(i.key), statusId: String(i.fields?.status?.id ?? ""), fields: i.fields ?? {} };
  }
  async issue(key, fields) {
    return this.toCard(await this.request("GET", `/rest/api/3/issue/${encodeURIComponent(key)}`, { fields: fields.join(",") }));
  }
  // Jira's undocumented dev-status endpoints (the Development panel); they take the numeric issue id.
  async devSummary(issueId) {
    return parseDevSummary(await this.request("GET", "/rest/dev-status/latest/issue/summary", { issueId }));
  }
  // Pull requests and branches from each instance in `instances`, one call per instance and data type.
  async devDetail(issueId, instances) {
    const calls = instances.flatMap((applicationType) => ["pullrequest", "branch"].map((dataType) => this.request("GET", "/rest/dev-status/latest/issue/detail", { issueId, applicationType, dataType }).then(parseDevDetail)));
    const parts2 = await Promise.all(calls);
    return { pullRequests: parts2.flatMap((p) => p.pullRequests), branches: parts2.flatMap((p) => p.branches) };
  }
  async transitions(key) {
    const r = await this.request("GET", `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`);
    return (r.transitions ?? []).map((t) => ({ id: String(t.id), name: String(t.name), toId: String(t.to?.id ?? "") }));
  }
  async transition(key, transitionId) {
    await this.request("POST", `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`, {}, { transition: { id: transitionId } });
  }
  async addComment(key, body) {
    await this.request("POST", `/rest/api/3/issue/${encodeURIComponent(key)}/comment`, {}, { body });
  }
  // How each of `ids` can be edited on this issue; fields missing from the edit screen (or not editable by the user) are absent.
  async editMeta(key, ids) {
    return parseEditMeta(await this.request("GET", `/rest/api/3/issue/${encodeURIComponent(key)}/editmeta`), ids);
  }
  // Jira answers 204 with no body.
  async editIssue(key, edit) {
    await this.request("PUT", `/rest/api/3/issue/${encodeURIComponent(key)}`, {}, edit);
  }
  // People who can be assigned `key`; `query` filters by name or email.
  async assignableUsers(key, query) {
    const r = await this.request("GET", "/rest/api/3/user/assignable/search", { issueKey: key, query, maxResults: "50" });
    return (Array.isArray(r) ? r : []).map((u) => ({ accountId: String(u.accountId), displayName: String(u.displayName ?? u.accountId) }));
  }
  // The assignee endpoint needs only the Assign Issues permission; null unassigns. Jira answers 204.
  async assign(key, accountId) {
    await this.request("PUT", `/rest/api/3/issue/${encodeURIComponent(key)}/assignee`, {}, { accountId });
  }
  // Auth mode actually in use, for diagnostics.
  async authMode() {
    this.authArgs ??= this.prepareAuth();
    return (await this.authArgs)[0] === "-K" ? "curl-config" : "argv";
  }
};

// src/update.ts
import { appHome as appHome2, exec as exec3 } from "herdr";

// package.json
var version = "0.0.4";

// src/update.ts
var VERSION = version;
var REPO = "noahhhx/herdr-jira";
var CACHE_KEY = "jira.latestRelease";
var CACHE_MS = 6 * 3600 * 1e3;
var FAILURE_MS = 10 * 60 * 1e3;
function parts(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
function newer(latest, current) {
  const a = parts(latest);
  const b = parts(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}
async function latestVersion() {
  const now = Date.now();
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null");
    if (c && typeof c === "object") {
      const { at, tag: tag2 } = c;
      if (typeof at === "number" && now - at < (tag2 ? CACHE_MS : FAILURE_MS) && now >= at) return typeof tag2 === "string" ? tag2 : null;
    }
  } catch {
  }
  let tag = null;
  try {
    const r = await exec3("curl", ["-sS", "-o", "/dev/null", "--max-time", "10", "-w", "%{redirect_url}", `https://github.com/${REPO}/releases/latest`]);
    const t = r.code === 0 ? /\/releases\/tag\/([^/?#]+)$/.exec(r.stdout.trim())?.[1] : void 0;
    if (t && parts(t)) tag = t;
  } catch {
  }
  localStorage.setItem(CACHE_KEY, JSON.stringify({ at: now, tag }));
  return tag;
}
async function install(tag) {
  if (!parts(tag)) throw new Error(`"${tag}" is not a release tag`);
  const dir = appHome2() + "/mods/jira";
  const temps = [];
  try {
    const staged = [];
    for (const name of ["mod.json", "main.js"]) {
      const made = await exec3("mktemp", [`${dir}/.${name}.XXXXXX`]);
      const tmp = made.stdout.trim();
      if (made.code !== 0 || !tmp) throw new Error(`couldn't create a temporary file in ${dir}: ${made.stderr.trim()}`);
      temps.push(tmp);
      await exec3("chmod", ["644", tmp]);
      const got = await exec3("curl", ["-fsSL", "--max-time", "60", "-o", tmp, `https://raw.githubusercontent.com/${REPO}/${tag}/mods/jira/${name}`]);
      if (got.code !== 0) throw new Error(`downloading ${name} at ${tag} failed: ${got.stderr.trim() || `curl exited ${got.code}`}`);
      const size = await exec3("test", ["-s", tmp]);
      if (size.code !== 0) throw new Error(`${name} at ${tag} downloaded empty`);
      if (name === "mod.json") {
        const text2 = await exec3("cat", [tmp]);
        try {
          JSON.parse(text2.stdout);
        } catch {
          throw new Error(`mod.json at ${tag} is not valid JSON`);
        }
      }
      staged.push([tmp, `${dir}/${name}`]);
    }
    for (const [tmp, dest] of staged) {
      const moved = await exec3("mv", ["-f", tmp, dest]);
      if (moved.code !== 0) throw new Error(`couldn't replace ${dest}: ${moved.stderr.trim()}`);
    }
  } catch (e) {
    if (temps.length) await exec3("rm", ["-f", ...temps]).catch(() => void 0);
    throw e instanceof Error ? e : new Error(String(e));
  }
}

// src/main.ts
var LISTS = [
  ["card", "Card fields", "Fields on each card, top to bottom."],
  ["detail", "Detail fields", "Rows in the issue detail view."],
  ["filters", "Board filters", "Fields you can filter the board by."],
  ["context", "Agent context", "Fields of the issue put in the task sent to an agent, in this order. The dialog can untick them per task."]
];
var ISSUES_URL = "https://github.com/noahhhx/herdr-jira/issues/new/choose";
var CLICK_SLOP = 4;
var DEV_CONCURRENCY = 4;
var sameArgv = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
var CONTEXT_FIELDS = KNOWN_FIELDS.filter((id) => id !== "key" && id !== "summary" && id !== "development");
var RECENT_FOLDERS = 5;
var HEADER_FIELDS2 = /* @__PURE__ */ new Set(["key", "summary", "issuetype", "status"]);
var FOOTER_FIELDS = /* @__PURE__ */ new Set(["created", "updated"]);
var PERSON_FIELDS = /* @__PURE__ */ new Set(["assignee", "reporter"]);
var LONG_FIELDS = /* @__PURE__ */ new Set(["description", "comment", "development"]);
var EDITABLE_FIELDS = /* @__PURE__ */ new Set(["labels", "description", "comment"]);
var OWN_EDITORS = /* @__PURE__ */ new Set([...EDITABLE_FIELDS, ...HEADER_FIELDS2, ...FOOTER_FIELDS, ...PERSON_FIELDS, "development"]);
var PRIORITY_TONE = { Highest: "blocked", High: "blocked", Medium: "working", Low: "accent", Lowest: "accent" };
var tint = (c, alpha) => `${c.slice(0, 7)}${Math.round(alpha * 255).toString(16).padStart(2, "0")}`;
var initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
var statusOf = (statuses, card) => {
  const known = statuses.get(card.statusId);
  if (known) return known;
  const status = card.fields.status;
  return { name: status?.name ?? "", category: status?.statusCategory?.key ?? "new" };
};
var resolveColor = (colors, status) => {
  const spec = pickColorSpec(colors, status.name, status.category);
  return spec === "none" ? null : spec.startsWith("#") ? spec : theme()[spec];
};
var caption = (text2) => div().text_size(11).font_semibold().text_color(theme().dim).child(text2.toUpperCase());
var escapeHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
var paragraphs = (id, text2) => div().w_full().min_w_0().text_color(theme().foreground).line_height(1.6).child(TextView.html(`text-${id}`, text2.split(/\n{2,}/).map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`).join("")).selectable(true));
var avatar = (name, size) => {
  const t = theme();
  const hue = t[`ansi${1 + [...name].reduce((h, c) => Math.imul(h, 31) + c.charCodeAt(0) >>> 0, 7) % 6}`];
  return div().size(size).flex_none().rounded_full().flex().items_center().justify_center().text_size(Math.round(size * 0.42)).font_semibold().bg(tint(hue, 0.28)).text_color(t.foreground).child(initials(name));
};
var statusColor = (status) => {
  const t = theme();
  return status === null ? t.unknown : t[status];
};
var focusAgent = (a) => run("agent.focus", { terminal: a.address });
var labelsOf = (card) => Array.isArray(card.fields.labels) ? card.fields.labels.filter((l) => typeof l === "string") : [];
var editingField = (d) => typeof d.editing === "object" && d.editing ? d.editing.field : null;
var optionIds = (v) => (Array.isArray(v) ? v : [v]).flatMap((o) => typeof o === "object" && o !== null && typeof o.id === "string" ? [o.id] : []);
var messageOf = (e) => e instanceof Error ? e.message : String(e);
var chip = (id, label2, active, onClick) => {
  const t = theme();
  return div().id(id).px(8).py(3).rounded(6).cursor_pointer().flex_none().bg(active ? t.selected : t.raised).text_color(active ? t.foreground : t.muted).hover((h) => h.bg(t.hover)).on_click((_, cx) => onClick(cx)).child(label2);
};
var rememberedIds = (key) => (localStorage.getItem(key) ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0);
var remembered = (key) => {
  const n = Number(localStorage.getItem(key));
  return Number.isInteger(n) && n > 0 ? n : null;
};
var Jira = class extends View {
  state = { kind: "loading", what: "Loading\u2026" };
  config = null;
  upd = { kind: "current" };
  settings = null;
  // null = board view
  settingsGen = 0;
  // bumped by every open/close; async work from an older panel is dropped
  openSections = /* @__PURE__ */ new Set();
  // titles of the expanded settings cards; the rest show only their header
  snapshot = null;
  // the file the draft was read from
  credsInput;
  // retained text state: created in init, never in render
  fieldInput;
  client = null;
  filter = /* @__PURE__ */ new Map();
  // filter field id -> selected values; kept across board, sprint and reload
  gen = 0;
  // bumped by every load; a result from an older one is dropped
  drag = null;
  // a card being dragged, the column under the pointer, the pointer in the root; `press` tells a click from a drag
  scroll = /* @__PURE__ */ new Map();
  // each column's script-owned scroll, in layout px
  scrollGrab = null;
  barShown = /* @__PURE__ */ new Set();
  // columns whose scrollbar is showing
  barHide = /* @__PURE__ */ new Map();
  // each column's pending hide
  overlay = null;
  // the issue, the send dialog or the card menu over the board; opening one replaces the other
  get detail() {
    return this.overlay?.kind === "detail" ? this.overlay : null;
  }
  get send() {
    return this.overlay?.kind === "send" ? this.overlay : null;
  }
  get menu() {
    return this.overlay?.kind === "menu" ? this.overlay : null;
  }
  // `at` stays null until the root, which the pointer is measured against, sees the press
  detailGen = 0;
  pressInDetail = false;
  // set by the issue panel's press handler, which runs before the backdrop's
  // Presses reach the board even under an overlay, and stopping one there would cancel a text selection in the overlay.
  keepPressOffCard = (_, cx) => {
    if (!this.overlay) cx.stop_propagation();
  };
  devSummaries = /* @__PURE__ */ new Map();
  // issue id -> its development summary, kept across board refreshes until a reload
  devQueue = [];
  // cards waiting for a summary
  devPending = /* @__PURE__ */ new Set();
  // ids queued or in flight
  devWorkers = 0;
  devEpoch = 0;
  // bumped by every reload; a summary fetched before it is dropped
  detailFocus;
  // so Esc reaches the overlay
  commentInput;
  // the overlay's retained text state: created in init, never in render
  descriptionInput;
  labelInput;
  valueInput;
  // the editor of a text or number field (a multi-line text field uses valueArea)
  valueArea;
  assigneeInput;
  // the assignee picker's search box
  pickerGen = 0;
  commandInput;
  // the settings panel's agent fields: retained, created in init
  promptInput;
  agentFolderInput;
  menuFocus;
  // so Esc reaches the menu
  sendGen = 0;
  skillsGen = 0;
  // bumped by every skill scan; a result from an older one is dropped
  scanned = null;
  // the folder the dialog's skills were last scanned for
  sendFocus;
  folderInput;
  extraInput;
  agents = [];
  // the programs Herdr can start as agents; refreshed when the dialog opens
  shell = null;
  // the user's login shell, which runs the agent
  site = "";
  // remembered board/sprint are per site, so the fake doesn't inherit real board ids
  lastBoard = () => `jira.board@${this.site}`;
  lastSprint = () => `jira.sprint@${this.site}`;
  lastFolder = () => `jira.agentFolder@${this.site}`;
  recentFolders = () => `jira.agentFolders@${this.site}`;
  init(_props, cx) {
    this.detailFocus = cx.focus_handle();
    this.sendFocus = cx.focus_handle();
    this.menuFocus = cx.focus_handle();
    this.folderInput = InputState.new({ placeholder: "/path/to/project" });
    this.folderInput.on("change", (_, cx2) => this.scanSkills(cx2));
    this.extraInput = TextareaState.new({ placeholder: "Anything the agent should know or do beyond the issue\u2026", rows: 3 });
    this.commentInput = TextareaState.new({ placeholder: "Add a comment\u2026", rows: 3 });
    this.descriptionInput = TextareaState.new({ placeholder: "Describe the issue\u2026", rows: 8 });
    this.valueInput = InputState.new({ placeholder: "" });
    this.valueInput.on("submit", (_, cx2) => this.saveField(cx2));
    this.valueArea = TextareaState.new({ placeholder: "", rows: 5 });
    this.labelInput = InputState.new({ placeholder: "add label" });
    this.labelInput.on("submit", (_, cx2) => this.addLabel(cx2));
    this.assigneeInput = InputState.new({ placeholder: "Search people (Enter asks Jira)" });
    this.assigneeInput.on("change", (_, cx2) => cx2.notify());
    this.assigneeInput.on("submit", (_, cx2) => this.searchAssignees(cx2));
    this.credsInput = InputState.new({ placeholder: DEFAULT_CONFIG.credentials });
    const fieldInput = () => InputState.new({ placeholder: "customfield_10016" });
    this.fieldInput = { card: fieldInput(), detail: fieldInput(), filters: fieldInput(), context: fieldInput() };
    this.commandInput = InputState.new({ placeholder: "pi" });
    this.commandInput.on("change", (_, cx2) => cx2.notify());
    this.promptInput = TextareaState.new({ placeholder: "Sent before the issue in every task", rows: 4 });
    this.agentFolderInput = InputState.new({ placeholder: "~" });
    this.reload(cx);
    if (!checking()) {
      this.checkUpdate(cx);
      cx.timer.every(6 * 3600 * 1e3, (acx) => this.checkUpdate(acx));
    }
    cx.spawn(async (cx2) => {
      for (; ; ) {
        const raw = await nextCommand();
        const [cmd, key, dir] = raw.split(/[\s:]+/);
        const toggle = /^filter[\s:]+([^\s:]+)[\s:]+(.+)$/.exec(raw);
        const set = /^set[\s:]+([^\s:]+)[\s:]+(.*)$/.exec(raw);
        if (cmd === "reload") this.reload(cx2);
        else if (cmd === "update") this.runUpdate(cx2);
        else if (toggle) this.toggleFilter(cx2, toggle[1], toggle[2]);
        else if (cmd === "filter") this.filter = /* @__PURE__ */ new Map();
        else if (cmd === "sprint" && key) {
          const sp = this.ready()?.sprints.find((p) => p.id === Number(key));
          if (sp) this.toggleSprint(cx2, sp);
        } else if (set) this.setFieldFromText(cx2, set[1], set[2].trim());
        else if (cmd === "edit" && key) this.editField(cx2, key);
        else if (cmd === "settings") this.openSettings(cx2);
        else if (cmd === "open" && key) this.openDetail(cx2, key);
        else if (cmd === "send" && key) dir === "now" ? this.sendNow(cx2, key) : this.openSend(cx2, key);
        else if (cmd === "move" && key && (dir === "next" || dir === "prev")) this.moveBy(cx2, key, dir === "next" ? 1 : -1);
        cx2.notify();
      }
    });
  }
  // Ask GitHub for the newest release; announce it once per tag.
  checkUpdate(cx) {
    cx.spawn(async (cx2) => {
      const tag = await latestVersion();
      if (!tag || !newer(tag, VERSION) || this.upd.kind === "installing") return;
      this.upd = { kind: "available", tag };
      cx2.notify();
      if (localStorage.getItem("jira.updateNotified") !== tag) {
        localStorage.setItem("jira.updateNotified", tag);
        notify({ title: `herdr-jira ${tag} is available`, body: `You have v${VERSION}. Click to update.`, level: "info", action: { name: "jira.update" } });
      }
    });
  }
  runUpdate(cx) {
    const u = this.upd;
    if (u.kind !== "available" && u.kind !== "failed") return;
    const tag = u.tag;
    this.upd = { kind: "installing", tag };
    cx.notify();
    cx.spawn(async (cx2) => {
      try {
        await install(tag);
        notify({ title: `herdr-jira updated to ${tag}`, body: "Herdr reloads the mod now.", level: "success" });
      } catch (e) {
        this.upd = { kind: "failed", tag, message: messageOf(e) };
        notify({ title: `herdr-jira update to ${tag} failed`, body: messageOf(e), level: "error" });
      }
      cx2.notify();
    });
  }
  updateButton() {
    const u = this.upd;
    if (u.kind === "current") return [];
    const t = theme();
    if (u.kind === "installing") return [div().id("update").px(8).py(3).rounded(6).flex_none().bg(t.raised).text_color(t.muted).child("Updating\u2026")];
    return [this.button("update", u.kind === "failed" ? "\u2B06 Retry update" : `\u2B06 Update to ${u.tag}`, (cx) => this.runUpdate(cx)).bg(t.selected)];
  }
  set(cx, state) {
    this.state = state;
    this.drag = null;
    this.scrollGrab = null;
    cx.notify();
    if (state.kind === "ready") this.fillDev(cx, state.cards);
  }
  // Fetch development summaries for cards that may have some, after the board has rendered: a few at a time, failures just leave no badge.
  fillDev(cx, cards) {
    const client = this.client;
    if (!client || !this.config?.card.includes("development")) return;
    for (const c of cards) {
      if (c.id && mayHaveDev(c) && !this.devSummaries.has(c.id) && !this.devPending.has(c.id)) {
        this.devPending.add(c.id);
        this.devQueue.push(c);
      }
    }
    while (this.devWorkers < DEV_CONCURRENCY && this.devQueue.length) {
      this.devWorkers++;
      const epoch = this.devEpoch;
      cx.spawn(async (cx2) => {
        for (let c = epoch === this.devEpoch ? this.devQueue.shift() : void 0; c; c = epoch === this.devEpoch ? this.devQueue.shift() : void 0) {
          try {
            const dev = await client.devSummary(c.id);
            if (epoch === this.devEpoch) {
              this.devSummaries.set(c.id, dev);
              cx2.notify();
            }
          } catch {
          }
          if (epoch === this.devEpoch) this.devPending.delete(c.id);
        }
        this.devWorkers--;
      });
    }
  }
  ready() {
    return this.state.kind === "ready" ? this.state : null;
  }
  // Run a load; only the latest one may touch the state. Errors become the error state.
  run(cx, what, body) {
    const gen = ++this.gen;
    if (this.state.kind !== "ready") this.set(cx, { kind: "loading", what });
    cx.spawn(async (cx2) => {
      try {
        const next = await body(gen);
        if (next && gen === this.gen) this.set(cx2, next);
      } catch (e) {
        if (gen === this.gen) this.set(cx2, { kind: "error", message: messageOf(e) });
      }
    });
  }
  // Re-read config and credentials, then everything from the boards down.
  reload(cx) {
    this.run(cx, "Loading boards\u2026", async (gen) => {
      this.config = (await loadConfig()).config;
      const creds = await loadCredentials(this.config);
      this.devEpoch++;
      this.devSummaries.clear();
      this.devQueue = [];
      this.devPending.clear();
      this.site = creds.site;
      this.client = new JiraClient(creds);
      const boards = await this.loadBoards(this.config, creds.project);
      const wanted = remembered(this.lastBoard());
      const board = boards.find((b) => b.id === wanted) ?? boards[0];
      if (!board) throw new Error("no boards found for this project");
      return this.loadBoard(boards, board, gen);
    });
  }
  // Jira fields a board card needs: what it shows and what the filters read.
  boardFields = () => jiraFields([...this.config.card, ...this.config.filters]);
  async loadBoards(config, project) {
    const client = this.client;
    if (!config.boards.length) return client.listBoards(project);
    return Promise.all(config.boards.map(async (id) => (await client.boardConfiguration(id)).board));
  }
  async loadBoard(boards, board, gen) {
    const client = this.client;
    const [{ columns: listed }, statuses] = await Promise.all([client.boardConfiguration(board.id), client.statuses()]);
    const columns = listed.map((c) => ({ ...c, status: statuses.get(c.statusIds[0] ?? "") }));
    const sprints = board.type === "scrum" ? await client.sprints(board.id) : [];
    const wanted = rememberedIds(this.lastSprint());
    let picked = sprints.filter((s) => wanted.includes(s.id));
    if (!picked.length) picked = [sprints.find((s) => s.state === "active") ?? sprints[0]].filter((s) => !!s);
    if (gen !== this.gen) return null;
    localStorage.setItem(this.lastBoard(), String(board.id));
    const cards = board.type === "scrum" && !picked.length ? [] : await client.issues(board, picked, this.boardFields());
    return { kind: "ready", boards, board, columns, statuses, sprints, picked, cards, notice: null };
  }
  draft(cx, patch, g = this.settingsGen) {
    if (this.settings && g === this.settingsGen) this.settings = { ...this.settings, ...patch };
    cx.notify();
  }
  // Open the panel on the file in use. A bad config or credentials file doesn't block it:
  // that is when you need it, so the problem is shown and defaults fill the draft.
  openSettings(cx) {
    this.overlay = null;
    const g = ++this.settingsGen;
    cx.spawn(async (cx2) => {
      const snapshot = await locateConfig();
      if (g !== this.settingsGen) return;
      this.snapshot = snapshot;
      let config = DEFAULT_CONFIG;
      let error = null;
      try {
        config = parseConfig(this.snapshot.text, this.snapshot.path);
      } catch (e) {
        error = messageOf(e);
      }
      this.credsInput.set_value(config.credentials);
      this.commandInput.set_value(joinCommand(config.agent.command));
      this.promptInput.set_value(config.agent.prompt);
      this.agentFolderInput.set_value(config.agent.folder);
      this.refreshAgents(cx2);
      for (const [list] of LISTS) this.fieldInput[list].set_value("");
      this.settings = { boards: config.boards, card: config.card, detail: config.detail, filters: config.filters, context: config.agent.context, colors: config.colors, skills: config.agent.skills, detailWidth: config.detailWidth, detailShowEmpty: config.detailShowEmpty, detailEditable: config.detailEditable, names: config.names, available: [], boardsError: null, error, saving: false };
      cx2.notify();
      try {
        const creds = await loadCredentials(config);
        const available = await new JiraClient(creds).listBoards(creds.project);
        this.draft(cx2, { available }, g);
      } catch (e) {
        this.draft(cx2, { boardsError: messageOf(e) }, g);
      }
    });
  }
  save(cx) {
    const d = this.settings;
    const snapshot = this.snapshot;
    if (!d || !snapshot || d.saving) return;
    const g = this.settingsGen;
    this.draft(cx, { saving: true, error: null });
    cx.spawn(async (cx2) => {
      try {
        await saveConfig(snapshot, { credentials: this.credsInput.value().trim(), boards: d.boards, card: d.card, detail: d.detail, filters: d.filters, detailWidth: d.detailWidth, detailShowEmpty: d.detailShowEmpty, detailEditable: d.detailEditable, names: d.names, colors: d.colors, agent: this.agentDraft(d) });
        if (g === this.settingsGen) this.closeSettings(cx2);
        this.reload(cx2);
      } catch (e) {
        this.draft(cx2, { saving: false, error: messageOf(e) }, g);
      }
    });
  }
  // The agent config as edited; the command is parsed with quotes (a bad one fails the save, and says why).
  agentDraft(d) {
    return {
      command: splitCommand(this.commandInput.value()),
      prompt: this.promptInput.value().trim(),
      folder: this.agentFolderInput.value().trim(),
      context: d.context,
      skills: d.skills
    };
  }
  closeSettings(cx) {
    this.settingsGen++;
    this.settings = null;
    cx.notify();
  }
  addField(cx, list) {
    const id = this.fieldInput[list].value().trim();
    if (!id || !this.settings) return;
    this.fieldInput[list].set_value("");
    if (!this.settings[list].includes(id)) this.draft(cx, { [list]: [...this.settings[list], id] });
  }
  // Show the issue over the board and fetch its detail fields.
  openDetail(cx, key) {
    const client = this.client;
    const config = this.config;
    if (!client || !config || !this.ready()) return;
    const gen = ++this.detailGen;
    this.overlay = { kind: "detail", key, gen, view: { kind: "loading" }, dev: config.detail.includes("development") ? { kind: "loading" } : null, editing: null, meta: /* @__PURE__ */ new Map(), fieldError: null, picker: null, pending: null, error: null };
    for (const input of [this.commentInput, this.descriptionInput, this.labelInput, this.assigneeInput, this.valueInput, this.valueArea]) input.set_value("");
    this.detailFocus.focus();
    cx.notify();
    cx.spawn(async (cx2) => {
      const ids = this.editableIds();
      const [view, meta] = await Promise.all([
        client.issue(key, jiraFields(config.detail)).then((card) => ({ kind: "ready", card }), (e) => ({ kind: "error", message: messageOf(e) })),
        ids.length ? client.editMeta(key, ids).catch(() => /* @__PURE__ */ new Map()) : /* @__PURE__ */ new Map()
      ]);
      this.patchDetail(cx2, gen, { view, meta });
      if (view.kind === "ready" && this.detail?.dev) {
        let dev;
        try {
          const id = view.card.id;
          const summary = this.devSummaries.get(id) ?? await client.devSummary(id);
          dev = { kind: "ready", detail: summary.instances.length ? await client.devDetail(id, summary.instances) : { pullRequests: [], branches: [] } };
        } catch (e) {
          dev = { kind: "error", message: messageOf(e) };
        }
        this.patchDetail(cx2, gen, { dev });
      }
    });
  }
  closeDetail(cx) {
    if (this.detail) this.overlay = null;
    cx.notify();
  }
  // Change the open detail, unless a newer one has replaced the one `gen` belongs to.
  patchDetail(cx, gen, patch) {
    const d = this.detail;
    if (d?.gen !== gen) return;
    this.overlay = { ...d, ...patch };
    cx.notify();
  }
  recent() {
    try {
      const list = JSON.parse(localStorage.getItem(this.recentFolders()) ?? "[]");
      return Array.isArray(list) ? list.filter((f) => typeof f === "string").slice(0, RECENT_FOLDERS) : [];
    } catch {
      return [];
    }
  }
  // The folder an agent starts in unless told otherwise: the last one used for this site, else the configured one.
  defaultFolder() {
    return localStorage.getItem(this.lastFolder()) || expand(this.config.agent.folder);
  }
  // A field's display name, with the config's `names` applied.
  label = (id) => label(id, this.config?.names ?? {});
  // The fields a task may carry: every known one (so each chip has its value), plus what the config names.
  agentFields = () => jiraFields([...KNOWN_FIELDS, ...this.config.agent.context]);
  contextOrder(ids) {
    const set = new Set(ids);
    const configured = this.config.agent.context.filter((id) => set.has(id));
    const rest = [...KNOWN_FIELDS.filter((id) => set.has(id)), ...[...set].filter((id) => !KNOWN_FIELDS.includes(id))];
    return [.../* @__PURE__ */ new Set([...configured, ...rest])];
  }
  // The folder as the agent will start in it: expanded, without trailing slashes.
  folderPath = (raw) => expand(raw.trim()).replace(/(.)\/+$/, "$1");
  skillsKey = (folder) => `jira.agentSkills@${this.site}@${folder}`;
  // Skills under the configured global folders, then (for an absolute folder) its own local ones.
  async skillsFor(folder) {
    const c = this.config.agent.skills;
    const roots = [
      ...c.global.map((dir) => ({ dir: expand(dir), group: "global" })),
      ...folder.startsWith("/") ? c.local.map((rel) => ({ dir: `${folder}/${rel.replace(/^\.?\/+/, "")}`, group: "local" })) : []
    ];
    return findSkills(roots, {
      // fs/promises is sandboxed to Herdr's granted roots, so list through ls, as saveConfig does for mkdir
      list: async (dir) => {
        const r = await exec4("ls", ["-1A", "--", dir]);
        if (r.code !== 0) throw new Error(r.stderr.trim() || `ls exited ${r.code}`);
        return r.stdout.split("\n").filter(Boolean);
      },
      read: (path) => readTextFile3(path),
      // one process for all the links: ~/.claude/skills may point at ~/.agents/skills, or each skill at a repo
      resolve: async (paths) => {
        const r = await exec4("realpath", ["-m", "--", ...paths]);
        const lines = r.stdout.split("\n").filter(Boolean);
        return lines.length === paths.length ? lines : paths.slice();
      }
    });
  }
  // What starts selected for a folder: what was chosen there last time (the skills still present), else the configured names.
  initialSelection(skills, folder) {
    try {
      const saved = JSON.parse(localStorage.getItem(this.skillsKey(folder)) ?? "null");
      if (Array.isArray(saved)) return new Set(skills.filter((s) => saved.includes(s.path)).map((s) => s.path));
    } catch {
    }
    return defaultSelection(skills, this.config.agent.skills.default);
  }
  // Look for skills again when the dialog's folder changes; a slower, older scan is dropped.
  scanSkills(cx) {
    const d = this.send;
    if (!d || !this.config) return;
    const folder = this.folderPath(this.folderInput.value());
    if (folder === this.scanned) return;
    this.scanned = folder;
    const gen = ++this.skillsGen;
    this.patchSend(cx, d.gen, { skills: null, selected: /* @__PURE__ */ new Set() });
    cx.spawn(async (cx2) => {
      const skills = await this.skillsFor(folder).catch(() => []);
      if (gen === this.skillsGen) this.patchSend(cx2, d.gen, { skills, selected: this.initialSelection(skills, folder) });
    });
  }
  refreshAgents(cx) {
    cx.spawn(async (cx2) => {
      try {
        this.agents = await knownAgents();
      } catch {
      }
      cx2.notify();
    });
  }
  openSend(cx, key) {
    const client = this.client;
    const config = this.config;
    if (!client || !config || !this.ready()) return;
    const gen = ++this.sendGen;
    this.overlay = { kind: "send", key, gen, view: { kind: "loading" }, context: new Set(config.agent.context), command: config.agent.command, skills: null, selected: /* @__PURE__ */ new Set(), pending: false, error: null };
    this.scanned = null;
    this.folderInput.set_value(this.defaultFolder());
    this.scanSkills(cx);
    this.extraInput.set_value("");
    this.sendFocus.focus();
    this.refreshAgents(cx);
    cx.notify();
    cx.spawn(async (cx2) => {
      let view;
      try {
        view = { kind: "ready", card: await client.issue(key, this.agentFields()) };
      } catch (e) {
        view = { kind: "error", message: messageOf(e) };
      }
      this.patchSend(cx2, gen, { view });
    });
  }
  closeSend(cx) {
    if (this.send) this.overlay = null;
    cx.notify();
  }
  patchSend(cx, gen, patch) {
    const d = this.send;
    if (d?.gen !== gen) return;
    this.overlay = { ...d, ...patch };
    cx.notify();
  }
  browseFolder(cx) {
    cx.spawn(async (cx2) => {
      try {
        const folder = await pickFolder({ prompt: "Choose" });
        if (folder) this.folderInput.set_value(folder);
      } catch (e) {
        if (this.send) this.patchSend(cx2, this.send.gen, { error: messageOf(e) });
      }
      cx2.notify();
    });
  }
  submitSend(cx) {
    const d = this.send;
    if (!d || d.view.kind !== "ready" || d.pending) return;
    const card = d.view.card;
    this.patchSend(cx, d.gen, { pending: true, error: null });
    cx.spawn(async (cx2) => {
      try {
        await this.startAgent(cx2, { card, command: d.command, folder: this.folderInput.value(), context: this.contextOrder(d.context), extra: this.extraInput.value(), skills: (d.skills ?? []).filter((s) => d.selected.has(s.path)) }, true);
        if (this.send?.gen === d.gen) this.closeSend(cx2);
      } catch (e) {
        this.patchSend(cx2, d.gen, { pending: false, error: messageOf(e) });
      }
    });
  }
  // `jira.send:KEY:now`: start the agent with the configured defaults, no dialog.
  sendNow(cx, key) {
    const client = this.client;
    const config = this.config;
    if (!client || !config) return;
    cx.spawn(async (cx2) => {
      try {
        const card = await client.issue(key, this.agentFields());
        const folder = this.defaultFolder();
        const found = await this.skillsFor(this.folderPath(folder)).catch(() => []);
        const chosen = this.initialSelection(found, this.folderPath(folder));
        await this.startAgent(cx2, { card, command: config.agent.command, folder, context: config.agent.context, extra: "", skills: found.filter((s) => chosen.has(s.path)) });
      } catch (e) {
        notify({ title: `Couldn't send ${key} to an agent`, body: messageOf(e), level: "error" });
      }
    });
  }
  // Start the agent in a new tab, in the space of that folder (a new space if none has it), and say where it is.
  async startAgent(cx, o, remember = false) {
    const folder = expand(o.folder.trim()).replace(/(.)\/+$/, "$1");
    if (!folder.startsWith("/")) throw new Error(`The folder must be an absolute path (got "${folder}").`);
    if ((await exec4("test", ["-d", folder])).code !== 0) throw new Error(`The folder doesn't exist: ${folder}`);
    this.shell ??= (await exec4("sh", ["-c", 'printf %s "$SHELL"'])).stdout.trim() || "/bin/sh";
    const key = o.card.key;
    const tabId = newId("tb");
    const task = buildTask(o.card, this.site, o.context, this.config.agent.prompt, o.extra, o.skills, this.config.names);
    const spaceId = spaceFor(spaces(), panes(), folder) ?? newId("sp");
    const r = await hc(launchArgs({ folder, spaceId, tabId, key, site: this.site, shell: this.shell, command: o.command, task }));
    if (r.code !== 0) throw new Error(r.stderr.trim() || `hc run exited with ${r.code}`);
    let address;
    try {
      address = JSON.parse(r.stdout).address;
    } catch {
    }
    localStorage.setItem(this.lastFolder(), folder);
    if (remember) localStorage.setItem(this.skillsKey(folder), JSON.stringify(o.skills.map((s) => s.path)));
    localStorage.setItem(this.recentFolders(), JSON.stringify([folder, ...this.recent().filter((f) => f !== folder)].slice(0, RECENT_FOLDERS)));
    for (let i = 0; i < 15 && !spaces().some((s) => s.tabs.some((t) => t.id === tabId)); i++) await cx.sleep(200);
    if (spaces().some((s) => s.tabs.some((t) => t.id === tabId))) run("tab.rename", { id: tabId, name: key });
    const agent = this.agents.find((a) => sameArgv(a.run, o.command))?.name ?? o.command[0];
    notify({ title: `${key} sent to ${agent}`, body: folder, level: "success", ...address ? { action: { name: "agent.focus", args: { terminal: address } } } : {} });
  }
  write(key, m) {
    const client = this.client;
    switch (m.kind) {
      case "comment":
        return client.addComment(key, textToAdf(m.text));
      case "description":
        return client.editIssue(key, { fields: { description: textToAdf(m.text) } });
      case "addLabel":
        return client.editIssue(key, { update: { labels: [{ add: m.label }] } });
      case "removeLabel":
        return client.editIssue(key, { update: { labels: [{ remove: m.label }] } });
      case "assign":
        return client.assign(key, m.accountId);
      case "setField":
        return client.editIssue(key, { fields: { [m.field]: m.value } });
    }
  }
  // Write to Jira, then show the result: refetch the issue for the overlay and the board's cards for their labels.
  mutate(cx, m) {
    const d = this.detail;
    const client = this.client;
    const config = this.config;
    if (!d || !client || !config || d.pending) return;
    if (m.kind === "comment" && !textToAdf(m.text)) return;
    const { key, gen } = d;
    this.patchDetail(cx, gen, { pending: m.kind, error: null, fieldError: null });
    cx.spawn(async (cx2) => {
      try {
        await this.write(key, m);
        const s = this.ready();
        const [card, cards] = await Promise.all([
          client.issue(key, jiraFields(config.detail)),
          s ? client.issues(s.board, s.picked, this.boardFields()).catch(() => null) : null
        ]);
        const cur = this.ready();
        if (cards && cur && s && cur.board.id === s.board.id && cur.picked.map((p) => p.id).join() === s.picked.map((p) => p.id).join()) this.set(cx2, { ...cur, cards });
        if (this.detail?.gen !== gen) return;
        if (m.kind === "comment") this.commentInput.set_value("");
        if (m.kind === "addLabel") this.labelInput.set_value("");
        this.patchDetail(cx2, gen, { view: { kind: "ready", card }, pending: null, editing: m.kind === "description" || m.kind === "setField" ? null : this.detail.editing, picker: m.kind === "assign" ? null : this.detail.picker });
      } catch (e) {
        this.patchDetail(cx2, gen, m.kind === "setField" ? { pending: null, fieldError: { field: m.field, message: messageOf(e) } } : { pending: null, error: messageOf(e) });
      }
    });
  }
  addLabel(cx) {
    const d = this.detail;
    const text2 = this.labelInput.value().trim();
    if (!d || d.pending || !text2) return;
    if (/\s/.test(text2)) {
      this.patchDetail(cx, d.gen, { error: "A label can't contain spaces." });
      return;
    }
    const have = d.view.kind === "ready" ? labelsOf(d.view.card) : [];
    if (have.includes(text2)) {
      this.labelInput.set_value("");
      this.patchDetail(cx, d.gen, { error: null });
      return;
    }
    this.mutate(cx, { kind: "addLabel", label: text2 });
  }
  editDescription(cx, card) {
    if (!this.detail || this.detail.pending) return;
    this.descriptionInput.set_value(descriptionOf(card));
    this.patchDetail(cx, this.detail.gen, { editing: "description", error: null });
    this.descriptionInput.focus();
  }
  // The detailEditable fields that are rows of the overlay's body and may get an editor of their own.
  editableIds = () => this.config.detail.filter((id) => this.config.detailEditable.includes(id) && !OWN_EDITORS.has(id));
  // Open the editor of a field the overlay can edit (a second click closes it): a dropdown for a select, an input for text and number.
  editField(cx, id) {
    const d = this.detail;
    const editor = d?.meta.get(id);
    if (!d || d.pending || d.view.kind !== "ready" || !editor || editor.kind !== "select" && editor.kind !== "text" && editor.kind !== "number") return;
    if (editingField(d) === id) return this.cancelEdit(cx);
    const input = editor.kind === "select" ? null : editor.kind === "text" && editor.adf ? this.valueArea : this.valueInput;
    input?.set_value(renderField(id, d.view.card));
    this.patchDetail(cx, d.gen, { editing: { field: id }, picker: null, error: null, fieldError: null });
    input?.focus();
  }
  // Write what a person chose or typed for a field; a value Jira would never take is shown on the row, without a request.
  submitField(cx, id, editor, input) {
    const d = this.detail;
    if (!d || d.pending) return;
    let value;
    try {
      value = editValue(editor, input);
    } catch (e) {
      this.patchDetail(cx, d.gen, { fieldError: { field: id, message: messageOf(e) } });
      return;
    }
    this.mutate(cx, { kind: "setField", field: id, value });
  }
  // Enter or Save in the input of the field being edited.
  saveField(cx) {
    const d = this.detail;
    const id = d && editingField(d);
    const editor = id ? d.meta.get(id) : void 0;
    if (!id || !editor || editor.kind !== "text" && editor.kind !== "number") return;
    this.submitField(cx, id, editor, (editor.kind === "text" && editor.adf ? this.valueArea : this.valueInput).value());
  }
  // The "set FIELD VALUE" command: a select takes an option's name or id ("None" clears), a multi-select a comma-separated list of them.
  setFieldFromText(cx, id, text2) {
    const editor = this.detail?.meta.get(id);
    if (!editor) return;
    const idOf = (name) => (editor.kind === "select" || editor.kind === "multi" ? editor.options.find((o) => o.value.toLowerCase() === name.toLowerCase())?.id : void 0) ?? name;
    this.submitField(
      cx,
      id,
      editor,
      editor.kind === "select" ? !text2 || text2.toLowerCase() === "none" ? null : idOf(text2) : editor.kind === "multi" ? text2.split(",").map((n) => n.trim()).filter(Boolean).map(idOf) : text2
    );
  }
  cancelEdit(cx) {
    if (this.detail) this.patchDetail(cx, this.detail.gen, { editing: null, picker: null, error: null, fieldError: null });
    this.detailFocus.focus();
  }
  // Open the assignee picker (or close it), listing who can take the issue.
  toggleAssignees(cx) {
    const d = this.detail;
    if (!d || d.pending) return;
    if (d.picker) return this.cancelEdit(cx);
    this.assigneeInput.set_value("");
    this.patchDetail(cx, d.gen, { picker: { gen: 0, query: "", users: null, error: null }, error: null });
    this.assigneeInput.focus();
    this.searchAssignees(cx);
  }
  searchAssignees(cx) {
    const d = this.detail;
    const client = this.client;
    if (!d?.picker || !client) return;
    const gen = ++this.pickerGen;
    const { gen: dgen, key } = d;
    const query = this.assigneeInput.value().trim();
    this.patchDetail(cx, dgen, { picker: { gen, query, users: null, error: null } });
    cx.spawn(async (cx2) => {
      let picker;
      try {
        picker = { gen, query, users: await client.assignableUsers(key, query), error: null };
      } catch (e) {
        picker = { gen, query, users: [], error: messageOf(e) };
      }
      if (this.detail?.picker && this.pickerGen === gen) this.patchDetail(cx2, dgen, { picker });
    });
  }
  // The assignee picker: a search box, "Unassigned", then the people Jira lets you assign.
  assigneePicker(card, d, p) {
    const t = theme();
    const busy = d.pending !== null;
    const current = card.fields.assignee?.accountId ?? null;
    const typed = this.assigneeInput.value().trim();
    const needle = typed === p.query ? "" : typed.toLowerCase();
    const users = (p.users ?? []).filter((u) => !needle || u.displayName.toLowerCase().includes(needle));
    const row = (id, who, name) => {
      const active = (who ?? null) === current;
      return h_flex().id(id).gap(8).items_center().px(8).py(4).rounded(4).flex_none().when(active, (e) => e.bg(t.raised)).when(busy, (e) => e.opacity(0.5)).when(!busy, (e) => e.cursor_pointer().hover((h) => h.bg(t.hover)).on_click((_, cx) => who === current ? this.cancelEdit(cx) : this.mutate(cx, { kind: "assign", accountId: who }))).child(who ? avatar(name, 22) : div().size(22).flex_none().rounded_full().border_1().border_dashed().border_color(t.dim)).child(div().flex_1().min_w_0().truncate().text_color(who ? t.foreground : t.muted).child(name)).when(active, (e) => e.child(div().text_color(t.muted).child("\u2713")));
    };
    return v_flex().gap(6).mt(6).p(6).rounded(6).bg(t.surface).border_1().border_color(t.border).child(Input.new(this.assigneeInput).w_full().px(8).py(3).rounded(4).bg(t.input).border_1().border_color(t.border).text_size(12).text_color(t.foreground)).child(v_flex().id("assignee-list").max_h(180).overflow_y_scroll().gap(2).child(row("assignee-none", null, "Unassigned")).children(users.map((u) => row(`assignee-${u.accountId}`, u.accountId, u.displayName))).when(p.users === null, (e) => e.child(div().px(8).py(4).text_color(t.muted).child("Loading people\u2026"))).when(p.users !== null && !users.length && !p.error, (e) => e.child(div().px(8).py(4).text_color(t.dim).child("No one matches"))).when(!!p.error, (e) => e.child(div().px(8).py(4).text_color(t.blocked).child(p.error))));
  }
  // One property's value: people get an avatar, priority a colored dot, labels chips.
  detailValue(id, text2) {
    const t = theme();
    if (PERSON_FIELDS.has(id)) {
      const nobody = text2 === "Unassigned";
      const pic = nobody ? div().size(22).flex_none().rounded_full().border_1().border_dashed().border_color(t.dim) : avatar(text2, 22);
      return h_flex().gap(8).items_center().child(pic).child(div().text_color(nobody ? t.muted : t.foreground).child(text2));
    }
    if (id === "priority") {
      const tone = t[PRIORITY_TONE[text2] ?? "muted"];
      return h_flex().gap(8).items_center().child(div().size(8).flex_none().rounded_full().bg(tone)).child(div().text_color(t.foreground).child(text2));
    }
    return div().text_color(t.foreground).child(text2);
  }
  // Label chips, each with a ✕ that removes it, then a compact input that adds one on Enter.
  labelsEditor(card, d) {
    const t = theme();
    const busy = d.pending !== null;
    const chip2 = (l) => h_flex().gap(4).items_center().pl(8).pr(2).py(2).rounded(4).bg(t.raised).border_1().border_color(t.border).text_size(12).text_color(t.foreground).child(l).child(div().id(`label-rm-${l}`).size(16).flex_none().rounded(3).flex().items_center().justify_center().text_color(t.muted).when(busy, (e) => e.opacity(0.5)).when(!busy, (e) => e.cursor_pointer().hover((h) => h.bg(t.hover).text_color(t.blocked)).on_click((_, cx) => this.mutate(cx, { kind: "removeLabel", label: l }))).child("\u2715"));
    return h_flex().gap(4).items_center().flex_wrap().children(labelsOf(card).map(chip2)).child(Input.new(this.labelInput).w(110).px(8).py(2).rounded(4).bg(t.input).border_1().border_color(t.border).text_size(12).text_color(t.foreground).when(busy, (e) => e.opacity(0.5)));
  }
  actionButton(id, text2, primary, busy, onClick) {
    const t = theme();
    const b = div().id(id).px(12).py(5).rounded(6).flex_none().font_medium().text_size(12).when(primary, (e) => e.bg(t.accent).text_color(t.accent_foreground)).when(!primary, (e) => e.border_1().border_color(t.border).text_color(t.foreground)).when(busy, (e) => e.opacity(0.5));
    return (busy ? b : b.cursor_pointer().hover((h) => h.bg(primary ? t.solid : t.hover)).on_click((_, cx) => onClick(cx))).child(text2);
  }
  textArea(state, busy) {
    const t = theme();
    return Textarea.new(state).w_full().px(10).py(6).rounded(6).bg(t.input).border_1().border_color(t.border).text_color(t.foreground).when(busy, (e) => e.opacity(0.5));
  }
  // The description: paragraphs with an Edit button, or the editor with Save / Cancel.
  descriptionSection(card, d, text2) {
    const t = theme();
    const busy = d.pending !== null;
    const editing = d.editing === "description";
    const edit = div().id("description-edit").px(8).py(2).rounded(4).flex_none().text_size(12).font_medium().text_color(t.muted).when(busy, (e) => e.opacity(0.5)).when(!busy, (e) => e.cursor_pointer().hover((h) => h.bg(t.hover).text_color(t.foreground)).on_click((_, cx) => this.editDescription(cx, card))).child("Edit");
    return v_flex().gap(10).child(h_flex().gap(8).items_center().child(caption(this.label("description"))).when(!editing, (e) => e.child(edit))).child(editing ? v_flex().gap(8).child(this.textArea(this.descriptionInput, busy)).child(h_flex().gap(8).justify_end().child(this.actionButton("description-cancel", "Cancel", false, busy, (cx) => this.cancelEdit(cx))).child(this.actionButton("description-save", "Save", true, busy, (cx) => this.mutate(cx, { kind: "description", text: this.descriptionInput.value() })))) : text2 ? paragraphs("description", text2) : div().text_color(t.dim).child("No description"));
  }
  // Comments oldest first; a line joins each avatar to the next, like a chat thread.
  commentThread(card, d) {
    const t = theme();
    const busy = d.pending !== null;
    const comments = commentsOf(card);
    return v_flex().gap(14).child(h_flex().gap(8).items_center().child(caption("Comments")).child(div().px(6).rounded_full().bg(t.raised).text_size(11).font_semibold().text_color(t.muted).child(String(comments.length)))).child(v_flex().children(comments.map((c, i) => {
      const last = i === comments.length - 1;
      return h_flex().gap(12).items_stretch().child(v_flex().items_center().flex_none().child(avatar(c.author, 28)).when(!last, (e) => e.child(div().w(1).flex_1().mt(6).mb(2).bg(t.border)))).child(v_flex().flex_1().min_w_0().gap(4).pt(4).when(!last, (e) => e.pb(20)).child(h_flex().gap(8).items_center().child(div().font_semibold().text_color(t.foreground).child(c.author)).child(div().text_size(12).text_color(t.dim).child(c.created))).child(paragraphs(`comment-${i}`, c.body)));
    }))).child(v_flex().gap(8).child(this.textArea(this.commentInput, busy)).child(h_flex().justify_end().child(this.actionButton("comment-add", "Comment", true, busy, (cx) => this.mutate(cx, { kind: "comment", text: this.commentInput.value() })))));
  }
  // Pull requests, then branches, each opening in the browser.
  devSection(dev) {
    const t = theme();
    const tone = (s) => s === "MERGED" ? t.done : s === "OPEN" ? t.working : s === "DECLINED" ? t.blocked : t.muted;
    const row = (id, url, children) => v_flex().id(id).gap(2).px(8).py(6).ml(-8).rounded(6).when(!!url, (e) => e.cursor_pointer().hover((h) => h.bg(t.hover)).on_click((_, cx) => cx.open_url(url))).children(children);
    const body = dev.kind === "loading" ? div().text_color(t.muted).child("Loading\u2026") : dev.kind === "error" ? div().text_size(12).text_color(t.muted).child(`Couldn't load development info: ${dev.message}`) : !dev.detail.pullRequests.length && !dev.detail.branches.length ? div().text_color(t.dim).child("No development info") : v_flex().gap(4).children(dev.detail.pullRequests.map((p, i) => row(`dev-pr-${i}`, p.url, [
      h_flex().gap(8).items_center().child(div().min_w_0().flex_1().truncate().text_color(t.foreground).child(p.title)).when(!!p.status, (e) => e.child(div().px(8).py(1).rounded_full().flex_none().bg(tint(tone(p.status), 0.14)).text_size(11).font_semibold().text_color(tone(p.status)).child(p.status.toLowerCase()))),
      div().text_size(12).text_color(t.muted).child([p.source && p.destination ? `${p.source} \u2192 ${p.destination}` : "", p.repo].filter(Boolean).join("  \xB7  "))
    ]))).children(dev.detail.branches.map((b, i) => row(`dev-branch-${i}`, b.url, [
      h_flex().gap(8).items_center().child(div().text_color(t.dim).child("\u2442")).child(div().min_w_0().flex_1().truncate().text_color(t.foreground).child(b.name)),
      ...b.repo ? [div().text_size(12).text_color(t.muted).child(b.repo)] : []
    ])));
    return v_flex().gap(10).child(caption(this.label("development"))).child(body);
  }
  // The assignee value is a button that opens the picker below it.
  assigneeEditor(card, d, text2) {
    const t = theme();
    const busy = d.pending !== null;
    const value = div().id("assignee-edit").px(6).py(2).ml(-6).rounded(4).self_start().when(busy, (e) => e.opacity(0.5)).when(!busy, (e) => e.cursor_pointer().hover((h) => h.bg(t.hover)).on_click((_, cx) => this.toggleAssignees(cx))).child(this.detailValue("assignee", text2));
    return v_flex().child(value).when(!!d.picker, (e) => e.child(this.assigneePicker(card, d, d.picker)));
  }
  // A dropdown under the value, like the assignee picker: "None", then each option Jira allows, with a check on the current one.
  optionPicker(card, d, id, editor) {
    const t = theme();
    const busy = d.pending !== null;
    const current = optionIds(card.fields[id])[0] ?? null;
    const row = (rowId, optionId, name) => {
      const active = optionId === current;
      return h_flex().id(rowId).gap(8).items_center().px(8).py(4).rounded(4).flex_none().when(active, (e) => e.bg(t.raised)).when(busy, (e) => e.opacity(0.5)).when(!busy, (e) => e.cursor_pointer().hover((h) => h.bg(t.hover)).on_click((_, cx) => active ? this.cancelEdit(cx) : this.submitField(cx, id, editor, optionId))).child(div().flex_1().min_w_0().truncate().text_color(optionId ? t.foreground : t.muted).child(name)).when(active, (e) => e.child(div().text_color(t.muted).child("\u2713")));
    };
    return v_flex().id(`field-${id}-list`).gap(2).mt(6).p(6).max_h(180).overflow_y_scroll().rounded(6).bg(t.surface).border_1().border_color(t.border).child(row(`field-${id}-none`, null, "None")).children(editor.options.map((o) => row(`field-${id}-${o.id}`, o.id, o.value)));
  }
  // A custom field Jira lets us edit: a select opens its dropdown, a multi-select is toggle chips, text and number open an input.
  // A write Jira refuses shows its message under the value.
  fieldEditor(card, d, id, text2, editor) {
    const t = theme();
    const busy = d.pending !== null;
    const failure = d.fieldError?.field === id ? div().mt(4).text_size(12).text_color(t.blocked).child(d.fieldError.message) : null;
    if (editor.kind === "multi") {
      const have = new Set(optionIds(card.fields[id]));
      return v_flex().child(h_flex().gap(4).flex_wrap().when(busy, (e) => e.opacity(0.5)).children(editor.options.map((o) => chip(
        `field-${id}-${o.id}`,
        (have.has(o.id) ? "\u2713 " : "") + o.value,
        have.has(o.id),
        (cx) => this.submitField(cx, id, editor, editor.options.filter((x) => have.has(x.id) !== (x.id === o.id)).map((x) => x.id))
      )))).when(!!failure, (e) => e.child(failure));
    }
    const open = editingField(d) === id;
    const value = div().id(`field-${id}-edit`).px(6).py(2).ml(-6).rounded(4).self_start().when(busy, (e) => e.opacity(0.5)).when(!busy, (e) => e.cursor_pointer().hover((h) => h.bg(t.hover)).on_click((_, cx) => this.editField(cx, id))).child(this.detailValue(id, text2));
    return v_flex().child(value).when(open && editor.kind === "select", (e) => e.child(this.optionPicker(card, d, id, editor))).when(open && (editor.kind === "text" || editor.kind === "number"), (e) => e.child(v_flex().gap(8).mt(6).child(editor.kind === "text" && editor.adf ? this.textArea(this.valueArea, busy) : Input.new(this.valueInput).w_full().px(8).py(3).rounded(4).bg(t.input).border_1().border_color(t.border).text_size(12).text_color(t.foreground).when(busy, (x) => x.opacity(0.5))).child(h_flex().gap(8).justify_end().child(this.actionButton(`field-${id}-cancel`, "Cancel", false, busy, (cx) => this.cancelEdit(cx))).child(this.actionButton(`field-${id}-save`, "Save", true, busy, (cx) => this.saveField(cx)))))).when(!!failure, (e) => e.child(failure));
  }
  // The scrolling middle: a two-column property grid, then the description and comments, with a rule between sections.
  detailBody(card, d) {
    const t = theme();
    const fields = this.config.detail.filter((id) => !HEADER_FIELDS2.has(id) && !FOOTER_FIELDS.has(id)).map((id) => ({ id, editor: this.config.detailEditable.includes(id) && !OWN_EDITORS.has(id) ? d.meta.get(id) : void 0, text: renderField(id, card) })).map((r) => ({ ...r, text: r.text || (r.editor || this.config.detailShowEmpty.includes(r.id) ? "None" : "") })).filter((r) => r.text || EDITABLE_FIELDS.has(r.id) || r.id === "development" && d.dev);
    const props = fields.filter((r) => !LONG_FIELDS.has(r.id));
    const sections = [
      ...props.length ? [h_flex().flex_wrap().gap_y(18).children(props.map((r) => v_flex().w(r.id === "labels" ? "100%" : "50%").pr(16).gap(6).child(caption(this.label(r.id))).child(r.id === "labels" ? this.labelsEditor(card, d) : r.id === "assignee" ? this.assigneeEditor(card, d, r.text) : r.editor ? this.fieldEditor(card, d, r.id, r.text, r.editor) : this.detailValue(r.id, r.text))))] : [],
      ...fields.filter((r) => LONG_FIELDS.has(r.id)).map((r) => r.id === "comment" ? this.commentThread(card, d) : r.id === "development" ? this.devSection(d.dev) : r.id === "description" ? this.descriptionSection(card, d, r.text) : v_flex().gap(10).child(caption(this.label(r.id))).child(paragraphs(r.id, r.text)))
    ];
    return v_flex().gap(20).children(sections.map((s, i) => i ? s.pt(20).border_t_1().border_color(t.border) : s));
  }
  // A dimmed layer over the board with a centered panel: header (type, key, status, summary),
  // the configured fields, and a footer with the timestamps.
  // Herdr's window.open_dialog needs a ShellRoot window, so this is drawn in the pane instead.
  detailOverlay(d, tracked) {
    const t = theme();
    const v = d.view;
    const card = v.kind === "ready" ? v.card : this.ready()?.cards.find((c) => c.key === d.key);
    const field = (id) => card && this.config.detail.includes(id) ? renderField(id, card) : "";
    const type = field("issuetype");
    const status = field("status");
    const tone = card && resolveColor(this.config.colors, statusOf(this.ready()?.statuses ?? /* @__PURE__ */ new Map(), card)) || t.muted;
    const stamps = [...FOOTER_FIELDS].map((id) => [this.label(id), field(id)]).filter(([, s]) => s).map(([l, s]) => `${l} ${s}`);
    const open = h_flex().id("detail-open").gap(6).items_center().px(10).py(5).rounded(6).flex_none().cursor_pointer().border_1().border_color(t.border).text_size(12).font_medium().text_color(t.foreground).hover((h) => h.bg(t.hover)).on_click((_, cx) => cx.open_url(`${this.site}/browse/${d.key}`)).child("Open in Jira").child(div().text_color(t.muted).child("\u2197"));
    const agent = tracked.get(d.key);
    const sendButton = this.actionButton("detail-send", "Send to agent", false, false, (cx) => this.openSend(cx, d.key));
    const close = div().id("detail-close").size(28).flex_none().rounded(6).flex().items_center().justify_center().cursor_pointer().text_color(t.muted).hover((h) => h.bg(t.hover).text_color(t.foreground)).on_click((_, cx) => this.closeDetail(cx)).child("\u2715");
    const header = v_flex().flex_none().gap(12).px(24).pt(18).pb(20).border_b_1().border_color(t.border).child(h_flex().gap(8).items_center().when(!!type, (e) => e.child(div().px(6).py(1).rounded(4).bg(t.raised).border_1().border_color(t.border).text_size(11).font_medium().text_color(t.muted).child(type))).child(div().text_size(12).font_medium().text_color(t.muted).child(d.key)).when(!!status, (e) => e.child(h_flex().gap(6).items_center().px(8).py(2).rounded_full().bg(tint(tone, 0.14)).child(div().size(6).rounded_full().bg(tone)).child(div().text_size(11).font_semibold().text_color(tone).child(status)))).child(div().flex_1()).when(!!agent, (e) => e.child(this.agentBadge(agent, "detail-agent", true))).child(sendButton).child(open).child(close)).child(div().text_size(20).line_height(1.35).font_semibold().text_color(t.foreground).child(card ? renderField("summary", card) : d.key));
    const body = v.kind === "loading" ? div().py(24).text_color(t.muted).child("Loading\u2026") : v.kind === "error" ? div().px(12).py(8).rounded(6).border_1().border_color(t.blocked).bg(tint(t.blocked, 0.08)).text_color(t.blocked).child(v.message) : this.detailBody(v.card, d);
    const failure = d.error ? div().px(12).py(8).rounded(6).border_1().border_color(t.blocked).bg(tint(t.blocked, 0.08)).text_color(t.blocked).child(d.error) : null;
    const footer = h_flex().flex_none().gap(16).items_center().px(24).py(10).border_t_1().border_color(t.border).bg(t.surface).text_size(12).text_color(t.dim).child(div().flex_1().min_w_0().truncate().child(stamps.join("  \xB7  "))).child(d.pending ? div().flex_none().text_color(t.working).child("Saving\u2026") : div().flex_none().child(d.editing || d.picker ? "Esc to cancel" : "Esc to close"));
    const panel = v_flex().id("detail").track_focus(this.detailFocus).w(`${this.config?.detailWidth ?? DEFAULT_CONFIG.detailWidth}%`).max_h("85%").rounded(12).overflow_hidden().bg(t.popover).border_1().border_color(t.border).shadow_lg().text_size(13).on_key_down((e, cx) => {
      if (e.key === "escape") d.editing || d.picker ? this.cancelEdit(cx) : this.closeDetail(cx);
    }).on_mouse_down("left", () => {
      this.pressInDetail = true;
    }).on_mouse_up("left", (_, cx) => cx.stop_propagation()).child(header).child(v_flex().id("detail-body").flex_1().min_h_0().overflow_y_scroll().px(24).py(20).gap(12).when(!!failure && v.kind === "ready", (e) => e.child(failure)).child(body)).child(footer);
    return div().id("detail-backdrop").absolute().inset(0).flex().items_center().justify_center().bg("#00000099").on_mouse_down("left", (_, cx) => {
      const inside = this.pressInDetail;
      this.pressInDetail = false;
      if (inside) return;
      cx.stop_propagation();
      this.closeDetail(cx);
    }).on_scroll_wheel((_, cx) => cx.stop_propagation()).on_mouse_down("right", (_, cx) => cx.stop_propagation()).on_mouse_up("left", (_, cx) => cx.stop_propagation()).child(panel);
  }
  // A tracked agent's state as a pill that focuses its terminal; `named` puts the program in front of the status.
  agentBadge(a, id, named) {
    const tone = statusColor(a.status);
    const status = a.status ?? "started";
    return h_flex().id(id).gap(6).items_center().px(8).py(2).rounded_full().flex_none().cursor_pointer().bg(tint(tone, 0.14)).hover((h) => h.bg(tint(tone, 0.28))).on_mouse_down("left", this.keepPressOffCard).on_click(() => focusAgent(a)).child(div().size(6).rounded_full().bg(tone)).child(div().text_size(11).font_semibold().text_color(tone).child(named ? `${a.program.toLowerCase()} \xB7 ${status}` : status));
  }
  closeMenu() {
    if (this.menu) this.overlay = null;
  }
  // The right-click menu of a card, drawn at the pointer over a layer that closes it when pressed.
  cardMenu(key, at, agent) {
    const t = theme();
    const item = (id, text2, onClick) => div().id(`menu-${id}`).px(10).py(5).rounded(4).cursor_pointer().text_color(t.foreground).hover((h) => h.bg(t.hover)).on_click((_, cx) => {
      this.closeMenu();
      cx.notify();
      onClick(cx);
    }).child(text2);
    const close = (_, cx) => {
      cx.stop_propagation();
      this.closeMenu();
      cx.notify();
    };
    return div().id("menu-backdrop").absolute().inset(0).on_mouse_down("left", close).on_mouse_down("right", close).on_scroll_wheel((_, cx) => cx.stop_propagation()).child(v_flex().id("menu").track_focus(this.menuFocus).absolute().left(at.x).top(at.y).w(170).p(4).rounded(8).bg(t.popover).border_1().border_color(t.border).shadow_lg().on_key_down((e, cx) => {
      if (e.key === "escape") close(e, cx);
    }).on_mouse_down("left", (_, cx) => cx.stop_propagation()).on_mouse_down("right", (_, cx) => cx.stop_propagation()).child(item("open", "Open details", (cx) => this.openDetail(cx, key))).child(item("send", "Send to agent\u2026", (cx) => this.openSend(cx, key))).when(!!agent, (e) => e.child(item("show", "Show agent", () => focusAgent(agent)))).child(item("jira", "Open in Jira", (cx) => cx.open_url(`${this.site}/browse/${key}`))));
  }
  // The dialog that starts an agent on an issue: which agent, where, what the issue contributes, and extra instructions.
  sendOverlay(d) {
    const t = theme();
    const v = d.view;
    const card = v.kind === "ready" ? v.card : this.ready()?.cards.find((c) => c.key === d.key);
    const busy = v.kind !== "ready" || d.pending;
    const config = this.config.agent;
    const options = [...this.agents.filter((a) => a.installed).map((a) => ({ name: a.name, run: a.run }))];
    if (!options.some((o) => sameArgv(o.run, config.command))) options.unshift({ name: config.command.join(" "), run: config.command });
    const folder = this.folderInput.value();
    const recent = this.recent();
    const contextIds = [...CONTEXT_FIELDS, ...config.context.filter((id) => !CONTEXT_FIELDS.includes(id) && id !== "key" && id !== "summary")];
    const toggle = (id) => {
      const next = new Set(d.context);
      if (!next.delete(id)) next.add(id);
      return next;
    };
    const row = (title, ...body2) => v_flex().gap(6).child(caption(title)).children(body2);
    const close = div().id("send-close").size(28).flex_none().rounded(6).flex().items_center().justify_center().cursor_pointer().text_color(t.muted).hover((h) => h.bg(t.hover).text_color(t.foreground)).on_click((_, cx) => this.closeSend(cx)).child("\u2715");
    const header = v_flex().flex_none().gap(4).px(24).pt(18).pb(16).border_b_1().border_color(t.border).child(h_flex().gap(8).items_center().child(div().flex_1().min_w_0().text_size(16).font_semibold().text_color(t.foreground).child(`Send ${d.key} to agent`)).child(close)).child(div().text_color(t.muted).child(card ? renderField("summary", card) : "\u2026"));
    const body = v_flex().gap(18).child(row("Installed agents", h_flex().gap(6).items_center().flex_wrap().children(options.map((o, i) => chip(`send-agent-${i}`, o.name, sameArgv(o.run, d.command), (cx) => this.patchSend(cx, d.gen, { command: o.run })))))).child(row(
      "Folder",
      h_flex().gap(8).items_center().child(div().flex_1().child(this.textField(this.folderInput))).child(this.actionButton("send-browse", "Browse\u2026", false, d.pending, (cx) => this.browseFolder(cx))),
      ...recent.length ? [h_flex().gap(6).items_center().flex_wrap().children(recent.map((f, i) => chip(`send-recent-${i}`, f, f === folder, (cx) => {
        this.folderInput.set_value(f);
        cx.notify();
      })))] : []
    )).child(row("Context", h_flex().gap(6).items_center().flex_wrap().children(contextIds.map((id) => chip(`send-context-${id}`, this.label(id), d.context.has(id), (cx) => this.patchSend(cx, d.gen, { context: toggle(id) })))))).child(this.skillsRow(d)).child(row("Extra instructions", this.textArea(this.extraInput, d.pending))).when(v.kind === "error", (e) => e.child(div().px(12).py(8).rounded(6).border_1().border_color(t.blocked).bg(tint(t.blocked, 0.08)).text_color(t.blocked).child(v.kind === "error" ? v.message : "")));
    const footer = h_flex().flex_none().gap(8).items_center().px(24).py(12).border_t_1().border_color(t.border).bg(t.surface).child(d.error ? div().flex_1().min_w_0().text_size(12).text_color(t.blocked).child(d.error) : div().flex_1().text_size(12).text_color(t.dim).child(v.kind === "loading" ? "Loading the issue\u2026" : d.pending ? "Starting\u2026" : "Esc to close")).child(this.actionButton("send-cancel", "Cancel", false, false, (cx) => this.closeSend(cx))).child(this.actionButton("send-start", "Start agent", true, busy, (cx) => this.submitSend(cx)));
    const panel = v_flex().id("send").track_focus(this.sendFocus).w("85%").max_w(640).max_h("85%").rounded(12).overflow_hidden().bg(t.popover).border_1().border_color(t.border).shadow_lg().text_size(13).on_key_down((e, cx) => {
      if (e.key === "escape") this.closeSend(cx);
    }).on_mouse_down("left", (_, cx) => cx.stop_propagation()).on_mouse_up("left", (_, cx) => cx.stop_propagation()).child(header).child(v_flex().id("send-body").flex_1().min_h_0().overflow_y_scroll().px(24).py(18).child(body)).child(footer);
    return div().id("send-backdrop").absolute().inset(0).flex().items_center().justify_center().bg("#00000099").on_mouse_down("left", (_, cx) => {
      cx.stop_propagation();
      this.closeSend(cx);
    }).on_scroll_wheel((_, cx) => cx.stop_propagation()).on_mouse_down("right", (_, cx) => cx.stop_propagation()).on_mouse_up("left", (_, cx) => cx.stop_propagation()).child(panel);
  }
  // The skills found for the folder, in two groups; a name in both groups carries its group, and the description is the tooltip.
  skillsRow(d) {
    const t = theme();
    const skills = d.skills;
    const body = () => {
      if (skills === null) return [div().text_color(t.dim).child("Looking for skills\u2026")];
      if (skills.length === 0) return [div().text_color(t.dim).child("No skills found in the configured folders.")];
      const toggle = (path) => {
        const next = new Set(d.selected);
        if (!next.delete(path)) next.add(path);
        return next;
      };
      const group = (title, of) => {
        const list = skills.filter((s) => s.group === of);
        if (list.length === 0) return [];
        return [v_flex().gap(4).child(div().text_size(12).text_color(t.muted).child(title)).child(h_flex().gap(6).items_center().flex_wrap().children(list.map((s) => {
          const both = skills.some((o) => o.group !== s.group && o.name === s.name);
          const c = chip(`send-skill-${s.path}`, both ? `${s.name} (${of === "global" ? "global" : "folder"})` : s.name, d.selected.has(s.path), (cx) => this.patchSend(cx, d.gen, { selected: toggle(s.path) }));
          return s.description ? c.tooltip(s.description) : c;
        })))];
      };
      return [...group("Global", "global"), ...group("This folder", "local")];
    };
    return v_flex().gap(6).child(caption("Skills")).children(body());
  }
  // A card section: a header that collapses it (title, muted description), then the body while open.
  section(title, desc, ...body) {
    const t = theme();
    const open = this.openSections.has(title);
    const toggle = (cx) => {
      if (!this.openSections.delete(title)) this.openSections.add(title);
      cx.notify();
    };
    return v_flex().w_full().bg(t.raised).border_1().border_color(t.border).rounded(10).p(16).gap(12).child(h_flex().id(`section-${title}`).gap(10).items_center().cursor_pointer().on_click((_, cx) => toggle(cx)).child(div().w(12).flex_none().text_color(t.muted).child(open ? "\u25BE" : "\u25B8")).child(v_flex().flex_1().min_w_0().gap(2).child(div().text_size(14).font_semibold().text_color(t.foreground).child(title)).child(div().text_size(12).text_color(t.muted).child(desc)))).when(open, (e) => e.children(body));
  }
  // One reorderable list of field ids, bound to a config key.
  fieldSection(d, list, title, desc) {
    const t = theme();
    const ids = d[list];
    const move = (i, step) => {
      const next = [...ids];
      [next[i], next[i + step]] = [next[i + step], next[i]];
      return next;
    };
    const icon = (id, text2, enabled, danger, onClick) => div().id(id).w(22).h(22).flex_none().rounded(4).flex().items_center().justify_center().text_color(enabled ? t.muted : t.dim).when(enabled, (e) => e.cursor_pointer().hover((h) => h.bg(t.hover).text_color(danger ? t.blocked : t.foreground)).on_click((_, cx) => onClick(cx))).child(text2);
    const row = (id, i) => (
      // element ids by index: a config may repeat a field id
      h_flex().id(`row-${list}-${i}`).gap(8).items_center().px(10).py(6).hover((h) => h.bg(t.hover)).when(i < ids.length - 1, (e) => e.border_b_1().border_color(t.border)).child(div().w(20).flex_none().text_size(11).text_color(t.dim).child(String(i + 1))).child(h_flex().flex_1().min_w_0().gap(8).items_center().child(div().text_color(t.foreground).child(label(id, d.names))).when(label(id, d.names).toLowerCase() !== id.toLowerCase(), (e) => e.child(div().text_size(11).text_color(t.dim).child(id)))).child(h_flex().gap(2).flex_none().child(icon(`up-${list}-${i}`, "\u2191", i > 0, false, (cx) => this.draft(cx, { [list]: move(i, -1) }))).child(icon(`down-${list}-${i}`, "\u2193", i < ids.length - 1, false, (cx) => this.draft(cx, { [list]: move(i, 1) }))).child(icon(`rm-${list}-${i}`, "\u2715", list === "filters" || list === "context" || ids.length > 1, true, (cx) => this.draft(cx, { [list]: ids.filter((_, j) => j !== i) }))))
    );
    const addable = KNOWN_FIELDS.filter((f) => !ids.includes(f));
    const pill = (f) => div().id(`add-${list}-${f}`).px(8).py(3).rounded(12).flex_none().border_1().border_dashed().border_color(t.border).text_size(12).text_color(t.muted).cursor_pointer().hover((h) => h.bg(t.hover).text_color(t.foreground)).on_click((_, cx) => this.draft(cx, { [list]: [...ids, f] })).child(`+ ${label(f, d.names)}`);
    return this.section(
      title,
      desc,
      v_flex().w_full().border_1().border_color(t.border).rounded(8).overflow_hidden().children(ids.length ? ids.map(row) : [div().px(10).py(6).text_color(t.muted).child("No fields.")]),
      v_flex().gap(8).child(div().text_size(12).text_color(t.muted).child("Add field")).when(addable.length > 0, (e) => e.child(h_flex().gap(6).items_center().flex_wrap().children(addable.map(pill)))).child(h_flex().gap(8).items_center().child(div().flex_1().child(this.textField(this.fieldInput[list]))).child(div().id(`add-custom-${list}`).px(12).py(6).rounded(6).flex_none().cursor_pointer().border_1().border_color(t.border).bg(t.raised).text_color(t.foreground).hover((h) => h.bg(t.hover)).on_click((_, cx) => this.addField(cx, list)).child("Add")))
    );
  }
  textField(state) {
    const t = theme();
    return Input.new(state).px(10).py(6).rounded(6).bg(t.input).border_1().border_color(t.border).text_color(t.foreground);
  }
  // Which agent starts, what is put before every task, and where it starts by default.
  agentSection(d) {
    const t = theme();
    let typed = [];
    try {
      typed = splitCommand(this.commandInput.value());
    } catch {
    }
    const installed = this.agents.filter((a) => a.installed);
    const pick = (cx, run2) => {
      this.commandInput.set_value(joinCommand(run2));
      cx.notify();
    };
    const row = (title, ...body) => v_flex().gap(6).child(div().text_size(12).text_color(t.muted).child(title)).children(body);
    return this.section(
      "Agent",
      'The agent "Send to agent" starts, and the defaults of its task.',
      row("Installed agents", h_flex().gap(6).items_center().flex_wrap().children(installed.length ? installed.map((a, i) => chip(`agent-pick-${i}`, a.name, sameArgv(a.run, typed), (cx) => pick(cx, a.run))) : [div().text_color(t.muted).child("No installed agents found.")])),
      row("Command, then arguments (the task is added as the last one)", this.textField(this.commandInput)),
      row("Prompt (sent before the issue in every task)", this.textArea(this.promptInput, false)),
      row("Default folder (used until you pick another in the dialog)", this.textField(this.agentFolderInput))
    );
  }
  // Edit the settings panel, as one card per config key.
  settingsPanel(d) {
    const t = theme();
    const toggle = (b) => d.boards.includes(b) ? d.boards.filter((x) => x !== b) : [...d.boards, b];
    const ids = [...d.available.map((b) => b.id), ...d.boards.filter((id) => !d.available.some((b) => b.id === id))];
    const pill = (id) => {
      const on = d.boards.includes(id);
      const name = d.available.find((b) => b.id === id)?.name ?? `#${id}`;
      return div().id(`sb-${id}`).px(10).py(4).rounded(14).flex_none().border_1().cursor_pointer().border_color(on ? t.accent : t.border).bg(on ? t.selected : t.raised).text_color(on ? t.foreground : t.muted).hover((h) => h.bg(on ? t.selected : t.hover)).on_click((_, cx) => this.draft(cx, { boards: toggle(id) })).child(on ? `\u2713 ${name}` : name);
    };
    const note = (text2) => div().px(10).py(6).rounded(6).border_1().border_color(t.blocked).text_color(t.blocked).text_size(12).child(text2);
    const boards = this.section(
      "Boards",
      "Boards shown in the board picker. None selected shows every board in the project.",
      d.boardsError ? note(d.boardsError) : h_flex().gap(6).items_center().flex_wrap().children(ids.map(pill)),
      ...d.boards.length || d.boardsError ? [] : [div().text_size(12).text_color(t.muted).child("None selected: all boards in the project.")]
    );
    const creds = this.section("Credentials", "Path to the JSON file with site, email, token and project.", this.textField(this.credsInput));
    const save = div().id("save").px(14).py(6).rounded(6).flex_none().font_semibold().bg(t.accent).text_color(t.accent_foreground).when(d.saving, (e) => e.opacity(0.6)).when(!d.saving, (e) => e.cursor_pointer().hover((h) => h.bg(t.solid)).on_click((_, cx) => this.save(cx))).child(d.saving ? "Saving\u2026" : "Save");
    const cancel = div().id("cancel").px(14).py(6).rounded(6).flex_none().cursor_pointer().text_color(t.muted).hover((h) => h.bg(t.hover).text_color(t.foreground)).on_click((_, cx) => this.closeSettings(cx)).child("Cancel");
    const header = h_flex().w_full().items_center().gap(12).child(v_flex().flex_1().min_w_0().gap(2).child(div().text_size(18).font_semibold().text_color(t.foreground).child("Jira settings")).child(div().text_size(12).text_color(t.muted).child(this.snapshot?.path ?? ""))).child(h_flex().gap(6).flex_none().child(cancel).child(save));
    return v_flex().id("settings").size_full().bg(t.canvas).text_size(13).overflow_y_scroll().items_center().child(v_flex().w_full().max_w(720).mx_auto().p(24).gap(20).child(header).when(!!d.error, (e) => e.child(note(d.error))).child(boards).children(LISTS.flatMap(([list, title, desc]) => list === "context" ? [this.agentSection(d), this.fieldSection(d, list, title, desc)] : [this.fieldSection(d, list, title, desc)])).child(creds));
  }
  selectBoard(cx, board) {
    const s = this.ready();
    if (!s || s.board.id === board.id) return;
    this.run(cx, "Loading board\u2026", (gen) => this.loadBoard(s.boards, board, gen));
  }
  toggleSprint(cx, sprint) {
    const s = this.ready();
    if (!s) return;
    const picked = s.sprints.filter((p) => p.id === sprint.id !== s.picked.some((q) => q.id === p.id));
    if (!picked.length) return;
    localStorage.setItem(this.lastSprint(), picked.map((p) => p.id).join(","));
    this.run(cx, "Loading sprint\u2026", async () => ({ ...s, picked, cards: await this.client.issues(s.board, picked, this.boardFields()), notice: null }));
  }
  moveBy(cx, key, step) {
    const s = this.ready();
    const card = s?.cards.find((c) => c.key === key);
    const from = s?.columns.findIndex((c) => card && c.statusIds.includes(card.statusId)) ?? -1;
    if (from >= 0) this.move(cx, key, from + step);
  }
  // Move a card to column `to` by taking the Jira transition whose target status is in that column.
  move(cx, key, to) {
    const s = this.ready();
    const client = this.client;
    if (!s || !client) return;
    const card = s.cards.find((c) => c.key === key);
    const from = s.columns.findIndex((c) => card && c.statusIds.includes(card.statusId));
    const target = s.columns[to];
    if (!card || from < 0 || !target || to === from) return;
    const gen = ++this.gen;
    const notice = (text2) => ({ ...this.ready() ?? s, notice: text2 });
    cx.spawn(async (cx2) => {
      try {
        const via = (await client.transitions(key)).find((t) => target.statusIds.includes(t.toId));
        if (!via) {
          if (gen === this.gen) this.set(cx2, notice(`${key} can't move to "${target.name}": no Jira transition leads there from its current status`));
          return;
        }
        await client.transition(key, via.id);
        if (gen !== this.gen) return;
        this.set(cx2, { ...notice(null), cards: s.cards.map((c) => c.key === key ? { ...c, statusId: via.toId } : c) });
        const cards = await client.issues(s.board, s.picked, this.boardFields());
        if (gen === this.gen) this.set(cx2, { ...notice(null), cards });
      } catch (e) {
        if (gen === this.gen) this.set(cx2, notice(`moving ${key} to "${target.name}" failed: ${messageOf(e)}`));
      }
    });
  }
  render() {
    const t = theme();
    const root = v_flex().id("jira").size_full().bg(t.surface).p(10).gap(8).text_size(13).relative().on_mouse_move((e, cx) => {
      const g = this.scrollGrab;
      if (g) {
        const dy = this.zoomed(e.position.y - g.startY);
        const sc = this.scroll.get(g.column);
        if (sc) this.setScroll(g.column, g.via === "pan" ? g.startOffset - dy : g.startOffset + dy * sc.content / sc.viewport, cx);
        return;
      }
      const d2 = this.drag;
      if (!d2 || d2.at?.x === e.local_position.x && d2.at.y === e.local_position.y) return;
      this.drag = { ...d2, at: e.local_position };
      cx.notify();
    }).on_mouse_up("left", (_, cx) => {
      this.endDrag(cx);
      this.endScrollGrab(cx);
    }).on_mouse_up("middle", (_, cx) => this.endScrollGrab(cx)).on_mouse_down("right", (e, cx) => {
      const m = this.menu;
      if (m && e.local_position) this.overlay = m.at ? null : { ...m, at: e.local_position };
      if (this.menu?.at) this.menuFocus.focus();
      cx.notify();
    }).on_hover((hovered, cx) => {
      if (!hovered) {
        this.endDrag(cx);
        this.endScrollGrab(cx);
      }
    });
    if (this.settings) return this.settingsPanel(this.settings);
    const s = this.state;
    const tracked = trackAgents(terminals(), this.site);
    if (s.kind === "loading") return root.child(div().text_color(t.muted).child(s.what));
    if (s.kind === "error") {
      return root.child(div().text_color(t.blocked).font_semibold().child("Jira can't load")).child(div().text_color(t.foreground).child(s.message)).child(h_flex().gap(6).child(this.button("retry", "\u21BB Retry", (cx) => this.reload(cx))).children(this.updateButton()).child(this.button("settings", "\u2699", (cx) => this.openSettings(cx))).child(this.reportButton()));
    }
    root.child(
      h_flex().gap(6).items_center().children(s.boards.map((b) => chip(`board-${b.id}`, b.name, b.id === s.board.id, (cx) => this.selectBoard(cx, b)))).child(div().flex_1()).child(this.reportButton()).children(this.updateButton()).child(this.button("settings", "\u2699", (cx) => this.openSettings(cx))).child(this.button("reload", "\u21BB", (cx) => this.reload(cx)))
    );
    if (s.board.type === "scrum") {
      root.child(
        s.sprints.length ? h_flex().gap(6).items_center().children(s.sprints.map((sp) => chip(`sprint-${sp.id}`, sp.name, s.picked.some((p) => p.id === sp.id), (cx) => this.toggleSprint(cx, sp)))) : div().text_color(t.muted).child("No active or future sprints")
      );
    }
    const filters = this.filterRow(s);
    if (filters) root.child(filters);
    if (s.notice) root.child(div().text_color(t.blocked).child(s.notice));
    root.child(
      h_flex().flex_1().min_h_0().gap(8).items_stretch().children(s.columns.map((col, i) => this.column(s, col, i, tracked)))
    );
    const d = this.drag;
    const lifted = d?.at && s.cards.find((c) => c.key === d.key);
    if (d?.at && lifted) {
      root.child(this.cardBody(lifted).absolute().left(d.at.x - d.grab.x).top(d.at.y - d.grab.y).w(d.size.width).shadow_lg().border_color(t.selected));
    }
    if (this.detail) root.child(this.detailOverlay(this.detail, tracked));
    if (this.menu?.at) root.child(this.cardMenu(this.menu.key, this.menu.at, tracked.get(this.menu.key)));
    if (this.send) root.child(this.sendOverlay(this.send));
    return root;
  }
  visible(cards) {
    const active = [...this.filter].filter(([id, v]) => v.size && this.config.filters.includes(id));
    return active.length ? cards.filter((c) => active.every(([id, v]) => filterValues(id, c).some((x) => v.has(x)))) : cards;
  }
  toggleFilter(cx, id, value) {
    const next = new Map(this.filter);
    const set = new Set(next.get(id));
    if (!set.delete(value)) set.add(value);
    next.set(id, set);
    this.filter = next;
    cx.notify();
  }
  // One caption and a row of toggle chips per filter field; values are the loaded cards' plus any still selected.
  filterRow(s) {
    const t = theme();
    const ids = this.config.filters;
    if (!ids.length) return null;
    const last = /* @__PURE__ */ new Set(["Unassigned", "None"]);
    const groups = ids.map((id) => {
      const picked = this.filter.get(id) ?? /* @__PURE__ */ new Set();
      const values = [.../* @__PURE__ */ new Set([...s.cards.flatMap((c) => filterValues(id, c)), ...picked])].sort((a, b) => +last.has(a) - +last.has(b) || a.localeCompare(b));
      return h_flex().gap(6).items_center().flex_wrap().child(div().text_size(11).font_semibold().text_color(t.dim).child(this.label(id).toUpperCase())).children(values.map((v) => chip(
        `filter-${id}-${v}`,
        PERSON_FIELDS.has(id) && !last.has(v) ? h_flex().gap(6).items_center().child(avatar(v, 16)).child(v) : v,
        picked.has(v),
        (cx) => this.toggleFilter(cx, id, v)
      )));
    });
    const any = ids.some((id) => this.filter.get(id)?.size);
    return h_flex().gap(12).items_center().flex_wrap().children(groups).when(any, (e) => e.child(this.button("filter-clear", "Clear", (cx) => {
      this.filter = /* @__PURE__ */ new Map();
      cx.notify();
    })));
  }
  endDrag(cx) {
    if (!this.drag) return;
    this.drag = null;
    cx.notify();
  }
  zoomed(px) {
    const z = settings().zoom;
    return px / (typeof z === "number" && z > 0 ? z : 1);
  }
  clampScroll(sc) {
    return Math.max(0, Math.min(sc.offset, sc.content - sc.viewport));
  }
  showBar(column, cx) {
    this.barShown.add(column);
    this.barHide.get(column)?.cancel();
    this.barHide.set(column, cx.timer.after(1e3, (acx) => {
      this.barHide.delete(column);
      if (this.scrollGrab?.column === column) return;
      this.barShown.delete(column);
      acx.notify();
    }));
  }
  setScroll(column, offset, cx) {
    const sc = this.scroll.get(column) ?? { offset: 0, viewport: 0, content: 0 };
    this.scroll.set(column, { ...sc, offset: this.clampScroll({ ...sc, offset }) });
    this.showBar(column, cx);
    cx.notify();
  }
  measure(column, key, px, cx) {
    const sc = this.scroll.get(column) ?? { offset: 0, viewport: 0, content: 0 };
    const size = this.zoomed(px);
    if (sc[key] === size) return;
    const next = { ...sc, [key]: size };
    this.scroll.set(column, { ...next, offset: this.clampScroll(next) });
    cx.notify();
  }
  endScrollGrab(cx) {
    const g = this.scrollGrab;
    if (!g) return;
    this.scrollGrab = null;
    this.showBar(g.column, cx);
  }
  button(id, label2, onClick) {
    const t = theme();
    return div().id(id).px(8).py(3).rounded(6).cursor_pointer().flex_none().bg(t.raised).text_color(t.foreground).hover((h) => h.bg(t.hover)).on_click((_, cx) => onClick(cx)).child(label2);
  }
  reportButton() {
    return this.button("report", "\u2691 Report issue", (cx) => cx.open_url(ISSUES_URL));
  }
  column(s, col, index, tracked) {
    const t = theme();
    const all = s.cards.filter((c) => col.statusIds.includes(c.statusId));
    const cards = this.visible(all);
    const drag = this.drag;
    const target = !!drag && drag.over === index && drag.from !== index;
    return v_flex().id(`col-${index}`).flex_1().h_full().min_w_0().min_h_0().gap(6).p(6).rounded(8).bg(target ? t.selected : t.canvas).on_mouse_move((_, cx) => {
      if (!this.drag || this.drag.over === index) return;
      this.drag = { ...this.drag, over: index };
      cx.notify();
    }).on_mouse_up("left", (e, cx) => {
      const d = this.drag;
      if (!d) return;
      this.drag = null;
      cx.notify();
      if (Math.hypot(e.position.x - d.press.x, e.position.y - d.press.y) < CLICK_SLOP) this.openDetail(cx, d.key);
      else if (d.from !== index) this.move(cx, d.key, index);
    }).child(this.header(s, col, index, cards.length, all.length)).child(this.cardList(index, cards.map((c) => this.card(s, c, index, tracked.get(c.key)))));
  }
  header(s, col, index, shown, total) {
    const t = theme();
    const count2 = shown === total ? `${shown}` : `${shown} / ${total}`;
    const color = col.status ? resolveColor(this.config.colors, col.status) : null;
    if (!color) return div().text_color(t.muted).font_semibold().child(`${col.name} \xB7 ${count2}`);
    return h_flex().gap(6).items_center().child(div().size(8).flex_none().rounded_full().bg(color)).child(div().text_color(color).font_semibold().child(col.name)).child(div().text_color(t.dim).child(count2));
  }
  cardList(index, cards) {
    const t = theme();
    const sc = this.scroll.get(index) ?? { offset: 0, viewport: 0, content: 0 };
    const offset = this.clampScroll(sc);
    const max = sc.content - sc.viewport;
    const thumb = Math.min(sc.viewport, Math.max(24, sc.viewport * sc.viewport / Math.max(1, sc.content)));
    const grab = (via) => (e, cx) => {
      if (this.overlay) return;
      this.scrollGrab = { column: index, via, startY: e.position.y, startOffset: offset };
      this.showBar(index, cx);
      cx.stop_propagation();
      cx.notify();
    };
    return div().id(`col-${index}-scroll`).relative().flex_1().min_h_0().child(div().id(`col-${index}-cards`).size_full().overflow_hidden().on_size_change((size, cx) => this.measure(index, "viewport", size.height, cx)).on_scroll_wheel((e, cx) => this.setScroll(index, offset - e.delta.y, cx)).on_mouse_down("middle", grab("pan")).child(v_flex().relative().top(-offset).gap(6).on_size_change((size, cx) => this.measure(index, "content", size.height, cx)).children(cards))).when(max > 0 && (this.barShown.has(index) || this.scrollGrab?.column === index), (e) => e.child(
      div().id(`col-${index}-thumb`).absolute().right(0).top(max > 0 ? offset / max * (sc.viewport - thumb) : 0).w(6).h(thumb).rounded(3).bg(this.scrollGrab?.via === "thumb" ? t.dim : t.border).on_mouse_down("left", grab("thumb"))
    ));
  }
  cardBody(card) {
    const t = theme();
    const shown = card.dev ? card : { ...card, dev: this.devSummaries.get(card.id) };
    const lines = this.config.card.map((id) => ({ id, text: renderField(id, shown) })).filter((l) => l.text);
    const stripe = resolveColor(this.config.colors, statusOf(this.ready()?.statuses ?? /* @__PURE__ */ new Map(), card));
    return v_flex().gap(2).p(8).rounded(6).bg(t.raised).border_1().border_color(t.border).when(!!stripe, (e) => e.relative().overflow_hidden().pl(13).child(div().absolute().left(0).top(0).bottom(0).w(3).bg(stripe))).children(lines.map((l) => div().text_color(l.id === "summary" ? t.foreground : t.muted).child(l.text)));
  }
  card(s, card, column, agent) {
    const t = theme();
    const arrow = (dir, step) => {
      const enabled = column + step >= 0 && column + step < s.columns.length;
      return div().id(`mv-${card.key}-${dir}`).px(8).rounded(4).text_color(enabled ? t.foreground : t.dim).when(enabled, (e) => e.cursor_pointer().hover((h) => h.bg(t.hover)).on_click((_, cx) => this.move(cx, card.key, column + step))).on_mouse_down("left", this.keepPressOffCard).child(dir);
    };
    return this.cardBody(card).id(`card-${card.key}`).when(this.drag?.key === card.key, (e) => e.opacity(0.25)).when(!!this.drag, (e) => e.cursor_grabbing()).when(!this.drag, (e) => e.cursor_grab()).on_mouse_down("left", (e, cx) => {
      if (this.overlay || !e.local_position || !e.bounds) return;
      this.drag = { key: card.key, from: column, over: column, grab: e.local_position, size: { width: e.bounds.width, height: e.bounds.height }, press: e.position, at: null };
      cx.notify();
    }).on_mouse_down("right", () => {
      this.overlay = { kind: "menu", key: card.key, at: null };
    }).child(h_flex().items_center().gap(4).when(!!agent, (e) => e.child(this.agentBadge(agent, `agent-${card.key}`, false))).child(div().flex_1()).child(arrow("\u2039", -1)).child(arrow("\u203A", 1)));
  }
};
export {
  Jira as default
};
