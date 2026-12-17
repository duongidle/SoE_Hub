import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { CircleAlert, ChevronRight, Clock, PauseCircle, Plus, Upload, Workflow } from "lucide-react";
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
import { Tip } from "@/components/ui/tooltip";
import { notify } from "@/components/ui/toast";
import { RowMenu, SectionTitle } from "@/components/ui/v2";
import { api } from "@/lib/api";
import { formatClock, formatUpcoming, formatWhen } from "@/lib/format-date";
import { useUrlState } from "@/lib/use-url-state";
import { cn } from "@/lib/utils";
import { useConfirmedStatus } from "./confirm-pause";
import { attentionCount, AU, auKeys, getAutomation, listAutomations, setStatus, useAttention, useCatalog, useHealth, useTemplateList, type AutoDetail, type AutoSummary, type TemplateInfo } from "./api";
import { ChainLine, TriggerCell } from "./chain";
import { FailedCard, PausedCard } from "./attention";
import { CreateDialog, useTreeRights } from "./create-dialog";
import { NodeIcon, toneOf } from "./meta";
import { AutomationNav } from "./nav";
import { RUN_LABEL } from "./status";
import { useChains } from "./trigger-sentences";
import { downloadExport, importFile } from "./transfer";

const KIND_LABEL: Record<AutomationKind, string> = { tree: "Quy trình Quản lý Deal", personal: "Của tôi" };
const fold = (v: string) => v.normalize("NFC").toLowerCase();
const URL_DEFAULT = { scope: "all", status: "all", q: "" };
const SHOW_CHAINS = 80;
const STRIP = 20;
/** The one grid of the table: the header and every row use it, so a column is the same width and starts at the same place everywhere (name, trigger, last 20 runs, health, status, menu). */
const COLS = "gap-3 grid-cols-[minmax(0,1fr)_auto_36px] md:gap-6 md:grid-cols-[minmax(0,1fr)_220px_132px_180px_72px_36px]";
/** The group of a template's tile (its colour), from the kind of its trigger. */
const TEMPLATE_GROUP = (type: string | null): string => (type?.startsWith("trigger.deal") ? "deal" : type?.startsWith("trigger.task") || type?.startsWith("trigger.form") ? "workhub" : type?.startsWith("trigger.row") ? "data" : type === "trigger.schedule" || type === "trigger.date_offset" ? "notify" : "trigger");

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
  if (a.status === "paused") return a.paused_reason ? { text: `Tự tạm dừng lúc ${formatClock(a.updated_at)}`, tone: "warn" } : { text: "Đang tạm dừng", tone: "muted" };
  const streak = a.fail_streak;
  if (streak === 1) return { text: "Lượt gần nhất bị lỗi", tone: "bad" };
  if (streak > 1) return { text: `${streak} lượt gần nhất bị lỗi`, tone: "bad" };
  if (a.failed_24h > 0) return { text: `${a.failed_24h} lỗi trong 24 giờ`, tone: "bad" };
  if (a.next_run_at) return { text: `Lần tới ${formatUpcoming(a.next_run_at)}`, tone: "muted" };
  if (a.last_run_at) return { text: `Chạy tốt · ${formatWhen(a.last_run_at)}`, tone: "ok" };
  return { text: "Chưa chạy lần nào", tone: "muted" };
}
/** The "Có lỗi" filter and its count: failing, or stopped by itself. A draft has no health. */
const hasIssue = (a: AutoSummary): boolean => !!a.published_version && ["bad", "warn"].includes(healthOf(a).tone);

function Health({ a, className }: { a: AutoSummary; className?: string }) {
  const h = healthOf(a);
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5 text-xs", h.tone === "bad" ? "font-medium text-bad" : h.tone === "warn" ? "font-medium text-warn" : "text-muted-foreground", className)} data-testid="row-health" data-tone={h.tone}>
      {h.tone === "bad" && <CircleAlert size={13} aria-hidden className="shrink-0" />}
      {h.tone === "warn" && <PauseCircle size={13} aria-hidden className="shrink-0" />}
      {h.tone === "ok" && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-ok-dot" />}
      {h.tone === "muted" && <Clock size={12} aria-hidden className="shrink-0 text-faint" />}
      <span className="truncate">{h.text}</span>
    </span>
  );
}

