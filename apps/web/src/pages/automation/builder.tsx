import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { CircleAlert, CircleCheck, CircleX, Copy, Download, FlaskConical, History, MoreHorizontal, Plus, RotateCcw, Settings, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EMPTY_FLOW, type Flow, type FlowNode, type NodeType } from "@soe/shared";
import { Button, ConfirmDialog, errorMessage, Modal, PageTitle } from "@/components/ui/form";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/dropdown";
import { ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { notify } from "@/components/ui/toast";
import { UnderlineTabs } from "@/components/ui/v2";
import { api, ApiError } from "@/lib/api";
import { useCrumbs, useLeafChip } from "@/lib/page-chrome";
import { useReportSave, type SaveState } from "@/lib/save-status";
import { useMe } from "@/lib/session";
import { useUrlState } from "@/lib/use-url-state";
import { cn } from "@/lib/utils";
import { useConfirmedStatus } from "./confirm-pause";
import { AU, auKeys, checkPublish, getAutomation, publish, saveDraft, setStatus, testDraft, useCatalog, type AutoDetail, type PublishResult, type TestResult } from "./api";
import { FlowCanvas, type CanvasApi, type FocusRequest, type RunMark } from "./canvas";
import { describeNode, stepName, useLookups } from "./describe";
import { allSlots, changeType, cloneNode, defOf, flowWithTrigger, hasBranches, insertAt, moveNode, newNodeId, patchNode, removeNode, slotId, slotsOf, stepNumbers, subtreeOf, triggerOf, validSlots, type Slot, type SlotState } from "./model";
import { beginPick, type DragItem } from "./drag";
import { StepTray } from "./tray";
import { NodePanel, type SampleCard } from "./node-panel";
import { SettingsTab } from "./settings-tab";
import { liveIssues } from "./live-issues";
import { sampleText, subjectOf, trialOf, valueAt } from "./trial";
import { SampleContext, type SampleValues } from "./variables";
import { STORY_W, StoryCard } from "./story";
import { configOfPick, PickerPanel, type Pick } from "./step-picker";
import { RunsTab, VersionsTab } from "./version-tabs";
import { sampleKindOf, TestDialog } from "./test-dialog";
import { downloadExport } from "./transfer";

const TABS = [{ value: "flow", label: "Luồng" }, { value: "runs", label: "Lượt chạy" }] as const;
/** Old links (?tab=versions, ?tab=settings or their Vietnamese slugs) open the flow with the matching popup. */
const LEGACY_DIALOG: Record<string, "versions" | "settings"> = { versions: "versions", "phien-ban": "versions", settings: "settings", "cai-dat": "settings" };
type Tab = (typeof TABS)[number]["value"];
const TAB_DEFAULT = { tab: "flow" as string, step: "", status: "all" as string };

/** The same JSON whatever the order of keys (the server returns jsonb, which sorts them). */
export const stable = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

function useWide(): boolean {
  const q = typeof window !== "undefined" ? window.matchMedia("(min-width: 1024px)") : null;
  const [wide, setWide] = useState(q?.matches ?? true);
  useEffect(() => {
    if (!q) return;
    const f = () => setWide(q.matches);
    q.addEventListener("change", f);
    return () => q.removeEventListener("change", f);
  }, [q]);
  return wide;
}

/** The marks of a trial run per node: failed beats the rest; a node that did not run has none. */
function marksOf(r: TestResult | null): Map<string, RunMark> {
  const m = new Map<string, RunMark>();
  for (const s of r?.steps ?? []) {
    if (m.get(s.node_id) === "failed") continue;
    m.set(s.node_id, s.status);
  }
  return m;
}

export function AutomationPage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const q = useQuery({ queryKey: auKeys.one(id), queryFn: () => getAutomation(id), refetchOnWindowFocus: false, staleTime: 0 });
  if (q.isLoading) return <div className="flex flex-col gap-3" aria-busy="true"><Skeleton className="h-10 w-80" /><Skeleton className="h-[480px]" /></div>;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không mở được automation" />;
  return <Builder key={id} detail={q.data} />;
}

type Picker = { kind: "insert"; parent: string; slot: string } | { kind: "trigger" } | { kind: "change"; id: string } | null;

