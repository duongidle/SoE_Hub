import { useBlocker, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MoreHorizontal, Plus, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, ConfirmDialog, ErrorText, Input } from "@/components/ui/form";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { EmptyState, NoAccessState } from "@/components/ui/states";
import { Switch } from "@/components/ui/switch";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { can, useMe, type Me } from "@/lib/session";
import { cn } from "@/lib/utils";
import { Grip, SortableItem, SortableRoot, useReorder } from "../datahub/sortable";

/** Same rule as the server (`requireManage`): Admin, or the people who review that kind. Admin holds no review right, so the role is checked too. */
export const canManageLib = (me: Me | null | undefined, kind: "article" | "skill") =>
  !!me && (me.user.roles.includes("admin") || can(me, kind === "article" ? "knowledge:article:review" : "aihub:skill:review"));

/** Gate of the two manager screens: nothing is fetched for a person who may not manage. */
export function useManageGate(kind: "article" | "skill") {
  const me = useMe();
  return { loading: me.isLoading, allowed: canManageLib(me.data, kind) };
}
export const NoManage = ({ what }: { what: string }) => <NoAccessState hint={`Chỉ Admin và người duyệt quản lý ${what}.`} />;

/** Leaving a screen with unsaved changes asks first (a link, back, closing the tab). */
export function useLeaveGuard(dirty: boolean) {
  const b = useBlocker({ shouldBlockFn: () => dirty, enableBeforeUnload: () => dirty, withResolver: true, disabled: !dirty });
  return b.status === "blocked" ? (
    <ConfirmDialog title="Rời khỏi màn này?" message="Có thay đổi chưa lưu." confirmLabel="Bỏ thay đổi" cancelLabel="Tiếp tục sửa" onConfirm={() => b.proceed()} onClose={() => b.reset()} />
  ) : null;
}

export const newKey = () => Math.random().toString(36).slice(2, 10);

/** The page frame of both screens: a scroll area with a centred column. */
export const ManageFrame = ({ children }: { children: React.ReactNode }) => (
  <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-6 sm:px-6"><div className="mx-auto flex w-full max-w-4xl flex-col gap-4">{children}</div></div>
);

export interface ManageRow { id: string; name: string; sub: string; count: string; enabled: boolean }

/** The list of a manager screen: a row = grip, name (opens the editor), who/what, count, on/off, menu with Xoá. Drag the grip to reorder. */
export function ManageList({ queryKey, listPath, reorderPath, deletePath, savePath, editTo, toRows, empty, noun, testid }: {
  queryKey: readonly unknown[];
  listPath: string;
  reorderPath: string;
  /** DELETE path prefix: the id is appended. */
  deletePath: string;
  savePath: string;
  editTo: (id: string) => string;
  toRows: (data: { items: any[] }) => ManageRow[]; // eslint-disable-line @typescript-eslint/no-explicit-any
  empty: { title: string; hint: string };
  noun: string;
  testid: string;
}) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const q = useQuery({ queryKey, queryFn: () => api<{ items: any[] }>("GET", listPath) }); // eslint-disable-line @typescript-eslint/no-explicit-any
  const [del, setDel] = useState<ManageRow | null>(null);
  const reorder = useReorder<{ items: { id: string }[] }>({
    queryKey,
    apply: (d, ids) => ({ ...d, items: ids.flatMap((id) => d.items.filter((x) => x.id === id)) }),
    save: (ids) => api("POST", reorderPath, { ids }),
    errorText: "Không đổi được thứ tự. Thử lại.",
  });
  const toggle = useMutation({
    mutationFn: (v: { id: string; enabled: boolean }) => api("POST", savePath, v),
    onSuccess: () => void qc.invalidateQueries({ queryKey }),
    onError: (e) => notify.error(e instanceof Error ? e.message : "Không lưu được"),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api("DELETE", `${deletePath}/${id}`),
    onSuccess: () => { setDel(null); void qc.invalidateQueries({ queryKey }); },
    onError: (e) => { setDel(null); notify.error(e instanceof Error ? e.message : "Không xoá được"); },
  });
  const rows = q.data ? toRows(q.data) : [];
  return (
    <>
      <ErrorText error={q.error} />
      {q.data && rows.length === 0 && <EmptyState title={empty.title} hint={empty.hint} />}
      {rows.length > 0 && (
        <SortableRoot ids={rows.map((r) => r.id)} axis="y" onReorder={(ids) => reorder.mutate(ids)}>
          <ul className="flex flex-col gap-2" data-testid={testid}>
            {rows.map((r) => (
              <SortableItem key={r.id} id={r.id} axis="y" render={(box, grip) => (
                <li {...box} className={cn("flex items-center gap-2 rounded-card bg-card px-2 py-1.5 shadow-surface", box.className)} data-testid={`${testid}-row`}>
                  <Grip label={`Kéo ${r.name}`} props={grip} />
                  <button type="button" onClick={() => void nav({ to: editTo(r.id) as never })} className="flex min-w-0 flex-1 cursor-pointer flex-col items-start py-1 text-left" data-testid={`${testid}-open`}>
                    <span className="max-w-full truncate text-sm font-semibold">{r.name}</span>
                    <span className="max-w-full truncate text-xs text-muted-foreground">{r.sub}</span>
                  </button>
                  <span className="num shrink-0 text-sm text-muted-foreground">{r.count}</span>
                  <Switch checked={r.enabled} onChange={(v) => toggle.mutate({ id: r.id, enabled: v })} label={<span className="sr-only">Bật {r.name}</span>} className="shrink-0" testid={`${testid}-on`} />
                  <Menu trigger={<Button variant="ghost" className="!px-2" aria-label={`Thêm thao tác cho ${r.name}`}><MoreHorizontal size={16} aria-hidden /></Button>}>
                    <MenuItem danger onSelect={() => setDel(r)} data-testid={`${testid}-delete`}><Trash2 size={14} aria-hidden />Xoá</MenuItem>
                  </Menu>
                </li>
              )} />
            ))}
          </ul>
        </SortableRoot>
      )}
      {del && <ConfirmDialog title={`Xoá ${noun}?`} message={<>Xoá <b>{del.name}</b>. Người đọc không còn thấy.</>} confirmLabel="Xoá" busy={remove.isPending} onConfirm={() => remove.mutate(del.id)} onClose={() => setDel(null)} />}
    </>
  );
}

