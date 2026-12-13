import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { FilePlus2, Upload, Workflow } from "lucide-react";
import { useRef, useState } from "react";
import type { AutomationKind } from "@soe/shared";
import { Badge } from "@/components/ui/badge";
import { Button, ConfirmDialog, errorMessage, PageTitle } from "@/components/ui/form";
import { FilterCard, FilterDivider, FilterSearch, FilterSpacer } from "@/components/ui/filter-bar";
import { LIST_HEAD_CLS } from "@/components/ui/list-parts";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Switch } from "@/components/ui/switch";
import { notify } from "@/components/ui/toast";
import { RowMenu } from "@/components/ui/v2";
import { api } from "@/lib/api";
import { formatWhen } from "@/lib/format-date";
import { useUrlState } from "@/lib/use-url-state";
import { cn } from "@/lib/utils";
import { AU, auKeys, getAutomation, listAutomations, setStatus, useCatalog, type AutoDetail, type AutoSummary } from "./api";
import { CreateDialog, useTreeRights } from "./create-dialog";
import { Describe, plain } from "./describe";
import { NodeIcon, toneOf } from "./meta";
import { AutomationNav } from "./nav";
import { useTriggerSentences } from "./trigger-sentences";
import { downloadExport, importFile } from "./transfer";

const KIND_LABEL: Record<AutomationKind, string> = { personal: "Cá nhân", tree: "Quản lý Deal" };
const fold = (v: string) => v.normalize("NFC").toLowerCase();
const URL_DEFAULT = { scope: "all", status: "all", q: "" };
const SHOW_SENTENCES = 80;

