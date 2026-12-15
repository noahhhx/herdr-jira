// Jira Cloud client over `exec("curl", ...)`: Herdr refuses a mod's `fetch`.
// The token stays out of argv when Herdr lets us write a curl config under the
// user's runtime dir; otherwise it falls back to `-u email:token`.

import { exec, writeTextFile, readTextFile } from "herdr";
import type { Credentials } from "./config";

export interface Board {
  id: number;
  name: string;
  type: "scrum" | "kanban" | "simple";
}
export interface Column {
  name: string;
  statusIds: string[];
}
export interface Sprint {
  id: number;
  name: string;
  state: string;
}
export interface Card {
  key: string;
  statusId: string;
  fields: Record<string, unknown>;
}
export interface Assignee {
  accountId: string;
  displayName: string;
}
export interface Transition {
  id: string;
  name: string;
  toId: string;
}

// Atlassian Document Format, as far as we write it: a doc of paragraphs of text and hard breaks.
export type Adf = {
  version: 1;
  type: "doc";
  content: { type: "paragraph"; content: ({ type: "text"; text: string } | { type: "hardBreak" })[] }[];
};
export interface IssueEdit {
  fields?: Record<string, unknown>;
  update?: Record<string, unknown[]>;
}

export class JiraError extends Error {}

type Json = any; // eslint-disable-line -- Jira's bodies are validated by the fields we read

const PAGE = 100;

export class JiraClient {
  private authArgs: Promise<string[]> | null = null;

  constructor(private readonly creds: Credentials) {}

  // curl config file (mode 600, in the 0700 runtime dir) holding the credentials; null if Herdr won't write it.
  private async prepareAuth(): Promise<string[]> {
    const { email, token } = this.creds;
    const basic = ["-u", `${email}:${token}`];
    try {
      const uid = (await exec("id", ["-u"])).stdout.trim();
      const dir = `/run/user/${uid}/herdr-jira`;
      const made = await exec("mkdir", ["-p", "-m", "700", dir]);
      if (made.code !== 0) return basic;
      const file = `${dir}/curl-auth.conf`;
      const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      await writeTextFile(file, `user = "${esc(`${email}:${token}`)}"\n`, await readTextFile(file));
      await exec("chmod", ["600", file]);
      return ["-K", file];
    } catch {
      return basic;
    }
  }

  private async request(method: "GET" | "POST" | "PUT", path: string, query: Record<string, string> = {}, body?: unknown): Promise<Json> {
    this.authArgs ??= this.prepareAuth();
    const auth = await this.authArgs;
    const qs = Object.entries(query).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
    const url = this.creds.site + path + (qs ? "?" + qs : "");
    const args = ["-sS", ...auth, "-X", method, "-H", "Accept: application/json", "-w", "\n%{http_code}"];
    if (body !== undefined) args.push("-H", "Content-Type: application/json", "--data-binary", JSON.stringify(body));
    const r = await exec("curl", [...args, url]);
    if (r.code !== 0) throw new JiraError(`curl failed (${r.code}): ${r.stderr.trim() || "no output"}`);
    const nl = r.stdout.lastIndexOf("\n");
    const status = Number(r.stdout.slice(nl + 1));
    const text = r.stdout.slice(0, nl);
    let json: Json;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    if (status < 200 || status >= 300) {
      const msgs: string[] = [...(json?.errorMessages ?? []), ...Object.values<string>(json?.errors ?? {})];
      throw new JiraError(`Jira ${status} for ${method} ${path}: ${msgs.join("; ") || text.trim() || "no details"}`);
    }
    return json;
  }

  private async pages<T>(path: string, query: Record<string, string>, pick: (page: Json) => T[]): Promise<T[]> {
    const out: T[] = [];
    for (let startAt = 0; ; ) {
      const page = await this.request("GET", path, { ...query, startAt: String(startAt), maxResults: String(PAGE) });
      const items = pick(page);
      out.push(...items);
      startAt += items.length;
      if (!items.length || page.isLast === true || (typeof page.total === "number" && startAt >= page.total)) return out;
    }
  }

