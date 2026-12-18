// The game editor (design module14 4), laid out like the creator of Kahoot and Quizizz: the questions as small slides on the left (drag to reorder),
// the chosen question drawn big in the middle as the players will see it (type straight into the question and the answer tiles, tick the right one
// on the tile), the settings of the question on the right. A game is a form of kind "game", so it is read and saved through the form commands
// (`GET /forms/:id`, `PUT /forms/:id/draft` with the `version` it loaded, `POST /forms/:id/publish`).
// It is not the Dynamic Form editor: a game has no groups, conditions, pages or table (module14 quyet-dinh-khi-code, 14C, 14G).
import { closestCenter, DndContext, type DragEndEvent, KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors } from "@dnd-kit/core";
import { rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { ChartColumn, Check, CheckCheck, CircleAlert, CircleDot, Copy, FlaskConical, GripVertical, ImagePlus, ListChecks, Music2, Plus, RefreshCw, Share2, ToggleLeft, Trash2, Type, Users, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, ConfirmDialog, errorMessage, Modal, PageTitle, Select } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { Tip } from "@/components/ui/tooltip";
import { api, ApiError } from "@/lib/api";
import { uploadFile, storageAddress } from "@/lib/datahub/api";
import { useLeafChip } from "@/lib/page-chrome";
import { useReportSave } from "@/lib/save-status";
import { useMe } from "@/lib/session";
import { cn } from "@/lib/utils";
import { CoEditorsDialog, editorKeys, type EditorList } from "@/pages/form/co-editors";
import { type FormConfig, type FormDetail, formKeys, type PublishIssue, type Question } from "@/pages/form/model";
import "./editor.css";
import { MusicDialog, musicCount } from "./editor-music";
import { accessOf, PlayersDialog } from "./editor-players";
import { boxesOfIssue, rowsFrom } from "./players";
import { tileLook } from "./host-model";
import { Shape } from "./host-screens";
import { ThemeDecor } from "./decor";
import { NumberCombo } from "./number-combo";
import { themeVars } from "./theme";
import {
  GAME_LIMITS, KINDS, POINT_CHOICES, POINTS_MAX, TIME_CHOICES, acceptedOf, addOption, canAddAccepted, canAddOption, canRemoveOption, changeKind, duplicateQuestion, gameKeys, imageProblem, isGameQuestion, kindOf, minTime, newQuestion,
  pointsOf, removeOption, reorderQuestion, rightIds, saveBlocker, setAccepted, setLabel, setOptionLabel, setPoints, setTime, tidyConfig, timeOf, toggleRight, type GameKind,
} from "./model";

type Save = "idle" | "saving" | "saved" | "error";
/**
 * A secondary button of the top bar: icon only (with a tooltip and a name for screen readers) until the screen is wide enough for the words (2xl, 1536px).
 * The bar is shared and its room is short on a laptop: the name of the game must stay readable before the words of these buttons do.
 */
function useMinWidth(px: number): boolean {
  const query = `(min-width: ${px}px)`;
  const [on, setOn] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const f = () => setOn(m.matches);
    f();
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, [query]);
  return on;
}

function BarButton({ icon: Icon, label, onClick, testid }: { icon: React.ComponentType<{ size?: number; "aria-hidden"?: boolean }>; label: string; onClick: () => void; testid: string }) {
  return (
    <Tip label={label}>
      <Button variant="ghost" onClick={onClick} aria-label={label} className="shrink-0 !px-2 2xl:!px-3" data-testid={testid}>
        <Icon size={14} aria-hidden /><span className="hidden 2xl:inline">{label}</span>
      </Button>
    </Tip>
  );
}

const LETTER = "ABCDEF";
export const KIND_ICON: Record<GameKind, typeof Type> = { quiz: CircleDot, multi: ListChecks, true_false: ToggleLeft, poll: ChartColumn, type_answer: Type };
type Local = { url: string; name: string; size: number } | undefined;

export function GameEditorPage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const q = useQuery({ queryKey: formKeys.one(id), queryFn: () => api<FormDetail>("GET", `/forms/${id}`), retry: false });
  if (q.error) return <ErrorState error={q.error} title="Không mở được game" onRetry={() => void q.refetch()} />;
  if (!q.data) return <div className="grid gap-4 lg:grid-cols-[216px_minmax(0,1fr)_288px]" aria-busy="true" aria-label="Đang tải game"><Skeleton className="h-72" /><Skeleton className="h-[520px]" /><Skeleton className="h-72" /></div>;
  return <EditorInner key={id} id={id} d={q.data} />;
}

