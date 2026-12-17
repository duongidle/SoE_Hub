// The game editor (design module14 4): a list of questions on the left, the chosen question on the right. A game is a form of kind "game", so it is
// read and saved through the form commands (`GET /forms/:id`, `PUT /forms/:id/draft` with the `version` it loaded, `POST /forms/:id/publish`).
// It is not the Dynamic Form editor: a game has no groups, conditions, pages or table, so a small screen of its own says less than a form editor with most of it hidden (module14 quyet-dinh-khi-code, 14C).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, Check, CheckCheck, FlaskConical, ImagePlus, Plus, RefreshCw, Share2, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { Button, ConfirmDialog, errorMessage, Input, PageTitle, Select, Textarea } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api";
import { uploadFile, storageAddress } from "@/lib/datahub/api";
import { useReportSave } from "@/lib/save-status";
import { useMe } from "@/lib/session";
import { cn } from "@/lib/utils";
import { CoEditorsDialog, editorKeys, type EditorList } from "@/pages/form/co-editors";
import { type FormConfig, type FormDetail, formKeys, type PublishIssue, type Question } from "@/pages/form/model";
import {
  GAME_LIMITS, KINDS, POINT_CHOICES, TIME_CHOICES, acceptedOf, addOption, canAddAccepted, canAddOption, canRemoveOption, changeKind, gameKeys, imageProblem, isGameQuestion, kindLabel, kindOf, minTime, moveQuestion, newQuestion,
  pointsOf, removeOption, rightIds, saveBlocker, setAccepted, setLabel, setOptionLabel, setPoints, setTime, tidyConfig, timeOf, toggleRight, type GameKind,
} from "./model";

type Save = "idle" | "saving" | "saved" | "error";
const LETTER = "ABCDEF";

export function GameEditorPage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const q = useQuery({ queryKey: formKeys.one(id), queryFn: () => api<FormDetail>("GET", `/forms/${id}`), retry: false });
  if (q.error) return <ErrorState error={q.error} title="Không mở được game" onRetry={() => void q.refetch()} />;
  if (!q.data) return <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]" aria-busy="true" aria-label="Đang tải game"><Skeleton className="h-72" /><Skeleton className="h-96" /></div>;
  return <EditorInner key={id} id={id} d={q.data} />;
}

/** The picture of a question: a link with an expiry, asked when the question is shown; a picture just chosen shows from the browser. */
function QuestionImage({ q, local, onPick, onClear }: { q: Question; local: { url: string; name: string; size: number } | undefined; onPick: (f: File) => void; onClear: () => void }) {
  const fileId = typeof q.image === "string" ? q.image : null;
  const link = useQuery({ queryKey: ["game-image", fileId], enabled: !!fileId && !local, staleTime: 4 * 60_000, retry: false, queryFn: () => api<{ url: string }>("GET", `/files/${fileId}/download-url`) });
  const src = local?.url ?? (link.data ? storageAddress(link.data.url) : null);
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPick(f); };
  return (
    <div className="flex flex-col gap-2" data-testid="game-image">
      {fileId ? (
        <div className="flex items-center gap-3 rounded-xl border border-border-soft p-2">
          <span className="flex h-16 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground">
            {src ? <img src={src} alt="Ảnh của câu hỏi" className="size-full object-cover" /> : <ImagePlus size={20} aria-hidden />}
          </span>
          <span className="min-w-0 flex-1 text-sm">
            <span className="block truncate font-medium">{local?.name ?? "Ảnh của câu hỏi"}</span>
            {local && <span className="block text-xs text-muted-foreground">{Math.max(1, Math.round(local.size / 1024)).toLocaleString("vi-VN")} KB</span>}
          </span>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-muted-foreground hover:bg-primary-soft hover:text-foreground focus-within:ring-1 focus-within:ring-primary">
            <RefreshCw size={14} aria-hidden /> Đổi ảnh
            <input type="file" accept={"image/jpeg,image/png,image/webp,image/gif"} className="sr-only" onChange={pick} data-testid="game-image-input" />
          </label>
          <Button variant="ghost" className="!px-2" onClick={onClear} aria-label="Xoá ảnh" data-testid="game-image-clear"><Trash2 size={16} aria-hidden /></Button>
        </div>
      ) : (
        <label className="flex h-20 cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border text-sm text-muted-foreground transition-colors hover:border-primary-border hover:bg-primary-soft/40 focus-within:ring-1 focus-within:ring-primary">
          <ImagePlus size={16} aria-hidden /> Chọn ảnh
          <input type="file" accept={"image/jpeg,image/png,image/webp,image/gif"} className="sr-only" onChange={pick} data-testid="game-image-input" />
        </label>
      )}
    </div>
  );
}