  private toBoard(b: Json): Board {
    const type = b.type === "scrum" || b.type === "kanban" ? b.type : "simple";
    return { id: b.id, name: String(b.name), type };
  }

  async listBoards(project: string): Promise<Board[]> {
    const raw = await this.pages<Json>("/rest/agile/1.0/board", { projectKeyOrId: project }, (p) => p.values ?? []);
    return raw.map((b) => this.toBoard(b));
  }

  // Name and type come with the configuration, so a configured board id needs no list call.
  async boardConfiguration(id: number): Promise<{ board: Board; columns: Column[] }> {
    const c = await this.request("GET", `/rest/agile/1.0/board/${id}/configuration`);
    const columns: Column[] = (c.columnConfig?.columns ?? []).map((col: Json) => ({ name: String(col.name), statusIds: (col.statuses ?? []).map((s: Json) => String(s.id)) }));
    return { board: this.toBoard(c), columns };
  }

  async sprints(boardId: number): Promise<Sprint[]> {
    const raw = await this.pages<Json>(`/rest/agile/1.0/board/${boardId}/sprint`, { state: "active,future" }, (p) => p.values ?? []);
    return raw.map((s) => ({ id: s.id, name: String(s.name), state: String(s.state) }));
  }

  // A scrum board shows the union of the picked sprints' issues (deduped by key,
  // first wins); a kanban/simple board has no sprints, so `sprints` is empty.
  async issues(board: Board, sprints: Sprint[], fields: string[]): Promise<Card[]> {
    const paths = sprints.length ? sprints.map((s) => `/rest/agile/1.0/sprint/${s.id}/issue`) : [`/rest/agile/1.0/board/${board.id}/issue`];
    const lists = await Promise.all(paths.map((path) => this.pages<Json>(path, { fields: fields.join(",") }, (p) => p.issues ?? [])));
    const seen = new Set<string>();
    return lists.flat().filter((i) => !seen.has(i.key) && !!seen.add(i.key)).map((i) => this.toCard(i));
  }

  private toCard(i: Json): Card {
    return { key: String(i.key), statusId: String(i.fields?.status?.id ?? ""), fields: i.fields ?? {} };
  }

  async issue(key: string, fields: string[]): Promise<Card> {
    return this.toCard(await this.request("GET", `/rest/api/3/issue/${encodeURIComponent(key)}`, { fields: fields.join(",") }));
  }

  async transitions(key: string): Promise<Transition[]> {
    const r = await this.request("GET", `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`);
    return (r.transitions ?? []).map((t: Json) => ({ id: String(t.id), name: String(t.name), toId: String(t.to?.id ?? "") }));
  }

  async transition(key: string, transitionId: string): Promise<void> {
    await this.request("POST", `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`, {}, { transition: { id: transitionId } });
  }

  async addComment(key: string, body: Adf): Promise<void> {
    await this.request("POST", `/rest/api/3/issue/${encodeURIComponent(key)}/comment`, {}, { body });
  }

  // Jira answers 204 with no body.
  async editIssue(key: string, edit: IssueEdit): Promise<void> {
    await this.request("PUT", `/rest/api/3/issue/${encodeURIComponent(key)}`, {}, edit);
  }

  // People who can be assigned `key`; `query` filters by name or email.
  async assignableUsers(key: string, query: string): Promise<Assignee[]> {
    const r = await this.request("GET", "/rest/api/3/user/assignable/search", { issueKey: key, query, maxResults: "50" });
    return (Array.isArray(r) ? r : []).map((u: Json) => ({ accountId: String(u.accountId), displayName: String(u.displayName ?? u.accountId) }));
  }

  // The assignee endpoint needs only the Assign Issues permission; null unassigns. Jira answers 204.
  async assign(key: string, accountId: string | null): Promise<void> {
    await this.request("PUT", `/rest/api/3/issue/${encodeURIComponent(key)}/assignee`, {}, { accountId });
  }

  // Auth mode actually in use, for diagnostics.
  async authMode(): Promise<"curl-config" | "argv"> {
    this.authArgs ??= this.prepareAuth();
    return (await this.authArgs)[0] === "-K" ? "curl-config" : "argv";
  }
}
