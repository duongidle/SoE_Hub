import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TopAction } from "@/components/ui/top-action";
import { Link, useNavigate } from "@tanstack/react-router";
import { formatRelative } from "@soe/shared";
import { ArrowLeft, ClipboardCheck, Copy, FilePlus2, FileText, ChevronDown, Globe, LayoutGrid, List, MoreHorizontal, Pin, PinOff, RotateCcw, Star, Table2, Trash2, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, ConfirmDialog, ErrorText, errorMessage, Field, Input, Modal, PageTitle, Select } from "@/components/ui/form";
import { Menu, MenuCheckItem, MenuItem } from "@/components/ui/dropdown";
import { StatStrip, type StatItem } from "@/components/ui/v2";
import { FilterCard, FilterDivider, FilterSearch, FilterSpacer } from "@/components/ui/filter-bar";
import { LIST_HEAD_CLS, useListView } from "@/components/ui/list-parts";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api, apiList } from "@/lib/api";
import { homeKeys, listPins, savePins } from "@/lib/home";
import { cn } from "@/lib/utils";
import { type FormBrief, type FormListStats, formKeys, listForms } from "./model";

export const STATUS_LABEL: Record<string, string> = { draft: "Nháp", open: "Đang nhận", paused: "Tạm dừng", closed: "Đã đóng", not_started: "Chưa mở" };
/** Colors by meaning: green = receiving, amber = paused, blue = not open yet, grey = draft or closed. */
export const STATUS_TONE: Record<string, "ok" | "warn" | "info" | "muted"> = { open: "ok", paused: "warn", not_started: "info", draft: "muted", closed: "muted" };
interface Targets { datahub_id: string; datahub_name: string; tables: { id: string; name: string }[] }

/** Create: a new table in a datahub (default), or an existing table. The list is made by the server and has no table a form may not write to. */
function CreateDialog({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const targets = useQuery({ queryKey: formKeys.targets, queryFn: () => api<Targets[]>("GET", "/forms/target-tables") });
  const [name, setName] = useState("");
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [dh, setDh] = useState("");
  const [table, setTable] = useState("");
  const dhId = dh || targets.data?.[0]?.datahub_id || "";
  const allTables = (targets.data ?? []).flatMap((d) => d.tables.map((t) => ({ ...t, dh: d.datahub_name })));
  const tableId = table || allTables[0]?.id || "";
  const m = useMutation({
    mutationFn: () => api<FormBrief>("POST", "/forms", { name: name.trim(), ...(mode === "new" ? { datahub_id: dhId } : { table_id: tableId }) }),
    onSuccess: (f) => { onClose(); void nav({ to: "/form/$id", params: { id: f.id } }); },
  });
  const ready = name.trim() && (mode === "new" ? dhId : tableId);
  return (
    <Modal title="Tạo form" open onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (ready) m.mutate(); }}>
        <Field label="Tên form" required><Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} data-testid="form-name" autoFocus /></Field>
        <Field label="Phản hồi ghi vào">
          <Select value={mode} onChange={(e) => setMode(e.target.value as "new" | "existing")} data-testid="form-target-mode">
            <option value="new">Bảng mới trong datahub</option>
            <option value="existing" disabled={allTables.length === 0}>Bảng có sẵn</option>
          </Select>
        </Field>
        {mode === "new" ? (
          <Field label="Datahub" hint="Bảng mới lấy tên của form.">
            <Select value={dhId} onChange={(e) => setDh(e.target.value)} data-testid="form-target-datahub">{(targets.data ?? []).map((d) => <option key={d.datahub_id} value={d.datahub_id}>{d.datahub_name}</option>)}</Select>
          </Field>
        ) : (
          <Field label="Bảng"><Select value={tableId} onChange={(e) => setTable(e.target.value)}>{allTables.map((t) => <option key={t.id} value={t.id}>{t.dh} / {t.name}</option>)}</Select></Field>
        )}
        {targets.data?.length === 0 && <p className="text-sm text-muted-foreground">Bạn chưa có datahub nào. Tạo datahub ở mục Datahub trước.</p>}
        <ErrorText error={m.error ?? targets.error} />
        <div><Button type="submit" loading={m.isPending} disabled={!ready} data-testid="form-create-submit">Tạo form</Button></div>
      </form>
    </Modal>
  );
}