/** A template as a small tile of "Bắt đầu nhanh từ mẫu": one click makes a draft and opens it. */
function TemplateTile({ t }: { t: TemplateInfo }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const use = useMutation({
    mutationFn: () => api<AutoDetail>("POST", `/automation-templates/${t.key}/use`, {}),
    onSuccess: (d) => { void qc.invalidateQueries({ queryKey: [AU, "list"] }); notify.ok("Đã tạo automation nháp từ mẫu"); void nav({ to: "/automation/$id", params: { id: d.id } }); },
    onError: (e) => notify.error(errorMessage(e)),
  });
  return (
    <li className="contents">
      <button type="button" onClick={() => use.mutate()} disabled={use.isPending} className="flex cursor-pointer items-start gap-3 rounded-card bg-card p-3.5 text-left shadow-surface transition-shadow hover:shadow-surface-hover disabled:opacity-60" data-testid="template-tile">
        <span aria-hidden className={cn("inline-flex size-8 shrink-0 items-center justify-center rounded-[9px]", toneOf(TEMPLATE_GROUP(t.trigger_type)).tile)}><NodeIcon type={t.trigger_type ?? ""} group={TEMPLATE_GROUP(t.trigger_type)} size={16} /></span>
        <span className="min-w-0">
          <span className="block text-sm font-semibold">{t.name}</span>
          <span className="line-clamp-2 block text-xs leading-[18px] text-muted-foreground">{t.description}</span>
        </span>
      </button>
    </li>
  );
}

