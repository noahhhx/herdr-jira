// The Jira mod: pick a board and sprints, see their issues in the board's
// columns, move one to another column. scripts/dev-load bundles this
// into mods/jira/main.js and installs it as ~/.config/herdr-app/mods/jira.

import { View, div } from "gpui-kit";
import type { Color, Context, Task, Element, FocusHandle, Point, Size } from "gpui-kit";
import { Input, InputState, Textarea, TextareaState, TextView, h_flex, v_flex } from "gpui-base";
import { checking, exec, hc, knownAgents, nextCommand, notify, panes, pickFolder, readTextFile, run, settings, spaces, terminals } from "herdr";
import { buildTask, joinCommand, launchArgs, newId, spaceFor, splitCommand, trackAgents } from "./agent";
import type { TrackedAgent } from "./agent";
import { DEFAULT_CONFIG, expand, loadConfig, loadCredentials, locateConfig, parseConfig, saveConfig } from "./config";
import { pickColorSpec, type AgentConfig, type ColorsConfig, type Config } from "./config";
import { KNOWN_FIELDS, commentsOf, descriptionOf, editValue, filterValues, jiraFields, label as fieldLabel, mayHaveDev, renderField, textToAdf } from "./fields";
import { JiraClient } from "./jira";
import type { Assignee, Board, Card, Column, DevDetail, DevSummary, FieldEditor, PrState, Sprint, StatusInfo } from "./jira";
import { findSkills, defaultSelection } from "./skills";
import type { Skill } from "./skills";
import { theme, type ThemeColor } from "./theme";
import { VERSION, install, latestVersion, newer } from "./update";

interface Ready {
  kind: "ready";
  boards: Board[];
  board: Board;
  columns: Column[];
  statuses: Map<string, StatusInfo>; // by status id
  sprints: Sprint[]; // empty unless the board is scrum
  picked: Sprint[]; // selected sprints in board order; empty unless the board is scrum
  cards: Card[];
  notice: string | null;
}
// Whether a newer release exists, and how installing it is going.
type Update = { kind: "current" } | { kind: "available"; tag: string } | { kind: "installing"; tag: string } | { kind: "failed"; tag: string; message: string };
type State = { kind: "loading"; what: string } | { kind: "error"; message: string } | Ready;

// The settings panel's working copy; edits replace it, Save writes it.
interface Draft {
  boards: number[];
  card: string[];
  detail: string[];
  filters: string[];
  context: string[];
  colors: ColorsConfig; // config file only: carried from what was read, so Save keeps it
  skills: AgentConfig["skills"]; // likewise
  detailWidth: number; // likewise
  detailShowEmpty: string[]; // likewise
  detailEditable: string[]; // likewise
  names: Record<string, string>; // likewise; field labels below use it
  available: Board[]; // every board of the project, fetched on open, so boards outside the config can be picked
  boardsError: string | null; // why `available` couldn't be fetched
  error: string | null;
  saving: boolean;
}

type FieldList = "card" | "detail" | "filters" | "context";
const LISTS: [FieldList, string, string][] = [
  ["card", "Card fields", "Fields on each card, top to bottom."],
  ["detail", "Detail fields", "Rows in the issue detail view."],
  ["filters", "Board filters", "Fields you can filter the board by."],
  ["context", "Agent context", "Fields of the issue put in the task sent to an agent, in this order. The dialog can untick them per task."],
];
const ISSUES_URL = "https://github.com/noahhhx/herdr-jira/issues/new/choose";
const CLICK_SLOP = 4; // px a press may move and still be a click

// What is drawn over the board: one at a time, each with its own focus handle. (Settings replace the board itself.)
type Overlay = (Detail & { kind: "detail" }) | (Send & { kind: "send" }) | { kind: "menu"; key: string; at: Point | null };

type DevView = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; detail: DevDetail };
const DEV_CONCURRENCY = 4; // summary requests in flight at once
type DetailView = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; card: Card };
interface Detail {
  key: string;
  gen: number; // bumped by every open; a result for an older one is dropped
  view: DetailView;
  dev: DevView | null; // the Development section; null unless `development` is in config.detail
  editing: "description" | { field: string } | null; // which editor is open; a field's is its dropdown (select) or input (text, number)
  meta: Map<string, FieldEditor>; // how Jira lets each detailEditable field be edited on this issue; a field not in it is read-only
  fieldError: { field: string; message: string } | null; // why the last write of a custom field failed, shown on its row
  picker: Picker | null; // the assignee picker, when open
  pending: Mutation["kind"] | null; // the write in flight; controls are disabled meanwhile
  error: string | null; // why the last write (or a label check) failed, shown in the overlay
}

// The assignee picker: `users` is null while the list loads. `gen` drops the answer of an older search.
interface Picker {
  gen: number;
  query: string; // what Jira was asked; it also matches emails, so its answer isn't filtered again by name
  users: Assignee[] | null;
  error: string | null;
}

// Every write the overlay can make; `mutate` maps each to its Jira call.
type Mutation =
  | { kind: "comment"; text: string }
  | { kind: "description"; text: string }
  | { kind: "addLabel"; label: string }
  | { kind: "removeLabel"; label: string }
  | { kind: "assign"; accountId: string | null }
  | { kind: "setField"; field: string; value: unknown }; // value as Jira's edit endpoint takes it; null clears

// The "Send to agent" dialog: the issue fetched with every field a context chip can carry, and the choices made so far.
interface Send {
  key: string;
  gen: number; // bumped by every open; a result for an older one is dropped
  view: DetailView;
  context: Set<string>; // field ids whose values go into the task
  command: string[]; // the agent's argv
  skills: Skill[] | null; // the skills found for the folder; null while scanning
  selected: Set<string>; // SKILL.md paths of the chosen ones
  pending: boolean; // the agent is being started
  error: string | null;
}
type KnownAgent = Awaited<ReturnType<typeof knownAgents>>[number];
const sameArgv = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const CONTEXT_FIELDS = KNOWN_FIELDS.filter((id) => id !== "key" && id !== "summary" && id !== "development"); // development is a count badge, not text for an agent
const RECENT_FOLDERS = 5;

// Where the detail overlay puts a configured field: the header, the footer, or (anything else) the body.
const HEADER_FIELDS = new Set(["key", "summary", "issuetype", "status"]);
const FOOTER_FIELDS = new Set(["created", "updated"]);
const PERSON_FIELDS = new Set(["assignee", "reporter"]);
const LONG_FIELDS = new Set(["description", "comment", "development"]); // full-width sections below the property grid
const EDITABLE_FIELDS = new Set(["labels", "description", "comment"]); // shown even when empty, so the first one can be added
const OWN_EDITORS = new Set([...EDITABLE_FIELDS, ...HEADER_FIELDS, ...FOOTER_FIELDS, ...PERSON_FIELDS, "development"]); // fields detailEditable can't give an editor: they have one of their own, or none
const PRIORITY_TONE: Record<string, "blocked" | "working" | "accent"> = { Highest: "blocked", High: "blocked", Medium: "working", Low: "accent", Lowest: "accent" };

