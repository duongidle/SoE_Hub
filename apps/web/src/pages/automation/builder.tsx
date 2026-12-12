import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { CircleAlert, Download, MoreHorizontal, Play, Rocket, Trash2, Copy } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EMPTY_FLOW, isTriggerType, type Flow, type FlowNode, type NodeType } from "@soe/shared";
import { Badge } from "@/components/ui/badge";
import { Button, ConfirmDialog, errorMessage, Modal, PageTitle } from "@/components/ui/form";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/dropdown";
import { Popover } from "@/components/ui/popover";
import { Segmented } from "@/components/ui/segmented";
import { ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { notify } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api";
import { useReportSave, type SaveState } from "@/lib/save-status";
import { useMe } from "@/lib/session";
import { useUrlState } from "@/lib/use-url-state";
import { cn } from "@/lib/utils";
import { STATUS_LABEL, STATUS_TONE } from "./status";
import { AU, auKeys, checkPublish, getAutomation, publish, saveDraft, setStatus, testDraft, useCatalog, useDatahubTables, type AutoDetail, type FlowIssue, type PublishResult, type TestResult } from "./api";
import { FlowCanvas, NodeList, type CanvasApi, type FocusRequest, type RunMark } from "./canvas";
import { changeType, cloneNode, flowWithTrigger, hasBranches, insertAt, newNodeId, patchNode, removeNode, slotsOf, triggerOf } from "./model";
import { NodePanel } from "./node-panel";
import { SettingsTab } from "./settings-tab";
import { RunsTab, VersionsTab, PublishedTab } from "./version-tabs";
import { sampleKindOf, TestDialog } from "./test-dialog";
import { downloadExport } from "./transfer";

const TABS = [{ value: "flow", label: "Luồng" }, { value: "published", label: "Đã phát hành" }, { value: "versions", label: "Phiên bản" }, { value: "runs", label: "Lượt chạy" }, { value: "settings", label: "Cài đặt" }] as const;
type Tab = (typeof TABS)[number]["value"];
const TAB_DEFAULT = { tab: "flow" as string };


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

/** The marks of a trial run per node: failed beats succeeded; a node that did not run has none. */
function marksOf(r: TestResult | null): Map<string, RunMark> {
  const m = new Map<string, RunMark>();
  for (const s of r?.steps ?? []) {
    const prev = m.get(s.node_id);
    if (prev === "failed") continue;
    m.set(s.node_id, s.status === "succeeded" || s.status === "failed" || s.status === "skipped" ? s.status : s.status);
  }
  return m;
}

/** The issues of the check as a popover: each one jumps to its node. */
function CheckButton({ issues, onJump }: { issues: FlowIssue[]; onJump: (nodeId: string | null) => void }) {
  const [open, setOpen] = useState(false);
  if (issues.length === 0) return <Badge tone="ok" data-testid="check-ok">Sẵn sàng phát hành</Badge>;
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      label="Việc cần sửa trước khi phát hành"
      width="w-96"
      trigger={<button type="button" data-testid="check-button" className="inline-flex h-7 items-center gap-1 rounded-full border border-bad-border bg-bad-bg px-2.5 text-xs font-medium text-bad"><CircleAlert size={13} aria-hidden /> {issues.length} việc cần sửa</button>}
    >
      <ul className="flex flex-col" data-testid="check-list">
        {issues.map((i, n) => (
          <li key={n}>
            <button type="button" onClick={() => { setOpen(false); onJump(i.node_id); }} className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-primary-soft">
              <CircleAlert size={14} aria-hidden className="mt-0.5 shrink-0 text-bad" />
              <span>{i.message}{i.node_id ? <span className="ml-1 text-xs text-muted-foreground">({i.node_id})</span> : null}</span>
            </button>
          </li>
        ))}
      </ul>
    </Popover>
  );
}

export function AutomationPage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const q = useQuery({ queryKey: auKeys.one(id), queryFn: () => getAutomation(id), refetchOnWindowFocus: false, staleTime: 0 });
  if (q.isLoading) return <div className="flex flex-col gap-3" aria-busy="true"><Skeleton className="h-10 w-80" /><Skeleton className="h-[480px]" /></div>;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không mở được automation" />;
  return <Builder key={id} detail={q.data} />;
}

