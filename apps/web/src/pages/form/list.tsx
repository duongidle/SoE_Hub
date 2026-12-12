import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { formatRelative } from "@soe/shared";
import { ArrowDownUp, ArrowLeft, ClipboardCheck, ClipboardList, Copy, FilePlus2, FileText, Globe, LayoutGrid, List, MoreHorizontal, Pin, PinOff, RotateCcw, Star, Table2, Trash2, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClass, ConfirmDialog, ErrorText, errorMessage, Field, Input, Modal, PageTitle, Select } from "@/components/ui/form";
import { Menu, MenuCheckItem, MenuItem } from "@/components/ui/dropdown";
import { StatStrip, type StatItem } from "@/components/ui/v2";
import { FilterCard, FilterDivider, FilterSearch } from "@/components/ui/filter-bar";
import { LIST_HEAD_CLS, SectionTitle, useListView } from "@/components/ui/list-parts";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { Tip } from "@/components/ui/tooltip";
import { api } from "@/lib/api";
import { homeKeys, listPins, savePins, useRecent } from "@/lib/home";
import { cn } from "@/lib/utils";
import { can, useMe } from "@/lib/session";
import { type FormBrief, formKeys, listForms } from "./model";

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

const linkBtn = buttonClass({ variant: "secondary" });
const fold = (v: string) => v.normalize("NFC").toLowerCase();

type Tab = "all" | "open" | "draft" | "closed" | "pinned";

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