// A theme color at `alpha` opacity; theme colors are #rrggbb or #rrggbbaa.
const tint = (c: Color, alpha: number): Color => `${c.slice(0, 7)}${Math.round(alpha * 255).toString(16).padStart(2, "0")}` as Color;
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
// The status of a card: Jira's full status list by id, else the one the issue carries.
const statusOf = (statuses: Map<string, StatusInfo>, card: Card): StatusInfo => {
  const known = statuses.get(card.statusId);
  if (known) return known;
  const status = card.fields.status as { name?: string; statusCategory?: { key?: string } } | undefined;
  return { name: status?.name ?? "", category: status?.statusCategory?.key ?? "new" };
};
// The color of a status; theme names resolve now, so a theme switch applies. null means "none".
// One resolver feeds the column header, the card stripe and the detail pill.
const resolveColor = (colors: ColorsConfig, status: StatusInfo): Color | null => {
  const spec = pickColorSpec(colors, status.name, status.category);
  return spec === "none" ? null : spec.startsWith("#") ? (spec as Color) : theme()[spec as ThemeColor];
};
const caption = (text: string) => div().text_size(11).font_semibold().text_color(theme().dim).child(text.toUpperCase());
const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const paragraphs = (id: string, text: string) => div().w_full().min_w_0().text_color(theme().foreground).line_height(1.6)
  .child(TextView.html(`text-${id}`, text.split(/\n{2,}/).map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`).join("")).selectable(true));
// Initials on a color picked from the name, so one person is one color everywhere.
const avatar = (name: string, size: number) => {
  const t = theme();
  const hue = t[`ansi${1 + [...name].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7) % 6}` as `ansi${1 | 2 | 3 | 4 | 5 | 6}`];
  return div().size(size).flex_none().rounded_full().flex().items_center().justify_center().text_size(Math.round(size * 0.42)).font_semibold()
    .bg(tint(hue, 0.28)).text_color(t.foreground).child(initials(name));
};

const statusColor = (status: TrackedAgent["status"]): Color => {
  const t = theme();
  return status === null ? t.unknown : t[status];
};
const focusAgent = (a: TrackedAgent) => run("agent.focus", { terminal: a.address });

const labelsOf = (card: Card): string[] => (Array.isArray(card.fields.labels) ? card.fields.labels.filter((l): l is string => typeof l === "string") : []);
const editingField = (d: Detail): string | null => (typeof d.editing === "object" && d.editing ? d.editing.field : null);
// The option ids a select or multi-select field holds: its value is an option, or a list of them.
const optionIds = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).flatMap((o) => (typeof o === "object" && o !== null && typeof (o as { id?: unknown }).id === "string" ? [(o as { id: string }).id] : []));
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const chip = (id: string, label: string | Element, active: boolean, onClick: (cx: Context) => void) => {
  const t = theme();
  return div().id(id).px(8).py(3).rounded(6).cursor_pointer().flex_none()
    .bg(active ? t.selected : t.raised).text_color(active ? t.foreground : t.muted)
    .hover((h) => h.bg(t.hover)).on_click((_, cx) => onClick(cx)).child(label);
};
const rememberedIds = (key: string): number[] =>
  (localStorage.getItem(key) ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0);
const remembered = (key: string): number | null => {
  const n = Number(localStorage.getItem(key));
  return Number.isInteger(n) && n > 0 ? n : null;
};

export default class Jira extends View {
  private state: State = { kind: "loading", what: "Loading…" };
  private config: Config | null = null;
  private upd: Update = { kind: "current" };
  private settings: Draft | null = null; // null = board view
  private settingsGen = 0; // bumped by every open/close; async work from an older panel is dropped
  private openSections = new Set<string>(); // titles of the expanded settings cards; the rest show only their header
  private snapshot: { path: string; text: string | null } | null = null; // the file the draft was read from
  private credsInput!: InputState; // retained text state: created in init, never in render
  private fieldInput!: Record<FieldList, InputState>;
  private client: JiraClient | null = null;
  private filter = new Map<string, Set<string>>(); // filter field id -> selected values; kept across board, sprint and reload
  private gen = 0; // bumped by every load; a result from an older one is dropped
  private drag: { key: string; from: number; over: number; grab: Point; size: Size; press: Point; at: Point | null } | null = null; // a card being dragged, the column under the pointer, the pointer in the root; `press` tells a click from a drag
  private scroll = new Map<number, { offset: number; viewport: number; content: number }>(); // each column's script-owned scroll, in layout px
  private scrollGrab: { column: number; via: "thumb" | "pan"; startY: number; startOffset: number } | null = null;
  private barShown = new Set<number>(); // columns whose scrollbar is showing
  private barHide = new Map<number, Task>(); // each column's pending hide
  private overlay: Overlay | null = null; // the issue, the send dialog or the card menu over the board; opening one replaces the other
  private get detail() { return this.overlay?.kind === "detail" ? this.overlay : null; }
  private get send() { return this.overlay?.kind === "send" ? this.overlay : null; }
  private get menu() { return this.overlay?.kind === "menu" ? this.overlay : null; } // `at` stays null until the root, which the pointer is measured against, sees the press
  private detailGen = 0;
  private pressInDetail = false; // set by the issue panel's press handler, which runs before the backdrop's
  // Presses reach the board even under an overlay, and stopping one there would cancel a text selection in the overlay.
  private keepPressOffCard = (_: unknown, cx: Context) => { if (!this.overlay) cx.stop_propagation(); };
  private devSummaries = new Map<string, DevSummary>(); // issue id -> its development summary, kept across board refreshes until a reload
  private devQueue: Card[] = []; // cards waiting for a summary
  private devPending = new Set<string>(); // ids queued or in flight
  private devWorkers = 0;
  private devEpoch = 0; // bumped by every reload; a summary fetched before it is dropped
  private detailFocus!: FocusHandle; // so Esc reaches the overlay
  private commentInput!: TextareaState; // the overlay's retained text state: created in init, never in render
  private descriptionInput!: TextareaState;
  private labelInput!: InputState;
  private valueInput!: InputState; // the editor of a text or number field (a multi-line text field uses valueArea)
  private valueArea!: TextareaState;
  private assigneeInput!: InputState; // the assignee picker's search box
  private pickerGen = 0;
  private commandInput!: InputState; // the settings panel's agent fields: retained, created in init
  private promptInput!: TextareaState;
  private agentFolderInput!: InputState;
  private menuFocus!: FocusHandle; // so Esc reaches the menu
  private sendGen = 0;
  private skillsGen = 0; // bumped by every skill scan; a result from an older one is dropped
  private scanned: string | null = null; // the folder the dialog's skills were last scanned for
  private sendFocus!: FocusHandle;
  private folderInput!: InputState;
  private extraInput!: TextareaState;
  private agents: KnownAgent[] = []; // the programs Herdr can start as agents; refreshed when the dialog opens
  private shell: string | null = null; // the user's login shell, which runs the agent
  private site = ""; // remembered board/sprint are per site, so the fake doesn't inherit real board ids

  private lastBoard = () => `jira.board@${this.site}`;
  private lastSprint = () => `jira.sprint@${this.site}`;
  private lastFolder = () => `jira.agentFolder@${this.site}`;
  private recentFolders = () => `jira.agentFolders@${this.site}`;

  init(_props: unknown, cx: Context) {
    this.detailFocus = cx.focus_handle();
    this.sendFocus = cx.focus_handle();
    this.menuFocus = cx.focus_handle();
    this.folderInput = InputState.new({ placeholder: "/path/to/project" });
    this.folderInput.on("change", (_, cx) => this.scanSkills(cx)); // typed, Browse and recent chips all land here
    this.extraInput = TextareaState.new({ placeholder: "Anything the agent should know or do beyond the issue…", rows: 3 });
    this.commentInput = TextareaState.new({ placeholder: "Add a comment…", rows: 3 });
    this.descriptionInput = TextareaState.new({ placeholder: "Describe the issue…", rows: 8 });
    this.valueInput = InputState.new({ placeholder: "" });
    this.valueInput.on("submit", (_, cx) => this.saveField(cx));
    this.valueArea = TextareaState.new({ placeholder: "", rows: 5 });
    this.labelInput = InputState.new({ placeholder: "add label" });
    this.labelInput.on("submit", (_, cx) => this.addLabel(cx));
    this.assigneeInput = InputState.new({ placeholder: "Search people (Enter asks Jira)" });
    this.assigneeInput.on("change", (_, cx) => cx.notify()); // the list filters as you type
    this.assigneeInput.on("submit", (_, cx) => this.searchAssignees(cx));
    this.credsInput = InputState.new({ placeholder: DEFAULT_CONFIG.credentials });
    const fieldInput = () => InputState.new({ placeholder: "customfield_10016" });
    this.fieldInput = { card: fieldInput(), detail: fieldInput(), filters: fieldInput(), context: fieldInput() };
    this.commandInput = InputState.new({ placeholder: "pi" });
    this.commandInput.on("change", (_, cx) => cx.notify()); // the pills show which agent the text names
    this.promptInput = TextareaState.new({ placeholder: "Sent before the issue in every task", rows: 4 });
    this.agentFolderInput = InputState.new({ placeholder: "~" });
    this.reload(cx);
    if (!checking()) {
      this.checkUpdate(cx);
      cx.timer.every(6 * 3600 * 1000, (acx) => this.checkUpdate(acx));
    }
    cx.spawn(async (cx) => {
      for (;;) {
        // "reload", "update", "settings", "open KEY", "send KEY" (dialog), "send KEY now", "move KEY next|prev", "filter FIELD VALUE" (toggle), "filter" (clear), "sprint ID" (toggle), "edit FIELD" and "set FIELD VALUE" (in the open issue)
        const raw = await nextCommand();
        const [cmd, key, dir] = raw.split(/[\s:]+/);
        const toggle = /^filter[\s:]+([^\s:]+)[\s:]+(.+)$/.exec(raw);
        const set = /^set[\s:]+([^\s:]+)[\s:]+(.*)$/.exec(raw);
        if (cmd === "reload") this.reload(cx);
        else if (cmd === "update") this.runUpdate(cx);
        else if (toggle) this.toggleFilter(cx, toggle[1]!, toggle[2]!);
        else if (cmd === "filter") this.filter = new Map();
        else if (cmd === "sprint" && key) {
          const sp = this.ready()?.sprints.find((p) => p.id === Number(key));
          if (sp) this.toggleSprint(cx, sp);
        } else if (set) this.setFieldFromText(cx, set[1]!, set[2]!.trim());
        else if (cmd === "edit" && key) this.editField(cx, key);
        else if (cmd === "settings") this.openSettings(cx);
        else if (cmd === "open" && key) this.openDetail(cx, key);
        else if (cmd === "send" && key) (dir === "now" ? this.sendNow(cx, key) : this.openSend(cx, key));
        else if (cmd === "move" && key && (dir === "next" || dir === "prev")) this.moveBy(cx, key, dir === "next" ? 1 : -1);
        cx.notify();
      }
    });
  }

  // Ask GitHub for the newest release; announce it once per tag.
  private checkUpdate(cx: Context) {
    cx.spawn(async (cx) => {
      const tag = await latestVersion();
      if (!tag || !newer(tag, VERSION) || this.upd.kind === "installing") return;
      this.upd = { kind: "available", tag };
      cx.notify();
      if (localStorage.getItem("jira.updateNotified") !== tag) {
        localStorage.setItem("jira.updateNotified", tag);
        notify({ title: `herdr-jira ${tag} is available`, body: `You have v${VERSION}. Click to update.`, level: "info", action: { name: "jira.update" } });
      }
    });
  }

  private runUpdate(cx: Context) {
    const u = this.upd;
    if (u.kind !== "available" && u.kind !== "failed") return;
    const tag = u.tag;
    this.upd = { kind: "installing", tag };
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await install(tag);
        notify({ title: `herdr-jira updated to ${tag}`, body: "Herdr reloads the mod now.", level: "success" });
      } catch (e) {
        this.upd = { kind: "failed", tag, message: messageOf(e) };
        notify({ title: `herdr-jira update to ${tag} failed`, body: messageOf(e), level: "error" });
      }
      cx.notify();
    });
  }

  private updateButton(): Element[] {
    const u = this.upd;
    if (u.kind === "current") return [];
    const t = theme();
    if (u.kind === "installing") return [div().id("update").px(8).py(3).rounded(6).flex_none().bg(t.raised).text_color(t.muted).child("Updating…")];
    return [this.button("update", u.kind === "failed" ? "⬆ Retry update" : `⬆ Update to ${u.tag}`, (cx) => this.runUpdate(cx)).bg(t.selected)];
  }

  private set(cx: Context, state: State) {
    this.state = state;
    this.drag = null;
    this.scrollGrab = null;
    cx.notify();
    if (state.kind === "ready") this.fillDev(cx, state.cards);
  }

  // Fetch development summaries for cards that may have some, after the board has rendered: a few at a time, failures just leave no badge.
  private fillDev(cx: Context, cards: Card[]) {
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
      cx.spawn(async (cx) => {
        // A worker from before a reload stops, so it neither takes the new queue's cards nor drops their results.
        for (let c = epoch === this.devEpoch ? this.devQueue.shift() : undefined; c; c = epoch === this.devEpoch ? this.devQueue.shift() : undefined) {
          try {
            const dev = await client.devSummary(c.id);
            if (epoch === this.devEpoch) {
              this.devSummaries.set(c.id, dev);
              cx.notify();
            }
          } catch {
            // no badge
          }
          if (epoch === this.devEpoch) this.devPending.delete(c.id);
        }
        this.devWorkers--;
      });
    }
  }

  private ready(): Ready | null {
    return this.state.kind === "ready" ? this.state : null;
  }

  // Run a load; only the latest one may touch the state. Errors become the error state.
  private run(cx: Context, what: string, body: (gen: number) => Promise<State | null>) {
    const gen = ++this.gen;
    if (this.state.kind !== "ready") this.set(cx, { kind: "loading", what });
    cx.spawn(async (cx) => {
      try {
        const next = await body(gen);
        if (next && gen === this.gen) this.set(cx, next);
      } catch (e) {
        if (gen === this.gen) this.set(cx, { kind: "error", message: messageOf(e) });
      }
    });
  }

  // Re-read config and credentials, then everything from the boards down.
  reload(cx: Context) {
    this.run(cx, "Loading boards…", async (gen) => {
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
  private boardFields = (): string[] => jiraFields([...this.config!.card, ...this.config!.filters]);

  private async loadBoards(config: Config, project: string): Promise<Board[]> {
    const client = this.client!;
    if (!config.boards.length) return client.listBoards(project);
    return Promise.all(config.boards.map(async (id) => (await client.boardConfiguration(id)).board));
  }

  private async loadBoard(boards: Board[], board: Board, gen: number): Promise<State | null> {
    const client = this.client!;
    const [{ columns: listed }, statuses] = await Promise.all([client.boardConfiguration(board.id), client.statuses()]);
    const columns = listed.map((c) => ({ ...c, status: statuses.get(c.statusIds[0] ?? "") }));
    const sprints = board.type === "scrum" ? await client.sprints(board.id) : [];
    const wanted = rememberedIds(this.lastSprint());
    let picked = sprints.filter((s) => wanted.includes(s.id));
    if (!picked.length) picked = [sprints.find((s) => s.state === "active") ?? sprints[0]].filter((s): s is Sprint => !!s);
    if (gen !== this.gen) return null;
    localStorage.setItem(this.lastBoard(), String(board.id));
    const cards = board.type === "scrum" && !picked.length ? [] : await client.issues(board, picked, this.boardFields());
    return { kind: "ready", boards, board, columns, statuses, sprints, picked, cards, notice: null };
  }

  private draft(cx: Context, patch: Partial<Draft>, g = this.settingsGen) {
    if (this.settings && g === this.settingsGen) this.settings = { ...this.settings, ...patch };
    cx.notify();
  }

  // Open the panel on the file in use. A bad config or credentials file doesn't block it:
  // that is when you need it, so the problem is shown and defaults fill the draft.
  private openSettings(cx: Context) {
    this.overlay = null;
    const g = ++this.settingsGen;
    cx.spawn(async (cx) => {
      const snapshot = await locateConfig();
      if (g !== this.settingsGen) return;
      this.snapshot = snapshot;
      let config = DEFAULT_CONFIG;
      let error: string | null = null;
      try {
        config = parseConfig(this.snapshot.text, this.snapshot.path);
      } catch (e) {
        error = messageOf(e);
      }
      this.credsInput.set_value(config.credentials);
      this.commandInput.set_value(joinCommand(config.agent.command));
      this.promptInput.set_value(config.agent.prompt);
      this.agentFolderInput.set_value(config.agent.folder);
      this.refreshAgents(cx);
      for (const [list] of LISTS) this.fieldInput[list].set_value("");
      this.settings = { boards: config.boards, card: config.card, detail: config.detail, filters: config.filters, context: config.agent.context, colors: config.colors, skills: config.agent.skills, detailWidth: config.detailWidth, detailShowEmpty: config.detailShowEmpty, detailEditable: config.detailEditable, names: config.names, available: [], boardsError: null, error, saving: false };
      cx.notify();
      try {
        const creds = await loadCredentials(config);
        const available = await new JiraClient(creds).listBoards(creds.project);
        this.draft(cx, { available }, g);
      } catch (e) {
        this.draft(cx, { boardsError: messageOf(e) }, g);
      }
    });
  }

  private save(cx: Context) {
    const d = this.settings;
    const snapshot = this.snapshot;
    if (!d || !snapshot || d.saving) return;
    const g = this.settingsGen;
    this.draft(cx, { saving: true, error: null });
    cx.spawn(async (cx) => {
      try {
        await saveConfig(snapshot, { credentials: this.credsInput.value().trim(), boards: d.boards, card: d.card, detail: d.detail, filters: d.filters, detailWidth: d.detailWidth, detailShowEmpty: d.detailShowEmpty, detailEditable: d.detailEditable, names: d.names, colors: d.colors, agent: this.agentDraft(d) });
        if (g === this.settingsGen) this.closeSettings(cx);
        this.reload(cx);
      } catch (e) {
        this.draft(cx, { saving: false, error: messageOf(e) }, g);
      }
    });
  }

  // The agent config as edited; the command is parsed with quotes (a bad one fails the save, and says why).
  private agentDraft(d: Draft): AgentConfig {
    return {
      command: splitCommand(this.commandInput.value()),
      prompt: this.promptInput.value().trim(),
      folder: this.agentFolderInput.value().trim(),
      context: d.context,
      skills: d.skills,
    };
  }

  private closeSettings(cx: Context) {
    this.settingsGen++;
    this.settings = null;
    cx.notify();
  }

  private addField(cx: Context, list: FieldList) {
    const id = this.fieldInput[list].value().trim();
    if (!id || !this.settings) return;
    this.fieldInput[list].set_value("");
    if (!this.settings[list].includes(id)) this.draft(cx, { [list]: [...this.settings[list], id] });
  }

  // Show the issue over the board and fetch its detail fields.
  private openDetail(cx: Context, key: string) {
    const client = this.client;
    const config = this.config;
    if (!client || !config || !this.ready()) return;
    const gen = ++this.detailGen;
    this.overlay = { kind: "detail", key, gen, view: { kind: "loading" }, dev: config.detail.includes("development") ? { kind: "loading" } : null, editing: null, meta: new Map(), fieldError: null, picker: null, pending: null, error: null };
    for (const input of [this.commentInput, this.descriptionInput, this.labelInput, this.assigneeInput, this.valueInput, this.valueArea]) input.set_value("");
    this.detailFocus.focus();
    cx.notify();
    cx.spawn(async (cx) => {
      // The edit screen is asked for in parallel; if Jira refuses it, those rows stay read-only.
      const ids = this.editableIds();
      const [view, meta] = await Promise.all([
        client.issue(key, jiraFields(config.detail)).then((card): DetailView => ({ kind: "ready", card }), (e): DetailView => ({ kind: "error", message: messageOf(e) })),
        ids.length ? client.editMeta(key, ids).catch(() => new Map<string, FieldEditor>()) : new Map<string, FieldEditor>(),
      ]);
      this.patchDetail(cx, gen, { view, meta });
      if (view.kind === "ready" && this.detail?.dev) {
        let dev: DevView;
        try {
          const id = view.card.id;
          const summary = this.devSummaries.get(id) ?? (await client.devSummary(id));
          dev = { kind: "ready", detail: summary.instances.length ? await client.devDetail(id, summary.instances) : { pullRequests: [], branches: [] } };
        } catch (e) {
          dev = { kind: "error", message: messageOf(e) };
        }
        this.patchDetail(cx, gen, { dev });
      }
    });
  }

  private closeDetail(cx: Context) {
    if (this.detail) this.overlay = null;
    cx.notify();
  }

  // Change the open detail, unless a newer one has replaced the one `gen` belongs to.
  private patchDetail(cx: Context, gen: number, patch: Partial<Detail>) {
    const d = this.detail;
    if (d?.gen !== gen) return;
    this.overlay = { ...d, ...patch };
    cx.notify();
  }

  private recent(): string[] {
    try {
      const list: unknown = JSON.parse(localStorage.getItem(this.recentFolders()) ?? "[]");
      return Array.isArray(list) ? list.filter((f): f is string => typeof f === "string").slice(0, RECENT_FOLDERS) : [];
    } catch {
      return [];
    }
  }

  // The folder an agent starts in unless told otherwise: the last one used for this site, else the configured one.
  private defaultFolder(): string {
    return localStorage.getItem(this.lastFolder()) || expand(this.config!.agent.folder);
  }

  // A field's display name, with the config's `names` applied.
  private label = (id: string): string => fieldLabel(id, this.config?.names ?? {});

  // The fields a task may carry: every known one (so each chip has its value), plus what the config names.
  private agentFields = (): string[] => jiraFields([...KNOWN_FIELDS, ...this.config!.agent.context]);

  private contextOrder(ids: Iterable<string>): string[] {
    const set = new Set(ids);
    const configured = this.config!.agent.context.filter((id) => set.has(id));
    const rest = [...KNOWN_FIELDS.filter((id) => set.has(id)), ...[...set].filter((id) => !KNOWN_FIELDS.includes(id))];
    return [...new Set([...configured, ...rest])];
  }

  // The folder as the agent will start in it: expanded, without trailing slashes.
  private folderPath = (raw: string): string => expand(raw.trim()).replace(/(.)\/+$/, "$1");
  private skillsKey = (folder: string) => `jira.agentSkills@${this.site}@${folder}`;

  // Skills under the configured global folders, then (for an absolute folder) its own local ones.
  private async skillsFor(folder: string): Promise<Skill[]> {
    const c = this.config!.agent.skills;
    const roots = [
      ...c.global.map((dir) => ({ dir: expand(dir), group: "global" as const })),
      ...(folder.startsWith("/") ? c.local.map((rel) => ({ dir: `${folder}/${rel.replace(/^\.?\/+/, "")}`, group: "local" as const })) : []),
    ];
    return findSkills(roots, {
      // fs/promises is sandboxed to Herdr's granted roots, so list through ls, as saveConfig does for mkdir
      list: async (dir) => {
        const r = await exec("ls", ["-1A", "--", dir]);
        if (r.code !== 0) throw new Error(r.stderr.trim() || `ls exited ${r.code}`);
        return r.stdout.split("\n").filter(Boolean);
      },
      read: (path) => readTextFile(path),
      // one process for all the links: ~/.claude/skills may point at ~/.agents/skills, or each skill at a repo
      resolve: async (paths) => {
        const r = await exec("realpath", ["-m", "--", ...paths]);
        const lines = r.stdout.split("\n").filter(Boolean);
        return lines.length === paths.length ? lines : paths.slice();
      },
    });
  }

  // What starts selected for a folder: what was chosen there last time (the skills still present), else the configured names.
  private initialSelection(skills: readonly Skill[], folder: string): Set<string> {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(this.skillsKey(folder)) ?? "null");
      if (Array.isArray(saved)) return new Set(skills.filter((s) => saved.includes(s.path)).map((s) => s.path));
    } catch {
      // unreadable memory: use the defaults
    }
    return defaultSelection(skills, this.config!.agent.skills.default);
  }

  // Look for skills again when the dialog's folder changes; a slower, older scan is dropped.
  private scanSkills(cx: Context) {
    const d = this.send;
    if (!d || !this.config) return;
    const folder = this.folderPath(this.folderInput.value());
    if (folder === this.scanned) return;
    this.scanned = folder;
    const gen = ++this.skillsGen;
    this.patchSend(cx, d.gen, { skills: null, selected: new Set() });
    cx.spawn(async (cx) => {
      const skills = await this.skillsFor(folder).catch(() => []);
      if (gen === this.skillsGen) this.patchSend(cx, d.gen, { skills, selected: this.initialSelection(skills, folder) });
    });
  }

  private refreshAgents(cx: Context) {
    cx.spawn(async (cx) => {
      try {
        this.agents = await knownAgents();
      } catch {
        // keep the last list; the config's own command is always offered
      }
      cx.notify();
    });
  }

  private openSend(cx: Context, key: string) {
    const client = this.client;
    const config = this.config;
    if (!client || !config || !this.ready()) return;
    const gen = ++this.sendGen;
    this.overlay = { kind: "send", key, gen, view: { kind: "loading" }, context: new Set(config.agent.context), command: config.agent.command, skills: null, selected: new Set(), pending: false, error: null };
    this.scanned = null;
    this.folderInput.set_value(this.defaultFolder());
    this.scanSkills(cx);
    this.extraInput.set_value("");
    this.sendFocus.focus();
    this.refreshAgents(cx);
    cx.notify();
    cx.spawn(async (cx) => {
      let view: DetailView;
      try {
        view = { kind: "ready", card: await client.issue(key, this.agentFields()) };
      } catch (e) {
        view = { kind: "error", message: messageOf(e) };
      }
      this.patchSend(cx, gen, { view });
    });
  }

  private closeSend(cx: Context) {
    if (this.send) this.overlay = null;
    cx.notify();
  }

  private patchSend(cx: Context, gen: number, patch: Partial<Send>) {
    const d = this.send;
    if (d?.gen !== gen) return;
    this.overlay = { ...d, ...patch };
    cx.notify();
  }

  private browseFolder(cx: Context) {
    cx.spawn(async (cx) => {
      try {
        const folder = await pickFolder({ prompt: "Choose" });
        if (folder) this.folderInput.set_value(folder);
      } catch (e) {
        if (this.send) this.patchSend(cx, this.send.gen, { error: messageOf(e) });
      }
      cx.notify();
    });
  }

  private submitSend(cx: Context) {
    const d = this.send;
    if (!d || d.view.kind !== "ready" || d.pending) return;
    const card = d.view.card;
    this.patchSend(cx, d.gen, { pending: true, error: null });
    cx.spawn(async (cx) => {
      try {
        await this.startAgent(cx, { card, command: d.command, folder: this.folderInput.value(), context: this.contextOrder(d.context), extra: this.extraInput.value(), skills: (d.skills ?? []).filter((s) => d.selected.has(s.path)) }, true);
        if (this.send?.gen === d.gen) this.closeSend(cx);
      } catch (e) {
        this.patchSend(cx, d.gen, { pending: false, error: messageOf(e) });
      }
    });
  }

  // `jira.send:KEY:now`: start the agent with the configured defaults, no dialog.
  private sendNow(cx: Context, key: string) {
    const client = this.client;
    const config = this.config;
    if (!client || !config) return;
    cx.spawn(async (cx) => {
      try {
        const card = await client.issue(key, this.agentFields());
        const folder = this.defaultFolder();
        const found = await this.skillsFor(this.folderPath(folder)).catch(() => []);
        const chosen = this.initialSelection(found, this.folderPath(folder));
        await this.startAgent(cx, { card, command: config.agent.command, folder, context: config.agent.context, extra: "", skills: found.filter((s) => chosen.has(s.path)) });
      } catch (e) {
        notify({ title: `Couldn't send ${key} to an agent`, body: messageOf(e), level: "error" });
      }
    });
  }

  // Start the agent in a new tab, in the space of that folder (a new space if none has it), and say where it is.
  private async startAgent(cx: Context, o: { card: Card; command: string[]; folder: string; context: string[]; extra: string; skills: Skill[] }, remember = false): Promise<void> {
    const folder = expand(o.folder.trim()).replace(/(.)\/+$/, "$1");
    if (!folder.startsWith("/")) throw new Error(`The folder must be an absolute path (got "${folder}").`);
    if ((await exec("test", ["-d", folder])).code !== 0) throw new Error(`The folder doesn't exist: ${folder}`);
    this.shell ??= (await exec("sh", ["-c", 'printf %s "$SHELL"'])).stdout.trim() || "/bin/sh";
    const key = o.card.key;
    const tabId = newId("tb");
    const task = buildTask(o.card, this.site, o.context, this.config!.agent.prompt, o.extra, o.skills, this.config!.names);
    const spaceId = spaceFor(spaces(), panes(), folder) ?? newId("sp");
    const r = await hc(launchArgs({ folder, spaceId, tabId, key, site: this.site, shell: this.shell, command: o.command, task }));
    if (r.code !== 0) throw new Error(r.stderr.trim() || `hc run exited with ${r.code}`);
    // hc started it; output we can't read only costs the notification its link, and must not read as a failure that invites a second launch.
    let address: string | undefined;
    try {
      address = (JSON.parse(r.stdout) as { address?: string }).address;
    } catch {
      // keep going
    }
    localStorage.setItem(this.lastFolder(), folder);
    if (remember) localStorage.setItem(this.skillsKey(folder), JSON.stringify(o.skills.map((s) => s.path)));
    localStorage.setItem(this.recentFolders(), JSON.stringify([folder, ...this.recent().filter((f) => f !== folder)].slice(0, RECENT_FOLDERS)));
    // Herdr makes the tab once it has seen the terminal's labels; name it after the issue when it has.
    for (let i = 0; i < 15 && !spaces().some((s) => s.tabs.some((t) => t.id === tabId)); i++) await cx.sleep(200);
    if (spaces().some((s) => s.tabs.some((t) => t.id === tabId))) run("tab.rename", { id: tabId, name: key });
    const agent = this.agents.find((a) => sameArgv(a.run, o.command))?.name ?? o.command[0]!;
    notify({ title: `${key} sent to ${agent}`, body: folder, level: "success", ...(address ? { action: { name: "agent.focus", args: { terminal: address } } } : {}) });
  }

  private write(key: string, m: Mutation): Promise<void> {
    const client = this.client!;
    switch (m.kind) {
      case "comment": return client.addComment(key, textToAdf(m.text)!);
      case "description": return client.editIssue(key, { fields: { description: textToAdf(m.text) } });
      case "addLabel": return client.editIssue(key, { update: { labels: [{ add: m.label }] } });
      case "removeLabel": return client.editIssue(key, { update: { labels: [{ remove: m.label }] } });
      case "assign": return client.assign(key, m.accountId);
      case "setField": return client.editIssue(key, { fields: { [m.field]: m.value } });
    }
  }

  // Write to Jira, then show the result: refetch the issue for the overlay and the board's cards for their labels.
  private mutate(cx: Context, m: Mutation) {
    const d = this.detail;
    const client = this.client;
    const config = this.config;
    if (!d || !client || !config || d.pending) return;
    if (m.kind === "comment" && !textToAdf(m.text)) return;
    const { key, gen } = d;
    this.patchDetail(cx, gen, { pending: m.kind, error: null, fieldError: null });
    cx.spawn(async (cx) => {
      try {
        await this.write(key, m);
        const s = this.ready();
        const [card, cards] = await Promise.all([
          client.issue(key, jiraFields(config.detail)),
          s ? client.issues(s.board, s.picked, this.boardFields()).catch(() => null) : null,
        ]);
        const cur = this.ready();
        if (cards && cur && s && cur.board.id === s.board.id && cur.picked.map((p) => p.id).join() === s.picked.map((p) => p.id).join()) this.set(cx, { ...cur, cards });
        if (this.detail?.gen !== gen) return;
        if (m.kind === "comment") this.commentInput.set_value("");
        if (m.kind === "addLabel") this.labelInput.set_value("");
        this.patchDetail(cx, gen, { view: { kind: "ready", card }, pending: null, editing: m.kind === "description" || m.kind === "setField" ? null : this.detail.editing, picker: m.kind === "assign" ? null : this.detail.picker });
      } catch (e) {
        this.patchDetail(cx, gen, m.kind === "setField" ? { pending: null, fieldError: { field: m.field, message: messageOf(e) } } : { pending: null, error: messageOf(e) });
      }
    });
  }

  private addLabel(cx: Context) {
    const d = this.detail;
    const text = this.labelInput.value().trim();
    if (!d || d.pending || !text) return;
    if (/\s/.test(text)) {
      this.patchDetail(cx, d.gen, { error: "A label can't contain spaces." });
      return;
    }
    const have = d.view.kind === "ready" ? labelsOf(d.view.card) : [];
    if (have.includes(text)) {
      this.labelInput.set_value("");
      this.patchDetail(cx, d.gen, { error: null });
      return;
    }
    this.mutate(cx, { kind: "addLabel", label: text });
  }

  private editDescription(cx: Context, card: Card) {
    if (!this.detail || this.detail.pending) return;
    this.descriptionInput.set_value(descriptionOf(card));
    this.patchDetail(cx, this.detail.gen, { editing: "description", error: null });
    this.descriptionInput.focus();
  }

  // The detailEditable fields that are rows of the overlay's body and may get an editor of their own.
  private editableIds = (): string[] => this.config!.detail.filter((id) => this.config!.detailEditable.includes(id) && !OWN_EDITORS.has(id));

  // Open the editor of a field the overlay can edit (a second click closes it): a dropdown for a select, an input for text and number.
  private editField(cx: Context, id: string) {
    const d = this.detail;
    const editor = d?.meta.get(id);
    if (!d || d.pending || d.view.kind !== "ready" || !editor || (editor.kind !== "select" && editor.kind !== "text" && editor.kind !== "number")) return;
    if (editingField(d) === id) return this.cancelEdit(cx);
    const input = editor.kind === "select" ? null : editor.kind === "text" && editor.adf ? this.valueArea : this.valueInput;
    input?.set_value(renderField(id, d.view.card));
    this.patchDetail(cx, d.gen, { editing: { field: id }, picker: null, error: null, fieldError: null });
    input?.focus();
  }

  // Write what a person chose or typed for a field; a value Jira would never take is shown on the row, without a request.
  private submitField(cx: Context, id: string, editor: FieldEditor, input: string | string[] | null) {
    const d = this.detail;
    if (!d || d.pending) return;
    let value: unknown;
    try {
      value = editValue(editor, input);
    } catch (e) {
      this.patchDetail(cx, d.gen, { fieldError: { field: id, message: messageOf(e) } });
      return;
    }
    this.mutate(cx, { kind: "setField", field: id, value });
  }

  // Enter or Save in the input of the field being edited.
  private saveField(cx: Context) {
    const d = this.detail;
    const id = d && editingField(d);
    const editor = id ? d.meta.get(id) : undefined;
    if (!id || !editor || (editor.kind !== "text" && editor.kind !== "number")) return;
    this.submitField(cx, id, editor, (editor.kind === "text" && editor.adf ? this.valueArea : this.valueInput).value());
  }

  // The "set FIELD VALUE" command: a select takes an option's name or id ("None" clears), a multi-select a comma-separated list of them.
  private setFieldFromText(cx: Context, id: string, text: string) {
    const editor = this.detail?.meta.get(id);
    if (!editor) return;
    const idOf = (name: string) => (editor.kind === "select" || editor.kind === "multi" ? editor.options.find((o) => o.value.toLowerCase() === name.toLowerCase())?.id : undefined) ?? name;
    this.submitField(cx, id, editor,
      editor.kind === "select" ? (!text || text.toLowerCase() === "none" ? null : idOf(text))
      : editor.kind === "multi" ? text.split(",").map((n) => n.trim()).filter(Boolean).map(idOf)
      : text);
  }

  private cancelEdit(cx: Context) {
    if (this.detail) this.patchDetail(cx, this.detail.gen, { editing: null, picker: null, error: null, fieldError: null });
    this.detailFocus.focus();
  }

  // Open the assignee picker (or close it), listing who can take the issue.
  private toggleAssignees(cx: Context) {
    const d = this.detail;
    if (!d || d.pending) return;
    if (d.picker) return this.cancelEdit(cx);
    this.assigneeInput.set_value("");
    this.patchDetail(cx, d.gen, { picker: { gen: 0, query: "", users: null, error: null }, error: null });
    this.assigneeInput.focus();
    this.searchAssignees(cx);
  }

  private searchAssignees(cx: Context) {
    const d = this.detail;
    const client = this.client;
    if (!d?.picker || !client) return;
    const gen = ++this.pickerGen;
    const { gen: dgen, key } = d;
    const query = this.assigneeInput.value().trim();
    this.patchDetail(cx, dgen, { picker: { gen, query, users: null, error: null } });
    cx.spawn(async (cx) => {
      let picker: Picker;
      try {
        picker = { gen, query, users: await client.assignableUsers(key, query), error: null };
      } catch (e) {
        picker = { gen, query, users: [], error: messageOf(e) };
      }
      if (this.detail?.picker && this.pickerGen === gen) this.patchDetail(cx, dgen, { picker });
    });
  }

  // The assignee picker: a search box, "Unassigned", then the people Jira lets you assign.
  private assigneePicker(card: Card, d: Detail, p: Picker): Element {
    const t = theme();
    const busy = d.pending !== null;
    const current = (card.fields.assignee as { accountId?: string } | null | undefined)?.accountId ?? null;
    const typed = this.assigneeInput.value().trim();
    const needle = typed === p.query ? "" : typed.toLowerCase();
    const users = (p.users ?? []).filter((u) => !needle || u.displayName.toLowerCase().includes(needle));
    const row = (id: string, who: string | null, name: string) => {
      const active = (who ?? null) === current;
      return h_flex().id(id).gap(8).items_center().px(8).py(4).rounded(4).flex_none()
        .when(active, (e) => e.bg(t.raised))
        .when(busy, (e) => e.opacity(0.5))
        .when(!busy, (e) => e.cursor_pointer().hover((h) => h.bg(t.hover)).on_click((_, cx) => who === current ? this.cancelEdit(cx) : this.mutate(cx, { kind: "assign", accountId: who })))
        .child(who ? avatar(name, 22) : div().size(22).flex_none().rounded_full().border_1().border_dashed().border_color(t.dim))
        .child(div().flex_1().min_w_0().truncate().text_color(who ? t.foreground : t.muted).child(name))
        .when(active, (e) => e.child(div().text_color(t.muted).child("✓")));
    };
    return v_flex().gap(6).mt(6).p(6).rounded(6).bg(t.surface).border_1().border_color(t.border)
      .child(Input.new(this.assigneeInput).w_full().px(8).py(3).rounded(4).bg(t.input).border_1().border_color(t.border).text_size(12).text_color(t.foreground))
      .child(v_flex().id("assignee-list").max_h(180).overflow_y_scroll().gap(2)
        .child(row("assignee-none", null, "Unassigned"))
        .children(users.map((u) => row(`assignee-${u.accountId}`, u.accountId, u.displayName)))
        .when(p.users === null, (e) => e.child(div().px(8).py(4).text_color(t.muted).child("Loading people…")))
        .when(p.users !== null && !users.length && !p.error, (e) => e.child(div().px(8).py(4).text_color(t.dim).child("No one matches")))
        .when(!!p.error, (e) => e.child(div().px(8).py(4).text_color(t.blocked).child(p.error!))));
  }

  // One property's value: people get an avatar, priority a colored dot, labels chips.
  private detailValue(id: string, text: string): Element {
    const t = theme();
    if (PERSON_FIELDS.has(id)) {
      const nobody = text === "Unassigned";
      const pic = nobody ? div().size(22).flex_none().rounded_full().border_1().border_dashed().border_color(t.dim) : avatar(text, 22);
      return h_flex().gap(8).items_center().child(pic).child(div().text_color(nobody ? t.muted : t.foreground).child(text));
    }
    if (id === "priority") {
      const tone = t[PRIORITY_TONE[text] ?? "muted"];
      return h_flex().gap(8).items_center().child(div().size(8).flex_none().rounded_full().bg(tone)).child(div().text_color(t.foreground).child(text));
    }
    return div().text_color(t.foreground).child(text);
  }

  // Label chips, each with a ✕ that removes it, then a compact input that adds one on Enter.
  private labelsEditor(card: Card, d: Detail): Element {
    const t = theme();
    const busy = d.pending !== null;
    const chip = (l: string) => h_flex().gap(4).items_center().pl(8).pr(2).py(2).rounded(4).bg(t.raised).border_1().border_color(t.border)
      .text_size(12).text_color(t.foreground)
      .child(l)
      .child(div().id(`label-rm-${l}`).size(16).flex_none().rounded(3).flex().items_center().justify_center().text_color(t.muted)
        .when(busy, (e) => e.opacity(0.5))
        .when(!busy, (e) => e.cursor_pointer().hover((h) => h.bg(t.hover).text_color(t.blocked)).on_click((_, cx) => this.mutate(cx, { kind: "removeLabel", label: l })))
        .child("✕"));
    return h_flex().gap(4).items_center().flex_wrap().children(labelsOf(card).map(chip))
      .child(Input.new(this.labelInput).w(110).px(8).py(2).rounded(4).bg(t.input).border_1().border_color(t.border).text_size(12).text_color(t.foreground)
        .when(busy, (e) => e.opacity(0.5)));
  }

  private actionButton(id: string, text: string, primary: boolean, busy: boolean, onClick: (cx: Context) => void): Element {
    const t = theme();
    const b = div().id(id).px(12).py(5).rounded(6).flex_none().font_medium().text_size(12)
      .when(primary, (e) => e.bg(t.accent).text_color(t.accent_foreground))
      .when(!primary, (e) => e.border_1().border_color(t.border).text_color(t.foreground))
      .when(busy, (e) => e.opacity(0.5));
    return (busy ? b : b.cursor_pointer().hover((h) => h.bg(primary ? t.solid : t.hover)).on_click((_, cx) => onClick(cx))).child(text);
  }

  private textArea(state: TextareaState, busy: boolean): Element {
    const t = theme();
    return Textarea.new(state).w_full().px(10).py(6).rounded(6).bg(t.input).border_1().border_color(t.border).text_color(t.foreground)
      .when(busy, (e) => e.opacity(0.5));
  }

  // The description: paragraphs with an Edit button, or the editor with Save / Cancel.
  private descriptionSection(card: Card, d: Detail, text: string): Element {
    const t = theme();
    const busy = d.pending !== null;
    const editing = d.editing === "description";
    const edit = div().id("description-edit").px(8).py(2).rounded(4).flex_none().text_size(12).font_medium().text_color(t.muted)
      .when(busy, (e) => e.opacity(0.5))
      .when(!busy, (e) => e.cursor_pointer().hover((h) => h.bg(t.hover).text_color(t.foreground)).on_click((_, cx) => this.editDescription(cx, card)))
      .child("Edit");
    return v_flex().gap(10)
      .child(h_flex().gap(8).items_center().child(caption(this.label("description"))).when(!editing, (e) => e.child(edit)))
      .child(editing
        ? v_flex().gap(8).child(this.textArea(this.descriptionInput, busy))
          .child(h_flex().gap(8).justify_end()
            .child(this.actionButton("description-cancel", "Cancel", false, busy, (cx) => this.cancelEdit(cx)))
            .child(this.actionButton("description-save", "Save", true, busy, (cx) => this.mutate(cx, { kind: "description", text: this.descriptionInput.value() }))))
        : text ? paragraphs("description", text) : div().text_color(t.dim).child("No description"));
  }

  // Comments oldest first; a line joins each avatar to the next, like a chat thread.
  private commentThread(card: Card, d: Detail): Element {
    const t = theme();
    const busy = d.pending !== null;
    const comments = commentsOf(card);
    return v_flex().gap(14)
      .child(h_flex().gap(8).items_center().child(caption("Comments"))
        .child(div().px(6).rounded_full().bg(t.raised).text_size(11).font_semibold().text_color(t.muted).child(String(comments.length))))
      .child(v_flex().children(comments.map((c, i) => {
        const last = i === comments.length - 1;
        return h_flex().gap(12).items_stretch()
          .child(v_flex().items_center().flex_none().child(avatar(c.author, 28))
            .when(!last, (e) => e.child(div().w(1).flex_1().mt(6).mb(2).bg(t.border))))
          .child(v_flex().flex_1().min_w_0().gap(4).pt(4).when(!last, (e) => e.pb(20))
            .child(h_flex().gap(8).items_center()
              .child(div().font_semibold().text_color(t.foreground).child(c.author))
              .child(div().text_size(12).text_color(t.dim).child(c.created)))
            .child(paragraphs(`comment-${i}`, c.body)));
      })))
      .child(v_flex().gap(8)
        .child(this.textArea(this.commentInput, busy))
        .child(h_flex().justify_end().child(this.actionButton("comment-add", "Comment", true, busy, (cx) => this.mutate(cx, { kind: "comment", text: this.commentInput.value() })))));
  }

  // Pull requests, then branches, each opening in the browser.
  private devSection(dev: DevView): Element {
    const t = theme();
    const tone = (s: PrState | null): Color => (s === "MERGED" ? t.done : s === "OPEN" ? t.working : s === "DECLINED" ? t.blocked : t.muted);
    const row = (id: string, url: string, children: Element[]) => v_flex().id(id).gap(2).px(8).py(6).ml(-8).rounded(6)
      .when(!!url, (e) => e.cursor_pointer().hover((h) => h.bg(t.hover)).on_click((_, cx) => cx.open_url(url)))
      .children(children);
    const body = dev.kind === "loading" ? div().text_color(t.muted).child("Loading…")
      : dev.kind === "error" ? div().text_size(12).text_color(t.muted).child(`Couldn't load development info: ${dev.message}`)
      : !dev.detail.pullRequests.length && !dev.detail.branches.length ? div().text_color(t.dim).child("No development info")
      : v_flex().gap(4)
        .children(dev.detail.pullRequests.map((p, i) => row(`dev-pr-${i}`, p.url, [
          h_flex().gap(8).items_center()
            .child(div().min_w_0().flex_1().truncate().text_color(t.foreground).child(p.title))
            .when(!!p.status, (e) => e.child(div().px(8).py(1).rounded_full().flex_none().bg(tint(tone(p.status), 0.14)).text_size(11).font_semibold().text_color(tone(p.status)).child(p.status!.toLowerCase()))),
          div().text_size(12).text_color(t.muted).child([p.source && p.destination ? `${p.source} → ${p.destination}` : "", p.repo].filter(Boolean).join("  ·  ")),
        ])))
        .children(dev.detail.branches.map((b, i) => row(`dev-branch-${i}`, b.url, [
          h_flex().gap(8).items_center().child(div().text_color(t.dim).child("⑂")).child(div().min_w_0().flex_1().truncate().text_color(t.foreground).child(b.name)),
          ...(b.repo ? [div().text_size(12).text_color(t.muted).child(b.repo)] : []),
        ])));
    return v_flex().gap(10).child(caption(this.label("development"))).child(body);
  }

  // The assignee value is a button that opens the picker below it.
  private assigneeEditor(card: Card, d: Detail, text: string): Element {
    const t = theme();
    const busy = d.pending !== null;
    const value = div().id("assignee-edit").px(6).py(2).ml(-6).rounded(4).self_start()
      .when(busy, (e) => e.opacity(0.5))
      .when(!busy, (e) => e.cursor_pointer().hover((h) => h.bg(t.hover)).on_click((_, cx) => this.toggleAssignees(cx)))
      .child(this.detailValue("assignee", text));
    return v_flex().child(value).when(!!d.picker, (e) => e.child(this.assigneePicker(card, d, d.picker!)));
  }

  // A dropdown under the value, like the assignee picker: "None", then each option Jira allows, with a check on the current one.
  private optionPicker(card: Card, d: Detail, id: string, editor: Extract<FieldEditor, { kind: "select" }>): Element {
    const t = theme();
    const busy = d.pending !== null;
    const current = optionIds(card.fields[id])[0] ?? null;
    const row = (rowId: string, optionId: string | null, name: string) => {
      const active = optionId === current;
      return h_flex().id(rowId).gap(8).items_center().px(8).py(4).rounded(4).flex_none()
        .when(active, (e) => e.bg(t.raised))
        .when(busy, (e) => e.opacity(0.5))
        .when(!busy, (e) => e.cursor_pointer().hover((h) => h.bg(t.hover)).on_click((_, cx) => active ? this.cancelEdit(cx) : this.submitField(cx, id, editor, optionId)))
        .child(div().flex_1().min_w_0().truncate().text_color(optionId ? t.foreground : t.muted).child(name))
        .when(active, (e) => e.child(div().text_color(t.muted).child("✓")));
    };
    return v_flex().id(`field-${id}-list`).gap(2).mt(6).p(6).max_h(180).overflow_y_scroll().rounded(6).bg(t.surface).border_1().border_color(t.border)
      .child(row(`field-${id}-none`, null, "None"))
      .children(editor.options.map((o) => row(`field-${id}-${o.id}`, o.id, o.value)));
  }

  // A custom field Jira lets us edit: a select opens its dropdown, a multi-select is toggle chips, text and number open an input.
  // A write Jira refuses shows its message under the value.
  private fieldEditor(card: Card, d: Detail, id: string, text: string, editor: FieldEditor): Element {
    const t = theme();
    const busy = d.pending !== null;
    const failure = d.fieldError?.field === id ? div().mt(4).text_size(12).text_color(t.blocked).child(d.fieldError.message) : null;
    if (editor.kind === "multi") {
      const have = new Set(optionIds(card.fields[id]));
      return v_flex().child(h_flex().gap(4).flex_wrap().when(busy, (e) => e.opacity(0.5))
        .children(editor.options.map((o) => chip(`field-${id}-${o.id}`, (have.has(o.id) ? "✓ " : "") + o.value, have.has(o.id),
          (cx) => this.submitField(cx, id, editor, editor.options.filter((x) => have.has(x.id) !== (x.id === o.id)).map((x) => x.id))))))
        .when(!!failure, (e) => e.child(failure!));
    }
    const open = editingField(d) === id;
    const value = div().id(`field-${id}-edit`).px(6).py(2).ml(-6).rounded(4).self_start()
      .when(busy, (e) => e.opacity(0.5))
      .when(!busy, (e) => e.cursor_pointer().hover((h) => h.bg(t.hover)).on_click((_, cx) => this.editField(cx, id)))
      .child(this.detailValue(id, text));
    return v_flex().child(value)
      .when(open && editor.kind === "select", (e) => e.child(this.optionPicker(card, d, id, editor as Extract<FieldEditor, { kind: "select" }>)))
      .when(open && (editor.kind === "text" || editor.kind === "number"), (e) => e.child(v_flex().gap(8).mt(6)
        .child(editor.kind === "text" && editor.adf ? this.textArea(this.valueArea, busy)
          : Input.new(this.valueInput).w_full().px(8).py(3).rounded(4).bg(t.input).border_1().border_color(t.border).text_size(12).text_color(t.foreground).when(busy, (x) => x.opacity(0.5)))
        .child(h_flex().gap(8).justify_end()
          .child(this.actionButton(`field-${id}-cancel`, "Cancel", false, busy, (cx) => this.cancelEdit(cx)))
          .child(this.actionButton(`field-${id}-save`, "Save", true, busy, (cx) => this.saveField(cx))))))
      .when(!!failure, (e) => e.child(failure!));
  }

  // The scrolling middle: a two-column property grid, then the description and comments, with a rule between sections.
  private detailBody(card: Card, d: Detail): Element {
    const t = theme();
    const fields = this.config!.detail.filter((id) => !HEADER_FIELDS.has(id) && !FOOTER_FIELDS.has(id))
      .map((id) => ({ id, editor: this.config!.detailEditable.includes(id) && !OWN_EDITORS.has(id) ? d.meta.get(id) : undefined, text: renderField(id, card) }))
      .map((r) => ({ ...r, text: r.text || (r.editor || this.config!.detailShowEmpty.includes(r.id) ? "None" : "") })).filter((r) => r.text || EDITABLE_FIELDS.has(r.id) || (r.id === "development" && d.dev));
    const props = fields.filter((r) => !LONG_FIELDS.has(r.id));
    const sections = [
      ...(props.length ? [h_flex().flex_wrap().gap_y(18).children(props.map((r) =>
        v_flex().w(r.id === "labels" ? "100%" : "50%").pr(16).gap(6).child(caption(this.label(r.id)))
          .child(r.id === "labels" ? this.labelsEditor(card, d) : r.id === "assignee" ? this.assigneeEditor(card, d, r.text) : r.editor ? this.fieldEditor(card, d, r.id, r.text, r.editor) : this.detailValue(r.id, r.text))))] : []),
      ...fields.filter((r) => LONG_FIELDS.has(r.id)).map((r) => r.id === "comment"
        ? this.commentThread(card, d)
        : r.id === "development"
          ? this.devSection(d.dev!)
          : r.id === "description"
          ? this.descriptionSection(card, d, r.text)
          : v_flex().gap(10).child(caption(this.label(r.id))).child(paragraphs(r.id, r.text))),
    ];
    return v_flex().gap(20).children(sections.map((s, i) => (i ? s.pt(20).border_t_1().border_color(t.border) : s)));
  }

  // A dimmed layer over the board with a centered panel: header (type, key, status, summary),
  // the configured fields, and a footer with the timestamps.
  // Herdr's window.open_dialog needs a ShellRoot window, so this is drawn in the pane instead.
  private detailOverlay(d: Detail, tracked: Map<string, TrackedAgent>): Element {
    const t = theme();
    const v = d.view;
    const card = v.kind === "ready" ? v.card : this.ready()?.cards.find((c) => c.key === d.key);
    const field = (id: string) => (card && this.config!.detail.includes(id) ? renderField(id, card) : "");
    const type = field("issuetype");
    const status = field("status");
    const tone = (card && resolveColor(this.config!.colors, statusOf(this.ready()?.statuses ?? new Map(), card))) || t.muted;
    const stamps = [...FOOTER_FIELDS].map((id) => [this.label(id), field(id)]).filter(([, s]) => s).map(([l, s]) => `${l} ${s}`);
    const open = h_flex().id("detail-open").gap(6).items_center().px(10).py(5).rounded(6).flex_none().cursor_pointer()
      .border_1().border_color(t.border).text_size(12).font_medium().text_color(t.foreground).hover((h) => h.bg(t.hover))
      .on_click((_, cx) => cx.open_url(`${this.site}/browse/${d.key}`)).child("Open in Jira").child(div().text_color(t.muted).child("↗"));
    const agent = tracked.get(d.key);
    const sendButton = this.actionButton("detail-send", "Send to agent", false, false, (cx) => this.openSend(cx, d.key));
    const close = div().id("detail-close").size(28).flex_none().rounded(6).flex().items_center().justify_center().cursor_pointer()
      .text_color(t.muted).hover((h) => h.bg(t.hover).text_color(t.foreground)).on_click((_, cx) => this.closeDetail(cx)).child("✕");
    const header = v_flex().flex_none().gap(12).px(24).pt(18).pb(20).border_b_1().border_color(t.border)
      .child(h_flex().gap(8).items_center()
        .when(!!type, (e) => e.child(div().px(6).py(1).rounded(4).bg(t.raised).border_1().border_color(t.border).text_size(11).font_medium().text_color(t.muted).child(type)))
        .child(div().text_size(12).font_medium().text_color(t.muted).child(d.key))
        .when(!!status, (e) => e.child(h_flex().gap(6).items_center().px(8).py(2).rounded_full().bg(tint(tone, 0.14))
          .child(div().size(6).rounded_full().bg(tone)).child(div().text_size(11).font_semibold().text_color(tone).child(status))))
        .child(div().flex_1())
        .when(!!agent, (e) => e.child(this.agentBadge(agent!, "detail-agent", true)))
        .child(sendButton)
        .child(open)
        .child(close))
      .child(div().text_size(20).line_height(1.35).font_semibold().text_color(t.foreground).child(card ? renderField("summary", card) : d.key));
    const body = v.kind === "loading" ? div().py(24).text_color(t.muted).child("Loading…")
      : v.kind === "error" ? div().px(12).py(8).rounded(6).border_1().border_color(t.blocked).bg(tint(t.blocked, 0.08)).text_color(t.blocked).child(v.message)
      : this.detailBody(v.card, d);
    const failure = d.error ? div().px(12).py(8).rounded(6).border_1().border_color(t.blocked).bg(tint(t.blocked, 0.08)).text_color(t.blocked).child(d.error) : null;
    const footer = h_flex().flex_none().gap(16).items_center().px(24).py(10).border_t_1().border_color(t.border).bg(t.surface).text_size(12).text_color(t.dim)
      .child(div().flex_1().min_w_0().truncate().child(stamps.join("  ·  ")))
      .child(d.pending ? div().flex_none().text_color(t.working).child("Saving…") : div().flex_none().child(d.editing || d.picker ? "Esc to cancel" : "Esc to close"));
    const panel = v_flex().id("detail").track_focus(this.detailFocus).w(`${this.config?.detailWidth ?? DEFAULT_CONFIG.detailWidth}%`).max_h("85%").rounded(12).overflow_hidden()
      .bg(t.popover).border_1().border_color(t.border).shadow_lg().text_size(13)
      .on_key_down((e, cx) => { if (e.key === "escape") (d.editing || d.picker ? this.cancelEdit(cx) : this.closeDetail(cx)); })
      .on_mouse_down("left", () => { this.pressInDetail = true; }) // not stopped: TextView starts a selection only if no handler stops the press
      .on_mouse_up("left", (_, cx) => cx.stop_propagation()) // keeps a click in the panel from reaching a card's arrows below
      .child(header)
      .child(v_flex().id("detail-body").flex_1().min_h_0().overflow_y_scroll().px(24).py(20).gap(12).when(!!failure && v.kind === "ready", (e) => e.child(failure!)).child(body))
      .child(footer);
    return div().id("detail-backdrop").absolute().inset(0).flex().items_center().justify_center().bg("#00000099")
      .on_mouse_down("left", (_, cx) => {
        const inside = this.pressInDetail;
        this.pressInDetail = false;
        if (inside) return;
        cx.stop_propagation();
        this.closeDetail(cx);
      })
      .on_scroll_wheel((_, cx) => cx.stop_propagation()) // the board below must not scroll
      .on_mouse_down("right", (_, cx) => cx.stop_propagation())
      .on_mouse_up("left", (_, cx) => cx.stop_propagation())
      .child(panel);
  }

  // A tracked agent's state as a pill that focuses its terminal; `named` puts the program in front of the status.
  private agentBadge(a: TrackedAgent, id: string, named: boolean): Element {
    const tone = statusColor(a.status);
    const status = a.status ?? "started";
    return h_flex().id(id).gap(6).items_center().px(8).py(2).rounded_full().flex_none().cursor_pointer().bg(tint(tone, 0.14))
      .hover((h) => h.bg(tint(tone, 0.28)))
      .on_mouse_down("left", this.keepPressOffCard)
      .on_click(() => focusAgent(a))
      .child(div().size(6).rounded_full().bg(tone))
      .child(div().text_size(11).font_semibold().text_color(tone).child(named ? `${a.program.toLowerCase()} · ${status}` : status));
  }

  private closeMenu() {
    if (this.menu) this.overlay = null;
  }

  // The right-click menu of a card, drawn at the pointer over a layer that closes it when pressed.
  private cardMenu(key: string, at: Point, agent: TrackedAgent | undefined): Element {
    const t = theme();
    const item = (id: string, text: string, onClick: (cx: Context) => void) =>
      div().id(`menu-${id}`).px(10).py(5).rounded(4).cursor_pointer().text_color(t.foreground).hover((h) => h.bg(t.hover))
        .on_click((_, cx) => { this.closeMenu(); cx.notify(); onClick(cx); }).child(text);
    const close = (_: unknown, cx: Context) => { cx.stop_propagation(); this.closeMenu(); cx.notify(); };
    return div().id("menu-backdrop").absolute().inset(0).on_mouse_down("left", close).on_mouse_down("right", close)
      .on_scroll_wheel((_, cx) => cx.stop_propagation())
      .child(v_flex().id("menu").track_focus(this.menuFocus).absolute().left(at.x).top(at.y).w(170).p(4).rounded(8).bg(t.popover).border_1().border_color(t.border).shadow_lg()
        .on_key_down((e, cx) => { if (e.key === "escape") close(e, cx); })
        .on_mouse_down("left", (_, cx) => cx.stop_propagation())
        .on_mouse_down("right", (_, cx) => cx.stop_propagation())
        .child(item("open", "Open details", (cx) => this.openDetail(cx, key)))
        .child(item("send", "Send to agent…", (cx) => this.openSend(cx, key)))
        .when(!!agent, (e) => e.child(item("show", "Show agent", () => focusAgent(agent!))))
        .child(item("jira", "Open in Jira", (cx) => cx.open_url(`${this.site}/browse/${key}`))));
  }

  // The dialog that starts an agent on an issue: which agent, where, what the issue contributes, and extra instructions.
  private sendOverlay(d: Send): Element {
    const t = theme();
    const v = d.view;
    const card = v.kind === "ready" ? v.card : this.ready()?.cards.find((c) => c.key === d.key);
    const busy = v.kind !== "ready" || d.pending;
    const config = this.config!.agent;
    const options = [...this.agents.filter((a) => a.installed).map((a) => ({ name: a.name, run: a.run }))];
    if (!options.some((o) => sameArgv(o.run, config.command))) options.unshift({ name: config.command.join(" "), run: config.command });
    const folder = this.folderInput.value();
    const recent = this.recent();
    const contextIds = [...CONTEXT_FIELDS, ...config.context.filter((id) => !CONTEXT_FIELDS.includes(id) && id !== "key" && id !== "summary")];
    const toggle = (id: string) => {
      const next = new Set(d.context);
      if (!next.delete(id)) next.add(id);
      return next;
    };
    const row = (title: string, ...body: Element[]) => v_flex().gap(6).child(caption(title)).children(body);
    const close = div().id("send-close").size(28).flex_none().rounded(6).flex().items_center().justify_center().cursor_pointer()
      .text_color(t.muted).hover((h) => h.bg(t.hover).text_color(t.foreground)).on_click((_, cx) => this.closeSend(cx)).child("✕");
    const header = v_flex().flex_none().gap(4).px(24).pt(18).pb(16).border_b_1().border_color(t.border)
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w_0().text_size(16).font_semibold().text_color(t.foreground).child(`Send ${d.key} to agent`))
        .child(close))
      .child(div().text_color(t.muted).child(card ? renderField("summary", card) : "…"));
    const body = v_flex().gap(18)
      .child(row("Installed agents", h_flex().gap(6).items_center().flex_wrap().children(options.map((o, i) =>
        chip(`send-agent-${i}`, o.name, sameArgv(o.run, d.command), (cx) => this.patchSend(cx, d.gen, { command: o.run }))))))
      .child(row("Folder",
        h_flex().gap(8).items_center()
          .child(div().flex_1().child(this.textField(this.folderInput)))
          .child(this.actionButton("send-browse", "Browse…", false, d.pending, (cx) => this.browseFolder(cx))),
        ...(recent.length ? [h_flex().gap(6).items_center().flex_wrap().children(recent.map((f, i) =>
          chip(`send-recent-${i}`, f, f === folder, (cx) => { this.folderInput.set_value(f); cx.notify(); })))] : [])))
      .child(row("Context", h_flex().gap(6).items_center().flex_wrap().children(contextIds.map((id) =>
        chip(`send-context-${id}`, this.label(id), d.context.has(id), (cx) => this.patchSend(cx, d.gen, { context: toggle(id) }))))))
      .child(this.skillsRow(d))
      .child(row("Extra instructions", this.textArea(this.extraInput, d.pending)))
      .when(v.kind === "error", (e) => e.child(div().px(12).py(8).rounded(6).border_1().border_color(t.blocked).bg(tint(t.blocked, 0.08)).text_color(t.blocked)
        .child(v.kind === "error" ? v.message : "")));
    const footer = h_flex().flex_none().gap(8).items_center().px(24).py(12).border_t_1().border_color(t.border).bg(t.surface)
      .child(d.error ? div().flex_1().min_w_0().text_size(12).text_color(t.blocked).child(d.error)
        : div().flex_1().text_size(12).text_color(t.dim).child(v.kind === "loading" ? "Loading the issue…" : d.pending ? "Starting…" : "Esc to close"))
      .child(this.actionButton("send-cancel", "Cancel", false, false, (cx) => this.closeSend(cx)))
      .child(this.actionButton("send-start", "Start agent", true, busy, (cx) => this.submitSend(cx)));
    const panel = v_flex().id("send").track_focus(this.sendFocus).w("85%").max_w(640).max_h("85%").rounded(12).overflow_hidden()
      .bg(t.popover).border_1().border_color(t.border).shadow_lg().text_size(13)
      .on_key_down((e, cx) => { if (e.key === "escape") this.closeSend(cx); })
      .on_mouse_down("left", (_, cx) => cx.stop_propagation())
      .on_mouse_up("left", (_, cx) => cx.stop_propagation())
      .child(header)
      .child(v_flex().id("send-body").flex_1().min_h_0().overflow_y_scroll().px(24).py(18).child(body))
      .child(footer);
    return div().id("send-backdrop").absolute().inset(0).flex().items_center().justify_center().bg("#00000099")
      .on_mouse_down("left", (_, cx) => { cx.stop_propagation(); this.closeSend(cx); })
      .on_scroll_wheel((_, cx) => cx.stop_propagation())
      .on_mouse_down("right", (_, cx) => cx.stop_propagation())
      .on_mouse_up("left", (_, cx) => cx.stop_propagation())
      .child(panel);
  }

  // The skills found for the folder, in two groups; a name in both groups carries its group, and the description is the tooltip.
  private skillsRow(d: Send): Element {
    const t = theme();
    const skills = d.skills;
    const body = (): Element[] => {
      if (skills === null) return [div().text_color(t.dim).child("Looking for skills…")];
      if (skills.length === 0) return [div().text_color(t.dim).child("No skills found in the configured folders.")];
      const toggle = (path: string) => {
        const next = new Set(d.selected);
        if (!next.delete(path)) next.add(path);
        return next;
      };
      const group = (title: string, of: "global" | "local") => {
        const list = skills.filter((s) => s.group === of);
        if (list.length === 0) return [];
        return [v_flex().gap(4).child(div().text_size(12).text_color(t.muted).child(title))
          .child(h_flex().gap(6).items_center().flex_wrap().children(list.map((s) => {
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
  private section(title: string, desc: string, ...body: Element[]): Element {
    const t = theme();
    const open = this.openSections.has(title);
    const toggle = (cx: Context) => {
      if (!this.openSections.delete(title)) this.openSections.add(title);
      cx.notify();
    };
    return v_flex().w_full().bg(t.raised).border_1().border_color(t.border).rounded(10).p(16).gap(12)
      .child(h_flex().id(`section-${title}`).gap(10).items_center().cursor_pointer().on_click((_, cx) => toggle(cx))
        .child(div().w(12).flex_none().text_color(t.muted).child(open ? "▾" : "▸"))
        .child(v_flex().flex_1().min_w_0().gap(2)
          .child(div().text_size(14).font_semibold().text_color(t.foreground).child(title))
          .child(div().text_size(12).text_color(t.muted).child(desc))))
      .when(open, (e) => e.children(body));
  }

  // One reorderable list of field ids, bound to a config key.
  private fieldSection(d: Draft, list: FieldList, title: string, desc: string): Element {
    const t = theme();
    const ids = d[list];
    const move = (i: number, step: number) => {
      const next = [...ids];
      [next[i], next[i + step]] = [next[i + step]!, next[i]!];
      return next;
    };
    const icon = (id: string, text: string, enabled: boolean, danger: boolean, onClick: (cx: Context) => void) =>
      div().id(id).w(22).h(22).flex_none().rounded(4).flex().items_center().justify_center().text_color(enabled ? t.muted : t.dim)
        .when(enabled, (e) => e.cursor_pointer().hover((h) => h.bg(t.hover).text_color(danger ? t.blocked : t.foreground)).on_click((_, cx) => onClick(cx))).child(text);
    const row = (id: string, i: number) => // element ids by index: a config may repeat a field id
      h_flex().id(`row-${list}-${i}`).gap(8).items_center().px(10).py(6).hover((h) => h.bg(t.hover))
        .when(i < ids.length - 1, (e) => e.border_b_1().border_color(t.border))
        .child(div().w(20).flex_none().text_size(11).text_color(t.dim).child(String(i + 1)))
        .child(h_flex().flex_1().min_w_0().gap(8).items_center()
          .child(div().text_color(t.foreground).child(fieldLabel(id, d.names)))
          .when(fieldLabel(id, d.names).toLowerCase() !== id.toLowerCase(), (e) => e.child(div().text_size(11).text_color(t.dim).child(id))))
        .child(h_flex().gap(2).flex_none()
          .child(icon(`up-${list}-${i}`, "↑", i > 0, false, (cx) => this.draft(cx, { [list]: move(i, -1) })))
          .child(icon(`down-${list}-${i}`, "↓", i < ids.length - 1, false, (cx) => this.draft(cx, { [list]: move(i, 1) })))
          .child(icon(`rm-${list}-${i}`, "✕", list === "filters" || list === "context" || ids.length > 1, true, (cx) => this.draft(cx, { [list]: ids.filter((_, j) => j !== i) }))));
    const addable = KNOWN_FIELDS.filter((f) => !ids.includes(f));
    const pill = (f: string) =>
      div().id(`add-${list}-${f}`).px(8).py(3).rounded(12).flex_none().border_1().border_dashed().border_color(t.border)
        .text_size(12).text_color(t.muted).cursor_pointer().hover((h) => h.bg(t.hover).text_color(t.foreground))
        .on_click((_, cx) => this.draft(cx, { [list]: [...ids, f] })).child(`+ ${fieldLabel(f, d.names)}`);
    return this.section(title, desc,
      v_flex().w_full().border_1().border_color(t.border).rounded(8).overflow_hidden()
        .children(ids.length ? ids.map(row) : [div().px(10).py(6).text_color(t.muted).child("No fields.")]),
      v_flex().gap(8)
        .child(div().text_size(12).text_color(t.muted).child("Add field"))
        .when(addable.length > 0, (e) => e.child(h_flex().gap(6).items_center().flex_wrap().children(addable.map(pill))))
        .child(h_flex().gap(8).items_center()
          .child(div().flex_1().child(this.textField(this.fieldInput[list])))
          .child(div().id(`add-custom-${list}`).px(12).py(6).rounded(6).flex_none().cursor_pointer().border_1().border_color(t.border)
            .bg(t.raised).text_color(t.foreground).hover((h) => h.bg(t.hover)).on_click((_, cx) => this.addField(cx, list)).child("Add"))));
  }

  private textField(state: InputState): Element {
    const t = theme();
    return Input.new(state).px(10).py(6).rounded(6).bg(t.input).border_1().border_color(t.border).text_color(t.foreground);
  }

  // Which agent starts, what is put before every task, and where it starts by default.
  private agentSection(d: Draft): Element {
    const t = theme();
    let typed: string[] = [];
    try {
      typed = splitCommand(this.commandInput.value());
    } catch {
      // half-typed quotes name no agent yet
    }
    const installed = this.agents.filter((a) => a.installed);
    const pick = (cx: Context, run: string[]) => { this.commandInput.set_value(joinCommand(run)); cx.notify(); };
    const row = (title: string, ...body: Element[]) => v_flex().gap(6).child(div().text_size(12).text_color(t.muted).child(title)).children(body);
    return this.section("Agent", "The agent \"Send to agent\" starts, and the defaults of its task.",
      row("Installed agents", h_flex().gap(6).items_center().flex_wrap().children(installed.length
        ? installed.map((a, i) => chip(`agent-pick-${i}`, a.name, sameArgv(a.run, typed), (cx) => pick(cx, a.run)))
        : [div().text_color(t.muted).child("No installed agents found.")])),
      row("Command, then arguments (the task is added as the last one)", this.textField(this.commandInput)),
      row("Prompt (sent before the issue in every task)", this.textArea(this.promptInput, false)),
      row("Default folder (used until you pick another in the dialog)", this.textField(this.agentFolderInput)));
  }

  // Edit the settings panel, as one card per config key.
  private settingsPanel(d: Draft): Element {
    const t = theme();
    const toggle = (b: number) => (d.boards.includes(b) ? d.boards.filter((x) => x !== b) : [...d.boards, b]);
    const ids = [...d.available.map((b) => b.id), ...d.boards.filter((id) => !d.available.some((b) => b.id === id))];
    const pill = (id: number) => {
      const on = d.boards.includes(id);
      const name = d.available.find((b) => b.id === id)?.name ?? `#${id}`;
      return div().id(`sb-${id}`).px(10).py(4).rounded(14).flex_none().border_1().cursor_pointer()
        .border_color(on ? t.accent : t.border).bg(on ? t.selected : t.raised).text_color(on ? t.foreground : t.muted)
        .hover((h) => h.bg(on ? t.selected : t.hover)).on_click((_, cx) => this.draft(cx, { boards: toggle(id) }))
        .child(on ? `✓ ${name}` : name);
    };
    const note = (text: string) => div().px(10).py(6).rounded(6).border_1().border_color(t.blocked).text_color(t.blocked).text_size(12).child(text);
    const boards = this.section("Boards", "Boards shown in the board picker. None selected shows every board in the project.",
      d.boardsError ? note(d.boardsError) : h_flex().gap(6).items_center().flex_wrap().children(ids.map(pill)),
      ...(d.boards.length || d.boardsError ? [] : [div().text_size(12).text_color(t.muted).child("None selected: all boards in the project.")]));
    const creds = this.section("Credentials", "Path to the JSON file with site, email, token and project.", this.textField(this.credsInput));
    const save = div().id("save").px(14).py(6).rounded(6).flex_none().font_semibold().bg(t.accent).text_color(t.accent_foreground)
      .when(d.saving, (e) => e.opacity(0.6))
      .when(!d.saving, (e) => e.cursor_pointer().hover((h) => h.bg(t.solid)).on_click((_, cx) => this.save(cx)))
      .child(d.saving ? "Saving…" : "Save");
    const cancel = div().id("cancel").px(14).py(6).rounded(6).flex_none().cursor_pointer().text_color(t.muted)
      .hover((h) => h.bg(t.hover).text_color(t.foreground)).on_click((_, cx) => this.closeSettings(cx)).child("Cancel");
    const header = h_flex().w_full().items_center().gap(12)
      .child(v_flex().flex_1().min_w_0().gap(2)
        .child(div().text_size(18).font_semibold().text_color(t.foreground).child("Jira settings"))
        .child(div().text_size(12).text_color(t.muted).child(this.snapshot?.path ?? "")))
      .child(h_flex().gap(6).flex_none().child(cancel).child(save));
    return v_flex().id("settings").size_full().bg(t.canvas).text_size(13).overflow_y_scroll().items_center()
      .child(v_flex().w_full().max_w(720).mx_auto().p(24).gap(20)
        .child(header)
        .when(!!d.error, (e) => e.child(note(d.error!)))
        .child(boards)
        .children(LISTS.flatMap(([list, title, desc]) => (list === "context" ? [this.agentSection(d), this.fieldSection(d, list, title, desc)] : [this.fieldSection(d, list, title, desc)])))
        .child(creds));
  }

  private selectBoard(cx: Context, board: Board) {
    const s = this.ready();
    if (!s || s.board.id === board.id) return;
    this.run(cx, "Loading board…", (gen) => this.loadBoard(s.boards, board, gen));
  }

  private toggleSprint(cx: Context, sprint: Sprint) {
    const s = this.ready();
    if (!s) return;
    const picked = s.sprints.filter((p) => (p.id === sprint.id) !== s.picked.some((q) => q.id === p.id));
    if (!picked.length) return;
    localStorage.setItem(this.lastSprint(), picked.map((p) => p.id).join(","));
    this.run(cx, "Loading sprint…", async () => ({ ...s, picked, cards: await this.client!.issues(s.board, picked, this.boardFields()), notice: null }));
  }

  private moveBy(cx: Context, key: string, step: 1 | -1) {
    const s = this.ready();
    const card = s?.cards.find((c) => c.key === key);
    const from = s?.columns.findIndex((c) => card && c.statusIds.includes(card.statusId)) ?? -1;
    if (from >= 0) this.move(cx, key, from + step);
  }

  // Move a card to column `to` by taking the Jira transition whose target status is in that column.
  move(cx: Context, key: string, to: number) {
    const s = this.ready();
    const client = this.client;
    if (!s || !client) return;
    const card = s.cards.find((c) => c.key === key);
    const from = s.columns.findIndex((c) => card && c.statusIds.includes(card.statusId));
    const target = s.columns[to];
    if (!card || from < 0 || !target || to === from) return;
    const gen = ++this.gen;
    const notice = (text: string | null): Ready => ({ ...(this.ready() ?? s), notice: text });
    cx.spawn(async (cx) => {
      try {
        const via = (await client.transitions(key)).find((t) => target.statusIds.includes(t.toId));
        if (!via) {
          if (gen === this.gen) this.set(cx, notice(`${key} can't move to "${target.name}": no Jira transition leads there from its current status`));
          return;
        }
        await client.transition(key, via.id);
        if (gen !== this.gen) return;
        this.set(cx, { ...notice(null), cards: s.cards.map((c) => (c.key === key ? { ...c, statusId: via.toId } : c)) });
        const cards = await client.issues(s.board, s.picked, this.boardFields());
        if (gen === this.gen) this.set(cx, { ...notice(null), cards });
      } catch (e) {
        if (gen === this.gen) this.set(cx, notice(`moving ${key} to "${target.name}" failed: ${messageOf(e)}`));
      }
    });
  }

  render() {
    const t = theme();
    const root = v_flex().id("jira").size_full().bg(t.surface).p(10).gap(8).text_size(13).relative()
      .on_mouse_move((e, cx) => {
        const g = this.scrollGrab;
        if (g) {
          const dy = this.zoomed(e.position.y - g.startY);
          const sc = this.scroll.get(g.column);
          if (sc) this.setScroll(g.column, g.via === "pan" ? g.startOffset - dy : g.startOffset + dy * sc.content / sc.viewport, cx);
          return;
        }
        const d = this.drag;
        if (!d || (d.at?.x === e.local_position.x && d.at.y === e.local_position.y)) return;
        this.drag = { ...d, at: e.local_position };
        cx.notify();
      })
      .on_mouse_up("left", (_, cx) => { this.endDrag(cx); this.endScrollGrab(cx); })
      .on_mouse_up("middle", (_, cx) => this.endScrollGrab(cx))
      .on_mouse_down("right", (e, cx) => {
        const m = this.menu;
        if (m && e.local_position) this.overlay = m.at ? null : { ...m, at: e.local_position };
        if (this.menu?.at) this.menuFocus.focus();
        cx.notify();
      })
      .on_hover((hovered, cx) => { if (!hovered) { this.endDrag(cx); this.endScrollGrab(cx); } });
    if (this.settings) return this.settingsPanel(this.settings);
    const s = this.state;
    const tracked = trackAgents(terminals(), this.site);
    if (s.kind === "loading") return root.child(div().text_color(t.muted).child(s.what));
    if (s.kind === "error") {
      return root
        .child(div().text_color(t.blocked).font_semibold().child("Jira can't load"))
        .child(div().text_color(t.foreground).child(s.message))
        .child(h_flex().gap(6).child(this.button("retry", "↻ Retry", (cx) => this.reload(cx))).children(this.updateButton()).child(this.button("settings", "⚙", (cx) => this.openSettings(cx))).child(this.reportButton()));
    }

    root.child(
      h_flex().gap(6).items_center()
        .children(s.boards.map((b) => chip(`board-${b.id}`, b.name, b.id === s.board.id, (cx) => this.selectBoard(cx, b))))
        .child(div().flex_1())
        .child(this.reportButton())
        .children(this.updateButton())
        .child(this.button("settings", "⚙", (cx) => this.openSettings(cx)))
        .child(this.button("reload", "↻", (cx) => this.reload(cx))),
    );
    if (s.board.type === "scrum") {
      root.child(
        s.sprints.length
          ? h_flex().gap(6).items_center().children(s.sprints.map((sp) => chip(`sprint-${sp.id}`, sp.name, s.picked.some((p) => p.id === sp.id), (cx) => this.toggleSprint(cx, sp))))
          : div().text_color(t.muted).child("No active or future sprints"),
      );
    }
    const filters = this.filterRow(s);
    if (filters) root.child(filters);
    if (s.notice) root.child(div().text_color(t.blocked).child(s.notice));
    root.child(
      h_flex().flex_1().min_h_0().gap(8).items_stretch().children(s.columns.map((col, i) => this.column(s, col, i, tracked))),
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

  private visible(cards: Card[]): Card[] {
    const active = [...this.filter].filter(([id, v]) => v.size && this.config!.filters.includes(id)); // a field dropped from the config has no chips to clear it
    return active.length ? cards.filter((c) => active.every(([id, v]) => filterValues(id, c).some((x) => v.has(x)))) : cards;
  }

  private toggleFilter(cx: Context, id: string, value: string) {
    const next = new Map(this.filter);
    const set = new Set(next.get(id));
    if (!set.delete(value)) set.add(value);
    next.set(id, set);
    this.filter = next;
    cx.notify();
  }

  // One caption and a row of toggle chips per filter field; values are the loaded cards' plus any still selected.
  private filterRow(s: Ready): Element | null {
    const t = theme();
    const ids = this.config!.filters;
    if (!ids.length) return null;
    const last = new Set(["Unassigned", "None"]);
    const groups = ids.map((id) => {
      const picked = this.filter.get(id) ?? new Set<string>();
      const values = [...new Set([...s.cards.flatMap((c) => filterValues(id, c)), ...picked])]
        .sort((a, b) => +last.has(a) - +last.has(b) || a.localeCompare(b));
      return h_flex().gap(6).items_center().flex_wrap()
        .child(div().text_size(11).font_semibold().text_color(t.dim).child(this.label(id).toUpperCase()))
        .children(values.map((v) => chip(`filter-${id}-${v}`,
          PERSON_FIELDS.has(id) && !last.has(v) ? h_flex().gap(6).items_center().child(avatar(v, 16)).child(v) : v,
          picked.has(v), (cx) => this.toggleFilter(cx, id, v))));
    });
    const any = ids.some((id) => this.filter.get(id)?.size);
    return h_flex().gap(12).items_center().flex_wrap().children(groups)
      .when(any, (e) => e.child(this.button("filter-clear", "Clear", (cx) => { this.filter = new Map(); cx.notify(); })));
  }

  private endDrag(cx: Context) {
    if (!this.drag) return;
    this.drag = null;
    cx.notify();
  }

  private zoomed(px: number) {
    const z = settings().zoom;
    return px / (typeof z === "number" && z > 0 ? z : 1);
  }

  private clampScroll(sc: { offset: number; viewport: number; content: number }) {
    return Math.max(0, Math.min(sc.offset, sc.content - sc.viewport));
  }

  private showBar(column: number, cx: Context) {
    this.barShown.add(column);
    this.barHide.get(column)?.cancel();
    this.barHide.set(column, cx.timer.after(1000, (acx) => {
      this.barHide.delete(column);
      if (this.scrollGrab?.column === column) return;
      this.barShown.delete(column);
      acx.notify();
    }));
  }

  private setScroll(column: number, offset: number, cx: Context) {
    const sc = this.scroll.get(column) ?? { offset: 0, viewport: 0, content: 0 };
    this.scroll.set(column, { ...sc, offset: this.clampScroll({ ...sc, offset }) });
    this.showBar(column, cx);
    cx.notify();
  }

  private measure(column: number, key: "viewport" | "content", px: number, cx: Context) {
    const sc = this.scroll.get(column) ?? { offset: 0, viewport: 0, content: 0 };
    const size = this.zoomed(px);
    if (sc[key] === size) return;
    const next = { ...sc, [key]: size };
    this.scroll.set(column, { ...next, offset: this.clampScroll(next) });
    cx.notify();
  }

  private endScrollGrab(cx: Context) {
    const g = this.scrollGrab;
    if (!g) return;
    this.scrollGrab = null;
    this.showBar(g.column, cx);
  }

  private button(id: string, label: string, onClick: (cx: Context) => void): Element {
    const t = theme();
    return div().id(id).px(8).py(3).rounded(6).cursor_pointer().flex_none().bg(t.raised).text_color(t.foreground)
      .hover((h) => h.bg(t.hover)).on_click((_, cx) => onClick(cx)).child(label);
  }

  private reportButton(): Element {
    return this.button("report", "⚑ Report issue", (cx) => cx.open_url(ISSUES_URL));
  }

  private column(s: Ready, col: Column, index: number, tracked: Map<string, TrackedAgent>): Element {
    const t = theme();
    const all = s.cards.filter((c) => col.statusIds.includes(c.statusId));
    const cards = this.visible(all);
    const drag = this.drag;
    const target = !!drag && drag.over === index && drag.from !== index;
    return v_flex().id(`col-${index}`).flex_1().h_full().min_w_0().min_h_0().gap(6).p(6).rounded(8).bg(target ? t.selected : t.canvas)
      .on_mouse_move((_, cx) => {
        if (!this.drag || this.drag.over === index) return;
        this.drag = { ...this.drag, over: index };
        cx.notify();
      })
      .on_mouse_up("left", (e, cx) => {
        const d = this.drag;
        if (!d) return;
        this.drag = null;
        cx.notify();
        if (Math.hypot(e.position.x - d.press.x, e.position.y - d.press.y) < CLICK_SLOP) this.openDetail(cx, d.key);
        else if (d.from !== index) this.move(cx, d.key, index);
      })
      .child(this.header(s, col, index, cards.length, all.length))
      .child(this.cardList(index, cards.map((c) => this.card(s, c, index, tracked.get(c.key)))));
  }

  private header(s: Ready, col: Column, index: number, shown: number, total: number): Element {
    const t = theme();
    const count = shown === total ? `${shown}` : `${shown} / ${total}`;
    const color = col.status ? resolveColor(this.config!.colors, col.status) : null;
    if (!color) return div().text_color(t.muted).font_semibold().child(`${col.name} · ${count}`);
    return h_flex().gap(6).items_center().child(div().size(8).flex_none().rounded_full().bg(color))
      .child(div().text_color(color).font_semibold().child(col.name)).child(div().text_color(t.dim).child(count));
  }

  private cardList(index: number, cards: Element[]): Element {
    const t = theme();
    const sc = this.scroll.get(index) ?? { offset: 0, viewport: 0, content: 0 };
    const offset = this.clampScroll(sc);
    const max = sc.content - sc.viewport;
    const thumb = Math.min(sc.viewport, Math.max(24, sc.viewport * sc.viewport / Math.max(1, sc.content)));
    const grab = (via: "thumb" | "pan") => (e: { position: Point }, cx: Context) => {
      if (this.overlay) return;
      this.scrollGrab = { column: index, via, startY: e.position.y, startOffset: offset };
      this.showBar(index, cx);
      cx.stop_propagation();
      cx.notify();
    };
    return div().id(`col-${index}-scroll`).relative().flex_1().min_h_0()
      .child(div().id(`col-${index}-cards`).size_full().overflow_hidden()
        .on_size_change((size, cx) => this.measure(index, "viewport", size.height, cx))
        .on_scroll_wheel((e, cx) => this.setScroll(index, offset - e.delta.y, cx))
        .on_mouse_down("middle", grab("pan"))
        .child(v_flex().relative().top(-offset).gap(6)
          .on_size_change((size, cx) => this.measure(index, "content", size.height, cx))
          .children(cards)))
      .when(max > 0 && (this.barShown.has(index) || this.scrollGrab?.column === index), (e) => e.child(
        div().id(`col-${index}-thumb`).absolute().right(0).top(max > 0 ? offset / max * (sc.viewport - thumb) : 0).w(6).h(thumb).rounded(3)
          .bg(this.scrollGrab?.via === "thumb" ? t.dim : t.border)
          .on_mouse_down("left", grab("thumb"))));
  }

  private cardBody(card: Card) {
    const t = theme();
    const shown = card.dev ? card : { ...card, dev: this.devSummaries.get(card.id) };
    const lines = this.config!.card.map((id) => ({ id, text: renderField(id, shown) })).filter((l) => l.text);
    const stripe = resolveColor(this.config!.colors, statusOf(this.ready()?.statuses ?? new Map(), card));
    return v_flex().gap(2).p(8).rounded(6).bg(t.raised).border_1().border_color(t.border)
      .when(!!stripe, (e) => e.relative().overflow_hidden().pl(13).child(div().absolute().left(0).top(0).bottom(0).w(3).bg(stripe!)))
      .children(lines.map((l) => div().text_color(l.id === "summary" ? t.foreground : t.muted).child(l.text)));
  }

  private card(s: Ready, card: Card, column: number, agent: TrackedAgent | undefined): Element {
    const t = theme();
    const arrow = (dir: "‹" | "›", step: 1 | -1) => {
      const enabled = column + step >= 0 && column + step < s.columns.length;
      return div().id(`mv-${card.key}-${dir}`).px(8).rounded(4).text_color(enabled ? t.foreground : t.dim)
        .when(enabled, (e) => e.cursor_pointer().hover((h) => h.bg(t.hover)).on_click((_, cx) => this.move(cx, card.key, column + step)))
        .on_mouse_down("left", this.keepPressOffCard)
        .child(dir);
    };
    return this.cardBody(card).id(`card-${card.key}`)
      .when(this.drag?.key === card.key, (e) => e.opacity(0.25))
      .when(!!this.drag, (e) => e.cursor_grabbing()).when(!this.drag, (e) => e.cursor_grab())
      .on_mouse_down("left", (e, cx) => {
        if (this.overlay || !e.local_position || !e.bounds) return; // see keepPressOffCard
        this.drag = { key: card.key, from: column, over: column, grab: e.local_position, size: { width: e.bounds.width, height: e.bounds.height }, press: e.position, at: null };
        cx.notify();
      })
      .on_mouse_down("right", () => { this.overlay = { kind: "menu", key: card.key, at: null }; })
      .child(h_flex().items_center().gap(4)
        .when(!!agent, (e) => e.child(this.agentBadge(agent!, `agent-${card.key}`, false)))
        .child(div().flex_1()).child(arrow("‹", -1)).child(arrow("›", 1)));
  }
}