/** The picture of a question, in the middle of the stage: a link with an expiry, asked when the question is shown; a picture just chosen shows from the browser. */
function StageImage({ formId, q, local, onPick, onClear }: { formId: string; q: Question; local: Local; onPick: (f: File) => void; onClear: () => void }) {
  const fileId = typeof q.image === "string" ? q.image : null;
  const link = useQuery({ queryKey: ["game-image", formId, fileId], enabled: !!fileId && !local, staleTime: 4 * 60_000, retry: false, queryFn: () => api<{ url: string }>("GET", `/game/games/${formId}/files/${fileId}/download-url`) });
  const src = local?.url ?? (link.data ? storageAddress(link.data.url) : null);
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPick(f); };
  const input = <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="sr-only" onChange={pick} data-testid="game-image-input" />;
  return (
    <div className={cn("ge-media", fileId && "has")} data-testid="game-image" title="JPEG, PNG, WebP, GIF, tối đa 5 MB">
      {fileId ? (
        <>
          {src ? <img src={src} alt="Ảnh của câu hỏi" /> : <ImagePlus size={28} aria-hidden />}
          <span className="bar">
            <label className="ge-mini" aria-label="Đổi ảnh"><RefreshCw size={14} aria-hidden /> Đổi ảnh{input}</label>
            <button type="button" className="ge-mini" onClick={onClear} aria-label="Xoá ảnh" data-testid="game-image-clear"><Trash2 size={14} aria-hidden /></button>
          </span>
        </>
      ) : (
        <label className="empty"><ImagePlus size={28} aria-hidden /> Thêm ảnh{input}</label>
      )}
    </div>
  );
}

function Tile({ q, i, onChange }: { q: Question; i: number; onChange: (q: Question) => void }) {
  const kind = kindOf(q);
  const o = q.options![i]!;
  const look = tileLook({ kind, options: q.options!.map((x) => ({ id: x.id!, label: x.label })) } as Parameters<typeof tileLook>[0], i);
  const fixed = kind === "true_false";
  const on = rightIds(q).includes(o.id!);
  return (
    <div className="ge-tile" style={{ background: look.color, "--c": look.color } as React.CSSProperties} data-testid="option-row">
      <span className="sh" role="img" aria-label={`Hình ${look.name}`}><Shape shape={look.shape} /></span>
      {fixed ? <span className="lbl">{o.label}</span>
        : <input value={o.label} maxLength={GAME_LIMITS.option} placeholder={`Đáp án ${i + 1}`} aria-label={`Đáp án ${LETTER[i]}`} onChange={(e) => onChange(setOptionLabel(q, o.id!, e.target.value))} data-testid="option-input" />}
      {kind !== "poll" && (
        <button type="button" className={cn("ge-chk", on && "on")} role={kind === "multi" ? "checkbox" : "radio"} aria-checked={on} aria-label={`Đáp án ${LETTER[i]} đúng`} onClick={() => onChange(toggleRight(q, o.id!))} data-testid="option-right"><Check aria-hidden /></button>
      )}
      {!fixed && canRemoveOption(q) && <button type="button" className="ge-rm" onClick={() => onChange(removeOption(q, o.id!))} aria-label={`Xoá đáp án ${LETTER[i]}`} data-testid="option-remove"><X size={14} aria-hidden /></button>}
    </div>
  );
}