/** The four figures on top. Đang nhận and Phản hồi 7 ngày count every form; Chờ chấm and Điểm TB only exist with a quiz form (without one they are replaced by Bản nháp and Tổng phản hồi). */
function FormStats({ all }: { all: FormBrief[] }) {
  const open = all.filter((f) => f.state === "open").length;
  const week = all.reduce((n, f) => n + f.responses_7d, 0);
  const quizzes = all.filter((f) => f.is_quiz);
  const items: StatItem[] = [
    { label: "Đang nhận", value: open, sub: `trên ${all.length} form`, testid: "form-stat-open" },
    { label: "Phản hồi 7 ngày", value: week, testid: "form-stat-week" },
  ];
  if (quizzes.length > 0) {
    const pending = quizzes.reduce((n, f) => n + (f.pending_grade ?? 0), 0);
    // One quiz: its own average and scale. Several: the mean of their averages on a 100 scale (each form keeps its own scale).
    const scored = quizzes.filter((f) => f.avg_score !== null && f.avg_score_max);
    const avg = scored.length === 1 ? { v: scored[0]!.avg_score!, max: scored[0]!.avg_score_max! } : scored.length > 1 ? { v: scored.reduce((n, f) => n + (f.avg_score! / f.avg_score_max!) * 100, 0) / scored.length, max: 100 } : null;
    items.push(
      { label: "Chờ chấm", value: pending, sub: `${quizzes.length} bài kiểm tra`, testid: "form-stat-pending" },
      { label: "Điểm trung bình", value: avg ? <>{num(avg.v)}<span className="ml-0.5 text-sm font-medium text-muted-foreground">/{num(avg.max)}</span></> : "—", sub: scored.length > 1 ? "trung bình các bài, thang 100" : undefined, testid: "form-stat-avg" },
    );
  } else {
    items.push(
      { label: "Bản nháp", value: all.filter((f) => f.state === "draft").length, testid: "form-stat-draft" },
      { label: "Tổng phản hồi", value: all.reduce((n, f) => n + f.response_count, 0), testid: "form-stat-total" },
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
    <div data-testid="form-row" className="relative flex h-full flex-col gap-3 rounded-card border border-border bg-card p-4 shadow-card transition-[border-color,box-shadow] duration-150 hover:border-primary-border hover:shadow-md">
      <Link to="/form/$id" params={{ id: f.id }} className="flex min-w-0 flex-1 items-start gap-3 rounded-lg after:absolute after:inset-0 after:rounded-card" aria-label={`Mở form ${f.name}`}>
        <FormIcon f={f} />
        <span className="min-w-0 flex-1 pr-8">
          <span className="block text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]">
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
    <div role="table" aria-label="Danh sách form" className="overflow-hidden rounded-card border border-border bg-card shadow-card">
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
              <span className="flex min-w-0 items-center gap-3"><FormIcon f={f} box="size-8" size={16} /><span className="min-w-0 truncate text-[13px] font-semibold">{f.name}</span></span>
            ) : (
              <Link to="/form/$id" params={{ id: f.id }} aria-label={`Mở form ${f.name}`} className="flex min-w-0 items-center gap-3 after:absolute after:inset-0">
                <FormIcon f={f} box="size-8" size={16} />
                <span className="min-w-0 truncate text-[13px] font-semibold">
                  {f.name}
                  {a?.pinned && <Star size={12} aria-hidden className="ml-1.5 inline fill-warn text-warn" />}
                </span>
              </Link>
            )}
            <span role="cell" className="max-md:min-w-0 max-md:overflow-hidden"><Badge tone={STATUS_TONE[f.state]}>{STATUS_LABEL[f.state] ?? f.state}</Badge></span>
            <span role="cell" className="text-right text-[13px] tabular-nums max-md:hidden">{f.response_count}</span>
            <span role="cell" className="truncate text-[13px] max-md:hidden">{f.table_name ?? "—"}</span>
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
  const me = useMe().data;
  const [mode, setMode] = useState<"live" | "trash">("live");
  const [tab, setTab] = useState<Tab>("all");
  const [search, setSearch] = useState("");
  const [view, setView] = useListView("soe.form.list-view");
  const [sort, setSort] = useState<Sort>("updated");
  const trashQ = useQuery({ queryKey: formKeys.list(true), queryFn: () => listForms(true) });
  const trashN = trashQ.data?.length ?? 0;
  const [creating, setCreating] = useState(false);
  const [del, setDel] = useState<FormBrief | null>(null);
  const q = useQuery({ queryKey: formKeys.list(mode === "trash"), queryFn: () => listForms(mode === "trash") });
  const liveQ = useQuery({ queryKey: formKeys.list(false), queryFn: () => listForms(false) });
  const pinsQ = useQuery({ queryKey: homeKeys.formPins, queryFn: () => listPins("form.pins") });
  const recentQ = useRecent();
  const refresh = () => void qc.invalidateQueries({ queryKey: ["forms"] });
  const clone = useMutation({ mutationFn: (f: FormBrief) => api("POST", `/forms/${f.id}/clone`, {}), onSuccess: () => { notify.ok("Đã nhân bản form"); refresh(); } });
  const rm = useMutation({ mutationFn: (f: FormBrief) => api("DELETE", `/forms/${f.id}`), onSuccess: () => { setDel(null); notify.ok("Đã chuyển vào thùng rác"); refresh(); } });
  const restore = useMutation({ mutationFn: (f: FormBrief) => api("POST", `/forms/${f.id}/restore`, {}), onSuccess: () => { notify.ok("Đã khôi phục form"); refresh(); } });

  const all = liveQ.data ?? [];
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
  const quick = (recentQ.data ?? [])
    .filter((r) => r.type === "form")
    .flatMap((r) => { const f = all.find((x) => x.id === r.id); return f ? [f] : []; })
    .slice(0, 4);
  const trash = mode === "trash";
  const cnt = (n: number) => (liveQ.data ? n : undefined);

  return (
    <div className="flex flex-col gap-6">
      <PageTitle actions={<><Tip label="Thùng rác"><button type="button" onClick={() => setMode(trash ? "live" : "trash")} aria-label={`Thùng rác${trashN ? `, ${trashN} form` : ""}`} aria-pressed={trash} data-testid="form-trash" className={`relative inline-flex size-11 sm:size-8 shrink-0 items-center justify-center rounded-md text-bad hover:bg-bad-bg ${trash ? "bg-bad-bg" : ""}`}><Trash2 size={16} aria-hidden />{trashN > 0 && <span className="num absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-bad px-1 text-center text-[10px] font-semibold leading-4 text-card">{trashN}</span>}</button></Tip>{can(me, "form:response:submit") && <Link to="/form/bai-lam" className={linkBtn} data-testid="my-quizzes"><ClipboardList size={14} aria-hidden />Bài làm của tôi</Link>}<Link to="/form/cham-bai" className={linkBtn}><ClipboardCheck size={14} aria-hidden />Chấm bài</Link><Button onClick={() => setCreating(true)} data-testid="new-form"><FilePlus2 size={14} aria-hidden />Tạo form</Button></>}>Dynamic Form</PageTitle>
      <ErrorText error={clone.error ?? rm.error ?? restore.error} />
      {trash ? (
        <section className="flex flex-col gap-4">
          <div className="flex items-center gap-2" data-testid="form-trash-head">
            <Button variant="ghost" onClick={() => setMode("live")}><ArrowLeft size={16} aria-hidden /> Quay lại</Button>
            <h2 className="text-[15px] font-semibold">Thùng rác</h2>
          </div>
          {q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : q.data?.length === 0 ? <EmptyState title="Thùng rác trống" /> : q.data ? <FormTable items={q.data} restore={(f) => restore.mutate(f)} /> : null}
        </section>
      ) : (
        <>
          {all.length > 0 && <FormStats all={all} />}
          {quick.length > 0 && (
            <section aria-label="Truy cập nhanh form gần đây" className="flex flex-col gap-3">
              <SectionTitle>Truy cập nhanh form gần đây</SectionTitle>
              <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {quick.map((f) => (
                  <li key={f.id}>
                    <Link to="/form/$id" params={{ id: f.id }} data-testid="form-quick" className="group flex items-center gap-3 rounded-[14px] border border-border bg-card p-3 transition-[border-color,background-color] duration-150 hover:border-primary-border hover:bg-primary-soft/40">
                      <FormIcon f={f} box="size-9" size={16} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-semibold transition-colors group-hover:text-primary">{f.name}</span>
                        <span className="mt-0.5 block truncate text-xs text-muted-foreground">{f.response_count} phản hồi · {STATUS_LABEL[f.state] ?? f.state}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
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
              <FilterSearch value={search} onChange={setSearch} placeholder="Tìm form hoặc tên bảng…" label="Tìm form hoặc tên bảng" />
              <Menu trigger={<Button variant="ghost" className="lg:ml-auto" aria-label={`Sắp xếp: ${SORT_LABEL[sort]}`}><ArrowDownUp size={14} aria-hidden /> Sắp xếp: {SORT_LABEL[sort]}</Button>}>
                {(Object.keys(SORT_LABEL) as Sort[]).map((k) => <MenuCheckItem key={k} checked={sort === k} onSelect={() => setSort(k)}>{SORT_LABEL[k]}</MenuCheckItem>)}
              </Menu>
              <Segmented role="pressed" label="Kiểu xem" value={view} onChange={setView} items={[
                { value: "grid", icon: LayoutGrid, ariaLabel: "Dạng thẻ", title: "Dạng thẻ" },
                { value: "list", icon: List, ariaLabel: "Dạng danh sách", title: "Dạng danh sách" },
              ]} />
            </FilterCard>
            {liveQ.isLoading ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true" aria-label="Đang tải danh sách form">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-28" />)}</div>
            ) : liveQ.error ? (
              <ErrorState error={liveQ.error} onRetry={() => void liveQ.refetch()} />
            ) : all.length === 0 ? (
              <EmptyState title="Chưa có form nào" hint="Tạo form đầu tiên để thu phản hồi vào một bảng Datahub." cta={{ label: "Tạo form", onClick: () => setCreating(true), icon: <FilePlus2 size={16} aria-hidden /> }} />
            ) : shown.length === 0 ? (
              <div className="flex items-center gap-3 rounded-card border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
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
        </>
      )}
      {creating && <CreateDialog onClose={() => setCreating(false)} />}
      {del && <ConfirmDialog title="Xoá form" message={`Chuyển "${del.name}" vào thùng rác? Phản hồi vẫn giữ trong bảng.`} confirmLabel="Xoá" busy={rm.isPending} onConfirm={() => rm.mutate(del)} onClose={() => setDel(null)} />}
    </div>
  );
}
