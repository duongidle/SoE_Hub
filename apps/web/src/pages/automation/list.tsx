import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TopAction } from "@/components/ui/top-action";
import { Link, useNavigate } from "@tanstack/react-router";
import { CircleAlert, Clock, FilePlus2, PauseCircle, Workflow } from "lucide-react";
import { useRef, useState } from "react";
import type { AutomationKind, RunStatus } from "@soe/shared";
import { Badge } from "@/components/ui/badge";
import { Button, ConfirmDialog, errorMessage, PageTitle } from "@/components/ui/form";
import { FilterCard, FilterDivider, FilterSearch, FilterSpacer } from "@/components/ui/filter-bar";
import { LIST_HEAD_CLS } from "@/components/ui/list-parts";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Switch } from "@/components/ui/switch";
import { notify } from "@/components/ui/toast";
import { RowMenu, SectionTitle } from "@/components/ui/v2";
import { api } from "@/lib/api";
import { formatWhen } from "@/lib/format-date";
import { useUrlState } from "@/lib/use-url-state";
import { cn } from "@/lib/utils";
import { attentionCount, AU, auKeys, getAutomation, listAutomations, setStatus, useAttention, useCatalog, useTemplateList, type AutoDetail, type AutoSummary } from "./api";
import { FailedCard, PausedCard } from "./attention";
import { CreateDialog, useTreeRights } from "./create-dialog";
import { Describe, plain } from "./describe";
import { NodeIcon, toneOf } from "./meta";
import { AutomationNav } from "./nav";
import { RUN_LABEL } from "./status";
import { TemplateCard } from "./templates";
import { useTriggerSentences } from "./trigger-sentences";
import { downloadExport, importFile } from "./transfer";

const KIND_LABEL: Record<AutomationKind, string> = { personal: "Cá nhân", tree: "Quản lý Deal" };
const KIND_CAPTION: Record<AutomationKind, string> = { tree: "chạy cho cả cây deal bạn quản lý", personal: "chỉ chạy cho bạn" };
const fold = (v: string) => v.normalize("NFC").toLowerCase();
const URL_DEFAULT = { scope: "all", status: "all", q: "" };
const SHOW_SENTENCES = 80;
const STRIP = 20;
const COLS = "grid-cols-[minmax(0,1fr)_auto_36px] md:grid-cols-[minmax(0,1fr)_116px_180px_124px_36px]";

type Tone = "ok" | "bad" | "warn" | "muted";
const DOT: Record<string, string> = { succeeded: "bg-ok-dot/70", failed: "bg-bad-dot", skipped: "bg-gray-dot/40", cancelled: "bg-gray-dot/40", queued: "bg-primary/50", running: "bg-primary/50", waiting: "bg-warn-dot" };

/** The last 20 runs as small bars, oldest left; an empty slot is grey, so a new automation reads as new rather than as broken. */
function RunStrip({ runs }: { runs: RunStatus[] }) {
  const last = runs.slice(-STRIP);
  const bad = last.filter((r) => r === "failed").length;
  const ok = last.filter((r) => r === "succeeded").length;
  return (
    <span className="flex items-end gap-[2px]" role="img" aria-label={last.length ? `${last.length} lượt gần nhất: ${ok} xong, ${bad} lỗi` : "Chưa có lượt chạy"} data-testid="run-strip">
      {Array.from({ length: STRIP - last.length }, (_, i) => <span key={`p${i}`} aria-hidden className="h-3.5 w-[4px] rounded-[1.5px] bg-muted" />)}
      {last.map((r, i) => <span key={i} aria-hidden title={RUN_LABEL[r] ?? r} className={cn("h-3.5 w-[4px] rounded-[1.5px]", DOT[r] ?? "bg-muted")} />)}
    </span>
  );
}

/** How an automation is doing, in one short sentence a person reads at a glance; every number comes from the server (no counting here). */
export function healthOf(a: AutoSummary): { text: string; tone: Tone } {
  if (a.status === "paused") return a.paused_reason ? { text: `Tự tạm dừng · ${formatWhen(a.updated_at)}`, tone: "warn" } : { text: "Đang tạm dừng", tone: "muted" };
  const streak = a.fail_streak;
  if (streak === 1) return { text: "Lượt gần nhất bị lỗi", tone: "bad" };
  if (streak > 1) return { text: `${streak} lượt gần nhất bị lỗi`, tone: "bad" };
  if (a.failed_24h > 0) return { text: `${a.failed_24h} lỗi trong 24 giờ`, tone: "bad" };
  if (a.last_run_at) return { text: `Chạy tốt · ${formatWhen(a.last_run_at)}`, tone: "ok" };
  return { text: "Chưa chạy lần nào", tone: "muted" };
}