/** The question as the players get it: the question box, the picture, the answer tiles. */
function Stage({ theme, formId, q, onChange, local, onPickImage, onClearImage }: { theme?: string; formId: string; q: Question; onChange: (q: Question) => void; local: Local; onPickImage: (f: File) => void; onClearImage: () => void }) {
  const kind = kindOf(q);
  const accepted = acceptedOf(q);
  return (
    <div className="ge-stage" data-testid="question-form">
      <ThemeDecor theme={theme} />
      <div className="ge-q">
        <textarea rows={2} value={q.label} maxLength={GAME_LIMITS.label} placeholder="Nhập câu hỏi" aria-label="Câu hỏi" onChange={(e) => onChange(setLabel(q, e.target.value))} data-testid="question-label" />
        <span className={cn("cnt", q.label.length >= GAME_LIMITS.label && "full")}>{q.label.length}/{GAME_LIMITS.label}</span>
      </div>
      <StageImage formId={formId} q={q} local={local} onPick={onPickImage} onClear={onClearImage} />
      {kind === "type_answer" ? (
        <div className="ge-accept">
          <span className="ge-chip">Đáp án chấp nhận</span>
          {accepted.map((a, i) => (
            <div key={i} className="ge-tile accept">
              <input value={a} maxLength={GAME_LIMITS.accepted} placeholder={`Đáp án ${i + 1}`} aria-label={`Đáp án chấp nhận ${i + 1}`} onChange={(e) => onChange(setAccepted(q, accepted.map((x, j) => (j === i ? e.target.value : x))))} data-testid="accepted-input" />
              {accepted.length > 1 && <button type="button" className="ge-rm" onClick={() => onChange(setAccepted(q, accepted.filter((_, j) => j !== i)))} aria-label={`Xoá đáp án ${i + 1}`}><X size={14} aria-hidden /></button>}
            </div>
          ))}
          {canAddAccepted(q) && <button type="button" className="ge-tile add" onClick={() => onChange(setAccepted(q, [...accepted, ""]))} data-testid="accepted-add"><Plus size={18} aria-hidden /> Thêm đáp án</button>}
        </div>
      ) : (
        <div className="ge-tiles" data-count={(q.options ?? []).length}>
          {(q.options ?? []).map((o, i) => <Tile key={o.id} q={q} i={i} onChange={onChange} />)}
          {canAddOption(q) && <button type="button" className="ge-tile add" onClick={() => onChange(addOption(q))} data-testid="option-add"><Plus size={18} aria-hidden /> Thêm đáp án</button>}
        </div>
      )}
    </div>
  );
}

function Settings({ q, onChange, issues }: { q: Question; onChange: (q: Question) => void; issues: string[] }) {
  const kind = kindOf(q);
  const poll = kind === "poll";
  return (
    <div className="flex flex-col gap-4" data-testid="question-settings">
      <div>
        <p className="mb-1 text-sm font-medium">Loại câu hỏi</p>
        <Select value={kind} onChange={(e) => onChange(changeKind(q, e.target.value as GameKind))} aria-label="Loại câu hỏi" data-testid="question-kind">
          {KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
        </Select>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <p className="mb-1 text-sm font-medium">Thời gian</p>
          <NumberCombo value={timeOf(q)} onCommit={(n) => onChange(setTime(q, n))} choices={TIME_CHOICES} min={minTime(kind)} max={GAME_LIMITS.timeMax} unit="giây" label="Thời gian trả lời" testid="question-time" />
        </div>
        <div>
          <p className="mb-1 text-sm font-medium">Mức điểm</p>
          <NumberCombo value={poll ? 0 : pointsOf(q)} onCommit={(n) => onChange(setPoints(q, n))} choices={POINT_CHOICES} min={0} max={POINTS_MAX} label="Mức điểm" testid="question-points" disabled={poll} />
        </div>
      </div>
      {issues.length > 0 && <ul className="rounded-xl bg-bad/10 p-3 text-sm text-bad" role="alert">{issues.map((m, i) => <li key={i}>{m}</li>)}</ul>}
    </div>
  );
}

/** A question as a small slide: its text, its answer tiles in their colours, its time. The grip at the corner drags it. */
function Thumb({ q, n, on, bad, onSelect, onDuplicate, onDelete }: { q: Question; n: number; on: boolean; bad: boolean; onSelect: () => void; onDuplicate: () => void; onDelete: () => void }) {
  const [near, setNear] = useState(false);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: q.id });
  const kind = kindOf(q);
  const Icon = KIND_ICON[kind];
  const count = kind === "type_answer" ? 0 : (q.options ?? []).length;
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn("ge-thumb", isDragging && "drag")}>
      <div className="side">
        <span className="num">{n}</span>
        <button type="button" className="grip" {...attributes} {...listeners} aria-label={`Kéo câu ${n} để đổi thứ tự`} data-testid="question-grip"><GripVertical size={14} aria-hidden /></button>
      </div>
      <div className="wrap" onMouseEnter={() => setNear(true)} onMouseLeave={() => setNear(false)} onFocus={() => setNear(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setNear(false); }}>
        {(on || near) && (
          <span className="acts">
            <Tip label="Nhân bản"><button type="button" onClick={onDuplicate} aria-label={`Nhân bản câu ${n}`} data-testid="question-duplicate"><Copy size={13} aria-hidden /></button></Tip>
            <Tip label="Xoá"><button type="button" className="del" onClick={onDelete} aria-label={`Xoá câu ${n}`} data-testid="question-delete"><Trash2 size={13} aria-hidden /></button></Tip>
          </span>
        )}
        <button type="button" onClick={onSelect} aria-current={on} aria-label={`Câu ${n}: ${q.label || "chưa có nội dung"}`} data-testid="question-item" className={cn("ge-slide", on && "on", bad && "bad")}>
          <span className="l">{q.label || "Chưa có nội dung"}</span>
          {kind === "type_answer" ? <span className="m typed"><i /><i /></span> : <span className="m">{Array.from({ length: count }, (_, i) => <i key={i} style={{ background: tileLook({ kind, options: q.options!.map((x) => ({ id: x.id!, label: x.label })) } as Parameters<typeof tileLook>[0], i).color }} />)}</span>}
          <span className="ft"><Icon size={11} aria-hidden /><span>{timeOf(q)}s</span>{typeof q.image === "string" && <span className="img" aria-hidden />}</span>
          {bad && <span className="warn" aria-hidden><CircleAlert size={14} /></span>}
        </button>
      </div>
    </li>
  );
}