export function AutomationListPage() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const { admin, tree } = useTreeRights();
  const [url, setUrl] = useUrlState(URL_DEFAULT);
  const [creating, setCreating] = useState(false);
  const [del, setDel] = useState<AutoSummary | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const catalog = useCatalog().data;
  const list = useQuery({ queryKey: auKeys.list("all"), queryFn: () => listAutomations("all") });
  const refresh = () => void qc.invalidateQueries({ queryKey: [AU, "list"] });
  const toggle = useMutation({ mutationFn: (a: AutoSummary) => setStatus(a.id, a.status === "active" ? "paused" : "active"), onSuccess: refresh, onError: (e) => notify.error(errorMessage(e)) });
  const dup = useMutation({ mutationFn: (a: AutoSummary) => api<AutoDetail>("POST", `/automations/${a.id}/duplicate`, {}), onSuccess: (d) => { notify.ok("Đã nhân bản"); void nav({ to: "/automation/$id", params: { id: d.id } }); }, onError: (e) => notify.error(errorMessage(e)) });
  const rm = useMutation({
    mutationFn: async (a: AutoSummary) => api("DELETE", `/automations/${a.id}?version=${(await getAutomation(a.id)).version}`),
    onSuccess: () => { setDel(null); notify.ok("Đã xoá automation"); refresh(); },
    onError: (e) => notify.error(errorMessage(e)),
  });
  const importer = useMutation({
    mutationFn: (f: File) => importFile(f, scope === "tree" && tree && !admin ? "tree" : "personal"),
    onSuccess: (d) => { notify.ok("Đã nhập thành bản nháp"); void nav({ to: "/automation/$id", params: { id: d.id } }); },
    onError: (e) => notify.error(errorMessage(e)),
  });

  const all = list.data ?? [];
  const hasTree = tree || all.some((a) => a.kind === "tree");
  // Scope group (personal / deal tree) only makes sense for a person who sees both kinds; a stale URL value is ignored otherwise.
  const scope = hasTree ? url.scope : "all";
  const needle = fold(url.q.trim());
  const shown = all.filter((a) => (scope === "all" || (scope === "tree" ? a.kind === "tree" : a.kind === "personal")) && (url.status === "all" || a.status === url.status) && (!needle || fold(a.name).includes(needle)));
  const sentences = useTriggerSentences(shown.slice(0, SHOW_SENTENCES), catalog);
  const cnt = (n: number) => (list.data ? n : undefined);
  // The "Loại" column only exists for a person who has automations of a deal tree too (otherwise every row says "Của tôi").
  const showKind = all.some((a) => a.kind === "tree");
  const cols = showKind ? "grid-cols-[minmax(0,1fr)_64px_40px] md:grid-cols-[minmax(0,1fr)_110px_56px_140px_70px_40px]" : "grid-cols-[minmax(0,1fr)_64px_40px] md:grid-cols-[minmax(0,1fr)_56px_140px_70px_40px]";
  const create = (
    <>
      <input ref={file} type="file" accept="application/json,.json" className="sr-only" aria-label="Chọn tệp JSON để nhập" data-testid="import-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) importer.mutate(f); }} />
      <Button variant="secondary" onClick={() => file.current?.click()} loading={importer.isPending} data-testid="auto-import"><Upload size={14} aria-hidden /> Nhập JSON</Button>
      <Button onClick={() => setCreating(true)} data-testid="auto-create"><FilePlus2 size={14} aria-hidden /> Tạo automation</Button>
    </>
  );

  return (
    <div className="flex flex-col gap-4">
      <PageTitle actions={create}>Automation</PageTitle>
      <AutomationNav />
      <FilterCard>
        {hasTree && (
          <>
            <Segmented role="tab" label="Lọc automation" value={scope} onChange={(s) => setUrl({ scope: s })} items={[
              { value: "all", label: "Tất cả", count: cnt(all.length) },
              { value: "personal", label: "Cá nhân", count: cnt(all.filter((a) => a.kind === "personal").length) },
              { value: "tree", label: "Quản lý Deal", count: cnt(all.filter((a) => a.kind === "tree").length) },
            ]} />
            <FilterDivider />
          </>
        )}
        <Segmented role="tab" label="Trạng thái" value={url.status} onChange={(status) => setUrl({ status })} items={[{ value: "all", label: "Mọi trạng thái" }, { value: "active", label: "Đang chạy" }, { value: "paused", label: "Tạm dừng" }, { value: "draft", label: "Nháp" }]} />
        <FilterSpacer />
        <FilterSearch value={url.q} onChange={(q) => setUrl({ q })} placeholder="Tìm automation" label="Tìm automation" />
      </FilterCard>
      {list.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true" aria-label="Đang tải danh sách">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-[60px]" />)}</div>
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : all.length === 0 ? (
        <EmptyState icon={Workflow} title="Chưa có automation nào" cta={{ label: "Tạo automation", onClick: () => setCreating(true), icon: <FilePlus2 size={16} aria-hidden /> }} />
      ) : shown.length === 0 ? (
        <div className="flex items-center gap-3 rounded-card bg-card px-4 py-6 text-sm text-muted-foreground shadow-surface">Không có automation khớp.<Button variant="secondary" onClick={() => setUrl({ scope: "all", status: "all", q: "" })}>Xoá lọc</Button></div>
      ) : (
        <div role="table" aria-label="Danh sách automation" data-testid="automation-list" className="overflow-hidden rounded-card bg-card shadow-surface">
          <div role="row" className={cn(LIST_HEAD_CLS, cols, "max-md:[&>:nth-child(n+4)]:hidden")}>
            <span role="columnheader">Tên</span>{showKind && <span role="columnheader" className="max-md:hidden">Loại</span>}<span role="columnheader">Bật</span><span role="columnheader" className="max-md:hidden">Lần chạy gần nhất</span><span role="columnheader" className="max-md:hidden">Lỗi 24 giờ</span><span />
          </div>
          {shown.map((a) => {
            const failed = a.failed_24h;
            const segs = sentences.segs.get(a.id);
            const type = sentences.type.get(a.id);
            const Tile = toneOf("trigger");
            return (
              <div key={a.id} role="row" data-testid="automation-row" data-status={a.status} className={cn("relative grid items-center gap-3 border-b border-border-soft px-4 py-2.5 last:border-b-0 hover:bg-primary-soft/40", cols)}>
                <div role="cell" className="flex min-w-0 items-center gap-3">
                  <span aria-hidden className={cn("inline-flex size-9 shrink-0 items-center justify-center rounded-[10px]", Tile.tile)}>{type ? <NodeIcon type={type} group="trigger" size={18} /> : <Workflow size={18} />}</span>
                  <Link to="/automation/$id" params={{ id: a.id }} aria-label={`Mở ${a.name}`} className="min-w-0 after:absolute after:inset-0">
                    <span className="block truncate text-[13px] font-semibold">{a.name}</span>
                    <span className="block truncate text-xs text-muted-foreground" title={segs ? plain(segs) : undefined}>{segs ? <Describe segs={segs} /> : a.node_count === 0 ? "Chưa chọn khi nào chạy" : "…"}</span>
                  </Link>
                </div>
                {showKind && <span role="cell" className="max-md:hidden"><Badge tone={a.kind === "tree" ? "info" : "muted"}>{KIND_LABEL[a.kind]}</Badge></span>}
                <span role="cell" className="relative z-10">
                  {a.published_version ? (
                    <Switch checked={a.status === "active"} onChange={() => toggle.mutate(a)} disabled={toggle.isPending} label={<span className="sr-only">{a.status === "active" ? "Đang chạy" : "Tạm dừng"}: {a.name}</span>} testid="row-switch" className="!min-h-0 !py-0 !gap-0" />
                  ) : (
                    <Badge tone="muted">Nháp</Badge>
                  )}
                </span>
                <span role="cell" className="text-xs text-muted-foreground max-md:hidden">{a.last_run_at ? formatWhen(a.last_run_at) : "Chưa chạy"}</span>
                <span role="cell" className={cn("text-xs tabular-nums max-md:hidden", failed > 0 ? "font-semibold text-bad" : "text-muted-foreground")}>{failed}</span>
                <span role="cell" className="relative z-10">
                  <RowMenu label={`Tuỳ chọn cho ${a.name}`} items={[
                    { key: "open", label: "Mở", onClick: () => void nav({ to: "/automation/$id", params: { id: a.id } }) },
                    { key: "dup", label: "Nhân bản", onClick: () => dup.mutate(a) },
                    { key: "export", label: "Xuất JSON", onClick: () => void downloadExport(a.id, a.name).catch((e) => notify.error(errorMessage(e))) },
                    { key: "del", label: "Xoá", danger: true, onClick: () => setDel(a) },
                  ]} />
                </span>
              </div>
            );
          })}
        </div>
      )}
      {creating && <CreateDialog initialKind={scope === "tree" && tree ? "tree" : "personal"} onClose={() => setCreating(false)} />}
      {del && <ConfirmDialog title="Xoá automation" message={`Xoá "${del.name}"? Các lượt chạy cũ vẫn còn trong lịch sử.`} confirmLabel="Xoá" busy={rm.isPending} onConfirm={() => rm.mutate(del)} onClose={() => setDel(null)} />}
    </div>
  );
}
