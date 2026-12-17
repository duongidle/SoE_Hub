import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { Flow } from "@soe/shared";
import { Badge } from "@/components/ui/badge";
import { Button, ConfirmDialog } from "@/components/ui/form";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { api, apiList } from "@/lib/api";
import { formatWhen } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { auKeys, type Catalog, type VersionBrief } from "./api";
import { RunsList } from "./run-list";
import { FlowCanvas, type CanvasApi } from "./canvas";
import { NodePanel } from "./node-panel";
import { stepNumbers, triggerOf } from "./model";
import { describeNode, stepName, useLookups } from "./describe";

const noop = () => undefined;

/** A flow that is only looked at (a published version): the picture, and the panel of a step with its fields locked. */
export function FlowViewer({ flow, catalog, automationId }: { flow: Flow; catalog: Catalog | undefined; automationId: string }) {
  const [sel, setSel] = useState<string | null>(null);
  const [tab, setTab] = useState<"setup" | "check">("setup");
  const lk = useLookups([flow], catalog);
  const api: CanvasApi = { catalog, flow, selected: sel, issues: [], marks: new Map(), readOnly: true, canPaste: false, describe: (id, card) => { const n = flow.nodes.find((x) => x.id === id); return n ? describeNode(n, flow, lk, card ? { card: true } : undefined) : []; }, title: (id) => { const n = flow.nodes.find((x) => x.id === id); return n ? stepName(n, catalog, lk) : ""; }, onSelect: setSel, onAdd: noop, onChange: noop, onDuplicate: noop, onPaste: noop, onRemove: noop };
  const node = flow.nodes.find((n) => n.id === sel) ?? null;
  return (
    <div className="flex min-h-0 flex-1 overflow-hidden rounded-card border border-border-soft">
      <div className="min-h-[420px] min-w-0 flex-1 overflow-hidden bg-workspace">
        {triggerOf(flow) ? <FlowCanvas api={api} foldKey={automationId} focus={null} fitKey={String(!!node)} /> : <p className="p-6 text-sm text-muted-foreground">Luồng này chưa có bước nào.</p>}
      </div>
      {node && <NodePanel flow={flow} node={node} catalog={catalog} lk={lk} issues={[]} readOnly automationId={automationId} published secret={null} onSecret={noop} onPatch={noop} onClose={() => setSel(null)} onRemove={noop} number={stepNumbers(flow, catalog).get(node.id) ?? null} sample={null} onChangeSample={noop} step={null} onTestNode={noop} testing={false} tab={tab} onTab={setTab} />}
    </div>
  );
}

const fetchVersion = (vid: string) => api<{ id: string; version: number; flow: Flow; published_at: string; is_current: boolean }>("GET", `/automation-versions/${vid}`);
const useVersions = (id: string) => useQuery({ queryKey: auKeys.versions(id), queryFn: () => apiList<VersionBrief>(`/automations/${id}/versions`).then((p) => p.data) });

/** "Phiên bản": every published version, newest first; one opens read only; it can be brought back as the draft. */
export function VersionsTab({ automationId, catalog, canEdit, onRestore }: { automationId: string; catalog: Catalog | undefined; canEdit: boolean; onRestore: (f: Flow) => Promise<void> }) {
  const list = useVersions(automationId);
  const [picked, setPicked] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const items = list.data ?? [];
  const sel = picked ?? items[0]?.id ?? null;
  const one = useQuery({ queryKey: auKeys.version(sel ?? ""), enabled: !!sel, queryFn: () => fetchVersion(sel!) });
  if (list.error) return <ErrorState error={list.error} />;
  if (list.data && items.length === 0) return <EmptyState title="Chưa có phiên bản" hint="Mỗi lần phát hành tạo một phiên bản mới." />;
  return (
    <div className="flex min-h-0 flex-1 gap-3 max-lg:flex-col" data-testid="versions-tab">
      <ul className="flex w-full shrink-0 flex-col gap-1.5 overflow-y-auto lg:w-72" aria-label="Các phiên bản">
        {items.map((v) => (
          <li key={v.id}>
            <button type="button" onClick={() => setPicked(v.id)} aria-pressed={sel === v.id} data-testid="version-row" className={cn("flex w-full flex-col gap-0.5 rounded-[12px] border bg-card px-3 py-2 text-left transition-colors hover:border-primary-border", sel === v.id ? "border-primary bg-primary-soft" : "border-border")}>
              <span className="flex items-center gap-2 text-[13px] font-semibold">Phiên bản {v.version}{v.is_current && <Badge tone="ok">Đang chạy</Badge>}</span>
              <span className="text-xs text-muted-foreground">{formatWhen(v.published_at)}{v.published_by_name ? ` · ${v.published_by_name}` : ""}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        {one.data ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold">Phiên bản {one.data.version}{one.data.is_current ? <Badge tone="ok" className="ml-2">Đang chạy</Badge> : null}</span><span className="text-xs text-muted-foreground">{formatWhen(one.data.published_at)}</span>
              {canEdit && <Button variant="secondary" className="ml-auto" onClick={() => setAsking(true)} data-testid="version-restore">Khôi phục thành bản nháp</Button>}
            </div>
            <FlowViewer key={one.data.id} flow={one.data.flow} catalog={catalog} automationId={automationId} />
            {asking && <ConfirmDialog title="Khôi phục thành bản nháp" message={`Bản nháp hiện tại sẽ được thay bằng phiên bản ${one.data.version}. Automation đang chạy không đổi cho tới khi bạn phát hành.`} confirmLabel="Khôi phục" onConfirm={() => { setAsking(false); void onRestore(one.data!.flow); }} onClose={() => setAsking(false)} />}
          </>
        ) : <Skeleton className="h-96" />}
      </div>
    </div>
  );
}

/** "Lượt chạy" of an automation: its runs with the filters; a row opens the detail of the run. */
export function RunsTab({ automationId }: { automationId: string }) {
  return <RunsList automationId={automationId} />;
}