const fold = (v: string) => v.normalize("NFC").toLowerCase();

type Tab = "all" | "open" | "draft" | "closed" | "pinned";

/** Forms other people shared the editing of with me (the list above has only my own). */
function SharedWithMe() {
  const q = useQuery({ queryKey: ["forms", "shared-with-me"], queryFn: async () => (await apiList<{ id: string; name: string; kind: "form" | "game"; owner_name: string }>("/forms/shared-with-me")).data });
  const items = (q.data ?? []).filter((x) => x.kind === "form");
  if (items.length === 0) return null;
  return (
    <section className="flex flex-col gap-2" aria-label="Form được chia sẻ" data-testid="form-shared">
      <h2 className="text-base font-semibold">Được chia sẻ với tôi</h2>
      <ul className="flex flex-col divide-y divide-border-soft overflow-hidden rounded-card bg-card shadow-surface">
        {items.map((f) => (
          <li key={f.id}><Link to="/form/$id" params={{ id: f.id }} className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-muted/40"><span className="min-w-0 flex-1 truncate font-medium">{f.name}</span><span className="shrink-0 text-xs text-muted-foreground">Chủ: {f.owner_name}</span></Link></li>
        ))}
      </ul>
    </section>
  );
}

/** Icon and soft colour by kind of form (quiz, public, the rest). */
const KIND_ICON = {
  quiz: { Icon: ClipboardCheck as LucideIcon, tone: "bg-ai-bg text-ai" },
  public: { Icon: Globe as LucideIcon, tone: "bg-ok-bg text-ok" },
  other: { Icon: FileText as LucideIcon, tone: "bg-primary-soft text-primary" },
};
function FormIcon({ f, box = "size-9", size = 18 }: { f: FormBrief; box?: string; size?: number }) {
  const k = KIND_ICON[f.is_quiz ? "quiz" : f.access === "public" ? "public" : "other"];
  return (
    <span aria-hidden className={cn("flex shrink-0 items-center justify-center rounded-lg", k.tone, box)}>
      <k.Icon size={size} />
    </span>
  );
}

const latest = (f: FormBrief) => (f.last_response_at ? `Mới nhất ${formatRelative(f.last_response_at)}` : "Chưa có phản hồi");
const num = (n: number) => n.toLocaleString("vi-VN", { maximumFractionDigits: 1 });
/** The line under the name: where the answers go, or that it is a quiz with its average score. */
const subline = (f: FormBrief) => (f.is_quiz ? (f.avg_score !== null && f.avg_score_max ? `Bài kiểm tra · điểm TB ${num(f.avg_score)}/${num(f.avg_score_max)}` : "Bài kiểm tra") : f.table_name ? `Lưu vào bảng ${f.table_name}` : null);
/** The count at the foot of a card: "7 phản hồi, 4 chờ chấm". */
const countText = (f: FormBrief) => `${f.response_count} phản hồi${f.pending_grade ? `, ${f.pending_grade} chờ chấm` : ""}`;

type Sort = "updated" | "latest" | "most";
const SORT_LABEL: Record<Sort, string> = { updated: "Mới cập nhật", latest: "Phản hồi mới nhất", most: "Nhiều phản hồi nhất" };
const sortForms = (list: FormBrief[], s: Sort) => (s === "updated" ? list : [...list].sort((a, b) => (s === "most" ? b.response_count - a.response_count : (b.last_response_at ?? "").localeCompare(a.last_response_at ?? ""))));

