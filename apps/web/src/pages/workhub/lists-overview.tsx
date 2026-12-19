import { useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, ListTree, Settings, SlidersHorizontal } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { FilterSearch } from "@/components/ui/filter-bar";
import { Popover } from "@/components/ui/popover";
import { Button, Field, Input, Modal, Select } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { StatusDot } from "@/components/ui/v2";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { dueText, LIST_STATUS_LABEL, PRIORITY_LABEL, vnToday } from "./model";
import { put, useAct, useFolders, useListHealth, useListsOverview, WS } from "./api";
import { FlagChips } from "./list-flags";
import { ListsKanban } from "./lists-kanban";
import { GROUP_LABEL, groupLists, pageCount, PLAIN_SORTS, rangeText, SORT_LABEL, type GroupKey, type SortKey } from "./lists-overview-model";
import type { OverviewItem } from "./types";

const STATUS_DOT: Record<string, "ok" | "primary" | "warn" | "muted"> = { active: "primary", paused: "warn", done: "ok", archived: "muted" };
const hasEmoji = (s: string | null): s is string => !!s && /\p{Extended_Pictographic}/u.test(s);
const PAGE_SIZE = 20;

function ProgressBar({ p }: { p: OverviewItem["progress"] }) {
  const pct = p.pct ?? 0;
  return (
    <div className="flex items-center gap-2 text-xs tabular-nums text-muted-foreground" title="Việc xong trên tổng số việc (không tính huỷ, không làm)">
      <span className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-border"><span className="block h-full bg-primary" style={{ width: `${pct}%` }} /></span>
      <span data-testid="row-progress">{p.total === 0 ? "Chưa có việc" : `${p.done}/${p.total} · ${pct}%`}</span>
    </div>
  );
}

function Row({ l, today, onOpen }: { l: OverviewItem; today: string; onOpen: (id: string) => void }) {
  const late = !!l.due_date && l.due_date < today && l.status === "active" && l.progress.open > 0;
  return (
    <li>
      <button type="button" onClick={() => onOpen(l.id)} data-testid="lists-row" data-list-id={l.id}
        className="grid w-full min-w-0 gap-x-4 gap-y-1.5 border-b border-border-soft px-4 py-3 text-left hover:bg-muted/60 lg:grid-cols-[minmax(0,2fr)_5.5rem_minmax(0,1.2fr)_6rem_10rem_minmax(0,1.4fr)] lg:items-center">
        <span className="flex min-w-0 items-center gap-2">
          {hasEmoji(l.icon) ? <span aria-hidden>{l.icon}</span> : l.color ? <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: l.color }} /> : null}
          <span className="min-w-0 truncate text-sm font-medium" data-testid="row-name">{l.name}</span>
          <StatusDot tone={STATUS_DOT[l.status] ?? "muted"} className="shrink-0 text-xs text-muted-foreground">{LIST_STATUS_LABEL[l.status as keyof typeof LIST_STATUS_LABEL] ?? l.status}</StatusDot>
          {l.kind === "personal" && <Badge className="shrink-0">Cá nhân</Badge>}
        </span>
        <span className={cn("text-xs", l.priority === "high" ? "text-bad" : l.priority === "medium" ? "text-warn" : l.priority ? "text-info" : "text-faint")} data-testid="row-priority">{l.priority ? (PRIORITY_LABEL[l.priority] ?? l.priority) : "—"}</span>
        <span className="min-w-0 truncate text-xs text-muted-foreground" data-testid="row-managers">
          {l.managers.length > 0 ? l.managers.map((m) => m.full_name ?? "Chưa rõ").join(", ") : "Không có người quản lý"}
        </span>
        <span className={cn("text-xs tabular-nums", late ? "font-medium text-bad" : "text-muted-foreground")}>{l.due_date ? dueText(l.due_date, null, today) : "—"}</span>
        <ProgressBar p={l.progress} />
        <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <FlagChips flags={l.flags} idleDays={l.idle_days} lateGroups={l.late_groups} />
        </span>
      </button>
    </li>
  );
}

