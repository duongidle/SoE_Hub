import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";
import { CheckSquare, X } from "lucide-react";
import { useCommands } from "@/components/command-palette";
import { Ctx, useTaskActions, type TaskActionsApi } from "./actions-context";
import { Button, Input, Modal, Select } from "@/components/ui/form";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { PersonOption } from "@/components/ui/person";
import { notify } from "@/components/ui/toast";
import { lookupPeople } from "@/lib/datahub/api";
import type { PersonInfo } from "@/lib/people";
import { bulkUpdate, useAct, useList, useMyLists, useTags } from "./api";
import { BULK_STATUS, chunk, dueBlock, failuresOf, mergeResults, rangeIds, stillSelected, summaryText, type BulkFailure } from "./bulk-model";
import { DuePicker, PersonSelect } from "./fields";
import { TaskMenu } from "./task-menu";
import { lastKind, useFocusActions } from "./focus/use-focus";
import { ReasonDialog } from "./panel-parts";
import type { TaskMoves } from "./list-views/moves";
import type { BulkResult, Task } from "./types";
import type { Dialog } from "./actions-context";
import { GcalDialog } from "./gcal";
import { isOpenStatus, PRIORITY_LABEL } from "./model";

function PickPerson({ meId, allowNone, onPick, onClose }: { meId: string; allowNone?: boolean; onPick: (p: PersonInfo | null) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const found = useQuery({ queryKey: ["ws-people", q.trim()], queryFn: () => lookupPeople({ q: q.trim() }), enabled: q.trim().length > 0 });
  return (
    <Modal title="Chọn người nhận" open onClose={onClose}>
      <div className="flex flex-col gap-2">
        <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Gõ tên hoặc email" aria-label="Tìm người" />
        <div className="flex gap-2"><Button variant="secondary" onClick={() => onPick({ id: meId, full_name: "Tôi" } as PersonInfo)}>Tôi</Button>{allowNone && <Button variant="ghost" onClick={() => onPick(null)}>Bỏ người nhận</Button>}</div>
        <ul className="flex flex-col">{(found.data ?? []).map((p) => <li key={p.id}><button type="button" onClick={() => onPick(p)} className="flex min-h-11 w-full items-center rounded-lg px-2 text-left hover:bg-primary-soft sm:min-h-9"><PersonOption person={p} /></button></li>)}</ul>
      </div>
    </Modal>
  );
}

function PickList({ count, onPick, onClose }: { count: number; onPick: (listId: string | null) => void; onClose: () => void }) {
  const lists = useMyLists();
  const [v, setV] = useState("");
  return (
    <Modal title={`Chuyển ${count} việc sang list`} open onClose={onClose}>
      <div className="flex flex-col gap-3">
        <Select value={v} onChange={(e) => setV(e.target.value)} aria-label="List đích"><option value="">Không có list (về Inbox)</option>{(lists.data ?? []).filter((l) => l.status === "active" || l.status === "paused").map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select>
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Huỷ</Button><Button onClick={() => onPick(v || null)} data-testid="bulk-list-ok">Chuyển</Button></div>
      </div>
    </Modal>
  );
}

function PickSection({ listId, count, onPick, onClose }: { listId: string | null; count: number; onPick: (s: string | null) => void; onClose: () => void }) {
  const list = useList(listId);
  const [v, setV] = useState("");
  return (
    <Modal title={`Đưa ${count} việc vào nhóm công việc`} open onClose={onClose}>
      {!listId ? <p className="text-sm text-muted-foreground">Chọn các việc cùng một list để đổi nhóm công việc.</p> : (
        <div className="flex flex-col gap-3">
          <Select value={v} onChange={(e) => setV(e.target.value)} aria-label="Nhóm công việc"><option value="">Không có nhóm</option>{(list.data?.sections ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
          <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Huỷ</Button><Button onClick={() => onPick(v || null)}>Đặt</Button></div>
        </div>
      )}
    </Modal>
  );
}

function PickTag({ count, onDone, onClose }: { count: number; onDone: (add: string[], remove: string[]) => void; onClose: () => void }) {
  const tags = useTags();
  const [mode, setMode] = useState<"add" | "remove">("add");
  const [ids, setIds] = useState<string[]>([]);
  return (
    <Modal title={`Tag cho ${count} việc`} open onClose={onClose}>
      <div className="flex flex-col gap-3">
        <Select value={mode} onChange={(e) => setMode(e.target.value as "add" | "remove")} aria-label="Gắn hay gỡ"><option value="add">Gắn tag</option><option value="remove">Gỡ tag</option></Select>
        <fieldset className="contain-scroll-y flex max-h-60 flex-col gap-1 overflow-y-auto rounded-lg border border-border-soft p-2">
          <legend className="px-1 text-xs text-muted-foreground">Chọn tối đa 10 tag</legend>
          {(tags.data ?? []).length === 0 && <span className="text-muted-foreground">Chưa có tag nào.</span>}
          {(tags.data ?? []).map((t) => (
            <label key={t.id} className="flex min-h-11 items-center gap-2 sm:min-h-8"><input type="checkbox" className="size-4" checked={ids.includes(t.id)} disabled={!ids.includes(t.id) && ids.length >= 10} onChange={(e) => setIds(e.target.checked ? [...ids, t.id] : ids.filter((x) => x !== t.id))} />#{t.path}{t.scope === "personal" && <span className="text-xs text-muted-foreground">(riêng)</span>}</label>
          ))}
        </fieldset>
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Huỷ</Button><Button disabled={ids.length === 0} onClick={() => onDone(mode === "add" ? ids : [], mode === "remove" ? ids : [])}>Áp dụng</Button></div>
      </div>
    </Modal>
  );
}

function PickDate({ count, onPick, onClose }: { count: number; onPick: (d: string) => void; onClose: () => void }) {
  const [d, setD] = useState("");
  return (
    <Modal title={`Đặt hạn cho ${count} việc`} open onClose={onClose}>
      <div className="flex flex-col gap-3"><Input type="date" value={d} onChange={(e) => setD(e.target.value)} aria-label="Ngày" autoFocus /><div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Huỷ</Button><Button disabled={!d} onClick={() => onPick(d)}>Đặt</Button></div></div>
    </Modal>
  );
}

function PickDep({ tasks, from, onPick, onClose }: { tasks: Task[]; from: Task; onPick: (otherId: string, dir: "after" | "before") => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [dir, setDir] = useState<"after" | "before">("after");
  const list = tasks.filter((t) => t.id !== from.id && !t.parent_id && t.list_id === from.list_id && t.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 30);
  return (
    <Modal title={`Nối phụ thuộc: ${from.name}`} open onClose={onClose}>
      <div className="flex flex-col gap-2">
        <Select value={dir} onChange={(e) => setDir(e.target.value as "after" | "before")} aria-label="Hướng nối"><option value="after">Việc này bắt đầu sau khi việc kia kết thúc</option><option value="before">Việc kia bắt đầu sau khi việc này kết thúc</option></Select>
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm việc cùng list" aria-label="Tìm việc" autoFocus />
        <ul className="contain-scroll-y flex max-h-64 flex-col overflow-y-auto">{list.map((t) => <li key={t.id}><button type="button" onClick={() => onPick(t.id, dir)} className="min-h-11 w-full rounded-lg px-2 text-left text-sm hover:bg-primary-soft sm:min-h-9" data-testid="dep-pick">{t.name}</button></li>)}{list.length === 0 && <li className="px-2 py-2 text-sm text-muted-foreground">Không có việc nào cùng list.</li>}</ul>
      </div>
    </Modal>
  );
}

function Report({ failures, onClose }: { failures: BulkFailure[]; onClose: () => void }) {
  return (
    <Modal title="Việc không đổi được" open onClose={onClose}>
      <ul className="flex flex-col gap-2 text-sm" data-testid="bulk-report">{failures.map((f) => <li key={f.id}><span className="font-medium">{f.name}</span><span className="block text-muted-foreground">{f.message}</span></li>)}</ul>
      <div className="mt-3 flex justify-end"><Button onClick={onClose}>Đóng</Button></div>
    </Modal>
  );
}

/** The list all these tasks are in, or null when they are in several (or none). */
function commonList(ids: readonly string[], byId: ReadonlyMap<string, Task>): string | null {
  const set = new Set(ids.map((i) => byId.get(i)?.list_id ?? null));
  return set.size === 1 ? ([...set][0] ?? null) : null;
}

/**
 * The selection of tasks, the right-click menu and the bar of changes of one screen (design 9.4). Wrap a screen with it; its rows, cards and bars read `useTaskActions()`.
 * Every change goes through `workspace.task.bulk_update` (one task or many): each task follows its own rules and the answer says which worked.
 */
export function TaskActions({ me, tasks, moves, onOpen, canDep, children }: { me: string; tasks: Task[]; moves?: TaskMoves; onOpen: (id: string) => void; /** The Gantt: the menu offers "Nối phụ thuộc với…". */ canDep?: boolean; children: React.ReactNode }) {
  const act = useAct();
  const focus = useFocusActions();
  const [on, setOn] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const order = useRef<string[]>([]);
  const [menu, setMenu] = useState<{ task: Task; at: { x: number; y: number } } | null>(null);
  const [dlg, setDlg] = useState<Dialog | null>(null);
  const [failures, setFailures] = useState<BulkFailure[] | null>(null);
  const press = useRef<ReturnType<typeof setTimeout> | null>(null);
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t] as const)), [tasks]);
  const nameOf = useCallback((id: string) => byId.get(id)?.name, [byId]);

  const toggle = useCallback((id: string, range?: boolean) => {
    // The anchor is read now: the updater below runs later, after the anchor already moved to this task.
    const span = range && anchor.current ? rangeIds(order.current, anchor.current, id) : null;
    setSelected((s) => {
      const n = new Set(s);
      if (span) for (const x of span) n.add(x);
      else if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
    anchor.current = id;
  }, []);
  const replace = useCallback((ids: string[]) => { setSelected(new Set(ids)); anchor.current = ids[ids.length - 1] ?? null; }, []);
  const clear = useCallback(() => { setSelected(new Set()); anchor.current = null; }, []);

  /** Applies one change to these tasks; what failed stays selected and is listed. */
  const run = useCallback(async (ids: string[], body: Record<string, unknown>) => {
    const parts: BulkResult[] = [];
    for (const c of chunk(ids)) {
      const r = await act(() => bulkUpdate({ ids: c, ...body }));
      if (!r) break;
      parts.push(r);
    }
    if (parts.length === 0) return;
    const all = mergeResults(parts);
    if (all.failed === 0) notify.ok(summaryText(all)); else { notify.error(summaryText(all)); setFailures(failuresOf(all, nameOf)); }
    setSelected(new Set(stillSelected(all)));
  }, [act, nameOf]);

  const ctxHandler = useCallback((task: Task) => (e: React.MouseEvent) => {
    e.preventDefault();
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu({ task, at: e.clientX === 0 && e.clientY === 0 ? { x: box.left + 24, y: box.top + box.height } : { x: e.clientX, y: e.clientY } });
  }, []);
  const menuProps = useCallback((task: Task) => {
    const stop = () => { if (press.current) { clearTimeout(press.current); press.current = null; } };
    return {
      // The menu key and Shift+F10 send the event with no pointer: the menu opens by the row.
      onContextMenu: ctxHandler(task),
      // A long press opens the menu; a drag (dnd-kit's touch drag starts after 220 ms and moves the finger) or a scroll cancels it.
      onTouchStart: (e: React.TouchEvent) => { stop(); const t = e.touches[0]; if (!t) return; const at = { x: t.clientX, y: t.clientY }; press.current = setTimeout(() => { press.current = null; setMenu({ task, at }); }, 550); },
      onTouchMove: stop,
      onTouchEnd: stop,
    };
  }, [ctxHandler]);
  const api = useMemo<TaskActionsApi>(() => ({
    on, setOn, selected, toggle, replace, clear,
    setOrder: (ids) => { order.current = ids; },
    openMenu: (task, at) => setMenu({ task, at }),
    menuProps,
    menuPropsOf: (id) => { const t = byId.get(id); return t ? menuProps(t) : undefined; },
    click: (task, e) => {
      if (e.shiftKey || e.ctrlKey || e.metaKey) { toggle(task.id, e.shiftKey); return true; }
      if (on) { toggle(task.id); return true; }
      return false;
    },
  }), [on, selected, toggle, replace, clear, byId, menuProps]);

  const ids = [...selected];
  // Delete (or the palette) cancels what is selected: it asks for the reason first, like the bar's "Huỷ…".
  useCommands(selected.size > 0 ? [{ id: "workhub.cancel", label: "Huỷ các việc đang chọn", run: () => setDlg({ kind: "cancel", ids: [...selected] }) }] : []);
  // F starts Focus on the one task that is selected.
  const only = ids.length === 1 ? byId.get(ids[0]!) : undefined;
  useCommands(only && isOpenStatus(only.status) ? [{ id: "workhub.focus", label: "Bắt đầu Focus việc đang chọn", run: () => void focus.start({ kind: lastKind(), task_id: only.id }) }] : []);
  const chosen = ids.map((i) => byId.get(i)).filter((t): t is Task => !!t);
  const due = dueBlock(chosen, me);
  const target = dlg ? dlg.ids : ids;

  return (
    <Ctx.Provider value={api}>
      {children}
      {selected.size > 0 && (
        <div className="fixed inset-x-2 bottom-20 z-40 mx-auto flex max-w-4xl items-center gap-1.5 rounded-card border border-transparent bg-[#1e1b3a] p-1.5 text-white shadow-xl sm:bottom-4 sm:flex-wrap sm:gap-2 sm:p-2 [&_button]:!border-transparent [&_button]:!bg-transparent [&_button]:!text-white [&_button:hover]:!bg-white/15" role="toolbar" aria-label="Sửa nhiều việc" data-testid="bulk-bar">
          <span className="whitespace-nowrap px-1 text-xs font-medium tabular-nums sm:px-2 sm:text-sm" data-testid="bulk-count">{selected.size} việc đã chọn</span>
          <Menu align="start" trigger={<Button variant="secondary" className="max-sm:!px-2.5 max-sm:whitespace-nowrap" data-testid="bulk-status">Trạng thái</Button>}>
            {BULK_STATUS.map((s) => <MenuItem key={s.value} onSelect={() => void run(ids, { status: s.value })}>{s.label}</MenuItem>)}
            <MenuItem danger onSelect={() => setDlg({ kind: "cancel", ids })}>Huỷ…</MenuItem>
          </Menu>
          <Menu align="start" trigger={<Button variant="secondary" className="max-sm:!px-2.5 max-sm:whitespace-nowrap" data-testid="bulk-priority">Ưu tiên</Button>}>
            {(["high", "medium", "low"] as const).map((p) => <MenuItem key={p} onSelect={() => void run(ids, { changes: { priority: p } })}>{PRIORITY_LABEL[p]}</MenuItem>)}
            <MenuItem onSelect={() => void run(ids, { changes: { priority: null } })}>Bỏ ưu tiên</MenuItem>
          </Menu>
          <span title={due ?? undefined} className="max-sm:hidden"><DuePicker label="Hạn cho các việc đã chọn" date={null} time={null} onApply={(d, t) => void run(ids, { changes: { due_date: d, due_time: t } })} trigger={<Button variant="secondary" disabled={!!due} data-testid="bulk-due">Hạn</Button>} /></span>
          <PersonSelect label="Người nhận mới" meId={me} allowClear onPick={(p) => void run(ids, { changes: { assignee_id: p?.id ?? null } })} trigger={<Button variant="secondary" className="max-sm:hidden" data-testid="bulk-assignee">Người nhận</Button>} />
          <Button variant="secondary" className="max-sm:hidden" onClick={() => setDlg({ kind: "list", ids })} data-testid="bulk-list">List</Button>
          <Button variant="secondary" className="max-sm:hidden" onClick={() => setDlg({ kind: "section", ids })} data-testid="bulk-section">Nhóm</Button>
          <Button variant="secondary" className="max-sm:hidden" onClick={() => setDlg({ kind: "tag", ids })} data-testid="bulk-tag">Tag</Button>
          <Menu align="end" trigger={<Button variant="secondary" className="whitespace-nowrap max-sm:!px-2.5 sm:hidden" data-testid="bulk-more">Thêm</Button>}>
            <MenuItem disabled={!!due} onSelect={() => setDlg({ kind: "due", ids })}>Hạn…{due ? ` (${due})` : ""}</MenuItem>
            <MenuItem onSelect={() => setDlg({ kind: "assignee", ids })}>Người nhận…</MenuItem>
            <MenuItem onSelect={() => setDlg({ kind: "list", ids })}>List…</MenuItem>
            <MenuItem onSelect={() => setDlg({ kind: "section", ids })}>Nhóm…</MenuItem>
            <MenuItem onSelect={() => setDlg({ kind: "tag", ids })}>Tag…</MenuItem>
          </Menu>
          <Button variant="ghost" className="ml-auto !px-2 sm:!px-3" aria-label="Bỏ chọn" onClick={() => { clear(); setOn(false); }} data-testid="bulk-clear"><span className="sm:hidden"><X size={16} aria-hidden /></span><span className="max-sm:hidden">Bỏ chọn</span></Button>
        </div>
      )}
      {menu && <TaskMenu task={menu.task} at={menu.at} selected={selected} byId={byId} me={me} canDep={!!canDep} onClose={() => setMenu(null)} onOpen={onOpen} onSelect={(id) => toggle(id)} run={run} ask={(d) => setDlg(d)} moves={moves} />}
      {dlg?.kind === "list" && <PickList count={dlg.ids.length} onClose={() => setDlg(null)} onPick={(l) => { setDlg(null); void run(dlg.ids, { changes: { list_id: l, section_id: null } }); }} />}
      {dlg?.kind === "section" && <PickSection listId={commonList(dlg.ids, byId)} count={dlg.ids.length} onClose={() => setDlg(null)} onPick={(s) => { setDlg(null); void run(dlg.ids, { changes: { section_id: s } }); }} />}
      {dlg?.kind === "assignee" && <PickPerson meId={me} allowNone onClose={() => setDlg(null)} onPick={(p) => { setDlg(null); void run(dlg.ids, { changes: { assignee_id: p?.id ?? null } }); }} />}
      {dlg?.kind === "tag" && <PickTag count={dlg.ids.length} onClose={() => setDlg(null)} onDone={(a, r) => { setDlg(null); void run(dlg.ids, { ...(a.length ? { add_tag_ids: a } : {}), ...(r.length ? { remove_tag_ids: r } : {}) }); }} />}
      {dlg?.kind === "due" && <PickDate count={dlg.ids.length} onClose={() => setDlg(null)} onPick={(d) => { setDlg(null); void run(dlg.ids, { changes: { due_date: d } }); }} />}
      {dlg?.kind === "cancel" && <ReasonDialog title={`Huỷ ${target.length} việc`} subtitle="Việc công không xoá được, chỉ huỷ" label="Lý do huỷ" confirmLabel="Huỷ việc" required danger onClose={() => setDlg(null)} onConfirm={async (reason) => { setDlg(null); await run(dlg.ids, { status: "cancelled", reason }); }} />}
      {dlg?.kind === "dep" && byId.get(dlg.ids[0]!) && <PickDep tasks={tasks} from={byId.get(dlg.ids[0]!)!} onClose={() => setDlg(null)} onPick={(other, dir) => { const from = dlg.ids[0]!; setDlg(null); void (dir === "after" ? moves?.addDep(other, from) : moves?.addDep(from, other)); }} />}
      {dlg?.kind === "gcal" && <GcalDialog taskId={dlg.ids[0]!} onClose={() => setDlg(null)} />}
      {failures && failures.length > 0 && <Report failures={failures} onClose={() => setFailures(null)} />}
    </Ctx.Provider>
  );
}


/** "Chọn": the way to select several tasks without Shift or Ctrl (a phone has neither). */
/** "Chọn nhiều" as an item of the menu of the screen header (the mockup has no button for it). */
export function SelectMenuItem() {
  const a = useTaskActions();
  if (!a) return null;
  return (
    <MenuItem data-testid="select-toggle" onSelect={() => { if (a.on) a.clear(); a.setOn(!a.on); }}>
      <CheckSquare size={14} aria-hidden />{a.on ? "Thôi chọn nhiều" : "Chọn nhiều"}
    </MenuItem>
  );
}

export function SelectToggle() {
  const a = useTaskActions();
  if (!a) return null;
  return (
    <Button variant={a.on ? "primary" : "secondary"} aria-pressed={a.on} data-testid="select-toggle" onClick={() => { if (a.on) a.clear(); a.setOn(!a.on); }}>
      <CheckSquare size={15} aria-hidden /> {a.on ? "Thôi chọn" : "Chọn nhiều"}
    </Button>
  );
}