/** The figures on top, only read from the server (`stats` of `form.form.list`, over all forms). Chờ chấm only exists with a quiz form (without one it is replaced by Bản nháp and Tổng phản hồi). */
function FormStats({ stats, total }: { stats: FormListStats; total: number }) {
  const items: StatItem[] = [
    { label: "Đang nhận", value: stats.open, sub: `trên ${total} form`, testid: "form-stat-open" },
    { label: "Phản hồi 7 ngày", value: stats.responses_7d, testid: "form-stat-week" },
  ];
  if (stats.quiz_forms > 0) {
    items.push(
      { label: "Chờ chấm", value: stats.pending_grade, sub: `${stats.quiz_forms} bài kiểm tra`, testid: "form-stat-pending" },
    );
  } else {
    items.push(
      { label: "Bản nháp", value: stats.drafts, testid: "form-stat-draft" },
      { label: "Tổng phản hồi", value: stats.responses_total, testid: "form-stat-total" },
    );
  }
  return <StatStrip label="Số liệu form" items={items} testid="form-stats" />;
}

interface Actions {
  pinned: boolean;
  onPin: () => void;
  onClone: () => void;
  onDelete: () => void;
}

/** The "•••" menu of a form: the response table, clone, pin, trash. */
function FormMenu({ f, pinned, onPin, onClone, onDelete }: Actions & { f: FormBrief }) {
  const nav = useNavigate();
  return (
    <Menu trigger={<Button variant="ghost" aria-label={`Tuỳ chọn cho ${f.name}`} className="!px-2"><MoreHorizontal size={20} aria-hidden /></Button>}>
      {f.table_id && f.datahub_id && (
        <MenuItem data-testid="open-responses" onSelect={() => void nav({ to: "/datahub/bang/$tableId", params: { tableId: f.table_id! } })}><Table2 size={16} aria-hidden /> Mở bảng phản hồi</MenuItem>
      )}
      <MenuItem onSelect={onClone}><Copy size={16} aria-hidden /> Nhân bản</MenuItem>
      <MenuItem onSelect={onPin}>{pinned ? <PinOff size={16} aria-hidden /> : <Pin size={16} aria-hidden />} {pinned ? "Bỏ ghim" : "Ghim"}</MenuItem>
      <MenuItem danger onSelect={onDelete}><Trash2 size={16} aria-hidden /> Chuyển vào thùng rác</MenuItem>
    </Menu>
  );
}

function FormCard({ f, ...a }: Actions & { f: FormBrief }) {
  return (
    <div data-testid="form-row" className="relative flex h-full flex-col gap-3 rounded-card bg-card p-4 shadow-surface transition-shadow duration-150 hover:shadow-surface-hover">
      <Link to="/form/$id" params={{ id: f.id }} className="flex min-w-0 flex-1 items-start gap-3 rounded-lg after:absolute after:inset-0 after:rounded-card" aria-label={`Mở form ${f.name}`}>
        <FormIcon f={f} />
        <span className="min-w-0 flex-1 pr-8">
          <span className="block text-base font-semibold leading-snug [overflow-wrap:anywhere]">
            {f.name}
            {a.pinned && <Star size={12} aria-hidden className="ml-1.5 inline fill-warn text-warn" />}
          </span>
          {subline(f) && <span className="mt-0.5 block truncate text-xs text-muted-foreground">{subline(f)}</span>}
        </span>
      </Link>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-muted-foreground">
        <Badge tone={STATUS_TONE[f.state]}>{STATUS_LABEL[f.state] ?? f.state}</Badge>
        {f.has_unpublished && f.published_version > 0 && <Badge tone="warn">Có thay đổi chưa xuất bản</Badge>}
        <span className="num ml-auto whitespace-nowrap" title={latest(f)}>{countText(f)}</span>
      </div>
      <div className="absolute right-2 top-2 z-10"><FormMenu f={f} {...a} /></div>
    </div>
  );
}