/** "Số ngày nguội" of the tree (design 2.6): the Manager changes it; others read it. */
function ColdDaysDialog({ days, canEdit, onClose }: { days: number; canEdit: boolean; onClose: () => void }) {
  const [v, setV] = useState(String(days));
  const [busy, setBusy] = useState(false);
  const act = useAct();
  const qc = useQueryClient();
  const n = Number(v);
  const ok = Number.isInteger(n) && n >= 1 && n <= 365;
  return (
    <Modal title="Cài đặt list của cây" open onClose={onClose}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (!ok || !canEdit) return; setBusy(true); void act(() => put("/workspace/list-health", { cold_days: n })).then((r) => { setBusy(false); if (r) { notify.ok("Đã lưu."); void qc.invalidateQueries({ queryKey: [WS, "list-health"] }); onClose(); } }); }}>
        <Field label="List bị cờ Nguội sau bao nhiêu ngày không có hoạt động" hint="Từ 1 đến 365 ngày. Áp cho mọi list nhóm đang chạy của cây.">
          <Input type="number" inputMode="numeric" min={1} max={365} value={v} disabled={!canEdit} onChange={(e) => setV(e.target.value)} data-testid="cold-days-input" />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Đóng</Button>
          {canEdit && <Button type="submit" disabled={!ok} loading={busy} data-testid="cold-days-save">Lưu</Button>}
        </div>
      </form>
    </Modal>
  );
}

/**
 * Trang Các list (design 9.1): every list the person opens, one row each, with progress, the flags for the lists they manage, the managers and the status. The server
 * counts all of it (`workspace.list.overview`), filters, sorts and pages; this page only shows it.
 */
