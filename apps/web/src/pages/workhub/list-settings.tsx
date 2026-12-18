import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { useState } from "react";
import { Button, ConfirmDialog, Field, Input, Modal, Select, Tabs, Textarea } from "@/components/ui/form";
import { Switch } from "@/components/ui/switch";
import { notify } from "@/components/ui/toast";
import { ApiError } from "@/lib/api";
import { idToPath } from "@soe/shared";
import { useUrlState } from "@/lib/use-url-state";
import { useMe } from "@/lib/session";
import { del, patch, post, put, useAct, useFolders, usePeopleByIds } from "./api";
import { canAddApprover, chainAdd, chainMove, chainRemove, chainReplace } from "./approval-chain-model";
import { DuplicateListDialog, SaveTemplateDialog } from "./templates";
import { PersonSelect, PersonValue } from "./fields";
import { FieldsEditor } from "./list-fields";
import { SectionsEditor } from "./list-sections";
import { LIST_STATUS_LABEL, ROLE_LABEL } from "./model";
import type { ListDetail, ListRole, ListStatus } from "./types";

type TabId = "info" | "team" | "rules" | "sections" | "fields" | "more";
/** Colours a list can take (the person's own pick, content like a form colour). */
export const LIST_COLORS = ["#6366f1", "#0ea5e9", "#10b981", "#f59e0b", "#ef4444", "#a855f7"];
const VIEW_OPTIONS = [{ value: "", label: "Danh sách" }, { value: "table", label: "Bảng" }, { value: "board", label: "Kanban" }, { value: "gantt", label: "Gantt" }, { value: "matrix", label: "Ma trận Eisenhower" }];

