import { sql } from "drizzle-orm";
import { addDays, dateStr, firstOnOrAfter, isoWeekday, pinRule, RecurrenceRule, type RecurrenceRuleT } from "./recurrence-rule";
import { listLists, nameKey } from "./lists";
import type { Ctx } from "./tasks";
import { dealCandidates, type DealCandidate } from "./rows";
import { viewerOf } from "./visibility";

/**
 * Quick add (design module10 2.1, 9.3): one line of text in, the fields of a task out. `parseQuickAdd` is PURE (no database, the clock is an argument), so the web,
 * the AI and the API all get the same answer. Rules, as in TickTick but in Vietnamese too:
 *  - ONE date phrase, ONE time (or time range), ONE estimate, ONE recurrence, ONE priority, ONE receiver, ONE list: the first of each kind; later ones stay in the name.
 *  - A time alone ("15h") means today, or tomorrow when it has already passed. "15h-17h" is the planned time (Lịch làm), not the deadline's time.
 *  - `1h30`, `2h30`, `3h15` (hour up to 3, with minutes) is an estimate; `15h30` and a bare `15h` are times. `30p`, `30m`, `30 phút` are estimates.
 *  - Marks: `#tag` `#[tag có dấu cách]` `#"tag"`, `@người` `@[tên]`, `~list` (only a query: the client opens the picker), `!cao|tb|thấp|1|2|3`, `$deal` (a query).
 *  - Working-day recurrence is Monday to Friday. Times are Vietnam time (+07:00).
 */
export interface QuickToken {
  kind: "date" | "time" | "range" | "estimate" | "recurrence" | "priority" | "tag" | "assignee" | "list" | "deal";
  start: number;
  end: number;
  text: string;
}

export interface QuickParse {
  /** The text as parsed (Unicode NFC): positions of `tokens` are in this string. */
  text: string;
  /** What is left of the text once the recognised phrases are removed. */
  name: string;
  due_date: string | null;
  /** Set for a single time; a range sets `plan_start` / `plan_end` instead. */
  due_time: string | null;
  plan_start: string | null;
  plan_end: string | null;
  estimate_min: number | null;
  priority: "high" | "medium" | "low" | null;
  recurrence: { rule: RecurrenceRuleT; anchor: "due" } | null;
  tags: string[];
  /** The text after `@`, or null. `me` / `toi` mean the caller. */
  assignee_query: string | null;
  /** The text after `~` ("" = just open the list picker), or null when there is no `~`. */
  list_query: string | null;
  deal_query: string | null;
  tokens: QuickToken[];
}

/** Lower case, no accents, same length as the NFC input (one output unit per input unit). */
export function fold(s: string): string {
  let out = "";
  for (const ch of s) out += ch === "đ" || ch === "Đ" ? "d" : ch.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  return out;
}

const VN_MS = 7 * 3600_000;
const vnNow = (now: Date): { date: string; minutes: number } => {
  const t = new Date(now.getTime() + VN_MS);
  return { date: t.toISOString().slice(0, 10), minutes: t.getUTCHours() * 60 + t.getUTCMinutes() };
};
const hhmm = (min: number): string => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const iso = (date: string, min: number): string => `${date}T${hhmm(min)}:00+07:00`;

const VN_DAY = "t[2-7]|cn|chu nhat|thu (?:hai|ba|tu|nam|sau|bay|[2-7])";
const EN_DAY = "monday|tuesday|wednesday|thursday|friday|saturday|sunday";
const EN_DAY_ANY = "mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?";
const DAY_NUM: Record<string, number> = { t2: 1, t3: 2, t4: 3, t5: 4, t6: 5, t7: 6, cn: 7, "chu nhat": 7, "thu hai": 1, "thu ba": 2, "thu tu": 3, "thu nam": 4, "thu sau": 5, "thu bay": 6, "thu 2": 1, "thu 3": 2, "thu 4": 3, "thu 5": 4, "thu 6": 5, "thu 7": 6,
  mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6, sun: 7, sunday: 7 };
