// The form editor (design module7 2, module12 2): three columns (outline, the form sheet, properties), four steps on the bar
// (Thiết kế, Thiết lập, Chia sẻ, Phản hồi), autosave, preview and publish. The "+" between blocks inserts; a block moves by its handle (drag, `drag.tsx`),
// the arrows of the chosen block, or its "•••" menu; blocks can sit side by side in a row of columns (7S-1, `row-view.tsx`).
import { TopAction } from "@/components/ui/top-action";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useReportSave } from "@/lib/save-status";
import { useParams, useSearch } from "@tanstack/react-router";
import { ArrowDown, ArrowLeftToLine, ArrowRightToLine, ArrowUp, Check, Columns2, MessageSquareText, Monitor, Plus, Smartphone, Settings2, Share2, SquarePen, Unlink } from "lucide-react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Segmented } from "@/components/ui/segmented";
import { FilterCard } from "@/components/ui/filter-bar";
import { Stepper } from "@/components/ui/stepper";
import { Button, ConfirmDialog, ErrorText, Modal, PageTitle } from "@/components/ui/form";
import { ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { type Block, canPick, childLists, cloneBlock, type DropTarget, type FormConfig, type FormDetail, formKeys, flat, insertAt, insertBlock, isSelect, joinAboveTarget, leaveRowTarget, moveBlock, patchBlock, placeBlock, type PublishIssue, type Question, removeBlock, rid, setRatio, shiftColumnTarget, shiftTarget, type SourceDef, visibleIds, WIDTHS, ACCENTS } from "./model";
import { type DraggedField, FormDnd, type FieldTarget } from "./drag";
import { ExposureDialog, type ExposureDetails, exposureOf } from "./exposure-dialog";
import { FieldAsk } from "./sources-panel";
import { SourceEditor, blankSource } from "./source-editor";
import { ClearTargetDialog, NoTableDialog, TargetChip, TargetDialog, UnlinkedDialog, UnmatchedDialog, type Unmatched, useSetTable } from "./table-target";
import { SourceDefsContext, type SourceCtx } from "./result-block";
import { fieldType, useFieldTypes } from "./source-api";
import { addFieldToResult, appendResult, cleanParams, dropField, applyPick, type LookupItem, missingRequired, newResultBlock, newSourceId, pruneFieldRefs, removeSource, setAutofill, setChoiceFrom, sourceOf } from "./source-model";
import { runsByButton, useSourceRunner } from "./use-source";
import { EditorRow } from "./row-view";
import { editorKeys, type EditorList } from "./co-editors";
import { FormRenderer } from "./renderer";
import { type FormRole, FormRoleContext, FormRoleReadyContext, useOwnerKnown } from "./role";
import { ResponsesTab } from "./responses";
import { SettingsTab } from "./settings-sections";
import { ShareTab } from "./share";
import { StatusMenu } from "./status-menu";
import { type BlockMenuItem, BlockCard, HasTableContext, InsertBar, TypePicker } from "./sheet";
import { FormSidebar, type SideTab } from "./sidebar";

type Step = "design" | "settings" | "share" | "responses";
type Save = "idle" | "saving" | "saved" | "error";
function newBlock(type: string): Block {
  if (type.startsWith("q:")) return newQuestion(type.slice(2));
  if (type === "group") return { id: rid("g"), type: "group", title: "Nhóm câu", blocks: [] } as unknown as Block;
  if (type === "heading" || type === "text") return { id: rid(), type, text: type === "heading" ? "Tiêu đề mới" : "Đoạn chữ" } as Block;
  return { id: rid(), type } as Block;
}
function newQuestion(type: string): Block {
  const q: Question = { id: rid("q"), type: "question", input: type, label: "" };
  if (isSelect(type)) q.options = [{ id: rid("o_"), label: "Lựa chọn 1" }, { id: rid("o_"), label: "Lựa chọn 2" }];
  if (type === "scale") q.scale = { min: 1, max: 5, min_label: "Rất kém", max_label: "Rất tốt" };
  return q;
}

export function FormEditorPage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const detailQ = useQuery({ queryKey: formKeys.one(id), queryFn: () => api<FormDetail>("GET", `/forms/${id}`) });
  if (detailQ.error) return <ErrorState error={detailQ.error} onRetry={() => void detailQ.refetch()} />;
  if (!detailQ.data) return <p className="text-muted-foreground">Đang tải…</p>;
  return <RoleGate key={id} id={id} d={detailQ.data} refetch={() => void detailQ.refetch()} />;
}