function Health({ a }: { a: AutoSummary }) {
  const h = healthOf(a);
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5 text-xs", h.tone === "bad" ? "font-medium text-bad" : h.tone === "warn" ? "font-medium text-warn" : "text-muted-foreground")} data-testid="row-health" data-tone={h.tone}>
      {h.tone === "bad" && <CircleAlert size={13} aria-hidden className="shrink-0" />}
      {h.tone === "warn" && <PauseCircle size={13} aria-hidden className="shrink-0" />}
      {h.tone === "ok" && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-ok-dot" />}
      {h.tone === "muted" && <Clock size={12} aria-hidden className="shrink-0 text-faint" />}
      <span className="truncate">{h.text}</span>
    </span>
  );
}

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
  const att = useAttention();
  const tpl = useTemplateList();
  const refresh = () => void qc.invalidateQueries({ queryKey: [AU, "list"] });
  const toggle = useMutation({ mutationFn: (a: AutoSummary) => setStatus(a.id, a.status === "active" ? "paused" : "active"), onSuccess: () => { refresh(); void qc.invalidateQueries({ queryKey: auKeys.attention }); }, onError: (e) => notify.error(errorMessage(e)) });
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
  // With both kinds on the page, each kind is its own block with its own heading (the old "Loại" column); one kind is one block with no heading.
  const groups: { kind: AutomationKind | null; rows: AutoSummary[] }[] = scope === "all" && all.some((a) => a.kind === "tree") && all.some((a) => a.kind === "personal")
    ? (["tree", "personal"] as const).map((kind) => ({ kind, rows: shown.filter((a) => a.kind === kind) })).filter((g) => g.rows.length > 0)
    : [{ kind: null, rows: shown }];
  const need = attentionCount(att.data);
  const create = (
    <>
      <input ref={file} type="file" accept="application/json,.json" className="sr-only" aria-label="Chọn tệp JSON để nhập" data-testid="import-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) importer.mutate(f); }} />
      <TopAction op="importJson" onClick={() => file.current?.click()} loading={importer.isPending} testid="auto-import" />
      <Button onClick={() => setCreating(true)} data-testid="auto-create"><FilePlus2 size={14} aria-hidden /> Tạo automation</Button>
    </>
  );

  const row = (a: AutoSummary) => {
    const segs = sentences.segs.get(a.id);
    const type = sentences.type.get(a.id);
    const draft = !a.published_version;
    const steps = Math.max(0, a.node_count - 1);
    return (
      <div key={a.id} role="row" data-testid="automation-row" data-status={a.status} className={cn("group relative grid min-h-[64px] items-center gap-4 border-b border-border-soft px-4 py-2.5 last:border-b-0 hover:bg-primary-soft/40", COLS)}>
        <div role="cell" className="flex min-w-0 items-center gap-3">
          <span aria-hidden className={cn("inline-flex size-9 shrink-0 items-center justify-center rounded-[10px]", draft ? "bg-muted text-muted-foreground" : toneOf("trigger").tile)}>{type ? <NodeIcon type={type} group="trigger" size={18} /> : <Workflow size={18} />}</span>
          <Link to="/automation/$id" params={{ id: a.id }} aria-label={`Mở ${a.name}`} className="flex min-w-0 flex-col gap-1 after:absolute after:inset-0">
            <span className="truncate text-[13px] font-semibold">{a.name}</span>
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground" title={segs ? plain(segs) : undefined}>
              <span className="min-w-0 truncate">{segs ? <Describe segs={segs} /> : a.node_count === 0 ? <span className="text-faint">Chưa chọn khi nào chạy</span> : "…"}</span>
              {steps > 0 && <span className="shrink-0 rounded-md bg-muted px-1.5 text-xs font-medium" data-testid="row-steps">{steps} bước</span>}
            </span>
          </Link>
        </div>
        {draft ? (
          <span role="cell" className="flex items-center gap-2 text-xs max-md:hidden md:col-span-2">
            <Badge tone="warn">Nháp</Badge>
            <span className="text-muted-foreground">{a.node_count === 0 ? "Mới tạo, chưa có bước nào" : "Chưa phát hành"}</span>
          </span>
        ) : (
          <>
            <span role="cell" className="max-md:hidden"><RunStrip runs={a.recent_runs} /></span>
            <span role="cell" className="min-w-0 max-md:hidden"><Health a={a} /></span>
          </>
        )}
        <span role="cell" className="relative z-10">
          {draft ? (
            <Button variant="secondary" className="!min-h-7 !px-2.5 text-xs" onClick={() => void nav({ to: "/automation/$id", params: { id: a.id } })} data-testid="row-continue">Tiếp tục dựng</Button>
          ) : (
            <Switch checked={a.status === "active"} onChange={() => toggle.mutate(a)} disabled={toggle.isPending} label={<span className="text-xs font-normal text-muted-foreground"><span className="sr-only">{a.name}: </span>{a.status === "active" ? "Đang chạy" : "Tạm dừng"}</span>} testid="row-switch" className="!min-h-0 !flex-row-reverse !items-center !justify-end !gap-2 !py-0" />
          )}
        </span>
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
  };

  return (
    <div className="flex flex-col gap-5">
      <PageTitle actions={create}>Automation</PageTitle>
      <AutomationNav />
      {att.data && need > 0 && (
        <section className="flex flex-col gap-2.5" aria-label="Cần bạn xử lý" data-testid="list-attention">
          <SectionTitle count={need}>Cần bạn xử lý</SectionTitle>
          <ul className="grid gap-3 md:grid-cols-2">
            {att.data.groups.map((g) => <FailedCard key={g.key} group={g} />)}
            {att.data.paused.map((a) => <PausedCard key={a.id} a={a} />)}
          </ul>
        </section>
      )}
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
        <div className="flex flex-col gap-2" aria-busy="true" aria-label="Đang tải danh sách">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-[64px]" />)}</div>
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : all.length === 0 ? (
        <div className="flex flex-col gap-4">
          <EmptyState icon={Workflow} title="Chưa có automation nào" cta={{ label: "Tạo automation", onClick: () => setCreating(true), icon: <FilePlus2 size={16} aria-hidden /> }} />
          {(tpl.data ?? []).length > 0 && (
            <section className="flex flex-col gap-2.5" aria-label="Bắt đầu nhanh từ mẫu">
              <SectionTitle right={<Link to="/automation/mau" className="text-xs font-medium text-primary hover:underline">Xem tất cả mẫu</Link>}>Bắt đầu nhanh từ mẫu</SectionTitle>
              <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="list-templates">{(tpl.data ?? []).slice(0, 4).map((t) => <TemplateCard key={t.key} t={t} />)}</ul>
            </section>
          )}
        </div>
      ) : shown.length === 0 ? (
        <div className="flex items-center gap-3 rounded-card bg-card px-4 py-6 text-sm text-muted-foreground shadow-surface">Không có automation khớp.<Button variant="secondary" onClick={() => setUrl({ scope: "all", status: "all", q: "" })}>Xoá lọc</Button></div>
      ) : (
        <div className="flex flex-col gap-5" data-testid="automation-list">
          {groups.map((g) => (
            <section key={g.kind ?? "all"} className="flex flex-col gap-2.5" aria-label={g.kind ? KIND_LABEL[g.kind] : "Danh sách automation"} data-testid="automation-group" data-kind={g.kind ?? "all"}>
              {g.kind && (
                <div className="flex items-baseline gap-2 px-1">
                  <h2 className="text-[15px] font-semibold text-foreground">{KIND_LABEL[g.kind]}</h2>
                  <span className="text-xs tabular-nums text-faint">{g.rows.length}</span>
                  <span className="text-xs text-muted-foreground">· {KIND_CAPTION[g.kind]}</span>
                </div>
              )}
              <div role="table" aria-label={g.kind ? `Automation ${KIND_LABEL[g.kind]}` : "Danh sách automation"} className="overflow-hidden rounded-card bg-card shadow-surface">
                <div role="row" className={cn(LIST_HEAD_CLS, COLS, "max-md:[&>:nth-child(2)]:hidden max-md:[&>:nth-child(3)]:hidden")}>
                  <span role="columnheader">Automation làm gì</span><span role="columnheader">20 lượt gần nhất</span><span role="columnheader">Tình hình</span><span role="columnheader">Trạng thái</span><span />
                </div>
                {g.rows.map(row)}
              </div>
            </section>
          ))}
        </div>
      )}
      {creating && <CreateDialog initialKind={scope === "tree" && tree ? "tree" : "personal"} onClose={() => setCreating(false)} />}
      {del && <ConfirmDialog title="Xoá automation" message={`Xoá "${del.name}"? Các lượt chạy cũ vẫn còn trong lịch sử.`} confirmLabel="Xoá" busy={rm.isPending} onConfirm={() => rm.mutate(del)} onClose={() => setDel(null)} />}
    </div>
  );
}
