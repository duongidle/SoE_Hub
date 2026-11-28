import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PersonChip } from "@/components/ui/person";
import { Link } from "@tanstack/react-router";
import { DATAHUB_ICONS, DhNameSchema, formatCount, SHARE_PERMISSION_LABELS } from "@soe/shared";
import { ChevronDown, LayoutGrid, List, MoreHorizontal, Pencil, Pin, PinOff, Plus, Search, Star, Table2, Trash2, Trash, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, ErrorText, Field, Input, Modal, PageTitle, Textarea, errorMessage } from "@/components/ui/form";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { Popover } from "@/components/ui/popover";
import { Tip } from "@/components/ui/tooltip";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { createDatahub, deleteDatahub, dhKeys, getLimits, listDatahubs, restoreDatahub, updateDatahub } from "@/lib/datahub/api";
import type { DatahubBrief } from "@/lib/datahub/types";
import { ImportDialog } from "./import-dialog";
import { can, useMe } from "@/lib/session";
import { useUrlState } from "@/lib/use-url-state";
import { updatedText } from "@/lib/datahub/card-text";
import { homeKeys, listPins, listRecentTables, savePins } from "@/lib/home";
import { cn } from "@/lib/utils";
import { DATAHUB_ICON_DEFS, DhIcon } from "./dh-icon";

