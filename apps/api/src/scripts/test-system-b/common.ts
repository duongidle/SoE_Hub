import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { and, eq, sql } from "drizzle-orm";
import pg from "pg";
import { users } from "@soe/db";
import type { Actor } from "@soe/shared";
import { createContainer, type Container } from "../../bootstrap";
import { dispatchOutboxOnce } from "../../core/outbox-dispatcher";
import { defaultSubscribers } from "../../core/subscribers";
import { processPendingColumns, processPendingMerges, processPendingRefills } from "../../modules/datahub";
import { SEED_DIR_DEFAULT, addDays, mulberry32, type PeopleFile, type PersonCfg } from "../test-system-gen";

export { addDays, mulberry32 };
/** Chữ không được có trong dữ liệu. "thử việc" là thuật ngữ nhân sự thật (lộ trình, đánh giá thử việc) nên được bỏ qua. */
const FORBIDDEN_RE = /mẫu|thử|demo|test|tạm/i;
export const FORBIDDEN = { test: (s: string): boolean => FORBIDDEN_RE.test(s.replace(/thử việc/gi, "")) };
export const SEED_DIR = (process.env.TEST_SYSTEM_SEED_DIR ?? SEED_DIR_DEFAULT).replace(/\/?$/, "/");
export const REPO_PARENT = fileURLToPath(new URL("../../../../../../", import.meta.url));
export const ACCOUNTS_FILE = process.env.DEMO_ACCOUNTS_FILE ?? REPO_PARENT + "SoE_hub_tai-khoan-dev.txt";
export const EXAMPLES = fileURLToPath(new URL("../../../../../examples/", import.meta.url));

export const arg = (n: string): string | undefined => { const i = process.argv.indexOf("--" + n); return i >= 0 ? process.argv[i + 1] : undefined; };
export const has = (n: string): boolean => process.argv.includes("--" + n);
const t0 = Date.now();
export const log = (...a: unknown[]): void => console.log("[" + ((Date.now() - t0) / 1000).toFixed(0) + "s]", ...a);

export const actorOf = (userId: string): Actor => ({ userId, via: "web", connectionId: null, automationId: null, sessionId: null, scopes: [], ip: null, userAgent: null });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Call = (name: string, input?: Record<string, unknown>) => Promise<any>;
export const as = (c: Container, userId: string): Call => async (name, input = {}) => (await c.executor.execute(name, input, { actor: actorOf(userId), requestId: randomUUID() })).result;

export function readJson<T>(rel: string): T {
  const p = SEED_DIR + rel;
  if (!existsSync(p)) throw new Error("Thiếu file nội dung ngoài repo: " + p);
  return JSON.parse(readFileSync(p, "utf8")) as T;
}
export const readText = (rel: string): string => { const p = SEED_DIR + rel; if (!existsSync(p)) throw new Error("Thiếu file nội dung ngoài repo: " + p); return readFileSync(p, "utf8"); };
export const listDir = (rel: string): string[] => readdirSync(SEED_DIR + rel).sort();
export const hasSeed = (rel: string): boolean => existsSync(SEED_DIR + rel);

/** Một ngữ cảnh chạy: container, id người, gọi lệnh theo người, hàng đợi tính lại, kết nối chủ schema (chỉ để chỉnh mốc thời gian). */
export interface Env {
  c: Container;
  db: Container["db"]["db"];
  owner: pg.Client;
  people: PersonCfg[];
  today: string;
  ids: Record<string, string>;
  names: Record<string, string>;
  call: (key: string) => Call;
  drain: () => Promise<void>;
  /** Chỉnh mốc thời gian bằng SQL chủ schema (chỉ ngày giờ, không đổi số liệu). */
  sql: <T = Record<string, unknown>>(q: string, p?: unknown[]) => Promise<T[]>;
  /** Giờ Việt Nam của một ngày + giờ:phút. */
  at: (date: string, hhmm: string) => string;
  rng: (salt: number) => () => number;
}

export async function openEnv(): Promise<Env> {
  if (new URL(process.env.DATABASE_URL ?? "").pathname !== new URL(process.env.DATABASE_MIGRATE_URL ?? "").pathname) throw new Error("DATABASE_URL và DATABASE_MIGRATE_URL phải cùng một DB.");
  const pf = JSON.parse(readFileSync(SEED_DIR + "people.json", "utf8")) as PeopleFile;
  const c = createContainer({}, "test-system-b");
  const db = c.db.db;
  const owner = new pg.Client({ connectionString: process.env.DATABASE_MIGRATE_URL });
  await owner.connect();
  const ids: Record<string, string> = {}, names: Record<string, string> = {};
  for (const p of pf.people) {
    const [u] = await db.select({ id: users.id }).from(users).where(eq(users.email, p.email)).limit(1);
    if (!u) throw new Error("Chưa có tài khoản " + p.email + ": chạy phần A (test-system:seed --reset) trước.");
    ids[p.key] = u.id; names[p.key] = p.name;
  }
  const env: Env = {
    c, db, owner, people: pf.people, today: pf.today, ids, names,
    call: (key) => as(c, ids[key]!),
    drain: async () => {
      for (let i = 0; i < 200; i++) {
        const n = await dispatchOutboxOnce(db, defaultSubscribers(c.events, c.config.AUTH_SECRET), c.logger, { batchSize: 1000 });
        const m = await processPendingColumns(db), g = await processPendingMerges(db), f = await processPendingRefills(db);
        if (n === 0 && m === 0 && g === 0 && f === 0) return;
      }
      throw new Error("Hàng đợi tính lại không hết sau 200 vòng.");
    },
    sql: async <T,>(q: string, p: unknown[] = []) => (await owner.query(q, p)).rows as T[],
    at: (date, hhmm) => date + "T" + hhmm + ":00+07:00",
    rng: (salt) => mulberry32(20261129 + salt * 7919),
  };
  return env;
}
export async function closeEnv(e: Env): Promise<void> { await e.owner.end(); await e.c.db.close(); }

/** Chạy một khối ghi mốc thời gian của dữ liệu lịch sử: tắt trigger chỉ-thêm của nhật ký dòng trong giao dịch. */
export async function backdate(e: Env, fn: () => Promise<void>): Promise<void> {
  await e.owner.query("BEGIN");
  try { await e.owner.query("SET LOCAL session_replication_role = replica"); await fn(); await e.owner.query("COMMIT"); } catch (err) { await e.owner.query("ROLLBACK"); throw err; }
}
export { and, eq, sql };

export const pick = <T,>(r: () => number, a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
export const rint = (r: () => number, a: number, b: number): number => a + Math.floor(r() * (b - a + 1));
export function shuffle<T>(r: () => number, a: readonly T[]): T[] { const o = [...a]; for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [o[i], o[j]] = [o[j]!, o[i]!]; } return o; }
export const hhmm = (min: number): string => String(Math.floor(min / 60)).padStart(2, "0") + ":" + String(min % 60).padStart(2, "0");
export const wdayOf = (iso: string): number => { const d = new Date(iso + "T00:00:00Z").getUTCDay(); return d === 0 ? 7 : d; };
