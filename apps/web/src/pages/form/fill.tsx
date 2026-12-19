// The page of a person filling a form: `/f/<code>`, outside the app shell. A public form needs no login; an internal form uses the login
// (design module7 3, 4, 5). The page asks the internal door first when someone is logged in and falls back to the public one.
import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClass } from "@/components/ui/form";
import { ApiError, api } from "@/lib/api";
import { useMe } from "@/lib/session";
import { accentOf, Elapsed, fmtElapsed, FormRenderer, formProgress } from "./renderer";
import { canPick, flat, type FormConfig, isSelect, type Question, visibleIds } from "./model";
import type { SourceCtx } from "./result-block";
import { applyPick, changedIds, type LookupItem, missingRequired, pickGone } from "./source-model";
import { runsByButton, useSourceRunner } from "./use-source";

interface FillView {
  mode: "public" | "internal";
  code: string;
  name: string;
  state: string;
  message: string | null;
  config: FormConfig | null;
  fill_token: string | null;
  attempt_id: string;
  draft?: Record<string, unknown> | null;
  form_updated?: boolean;
  already_submitted?: boolean;
  quiz?: { max_attempts: number; attempts_used: number; show: string } | null;
  /** false: the form has no place to save answers (no table yet): the questions show, there is no Send button and no draft. */
  accepts_responses?: boolean;
}
interface QuizOut { score: number; max: number; result: string | null; pending: boolean }
interface Done { thank_you: { text?: string; redirect_url?: string; again?: boolean } | null; quiz: QuizOut | null; /** Quiz: how long the person took (ms), counted on their own device. */ took?: number }

async function loadView(code: string, loggedIn: boolean): Promise<FillView | { notFound: true }> {
  if (loggedIn) {
    try {
      return { mode: "internal", ...(await api<Omit<FillView, "mode">>("GET", `/fill/${code}`)) };
    } catch (e) {
      if (!(e instanceof ApiError && e.code === "not_found")) throw e;
    }
  }
  try {
    return { mode: "public", ...(await api<Omit<FillView, "mode">>("GET", `/public/forms/${code}`)) };
  } catch (e) {
    if (e instanceof ApiError && e.code === "not_found") return { notFound: true };
    throw e;
  }
}

const questionsOf = (cfg: FormConfig): Question[] => flat(cfg.blocks).filter((f) => f.block.type === "question").map((f) => f.block as Question);

/** Answers that come from the link: `?<param>=<value>`. Select values are names there; the form keeps option ids. */
function fromLink(cfg: FormConfig): { all: Record<string, unknown>; hidden: Record<string, unknown> } {
  const sp = new URLSearchParams(window.location.search);
  const all: Record<string, unknown> = {};
  const hidden: Record<string, unknown> = {};
  for (const q of questionsOf(cfg)) {
    if (!q.param) continue;
    const raw = sp.get(q.param);
    if (raw === null || raw === "") continue;
    let v: unknown = raw;
    if (isSelect(q.input)) {
      const one = (x: string) => (q.options ?? []).find((o) => o.id === x.trim())?.id ?? (q.options ?? []).find((o) => o.label.trim().toLowerCase() === x.trim().toLowerCase())?.id ?? x.trim();
      v = q.input === "multi_select" ? raw.split(",").map(one) : one(raw);
    } else if (["number", "currency", "percent", "rating", "scale"].includes(q.input) && Number.isFinite(Number(raw.replace(",", ".")))) v = Number(raw.replace(",", "."));
    else if (q.input === "checkbox") v = ["true", "1", "yes", "co", "có"].includes(raw.toLowerCase());
    all[q.id] = v;
    if (q.hidden) hidden[q.id] = v;
  }
  return { all, hidden };
}