function Info({ list, onGone, onClose }: { list: ListDetail; onGone: () => void; onClose: () => void }) {
  const act = useAct();
  const roles = useMe().data?.user.roles ?? [];
  const [, setU] = useUrlState({ list: "", viec: "", tab: "", xem: "" });
  const [tplDlg, setTplDlg] = useState<"save" | "dup" | null>(null);
  const folders = useFolders();
  const [f, setF] = useState({ name: list.name, icon: list.icon ?? "", color: list.color ?? "", goal: list.goal ?? "", start: list.start_date ?? "", due: list.due_date ?? "", status: list.status as ListStatus, priority: list.priority ?? "", view: list.default_view === "calendar" ? "gantt" : (list.default_view ?? ""), folder: list.folder_id ?? "", estMin: list.default_est_min ? String(list.default_est_min) : "" });
  const [closing, setClosing] = useState<{ open: number } | null>(null);
  const [kindAsk, setKindAsk] = useState<{ count: number } | null>(null);
  const [delAsk, setDelAsk] = useState(false);
  const can = list.can.manage;
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const shared = (folders.data ?? []).filter((x) => x.scope === "shared");
  const personal = (folders.data ?? []).filter((x) => x.scope === "personal");

  const save = async (openTasks?: "cancel" | "keep") => {
    const body: Record<string, unknown> = { version: list.version, name: f.name.trim(), icon: f.icon.trim() || null, color: f.color || null, goal: f.goal.trim() || null, start_date: f.start || null, due_date: f.due || null, priority: f.priority || null, default_view: f.view || null, status: f.status, default_est_min: f.estMin.trim() ? Math.round(Number(f.estMin)) : null };
    if (list.kind === "team") body.folder_id = f.folder || null;
    if (f.estMin.trim() && !(Number(f.estMin) >= 1 && Number(f.estMin) <= 1440)) { notify.error("Giờ mặc định của list: nhập số phút từ 1 đến 1440, hoặc để trống."); return; }
    if (openTasks) body.open_tasks = openTasks;
    const r = await act(() => patch(`/workspace/lists/${list.id}`, body), (e) => {
      if (e instanceof ApiError && e.code === "conflict" && e.details?.reason === "open_tasks") { setClosing({ open: Number(e.details.open_tasks ?? 0) }); return true; }
      return false;
    });
    if (r) { setClosing(null); notify.ok("Đã lưu."); }
  };
  const changeKind = async (confirm?: boolean) => {
    const to = list.kind === "team" ? "personal" : "team";
    const r = await act(() => put(`/workspace/lists/${list.id}/kind`, { kind: to, confirm, version: list.version }), (e) => {
      if (e instanceof ApiError && e.code === "conflict" && e.details?.reason === "personal_to_team_confirm") { setKindAsk({ count: Number(e.details.becoming_public ?? 0) }); return true; }
      return false;
    });
    if (r) { setKindAsk(null); notify.ok(to === "team" ? "List đã thành list của team." : "List đã thành list cá nhân."); }
  };

  return (
    <div className="flex flex-col gap-4" data-testid="settings-info">
      <fieldset disabled={!can} className="flex flex-col gap-3">
        <Field label="Tên list" required><Input value={f.name} onChange={(e) => set("name", e.target.value)} maxLength={120} aria-label="Tên list" /></Field>
        <div className="grid grid-cols-[6rem_minmax(0,1fr)] gap-3">
          <Field label="Icon"><Input value={f.icon} onChange={(e) => set("icon", e.target.value)} maxLength={8} placeholder="Emoji" aria-label="Icon (emoji)" /></Field>
          <Field label="Màu">
            <div className="flex min-h-9 flex-wrap items-center gap-2" role="radiogroup" aria-label="Màu list">
              <button type="button" role="radio" aria-checked={!f.color} aria-label="Không màu" onClick={() => set("color", "")} className={`grid size-7 place-items-center rounded-full border text-xs text-muted-foreground ${!f.color ? "border-primary ring-1 ring-primary/30" : "border-border"}`}>–</button>
              {LIST_COLORS.map((c) => <button key={c} type="button" role="radio" aria-checked={f.color === c} aria-label={`Màu ${c}`} onClick={() => set("color", c)} style={{ background: c }} className={`size-7 rounded-full ${f.color === c ? "ring-1 ring-primary" : ""}`} />)}
            </div>
          </Field>
        </div>
        <Field label="Mục tiêu" hint="Xong list này thì có gì"><Textarea value={f.goal} onChange={(e) => set("goal", e.target.value)} rows={3} maxLength={5000} aria-label="Mục tiêu" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Ngày bắt đầu"><Input type="date" value={f.start} onChange={(e) => set("start", e.target.value)} aria-label="Ngày bắt đầu" /></Field>
          <Field label="Thời hạn"><Input type="date" value={f.due} min={f.start || undefined} onChange={(e) => set("due", e.target.value)} aria-label="Thời hạn" /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Trạng thái"><Select value={f.status} onChange={(e) => set("status", e.target.value as ListStatus)} aria-label="Trạng thái list">{(Object.keys(LIST_STATUS_LABEL) as ListStatus[]).map((s) => <option key={s} value={s}>{LIST_STATUS_LABEL[s]}</option>)}</Select></Field>
          <Field label="Mức độ ưu tiên"><Select value={f.priority} onChange={(e) => set("priority", e.target.value)} aria-label="Mức độ ưu tiên của list"><option value="">Chưa đặt</option><option value="high">Cao</option><option value="medium">Trung bình</option><option value="low">Thấp</option></Select></Field>
          <Field label="Dạng xem mặc định"><Select value={VIEW_OPTIONS.some((o) => o.value === f.view) ? f.view : ""} onChange={(e) => set("view", e.target.value)} aria-label="Dạng xem mặc định">{VIEW_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select></Field>
        </div>
        <Field label="Giờ dự kiến mặc định cho mỗi việc (phút)" hint="Việc chưa có giờ dự kiến tính tạm theo số này trong Workload; để trống thì dùng bảng giờ mặc định của hệ thống.">
          <Input type="number" min={1} max={1440} step={5} value={f.estMin} onChange={(e) => set("estMin", e.target.value)} aria-label="Giờ mặc định của list (phút)" data-testid="list-default-est" />
        </Field>
        {list.kind === "team" && (
          <Field label="Thư mục chung">
            <Select value={f.folder} onChange={(e) => set("folder", e.target.value)} aria-label="Thư mục chung của list"><option value="">Không nằm trong thư mục</option>{shared.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
          </Field>
        )}
        {can && <div className="flex justify-end"><Button disabled={!f.name.trim()} onClick={() => void save()}>Lưu thay đổi</Button></div>}
      </fieldset>

      <div className="flex flex-col gap-2 border-t border-border-soft pt-3">
        <Switch label="Ghim lên đầu thanh bên" hint="Chỉ bạn thấy." checked={list.pinned} onChange={(v) => void act(() => put(`/workspace/lists/${list.id}/pin`, { pinned: v }))} />
        <Field label="Thư mục của tôi" hint="Chỉ bạn thấy; dùng để sắp thanh bên theo ý mình.">
          <Select value={list.personal_folder_id ?? ""} onChange={(e) => void act(() => put(`/workspace/lists/${list.id}/personal-folder`, { folder_id: e.target.value || null }))} aria-label="Thư mục của tôi">
            <option value="">Không</option>{personal.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </Select>
        </Field>
      </div>

      <div className="flex flex-wrap gap-2 border-t border-border-soft pt-3">
        {list.can.manage && <Button variant="secondary" data-testid="save-as-template" onClick={() => setTplDlg("save")}>Lưu thành mẫu</Button>}
        {list.can.manage && <Button variant="secondary" data-testid="duplicate-list-btn" onClick={() => setTplDlg("dup")}>Nhân bản list</Button>}
        {list.can.change_kind && <Button variant="secondary" onClick={() => void changeKind()}>{list.kind === "team" ? "Đổi thành list cá nhân" : "Đổi thành list của team"}</Button>}
        {list.kind === "team" && list.my_role && <Button variant="secondary" onClick={() => void act(() => post(`/workspace/lists/${list.id}/leave`)).then((r) => { if (r) onGone(); })}>Rời list</Button>}
        {list.can.delete && <Button variant="danger" onClick={() => setDelAsk(true)}>Xoá list</Button>}
      </div>

      {tplDlg === "save" && <SaveTemplateDialog list={list} canTree={roles.includes("leader") || roles.includes("manager")} onClose={() => setTplDlg(null)} />}
      {tplDlg === "dup" && <DuplicateListDialog list={list} onClose={() => setTplDlg(null)} onCreated={(id) => { onClose(); setU({ list: idToPath(id), viec: "", tab: "", xem: "" }); }} />}
      {closing && (
        <Modal title={`List còn ${closing.open} việc mở`} open onClose={() => setClosing(null)}>
          <p className="text-sm">Đóng list thì huỷ hết các việc đang mở, hay giữ chúng mở?</p>
          <div className="mt-5 flex flex-wrap justify-end gap-2"><Button variant="ghost" onClick={() => setClosing(null)}>Quay lại</Button><Button variant="secondary" onClick={() => void save("keep")}>Giữ việc mở</Button><Button variant="danger" onClick={() => void save("cancel")}>Huỷ hết</Button></div>
        </Modal>
      )}
      {kindAsk && <ConfirmDialog title="Đổi thành list của team" message={`${kindAsk.count} việc sẽ thành việc công, Leader và Manager sẽ thấy.`} confirmLabel="Đổi" onClose={() => setKindAsk(null)} onConfirm={() => void changeKind(true)} />}
      {delAsk && <ConfirmDialog title="Xoá list" message="Chỉ xoá được list chưa có việc nào. List xoá khôi phục được trong 7 ngày." confirmLabel="Xoá list" onClose={() => setDelAsk(false)} onConfirm={() => void act(() => del(`/workspace/lists/${list.id}`)).then((r) => { setDelAsk(false); if (r) onGone(); })} />}
    </div>
  );
}

function Team({ list, me }: { list: ListDetail; me: string }) {
  const act = useAct();
  const can = list.can.manage;
  const [role, setRole] = useState<ListRole>("member");
  const setMember = (userId: string, r: ListRole) => act(() => put(`/workspace/lists/${list.id}/members/${userId}`, { role: r }));
  if (list.kind === "personal") return <p className="text-sm text-muted-foreground">List cá nhân chỉ có một người: bạn.</p>;
  return (
    <div className="flex flex-col gap-3" data-testid="settings-team">
      <ul className="flex flex-col">
        {list.members.map((m) => (
          <li key={m.user_id} className="flex min-h-11 items-center gap-2 border-b border-border-soft last:border-b-0" data-testid="member-row">
            <span className="min-w-0 flex-1 truncate text-sm"><PersonValue id={m.user_id} name={m.full_name} plain />{m.user_id === me ? " (bạn)" : ""}</span>
            <Select value={m.role} disabled={!can} onChange={(e) => void setMember(m.user_id, e.target.value as ListRole)} aria-label={`Vai trò của ${m.full_name ?? "thành viên"}`} className="!w-auto">{(Object.keys(ROLE_LABEL) as ListRole[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select>
            {can && <Button variant="ghost" onClick={() => void act(() => del(`/workspace/lists/${list.id}/members/${m.user_id}`))}>Bỏ</Button>}
          </li>
        ))}
      </ul>
      {can && (
        <div className="flex flex-wrap items-center gap-2">
          <Select value={role} onChange={(e) => setRole(e.target.value as ListRole)} aria-label="Vai trò người mới" className="!w-auto">{(Object.keys(ROLE_LABEL) as ListRole[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select>
          <PersonSelect label="Thêm người vào list" excludeIds={list.members.map((m) => m.user_id)} onPick={(p) => { if (p) void setMember(p.id, role); }} trigger={<Button variant="secondary">Thêm người</Button>} />
        </div>
      )}
    </div>
  );
}

/** [permission, title, hint, value when never set]. */
const PERMS = [
  ["see_others", "Thấy việc của người khác", "Tắt: chỉ thấy việc mình giao, nhận, theo dõi, duyệt", true],
  ["edit_sections", "Sửa nhóm công việc", "Thêm, sửa, xoá nhóm công việc", false],
  ["edit_notes", "Sửa Mục tiêu, Ghi chú", "Sửa mục tiêu và ghi chú của list", false],
] as const;

/**
 * "Chuỗi duyệt" (design 3.9): row 1 is the default approver (unchanged), rows 2..5 the next approvers in order. Every change sends the whole `next_approver_ids`
 * with the list version; the server checks the chain (its Vietnamese message shows when it refuses) and decides who approves.
 */
function ApprovalChainSettings({ list, can }: { list: ListDetail; can: boolean }) {
  const act = useAct();
  const next = list.next_approver_ids ?? [];
  const people = usePeopleByIds([list.default_approver_id, ...next]);
  const nameOf = (id: string | null) => (id ? people.get(id)?.full_name : null);
  // One change at a time: each one carries the list version, so a second click before the answer would only meet a version conflict.
  const [busy, setBusy] = useState(false);
  const save = (body: Record<string, unknown>) => {
    setBusy(true);
    void act(() => patch(`/workspace/lists/${list.id}`, { ...body, version: list.version })).finally(() => setBusy(false));
  };
  const send = (ids: string[]) => save({ next_approver_ids: ids });
  const locked = !can || busy;
  const chosen = [...(list.default_approver_id ? [list.default_approver_id] : []), ...next];
  const num = (n: number) => <span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-full bg-muted text-[11px] font-semibold tabular-nums text-muted-foreground">{n}</span>;
  return (
    <div className="flex flex-col gap-2" data-testid="approval-chain-settings">
      <span className="text-sm font-medium">Chuỗi duyệt</span>
      <ol className="flex flex-col">
        <li className="flex min-h-11 items-center gap-2 border-b border-border-soft text-sm" data-testid="chain-default-row">
          {num(1)}
          <span className="min-w-0 flex-1 truncate text-muted-foreground">Người duyệt mặc định</span>
          <PersonSelect label="Người duyệt mặc định" allowClear onPick={(p) => save({ default_approver_id: p?.id ?? null })} trigger={<Button variant="secondary" disabled={locked}><PersonValue id={list.default_approver_id} name={nameOf(list.default_approver_id)} empty="Chưa chọn" plain /></Button>} />
        </li>
        {next.map((id, i) => {
          const label = `Người duyệt ${i + 2}`;
          const who = nameOf(id) ?? label;
          return (
            <li key={id} className="flex min-h-11 items-center gap-2 border-b border-border-soft text-sm last:border-b-0" data-testid="chain-approver-row">
              {num(i + 2)}
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{label}</span>
              <PersonSelect label={label} excludeIds={chosen} onPick={(p) => { if (p && p.id !== id) send(chainReplace(next, i, p.id)); }} trigger={<Button variant="secondary" disabled={locked}><PersonValue id={id} name={nameOf(id)} empty="Một người" plain /></Button>} />
              {can && (
                <span className="flex shrink-0 items-center">
                  <Button variant="ghost" className="!min-h-8 !px-2" disabled={busy || i === 0} aria-label={`Đưa ${who} lên trên`} title="Lên trên" data-testid="chain-up" onClick={() => send(chainMove(next, i, -1))}><ArrowUp size={16} aria-hidden /></Button>
                  <Button variant="ghost" className="!min-h-8 !px-2" disabled={busy || i === next.length - 1} aria-label={`Đưa ${who} xuống dưới`} title="Xuống dưới" data-testid="chain-down" onClick={() => send(chainMove(next, i, 1))}><ArrowDown size={16} aria-hidden /></Button>
                  <Button variant="ghost" className="!min-h-8 !px-2" disabled={busy} aria-label={`Bỏ ${who} khỏi chuỗi duyệt`} title="Bỏ khỏi chuỗi" data-testid="chain-remove" onClick={() => send(chainRemove(next, i))}><X size={16} aria-hidden /></Button>
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {can && canAddApprover(list.default_approver_id, next) && (
        <div><PersonSelect label="Thêm người duyệt" excludeIds={chosen} onPick={(p) => { if (p) send(chainAdd(next, p.id, list.default_approver_id)); }} trigger={<Button variant="ghost" disabled={busy} data-testid="chain-add"><Plus size={16} aria-hidden />Thêm người duyệt</Button>} /></div>
      )}
      <p className="text-xs text-muted-foreground">Duyệt xong lần lượt từng người; đổi chuỗi chỉ áp cho lần báo xong sau.</p>
    </div>
  );
}

function Rules({ list }: { list: ListDetail }) {
  const act = useAct();
  const can = list.can.manage;
  const roles: ListRole[] = ["member", "follower"];
  return (
    <div className="flex flex-col gap-4" data-testid="settings-rules">
      <fieldset disabled={!can} className="flex flex-col gap-3">
        <Field label="Cài đặt duyệt" hint="Việc giao cho người khác có cần người giao duyệt khi báo xong không. Nhóm công việc đặt riêng được.">
          <Select value={list.approval} onChange={(e) => void act(() => patch(`/workspace/lists/${list.id}`, { approval: e.target.value, version: list.version }))} aria-label="Cài đặt duyệt"><option value="required">Cần duyệt</option><option value="none">Không cần duyệt</option></Select>
        </Field>
      </fieldset>
      <ApprovalChainSettings list={list} can={can} />
      <div className="flex flex-col gap-2 border-t border-border-soft pt-3" data-testid="settings-matrix">
        <h4 className="text-sm font-semibold">Quyền theo vai trò</h4>
        <table className="w-full border-separate border-spacing-0 overflow-hidden rounded-card text-sm shadow-surface">
          <thead>
            <tr className="bg-muted text-left text-xs text-muted-foreground"><th scope="col" className="px-3 py-2 font-medium">Quyền</th><th scope="col" className="w-24 px-2 py-2 text-center font-medium">{ROLE_LABEL.manager}</th>{roles.map((r) => <th key={r} scope="col" className="w-24 px-2 py-2 text-center font-medium">{ROLE_LABEL[r]}</th>)}</tr>
          </thead>
          <tbody>
            {PERMS.map(([perm, title, hint, def]) => (
              <tr key={perm} data-testid={perm === "see_others" ? undefined : `matrix-${perm}`}>
                <th scope="row" className="border-t border-border-soft px-3 py-2 text-left font-normal"><span className="block font-medium">{title}</span><span className="block text-xs text-muted-foreground">{hint}</span></th>
                <td className="border-t border-border-soft bg-muted/50 px-2 py-2 text-center"><input type="checkbox" checked disabled aria-label={`${title}: ${ROLE_LABEL.manager}`} className="size-4" /></td>
                {roles.map((r) => (
                  <td key={r} className="border-t border-border-soft px-2 py-2 text-center">
                    <input type="checkbox" className="size-4 cursor-pointer disabled:cursor-not-allowed" disabled={!can} aria-label={`${title}: ${ROLE_LABEL[r]}`} data-testid={perm === "see_others" ? `see-others-${r}` : `${perm}-${r}`} checked={list.matrix[perm]?.[r] ?? def}
                      onChange={(e) => void act(() => put(`/workspace/lists/${list.id}/permissions`, { role: r, permission: perm, allowed: e.target.checked }))} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-xs text-muted-foreground">Cột Quản lý list luôn đủ quyền và khoá.</p>
      </div>
    </div>
  );
}

/** The settings of a list (design 2.3, 2.4, 3.9, 4.1): information, team, approval and who sees whose tasks, groups of work, and the risky actions. */
export function ListSettings({ list, me, onClose, onGone }: { list: ListDetail; me: string; onClose: () => void; onGone: () => void }) {
  const [tab, setTab] = useState<TabId>("info");
  const items: { value: TabId; label: string }[] = [{ value: "info", label: "Thông tin" }, ...(list.kind === "team" ? [{ value: "team" as TabId, label: "Đội ngũ" }, { value: "rules" as TabId, label: "Duyệt và quyền" }] : []), { value: "sections", label: "Nhóm công việc" }, { value: "fields", label: "Trường" }];
  return (
    <Modal title={`Cài đặt list · ${list.name}`} open onClose={onClose} wide>
      <div data-testid="list-settings">
        {!list.can.manage && <p className="mb-3 rounded-card bg-muted px-3 py-2 text-sm text-muted-foreground shadow-surface">Chỉ Quản lý list sửa được các mục này. Bạn vẫn ghim, đổi thư mục của tôi và rời list được.</p>}
        <Tabs value={tab} onChange={setTab} items={items} />
        {tab === "info" && <Info list={list} onGone={onGone} onClose={onClose} />}
        {tab === "team" && <Team list={list} me={me} />}
        {tab === "rules" && <Rules list={list} />}
        {tab === "sections" && <SectionsEditor list={list} />}
        {tab === "fields" && <FieldsEditor listId={list.id} canEdit={list.can.manage} />}
      </div>
    </Modal>
  );
}