function Builder({ detail }: { detail: AutoDetail }) {
  const id = detail.id;
  const qc = useQueryClient();
  const nav = useNavigate();
  const me = useMe().data;
  const wide = useWide();
  const catalogQ = useCatalog();
  const catalog = catalogQ.data;
  const [tabState, setTab] = useUrlState(TAB_DEFAULT);
  const tab = (TABS.some((t) => t.value === tabState.tab) ? tabState.tab : "flow") as Tab;

  const isAdmin = !!me?.user.roles.includes("admin");
  const canEdit = detail.kind === "personal" ? detail.owner_user_id === me?.user.id : isAdmin || detail.tree_manager_id === me?.user.id;
  const readOnly = !canEdit || !wide;

  const [flow, setFlow] = useState<Flow>(() => (detail.draft && Array.isArray(detail.draft.nodes) ? detail.draft : EMPTY_FLOW));
  const flowRef = useRef(flow);
  /** The draft the latest check was made on: a complaint about a field is dropped once the field has been changed since (`liveIssues`). */
  const [checked, setChecked] = useState<Flow>(flow);
  useEffect(() => { flowRef.current = flow; }, [flow]);
  const etag = useRef(detail.draft_etag);
  const [dialog, setDialog] = useState<"versions" | "settings" | null>(() => LEGACY_DIALOG[tabState.tab] ?? null);
  const [versionFocus, setVersionFocus] = useState<"current" | undefined>(undefined);
  const [discarding, setDiscarding] = useState(false);
  useEffect(() => { if (LEGACY_DIALOG[tabState.tab]) setTab({ tab: "flow" }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [selected, setSelected] = useState<string | null>(() => (tabState.step && detail.draft?.nodes?.some((n) => n.id === tabState.step) ? tabState.step : null));
  const [picker, setPicker] = useState<Picker>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [conflict, setConflict] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [clip, setClip] = useState<FlowNode | null>(null);
  const [testOpen, setTestOpen] = useState(false);
  // Esc closes the step panel unless something above it (a menu, a picker, a window) takes the key.
  useEffect(() => {
    if (!selected || picker || testOpen || dialog) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector("[data-radix-popper-content-wrapper], [role=listbox], [role=menu], [role=dialog], [aria-modal=true]")) return;
      setSelected(null);
    };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [selected, picker, testOpen, dialog]);
  const [result, setResult] = useState<TestResult | null>(null);
  /** The last trial run, kept after the banner is closed: the values the "Chèn dữ liệu" list shows come from it. */
  const [lastRun, setLastRun] = useState<TestResult | null>(null);
  const [lastSample, setLastSample] = useState<{ row_id?: string; payload?: unknown } | null>(null);
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [published, setPublished] = useState<PublishResult | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [jump, setJump] = useState<FocusRequest | null>(null);
  const [trayOpen, setTrayOpen] = useState(false);
  /** The last move by hand: the flow before it and a fingerprint of the flow after it (Ctrl+Z only undoes it while nothing else changed). */
  const lastMove = useRef<{ before: Flow; after: string } | null>(null);
  useReportSave("automation-draft", saveState, { prefix: "Đã lưu" });
  useEffect(() => { if (tabState.step) setTab({ step: "" }); /* the step of the address was read once */ }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- saving the draft: a short wait after the last edit, one save at a time, a conflict stops it ---------------------------------------
  const dirty = useRef(false);
  const inflight = useRef(false);
  const again = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const checkQ = useQuery({ queryKey: auKeys.check(id), queryFn: () => checkPublish(id), refetchOnWindowFocus: false });
  const save = useCallback(async (): Promise<boolean> => {
    if (inflight.current) { again.current = true; return true; }
    inflight.current = true;
    dirty.current = false;
    setSaveState("saving");
    try {
      const r = await saveDraft(id, etag.current, flowRef.current);
      etag.current = r.etag;
      setSaveState("saved");
      const sent = flowRef.current;
      void qc.invalidateQueries({ queryKey: auKeys.check(id) }).then(() => setChecked(sent));
      return true;
    } catch (e) {
      dirty.current = true;
      if (e instanceof ApiError && e.code === "conflict") setConflict(true);
      else notify.error(errorMessage(e));
      setSaveState("error");
      return false;
    } finally {
      inflight.current = false;
      if (again.current && !conflict) { again.current = false; void save(); }
    }
  }, [id, qc, conflict]);
  const edit = useCallback((fn: (f: Flow) => Flow) => {
    if (readOnly || conflict) return;
    setFlow((f) => fn(f));
    dirty.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), 700);
  }, [readOnly, conflict, save]);
  /** Saves now what is waiting and waits for a save already on the way; false when it failed. */
  const flush = useCallback(async (): Promise<boolean> => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    while (inflight.current) await new Promise((r) => setTimeout(r, 40));
    if (dirty.current) return save();
    return !conflict;
  }, [save, conflict]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const reload = async () => {
    const fresh = await getAutomation(id);
    setFlow(fresh.draft ?? EMPTY_FLOW);
    etag.current = fresh.draft_etag;
    dirty.current = false;
    setConflict(false);
    setSaveState("idle");
    qc.setQueryData(auKeys.one(id), fresh);
  };


  // ---- what the flow shows ---------------------------------------------------------------------------------------------------------------
  const issues = useMemo(() => liveIssues(checkQ.data?.issues ?? [], checked, flow), [checkQ.data, checked, flow]);
  const marks = useMemo(() => marksOf(result), [result]);
  const numbers = useMemo(() => stepNumbers(flow, catalog), [flow, catalog]);
  const trial = useMemo(() => trialOf(flow, catalog, result), [flow, catalog, result]);
  const node = flow.nodes.find((n) => n.id === selected) ?? null;
  const lk = useLookups([flow], catalog);
  const currentQ = useQuery({
    queryKey: [...auKeys.version("current"), id, detail.published_version],
    enabled: !!detail.published_version,
    queryFn: async () => {
      const list = await api<{ id: string; is_current: boolean }[]>("GET", `/automations/${id}/versions`);
      const cur = list.find((v) => v.is_current);
      return cur ? api<{ flow: Flow }>("GET", `/automation-versions/${cur.id}`) : null;
    },
  });
  const sampleSteps = useMemo(() => { const m = new Map<string, TestResult["steps"][number]>(); for (const s of lastRun?.steps ?? []) m.set(s.node_id, s); return m; }, [lastRun]);
  const sampleSubject = subjectOf(sampleSteps.get(triggerOf(flow)?.id ?? ""));
  const sampleValues: SampleValues | null = lastRun ? {
    valueOf: (nid, path) => sampleText(valueAt(sampleSteps.get(nid)?.output, path)),
    has: (nid) => sampleSteps.get(nid)?.output != null,
    note: sampleSubject ? `Giá trị bên phải lấy từ ${triggerOf(flow)?.type.startsWith("trigger.deal") ? "deal" : "dòng"} mẫu ${sampleSubject}.` : "Giá trị bên phải lấy từ dữ liệu mẫu của lần chạy thử gần nhất.",
  } : null;
  const unpublished = detail.published_version ? (currentQ.data ? stable(currentQ.data.flow) !== stable(flow) : false) : flow.nodes.length > 0;

  const select = (nid: string | null) => { setSelected(nid); if (nid) setPicker(null); };
  const insert = (parent: string, slot: string, pick: Pick) => {
    const nid = newNodeId(flow);
    const n: FlowNode = { id: nid, type: pick.type, label: "", config: configOfPick(pick) };
    edit((f) => insertAt(f, catalog, parent, slot, n));
    setPicker(null);
    setSelected(nid);
  };
  const addTrigger = (type: NodeType) => {
    const nid = "t1";
    edit(() => flowWithTrigger({ id: nid, type, label: "", config: {} }));
    setPicker(null);
    setSelected(nid);
  };
  const doRemove = (nid: string, branches: boolean) => {
    const before = flow;
    edit((f) => removeNode(f, nid, branches));
    if (selected === nid) setSelected(null);
    notify.ok("Đã xoá bước", { label: "Hoàn tác", onClick: () => edit(() => before) });
  };
  const onRemove = (nid: string) => (hasBranches(flow, nid) ? setRemoving(nid) : doRemove(nid, false));
  const onDuplicate = (nid: string) => {
    const copy = cloneNode(flow, nid);
    if (!copy) return;
    setClip(copy);
    edit((f) => insertAt(f, catalog, nid, slotsOf(catalog, flow.nodes.find((n) => n.id === nid)!.type)[0]!, copy));
    setSelected(copy.id);
  };
  const onPaste = (nid: string) => {
    if (!clip) return;
    const copy: FlowNode = { ...clip, id: newNodeId(flow), config: structuredClone(clip.config) };
    edit((f) => insertAt(f, catalog, nid, slotsOf(catalog, flow.nodes.find((n) => n.id === nid)!.type)[0]!, copy));
    setSelected(copy.id);
  };

  const nameOf = (nid: string) => { const n = flow.nodes.find((x) => x.id === nid); return n ? stepName(n, catalog, lk) : nid; };
  const undoRef = useRef<() => boolean>(() => false);
  const undoMove = (): boolean => {
    const m = lastMove.current;
    if (!m || stable(flow) !== m.after) return false;
    lastMove.current = null;
    edit(() => m.before);
    return true;
  };
  const moveTo = (nid: string, slot: Slot) => {
    const r = moveNode(flow, catalog, nid, slot, nameOf);
    if (!r.ok) { notify.error(r.reason); return; }
    lastMove.current = { before: flow, after: stable(r.flow) };
    edit(() => r.flow);
    setSelected(nid);
    notify.ok(`Đã chuyển ${nameOf(nid)}`, { label: "Hoàn tác", onClick: () => { if (!undoRef.current()) notify.info("Luồng đã đổi sau đó nên chưa hoàn tác được."); } });
  };
  const carry = (nid: string): DragItem | null => {
    const n = flow.nodes.find((x) => x.id === nid);
    if (!n) return null;
    return { kind: "move", id: nid, title: nameOf(nid), type: n.type, group: defOf(catalog, n.type)?.group ?? "logic", dim: slotsOf(catalog, n.type).length > 1 ? subtreeOf(flow, nid) : new Set([nid]) };
  };
  useEffect(() => { undoRef.current = undoMove; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.key.toLowerCase() !== "z") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.closest(".cm-editor"))) return;
      if (undoRef.current()) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const traySlots = (): SlotState[] => allSlots(flow, catalog).map((s) => ({ ...s, id: slotId(s), ok: true }));

  const canvasApi: CanvasApi = {
    catalog, flow, selected, issues, marks, trial: trial.nodes, walked: trial.walked, readOnly, canPaste: !!clip,
    describe: (nid, card) => { const n = flow.nodes.find((x) => x.id === nid); return n ? describeNode(n, flow, lk, card ? { card: true } : undefined) : []; },
    title: (nid) => { const n = flow.nodes.find((x) => x.id === nid); return n ? stepName(n, catalog, lk) : ""; },
    adding: picker?.kind === "insert" ? { parent: picker.parent, slot: picker.slot } : null,
    onSelect: select,
    onAdd: (parent, slot) => { setSelected(null); setPicker({ kind: "insert", parent, slot }); },
    onChange: (nid) => { setSelected(null); setPicker({ kind: "change", id: nid }); },
    onDuplicate, onPaste, onRemove,
    slotsFor: (nid) => validSlots(flow, catalog, nid, nameOf),
    onMoveTo: moveTo,
    onPickMove: (nid) => { const item = carry(nid); if (!item) return; setSelected(null); setPicker(null); beginPick(item, validSlots(flow, catalog, nid, nameOf), (s) => moveTo(nid, s)); },
    trayOpen,
    onToggleTray: readOnly ? undefined : () => setTrayOpen((v) => !v),
  };

  // ---- run, publish, status -------------------------------------------------------------------------------------------------------------
  const run = useMutation({
    mutationFn: async (v: { sample: { row_id?: string; payload?: unknown }; node_id?: string }) => {
      if (!(await flush())) throw new Error("Chưa lưu được bản nháp, nên chưa chạy thử.");
      return testDraft(id, v);
    },
    onSuccess: (r, v) => {
      setResult(r);
      setLastRun(r);
      setLastSample(v.sample);
      setTestOpen(false);
      setPicker(null);
      setSelected(v.node_id ?? r.steps.find((s) => s.status === "failed")?.node_id ?? r.steps[r.steps.length - 1]?.node_id ?? null);
    },
  });
  const testNode = (nid: string) => {
    if (!lastSample && sampleKindOf(flow, detail.deals_table_id).kind !== "none") { setTestOpen(true); return; }
    run.mutate({ sample: lastSample ?? {}, node_id: nid });
  };
  const pub = useMutation({
    mutationFn: async () => {
      if (!(await flush())) throw new Error("Chưa lưu được bản nháp, nên chưa phát hành.");
      const c = await checkPublish(id);
      if (!c.ok) { qc.setQueryData(auKeys.check(id), c); throw new Error(`Chưa phát hành được: ${c.issues[0]?.message ?? "luồng còn lỗi"}`); }
      return publish(id, etag.current);
    },
    onSuccess: (r) => {
      setPublished(r.webhooks.length ? r : null);
      setSecrets((s) => ({ ...s, ...Object.fromEntries(r.webhooks.map((w) => [w.node_id, w.secret])) }));
      notify.ok(`Đã phát hành phiên bản ${r.version}`);
      void qc.invalidateQueries({ queryKey: auKeys.one(id) });
      void qc.invalidateQueries({ queryKey: auKeys.versions(id) });
      void qc.invalidateQueries({ queryKey: [AU, "version"] });
      qc.setQueryData(auKeys.one(id), (d: AutoDetail | undefined) => (d ? { ...d, status: r.status, published_version: r.version } : d));
    },
    onError: (e) => notify.error(errorMessage(e)),
  });
  const status = useMutation({
    mutationFn: (to: "active" | "paused") => setStatus(id, to),
    onSuccess: (r) => { qc.setQueryData(auKeys.one(id), (d: AutoDetail | undefined) => (d ? { ...d, status: r.status } : d)); void qc.invalidateQueries({ queryKey: [AU, "list"] }); notify.ok(r.status === "active" ? "Đã bật automation" : "Đã tạm dừng automation"); },
    onError: (e) => notify.error(errorMessage(e)),
  });
  const cur = detail;
  const confirmStatus = useConfirmedStatus<undefined>((to) => status.mutate(to), status.isPending);
  const del = useMutation({
    mutationFn: async () => { const fresh = await getAutomation(id); return api("DELETE", `/automations/${id}?version=${fresh.version}`); },
    onSuccess: () => { notify.ok("Đã xoá automation"); void nav({ to: "/automation" }); },
    onError: (e) => notify.error(errorMessage(e)),
  });
  const dup = useMutation({
    mutationFn: () => api<AutoDetail>("POST", `/automations/${id}/duplicate`, {}),
    onSuccess: (d) => { notify.ok("Đã nhân bản"); void nav({ to: "/automation/$id", params: { id: d.id } }); },
    onError: (e) => notify.error(errorMessage(e)),
  });

  /** A version brought back as the draft: it replaces the flow and is saved like any edit (the running version does not change until the next publish). */
  const restore = async (f: Flow): Promise<void> => {
    if (!canEdit) return;
    setFlow(f);
    flowRef.current = f;
    setSelected(null);
    setResult(null);
    dirty.current = true;
    if (await save()) notify.ok("Đã khôi phục thành bản nháp");
    setDialog(null);
    setTab({ tab: "flow" });
  };
  const trig = triggerOf(flow);
  const rename = useMutation({
    mutationFn: async (name: string) => { const fresh = await getAutomation(id); return api<AutoDetail>("PATCH", `/automations/${id}`, { version: fresh.version, name }); },
    onSuccess: (d) => { qc.setQueryData(auKeys.one(id), (old: AutoDetail | undefined) => (old ? { ...old, name: d.name, version: d.version } : d)); void qc.invalidateQueries({ queryKey: [AU, "list"] }); },
    onError: (e) => notify.error(errorMessage(e)),
  });
  useCrumbs(detail.name, canEdit ? (n) => rename.mutate(n) : undefined);
  useLeafChip(cur.status === "draft" ? "Nháp" : null);
  const jumpTo = (nid: string | null) => { if (nid) { select(nid); setJump({ id: nid, n: Date.now() }); } };
  const actions = (
    <>
      <Menu trigger={<Button variant="ghost" className="!px-2" aria-label="Thêm tuỳ chọn" data-testid="auto-more"><MoreHorizontal size={20} aria-hidden /></Button>}>
        <MenuItem onSelect={() => setDialog("versions")} data-testid="menu-versions"><History size={16} aria-hidden /> Phiên bản</MenuItem>
        <MenuItem onSelect={() => setDialog("settings")} data-testid="menu-settings"><Settings size={16} aria-hidden /> Cài đặt</MenuItem>
        <MenuSeparator />
        <MenuItem onSelect={() => void downloadExport(id, detail.name)}><Download size={16} aria-hidden /> Xuất JSON</MenuItem>
        <MenuItem disabled={readOnly} onSelect={() => dup.mutate()}><Copy size={16} aria-hidden /> Nhân bản</MenuItem>
        <MenuSeparator />
        <MenuItem danger disabled={!canEdit} onSelect={() => setDeleting(true)}><Trash2 size={16} aria-hidden /> Xoá automation</MenuItem>
      </Menu>
      {!readOnly && <Button variant="secondary" onClick={() => setTestOpen(true)} disabled={!trig} data-testid="auto-test"><FlaskConical size={16} aria-hidden /> Chạy thử</Button>}
      {!readOnly && (issues.length > 0 && trig ? (
        <Button variant="secondary" onClick={() => jumpTo(issues.find((i) => i.node_id)?.node_id ?? null)} title={issues[0]?.message} data-testid="check-button" className="!border-bad-border !bg-bad-bg !text-bad"><CircleAlert size={16} aria-hidden /> {issues.length} chỗ chưa điền</Button>
      ) : !unpublished && cur.published_version ? <span className="px-2 text-sm text-muted-foreground" data-testid="auto-published-state">Đã phát hành</span> : (
        <Button onClick={() => pub.mutate()} loading={pub.isPending} disabled={!trig} data-testid="auto-publish" className="relative">
          {cur.published_version ? "Phát hành thay đổi" : "Phát hành"}
          {unpublished && cur.status !== "draft" && <span role="img" aria-label="Có thay đổi chưa phát hành" title="Có thay đổi chưa phát hành" data-testid="auto-unpublished" className="absolute -right-1 -top-1 size-2.5 rounded-full border-2 border-card bg-warn-dot" />}
        </Button>
      ))}
    </>
  );
  const panelNode = node && wide && !(picker && !readOnly) ? node : null;
  const pickerNode = picker?.kind === "change" ? flow.nodes.find((n) => n.id === picker.id) : null;
  const sidePanel = !!panelNode || (!!picker && !readOnly);
  const testText = result ? (result.status === "failed" ? (trial.failedNumber != null ? `Lỗi ở bước ${trial.failedNumber}` : "Có bước bị lỗi") : result.status === "skipped" ? "Luồng dừng sớm" : "Chạy thử xong") : "";
  const sampleCard: SampleCard | null = sampleSubject ? { name: sampleSubject, source: trig?.type === "trigger.webhook" ? "Nội dung mẫu của webhook" : `Dòng mẫu của bảng ${typeof trig?.config.table_id === "string" ? lk.table(trig.config.table_id) : "…"}` } : null;

  return (
    <div className="-mx-4 -my-4 flex min-h-0 flex-1 flex-col sm:-mx-6" data-testid="automation-builder">
      <PageTitle actions={actions}>{detail.name}</PageTitle>
      <div className="flex items-end justify-between gap-4 border-b border-border-soft bg-card px-4 sm:px-6">
        <UnderlineTabs className="!border-b-0 [&>button]:sm:!min-h-12" label="Mục của automation" value={tab} onChange={(v) => setTab({ tab: v })} items={TABS.map((t) => ({ value: t.value, label: t.value === "runs" && detail.fail_streak > 0 ? <>{t.label}<span className="rounded-full bg-bad-bg px-1.5 text-xs font-medium text-bad" data-testid="tab-runs-fails">{detail.fail_streak} lỗi</span></> : t.label, testid: `tab-${t.value}` }))} />
        <div className="flex items-center gap-3 pb-2.5">
          {cur.published_version != null && (
            <button type="button" onClick={() => { setVersionFocus(undefined); setDialog("versions"); }} className="inline-flex items-center gap-1.5 rounded-md text-xs text-muted-foreground hover:text-foreground" data-testid="auto-version-note" aria-label="Mở các phiên bản">
              <History size={14} aria-hidden />
              <span>{cur.status === "active" ? "Đang chạy" : "Phát hành"} bản {cur.published_version}
</span>
            </button>
          )}
          {cur.status !== "draft" && <Switch checked={cur.status === "active"} onChange={(v) => confirmStatus.request(cur.name, v ? "active" : "paused", undefined)} disabled={readOnly || status.isPending} label={cur.status === "active" ? "Đang chạy" : "Tạm dừng"} testid="auto-switch" className="!min-h-0 !items-center !py-0 !gap-2.5" />}
        </div>
      </div>
      {confirmStatus.dialog}
      {unpublished && cur.published_version != null && cur.status !== "draft" && (
        <div role="status" className="flex min-h-10 flex-wrap items-center gap-x-4 gap-y-1 border-b border-warn-border bg-warn-bg px-4 py-1.5 text-sm text-foreground sm:px-6" data-testid="draft-band">
          <span className="min-w-0 flex-1 basis-60">{cur.status === "active" ? `Đang xem bản nháp. Bản ${cur.published_version} vẫn đang chạy.` : `Đang xem bản nháp, khác bản ${cur.published_version} đã phát hành.`}</span>
          <span className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => { setVersionFocus("current"); setDialog("versions"); }} data-testid="draft-band-view">{cur.status === "active" ? "Xem bản đang chạy" : `Xem bản ${cur.published_version}`}</Button>
            {canEdit && <Button variant="secondary" onClick={() => setDiscarding(true)} disabled={!currentQ.data} data-testid="draft-band-discard">Bỏ thay đổi</Button>}
          </span>
        </div>
      )}
      {discarding && currentQ.data && <ConfirmDialog title="Bỏ thay đổi" message={`Bản nháp sẽ trở lại giống bản ${cur.published_version}. Các thay đổi chưa phát hành sẽ mất.`} confirmLabel="Bỏ thay đổi" onConfirm={() => { setDiscarding(false); void restore(currentQ.data!.flow); }} onClose={() => setDiscarding(false)} />}
      {conflict && (
        <div role="alert" className="mx-4 mt-3 flex flex-wrap items-center gap-3 rounded-[12px] border border-warn-border bg-warn-bg px-3 py-2 text-sm text-warn sm:mx-6" data-testid="conflict">
          Bản nháp đã được sửa ở nơi khác. Thay đổi của bạn chưa được lưu.
          <Button variant="secondary" onClick={() => void reload()}>Tải lại bản mới</Button>
        </div>
      )}
      {!canEdit && <p className="mx-4 mt-3 rounded-[10px] bg-muted px-3 py-2 text-xs text-muted-foreground sm:mx-6" data-testid="readonly-note">{detail.kind === "tree" ? "Chỉ Admin hoặc chủ cây sửa được." : "Chỉ người tạo sửa được."}</p>}
      {tab === "flow" && (
        <div className="flex min-h-0 flex-1">
          {trig && trayOpen && !readOnly && <StepTray catalog={catalog} slots={traySlots} onDrop={(pick, s) => insert(s.parent, s.slot, pick)} onClose={() => setTrayOpen(false)} />}
          <div className="flex min-h-[420px] min-w-0 flex-1 flex-col">
          <div data-flow-stage className="relative min-h-0 flex-1 overflow-hidden bg-workspace">
            {trig ? (
              <>
                <div className={cn("h-full", result && "pt-14")}><FlowCanvas api={canvasApi} foldKey={id} focus={jump} fitKey={`${sidePanel}-${!!result}-${trayOpen}`} inset={trayOpen ? 0 : STORY_W + 32} /></div>
                {!trayOpen && <StoryCard flow={flow} catalog={catalog} lk={lk} failStreak={detail.fail_streak} onSeeRuns={() => setTab({ tab: "runs", status: "failed" })} />}
                {result && (
                  <div className="absolute left-1/2 top-3 z-10 flex h-10 max-w-[calc(100%-32px)] -translate-x-1/2 items-center gap-2 rounded-full border border-border-soft bg-card pl-3.5 pr-1.5 text-sm shadow-surface" data-testid="test-banner" role="status" title={result.reason ?? undefined}>
                    {result.status === "failed" ? <CircleX size={16} aria-hidden className="shrink-0 text-bad" /> : <CircleCheck size={16} aria-hidden className={cn("shrink-0", result.status === "skipped" ? "text-muted-foreground" : "text-ok")} />}
                    <span className={cn("shrink-0 font-medium", result.status === "failed" ? "text-bad" : result.status === "skipped" ? "text-foreground" : "text-ok")} data-testid="test-result-text">{testText}</span>
                    <span className="hidden min-w-0 max-w-[220px] truncate text-muted-foreground sm:inline" title={sampleSubject ?? undefined}>{sampleSubject ?? "dữ liệu mẫu"}</span>
                    <span className="hidden shrink-0 text-xs text-muted-foreground md:inline">· không lưu dữ liệu</span>
                    <span className="flex shrink-0 items-center">
                      <button type="button" className="inline-flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50" onClick={() => run.mutate({ sample: lastSample ?? {} })} disabled={readOnly || run.isPending} aria-label="Chạy lại" title="Chạy lại" data-testid="test-rerun"><RotateCcw size={15} aria-hidden className={run.isPending ? "animate-spin" : undefined} /></button>
                      <button type="button" className="inline-flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => { setResult(null); }} aria-label="Đóng kết quả chạy thử" title="Đóng" data-testid="test-close"><X size={15} aria-hidden /></button>
                    </span>
                  </div>
                )}
              </>
            ) : (
              <div className="flex h-full flex-col items-center justify-center" style={{ backgroundImage: "radial-gradient(var(--color-border) 1.2px, transparent 1.2px)", backgroundSize: "18px 18px" }}>
                {readOnly ? <p className="rounded-[10px] bg-card px-4 py-3 text-sm text-muted-foreground">Chưa có bước nào.</p> : (
                  <button type="button" data-testid="pick-trigger" onClick={() => { setSelected(null); setPicker({ kind: "trigger" }); }} className={cn("flex h-[84px] w-[300px] items-center justify-center gap-2 rounded-[14px] border-2 border-dashed bg-card text-sm font-semibold text-primary hover:border-primary-border", picker?.kind === "trigger" ? "border-primary" : "border-border")}>
                    <Plus size={16} aria-hidden /> Chọn khi nào chạy
                  </button>
                )}
              </div>
            )}
          </div>
          </div>
          {picker && !readOnly ? (
            <PickerPanel
              title={picker.kind === "trigger" ? "Chọn khi nào chạy" : picker.kind === "change" ? "Đổi bước" : "Thêm bước"}
              catalog={catalog}
              triggers={picker.kind === "trigger" || (picker.kind === "change" && !!pickerNode && pickerNode.type.startsWith("trigger."))}
              exclude={pickerNode?.type}
              onClose={() => setPicker(null)}
              onPick={(t) => {
                if (picker.kind === "trigger") addTrigger(t.type);
                else if (picker.kind === "insert") insert(picker.parent, picker.slot, t);
                else { const nid = picker.id; setPicker(null); edit((f) => changeType(f, catalog, nid, t.type, configOfPick(t))); setSelected(nid); }
              }}
            />
          ) : panelNode ? (
            <SampleContext.Provider value={sampleValues}>
            <NodePanel
              number={numbers.get(panelNode.id) ?? null}
              automation={{ kind: detail.kind, treeManagerId: detail.tree_manager_id }}
              onLeave={flush}
              sample={sampleCard}
              onChangeSample={() => setTestOpen(true)}
              flow={flow}
              node={panelNode}
              catalog={catalog}
              lk={lk}
              issues={issues}
              readOnly={readOnly}
              automationId={id}
              published={!!cur.published_version}
              secret={secrets[panelNode.id] ?? null}
              onSecret={(s) => setSecrets((m) => ({ ...m, [panelNode.id]: s }))}
              onPatch={(p) => edit((f) => patchNode(f, panelNode.id, p))}
              onClose={() => setSelected(null)}
              onRemove={() => onRemove(panelNode.id)}
              step={[...(result?.steps ?? [])].reverse().find((s) => s.node_id === panelNode.id) ?? null}
              onTestNode={() => testNode(panelNode.id)}
              testing={run.isPending}
              onHint={(a) => (a === "settings" ? setDialog("settings") : undefined)}
            />
            </SampleContext.Provider>
          ) : null}
        </div>
      )}
      {tab !== "flow" && (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <RunsTab automationId={id} />
        </div>
      )}
      <Modal title="Phiên bản" open={dialog === "versions"} onClose={() => setDialog(null)} fixedHeader maxWidth="max-w-5xl">
        <div className="flex h-[min(70dvh,640px)] min-h-0 flex-col"><VersionsTab automationId={id} catalog={catalog} canEdit={canEdit} onRestore={restore} focus={versionFocus} /></div>
      </Modal>
      <Modal title="Cài đặt" open={dialog === "settings"} onClose={() => setDialog(null)} fixedHeader maxWidth="max-w-2xl">
        <SettingsTab detail={cur} canEdit={canEdit} />
      </Modal>

      {testOpen && <TestDialog flow={flow} dealsTableId={detail.deals_table_id} onClose={() => setTestOpen(false)} busy={run.isPending} error={run.error} onRun={(sample) => run.mutate({ sample })} />}
      {removing && <ConfirmDialog title="Xoá bước và các nhánh" message="Bước này có nhiều nhánh. Xoá sẽ xoá cả các bước nằm trong nhánh." confirmLabel="Xoá cả nhánh" onConfirm={() => { doRemove(removing, true); setRemoving(null); }} onClose={() => setRemoving(null)} />}
      {deleting && <ConfirmDialog title="Xoá automation" message={`Xoá "${detail.name}"? Các lượt chạy cũ vẫn còn trong lịch sử.`} confirmLabel="Xoá" busy={del.isPending} onConfirm={() => del.mutate()} onClose={() => setDeleting(false)} />}
      {published && (
        <Modal title="Webhook đã sẵn sàng" open onClose={() => setPublished(null)}>
          <div className="flex flex-col gap-3 text-sm" data-testid="published-secrets">
            <p className="text-muted-foreground">Secret chỉ hiện một lần. Chép ngay và dán vào hệ thống sẽ gọi tới.</p>
            {published.webhooks.map((w) => (
              <div key={w.node_id} className="flex flex-col gap-1 rounded-[10px] border border-border-soft bg-muted/40 p-3">
                <span className="text-xs font-semibold">{flow.nodes.find((n) => n.id === w.node_id)?.label || "Webhook vào"}</span>
                <code className="break-all text-xs">{window.location.origin}{w.path}</code>
                <code className="break-all text-xs" data-testid="published-secret">{w.secret}</code>
                <div><Button variant="secondary" onClick={() => void navigator.clipboard?.writeText(w.secret).then(() => notify.ok("Đã chép secret"))}>Chép secret</Button></div>
              </div>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