function AddKindDialog({ onPick, onClose }: { onPick: (k: GameKind) => void; onClose: () => void }) {
  return (
    <Modal title="Thêm câu hỏi" open onClose={onClose} maxWidth="max-w-lg">
      <div className="grid gap-3 sm:grid-cols-2" data-testid="add-kinds">
        {KINDS.map((k) => {
          const Icon = KIND_ICON[k.kind];
          return (
            <button key={k.kind} type="button" onClick={() => onPick(k.kind)} data-testid={`add-${k.kind}`}
              className="flex cursor-pointer items-center gap-3 rounded-xl border border-border-soft p-3 text-left transition-colors hover:border-primary-border hover:bg-primary-soft/50 focus-visible:outline-2 focus-visible:outline-primary">
              <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary"><Icon size={20} /></span>
              <span className="text-sm font-semibold">{k.label}</span>
            </button>
          );
        })}
      </div>
    </Modal>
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
  const [adding, setAdding] = useState(false);
  const [musicOpen, setMusicOpen] = useState(false);
  const [playersOpen, setPlayersOpen] = useState(false);
  const [rev, setRev] = useState(0);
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
  // On a narrow screen the name of the game keeps the room (at least about 160px): the chip is dropped, the publish button already says the same.
  const roomy = useMinWidth(1180);
  useLeafChip(roomy ? (d.published_version > 0 ? "Đã phát hành" : "Bản nháp") : null, d.published_version > 0 ? "ok" : "muted");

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
    setRev((n) => n + 1);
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
    setAdding(false);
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
    onError: (e) => {
      const list = e instanceof ApiError ? ((e.details?.issues as PublishIssue[] | undefined) ?? []) : [];
      setPublishError(e);
      setIssues(list);
      // A wrong box of the door is fixed in its own dialog, which opens on the box.
      if (list.some((i) => i.code === "game_fields" || i.code === "game_access")) setPlayersOpen(true);
    },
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
  const flagged = issues.filter((i) => i.code === "game_fields").flatMap((i) => boxesOfIssue(i.message, rowsFrom(cfg.game?.fields)));
  const issueIds = new Set(issues.map((i) => i.block_id).filter(Boolean));
  const num = (qid: string) => questions.findIndex((x) => x.id === qid) + 1;

  const dup = (qid: string) => {
    if (questions.length >= GAME_LIMITS.questions) { notify.error(`Game tối đa ${GAME_LIMITS.questions} câu.`); return; }
    const r = duplicateQuestion(cfg, qid);
    if (!r.copy) return;
    change(r.cfg);
    setSel(r.copy.id);
  };
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 5 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const dragEnd = (e: DragEndEvent) => { if (e.over && e.active.id !== e.over.id) change(reorderQuestion(cfg, String(e.active.id), String(e.over.id))); };

  return (
    <div className="flex flex-col gap-4" style={themeVars(cfg.game?.theme)} data-theme-id={cfg.game?.theme ?? "soe"}>
      <PageTitle rename={owner ? (n) => { const t = n.trim(); if (t && t !== d.name) rename.mutate(t); } : undefined} actions={
        <>
          <BarButton icon={Share2} label="Chia sẻ" onClick={() => setSharing(true)} testid="game-share" />
          <BarButton icon={Users} label={accessOf(cfg) === "public" ? "Công khai" : "Nội bộ"} onClick={() => setPlayersOpen(true)} testid="game-players" />
          <BarButton icon={Music2} label={"Nhạc và giao diện" + (musicCount(cfg) > 0 ? " (" + musicCount(cfg) + ")" : "")} onClick={() => setMusicOpen(true)} testid="game-music" />
          {published && <Button variant="secondary" onClick={() => trial.mutate()} loading={trial.isPending} data-testid="game-trial"><FlaskConical size={14} aria-hidden /> Chơi thử</Button>}
          <Button variant={published && !hasUnpub ? "secondary" : "primary"} onClick={() => publish.mutate()} loading={publish.isPending} disabled={conflict || (published && !hasUnpub)} data-testid="game-publish">
            {published && !hasUnpub ? <CheckCheck size={14} aria-hidden /> : <Check size={14} aria-hidden />}{published && !hasUnpub ? "Đã phát hành" : "Phát hành"}
          </Button>
        </>
      }>{name}</PageTitle>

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
            {general.map((i, n) => <li key={`g${n}`}>{i.code === "game_fields" || i.code === "game_access" ? <button type="button" className="text-left underline" onClick={() => setPlayersOpen(true)} data-testid="issue-players">{i.message}</button> : i.message}</li>)}
            {issues.length === 0 && <li>{errorMessage(publishError)}</li>}
          </ul>
        </div>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[216px_minmax(0,1fr)_288px]">
        <section aria-label="Danh sách câu hỏi" className="flex min-w-0 flex-col gap-3 rounded-card bg-card p-3 shadow-surface lg:max-h-[calc(100dvh-14rem)] lg:overflow-y-auto" data-testid="question-list">
          {questions.length > 0 && (
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={dragEnd}>
              <SortableContext items={questions.map((x) => x.id)} strategy={rectSortingStrategy}>
                <ol className="ge-thumbs">
                  {questions.map((x) => <Thumb key={x.id} q={x} n={num(x.id)} on={x.id === sel} bad={issueIds.has(x.id)} onSelect={() => setSel(x.id)} onDuplicate={() => dup(x.id)} onDelete={() => setDropping(x.id)} />)}
                </ol>
              </SortableContext>
            </DndContext>
          )}
          <Button variant="secondary" onClick={() => setAdding(true)} data-testid="add-question"><Plus size={14} aria-hidden /> Thêm câu</Button>
        </section>

        <section aria-label="Câu hỏi" className="min-w-0" data-testid="question-panel">
          {current ? (
            <Stage key={current.id} theme={cfg.game?.theme} formId={id} q={current} onChange={patch} local={local[current.id]} onPickImage={(f) => pickImage.mutate({ q: current, f })} onClearImage={() => clearImage(current)} />
          ) : (
            <div className="ge-stage empty"><p>{questions.length === 0 ? "Thêm câu hỏi đầu tiên" : "Chọn một câu để sửa"}</p>
              {questions.length === 0 && <Button onClick={() => setAdding(true)}><Plus size={14} aria-hidden /> Thêm câu</Button>}</div>
          )}
        </section>

        <section aria-label="Cài đặt câu hỏi" className="min-w-0 rounded-card bg-card p-4 shadow-surface" data-testid="question-config">
          {current ? (
            <>
              <h2 className="mb-4 text-base font-semibold">Câu {num(current.id)}</h2>
              <Settings key={current.id} q={current} onChange={patch} issues={issueFor(current.id)} />
            </>
          ) : <p className="py-6 text-center text-sm text-muted-foreground">Chưa chọn câu</p>}
        </section>
      </div>

      <PlayersDialog key={rev} open={playersOpen} cfg={cfg} onChange={change} onClose={() => setPlayersOpen(false)} flagged={flagged} />
      {musicOpen && <MusicDialog formId={id} cfg={cfg} onChange={change} onClose={() => setMusicOpen(false)} />}
      {adding && <AddKindDialog onPick={add} onClose={() => setAdding(false)} />}
      {dropping && <ConfirmDialog title="Xoá câu hỏi" message={`Xoá câu ${num(dropping)}?`} confirmLabel="Xoá" onConfirm={() => remove(dropping)} onClose={() => setDropping(null)} />}
      {sharing && me && <CoEditorsDialog formId={id} me={me.user.id} name={name} onClose={() => setSharing(false)} onLeft={() => void nav({ to: "/gamification" })} />}
    </div>
  );
}