function QuickStart({ templates }: { templates: TemplateInfo[] }) {
  if (templates.length === 0) return null;
  return (
    <section className="flex flex-col gap-2.5" aria-label="Bắt đầu nhanh từ mẫu" data-testid="list-templates">
      <SectionTitle right={<Link to="/automation/mau" className="ml-auto inline-flex items-center gap-0.5 text-xs font-medium text-primary hover:underline">Xem {templates.length} mẫu <ChevronRight size={14} aria-hidden /></Link>}>Bắt đầu nhanh từ mẫu</SectionTitle>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{templates.slice(0, 3).map((t) => <TemplateTile key={t.key} t={t} />)}</ul>
    </section>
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
  const health = useHealth().data;
  const refresh = () => { void qc.invalidateQueries({ queryKey: [AU, "list"] }); void qc.invalidateQueries({ queryKey: auKeys.health }); };
  const toggle = useMutation({ mutationFn: (a: AutoSummary) => setStatus(a.id, a.status === "active" ? "paused" : "active"), onSuccess: () => { refresh(); void qc.invalidateQueries({ queryKey: auKeys.attention }); }, onError: (e) => notify.error(errorMessage(e)) });
  const confirmStatus = useConfirmedStatus<AutoSummary>((_to, a) => toggle.mutate(a), toggle.isPending);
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
  // The kind filter only makes sense for a person who sees both kinds; a stale URL value is ignored otherwise.
  const scope = hasTree ? url.scope : "all";
  const needle = fold(url.q.trim());
  const shown = all.filter((a) => (scope === "all" || (scope === "tree" ? a.kind === "tree" : a.kind === "personal")) && (url.status === "all" || (url.status === "issue" ? hasIssue(a) : a.status === url.status)) && (!needle || fold(a.name).includes(needle)));
  const chains = useChains(shown.slice(0, SHOW_CHAINS), catalog);
  const cnt = (n: number) => (list.data ? n : undefined);
  const groups = (["tree", "personal"] as const).map((kind) => ({ kind, rows: shown.filter((a) => a.kind === kind) })).filter((g) => g.rows.length > 0);
  const treeOwners = [...new Set(all.filter((a) => a.kind === "tree").map((a) => a.owner_name).filter((x): x is string => !!x))];
  const caption = (kind: AutomationKind) => (kind === "personal" ? "Chạy bằng quyền của bạn, trên dữ liệu của bạn" : `Chạy cho cả cây ${treeOwners.length === 1 ? `của ${treeOwners[0]}` : "deal"}, chỉ Admin và chủ cây sửa được`);
  const need = attentionCount(att.data);
  const create = (
    <>
      <input ref={file} type="file" accept="application/json,.json" className="sr-only" aria-label="Chọn tệp JSON để nhập" data-testid="import-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) importer.mutate(f); }} />
      <Button variant="secondary" onClick={() => file.current?.click()} loading={importer.isPending} data-testid="auto-import"><Upload size={14} aria-hidden /> Nhập JSON</Button>
      <Button onClick={() => setCreating(true)} data-testid="auto-create"><Plus size={14} aria-hidden /> Tạo automation</Button>
    </>
  );

  const row = (a: AutoSummary) => {
    const chain = chains.get(a.id);
    const draft = !a.published_version;
    return (
      <div key={a.id} role="row" data-testid="automation-row" data-status={a.status} className={cn("group relative grid min-h-[68px] items-center border-b border-border-soft px-4 py-2.5 last:border-b-0 hover:bg-primary-soft/40 md:h-[68px]", COLS)}>
        <div role="cell" className="flex min-w-0 items-center gap-3">
          <span aria-hidden className={cn("inline-flex size-9 shrink-0 items-center justify-center rounded-[10px] max-sm:hidden", draft ? "bg-muted text-muted-foreground" : toneOf("trigger").tile)}>{a.trigger ? <NodeIcon type={a.trigger.type} group="trigger" size={18} /> : <Workflow size={18} />}</span>
          <Link to="/automation/$id" params={{ id: a.id }} aria-label={`Mở ${a.name}`} className="flex min-w-0 flex-1 flex-col gap-1 after:absolute after:inset-0">
            <span className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 truncate text-sm font-semibold" title={a.name}>{a.name}</span>
              {a.from_sample && <Badge tone="muted" className="shrink-0" data-testid="row-sample">Mẫu của cây</Badge>}
            </span>
            <ChainLine chain={chain} nodeCount={a.node_count} />
            {draft ? (
              <span className="flex items-center gap-2 text-xs md:hidden"><Badge tone="warn">Nháp</Badge><span className="truncate text-muted-foreground">{draftNote(a)}</span></span>
            ) : <Health a={a} className="md:hidden" />}
          </Link>
        </div>
        <span role="cell" className="min-w-0 max-md:hidden"><TriggerCell type={a.trigger?.type} chain={chain} /></span>
        <span role="cell" className="min-w-0 max-md:hidden">{draft ? <span aria-hidden className="block h-3.5 w-[118px] rounded-[1.5px] bg-muted/60" /> : <RunStrip runs={a.recent_runs} />}</span>
        <span role="cell" className="min-w-0 max-md:hidden">
          {draft ? (
            <span className="flex min-w-0 items-center gap-2 text-xs" title={draftNote(a)}>
              <Badge tone="warn" className="shrink-0">Nháp</Badge>
              <span className="truncate text-muted-foreground" data-testid="row-draft-note">{draftNote(a)}</span>
            </span>
          ) : <Health a={a} />}
        </span>
        <span role="cell" className="relative z-10 flex justify-center">
          {draft ? (
            <Tip label="Phát hành để bật"><span onClick={() => void nav({ to: "/automation/$id", params: { id: a.id } })} className="cursor-pointer"><Switch checked={false} onChange={() => undefined} disabled label={<span className="sr-only">Bật/Tắt {a.name}</span>} testid="row-switch" className="!min-h-0 !items-center !justify-center !gap-0 !py-0" /></span></Tip>
          ) : (
            <Switch checked={a.status === "active"} onChange={(v) => confirmStatus.request(a.name, v ? "active" : "paused", a)} disabled={toggle.isPending} label={<span className="sr-only">Bật/Tắt {a.name}</span>} testid="row-switch" className="!min-h-0 !items-center !justify-center !gap-0 !py-0" />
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
    <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-6 sm:gap-7">
      <PageTitle actions={create}>Automation</PageTitle>
      <AutomationNav />
      <FilterCard>
        {hasTree && (
          <>
            <Segmented role="tab" label="Lọc automation" value={scope} onChange={(s) => setUrl({ scope: s })} items={[
              { value: "all", label: "Tất cả", count: cnt(all.length) },
              { value: "tree", label: "Quy trình Deal", count: cnt(all.filter((a) => a.kind === "tree").length) },
              { value: "personal", label: "Của tôi", count: cnt(all.filter((a) => a.kind === "personal").length) },
            ]} />
            <FilterDivider />
          </>
        )}
        <Segmented role="tab" label="Trạng thái" value={url.status} onChange={(status) => setUrl({ status })} items={[
          { value: "all", label: "Mọi trạng thái" },
          { value: "active", label: "Đang chạy" },
          { value: "issue", label: "Có lỗi", count: cnt(all.filter(hasIssue).length) || undefined, tone: "bad" },
          { value: "draft", label: "Nháp" },
        ]} />
        <FilterSpacer />
        {health && health.runs_24h > 0 && (
          <>
            <span className="shrink-0 text-xs text-muted-foreground max-md:hidden" data-testid="list-health">
              <b className="font-medium text-foreground">{health.runs_24h.toLocaleString("vi-VN")}</b> lượt trong 24 giờ{health.ok_percent != null && <> · <b className="font-medium text-ok">{health.ok_percent}%</b> chạy tốt</>}
            </span>
            <FilterDivider />
          </>
        )}
        <FilterSearch value={url.q} onChange={(q) => setUrl({ q })} placeholder="Tìm automation" label="Tìm automation" />
      </FilterCard>
      {att.data && need > 0 && (
        <section className="flex flex-col gap-2.5" aria-label="Cần bạn xử lý" data-testid="list-attention">
          <SectionTitle count={need}>Cần bạn xử lý</SectionTitle>
          <ul className="grid gap-3 md:grid-cols-2">
            {att.data.groups.map((g) => <FailedCard key={g.key} group={g} />)}
            {att.data.paused.map((a) => <PausedCard key={a.id} a={a} />)}
          </ul>
        </section>
      )}
      {list.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true" aria-label="Đang tải danh sách">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-[64px]" />)}</div>
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : all.length === 0 ? (
        <>
          <EmptyState icon={Workflow} title="Chưa có automation nào" cta={{ label: "Tạo automation", onClick: () => setCreating(true), icon: <Plus size={16} aria-hidden /> }} />
          <QuickStart templates={tpl.data ?? []} />
        </>
      ) : shown.length === 0 ? (
        <div className="flex items-center gap-3 rounded-card bg-card px-4 py-6 text-sm text-muted-foreground shadow-surface">Không có automation khớp.<Button variant="secondary" onClick={() => setUrl({ scope: "all", status: "all", q: "" })}>Xoá lọc</Button></div>
      ) : (
        <div className="flex flex-col gap-6 sm:gap-7" data-testid="automation-list">
          {groups.map((g) => (
            <section key={g.kind} className="flex flex-col gap-2.5" aria-label={KIND_LABEL[g.kind]} data-testid="automation-group" data-kind={g.kind}>
              <div className="flex items-baseline gap-2 px-1">
                <h2 className="text-base font-semibold text-foreground">{KIND_LABEL[g.kind]}</h2>
                <span className="text-xs tabular-nums text-faint">{g.rows.length}</span>
                <span className="text-xs text-muted-foreground">· {caption(g.kind)}</span>
              </div>
              <div role="table" aria-label={`Automation ${KIND_LABEL[g.kind]}`} className="overflow-hidden rounded-card bg-card shadow-surface">
                <div role="row" className={cn(LIST_HEAD_CLS, COLS, "max-md:[&>:nth-child(n+2):nth-child(-n+4)]:hidden")}>
                  <span role="columnheader">Automation làm gì</span><span role="columnheader">Kích hoạt</span><span role="columnheader">20 lượt gần nhất</span><span role="columnheader">Tình hình</span><span role="columnheader" className="justify-self-center">Bật</span><span />
                </div>
                {g.rows.map(row)}
              </div>
            </section>
          ))}
        </div>
      )}
      {all.length > 0 && <QuickStart templates={tpl.data ?? []} />}
      {creating && <CreateDialog initialKind={scope === "tree" && tree ? "tree" : "personal"} onClose={() => setCreating(false)} />}
      {confirmStatus.dialog}
      {del && <ConfirmDialog title="Xoá automation" message={`Xoá "${del.name}"? Các lượt chạy cũ vẫn còn trong lịch sử.`} confirmLabel="Xoá" busy={rm.isPending} onConfirm={() => rm.mutate(del)} onClose={() => setDel(null)} />}
    </div>
  );
}

/** What a draft still needs, in words ("Còn 1 ô chưa điền"); the number is `publish_check`'s, from the server. */
function draftNote(a: AutoSummary): string {
  if (a.node_count === 0) return "Mới tạo, chưa có bước nào";
  if (a.fill_gaps) return `Còn ${a.fill_gaps} ô chưa điền`;
  return "Chưa phát hành";
}