const dayNum = (s: string): number => DAY_NUM[s.replace(/\s+/g, " ")] ?? 0;
const B = "(?<![a-z0-9])";
const E = "(?![a-z0-9])";

interface Cand {
  kind: QuickToken["kind"];
  start: number;
  end: number;
  value?: unknown;
}

function* matches(re: RegExp, f: string): Generator<RegExpExecArray> {
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(f))) {
    if (m[0].length === 0) re.lastIndex++;
    else yield m;
  }
}

const validDate = (y: number, m: number, d: number): boolean => {
  if (m < 1 || m > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
};

export function parseQuickAdd(input: string, now: Date, opts: { keepDateText?: boolean } = {}): QuickParse {
  const text = input.normalize("NFC");
  const f = fold(text);
  const today = vnNow(now).date;
  const cands: Cand[] = [];
  const push = (kind: Cand["kind"], m: RegExpExecArray, value?: unknown) => cands.push({ kind, start: m.index, end: m.index + m[0].length, value });
  const mondayNext = (): string => addDays(today, 8 - isoWeekday(today));
  const nextDay = (wd: number): string => addDays(today, ((wd - isoWeekday(today) + 6) % 7) + 1);

  // ---- marks (read on the original text, so that names keep accents and case) ----
  const TAG = /(?<=^|\s)#(?:\[([^\]]+)\]|"([^"]+)"|([^\s#@!~$[\]"]+))/gu;
  for (const m of matches(TAG, text)) cands.push({ kind: "tag", start: m.index, end: m.index + m[0].length, value: (m[1] ?? m[2] ?? m[3] ?? "").trim() });
  for (const m of matches(/(?<=^|\s)@(?:\[([^\]]+)\]|([^\s#@!~$[\]]+))/gu, text)) cands.push({ kind: "assignee", start: m.index, end: m.index + m[0].length, value: (m[1] ?? m[2] ?? "").trim() });
  for (const m of matches(/(?<=^|\s)~(?:\[([^\]]+)\]|([^\s#@!~$[\]]*))/gu, text)) cands.push({ kind: "list", start: m.index, end: m.index + m[0].length, value: (m[1] ?? m[2] ?? "").trim() });
  for (const m of matches(/(?<=^|\s)\$(?:\[([^\]]+)\]|([^\s#@!~$[\]]*))/gu, text)) cands.push({ kind: "deal", start: m.index, end: m.index + m[0].length, value: (m[1] ?? m[2] ?? "").trim() });
  for (const m of matches(new RegExp(`(?<=^|\\s)!(cao|tb|thap|high|medium|med|low|1|2|3)${E}`, "g"), f)) {
    const k = m[1]!;
    cands.push({ kind: "priority", start: m.index, end: m.index + m[0].length, value: k === "cao" || k === "high" || k === "1" ? "high" : k === "tb" || k === "medium" || k === "med" || k === "2" ? "medium" : "low" });
  }

  // ---- estimate ----
  for (const m of matches(new RegExp(`${B}(\\d{1,3})\\s?(?:p|m|min|mins|phut)${E}`, "g"), f)) push("estimate", m, Number(m[1]));
  for (const m of matches(new RegExp(`${B}([1-3])h([0-5]\\d)${E}`, "g"), f)) push("estimate", m, Number(m[1]) * 60 + Number(m[2]));

  // ---- recurrence ----
  const rec = (re: string, build: (m: RegExpExecArray) => RecurrenceRuleT) => {
    for (const m of matches(new RegExp(`${B}(?:${re})${E}`, "g"), f)) push("recurrence", m, build(m));
  };
  rec("moi ngay lam viec|every weekday|weekdays|cac ngay trong tuan", () => ({ freq: "weekday", interval: 1 }));
  rec("hang ngay|moi ngay|every day|daily", () => ({ freq: "day", interval: 1 }));
  rec("(?:moi|every) (\\d{1,3}) (?:ngay|days)", (m) => ({ freq: "day", interval: Number(m[1]) }));
  rec("hang tuan|moi tuan|weekly|every week", () => ({ freq: "week", interval: 1 }));
  rec("(?:moi|every) (\\d{1,3}) (?:tuan|weeks)", (m) => ({ freq: "week", interval: Number(m[1]) }));
  rec("hang thang|moi thang|monthly|every month", () => ({ freq: "month", interval: 1 }));
  rec("(?:moi|every) (\\d{1,3}) (?:thang|months)", (m) => ({ freq: "month", interval: Number(m[1]) }));
  rec("hang nam|moi nam|yearly|annually|every year", () => ({ freq: "year", interval: 1 }));
  rec("(?:moi|every) (\\d{1,3}) (?:nam|years)", (m) => ({ freq: "year", interval: Number(m[1]) }));
  rec("ngay (\\d{1,2}) (?:hang|moi) thang", (m) => ({ freq: "month", interval: 1, month_mode: "day", month_day: Math.min(31, Math.max(1, Number(m[1]))) }));
  const DAYS = `${VN_DAY}|${EN_DAY_ANY}`;
  rec(`(?:moi|hang|every) ((?:${DAYS})(?:\\s*(?:,|va|and)\\s*(?:${DAYS}))*)`, (m) => {
    const days = [...m[1]!.matchAll(new RegExp(`${VN_DAY}|${EN_DAY_ANY}`, "g"))].map((x) => dayNum(x[0]));
    return { freq: "week", interval: 1, weekdays: [...new Set(days)].sort((a, b) => a - b) };
  });
  const NTH: Record<string, number> = { "dau tien": 1, "thu nhat": 1, "thu hai": 2, "thu ba": 3, "thu tu": 4, "cuoi cung": -1, cuoi: -1 };
  rec(`(${VN_DAY}) (dau tien|thu nhat|thu hai|thu ba|thu tu|cuoi cung|cuoi) (?:cua |trong )?(?:moi |hang )?thang`, (m) => ({ freq: "month", interval: 1, month_mode: "nth_weekday", nth: NTH[m[2]!]!, weekday: dayNum(m[1]!) }));

  // ---- date ----
  const date = (re: string, val: (m: RegExpExecArray) => string | null) => {
    for (const m of matches(new RegExp(`${B}(?:${re})${E}`, "g"), f)) {
      const v = val(m);
      if (v) push("date", m, v);
    }
  };
  date("hom nay|hnay|today|td", () => today);
  date("ngay mai|mai|tomorrow|tmr", () => addDays(today, 1));
  date("ngay kia|kia", () => addDays(today, 2));
  date("(\\d{1,3}) ngay nua|in (\\d{1,3}) days?", (m) => addDays(today, Number(m[1] ?? m[2])));
  date("tuan sau|tuan toi|next week", mondayNext);
  date(`(${VN_DAY}) tuan (?:sau|toi)`, (m) => addDays(mondayNext(), dayNum(m[1]!) - 1));
  date(`next (${EN_DAY_ANY})`, (m) => nextDay(dayNum(m[1]!)));
  date(VN_DAY, (m) => nextDay(dayNum(m[0])));
  date(EN_DAY, (m) => nextDay(dayNum(m[0])));
  for (const m of matches(/(?<![0-9/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![0-9/])/g, f)) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    const ty = Number(today.slice(0, 4));
    let y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : ty;
    if (!validDate(y, mo, d)) continue;
    let s = `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    if (!m[3] && s < today) {
      y = ty + 1;
      if (!validDate(y, mo, d)) continue;
      s = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
    push("date", m, s);
  }

  // ---- time and time range ----
  const atoms: { start: number; end: number; min: number }[] = [];
  for (const m of matches(/(?<![a-z0-9:/.])(?:(\d{1,2})(?::(\d{2}))?\s?(am|pm)|(\d{1,2})h(\d{2})?|(\d{1,2}):(\d{2}))(?![a-z0-9:])/g, f)) {
    let h: number;
    let mi: number;
    if (m[3]) {
      h = Number(m[1]);
      mi = m[2] ? Number(m[2]) : 0;
      if (h < 1 || h > 12) continue;
      h = (h % 12) + (m[3] === "pm" ? 12 : 0);
    } else if (m[4] !== undefined) {
      h = Number(m[4]);
      mi = m[5] ? Number(m[5]) : 0;
    } else {
      h = Number(m[6]);
      mi = Number(m[7]);
    }
    if (h > 23 || mi > 59) continue;
    atoms.push({ start: m.index, end: m.index + m[0].length, min: h * 60 + mi });
  }
  // A time that is the start of an estimate or lies inside another phrase is dropped later by the overlap rule.
  for (let k = 0; k < atoms.length; k++) {
    const a = atoms[k]!;
    const nx = atoms[k + 1];
    if (nx && /^\s*(?:-|–|den|to)\s*$/.test(f.slice(a.end, nx.start)) && nx.min > a.min) {
      cands.push({ kind: "range", start: a.start, end: nx.end, value: [a.min, nx.min] });
      k++;
    } else cands.push({ kind: "time", start: a.start, end: a.end, value: a.min });
  }

  // ---- choose: leftmost first (longer first on a tie), no overlaps, one of each kind except tags ----
  cands.sort((a, b) => a.start - b.start || b.end - a.end);
  const taken: Cand[] = [];
  const kindOf = (k: Cand["kind"]) => (k === "range" ? "time" : k);
  const used = new Set<string>();
  for (const c of cands) {
    const k = kindOf(c.kind);
    if (c.kind !== "tag" && used.has(k)) continue;
    if (taken.some((t) => c.start < t.end && t.start < c.end)) continue;
    taken.push(c);
    used.add(k);
  }
  const one = (k: Cand["kind"]) => taken.find((c) => c.kind === k);

  const out: QuickParse = { text, name: "", due_date: null, due_time: null, plan_start: null, plan_end: null, estimate_min: null, priority: null, recurrence: null, tags: [], assignee_query: null, list_query: null, deal_query: null, tokens: [] };
  const d = one("date");
  const r = one("recurrence");
  const tm = one("time");
  const rg = one("range");
  const est = one("estimate");
  if (est) out.estimate_min = Math.max(5, Math.ceil((est.value as number) / 5) * 5);
  const pr = one("priority");
  if (pr) out.priority = pr.value as QuickParse["priority"];
  out.tags = taken.filter((c) => c.kind === "tag").map((c) => c.value as string).filter(Boolean);
  const asg = one("assignee");
  if (asg) out.assignee_query = asg.value as string;
  const lst = one("list");
  if (lst) out.list_query = lst.value as string;
  const dl = one("deal");
  if (dl) out.deal_query = dl.value as string;

  let date0: string | null = d ? (d.value as string) : null;
  if (r) {
    const rule = RecurrenceRule.parse((r.value as RecurrenceRuleT));
    if (!date0) date0 = firstOnOrAfter(rule, today);
    out.recurrence = { rule: pinRule(rule, date0), anchor: "due" };
  }
  if (rg) {
    const [a, b] = rg.value as [number, number];
    date0 = date0 ?? today;
    out.plan_start = iso(date0, a);
    out.plan_end = iso(date0, b);
  } else if (tm) {
    const min = tm.value as number;
    if (!date0) date0 = min <= vnNow(now).minutes ? addDays(today, 1) : today;
    out.due_time = hhmm(min);
  }
  out.due_date = date0;

  for (const c of taken) out.tokens.push({ kind: c.kind, start: c.start, end: c.end, text: text.slice(c.start, c.end) });
  const dateKinds = new Set(["date", "time", "range", "estimate", "recurrence"]);
  let name = "";
  let pos = 0;
  for (const c of taken) {
    if (opts.keepDateText && dateKinds.has(c.kind)) continue;
    name += text.slice(pos, c.start);
    pos = c.end;
  }
  name += text.slice(pos);
  out.name = name.replace(/\s+/g, " ").trim();
  return out;
}

// ---- resolving names against the database (people, tags, lists) --------------------------------------------------------------------------------

export interface QuickResolved extends QuickParse {
  assignee: { id: string; full_name: string } | null;
  assignee_candidates: { id: string; full_name: string }[];
  resolved_tags: { name: string; tag_id: string | null; scope: "personal" | "shared" | null }[];
  list_candidates: { id: string; name: string; kind: string }[];
  /** Deals the text after `$` may mean: only deals the caller sees (the row rule of the Datahub), at most 8 (design 9.3). */
  deal_candidates: DealCandidate[];
  /** The date as TickTick shows it: `dateStr` of the day. Kept so that clients can show it without parsing. */
  today: string;
}

/** The pure parse plus the people, tags and lists the marks name. A mark that matches several people or lists is returned as candidates, never chosen (design 10: ask back). */
export async function quickParse(ctx: Ctx, i: { text: string; keep_date_text?: boolean; now?: string }): Promise<QuickResolved> {
  const v = await viewerOf(ctx);
  const now = i.now ? new Date(i.now) : new Date();
  const p = parseQuickAdd(i.text, now, { keepDateText: i.keep_date_text });
  const out: QuickResolved = { ...p, assignee: null, assignee_candidates: [], resolved_tags: [], list_candidates: [], deal_candidates: [], today: dateStr(new Date(now.getTime() + VN_MS)) };
  if (!v.member) return out;
  const principal = await ctx.access.requirePrincipal();
  if (p.assignee_query !== null && p.assignee_query !== "") {
    const q = fold(p.assignee_query);
    if (q === "me" || q === "toi") {
      const [u] = (await ctx.db.execute(sql`SELECT id, full_name FROM users WHERE id = ${v.userId}::uuid`)).rows as { id: string; full_name: string }[];
      if (u) out.assignee = u;
    } else if (principal.managerId) {
      const r = await ctx.db.execute(sql`SELECT u.id, u.full_name FROM users u JOIN org_memberships m ON m.user_id = u.id /*scope:system*/
        WHERE m.manager_id = ${principal.managerId}::uuid AND m.valid_to IS NULL AND u.kind = 'person' AND u.status = 'active' AND u.roles && ARRAY['manager','leader','user']::text[]`);
      const hits = (r.rows as { id: string; full_name: string }[]).filter((u) => {
        const f = fold(u.full_name);
        return f === q || f.split(/\s+/).some((w) => w.startsWith(q)) || f.includes(q);
      });
      // An exact whole-word match on one person wins over longer names that merely contain the text.
      const exact = hits.filter((u) => fold(u.full_name).split(/\s+/).includes(q));
      const pick = exact.length === 1 ? exact : hits;
      if (pick.length === 1) out.assignee = pick[0]!;
      else out.assignee_candidates = pick.slice(0, 8);
    }
  }
  for (const name of p.tags) {
    const key = nameKey(name);
    const [hit] = (await ctx.db.execute(sql`SELECT id, scope FROM ws_tags /*scope:system*/ WHERE deleted_at IS NULL AND name_norm = ${key}
      AND ((scope = 'personal' AND owner_id = ${v.userId}::uuid) OR (scope = 'shared' AND tree_id = ${principal.managerId ?? null}::uuid)) ORDER BY (scope = 'personal') DESC LIMIT 1`)).rows as { id: string; scope: "personal" | "shared" }[];
    out.resolved_tags.push({ name, tag_id: hit?.id ?? null, scope: hit?.scope ?? null });
  }
  if (p.list_query !== null) {
    const q = nameKey(p.list_query);
    const lists = (await listLists(ctx, { status: "not_archived" })).items as { id: string; name: string; kind: string; status: string }[];
    out.list_candidates = lists.filter((l) => l.status !== "done" && (q === "" || nameKey(l.name).includes(q))).slice(0, 8).map((l) => ({ id: l.id, name: l.name, kind: l.kind }));
  }
  if (p.deal_query !== null && p.deal_query !== "") out.deal_candidates = await dealCandidates(ctx, principal.managerId ?? null, p.deal_query);
  return out;
}