/** List mode: one compact row per form (name, state, responses, table, latest). In the trash the menu is a "Khôi phục" button. */
function FormTable({ items, actions, restore }: { items: FormBrief[]; actions?: (f: FormBrief) => Actions; restore?: (f: FormBrief) => void }) {
  const cols = "grid-cols-[minmax(0,1fr)_88px_40px] md:grid-cols-[minmax(0,1fr)_110px_80px_minmax(0,160px)_150px_40px]";
  return (
    <div role="table" aria-label="Danh sách form" className="overflow-hidden rounded-card bg-card shadow-surface">
      <div role="row" className={cn(LIST_HEAD_CLS, cols)}>
        <span role="columnheader">Form</span>
        <span role="columnheader">Trạng thái</span>
        <span role="columnheader" className="text-right max-md:hidden">Phản hồi</span>
        <span role="columnheader" className="max-md:hidden">Bảng</span>
        <span role="columnheader" className="max-md:hidden">Mới nhất</span>
        <span role="columnheader" aria-hidden />
      </div>
      {items.map((f) => {
        const a = actions?.(f);
        return (
          <div key={f.id} role="row" data-testid="form-row" className={cn("relative grid min-h-[52px] items-center gap-3 border-b border-border-soft px-4 py-2 last:border-b-0 hover:bg-muted/40", cols)}>
            {restore ? (
              <span className="flex min-w-0 items-center gap-3"><FormIcon f={f} box="size-8" size={16} /><span className="min-w-0 truncate text-sm font-semibold">{f.name}</span></span>
            ) : (
              <Link to="/form/$id" params={{ id: f.id }} aria-label={`Mở form ${f.name}`} className="flex min-w-0 items-center gap-3 after:absolute after:inset-0">
                <FormIcon f={f} box="size-8" size={16} />
                <span className="min-w-0 truncate text-sm font-semibold">
                  {f.name}
                  {a?.pinned && <Star size={12} aria-hidden className="ml-1.5 inline fill-warn text-warn" />}
                </span>
              </Link>
            )}
            <span role="cell" className="max-md:min-w-0 max-md:overflow-hidden"><Badge tone={STATUS_TONE[f.state]}>{STATUS_LABEL[f.state] ?? f.state}</Badge></span>
            <span role="cell" className="text-right text-sm tabular-nums max-md:hidden">{f.response_count}</span>
            <span role="cell" className="truncate text-sm max-md:hidden">{f.table_name ?? "—"}</span>
            <span role="cell" className="truncate text-xs text-muted-foreground max-md:hidden">{f.last_response_at ? formatRelative(f.last_response_at) : "—"}</span>
            <span role="cell" className="relative z-10 flex justify-end">
              {restore ? <Button variant="secondary" onClick={() => restore(f)} aria-label={`Khôi phục ${f.name}`}><RotateCcw size={16} aria-hidden /></Button> : a && <FormMenu f={f} {...a} />}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function FormListPage() {
  const qc = useQueryClient();
  const [mode, setMode] = useState<"live" | "trash">("live");
  const [tab, setTab] = useState<Tab>("all");
  const [search, setSearch] = useState("");
  const [view, setView] = useListView("soe.form.list-view");
  const [sort, setSort] = useState<Sort>("updated");
  const trashQ = useQuery({ queryKey: formKeys.list(true), queryFn: () => listForms(true) });
  const trashN = trashQ.data?.items.length ?? 0;
  const [creating, setCreating] = useState(false);
  const [del, setDel] = useState<FormBrief | null>(null);
  const q = useQuery({ queryKey: formKeys.list(mode === "trash"), queryFn: () => listForms(mode === "trash") });
  const liveQ = useQuery({ queryKey: formKeys.list(false), queryFn: () => listForms(false) });
  const pinsQ = useQuery({ queryKey: homeKeys.formPins, queryFn: () => listPins("form.pins") });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["forms"] });
  const nav = useNavigate();
  const clone = useMutation({
    mutationFn: (f: FormBrief) => api<{ form_id: string; source_issues?: { source_id: string; reason?: string }[] }>("POST", `/forms/${f.id}/clone`, {}),
    onSuccess: (r) => {
      notify.ok("Đã nhân bản form");
      refresh();
      const first = r.source_issues?.[0];
      if (first) { notify.info(first.reason === "key_needed" ? "Nhập lại key cho nguồn dữ liệu." : "Chọn lại bảng cho nguồn dữ liệu."); void nav({ to: "/form/$id", params: { id: r.form_id }, search: { nguon: first.source_id } as never }); }
    },
  });
  const rm = useMutation({ mutationFn: (f: FormBrief) => api("DELETE", `/forms/${f.id}`), onSuccess: () => { setDel(null); notify.ok("Đã chuyển vào thùng rác"); refresh(); } });
  const restore = useMutation({ mutationFn: (f: FormBrief) => api("POST", `/forms/${f.id}/restore`, {}), onSuccess: () => { notify.ok("Đã khôi phục form"); refresh(); } });

  const all = liveQ.data?.items ?? [];
  const pinned = new Set(pinsQ.data ?? []);
  const togglePin = useMutation({
    mutationFn: (f: FormBrief) => {
      // Only ids still in the list are kept: a pin of a form that is gone is dropped on the next save.
      const keep = (pinsQ.data ?? []).filter((id) => id !== f.id && all.some((x) => x.id === id));
      return savePins(pinned.has(f.id) ? keep : [...keep, f.id], "form.pins");
    },
    onSuccess: (r) => qc.setQueryData(homeKeys.formPins, r.value),
    onError: (e) => notify.error(errorMessage(e)),
  });
  const actions = (f: FormBrief): Actions => ({ pinned: pinned.has(f.id), onPin: () => togglePin.mutate(f), onClone: () => clone.mutate(f), onDelete: () => setDel(f) });

  const open = all.filter((f) => f.state === "open");
  const drafts = all.filter((f) => f.state === "draft");
  const closed = all.filter((f) => f.state === "closed");
  const starred = all.filter((f) => pinned.has(f.id));
  const byTab = tab === "open" ? open : tab === "draft" ? drafts : tab === "closed" ? closed : tab === "pinned" ? starred : all;
  const needle = fold(search.trim());
  const shown = sortForms(needle ? byTab.filter((f) => fold(f.name).includes(needle) || fold(f.table_name ?? "").includes(needle)) : byTab, sort);
  const trash = mode === "trash";
  const cnt = (n: number) => (liveQ.data ? n : undefined);

  return (
    <div className="flex flex-col gap-6">
      <PageTitle actions={<><TopAction op="trash" label={`Thùng rác${trashN ? `, ${trashN} form` : ""}`} hint="Thùng rác" pressed={trash} onClick={() => setMode(trash ? "live" : "trash")} testid="form-trash" badge={trashN > 0 ? <span className="num absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-bad px-1 text-center text-xs font-semibold leading-4 text-card">{trashN}</span> : null} /><Button onClick={() => setCreating(true)} data-testid="new-form"><FilePlus2 size={14} aria-hidden />Tạo form</Button></>}>Dynamic Form</PageTitle>
      <ErrorText error={clone.error ?? rm.error ?? restore.error} />
      {trash ? (
        <section className="flex flex-col gap-4">
          <div className="flex items-center gap-2" data-testid="form-trash-head">
            <Button variant="ghost" onClick={() => setMode("live")}><ArrowLeft size={16} aria-hidden /> Quay lại</Button>
            <h2 className="text-base font-semibold">Thùng rác</h2>
          </div>
          {q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : q.data?.items.length === 0 ? <EmptyState title="Thùng rác trống" /> : q.data ? <FormTable items={q.data.items} restore={(f) => restore.mutate(f)} /> : null}
        </section>
      ) : (
        <>
          {all.length > 0 && <FormStats stats={liveQ.data!.stats} total={all.length} />}
          <section className="flex flex-col gap-4">
            <FilterCard>
              <Segmented role="tab" label="Lọc form" value={tab} onChange={setTab} items={[
                { value: "all", label: "Tất cả", count: cnt(all.length) },
                { value: "open", label: "Đang nhận", count: cnt(open.length) },
                { value: "draft", label: "Nháp", count: cnt(drafts.length) },
                { value: "closed", label: "Đã đóng", count: cnt(closed.length) },
                { value: "pinned", label: "Đã ghim", icon: Star, iconClassName: "fill-warn text-warn" },
              ]} />
              <FilterDivider />
              <Segmented role="nav" label="Chấm bài" value={null} items={[{ value: "grade", label: "Chấm bài", icon: ClipboardCheck, count: liveQ.data?.stats.pending_grade || undefined, tone: "warn", link: { to: "/form/cham-bai" } }]} />
              <FilterSpacer />
              <FilterSearch value={search} onChange={setSearch} placeholder="Tìm form hoặc tên bảng…" label="Tìm form hoặc tên bảng" />
              <Menu trigger={<Button variant="ghost" className="shrink-0 !gap-1.5 !px-2" aria-label={`Sắp xếp: ${SORT_LABEL[sort]}`}><span className="font-normal text-muted-foreground">Sắp xếp</span> <span className="font-semibold">{SORT_LABEL[sort]}</span> <ChevronDown size={14} aria-hidden className="text-muted-foreground" /></Button>}>
                {(Object.keys(SORT_LABEL) as Sort[]).map((k) => <MenuCheckItem key={k} checked={sort === k} onSelect={() => setSort(k)}>{SORT_LABEL[k]}</MenuCheckItem>)}
              </Menu>
              <Segmented role="pressed" label="Kiểu xem" value={view} onChange={setView} items={[
                { value: "grid", icon: LayoutGrid, ariaLabel: "Lưới", title: "Lưới" },
                { value: "list", icon: List, ariaLabel: "Danh sách", title: "Danh sách" },
              ]} />
            </FilterCard>
            {liveQ.isLoading ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true" aria-label="Đang tải danh sách form">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-28" />)}</div>
            ) : liveQ.error ? (
              <ErrorState error={liveQ.error} onRetry={() => void liveQ.refetch()} />
            ) : all.length === 0 ? (
              <EmptyState title="Chưa có form nào" hint="Tạo form đầu tiên để thu phản hồi vào một bảng Datahub." cta={{ label: "Tạo form", onClick: () => setCreating(true), icon: <FilePlus2 size={16} aria-hidden /> }} />
            ) : shown.length === 0 ? (
              <div className="flex items-center gap-3 rounded-card bg-card px-4 py-6 text-sm text-muted-foreground shadow-surface">
                Không có form khớp
                <Button variant="secondary" onClick={() => { setSearch(""); setTab("all"); }}>Xoá lọc</Button>
              </div>
            ) : view === "list" ? (
              <FormTable items={shown} actions={actions} />
            ) : (
              <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3" data-testid="form-list">
                {shown.map((f) => <li key={f.id}><FormCard f={f} {...actions(f)} /></li>)}
              </ul>
            )}
          </section>
          <SharedWithMe />
        </>
      )}
      {creating && <CreateDialog onClose={() => setCreating(false)} />}
      {del && <ConfirmDialog title="Xoá form" message={`Chuyển "${del.name}" vào thùng rác? Phản hồi vẫn giữ trong bảng.`} confirmLabel="Xoá" busy={rm.isPending} onConfirm={() => rm.mutate(del)} onClose={() => setDel(null)} />}
    </div>
  );
}
