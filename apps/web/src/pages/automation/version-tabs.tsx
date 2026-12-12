import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { Flow } from "@soe/shared";
import { Badge } from "@/components/ui/badge";
import { Button, ConfirmDialog } from "@/components/ui/form";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { api, apiList, qs } from "@/lib/api";
import { formatWhen } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { auKeys, type Catalog, type RunBrief, type VersionBrief } from "./api";
import { FlowCanvas, type CanvasApi } from "./canvas";
import { NodePanel } from "./node-panel";
import { triggerOf } from "./model";

const noop = () => undefined;

/** A flow that is only looked at (a published version): the picture, and the panel of a step with its fields locked. */
export function FlowViewer({ flow, catalog, tableName, automationId }: { flow: Flow; catalog: Catalog | undefined; tableName: (id: string) => string | null; automationId: string }) {
  const [sel, setSel] = useState<string | null>(null);
  const api: CanvasApi = { catalog, flow, selected: sel, issues: [], marks: new Map(), readOnly: true, canPaste: false, tableName, onSelect: setSel, onInsert: noop, onChange: noop, onDuplicate: noop, onPaste: noop, onRemove: noop };
  const node = flow.nodes.find((n) => n.id === sel) ?? null;
  return (
    <div className="flex min-h-0 flex-1 gap-3">
      <div className="min-h-[420px] min-w-0 flex-1 overflow-hidden rounded-card border border-border bg-workspace">
        {triggerOf(flow) ? <FlowCanvas api={api} focus={null} /> : <p className="p-6 text-sm text-muted-foreground">Luồng này chưa có bước nào.</p>}
      </div>
      {node && <NodePanel flow={flow} node={node} catalog={catalog} issues={[]} readOnly automationId={automationId} published secret={null} onSecret={noop} onPatch={noop} onClose={() => setSel(null)} onRemove={noop} step={null} onTestNode={noop} testing={false} />}
    </div>
  );
}

const fetchVersion = (vid: string) => api<{ id: string; version: number; flow: Flow; published_at: string; is_current: boolean }>("GET", `/automation-versions/${vid}`);
const useVersions = (id: string) => useQuery({ queryKey: auKeys.versions(id), queryFn: () => apiList<VersionBrief>(`/automations/${id}/versions`).then((p) => p.data) });

/** "Đã phát hành": the version that is running now. */
export function PublishedTab({ automationId, version, catalog, tableName }: { automationId: string; version: number | null; catalog: Catalog | undefined; tableName: (id: string) => string | null }) {
  const list = useVersions(automationId);
  const cur = list.data?.find((v) => v.is_current);
  const one = useQuery({ queryKey: auKeys.version(cur?.id ?? ""), enabled: !!cur, queryFn: () => fetchVersion(cur!.id) });
  if (!version) return <EmptyState title="Chưa phát hành" hint="Bấm Phát hành ở tab Luồng để automation bắt đầu chạy." />;
  if (list.error || one.error) return <ErrorState error={list.error ?? one.error} />;
  if (!one.data) return <Skeleton className="h-96" />;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <p className="text-sm text-muted-foreground">Phiên bản <b className="text-foreground">{one.data.version}</b>, phát hành {formatWhen(one.data.published_at)}. Chỉ để xem; sửa ở tab Luồng.</p>
      <FlowViewer flow={one.data.flow} catalog={catalog} tableName={tableName} automationId={automationId} />
    </div>
  );
}

/** "Phiên bản": every published version, newest first; one opens read only; it can be brought back as the draft. */
export function VersionsTab({ automationId, catalog, tableName, canEdit, onRestore }: { automationId: string; catalog: Catalog | undefined; tableName: (id: string) => string | null; canEdit: boolean; onRestore: (f: Flow) => Promise<void> }) {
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
              <span className="text-sm text-muted-foreground">Đang xem phiên bản {one.data.version} (chỉ xem).</span>
              {canEdit && <Button variant="secondary" className="ml-auto" onClick={() => setAsking(true)} data-testid="version-restore">Khôi phục thành bản nháp</Button>}
            </div>
            <FlowViewer key={one.data.id} flow={one.data.flow} catalog={catalog} tableName={tableName} automationId={automationId} />
            {asking && <ConfirmDialog title="Khôi phục thành bản nháp" message={`Bản nháp hiện tại sẽ được thay bằng phiên bản ${one.data.version}. Automation đang chạy không đổi cho tới khi bạn phát hành.`} confirmLabel="Khôi phục" onConfirm={() => { setAsking(false); void onRestore(one.data!.flow); }} onClose={() => setAsking(false)} />}
          </>
        ) : <Skeleton className="h-96" />}
      </div>
    </div>
  );
}

const RUN_LABEL: Record<string, string> = { queued: "Đang xếp hàng", running: "Đang chạy", waiting: "Đang chờ", succeeded: "Xong", failed: "Lỗi", skipped: "Bỏ qua", cancelled: "Đã huỷ" };
const RUN_TONE: Record<string, "ok" | "info" | "warn" | "bad" | "muted"> = { queued: "muted", running: "info", waiting: "warn", succeeded: "ok", failed: "bad", skipped: "muted", cancelled: "muted" };

/** "Lượt chạy": the last runs of this automation. The detail of a run (steps, input and output, run again) is Module 13D. */
export function RunsTab({ automationId }: { automationId: string }) {
  const q = useQuery({ queryKey: [...auKeys.runs, automationId], queryFn: () => apiList<RunBrief>(`/automation-runs${qs({ automation_id: automationId, limit: 30 })}`).then((p) => p.data) });
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Skeleton className="h-40" />;
  if (q.data.length === 0) return <EmptyState title="Chưa có lượt chạy" hint="Lượt chạy xuất hiện khi automation được kích hoạt." />;
  return (
    <ul className="flex flex-col overflow-hidden rounded-card border border-border bg-card" data-testid="runs-tab" aria-label="Lượt chạy gần đây">
      {q.data.map((r) => (
        <li key={r.id} className="flex items-center gap-3 border-b border-border-soft px-4 py-2.5 text-[13px] last:border-b-0">
          <Badge tone={RUN_TONE[r.status] ?? "muted"}>{RUN_LABEL[r.status] ?? r.status}</Badge>
          <span className="text-muted-foreground">{formatWhen(r.created_at)}</span>
        </li>
      ))}
    </ul>
  );
}
