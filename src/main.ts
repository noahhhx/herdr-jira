// The Jira mod: pick a board and sprint, see its issues in the board's
// columns, move one to the neighbouring column. scripts/dev-load bundles this
// into dist/main.js and installs it as ~/.config/herdr-app/mods/jira.

import { View, div } from "gpui-kit";
import type { AsyncContext, Element } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { nextCommand } from "herdr";
import { loadConfig, loadCredentials } from "./config";
import type { Config } from "./config";
import { renderField, jiraFields } from "./fields";
import { JiraClient } from "./jira";
import type { Board, Card, Column, Sprint } from "./jira";
import { theme } from "./theme";

interface Ready {
  kind: "ready";
  boards: Board[];
  board: Board;
  columns: Column[];
  sprints: Sprint[]; // empty unless the board is scrum
  sprint: Sprint | null;
  cards: Card[];
  notice: string | null;
}
type State = { kind: "loading"; what: string } | { kind: "error"; message: string } | Ready;

// Remembered per site, so a fake or second site doesn't inherit another's board ids.
let site = "";
const LAST_BOARD = () => `jira.board@${site}`;
const LAST_SPRINT = () => `jira.sprint@${site}`;
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const remembered = (key: string): number | null => {
  const n = Number(localStorage.getItem(key));
  return Number.isInteger(n) && n > 0 ? n : null;
};

export default class Jira extends View {
  private state: State = { kind: "loading", what: "Loading…" };
  private config: Config | null = null;
  private client: JiraClient | null = null;
  private gen = 0; // bumped by every load; a result from an older one is dropped
  private cx!: AsyncContext;

  init(_props: unknown, cx: AsyncContext) {
    this.cx = cx;
    this.reload();
    cx.spawn(async (cx) => {
      for (;;) {
        // "reload", "move KEY next|prev"
        const [cmd, key, dir] = (await nextCommand()).split(/[\s:]+/);
        if (cmd === "reload") this.reload();
        else if (cmd === "move" && key && (dir === "next" || dir === "prev")) this.move(key, dir === "next" ? 1 : -1);
        cx.notify();
      }
    });
  }

  private set(state: State) {
    this.state = state;
    this.cx.notify();
  }

  private ready(): Ready | null {
    return this.state.kind === "ready" ? this.state : null;
  }

  // Run a load; only the latest one may touch the state. Errors become the error state.
  private run(what: string, body: (gen: number) => Promise<State | null>) {
    const gen = ++this.gen;
    if (this.state.kind !== "ready") this.set({ kind: "loading", what });
    this.cx.spawn(async () => {
      try {
        const next = await body(gen);
        if (next && gen === this.gen) this.set(next);
      } catch (e) {
        if (gen === this.gen) this.set({ kind: "error", message: messageOf(e) });
      }
    });
  }

  // Re-read config and credentials, then everything from the boards down.
  reload() {
    this.run("Loading boards…", async (gen) => {
      this.config = await loadConfig();
      const creds = await loadCredentials(this.config);
      site = creds.site;
      this.client = new JiraClient(creds);
      const boards = await this.loadBoards(this.config, creds.project);
      const wanted = remembered(LAST_BOARD());
      const board = boards.find((b) => b.id === wanted) ?? boards[0];
      if (!board) throw new Error("no boards found for this project");
      return this.loadBoard(boards, board, gen);
    });
  }

  private async loadBoards(config: Config, project: string): Promise<Board[]> {
    const client = this.client!;
    if (!config.boards.length) return client.listBoards(project);
    return Promise.all(config.boards.map(async (id) => (await client.boardConfiguration(id)).board));
  }

  private async loadBoard(boards: Board[], board: Board, gen: number): Promise<State | null> {
    const client = this.client!;
    const { columns } = await client.boardConfiguration(board.id);
    const sprints = board.type === "scrum" ? await client.sprints(board.id) : [];
    const wanted = remembered(LAST_SPRINT());
    const sprint = sprints.find((s) => s.id === wanted) ?? sprints.find((s) => s.state === "active") ?? sprints[0] ?? null;
    if (gen !== this.gen) return null;
    localStorage.setItem(LAST_BOARD(), String(board.id));
    const cards = board.type === "scrum" && !sprint ? [] : await client.issues(board, sprint, jiraFields(this.config!.card));
    return { kind: "ready", boards, board, columns, sprints, sprint, cards, notice: null };
  }

  private selectBoard(board: Board) {
    const s = this.ready();
    if (!s || s.board.id === board.id) return;
    this.run("Loading board…", (gen) => this.loadBoard(s.boards, board, gen));
  }

  private selectSprint(sprint: Sprint) {
    const s = this.ready();
    if (!s || s.sprint?.id === sprint.id) return;
    localStorage.setItem(LAST_SPRINT(), String(sprint.id));
    this.run("Loading sprint…", async () => ({ ...s, sprint, cards: await this.client!.issues(s.board, sprint, jiraFields(this.config!.card)), notice: null }));
  }