export const CreateButton = ({ to, label }: { to: string; label: string }) => {
  const nav = useNavigate();
  return <Button onClick={() => void nav({ to: to as never })} data-testid="manage-create"><Plus size={14} aria-hidden />{label}</Button>;
};

/** A search box that lists matches under it; a pick calls `onPick` and the box clears. `excluded` hides what is already chosen. */
export function SearchAdd<T extends { id: string }>({ placeholder, path, label, disabled, excluded, render, onPick, onClose, testid }: {
  placeholder: string;
  /** GET path that takes `q` and `limit` as the last query parameters (`/x/search?...`). */
  path: string;
  label: (x: T) => string;
  disabled?: boolean;
  excluded: ReadonlySet<string>;
  render?: (x: T) => React.ReactNode;
  onPick: (x: T) => void;
  onClose?: () => void;
  testid: string;
}) {
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => { const t = setTimeout(() => setTerm(text.trim()), 250); return () => clearTimeout(t); }, [text]);
  const q = useQuery({ queryKey: ["manage-search", path, term], queryFn: () => api<T[]>("GET", `${path}${path.includes("?") ? "&" : "?"}${term ? `q=${encodeURIComponent(term)}&` : ""}limit=8`), enabled: !disabled });
  const found = (q.data ?? []).filter((x) => !excluded.has(x.id));
  return (
    <div className="flex flex-col gap-1.5" data-testid={testid}>
      <div className="flex items-center gap-1.5">
        <Input autoFocus value={text} placeholder={placeholder} aria-label={placeholder} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") onClose?.(); }} />
        {onClose && <Button variant="ghost" className="!px-2" onClick={onClose} aria-label="Đóng"><X size={16} aria-hidden /></Button>}
      </div>
      {q.isFetched && found.length === 0 && <p className="px-1 text-xs text-muted-foreground">Không có kết quả.</p>}
      {found.length > 0 && (
        <ul className="flex flex-col rounded-lg border border-border-soft" data-testid={`${testid}-results`}>
          {found.map((x) => (
            <li key={x.id}><button type="button" disabled={disabled} onClick={() => { onPick(x); setText(""); }} className="flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-primary-soft/60 disabled:cursor-not-allowed disabled:opacity-50" data-testid={`${testid}-pick`}>{render ? render(x) : <span className="truncate">{label(x)}</span>}</button></li>
          ))}
        </ul>
      )}
    </div>
  );
}