const draftKey = (code: string) => `soe-form-draft:${code}`;
const readLocal = (key: string): Record<string, unknown> | null => {
  try {
    const t = window.localStorage.getItem(key);
    return t ? (JSON.parse(t) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};
const writeLocal = (key: string, value: Record<string, unknown> | null) => {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* the browser may block storage: the draft is a convenience only */
  }
};

/** The quiz attempt on this device: when it started and which questions the person marked "Xem lại". Never sent to the server (design module7 6, Dương 29/11/2026). */
interface QuizLocal { start: number; flags: string[] }
const quizKey = (code: string, attempt: number) => `soe-quiz:${code}:${attempt}`;
function useQuizLocal(enabled: boolean, key: string) {
  const [state, setState] = useState<QuizLocal>(() => {
    const saved = enabled ? (readLocal(key) as Partial<QuizLocal> | null) : null;
    return { start: typeof saved?.start === "number" ? saved.start : Date.now(), flags: Array.isArray(saved?.flags) ? saved.flags.filter((x): x is string => typeof x === "string") : [] };
  });
  useEffect(() => {
    if (enabled) writeLocal(key, state as unknown as Record<string, unknown>);
  }, [enabled, key, state]);
  const flags = useMemo(() => new Set(state.flags), [state.flags]);
  const toggle = useCallback((id: string) => setState((s) => ({ ...s, flags: s.flags.includes(id) ? s.flags.filter((x) => x !== id) : [...s.flags, id] })), []);
  return { startedAt: state.start, flags, toggle };
}

/** The file box of an `attachment` question on a public form: asks for an upload link, sends the file, confirms it. */
function FileBox({ code, token, attemptId, q, value, set }: { code: string; token: string; attemptId: string; q: Question; value: unknown; set: (v: unknown) => void }) {
  const ids = Array.isArray(value) ? (value as string[]) : [];
  const [names, setNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pick = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    setErr(null);
    try {
      const next = [...ids];
      const nm = { ...names };
      for (const file of Array.from(files)) {
        const init = await api<{ file_id: string; upload: { url: string; method: string; headers: Record<string, string> } }>("POST", `/public/forms/${code}/uploads`, { fill_token: token, attempt_id: attemptId, question_id: q.id, filename: file.name, content_type: file.type || "application/octet-stream", size_bytes: file.size });
        const put = await fetch(init.upload.url, { method: init.upload.method, headers: init.upload.headers, body: file });
        if (!put.ok) throw new Error("Không tải được file lên.");
        await api("POST", `/public/forms/${code}/uploads/${init.file_id}/complete`, { fill_token: token, attempt_id: attemptId });
        next.push(init.file_id);
        nm[init.file_id] = file.name;
      }
      setNames(nm);
      set(next);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Không tải được file lên.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2" data-testid={`file-${q.id}`}>
      <input id={`q-${q.id}`} type="file" multiple disabled={busy} onChange={(e) => { void pick(e.target.files); e.target.value = ""; }} className="min-h-11 max-w-full text-sm" />
      {busy && <span className="text-xs text-muted-foreground">Đang tải file…</span>}
      {ids.map((id) => (
        <div key={id} className="flex items-center justify-between gap-2 rounded border border-border px-2 py-1 text-sm">
          <span className="min-w-0 [overflow-wrap:anywhere]">{names[id] ?? "File đã tải"}</span>
          <button type="button" className="inline-flex min-h-11 min-w-11 items-center justify-center text-sm text-bad" onClick={() => set(ids.filter((x) => x !== id))}>Bỏ</button>
        </div>
      ))}
      {err && <span role="alert" className="text-xs text-bad">{err}</span>}
    </div>
  );
}

/** The page outside the app shell: a soft glow background, a frosted bar pinned to the top, the content below (module 12: public form). `--form-accent` is the form's accent color. */
function Shell({ bar, children, accent }: { bar: React.ReactNode; children: React.ReactNode; accent?: string }) {
  return (
    <div className="min-h-dvh bg-background" style={{ ...(accent ? { ["--form-accent" as string]: accent } : {}), backgroundImage: "radial-gradient(circle at 12% 8%, var(--glow-1), transparent 36%), radial-gradient(circle at 88% 12%, var(--glow-2), transparent 38%), radial-gradient(circle at 50% 92%, color-mix(in srgb, var(--primary) 14%, transparent), transparent 44%)" }} data-testid="fill-page">
      {bar}
      <div className="mx-auto w-full px-[max(0.75rem,env(safe-area-inset-left))] py-4 sm:px-6 sm:py-6">{children}</div>
    </div>
  );
}

function TopBar({ name, chip, progress, accent, startedAt }: { name: string; chip?: string; progress?: { done: number; total: number } | null; accent?: string; startedAt?: number }) {
  const pct = progress && progress.total > 0 ? (progress.done / progress.total) * 100 : 0;
  const a = accent ?? "var(--primary)";
  return (
    <header className="sticky top-0 z-30 border-b border-border80 bg-card/85 pt-[env(safe-area-inset-top)] backdrop-blur-[14px]" data-testid="fill-bar">
      <div className="mx-auto flex h-[51px] w-full max-w-[1140px] items-center justify-between gap-3 px-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-[8px] text-[13px] font-bold text-white shadow-2xs" style={{ background: a }} aria-hidden>S</span>
          <span className="min-w-0 truncate text-[13.5px] font-bold sm:text-sm" title={name}>{name}</span>
          {chip && <span className="hidden shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold md:inline-flex" style={{ background: "color-mix(in srgb, " + a + " 10%, var(--card))", color: a }}>{chip}</span>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {startedAt !== undefined && (
            <span className="flex h-7 items-center gap-1.5 rounded-full border border-warn-border bg-warn-bg px-2.5 font-mono text-xs font-semibold tabular-nums text-warn" title="Thời gian đã làm">
              <span className="size-1.5 animate-pulse rounded-full bg-warn-dot motion-reduce:animate-none" aria-hidden />
              <Elapsed since={startedAt} testid="bar-clock" />
            </span>
          )}
          {progress && progress.total > 0 && <span className="flex h-7 items-center rounded-full px-2.5 text-xs font-semibold tabular-nums" style={{ background: "color-mix(in srgb, " + a + " 10%, var(--card))", color: a }} data-testid="fill-progress">{progress.done}/{progress.total} câu</span>}
        </div>
      </div>
      {progress && <div className="h-[3px] overflow-hidden bg-border"><div className="h-full transition-[width] duration-300" style={{ width: pct + "%", background: "linear-gradient(90deg, " + a + ", color-mix(in srgb, " + a + " 50%, #22d3ee))" }} /></div>}
    </header>
  );
}

function Notice({ title, text, children, icon }: { title: string; text?: string | null; children?: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <Shell bar={<TopBar name="SoE HUB" />}>
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-card bg-card p-6 text-center sm:p-8 shadow-surface" data-testid="fill-notice">
        {icon}
        <h1 className="text-lg font-semibold [overflow-wrap:anywhere]">{title}</h1>
        {text && <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{text}</p>}
        {children}
      </div>
    </Shell>
  );
}

/** A closed form: someone who took it (signed in) gets a way to their attempts, where the score and the right answers show when the owner allows it. */
function ClosedNotice({ code, title, text, signedIn }: { code: string; title: string; text?: string | null; signedIn: boolean }) {
  const mine = useQuery({ queryKey: ["quiz-mine-closed", code], queryFn: () => api<{ attempts_used: number }>("GET", `/fill/${code}/mine`), enabled: signedIn, retry: false, refetchOnWindowFocus: false });
  return (
    <Notice title={title} text={text && text.replace(/\.$/, "") !== title ? text : null}>
      {(mine.data?.attempts_used ?? 0) > 0 && <a className={buttonClass()} href={`/form/bai-lam?code=${code}`} data-testid="closed-my-quiz">Xem bài làm và đáp án</a>}
    </Notice>
  );
}

export function FillPage() {
  const { code } = useParams({ strict: false }) as { code: string };
  const meQ = useMe();
  const q = useQuery({ queryKey: ["fill-view", code, meQ.data?.user.id ?? null], queryFn: () => loadView(code, !!meQ.data), enabled: !meQ.isLoading, retry: false, refetchOnWindowFocus: false, staleTime: Infinity });
  if (meQ.isLoading || q.isLoading) return <Notice title="Đang tải…" />;
  if (q.error) return <Notice title="Không mở được form" text={q.error instanceof ApiError ? q.error.message : "Không kết nối được máy chủ."} />;
  const v = q.data!;
  if ("notFound" in v) {
    return (
      <Notice title="Không tìm thấy form" text="Link không đúng, form đã bị xoá, hoặc form này cần đăng nhập.">
        {!meQ.data && <a className="text-sm text-primary underline" href={`/dang-nhap?next=${encodeURIComponent(window.location.pathname + window.location.search)}`}>Đăng nhập</a>}
      </Notice>
    );
  }
  return <Filler key={`${v.code}:${v.attempt_id}`} view={v} reload={() => void q.refetch()} />;
}

function Filler({ view, reload }: { view: FillView; reload: () => void }) {
  const cfg = view.config;
  const internal = view.mode === "internal";
  const accepts = view.accepts_responses !== false;
  const key = draftKey(view.code);
  const initial = useMemo(() => {
    if (!cfg) return {};
    const link = fromLink(cfg);
    const saved = !accepts ? null : internal ? (view.draft ?? null) : readLocal(key);
    return { ...link.all, ...(saved ?? {}), ...link.hidden };
  }, [accepts, cfg, internal, key, view.draft]);
  const [answers, setAnswers] = useState<Record<string, unknown>>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [closed, setClosed] = useState<string | null>(null);
  const trap = useRef<HTMLInputElement>(null);
  const touched = useRef(false);
  const meQ = useMe();
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const quizOn = !!view.quiz;
  const qlKey = quizKey(view.code, view.quiz?.attempts_used ?? 0);
  const ql = useQuizLocal(quizOn, qlKey);
  const [restored] = useState(() => accepts && Object.keys(initial).length > 0 && (internal ? !!view.draft : readLocal(key) !== null));

  // Data sources (7S-3): the results of each source, the result the person chose (kept on this device with the draft), the questions typed into by hand.
  const picksKey = `soe-form-picks:${view.code}`;
  const [picks, setPicks] = useState<Record<string, LookupItem>>(() => {
    const saved = readLocal(picksKey) as Record<string, LookupItem> | null;
    return saved && typeof saved === "object" ? Object.fromEntries(Object.entries(saved).filter(([, v]) => v && typeof v.id === "string" && v.values && typeof v.values === "object")) : {};
  });
  const answersRef = useRef(answers);
  const picksRef = useRef(picks);
  const edited = useRef(new Set<string>());
  useEffect(() => { answersRef.current = answers; picksRef.current = picks; });
  const lookupOn = view.state === "open" && !!cfg && !closed && !done && !(internal && view.already_submitted);
  const runner = useSourceRunner(cfg, answers, lookupOn ? (internal ? { kind: "internal", code: view.code } : { kind: "public", code: view.code, token: view.fill_token ?? "" }) : null);
  const visible = useMemo(() => (cfg ? visibleIds(cfg, answers) : new Set<string>()), [cfg, answers]);

  // The draft: the browser keeps a public one, the server an internal one (after each change, a moment later).
  useEffect(() => {
    if (!touched.current || done || !accepts) return;
    if (!internal) return;
    const t = window.setTimeout(() => { void api("PUT", `/fill/${view.code}/draft`, { answers }).then(() => setSavedAt(new Date())).catch(() => undefined); }, 600);
    return () => window.clearTimeout(t);
  }, [accepts, answers, done, internal, key, view.code]);

  /** `byPerson`: the person typed it (a question filled from a result and then typed into keeps the typed text when another result is chosen). */
  const commit = useCallback((next: Record<string, unknown>, byPerson: boolean) => {
    touched.current = true;
    if (byPerson && cfg) for (const id of changedIds(answersRef.current, next)) if (flat(cfg.blocks).some((f) => f.block.id === id && (f.block as Question).autofill)) edited.current.add(id);
    answersRef.current = next;
    if (!internal && accepts) {
      writeLocal(key, next);
      setSavedAt(new Date());
    }
    setAnswers(next);
    setErrors({});
    setBanner(null);
  }, [accepts, cfg, internal, key]);
  const change = useCallback((next: Record<string, unknown>) => commit(next, true), [commit]);
  const onPick = useCallback((sid: string, item: LookupItem | null) => {
    if (!cfg) return;
    const next = { ...picksRef.current };
    if (item) next[sid] = item; else delete next[sid];
    picksRef.current = next;
    setPicks(next);
    if (accepts) writeLocal(picksKey, Object.keys(next).length ? (next as unknown as Record<string, unknown>) : null);
    commit(applyPick(cfg, sid, item, answersRef.current, edited.current), false);
  }, [accepts, cfg, commit, picksKey]);
  // The parameters changed and the chosen result is no longer there: the choice goes, and what it filled.
  useEffect(() => {
    for (const [sid, it] of Object.entries(picks)) { const st = runner.states[sid]; if (st && pickGone(st, it.id)) onPick(sid, null); }
  }, [runner.states, picks, onPick]);

  if (view.state !== "open" || !cfg) {
    const text = closed ?? view.message ?? "Form này hiện không nhận phản hồi.";
    return view.state === "closed" ? <ClosedNotice code={view.code} title="Form đã đóng" text={text} signedIn={!!meQ.data} /> : <Notice title={view.state === "paused" ? "Form đang tạm dừng" : "Form chưa mở"} text={text} />;
  }
  if (closed) return <ClosedNotice code={view.code} title="Form đã đóng" text={closed} signedIn={!!meQ.data} />;
  if (internal && view.already_submitted) {
    return (
      <Notice title={view.quiz ? "Bạn đã làm hết số lần cho phép" : "Bạn đã gửi form này rồi"} text={view.name}>
        {view.quiz && <a className="text-sm text-primary underline" href={`/form/bai-lam?code=${view.code}`}>Bài làm của tôi</a>}
      </Notice>
    );
  }

  const submit = async () => {
    setSubmitting(true);
    setErrors({});
    setBanner(null);
    try {
      const chosen = Object.fromEntries(Object.entries(picks).map(([sid, it]) => [sid, it.id]));
      const body = { answers, attempt_id: view.attempt_id, ...(Object.keys(chosen).length ? { picks: chosen } : {}) };
      const out = internal
        ? await api<{ thank_you: Done["thank_you"]; quiz: QuizOut | null }>("POST", `/fill/${view.code}/submit`, body)
        : await api<{ thank_you: Done["thank_you"]; quiz: QuizOut | null }>("POST", `/public/forms/${view.code}/submit`, { ...body, fill_token: view.fill_token, website: trap.current?.value ?? "" });
      if (internal) await api("DELETE", `/fill/${view.code}/draft`).catch(() => undefined);
      else writeLocal(key, null);
      writeLocal(picksKey, null);
      if (quizOn) writeLocal(qlKey, null);
      const url = out.thank_you?.redirect_url;
      if (url && /^https?:\/\//i.test(url)) {
        window.location.href = url;
        return;
      }
      setDone({ thank_you: out.thank_you, quiz: out.quiz, took: quizOn ? Date.now() - ql.startedAt : undefined });
    } catch (e) {
      if (e instanceof ApiError) {
        const issues = (e.details?.issues as { question_id: string | null; message: string }[] | undefined) ?? [];
        const byQ: Record<string, string> = {};
        for (const i of issues) if (i.question_id) byQ[i.question_id] = i.message;
        const dupId = typeof e.details?.question_id === "string" ? (e.details.question_id as string) : null;
        if (dupId) byQ[dupId] = e.message;
        if (Object.keys(byQ).length) setErrors(byQ);
        const reason = e.details?.reason as string | undefined;
        if (reason && reason.startsWith("form_")) setClosed((e.details?.closed_message as string | undefined) ?? e.message);
        else setBanner(e.message);
      } else setBanner("Không gửi được, kiểm tra kết nối rồi thử lại.");
    } finally {
      setSubmitting(false);
    }
  };

  if (done) {
    const ty = done.thank_you ?? {};
    const qz = done.quiz;
    const acc = accentOf(cfg);
    const title = ty.text || (qz ? "Hoàn thành bài kiểm tra!" : "Cảm ơn bạn đã gửi phản hồi!");
    const who = internal ? meQ.data?.user.full_name : null;
    return (
      <Shell accent={acc} bar={<TopBar name={cfg.title || view.name} accent={acc} />}>
        <div className="mx-auto mt-4 max-w-[640px] overflow-hidden rounded-[20px] bg-card sm:mt-8 shadow-surface" data-testid="fill-notice">
          <div className="px-6 py-7 text-center text-white" style={{ background: `linear-gradient(125deg, ${acc} 0%, color-mix(in srgb, ${acc} 80%, #6366f1) 48%, color-mix(in srgb, ${acc} 45%, #0ea5e9) 100%)` }}>
            <span className="mb-3 inline-flex size-12 items-center justify-center rounded-2xl border border-white/30 bg-white/20"><Check size={24} strokeWidth={2.5} aria-hidden /></span>
            <h1 className="text-[22px] font-extrabold tracking-tight [overflow-wrap:anywhere] sm:text-[25px]">{title}</h1>
            <p className="mt-1 text-[13px] text-white/90">{who ? <>Kết quả của <b>{who}</b> đã được ghi nhận.</> : "Ý kiến của bạn đã được ghi nhận."}</p>
          </div>
          {(qz || (internal && view.quiz) || (!view.quiz && ty.again !== false)) && (
            <div className="flex flex-col items-center gap-3 p-6">
              {qz && (
                <p className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-sm text-muted-foreground" data-testid="quiz-result">
                  {qz.pending ? <><Badge tone="warn">Chờ chấm</Badge>Bài của bạn đang chờ chấm.</> : <>Điểm <b className="text-2xl font-bold tabular-nums text-foreground">{qz.score}/{qz.max}</b>{qz.result && <Badge tone={/^đạt$/i.test(qz.result) ? "ok" : "bad"}>{qz.result}</Badge>}<span className="sr-only">Điểm: {qz.score}/{qz.max}{qz.result ? " · " + qz.result : ""}</span></>}
                  {done.took !== undefined && <span data-testid="quiz-took">Thời gian làm bài <b className="font-mono tabular-nums text-foreground">{fmtElapsed(done.took)}</b></span>}
                </p>
              )}
              {internal && view.quiz && <a className="text-sm text-primary underline" href={`/form/bai-lam?code=${view.code}`} data-testid="my-quiz-link">Bài làm của tôi</a>}
              {!view.quiz && ty.again !== false && <Button variant="secondary" onClick={reload} data-testid="fill-again">Gửi phản hồi khác</Button>}
            </div>
          )}
        </div>
      </Shell>
    );
  }

  const attachment = !internal
    ? (qq: Question, value: unknown, set: (v: unknown) => void) => <FileBox code={view.code} token={view.fill_token ?? ""} attemptId={view.attempt_id} q={qq} value={value} set={set} />
    : (_q: Question) => <p className="text-sm text-muted-foreground">Tải file chỉ có ở form công khai.</p>;
  const info = view.form_updated ? <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm" data-testid="form-updated">Form vừa được cập nhật. Câu trả lời của các câu còn lại đã được giữ.</p> : null;
  const submitErr = banner ? <p role="alert" className="rounded-md border border-bad/40 px-3 py-2 text-sm text-bad" data-testid="fill-error">{banner}</p> : null;
  const me = meQ.data?.user;
  const today = new Date().toLocaleDateString("vi-VN");
  // Form chỉ tra cứu (không nhận phản hồi): không có "đang điền", bộ đếm câu hay thanh tiến độ.
  const progress = accepts ? formProgress(cfg, answers) : null;
  const accent = accentOf(cfg);
  const sourceCtx: SourceCtx | null = cfg.sources?.length ? { ...runner, sources: cfg.sources, picks, onPick, pickable: (sid) => canPick(cfg, sid), blocked: (sid) => { const s = cfg.sources!.find((x) => x.id === sid); return !!s && missingRequired(s, answers, visible); }, button: (sid) => runsByButton(cfg, sid) } : null;
  const draftNote = savedAt ? "Đã lưu nháp lúc " + savedAt.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" }) : restored ? "Đã khôi phục bản nháp" : null;
  const initials = (me?.full_name ?? "").split(/\s+/).filter(Boolean).slice(-2).map((w) => w[0]!.toUpperCase()).join("");
  // Only a signed-in person is named; a guest on a public form is not shown a row.
  const filler = accepts && internal && me ? (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-border bg-sidebar p-3.5" data-testid="fill-who">
      <div className="flex min-w-0 items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full text-[12.5px] font-bold text-white" style={{ background: accent }} aria-hidden>{initials}</span>
        <div className="min-w-0 text-[12.5px]">
          <div className="[overflow-wrap:anywhere]"><span className="text-muted-foreground">Đang điền với tên </span><b className="font-bold">{me.full_name}</b></div>
          <div className="mt-0.5 text-[11.5px] text-muted-foreground">Ngày {today}</div>
        </div>
      </div>
      <span className="inline-flex items-center gap-1.5 rounded-full border border-ok-border bg-ok-bg px-2.5 py-1 text-[11px] font-semibold text-ok"><i className="size-1.5 rounded-full bg-ok-dot" aria-hidden />{quizOn ? "Đang làm bài" : "Đang điền"}</span>
    </div>
  ) : null;
  return (
    <Shell accent={accent} bar={<TopBar name={cfg.title || view.name} chip={quizOn ? "Bài kiểm tra" : undefined} progress={progress} accent={accent} startedAt={quizOn ? ql.startedAt : undefined} />}>
      <FormRenderer
        mode="fill"
        quizMode={quizOn}
        startedAt={quizOn ? ql.startedAt : undefined}
        flags={quizOn ? ql.flags : undefined}
        onFlag={quizOn ? ql.toggle : undefined}
        filler={filler}
        draftNote={draftNote}
        submitLabel={quizOn ? "Nộp bài" : "Gửi"}
        noSubmit={!accepts}
        config={cfg}
        answers={answers}
        onChange={change}
        sources={sourceCtx}
        onSubmit={() => void submit()}
        submitting={submitting}
        errors={errors}
        renderAttachment={attachment}
        fallbackTitle={view.name}
        banner={<>{info}{submitErr}</>}
      />
      {!internal && (
        <div aria-hidden className="absolute -left-[9999px] top-auto h-px w-px overflow-hidden">
          <label>Website<input ref={trap} name="website" tabIndex={-1} autoComplete="off" defaultValue="" /></label>
        </div>
      )}
    </Shell>
  );
}