function Counter({ n, max }: { n: number; max: number }) {
  return <span className={cn("num text-xs", n >= max ? "text-warn" : "text-muted-foreground")}>{n}/{max}</span>;
}
const FieldHead = ({ label, extra }: { label: string; extra?: React.ReactNode }) => <div className="mb-1 flex items-center justify-between gap-2"><span className="text-sm font-medium">{label}</span>{extra}</div>;

function QuestionForm({ q, onChange, local, onPickImage, onClearImage, issues }: { q: Question; onChange: (q: Question) => void; local: { url: string; name: string; size: number } | undefined; onPickImage: (f: File) => void; onClearImage: () => void; issues: string[] }) {
  const kind = kindOf(q);
  const typed = kind === "type_answer";
  const poll = kind === "poll";
  const right = new Set(rightIds(q));
  const accepted = acceptedOf(q);
  return (
    <div className="flex flex-col gap-5" data-testid="question-form">
      {issues.length > 0 && <ul className="rounded-xl bg-bad/10 p-3 text-sm text-bad" role="alert">{issues.map((m, i) => <li key={i}>{m}</li>)}</ul>}
      <div>
        <FieldHead label="Loại câu hỏi" />
        <Select value={kind} onChange={(e) => onChange(changeKind(q, e.target.value as GameKind))} aria-label="Loại câu hỏi" data-testid="question-kind">
          {KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
        </Select>
      </div>
      <div>
        <FieldHead label="Câu hỏi" extra={<Counter n={q.label.length} max={GAME_LIMITS.label} />} />
        <Textarea rows={2} value={q.label} maxLength={GAME_LIMITS.label} onChange={(e) => onChange(setLabel(q, e.target.value))} aria-label="Câu hỏi" data-testid="question-label" />
      </div>
      {typed ? (
        <div>
          <FieldHead label="Đáp án chấp nhận" extra={<span className="text-xs text-muted-foreground">1 đến {GAME_LIMITS.acceptedMax} đáp án, mỗi đáp án tối đa {GAME_LIMITS.accepted} ký tự</span>} />
          <div className="flex flex-col gap-2">
            {accepted.map((a, i) => (
              <div key={i} className="flex items-center gap-2">
                <Input value={a} maxLength={GAME_LIMITS.accepted} aria-label={`Đáp án chấp nhận ${i + 1}`} onChange={(e) => onChange(setAccepted(q, accepted.map((x, j) => (j === i ? e.target.value : x))))} data-testid="accepted-input" />
                <Button variant="ghost" className="!px-2" disabled={accepted.length <= 1} onClick={() => onChange(setAccepted(q, accepted.filter((_, j) => j !== i)))} aria-label={`Xoá đáp án ${i + 1}`}><X size={16} aria-hidden /></Button>
              </div>
            ))}
          </div>
          {canAddAccepted(q) && <Button variant="ghost" className="mt-2" onClick={() => onChange(setAccepted(q, [...accepted, ""]))} data-testid="accepted-add"><Plus size={14} aria-hidden /> Thêm đáp án</Button>}
        </div>
      ) : (
        <div>
          <FieldHead label="Đáp án" extra={<span className="text-xs text-muted-foreground">{poll ? "Bình chọn không có đáp án đúng" : kind === "multi" ? "Chọn các đáp án đúng" : "Chọn đáp án đúng"}</span>} />
          <ul className="flex flex-col gap-2">
            {(q.options ?? []).map((o, i) => {
              const fixed = kind === "true_false";
              const on = right.has(o.id!);
              return (
                <li key={o.id} className="flex items-center gap-2" data-testid="option-row">
                  <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-sm font-semibold text-muted-foreground">{LETTER[i]}</span>
                  {fixed ? <span className="flex-1 rounded-[9px] border border-border-soft bg-muted/50 px-3 py-2 text-sm">{o.label}</span>
                    : <Input value={o.label} maxLength={GAME_LIMITS.option} aria-label={`Đáp án ${LETTER[i]}`} onChange={(e) => onChange(setOptionLabel(q, o.id!, e.target.value))} data-testid="option-input" />}
                  {!poll && (
                    <button type="button" role={kind === "multi" ? "checkbox" : "radio"} aria-checked={on} aria-label={`Đáp án ${LETTER[i]} đúng`} onClick={() => onChange(toggleRight(q, o.id!))} data-testid="option-right"
                      className={cn("inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border transition-colors", on ? "border-ok bg-ok-bg text-ok" : "border-border text-transparent hover:border-primary-border hover:text-muted-foreground")}><Check size={16} aria-hidden /></button>
                  )}
                  {!fixed && <Button variant="ghost" className="!px-2" disabled={!canRemoveOption(q)} onClick={() => onChange(removeOption(q, o.id!))} aria-label={`Xoá đáp án ${LETTER[i]}`} data-testid="option-remove"><X size={16} aria-hidden /></Button>}
                </li>
              );
            })}
          </ul>
          {canAddOption(q) && <Button variant="ghost" className="mt-2" onClick={() => onChange(addOption(q))} data-testid="option-add"><Plus size={14} aria-hidden /> Thêm đáp án</Button>}
        </div>
      )}
      <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
        <div className="w-44">
          <FieldHead label="Thời gian trả lời" />
          <Select value={String(timeOf(q))} onChange={(e) => onChange(setTime(q, Number(e.target.value)))} aria-label="Thời gian trả lời" data-testid="question-time">
            {TIME_CHOICES.map((s) => <option key={s} value={String(s)} disabled={s < minTime(kind)}>{s < 60 ? `${s} giây` : `${s / 60} phút`}</option>)}
          </Select>
        </div>
        <div>
          <FieldHead label="Mức điểm" />
          <Segmented label="Mức điểm" value={String(poll ? 0 : pointsOf(q))} onChange={(v) => onChange(setPoints(q, Number(v)))} testid="question-points"
            items={POINT_CHOICES.map((p) => ({ value: String(p), label: p ? p.toLocaleString("vi-VN") : "Không tính", disabled: poll && p !== 0 }))} />
        </div>
      </div>
      <div>
        <FieldHead label="Ảnh minh hoạ" extra={<span className="text-xs text-muted-foreground">JPEG, PNG, WebP, GIF · tối đa 5 MB</span>} />
        <QuestionImage q={q} local={local} onPick={onPickImage} onClear={onClearImage} />
      </div>
    </div>
  );
}

function EditorInner({ id, d }: { id: string; d: FormDetail }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const me = useMe().data;
  const [cfg, setCfg] = useState<FormConfig>(d.draft);
  const [sel, setSel] = useState<string | null>(d.draft.blocks.find(isGameQuestion)?.id ?? null);
  const [save, setSave] = useState<Save>("idle");
  const [blocked, setBlocked] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [hasUnpub, setHasUnpub] = useState(d.has_unpublished);
  const [issues, setIssues] = useState<PublishIssue[]>([]);
  const [publishError, setPublishError] = useState<unknown>(null);
  const [sharing, setSharing] = useState(false);
  const [dropping, setDropping] = useState<string | null>(null);
  const [local, setLocal] = useState<Record<string, { url: string; name: string; size: number }>>({});
  const [name, setName] = useState(d.name);
  const verRef = useRef(d.version);
  const pending = useRef<FormConfig | null>(null);
  const inflight = useRef<Promise<void> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const conflictRef = useRef(false);
  useReportSave(`game-${id}`, blocked ? "error" : save, { prefix: "Đã lưu nháp lúc" });
  const ed = useQuery({ queryKey: editorKeys.one(id), queryFn: () => api<EditorList>("GET", `/forms/${id}/editors`), retry: false });
  const owner = ed.data?.role === "owner";

  const run = useCallback(async () => {
    try {
      while (pending.current && !conflictRef.current) {
        const c = pending.current;
        pending.current = null;
        const why = saveBlocker(c);
        setBlocked(why);
        if (why) continue;
        setSave("saving");
        const r = await api<{ version: number; has_unpublished: boolean }>("PUT", `/forms/${id}/draft`, { config: tidyConfig(c), version: verRef.current });
        verRef.current = r.version;
        setHasUnpub(r.has_unpublished);
        setSave("saved");
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.details?.reason === "stale_version") { conflictRef.current = true; setConflict(true); setSave("error"); }
      else setSave("error");
    }
  }, [id]);
  /** One save at a time: a change made while saving is sent right after (with the new version). */
  const drain = useCallback((): Promise<void> => {
    if (inflight.current) return inflight.current;
    const p: Promise<void> = run().finally(() => { if (inflight.current === p) inflight.current = null; });
    inflight.current = p;
    return p;
  }, [run]);
  const flush = useCallback(async () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } await drain(); }, [drain]);
  const change = useCallback((c: FormConfig) => {
    setCfg(c);
    pending.current = c;
    setSave("saving");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; void drain(); }, 600);
  }, [drain]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); void drain(); }, [drain]);

  /** Takes the draft the server holds: after a publish, and after "Đã có người sửa" (own unsaved changes are dropped). */
  const reload = useCallback(async () => {
    pending.current = null;
    const fresh = await qc.fetchQuery({ queryKey: formKeys.one(id), queryFn: () => api<FormDetail>("GET", `/forms/${id}`), staleTime: 0 });
    verRef.current = fresh.version;
    conflictRef.current = false;
    setConflict(false);
    setBlocked(null);
    setCfg(fresh.draft);
    setHasUnpub(fresh.has_unpublished);
    setSave("saved");
    void qc.invalidateQueries({ queryKey: gameKeys.list });
  }, [id, qc]);

  const questions = cfg.blocks.filter(isGameQuestion);
  const current = questions.find((x) => x.id === sel) ?? null;
  const patch = (next: Question) => {
    setIssues((l) => (l.some((i) => i.block_id === next.id) ? l.filter((i) => i.block_id !== next.id) : l));
    change({ ...cfg, blocks: cfg.blocks.map((b) => (b.id === next.id ? next : b)) });
  };
  const add = (kind: GameKind) => {
    if (questions.length >= GAME_LIMITS.questions) { notify.error(`Game tối đa ${GAME_LIMITS.questions} câu.`); return; }
    const nq = newQuestion(kind);
    change({ ...cfg, blocks: [...cfg.blocks, nq] });
    setSel(nq.id);
  };
  const remove = (qid: string) => {
    const i = questions.findIndex((x) => x.id === qid);
    const rest = questions.filter((x) => x.id !== qid);
    change({ ...cfg, blocks: cfg.blocks.filter((b) => b.id !== qid) });
    setSel(rest[Math.min(i, rest.length - 1)]?.id ?? null);
    setDropping(null);
  };

  const pickImage = useMutation({
    mutationFn: async ({ q, f }: { q: Question; f: File }) => {
      const bad = imageProblem(f);
      if (bad) throw new Error(bad);
      return { q, f, file: await uploadFile(f) };
    },
    onSuccess: ({ q, f, file }) => {
      setLocal((m) => ({ ...m, [q.id]: { url: URL.createObjectURL(f), name: f.name, size: f.size } }));
      change({ ...cfg, blocks: cfg.blocks.map((b) => (b.id === q.id ? ({ ...b, image: file.id } as unknown as Question) : b)) });
    },
    onError: (e) => notify.error(errorMessage(e)),
  });
  const clearImage = (q: Question) => {
    setLocal((m) => { const c = { ...m }; delete c[q.id]; return c; });
    change({ ...cfg, blocks: cfg.blocks.map((b) => (b.id === q.id ? ({ ...b, image: null } as unknown as Question) : b)) });
  };

  const publish = useMutation({
    mutationFn: async () => { await flush(); if (conflictRef.current) throw new Error("Đã có người sửa, tải lại."); const why = saveBlocker(cfg); if (why) throw new Error(why); return api("POST", `/forms/${id}/publish`); },
    onSuccess: async () => { setIssues([]); setPublishError(null); notify.ok("Đã phát hành"); await reload(); },
    onError: (e) => { setPublishError(e); setIssues(e instanceof ApiError ? ((e.details?.issues as PublishIssue[] | undefined) ?? []) : []); },
  });
  const trial = useMutation({
    mutationFn: async () => { await flush(); return api<{ state: { room_id: string } }>("POST", "/game/rooms", { form_id: id, trial: true }); },
    onSuccess: (r) => void nav({ to: "/gamification/rooms/$roomId/host", params: { roomId: r.state.room_id } }),
    onError: (e) => notify.error(errorMessage(e)),
  });
  const rename = useMutation({
    mutationFn: (n: string) => api("PATCH", `/forms/${id}`, { name: n }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: gameKeys.list }); },
    onError: (e) => { setName(d.name); notify.error(errorMessage(e)); },
  });

  const published = d.published_version > 0;
  /** The server names a question by its text, or by its code when it has none: here a question is named by its number. */
  const said = (i: PublishIssue) => (i.block_id ? `Câu ${num(i.block_id)}: ${i.message.replace(/^Câu "[^"]*": /, "")}` : i.message);
  const issueFor = (qid: string) => issues.filter((i) => i.block_id === qid).map((i) => i.message.replace(/^Câu "[^"]*": /, "").replace(/^./, (c) => c.toUpperCase()));
  const general = issues.filter((i) => !i.block_id);
  const issueIds = new Set(issues.map((i) => i.block_id).filter(Boolean));
  const num = (qid: string) => questions.findIndex((x) => x.id === qid) + 1;

  return (
    <div className="flex flex-col gap-4">
      <PageTitle actions={<>
        <Button variant="ghost" onClick={() => setSharing(true)} data-testid="game-share"><Share2 size={14} aria-hidden /> Chia sẻ</Button>
        {published && <Button variant="secondary" onClick={() => trial.mutate()} loading={trial.isPending} data-testid="game-trial"><FlaskConical size={14} aria-hidden /> Chơi thử</Button>}
        <Button variant={published && !hasUnpub ? "secondary" : "primary"} onClick={() => publish.mutate()} loading={publish.isPending} disabled={conflict || (published && !hasUnpub)} data-testid="game-publish">
          {published && !hasUnpub ? <CheckCheck size={14} aria-hidden /> : <Check size={14} aria-hidden />}{published && !hasUnpub ? "Đã phát hành" : "Phát hành"}
        </Button>
      </>}>{name}</PageTitle>

      {conflict && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl bg-warn-bg p-3 text-sm text-warn" data-testid="game-conflict">
          <span className="flex-1">Đã có người sửa, tải lại.</span>
          <Button variant="secondary" onClick={() => void reload()} data-testid="game-reload"><RefreshCw size={14} aria-hidden /> Tải lại</Button>
        </div>
      )}
      {blocked && <p role="status" className="rounded-xl bg-warn-bg p-3 text-sm text-warn" data-testid="game-blocked">Chưa lưu. {blocked}</p>}
      {(issues.length > 0 || !!publishError) && (
        <div role="alert" className="rounded-xl bg-bad/10 p-3 text-sm" data-testid="publish-issues">
          <p className="font-medium text-bad">Chưa phát hành được</p>
          <ul className="mt-1 flex flex-col gap-1">
            {issues.filter((i) => i.block_id).map((i, n) => <li key={n}><button type="button" className="text-left underline" onClick={() => setSel(i.block_id!)}>{said(i)}</button></li>)}
            {general.map((i, n) => <li key={`g${n}`}>{i.message}</li>)}
            {issues.length === 0 && <li>{errorMessage(publishError)}</li>}
          </ul>
        </div>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
        <section aria-label="Danh sách câu hỏi" className="flex flex-col gap-3 rounded-card bg-card p-4 shadow-surface" data-testid="question-list">
          {owner ? (
            <Input value={name} maxLength={200} aria-label="Tên game" data-testid="game-title" onChange={(e) => setName(e.target.value)} onBlur={() => { const n = name.trim(); if (n && n !== d.name) rename.mutate(n); else setName(d.name); }} />
          ) : <p className="truncate text-base font-semibold">{name}</p>}
          {questions.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border p-4 text-center text-sm text-muted-foreground">Chưa có câu hỏi.</p>
          ) : (
            <ol className="flex flex-col gap-1">
              {questions.map((x) => {
                const k = kindOf(x);
                const on = x.id === sel;
                return (
                  <li key={x.id}>
                    <button type="button" onClick={() => setSel(x.id)} aria-current={on} data-testid="question-item"
                      className={cn("flex w-full cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition-colors", on ? "border-primary bg-primary-soft/60" : "border-transparent hover:bg-muted/60", issueIds.has(x.id) && "border-bad")}>
                      <span className="num flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-semibold">{num(x.id)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{x.label || "Chưa có nội dung"}</span>
                        <span className="block truncate text-xs text-muted-foreground">{kindLabel(k)} · {timeOf(x)} giây</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
          <Menu trigger={<Button variant="secondary" data-testid="add-question"><Plus size={14} aria-hidden /> Thêm câu hỏi</Button>}>
            {KINDS.map((k) => <MenuItem key={k.kind} onSelect={() => add(k.kind)} data-testid={`add-${k.kind}`}>{k.label}</MenuItem>)}
          </Menu>
        </section>

        <section aria-label="Câu hỏi" className="min-w-0 rounded-card bg-card p-5 shadow-surface" data-testid="question-panel">
          {current ? (
            <>
              <div className="mb-4 flex items-center gap-2">
                <h2 className="flex-1 text-base font-semibold">Câu {num(current.id)}</h2>
                <Button variant="ghost" className="!px-2" disabled={num(current.id) === 1} onClick={() => change(moveQuestion(cfg, current.id, -1))} aria-label="Đưa lên"><ArrowUp size={16} aria-hidden /></Button>
                <Button variant="ghost" className="!px-2" disabled={num(current.id) === questions.length} onClick={() => change(moveQuestion(cfg, current.id, 1))} aria-label="Đưa xuống"><ArrowDown size={16} aria-hidden /></Button>
                <Button variant="ghost" className="!px-2" onClick={() => setDropping(current.id)} aria-label="Xoá câu" data-testid="question-delete"><Trash2 size={16} aria-hidden /></Button>
              </div>
              <QuestionForm key={current.id} q={current} onChange={patch} local={local[current.id]} issues={issueFor(current.id)}
                onPickImage={(f) => pickImage.mutate({ q: current, f })} onClearImage={() => clearImage(current)} />
            </>
          ) : (
            <p className="py-10 text-center text-sm text-muted-foreground">{questions.length === 0 ? "Thêm câu hỏi đầu tiên ở danh sách bên trái." : "Chọn một câu để sửa."}</p>
          )}
        </section>
      </div>

      {dropping && <ConfirmDialog title="Xoá câu hỏi" message={`Xoá câu ${num(dropping)}?`} confirmLabel="Xoá" onConfirm={() => remove(dropping)} onClose={() => setDropping(null)} />}
      {sharing && me && <CoEditorsDialog formId={id} me={me.user.id} name={name} onClose={() => setSharing(false)} onLeft={() => void nav({ to: "/gamification" })} />}
    </div>
  );
}