export function ListsOverviewScreen({ onOpen }: { onOpen: (id: string) => void }) {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("not_archived");
  const [kind, setKind] = useState("");
  const [role, setRole] = useState("");
  const [flag, setFlag] = useState("");
  const [sort, setSort] = useState<SortKey>("name");
  const [group, setGroup] = useState<GroupKey>("none");
  const [view, setView] = useState<"rows" | "kanban">("rows");
  const folders = useFolders();
  const [dir, setDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);
  const [settings, setSettings] = useState(false);
  const health = useListHealth();
  const today = vnToday();
  useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 250); return () => clearTimeout(t); }, [text]);
  const reset = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(1); };
  // A group is a sort the server does: the groups stay whole across pages. The chosen sort then waits (its select is off).
  const grouped = group !== "none";
  const res = useListsOverview({ q: q || undefined, status, kind: kind || undefined, my_role: role || undefined, flag: flag || undefined, sort: grouped ? group : sort, dir, page, page_size: PAGE_SIZE }, view === "rows");
  const folderName = (id: string) => folders.data?.find((f) => f.id === id)?.name;
  const d = res.data;
  const pages = pageCount(d?.total ?? 0, PAGE_SIZE);
  const cur = Math.min(page, pages);
  const kanban = view === "kanban";
  const filtered = !!q || (!kanban && status !== "not_archived") || !!kind || !!role || !!flag;
  const groups = groupLists(d?.items ?? [], group, folderName);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="screen-lists">
      <div className="flex flex-wrap items-center gap-2">
        {!kanban && <Segmented tone="accent" label="Trạng thái list" role="radio" value={status} onChange={(v) => reset(setStatus)(v)} testid="lists-status" items={[{ value: "not_archived", label: "Tất cả", tone: "accent" }, { value: "active", label: "Đang chạy", tone: "info" }, { value: "paused", label: "Tạm dừng", tone: "warn" }, { value: "done", label: "Xong", tone: "ok" }, { value: "archived", label: "Lưu trữ", tone: "muted" }]} />}
        <FilterSearch value={text} onChange={(v) => { setText(v); setPage(1); }} placeholder="Tìm list" label="Tìm list" testid="lists-search" />
        <Popover label="Lọc list" width="w-64" trigger={<Button variant="secondary" data-testid="lists-filter"><SlidersHorizontal size={15} aria-hidden />Lọc{kind || role || flag ? " (đang lọc)" : ""}</Button>}>
          <div className="flex flex-col gap-2">
            <Select value={kind} onChange={(e) => reset(setKind)(e.target.value)} aria-label="Lọc theo loại list">
              <option value="">Mọi loại list</option>
              <option value="team">List của team</option>
              <option value="personal">List cá nhân</option>
            </Select>
            <Select value={role} onChange={(e) => reset(setRole)(e.target.value)} aria-label="Lọc theo vai trò của tôi">
              <option value="">Mọi vai trò</option>
              <option value="manager">Tôi quản lý</option>
              <option value="member">Tôi là thành viên</option>
              <option value="follower">Tôi theo dõi</option>
            </Select>
            <Select value={flag} onChange={(e) => reset(setFlag)(e.target.value)} aria-label="Lọc theo cờ" data-testid="lists-flag">
              <option value="">Có cờ hay không</option>
              <option value="any">Đang có cờ</option>
              <option value="no_next">Thiếu việc tiếp theo</option>
              <option value="cold">Nguội</option>
              <option value="late_group">Nhóm trễ</option>
            </Select>
          </div>
        </Popover>
        {!kanban && <Popover label="Nhóm và sắp xếp" width="w-64" trigger={<Button variant="secondary" data-testid="lists-group-btn"><ListTree size={15} aria-hidden />{group === "none" ? "Nhóm và sắp xếp" : `Nhóm: ${GROUP_LABEL[group]}`}</Button>}>
          <div className="flex flex-col gap-2">
            {<Select value={group} onChange={(e) => reset(setGroup)(e.target.value as GroupKey)} aria-label="Nhóm list" data-testid="lists-group" >
          {(Object.keys(GROUP_LABEL) as GroupKey[]).map((k) => <option key={k} value={k}>{GROUP_LABEL[k]}</option>)}
        </Select>}
            {<Select value={sort} disabled={grouped} onChange={(e) => reset(setSort)(e.target.value as SortKey)} aria-label="Sắp xếp theo" data-testid="lists-sort" >
          {PLAIN_SORTS.map((k) => <option key={k} value={k}>{`Sắp theo ${SORT_LABEL[k].toLowerCase()}`}</option>)}
        </Select>}
            {<Select value={dir} onChange={(e) => reset(setDir)(e.target.value as "asc" | "desc")} aria-label="Thứ tự sắp xếp" >
          <option value="asc">Tăng dần</option>
          <option value="desc">Giảm dần</option>
        </Select>}
          </div>
        </Popover>}
        <Segmented className="ml-auto shrink-0" label="Dạng xem" value={view} onChange={(v) => setView(v)} testid="lists-view" items={[{ value: "rows", label: "Bảng", testid: "lists-view-rows" }, { value: "kanban", label: "Kanban", testid: "lists-view-kanban" }]} />
        {health.data?.can_edit && <Button variant="ghost" className="!px-2" aria-label="Cài đặt list của cây" title="Số ngày để list bị cờ Nguội" data-testid="lists-settings" onClick={() => setSettings(true)}><Settings size={16} aria-hidden /></Button>}
      </div>
      {kanban ? <ListsKanban filters={{ q: q || undefined, kind: kind || undefined, my_role: role || undefined, flag: flag || undefined }} onOpen={onOpen} /> : <>
      <div className="contain-scroll-y min-h-0 flex-1 overflow-y-auto rounded-card bg-card shadow-surface">
        {res.isLoading || (grouped && res.isPlaceholderData) ? <div className="flex flex-col gap-2 p-3"><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /></div>
          : res.isError && res.data === undefined ? <ErrorState error={res.error} onRetry={() => void res.refetch()} />
          : (d?.items ?? []).length === 0 ? <EmptyState title={filtered ? "Không có list nào khớp bộ lọc" : "Chưa có list nào"} />
          : <div data-testid="lists-table"><div className="hidden gap-x-4 border-b border-border-soft bg-table-head px-4 py-2 text-xs font-medium text-muted-foreground lg:grid lg:grid-cols-[minmax(0,2fr)_5.5rem_minmax(0,1.2fr)_6rem_10rem_minmax(0,1.4fr)]" aria-hidden><span>List</span><span>Ưu tiên</span><span>Quản lý</span><span>Hạn</span><span>Tiến độ</span><span>Cần chú ý</span></div>{groups.map((g, at) => (
            <section key={`${g.key}-${at}`} aria-label={g.label || undefined} data-testid={grouped ? "lists-group-block" : undefined}>
              {grouped && <h3 className="sticky top-0 z-[1] flex items-baseline gap-2 border-b border-border-soft bg-card/95 px-4 py-2 text-[15px] font-semibold text-foreground backdrop-blur">{g.label} <span className="text-xs font-normal tabular-nums text-faint">{g.items.length}</span></h3>}
              <ul>{g.items.map((l) => <Row key={l.id} l={l} today={today} onOpen={onOpen} />)}</ul>
            </section>
          ))}</div>}
      </div>
      {d && d.total > 0 && (
        <div className="flex items-center justify-between gap-2 text-xs tabular-nums text-muted-foreground" data-testid="lists-pager">
          <span>{rangeText(d.page, d.page_size, d.total)} list</span>
          <span className="flex items-center gap-1">
            <Button variant="ghost" className="!px-2" aria-label="Trang trước" disabled={cur <= 1} onClick={() => setPage(cur - 1)}><ChevronLeft size={16} aria-hidden /></Button>
            <span>Trang {cur}/{pages}</span>
            <Button variant="ghost" className="!px-2" aria-label="Trang sau" disabled={cur >= pages} onClick={() => setPage(cur + 1)}><ChevronRight size={16} aria-hidden /></Button>
          </span>
        </div>
      )}
      </>}
      {settings && health.data && <ColdDaysDialog days={health.data.settings.cold_days} canEdit onClose={() => setSettings(false)} />}
    </div>
  );
}