/** The owner sees everything; a co-organiser (`form.editor.list` says so) loses the tabs and buttons only the owner can use. Until the answer comes the owner's view is shown. */
function RoleGate({ id, d, refetch }: { id: string; d: FormDetail; refetch: () => void }) {
  const roleQ = useQuery({ queryKey: editorKeys.one(id), queryFn: () => api<EditorList>("GET", `/forms/${id}/editors`) });
  const role: FormRole = roleQ.data?.role === "editor" ? "editor" : "owner";
  return <FormRoleContext.Provider value={role}><FormRoleReadyContext.Provider value={!roleQ.isPending}><EditorInner id={id} d={d} refetch={refetch} owner={role === "owner"} /></FormRoleReadyContext.Provider></FormRoleContext.Provider>;
}

const STEPS: { value: Step; label: string; icon: React.ComponentType<{ size?: number; "aria-hidden"?: boolean }> }[] = [
  { value: "design", label: "Thiết kế", icon: SquarePen },
  { value: "settings", label: "Thiết lập", icon: Settings2 },
  { value: "share", label: "Chia sẻ", icon: Share2 },
  { value: "responses", label: "Phản hồi", icon: MessageSquareText },
];

function EditorInner({ id, d, refetch, owner }: { id: string; d: FormDetail; refetch: () => void; owner: boolean }) {
  const qc = useQueryClient();
  // The notice of a new response opens the Phản hồi step (`?buoc=phan-hoi`), for the owner, the only one who has that step.
  const wanted = (useSearch({ strict: false }) as { buoc?: unknown }).buoc;
  const wantResponses = owner && wanted === "phan-hoi";
  const wantSource = (useSearch({ strict: false }) as { nguon?: unknown }).nguon;
  const [step, setStep] = useState<Step>(wantResponses ? "responses" : "design");
  // Already in the editor when the notice is clicked: the page stays mounted, the link only changes the address. The step follows the address when it changes (compared at render), and the person can leave the tab afterwards.
  const [lastWant, setLastWant] = useState(wantResponses);
  if (wantResponses !== lastWant) {
    setLastWant(wantResponses);
    if (wantResponses) setStep("responses");
  }
  const [view, setView] = useState<"desktop" | "phone">("desktop");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [cfg, setCfg] = useState<FormConfig>(d.draft);
  const [selected, setSelected] = useState<string | null>(null);
  const [save, setSave] = useState<Save>("idle");
  const [side, setSide] = useState<SideTab>(d.draft.sources?.length ? "sources" : "props");
  const [editSource, setEditSource] = useState<string | null>(owner && typeof wantSource === "string" && d.draft.sources?.some((s) => s.id === wantSource) ? wantSource : null);
  const [ask, setAsk] = useState<{ qid: string; field: DraggedField } | null>(null);
  const [exposure, setExposure] = useState<ExposureDetails | null>(null);
  const [previewPicks, setPreviewPicks] = useState<Record<string, LookupItem>>({});
  useReportSave(`form-${id}`, save === "saved" ? "saved" : save, { prefix: "Đã lưu nháp lúc" });
  const [hasUnpub, setHasUnpub] = useState(d.has_unpublished);
  const [issues, setIssues] = useState<PublishIssue[]>([]);
  const [preview, setPreview] = useState<Record<string, unknown>>({});
  const [discard, setDiscard] = useState(false);
  const [targetOpen, setTargetOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [unmatched, setUnmatched] = useState<Unmatched[] | null>(null);
  const [noTable, setNoTable] = useState<{ questions: { id: string; label: string }[]; total: number } | null>(null);
  const [unlinkedAsk, setUnlinkedAsk] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<FormConfig | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);

  const doSave = useCallback(async () => {
    const c = pending.current;
    if (!c) return;
    pending.current = null;
    setSave("saving");
    try {
      const r = await api<{ has_unpublished: boolean }>("PUT", `/forms/${id}/draft`, { config: c });
      setHasUnpub(r.has_unpublished);
      setSave(pending.current ? "saving" : "saved");
    } catch { setSave("error"); }
  }, [id]);
  const flush = useCallback(async () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } await doSave(); }, [doSave]);
  const change = useCallback((c: FormConfig) => {
    setCfg(c);
    pending.current = c;
    setSave("saving");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; void doSave(); }, 600);
  }, [doSave]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); void doSave(); }, [doSave]);
  /** Saves `c` now and tells the caller why it failed (the window that sets up a source shows it in place); the form takes `c` only when the server did. */
  const saveNow = useCallback(async (c: FormConfig) => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const before = pending.current;
    pending.current = null;
    setSave("saving");
    try {
      const r = await api<{ has_unpublished: boolean }>("PUT", `/forms/${id}/draft`, { config: c });
      setHasUnpub(r.has_unpublished);
      setCfg(c);
      setSave("saved");
    } catch (e) {
      pending.current = before;
      setSave(before ? "saving" : "error");
      throw e;
    }
  }, [id]);
  /** Take the draft the server holds (after a command that changed it: link, create columns, JSON). */
  const reload = useCallback(async () => {
    pending.current = null;
    const fresh = await qc.fetchQuery({ queryKey: formKeys.one(id), queryFn: () => api<FormDetail>("GET", `/forms/${id}`), staleTime: 0 });
    setCfg(fresh.draft);
    setHasUnpub(fresh.has_unpublished);
    setSave("saved");
    void qc.invalidateQueries({ queryKey: ["form-table"] });
  }, [id, qc]);

  const publish = useMutation({
    mutationFn: async (opt: { confirm?: string; noTable?: boolean; createColumns?: boolean } | undefined) => {
      await flush();
      const body = { ...(opt?.confirm ? { confirm_exposure: opt.confirm } : {}), ...(opt?.noTable ? { confirm_no_table: true } : {}), ...(opt?.createColumns ? { create_missing_columns: true } : {}) };
      return api("POST", `/forms/${id}/publish`, Object.keys(body).length ? body : undefined);
    },
    onSuccess: async () => { setExposure(null); setNoTable(null); setUnlinkedAsk(false); setIssues([]); notify.ok("Đã xuất bản"); await reload(); void qc.invalidateQueries({ queryKey: ["forms"] }); },
    onError: (e) => {
      const ex = exposureOf(e);
      if (ex) { setExposure(ex); return; }
      setExposure(null);
      if (e instanceof ApiError && e.details?.reason === "no_table_confirm") {
        setNoTable({ questions: (e.details.questions as { id: string; label: string }[] | undefined) ?? [], total: Number(e.details.total ?? 0) });
        return;
      }
      setNoTable(null);
      const list = e instanceof ApiError ? ((e.details?.issues as PublishIssue[] | undefined) ?? []) : [];
      setIssues(list);
      setUnlinkedAsk(owner && list.some((i) => i.code === "unlinked_question"));
      setStep("design");
    },
  });
  /** The command of "Nơi lưu": the draft and the version it returns replace what the editor holds (nothing is saved over them). */
  const setTable = useSetTable(id, flush, async (r) => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    pending.current = null;
    setCfg(r.draft);
    await reload();
    void qc.invalidateQueries({ queryKey: ["forms"] });
    setIssues([]);
    setTargetOpen(false);
    setClearOpen(false);
    if (r.republish_needed) notify.info("Xuất bản lại để form nhận phản hồi.");
    if (r.unmatched.length) setUnmatched(r.unmatched);
    else notify.ok(r.form.table_id ? "Đã chọn nơi lưu" : "Đã bỏ nơi lưu");
  });
  /** The questions that found no column: the chosen column, a new column, or "not saved" (the question stops being written to the table). */
  const fixUnmatched = useMutation({
    mutationFn: async (picks: Record<string, string>) => {
      const skip = Object.keys(picks).filter((k) => picks[k] === "skip");
      if (skip.length) await saveNow(skip.reduce((c, qid) => patchBlock(c, qid, { param_only: true }), cfg));
      for (const [qid, v] of Object.entries(picks)) {
        if (!v || v === "skip") continue;
        await api("POST", `/forms/${id}/questions/${qid}/link`, v === "create" ? { create: true } : { column_id: v });
      }
      await reload();
    },
    onSuccess: () => { setUnmatched(null); notify.ok("Đã cập nhật câu hỏi"); },
  });
  const createAll = useMutation({ mutationFn: async () => { await flush(); return api("POST", `/forms/${id}/create-columns`, {}); }, onSuccess: async () => { setUnmatched(null); await reload(); notify.ok("Đã tạo cột"); } });
  const dropDraft = useMutation({ mutationFn: () => api("POST", `/forms/${id}/discard-draft`), onSuccess: async () => { setDiscard(false); setIssues([]); await reload(); } });

  const all = flat(cfg.blocks);
  const questionCount = all.filter((f) => f.block.type === "question").length;
  const issueIds = new Set(issues.map((i) => i.block_id).filter(Boolean));
  const jump = (blockId: string) => {
    setSelected(blockId);
    requestAnimationFrame(() => sheetRef.current?.querySelector(`[data-block="${blockId}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }));
  };
  const addAt = (type: string, parentId: string | null, index: number) => {
    if (type === "result" && !(cfg.sources ?? []).length) { setSide("sources"); notify.info("Thêm nguồn dữ liệu trước."); return; }
    const first = (cfg.sources ?? [])[0];
    const b = type === "result" && first ? newResultBlock(first.id, first.fields.slice(0, 3).map((f) => f.key)) : newBlock(type);
    change(insertAt(cfg, b, parentId, index));
    jump(b.id);
  };
  const clone = (b: Block) => { const c = cloneBlock(b); change(insertBlock(cfg, c, b.id)); jump(c.id); };
  const published = d.published_version > 0;
  const accent = ACCENTS[cfg.appearance?.accent ?? "blue"]?.hex ?? ACCENTS.blue!.hex;

  /** Where a block goes (a drop, or a line of its "•••" menu); the block stays chosen. A move that is not allowed does nothing. */
  const moveTo = (id: string, target: DropTarget) => {
    const next = placeBlock(cfg, id, target);
    if (!next) return;
    change(next);
    if (flat(cfg.blocks).find((f) => f.block.id === id)?.block.type !== "row") { setSelected(id); setSide("props"); }
  };
  /** The lines of the "•••" menu of the chosen block: only the moves that can be done now. */
  const menuOf = (b: Block): BlockMenuItem[] => {
    const rowId = flat(cfg.blocks).find((f) => f.block.id === b.id)?.parent;
    const whole = rowId?.type === "row" ? rowId.id : null;
    const lines: [string, string, BlockMenuItem["icon"], DropTarget | null, string?][] = [
      ["join", "Đưa vào cạnh khối trên", Columns2, joinAboveTarget(cfg, b.id)],
      ["leave", "Tách khỏi hàng", Unlink, leaveRowTarget(cfg, b.id)],
      ["left", "Sang cột trái", ArrowLeftToLine, shiftColumnTarget(cfg, b.id, -1)],
      ["right", "Sang cột phải", ArrowRightToLine, shiftColumnTarget(cfg, b.id, 1)],
      ...(whole ? [["rowup", "Đưa cả hàng lên", ArrowUp, shiftTarget(cfg, whole, -1), whole], ["rowdown", "Đưa cả hàng xuống", ArrowDown, shiftTarget(cfg, whole, 1), whole]] as typeof lines : []),
    ];
    return lines.flatMap(([key, label, icon, target, move]) => (target && placeBlock(cfg, move ?? b.id, target) ? [{ key, label, icon, target, ...(move ? { move } : {}) }] : []));
  };

  /** A list of blocks with the "+" line before each one and after the last (the root, a group, or a column of a row). On a touch screen the last line of the form is left out: the "Thêm câu hỏi" button right under it does the same. */
  const list = (blocks: Block[], parentId: string | null, inColumn = false): React.ReactNode => (
    <>
      {blocks.map((b, i) => (
        <Fragment key={b.id}>
          <InsertBar inGroup={!!parentId && !inColumn} inColumn={inColumn} testid={`insert-${parentId ?? "root"}-${i}`} onPick={(t) => addAt(t, parentId, i)} />
          {b.type === "row" ? (
            <EditorRow row={b} list={(bl, colId) => list(bl, colId, true)} onRatio={(id, r) => change(setRatio(cfg, id, r))}
              onUp={shiftTarget(cfg, b.id, -1) ? () => moveTo(b.id, shiftTarget(cfg, b.id, -1)!) : null} onDown={shiftTarget(cfg, b.id, 1) ? () => moveTo(b.id, shiftTarget(cfg, b.id, 1)!) : null}
              onClone={() => change(insertBlock(cfg, cloneBlock(b), b.id))}
              onDelete={() => { change(removeBlock(cfg, b.id)); if (selected && flat([b]).some((f) => f.block.id === selected)) setSelected(null); }} />
          ) : (
            <BlockCard b={b} selected={selected === b.id} issue={issueIds.has(b.id)} canUp={i > 0} canDown={i < blocks.length - 1} compact={inColumn} menu={selected === b.id ? menuOf(b) : undefined} onMenu={(m) => moveTo(m.move ?? b.id, m.target)}
              onSelect={() => { setSelected(b.id); setSide("props"); }} onMove={(dir) => change(moveBlock(cfg, b.id, dir))} onClone={() => clone(b)} onDelete={() => { change(removeBlock(cfg, b.id)); if (selected === b.id) setSelected(null); }}>
              {b.type === "group" && (
                <div className="mt-3 flex flex-col border-t border-dashed border-border pt-1" data-list={b.id} data-group={b.id}>
                  {list(childLists(b)[0]!, b.id)}
                  {childLists(b)[0]!.length === 0 && <p className="pb-1 text-center text-xs text-muted-foreground">Nhóm trống. Bấm dấu + để thêm câu vào nhóm.</p>}
                </div>
              )}
            </BlockCard>
          )}
        </Fragment>
      ))}
      <InsertBar inGroup={!!parentId && !inColumn} inColumn={inColumn} className={parentId ? undefined : "[@media(hover:none)]:hidden"} testid={`insert-${parentId ?? "root"}-${blocks.length}`} onPick={(t) => addAt(t, parentId, blocks.length)} />
    </>
  );

  // ---- data sources (7S-3) ----
  const ownerKnown = useOwnerKnown();
  const types = useFieldTypes(cfg, ownerKnown);
  const sourceRows = cfg.sources ?? [];
  const issueSources = new Set(issues.map((i) => i.source_id).filter((x): x is string => !!x));
  const [flagged, setFlagged] = useState<string | null>(null); // a source opened after a JSON import or a publish check: an external one has lost its key
  const openSource = (sid: string) => { setStep("design"); setSide("sources"); setFlagged(sid); if (owner) setEditSource(sid); };
  const saveSource = async (s: SourceDef) => {
    const clean = cleanParams(s, cfg);
    const exists = sourceRows.some((x) => x.id === s.id);
    const next = pruneFieldRefs({ ...cfg, sources: exists ? sourceRows.map((x) => (x.id === s.id ? clean : x)) : [...sourceRows, clean] }, s.id);
    await saveNow(next);
    setEditSource(null);
  };
  /** A field, by Enter or a double click: one more field in the chosen block of results of its source, or a new block after the chosen block. */
  const addField = (sid: string, key: string) => {
    const sel = flat(cfg.blocks).find((f) => f.block.id === selected)?.block;
    if (sel?.type === "result" && (sel as { source_id?: string }).source_id === sid) { change(addFieldToResult(cfg, sel.id, key)); return; }
    const r = appendResult(cfg, sid, [key], sel?.id ?? null);
    change(r.cfg);
    jump(r.id);
    setSide("props");
  };
  const onField = (f: DraggedField, t: FieldTarget) => {
    if (t.kind === "onto") {
      const blk = flat(cfg.blocks).find((x) => x.block.id === t.id)?.block;
      if (blk?.type === "result") { change(addFieldToResult(cfg, blk.id, f.key)); setSelected(blk.id); setSide("props"); }
      else if (blk?.type === "question") setAsk({ qid: blk.id, field: f });
      return;
    }
    if (t.kind === "into" && t.id === "root") { const r = appendResult(cfg, f.source_id, [f.key]); change(r.cfg); jump(r.id); setSide("props"); return; }
    const r = dropField(cfg, f.source_id, f.key, t);
    if (!r) return;
    change(r.cfg);
    jump(r.id);
    setSide("props");
  };
  const sourcesActions = { owner, issues: issueSources, onAdd: () => setEditSource("new"), onEdit: setEditSource, onRemove: (sid: string) => { change(removeSource(cfg, sid)); setSelected(null); }, onAddField: addField };
  const askQ = ask ? flat(cfg.blocks).find((x) => x.block.id === ask.qid)?.block as Question | undefined : undefined;
  const editing = editSource === "new" ? blankSource("datahub", newSourceId(), "") : sourceOf(cfg, editSource ?? "");

  // The preview of the form runs the sources of the saved draft; the result chosen there fills the questions like on the real page.
  const previewVisible = useMemo(() => visibleIds(cfg, preview), [cfg, preview]);
  const previewRun = useSourceRunner(previewOpen ? cfg : null, preview, previewOpen ? { kind: "preview", formId: id, before: flush } : null);
  const previewCtx: SourceCtx | null = previewOpen && sourceRows.length ? {
    ...previewRun, sources: sourceRows, picks: previewPicks, preview: true,
    onPick: (sid, item) => { setPreviewPicks((p) => { const n = { ...p }; if (item) n[sid] = item; else delete n[sid]; return n; }); setPreview((a) => applyPick(cfg, sid, item, a, new Set())); },
    pickable: (sid) => canPick(cfg, sid),
    blocked: (sid) => { const s = sourceOf(cfg, sid); return !!s && missingRequired(s, preview, previewVisible); },
    button: (sid) => runsByButton(cfg, sid),
  } : null;

  const showUnpub = published && hasUnpub;
  const bar = (
    <FilterCard testid="publish-bar">
      <Stepper label="Các bước" value={step} onChange={setStep}
        items={STEPS.filter((s) => owner || s.value === "design" || s.value === "share").map((s) => ({ value: s.value, label: s.label, count: s.value === "responses" ? d.response_count : undefined, testid: `step-${s.value}` }))} />
    </FilterCard>
  );
  const topActions = (
    <>
      {owner && <StatusMenu form={d} onChanged={refetch} />}
      {showUnpub && <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-warn" data-testid="unpublished-note" title="Có thay đổi chưa xuất bản"><span className="size-1.5 rounded-full bg-warn min-[1400px]:hidden" aria-hidden /><span className="lg:max-[1399px]:sr-only">Có thay đổi chưa xuất bản</span></span>}
      {showUnpub && <TopAction op="discard" onClick={() => setDiscard(true)} testid="discard-draft" />}
      <TopAction op="preview" hint="Xem trước form" onClick={() => { setStep("design"); setPreviewOpen(true); }} testid="preview-toggle" />
      <Button variant={published && !hasUnpub ? "secondary" : "primary"} onClick={() => publish.mutate(undefined)} loading={publish.isPending} disabled={published && !hasUnpub} title={published && !hasUnpub ? "Không có thay đổi nào chưa xuất bản" : undefined} data-testid="publish"><Check size={14} aria-hidden />{published && !hasUnpub ? "Đã xuất bản" : "Xuất bản"}</Button>
    </>
  );

  const scroller = "min-h-0 lg:overflow-y-auto";

  return (
    <div className="-mx-4 -my-4 flex min-h-0 flex-col sm:-mx-6 lg:flex-1">
      <PageTitle actions={topActions}>{d.name}</PageTitle>
      {bar}
      {issues.length > 0 && (
        <div className="mx-4 mt-3 rounded-xl bg-bad/10 p-3 text-sm lg:mx-5" role="alert" data-testid="publish-issues">
          <p className="font-medium text-bad">Chưa xuất bản được:</p>
          <ul className="mt-1 flex flex-col gap-1">
            {issues.filter((i) => i.code !== "unlinked_question_item").map((i, n) => (
              <li key={n}>{i.source_id ? <button type="button" className="text-left underline" onClick={() => openSource(i.source_id!)} data-testid="issue-source">{i.message}</button> : i.block_id ? <button type="button" className="text-left underline" onClick={() => { setStep("design"); jump(i.block_id!); }}>{i.message}</button> : i.message}</li>
            ))}
          </ul>
          {owner && !d.table_id && issues.some((i) => i.code === "quiz_no_table" || i.code === "tasks_no_table") && <Button className="mt-2" onClick={() => setTargetOpen(true)} data-testid="issue-choose-target">Chọn nơi lưu</Button>}
        </div>
      )}
      <ErrorText error={createAll.error ?? dropDraft.error} />
      {step === "design" && (
        <FormDnd cfg={cfg} onMove={moveTo} onField={onField}>
        <SourceDefsContext.Provider value={sourceRows}>
        <HasTableContext.Provider value={!!d.table_id}>
        <div className="flex min-h-0 flex-col lg:flex-1 lg:flex-row">
          <section ref={sheetRef} className={cn(scroller, "min-w-0 flex-1 bg-workspace px-4 py-5 lg:px-8")} aria-label="Form" data-testid="canvas">
              <div className={cn("mx-auto w-full pb-24", WIDTHS[cfg.appearance?.width ?? "medium"])}>
                <div className="overflow-hidden rounded-card bg-card shadow-surface">
                  <div className="h-1" style={{ background: `linear-gradient(90deg, ${accent}, #34d399)` }} aria-hidden />
                  <div className="border-b border-border-soft px-6 pb-4 pt-5">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <TargetChip d={d} owner={owner} onChoose={() => setTargetOpen(true)} onClear={() => setClearOpen(true)} />
                      <span className="text-xs text-muted-foreground">{questionCount} câu hỏi{d.table_id ? " · Tự động đồng bộ bảng" : ""}</span>
                    </div>
                    <input value={cfg.title} placeholder="Tiêu đề form" aria-label="Tiêu đề form" onChange={(e) => change({ ...cfg, title: e.target.value })} data-testid="form-title" className="-ml-2 w-full rounded-[9px] border border-transparent bg-transparent px-2 py-1 text-2xl font-semibold tracking-tight outline-none hover:border-border focus:border-primary" />
                    <textarea rows={2} value={cfg.description} placeholder="Thêm mô tả hướng dẫn điền biểu mẫu..." aria-label="Mô tả form" onChange={(e) => change({ ...cfg, description: e.target.value })} className="-ml-2 mt-1 w-full resize-none rounded-[9px] border border-transparent bg-transparent px-2 py-1.5 text-sm leading-relaxed text-muted-foreground outline-none hover:border-border focus:border-primary" />
                  </div>
                  <div className="flex flex-col p-4 sm:p-5">
                    <div data-list="root" className="flex flex-col">{list(cfg.blocks, null)}</div>
                    {cfg.blocks.length === 0 && <p className="mb-3 rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Form chưa có câu hỏi. Bấm "Thêm câu hỏi" bên dưới.</p>}
                    <div className="px-2 pt-3">
                      <TypePicker onPick={(t) => addAt(t, null, cfg.blocks.length)} trigger={
                        <button type="button" className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-primary-border bg-primary-soft/40 py-3 text-sm font-medium text-primary transition-colors hover:border-primary hover:bg-primary-soft" data-testid="add-question"><Plus size={16} aria-hidden /> Thêm câu hỏi</button>
                      } />
                    </div>
                  </div>
                </div>
              </div>
          </section>
          <FormSidebar d={d} cfg={cfg} change={change} side={side} setSide={setSide} selected={selected} count={questionCount} onJump={jump} flush={flush} reload={reload} sources={sourcesActions} />
        </div>
        </HasTableContext.Provider>
        </SourceDefsContext.Provider>
        </FormDnd>
      )}
      {step !== "design" && (
        <div className="min-h-0 bg-workspace px-4 py-4 pb-6 sm:px-6 lg:flex-1 lg:overflow-y-auto">
          <div className="mx-auto w-full max-w-[1120px]">
            {step === "share" && <ShareTab form={d} reload={refetch} />}
            {step === "settings" && <SettingsTab form={d} cfg={cfg} change={change} reload={refetch} reloadDraft={reload} flush={flush} goTo={setStep} onSource={openSource} onChooseTarget={() => setTargetOpen(true)} />}
            {step === "responses" && <ResponsesTab form={d} onShare={() => setStep("share")} reload={refetch} onChooseTarget={() => setTargetOpen(true)} />}
          </div>
        </div>
      )}
      <Modal title={`Xem trước: ${d.name}`} open={previewOpen} onClose={() => setPreviewOpen(false)} maxWidth="max-w-6xl">
        <div className="mb-4 flex justify-center">
          <Segmented label="Chế độ xem trước" value={view} onChange={setView}
            items={[
              { value: "desktop", icon: Monitor, ariaLabel: "Xem trên máy tính", title: "Xem trên máy tính", testid: "view-desktop" },
              { value: "phone", icon: Smartphone, ariaLabel: "Xem trên điện thoại", title: "Xem trên điện thoại", testid: "view-phone" },
            ]} />
        </div>
        <div className="max-h-[70dvh] overflow-y-auto rounded-xl bg-workspace px-4 py-6">
          <div className={view === "phone" ? "mx-auto w-[375px] max-w-full" : ""} data-testid="preview-frame"><FormRenderer config={cfg} answers={preview} onChange={setPreview} fallbackTitle={d.name} stack={view === "phone"} sources={previewCtx} /></div>
        </div>
      </Modal>
      {owner && editing && editSource && <SourceEditor key={editSource} cfg={cfg} source={editing} formId={id} tableIssue={editing.kind === "datahub" && !editing.table_id} keyIssue={editing.kind === "external" && !editing.credential_id && (wantSource === editing.id || flagged === editing.id)} onSave={saveSource} onClose={() => setEditSource(null)} />}
      {ask && askQ && (
        <FieldAsk q={askQ} label={ask.field.label} type={fieldType(types, sourceOf(cfg, ask.field.source_id) ?? ({ id: ask.field.source_id } as SourceDef), ask.field.key)} onClose={() => setAsk(null)}
          onChoice={() => { change(setChoiceFrom(cfg, askQ.id, ask.field.source_id, ask.field.key)); setAsk(null); setSelected(askQ.id); setSide("props"); }}
          onFill={() => { change(setAutofill(cfg, askQ.id, ask.field.source_id, ask.field.key, false)); setAsk(null); setSelected(askQ.id); setSide("props"); }} />
      )}
      {exposure && <ExposureDialog details={exposure} action="Xác nhận và xuất bản" busy={publish.isPending} onConfirm={(h) => publish.mutate({ confirm: h })} onClose={() => setExposure(null)} />}
      {targetOpen && owner && <TargetDialog form={d} run={setTable} onClose={() => setTargetOpen(false)} />}
      {clearOpen && <ClearTargetDialog busy={setTable.isPending} error={setTable.error} onConfirm={() => setTable.mutate({ none: true })} onClose={() => setClearOpen(false)} />}
      {unmatched && <UnmatchedDialog formId={id} items={unmatched} cfg={cfg} busy={fixUnmatched.isPending || createAll.isPending} error={fixUnmatched.error ?? createAll.error} onApply={(p) => fixUnmatched.mutate(p)} onCreateAll={() => createAll.mutate()} onClose={() => setUnmatched(null)} />}
      {noTable && <NoTableDialog questions={noTable.questions} total={noTable.total} busy={publish.isPending} onChoose={() => { setNoTable(null); setTargetOpen(true); }} onPublish={() => publish.mutate({ noTable: true })} onClose={() => setNoTable(null)} />}
      {unlinkedAsk && d.table_id && <UnlinkedDialog labels={issues.filter((i) => i.code === "unlinked_question_item").map((i) => i.message.replace(/^Câu "(.*)" chưa nối cột\.$/, "$1"))} busy={publish.isPending} onPublish={() => publish.mutate({ createColumns: true })} onClose={() => setUnlinkedAsk(false)} />}
      {discard && <ConfirmDialog title="Bỏ thay đổi" message="Bản nháp quay về bản đang chạy. Thay đổi chưa xuất bản sẽ mất." confirmLabel="Bỏ thay đổi" busy={dropDraft.isPending} onConfirm={() => dropDraft.mutate()} onClose={() => setDiscard(false)} />}
    </div>
  );
}