type Tab = "all" | "mine" | "shared" | "pinned";
type ViewMode = "grid" | "list";
const VIEW_KEY = "soe.datahub.list-view";
const readView = (): ViewMode => {
  try {
    return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
};
const fold = (v: string) => v.normalize("NFC").toLowerCase();
const URL_DEFAULTS = { tab: "all" };

/** Name rule of the design (module 2, section 2), checked here so the message appears under the field before the server is asked. */
export function nameError(v: string): string | null {
  const r = DhNameSchema.safeParse(v);
  return r.success ? null : (r.error.issues[0]?.message ?? "Tên không hợp lệ.");
}

export function DatahubListPage() {
  const me = useMe().data;
  // The tab lives in the URL (?tab=shared): reload, shared link and back button keep it.
  const [{ tab: tabParam }, setUrl] = useUrlState(URL_DEFAULTS);
  const tab: Tab = tabParam === "shared" ? "shared" : tabParam === "mine" ? "mine" : tabParam === "pinned" ? "pinned" : "all";
  const setTab = (t: Tab) => setUrl({ tab: t });
  const [search, setSearch] = useState("");
  const [view, setViewState] = useState<ViewMode>(readView);
  const setView = (v: ViewMode) => {
    setViewState(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* private mode: the choice just is not kept */
    }
  };
  const qc = useQueryClient();
  const [dialog, setDialog] = useState<{ kind: "create" } | { kind: "import" } | { kind: "rename"; dh: DatahubBrief } | null>(null);
  // Deleting goes to the trash with no question asked: the toast offers "Hoàn tác" for 8 seconds, and the trash keeps it 7 days.
  const remove = useMutation({
    mutationFn: (dh: DatahubBrief) => deleteDatahub(dh.id),
    onSuccess: (_, dh) => {
      void qc.invalidateQueries({ queryKey: dhKeys.list });
      void qc.invalidateQueries({ queryKey: dhKeys.limits });
      notify.ok(`Đã xoá datahub "${dh.name}"`, {
        label: "Hoàn tác",
        onClick: () =>
          void restoreDatahub(dh.id)
            .then(() => {
              void qc.invalidateQueries({ queryKey: dhKeys.list });
              void qc.invalidateQueries({ queryKey: dhKeys.limits });
              notify.ok(`Đã khôi phục datahub "${dh.name}"`);
            })
            .catch(() => notify.error("Không khôi phục được. Tên có thể đã bị datahub khác dùng.")),
      });
    },
    onError: (e) => notify.error(errorMessage(e)),
  });
  const q = useQuery({ queryKey: dhKeys.list, queryFn: () => listDatahubs("all") });
  const limits = useQuery({ queryKey: dhKeys.limits, queryFn: getLimits });
  const pinsQ = useQuery({ queryKey: homeKeys.pins, queryFn: listPins });
  const recentQ = useQuery({ queryKey: homeKeys.recentTables, queryFn: listRecentTables });

  const all = q.data ?? [];
  const pinned = new Set(pinsQ.data ?? []);
  const togglePin = useMutation({
    mutationFn: (dh: DatahubBrief) => {
      // Only ids still in the list are kept: a pin of a datahub that is gone or no longer shared is dropped on the next save.
      const keep = (pinsQ.data ?? []).filter((id) => id !== dh.id && all.some((d) => d.id === id));
      return savePins(pinned.has(dh.id) ? keep : [...keep, dh.id]);
    },
    onSuccess: (r) => qc.setQueryData(homeKeys.pins, r.value),
    onError: (e) => notify.error(errorMessage(e)),
  });

  const mine = all.filter((d) => d.owner_id === me?.user.id);
  const shared = all.filter((d) => d.owner_id !== me?.user.id);
  const starred = all.filter((d) => pinned.has(d.id));
  const byTab = tab === "mine" ? mine : tab === "shared" ? shared : tab === "pinned" ? starred : all;
  const needle = fold(search.trim());
  const shown = needle ? byTab.filter((d) => fold(d.name).includes(needle) || d.tables.some((t) => fold(t.name).includes(needle))) : byTab;
  const canCreate = can(me, "datahub:datahub:create");
  const full = limits.data ? limits.data.used.datahubs >= limits.data.limits.datahubs : false;
  const quick = (recentQ.data ?? [])
    .flatMap((r) => {
      const dh = all.find((d) => d.id === r.datahub_id);
      const t = dh?.tables.find((x) => x.id === r.id);
      return dh && t ? [{ dh, t }] : [];
    })
    .slice(0, 4);
  const rowActions = (d: DatahubBrief) => ({ mine: d.owner_id === me?.user.id, pinned: pinned.has(d.id), onPin: () => togglePin.mutate(d), onRename: () => setDialog({ kind: "rename", dh: d }), onDelete: () => remove.mutate(d) });

  return (
    <div className="flex flex-col gap-6">
      <PageTitle
        actions={
          <>
            <Tip label="Thùng rác"><Link to="/datahub/thung-rac" aria-label="Thùng rác" className="relative inline-flex size-11 sm:size-8 shrink-0 items-center justify-center rounded-md text-bad hover:bg-bad-bg"><Trash size={16} aria-hidden /></Link></Tip>
            {canCreate && <Button variant="secondary" onClick={() => setDialog({ kind: "import" })} disabled={full} title={full ? "Bạn đã dùng hết số datahub được tạo." : undefined}><Upload size={16} aria-hidden /> Nhập dữ liệu</Button>}
            {canCreate && (
            <Button onClick={() => setDialog({ kind: "create" })} disabled={full} title={full ? "Bạn đã dùng hết số datahub được tạo." : undefined}>
              <Plus size={16} aria-hidden /> Tạo datahub
            </Button>
            )}
          </>
        }
      >
        Datahub
      </PageTitle>

      {quick.length > 0 && (
        <section aria-label="Truy cập nhanh bảng gần đây" className="flex flex-col gap-3">
          <SectionTitle>Truy cập nhanh bảng gần đây</SectionTitle>
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {quick.map(({ dh, t }) => (
              <li key={t.id}>
                <Link
                  to="/datahub/$datahubId/$tableId"
                  params={{ datahubId: dh.id, tableId: t.id }}
                  data-testid="dh-quick-table"
                  className="group flex items-center gap-3 rounded-[14px] border border-border bg-card p-3 transition-[border-color,background-color] duration-150 hover:border-primary-border hover:bg-primary-soft/40"
                >
                  <DhIcon icon={dh.icon} box="size-9" size={16} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold transition-colors group-hover:text-primary">{t.name}</span>
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">{dh.name} · {formatCount(t.row_count, "dòng")}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div role="tablist" aria-label="Lọc datahub" className="flex items-center gap-1 rounded-[11px] border border-border bg-card p-1 shadow-2xs">
              {(
                [
                  ["all", `Tất cả${q.data ? ` (${all.length})` : ""}`],
                  ["mine", `Của tôi${q.data ? ` (${mine.length})` : ""}`],
                  ["shared", `Được chia sẻ${q.data ? ` (${shared.length})` : ""}`],
                  ["pinned", "Đã ghim"],
                ] as const
              ).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={tab === v}
                  onClick={() => setTab(v)}
                  className={cn("inline-flex min-h-8 items-center gap-1 rounded-lg px-3 text-[13px] font-medium transition-colors", tab === v ? "bg-primary-soft font-semibold text-primary" : "text-muted-foreground hover:text-foreground")}
                >
                  {v === "pinned" && <Star size={14} aria-hidden className="fill-warn text-warn" />}
                  {label}
                </button>
              ))}
            </div>
            {limits.data && (
              <div className="hidden items-center gap-3 rounded-[11px] border border-border bg-card px-3 py-2 text-xs shadow-2xs sm:flex" title={full ? "Xoá bớt hoặc nhờ Admin tăng giới hạn để tạo thêm." : undefined}>
                <span className="font-semibold">{limits.data.used.datahubs} / {limits.data.limits.datahubs} datahub</span>
                <span aria-hidden className="h-1.5 w-16 overflow-hidden rounded-full bg-muted">
                  <span className={cn("block h-full rounded-full", full ? "bg-bad" : "bg-primary")} style={{ width: `${Math.max(limits.data.used.datahubs > 0 ? 4 : 0, Math.min(100, (limits.data.used.datahubs / Math.max(1, limits.data.limits.datahubs)) * 100))}%` }} />
                </span>
              </div>
            )}
          </div>
          <div className="flex flex-1 items-center justify-end gap-2 sm:flex-initial">
            <label className="relative block flex-1 sm:w-[250px] sm:flex-none">
              <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm datahub hoặc tên bảng…"
                aria-label="Tìm datahub hoặc tên bảng"
                className="h-9 w-full rounded-[11px] border border-border bg-card pl-9 pr-3 text-[13px] shadow-2xs placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/10"
              />
            </label>
            <div className="flex items-center rounded-[11px] border border-border bg-card p-1 shadow-2xs">
              {(
                [
                  ["grid", "Dạng thẻ", LayoutGrid],
                  ["list", "Dạng danh sách", List],
                ] as const
              ).map(([v, label, Icon]) => (
                <Tip key={v} label={label}>
                  <button type="button" aria-label={label} aria-pressed={view === v} onClick={() => setView(v)} className={cn("inline-flex size-8 items-center justify-center rounded-lg transition-colors", view === v ? "bg-primary-soft text-primary" : "text-muted-foreground hover:text-foreground")}>
                    <Icon size={16} aria-hidden />
                  </button>
                </Tip>
              ))}
            </div>
          </div>
        </div>

        {q.isLoading ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-3" aria-busy="true" aria-label="Đang tải danh sách datahub">
            {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-28" />)}
          </div>
        ) : q.error ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không tải được danh sách datahub" />
        ) : shown.length === 0 ? (
          needle ? (
            <EmptyState title="Không có datahub nào khớp" />
          ) : tab === "pinned" ? (
            <EmptyState title="Chưa ghim datahub nào" />
          ) : tab !== "shared" ? (
            <EmptyState
              title="Bạn chưa có datahub nào"
              hint="Datahub là nơi bạn gom các bảng dữ liệu của mình, như một file Google Sheets."
              cta={canCreate ? { label: "Tạo datahub đầu tiên", icon: <Plus size={16} aria-hidden />, onClick: () => setDialog({ kind: "create" }) } : undefined}
            />
          ) : (
            <EmptyState title="Chưa có datahub nào được chia sẻ với bạn" hint="Khi ai đó chia sẻ datahub hoặc một bảng cho bạn, nó sẽ hiện ở đây." cta={{ label: "Xem datahub của tôi", onClick: () => setTab("mine") }} />
          )
        ) : view === "list" ? (
          <DatahubTable items={shown} actions={rowActions} />
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-3">
            {shown.map((d) => (
              <li key={d.id}>
                <DatahubCard dh={d} {...rowActions(d)} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {dialog?.kind === "import" && <ImportDialog target={{}} onClose={() => setDialog(null)} />}
      {dialog?.kind === "create" && <NameDialog title="Tạo datahub" submit="Tạo datahub" onClose={() => setDialog(null)} />}
      {dialog?.kind === "rename" && <NameDialog title="Đổi tên datahub" submit="Lưu" dh={dialog.dh} onClose={() => setDialog(null)} />}
    </div>
  );
}

/** A block title of the page: a small coloured bar, 13px/600 capitals (module 12 mockup "split studio"). */
function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-wider text-muted-foreground">
      <span aria-hidden className="h-4 w-1.5 rounded-full bg-primary" />
      {children}
    </h2>
  );
}

interface RowActions {
  mine: boolean;
  pinned: boolean;
  onPin: () => void;
  onRename: () => void;
  onDelete: () => void;
}

/** The "•••" menu of the owner: rename (with the icon), pin, delete. A person the datahub is shared with gets only a star to pin it. */
function CardMenu({ dh, mine, pinned, onPin, onRename, onDelete }: RowActions & { dh: DatahubBrief }) {
  if (!mine) {
    return (
      <Tip label={pinned ? "Bỏ ghim" : "Ghim"}>
        <button type="button" aria-label={`${pinned ? "Bỏ ghim" : "Ghim"} ${dh.name}`} aria-pressed={pinned} onClick={onPin} className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
          <Star size={16} aria-hidden className={pinned ? "fill-warn text-warn" : undefined} />
        </button>
      </Tip>
    );
  }
  return (
    <Menu trigger={<Button variant="ghost" aria-label={`Tuỳ chọn cho ${dh.name}`} className="!px-2"><MoreHorizontal size={20} aria-hidden /></Button>}>
      <MenuItem onSelect={onRename}><Pencil size={16} aria-hidden /> Đổi tên và icon</MenuItem>
      <MenuItem onSelect={onPin}>{pinned ? <PinOff size={16} aria-hidden /> : <Pin size={16} aria-hidden />} {pinned ? "Bỏ ghim" : "Ghim"}</MenuItem>
      <MenuItem danger onSelect={onDelete}><Trash2 size={16} aria-hidden /> Xoá datahub</MenuItem>
    </Menu>
  );
}

function DatahubCard({ dh, mine, pinned, onPin, onRename, onDelete }: RowActions & { dh: DatahubBrief }) {
  const rows = dh.tables.reduce((n, t) => n + t.row_count, 0);
  const updated = updatedText(dh.updated_at);
  return (
    <div className="relative flex h-full flex-col gap-3 rounded-card border border-border bg-card p-4 shadow-card transition-[border-color,box-shadow] duration-150 hover:border-primary-border hover:shadow-md">
      <Link to="/datahub/$datahubId" params={{ datahubId: dh.id }} className="flex min-w-0 flex-1 flex-col gap-2 rounded-lg after:absolute after:inset-0 after:rounded-card" aria-label={`Mở datahub ${dh.name}`}>
        <span className="flex items-start gap-3">
          <DhIcon icon={dh.icon} />
          <span className="min-w-0 flex-1 pr-8">
            <span className="block text-base font-semibold leading-snug [overflow-wrap:anywhere]">
              {dh.name}
              {pinned && mine && <Star size={12} aria-hidden className="ml-1.5 inline fill-warn text-warn" />}
            </span>
            {dh.description ? <span className="mt-0.5 line-clamp-2 block text-sm text-muted-foreground [overflow-wrap:anywhere]">{dh.description}</span> : null}
          </span>
        </span>
      </Link>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border-soft pt-3 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1"><Table2 size={14} aria-hidden /> {formatCount(dh.tables.length, "bảng")}</span>
        <span>{formatCount(rows, "dòng")}</span>
        {updated && <span className="ml-auto">{updated}</span>}
      </div>
      {!mine && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="min-w-0 [overflow-wrap:anywhere]">Chủ: {dh.owner_name ? <PersonChip person={{ id: dh.owner_id, full_name: dh.owner_name }} /> : "—"}</span>
          <Badge tone="muted">{dh.access === "view" ? SHARE_PERMISSION_LABELS.view : SHARE_PERMISSION_LABELS.edit_data}</Badge>
        </div>
      )}
      <div className="absolute right-2 top-2 z-10">
        <CardMenu dh={dh} mine={mine} pinned={pinned} onPin={onPin} onRename={onRename} onDelete={onDelete} />
      </div>
    </div>
  );
}

/** List mode: one compact row per datahub (icon, name, tables, rows, owner, updated). */
function DatahubTable({ items, actions }: { items: DatahubBrief[]; actions: (d: DatahubBrief) => RowActions }) {
  const cols = "grid-cols-[minmax(0,1fr)_56px_72px_40px] md:grid-cols-[minmax(0,1fr)_64px_80px_minmax(0,160px)_150px_40px]";
  return (
    <div role="table" aria-label="Danh sách datahub" className="overflow-hidden rounded-card border border-border bg-card shadow-card">
      <div role="row" className={cn("grid h-9 items-center gap-3 border-b border-border-soft bg-muted/50 px-4 text-[11px] font-semibold text-muted-foreground", cols)}>
        <span role="columnheader">Datahub</span>
        <span role="columnheader" className="text-right">Bảng</span>
        <span role="columnheader" className="text-right">Dòng</span>
        <span role="columnheader" className="max-md:hidden">Chủ</span>
        <span role="columnheader" className="max-md:hidden">Cập nhật</span>
        <span role="columnheader" aria-hidden />
      </div>
      {items.map((d) => {
        const a = actions(d);
        const rows = d.tables.reduce((n, t) => n + t.row_count, 0);
        return (
          <div key={d.id} role="row" className={cn("relative grid min-h-[52px] items-center gap-3 border-b border-border-soft px-4 py-2 last:border-b-0 hover:bg-muted/40", cols)}>
            <Link to="/datahub/$datahubId" params={{ datahubId: d.id }} aria-label={`Mở datahub ${d.name}`} className="flex min-w-0 items-center gap-3 after:absolute after:inset-0">
              <DhIcon icon={d.icon} box="size-8" size={16} />
              <span className="min-w-0 truncate text-[13px] font-semibold">
                {d.name}
                {a.pinned && <Star size={12} aria-hidden className="ml-1.5 inline fill-warn text-warn" />}
              </span>
            </Link>
            <span role="cell" className="text-right text-[13px] tabular-nums">{d.tables.length}</span>
            <span role="cell" className="text-right text-[13px] tabular-nums">{rows.toLocaleString("vi-VN")}</span>
            <span role="cell" className="truncate text-[13px] max-md:hidden">{a.mine ? "Tôi" : (d.owner_name ?? "—")}</span>
            <span role="cell" className="truncate text-xs text-muted-foreground max-md:hidden">{updatedText(d.updated_at).replace(/^Cập nhật (.)/, (_m, c: string) => c.toUpperCase())}</span>
            <span role="cell" className="relative z-10 flex justify-end"><CardMenu dh={d} {...a} /></span>
          </div>
        );
      })}
    </div>
  );
}

function IconPicker({ value, onChange }: { value: string | null; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const cur = value ?? "database";
  return (
    <Popover
      modal
      open={open}
      onOpenChange={setOpen}
      label="Chọn icon"
      width="w-[17rem]"
      trigger={
        <button type="button" aria-label="Icon của datahub" className="inline-flex h-10 items-center gap-2 self-start rounded-control border border-border bg-card pl-1.5 pr-2.5 text-[13px] font-medium hover:border-primary-border">
          <DhIcon icon={cur} box="size-7" size={16} />
          <ChevronDown size={14} aria-hidden className="text-muted-foreground" />
        </button>
      }
    >
      <ul className="grid grid-cols-6 gap-1.5">
        {DATAHUB_ICONS.map((n) => (
          <li key={n}>
            <button
              type="button"
              title={DATAHUB_ICON_DEFS[n].label}
              aria-label={`Icon ${DATAHUB_ICON_DEFS[n].label}`}
              aria-pressed={cur === n}
              onClick={() => {
                onChange(n);
                setOpen(false);
              }}
              className={cn("flex size-9 items-center justify-center rounded-lg border", cur === n ? "border-primary" : "border-transparent hover:border-border")}
            >
              <DhIcon icon={n} box="size-7" size={16} />
            </button>
          </li>
        ))}
      </ul>
    </Popover>
  );
}

function NameDialog({ title, submit, dh, onClose }: { title: string; submit: string; dh?: DatahubBrief; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(dh?.name ?? "");
  const [description, setDescription] = useState(dh?.description ?? "");
  const [icon, setIcon] = useState<string | null>(dh?.icon ?? null);
  const [touched, setTouched] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const clientError = touched ? nameError(name) : null;
  const m = useMutation({
    mutationFn: () => (dh ? updateDatahub(dh.id, { name: name.trim(), description: description.trim() || null, icon, version: dh.version }) : createDatahub(name.trim(), description.trim(), icon)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: dhKeys.list });
      void qc.invalidateQueries({ queryKey: dhKeys.limits });
      notify.ok(dh ? "Đã lưu" : `Đã tạo datahub "${name.trim()}"`);
      onClose();
    },
  });
  // A refused save (for example a name already taken) returns the focus to the name field.
  useEffect(() => {
    if (m.error) input.current?.focus();
  }, [m.error]);
  const dirty = name !== (dh?.name ?? "") || description !== (dh?.description ?? "") || icon !== (dh?.icon ?? null);
  return (
    <Modal title={title} open onClose={onClose} dirty={dirty && !m.isPending}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          setTouched(true);
          if (nameError(name)) return input.current?.focus();
          m.mutate();
        }}
      >
        <Field label="Tên *" hint="Tối đa 100 ký tự, không chứa dấu [ hoặc ]. Không trùng với datahub khác của bạn.">
          <Input ref={input} value={name} onChange={(e) => setName(e.target.value)} onBlur={() => setTouched(true)} aria-invalid={!!clientError || !!m.error} aria-describedby="dh-name-error" maxLength={200} autoFocus autoComplete="off" />
        </Field>
        <div id="dh-name-error" className="-mt-3">
          {clientError && <p role="alert" className="text-xs text-bad">{clientError}</p>}
        </div>
        <Field label="Icon">
          <IconPicker value={icon} onChange={setIcon} />
        </Field>
        <Field label="Mô tả">
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={1000} />
        </Field>
        <ErrorText error={m.error} />
        <div className="flex flex-wrap justify-between gap-2">
          <Button variant="secondary" onClick={onClose}>Huỷ</Button>
          <Button type="submit" loading={m.isPending}>{submit}</Button>
        </div>
      </form>
    </Modal>
  );
}