  // Move a card to the neighbouring column by taking the Jira transition whose target status is in that column.
  move(key: string, step: 1 | -1) {
    const s = this.ready();
    const client = this.client;
    if (!s || !client) return;
    const card = s.cards.find((c) => c.key === key);
    const from = s.columns.findIndex((c) => card && c.statusIds.includes(card.statusId));
    const target = s.columns[from + step];
    if (!card || from < 0 || !target) return;
    const gen = ++this.gen;
    const notice = (text: string | null): Ready => ({ ...(this.ready() ?? s), notice: text });
    this.cx.spawn(async () => {
      try {
        const via = (await client.transitions(key)).find((t) => target.statusIds.includes(t.toId));
        if (!via) {
          if (gen === this.gen) this.set(notice(`${key} can't move to "${target.name}": no Jira transition leads there from its current status`));
          return;
        }
        await client.transition(key, via.id);
        if (gen !== this.gen) return;
        this.set({ ...notice(null), cards: s.cards.map((c) => (c.key === key ? { ...c, statusId: via.toId } : c)) });
        const cards = await client.issues(s.board, s.sprint, jiraFields(this.config!.card));
        if (gen === this.gen) this.set({ ...notice(null), cards });
      } catch (e) {
        if (gen === this.gen) this.set(notice(`moving ${key} to "${target.name}" failed: ${messageOf(e)}`));
      }
    });
  }

  render() {
    const t = theme();
    const root = v_flex().id("jira").size_full().bg(t.surface).p(10).gap(8).text_size(13);
    const s = this.state;
    if (s.kind === "loading") return root.child(div().text_color(t.muted).child(s.what));
    if (s.kind === "error") {
      return root
        .child(div().text_color(t.blocked).font_semibold().child("Jira can't load"))
        .child(div().text_color(t.foreground).child(s.message))
        .child(this.button("retry", "↻ Retry", () => this.reload()));
    }

    const chip = (id: string, label: string, active: boolean, onClick: () => void) =>
      div().id(id).px(8).py(3).rounded(6).cursor_pointer().flex_none()
        .bg(active ? t.selected : t.raised).text_color(active ? t.foreground : t.muted)
        .hover((h) => h.bg(t.hover)).on_click(onClick).child(label);

    root.child(
      h_flex().gap(6).items_center()
        .children(s.boards.map((b) => chip(`board-${b.id}`, b.name, b.id === s.board.id, () => this.selectBoard(b))))
        .child(div().flex_1())
        .child(this.button("reload", "↻", () => this.reload())),
    );
    if (s.board.type === "scrum") {
      root.child(
        s.sprints.length
          ? h_flex().gap(6).items_center().children(s.sprints.map((sp) => chip(`sprint-${sp.id}`, sp.name, sp.id === s.sprint?.id, () => this.selectSprint(sp))))
          : div().text_color(t.muted).child("No active or future sprints"),
      );
    }
    if (s.notice) root.child(div().text_color(t.blocked).child(s.notice));
    return root.child(
      h_flex().flex_1().min_h_0().gap(8).items_stretch().children(s.columns.map((col, i) => this.column(s, col, i))),
    );
  }

  private button(id: string, label: string, onClick: () => void): Element {
    const t = theme();
    return div().id(id).px(8).py(3).rounded(6).cursor_pointer().flex_none().bg(t.raised).text_color(t.foreground)
      .hover((h) => h.bg(t.hover)).on_click(onClick).child(label);
  }

  private column(s: Ready, col: Column, index: number): Element {
    const t = theme();
    const cards = s.cards.filter((c) => col.statusIds.includes(c.statusId));
    return v_flex().id(`col-${index}`).flex_1().h_full().min_w_0().min_h_0().gap(6).p(6).rounded(8).bg(t.canvas)
      .child(div().text_color(t.muted).font_semibold().child(`${col.name} · ${cards.length}`))
      .child(v_flex().id(`col-${index}-cards`).flex_1().min_h_0().gap(6).overflow_y_scroll().children(cards.map((c) => this.card(s, c, index))));
  }

  private card(s: Ready, card: Card, column: number): Element {
    const t = theme();
    const lines = this.config!.card.map((id) => ({ id, text: renderField(id, card) })).filter((l) => l.text);
    const arrow = (dir: "‹" | "›", step: 1 | -1) => {
      const enabled = column + step >= 0 && column + step < s.columns.length;
      return div().id(`mv-${card.key}-${dir}`).px(8).rounded(4).text_color(enabled ? t.foreground : t.dim)
        .when(enabled, (e) => e.cursor_pointer().hover((h) => h.bg(t.hover)).on_click(() => this.move(card.key, step)))
        .child(dir);
    };
    return v_flex().id(`card-${card.key}`).gap(2).p(8).rounded(6).bg(t.raised).border_1().border_color(t.border)
      .children(lines.map((l) => div().text_color(l.id === "summary" ? t.foreground : t.muted).child(l.text)))
      .child(h_flex().justify_end().gap(4).child(arrow("‹", -1)).child(arrow("›", 1)));
  }
}