function Builder({ detail }: { detail: AutoDetail }) {
  const id = detail.id;
  const qc = useQueryClient();
  const nav = useNavigate();
  const me = useMe().data;
  const wide = useWide();
  const catalogQ = useCatalog();
  const catalog = catalogQ.data;
  const tables = useDatahubTables();
  const [tabState, setTab] = useUrlState(TAB_DEFAULT);
  const tab = (TABS.some((t) => t.value === tabState.tab) ? tabState.tab : "flow") as Tab;

  const isAdmin = !!me?.user.roles.includes("admin");
  const canEdit = detail.kind === "personal" ? detail.owner_user_id === me?.user.id : isAdmin || detail.tree_manager_id === me?.user.id;
  const readOnly = !canEdit || !wide;

  const [flow, setFlow] = useState<Flow>(() => (detail.draft && Array.isArray(detail.draft.nodes) ? detail.draft : EMPTY_FLOW));
  const flowRef = useRef(flow);
  useEffect(() => { flowRef.current = flow; }, [flow]);
  const etag = useRef(detail.draft_etag);
  const [selected, setSelected] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [conflict, setConflict] = useState(false);
  const [changing, setChanging] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [clip, setClip] = useState<FlowNode | null>(null);
  const [testOpen, setTestOpen] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);
  const [lastSample, setLastSample] = useState<{ row_id?: string; payload?: unknown } | null>(null);
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [published, setPublished] = useState<PublishResult | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [jump, setJump] = useState<FocusRequest | null>(null);
  useReportSave("automation-draft", saveState, { prefix: "Đã lưu nháp lúc" });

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
      void qc.invalidateQueries({ queryKey: auKeys.check(id) });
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
  const issues = checkQ.data?.issues ?? [];
  const marks = useMemo(() => marksOf(result), [result]);
  const node = flow.nodes.find((n) => n.id === selected) ?? null;
  const tableName = useCallback((tid: string) => tables.data?.find((t) => t.id === tid)?.name ?? null, [tables.data]);
  const currentQ = useQuery({
    queryKey: [...auKeys.version("current"), id, detail.published_version],
    enabled: !!detail.published_version,
    queryFn: async () => {
      const list = await api<{ items: { id: string; is_current: boolean }[] }>("GET", `/automations/${id}/versions`);
      const cur = list.items.find((v) => v.is_current);
      return cur ? api<{ flow: Flow }>("GET", `/automation-versions/${cur.id}`) : null;
    },
  });
  const unpublished = detail.published_version ? (currentQ.data ? stable(currentQ.data.flow) !== stable(flow) : false) : flow.nodes.length > 0;

  const insert = (parent: string, slot: string, type: NodeType) => {
    const nid = newNodeId(flow);
    const n: FlowNode = { id: nid, type, label: "", config: {} };
    edit((f) => insertAt(f, catalog, parent, slot, n));
    setSelected(nid);
  };
  const addTrigger = (type: NodeType) => {
    const nid = "t1";
    edit(() => flowWithTrigger({ id: nid, type, label: "", config: {} }));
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

  const canvasApi: CanvasApi = {
    catalog, flow, selected, issues, marks, readOnly, canPaste: !!clip, tableName,
    onSelect: setSelected, onInsert: insert, onChange: (nid) => setChanging(nid), onDuplicate, onPaste, onRemove,
  };

  // ---- run, publish, status -------------------------------------------------------------------------------------------------------------
  const run = useMutation({
    mutationFn: async (v: { sample: { row_id?: string; payload?: unknown }; node_id?: string }) => {
      if (!(await flush())) throw new Error("Chưa lưu được bản nháp, nên chưa chạy thử.");
      return testDraft(id, v);
    },
    onSuccess: (r, v) => {
      setResult(r);
      setLastSample(v.sample);
      setTestOpen(false);
      if (v.node_id) setSelected(v.node_id);
    },
  });
  const testNode = (nid: string) => {
    if (!lastSample && sampleKindOf(flow).kind !== "none") { setTestOpen(true); return; }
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
    setTab({ tab: "flow" });
  };
  const trig = triggerOf(flow);
  const actions = (
    <>
      <Menu trigger={<Button variant="ghost" className="!px-2" aria-label="Thêm tuỳ chọn" data-testid="auto-more"><MoreHorizontal size={20} aria-hidden /></Button>}>
        <MenuItem onSelect={() => void downloadExport(id, detail.name)}><Download size={16} aria-hidden /> Xuất JSON</MenuItem>
        <MenuItem disabled={readOnly} onSelect={() => dup.mutate()}><Copy size={16} aria-hidden /> Nhân bản</MenuItem>
        <MenuSeparator />
        <MenuItem danger disabled={!canEdit} onSelect={() => setDeleting(true)}><Trash2 size={16} aria-hidden /> Xoá automation</MenuItem>
      </Menu>
      {!readOnly && <Button variant="secondary" onClick={() => setTestOpen(true)} disabled={!trig} data-testid="auto-test"><Play size={14} aria-hidden /> Chạy thử</Button>}
      {!readOnly && <Button onClick={() => pub.mutate()} loading={pub.isPending} disabled={!trig} data-testid="auto-publish"><Rocket size={14} aria-hidden /> Phát hành</Button>}
    </>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="automation-builder">
      <PageTitle actions={actions}>{detail.name}</PageTitle>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Segmented role="tab" label="Mục của automation" value={tab} onChange={(v) => setTab({ tab: v })} items={TABS.map((t) => ({ value: t.value, label: t.label, testid: `tab-${t.value}` }))} />
        <Badge tone={STATUS_TONE[cur.status]} data-testid="auto-status">{STATUS_LABEL[cur.status]}</Badge>
        {unpublished && cur.status !== "draft" && <Badge tone="warn">Có thay đổi chưa phát hành</Badge>}
        {tab === "flow" && trig && !readOnly && <CheckButton issues={issues} onJump={(nid) => { if (nid) { setSelected(nid); setJump({ id: nid, n: Date.now() }); } }} />}
        <div className="ml-auto">
          <Switch checked={cur.status === "active"} onChange={(v) => status.mutate(v ? "active" : "paused")} disabled={readOnly || cur.status === "draft" || status.isPending} label={cur.status === "active" ? "Đang chạy" : "Đang tắt"} testid="auto-switch" className="!min-h-0 !py-0" />
        </div>
      </div>
      {conflict && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-[12px] border border-warn-border bg-warn-bg px-3 py-2 text-sm text-warn" data-testid="conflict">
          Bản nháp đã được sửa ở nơi khác, nên bản của bạn chưa lưu.
          <Button variant="secondary" onClick={() => void reload()}>Tải lại bản mới</Button>
        </div>
      )}
      {!canEdit && <p className="rounded-[10px] bg-muted px-3 py-2 text-xs text-muted-foreground">Bạn chỉ xem được automation này.</p>}
      {tab === "flow" && (
        <div className="flex min-h-0 flex-1 gap-3">
          <div className="relative min-h-[420px] min-w-0 flex-1 overflow-hidden rounded-card border border-border bg-workspace">
            {trig ? (
              <FlowCanvas api={canvasApi} focus={jump} />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-6" data-testid="pick-trigger">
                <h2 className="text-[15px] font-semibold">Chọn khi nào automation chạy</h2>
                {readOnly ? <p className="text-sm text-muted-foreground">Luồng này chưa có bước nào.</p> : <div className="w-full max-w-sm rounded-card border border-border bg-card p-3 shadow-card"><NodeList catalog={catalog} triggers onPick={addTrigger} /></div>}
              </div>
            )}
            {result && (
              <div className={cn("absolute inset-x-3 bottom-3 flex flex-wrap items-center gap-3 rounded-[12px] border px-3 py-2 text-sm shadow-md", result.status === "failed" ? "border-bad-border bg-bad-bg text-bad" : "border-ok-border bg-ok-bg text-ok")} data-testid="test-banner" role="status">
                <span className="font-medium">{result.status === "failed" ? "Chạy thử bị lỗi" : result.status === "skipped" ? "Chạy thử: luồng dừng sớm" : "Chạy thử xong"}</span>
                {result.reason && <span className="min-w-0 truncate">{result.reason}</span>}
                <span className="text-xs opacity-80">Đã huỷ hết thay đổi.</span>
                <Button variant="ghost" className="ml-auto !min-h-8" onClick={() => setResult(null)}>Xoá kết quả</Button>
              </div>
            )}
          </div>
          {node && wide && (
            <NodePanel
              flow={flow}
              node={node}
              catalog={catalog}
              issues={issues}
              readOnly={readOnly}
              automationId={id}
              published={!!cur.published_version}
              secret={secrets[node.id] ?? null}
              onSecret={(s) => setSecrets((m) => ({ ...m, [node.id]: s }))}
              onPatch={(p) => edit((f) => patchNode(f, node.id, p))}
              onClose={() => setSelected(null)}
              onRemove={() => onRemove(node.id)}
              step={[...(result?.steps ?? [])].reverse().find((s) => s.node_id === node.id) ?? null}
              onTestNode={() => testNode(node.id)}
              testing={run.isPending}
            />
          )}
        </div>
      )}
      {tab === "published" && <PublishedTab automationId={id} version={cur.published_version} catalog={catalog} tableName={tableName} />}
      {tab === "versions" && <VersionsTab automationId={id} catalog={catalog} tableName={tableName} canEdit={canEdit} onRestore={restore} />}
      {tab === "runs" && <RunsTab automationId={id} />}
      {tab === "settings" && <SettingsTab detail={cur} canEdit={canEdit} />}

      {testOpen && <TestDialog flow={flow} onClose={() => setTestOpen(false)} busy={run.isPending} error={run.error} onRun={(sample) => run.mutate({ sample })} />}
      {changing && (
        <Modal title="Đổi bước" open onClose={() => setChanging(null)}>
          <NodeList catalog={catalog} triggers={isTriggerType(flow.nodes.find((n) => n.id === changing)?.type ?? "")} exclude={flow.nodes.find((n) => n.id === changing)?.type} onPick={(t) => { const nid = changing; setChanging(null); edit((f) => changeType(f, catalog, nid, t)); setSelected(nid); }} />
        </Modal>
      )}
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

