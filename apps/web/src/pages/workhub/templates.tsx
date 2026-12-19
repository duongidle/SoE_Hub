import { ListChecks, MoreHorizontal, Plus, Trash2 } from "lucide-react";
import { Segmented } from "@/components/ui/segmented";
import { DialogHead } from "./choice-chip";
import { useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { SectionTitle } from "@/components/ui/v2";
import { cn } from "@/lib/utils";
import { Button, ConfirmDialog, Field, Input, Modal, Select } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { del, post, postOnce, put, useAct, useTemplate, useTemplates } from "./api";
import { PersonSelect, PersonValue } from "./fields";
import { DealSearch, useRowInfo } from "./row-bits";
import { PRIORITY_LABEL, ROLE_LABEL, vnToday } from "./model";
import { ASSIGNEE_LABEL, addChild, blankTask, childAfterParent, offsetText, planLines, removeChild, removeTask, setChild, setTask, taskCount } from "./template-model";
import type { ListRole, TemplateBrief, TemplateDetail, TemplateMade, TplAssignee, TplChild, TplTask } from "./types";

const scopeText = (s: TemplateBrief["scope"]) => (s === "tree" ? "Chung của cây" : "Của tôi");
const skippedText = (n: number) => (n > 0 ? ` ${n} người ngoài phạm vi của bạn không được thêm.` : "");

/** "Lưu thành mẫu" (design 2.7): the list's groups, fields, approval setting, matrix and open or finished tasks as sample tasks. `canTree`: a Manager or Leader may share it with the tree. */
export function SaveTemplateDialog({ list, canTree, onClose }: { list: { id: string; name: string }; canTree: boolean; onClose: () => void }) {
  const act = useAct();
  const [name, setName] = useState(list.name);
  const [scope, setScope] = useState<"mine" | "tree">("mine");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      const r = await act(() => post("/workspace/templates", { list_id: list.id, name: name.trim(), scope }));
      if (r) { notify.ok("Đã lưu thành mẫu."); onClose(); }
    } finally { setBusy(false); }
  };
  return (
    <Modal title="Lưu thành mẫu" open onClose={onClose} dirty={name.trim() !== list.name}>
      <form className="flex flex-col gap-3" data-testid="save-template" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void submit(); }}>
        <Field label="Tên mẫu" required><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={120} aria-label="Tên mẫu" /></Field>
        <Field label="Ai dùng được mẫu">
          <Select value={scope} onChange={(e) => setScope(e.target.value as "mine" | "tree")} aria-label="Phạm vi mẫu">
            <option value="mine">Chỉ mình tôi</option>
            {canTree && <option value="tree">Cả cây (mẫu chung)</option>}
          </Select>
        </Field>
        <div className="mt-2 flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Huỷ</Button><Button type="submit" loading={busy} disabled={!name.trim()} data-testid="save-template-submit">Lưu mẫu</Button></div>
      </form>
    </Modal>
  );
}

/** Templates of the person: their own and the tree's. Makes a list from one, edits its sample tasks, deletes it. */
export function TemplatesDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (listId: string) => void }) {
  const q = useTemplates();
  const act = useAct();
  const [make, setMake] = useState<TemplateBrief | null>(null);
  const [edit, setEdit] = useState<string | null>(null);
  const [doomed, setDoomed] = useState<TemplateBrief | null>(null);
  const [applyTo, setApplyTo] = useState<string | null>(null);
  const mine = (q.data ?? []).filter((t) => t.scope === "mine"), shared = (q.data ?? []).filter((t) => t.scope === "tree");
  const [tab, setTab] = useState<"all" | "mine" | "tree">("all");
  const groups = [{ title: "Của tôi", items: tab === "tree" ? [] : mine }, { title: "Chung của cây", items: tab === "mine" ? [] : shared }];
  return (
    <Modal title="Mẫu list" open onClose={onClose} wide headerNode={<DialogHead title="Mẫu list" subtitle="Tạo list mới hoặc áp việc mẫu vào deal" />} footer={<div className="-mx-6 -my-3.5 flex justify-end bg-sidebar px-6 py-3.5"><Button variant="ghost" onClick={onClose}>Đóng</Button></div>}>
      <div className="flex flex-col gap-4" data-testid="templates">
        {(q.data ?? []).length > 0 && <Segmented label="Loại mẫu" role="tab" value={tab} onChange={setTab} fill items={[{ value: "all", label: "Tất cả", count: (q.data ?? []).length }, { value: "mine", label: "Của tôi", count: mine.length }, { value: "tree", label: "Mẫu chung", count: shared.length }]} />}
        {q.isLoading ? <Skeleton className="h-24 w-full" /> : q.isError && q.data === undefined ? <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không tải được mẫu" /> : (q.data ?? []).length === 0 ? (
          <EmptyState title="Chưa có mẫu nào" hint="Mở cài đặt của một list rồi chọn Lưu thành mẫu." />
        ) : groups.filter((g) => g.items.length > 0).map((g) => (
          <section key={g.title} className="flex flex-col gap-1" aria-label={g.title}>
            <SectionTitle as="h3" count={g.items.length}>{g.title}</SectionTitle>
            <ul className="rounded-[10px] border border-border-soft">
              {g.items.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border-soft px-3 py-2 last:border-b-0" data-testid="template-row">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-ai-bg text-ai"><ListChecks size={15} aria-hidden /></span>
                  <div className="min-w-0 flex-1 basis-48">
                    <div className="truncate text-sm font-medium">{t.name}</div>
                    <div className="text-xs text-muted-foreground">{t.tasks} việc · {t.sections} nhóm · {t.fields} trường{t.scope === "tree" && t.owner_name ? ` · ${t.owner_name}` : ""}</div>
                  </div>
                  <Badge tone={t.scope === "tree" ? "ai" : "muted"}>{t.scope === "tree" ? "Mẫu chung" : "Của tôi"}</Badge>
                  <div className="flex flex-wrap gap-1.5">
                    <Button variant="secondary" data-testid="template-make" onClick={() => setMake(t)}>Tạo list</Button>
                    <Menu trigger={<button type="button" aria-label={`Thao tác với mẫu ${t.name}`} data-testid="template-menu" className="grid size-9 place-items-center rounded-lg text-muted-foreground hover:bg-muted"><MoreHorizontal size={16} aria-hidden /></button>}>
                      {t.can_edit && <MenuItem onSelect={() => setEdit(t.id)}>Sửa việc mẫu</MenuItem>}
                      <MenuItem onSelect={() => setApplyTo(t.id)}>Áp vào deal…</MenuItem>
                      {t.can_edit && <MenuItem danger onSelect={() => setDoomed(t)}>Xoá</MenuItem>}
                    </Menu>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {make && <CreateFromTemplateDialog template={make} onClose={() => setMake(null)} onCreated={(id) => { setMake(null); onClose(); onCreated(id); }} />}
      {edit && <TemplateEditDialog id={edit} onClose={() => setEdit(null)} />}
      {applyTo && <ApplyTemplateDialog templateId={applyTo} onClose={() => setApplyTo(null)} />}
      {doomed && <ConfirmDialog title={`Xoá mẫu «${doomed.name}»`} message="List và việc đã tạo từ mẫu không bị ảnh hưởng." confirmLabel="Xoá mẫu" onClose={() => setDoomed(null)} onConfirm={() => void act(() => del(`/workspace/templates/${doomed.id}`)).then(() => setDoomed(null))} />}
    </Modal>
  );
}

/** Makes a list from a template: name, day 0 and the team (the caller becomes Quản lý list). Calling twice by mistake makes one list (the Idempotency-Key). */
export function CreateFromTemplateDialog({ template, onClose, onCreated }: { template: TemplateBrief; onClose: () => void; onCreated: (listId: string) => void }) {
  const act = useAct();
  const key = useRef(crypto.randomUUID());
  const [name, setName] = useState(template.name);
  const [day0, setDay0] = useState(vnToday());
  const [members, setMembers] = useState<{ id: string; name: string; role: ListRole }[]>([]);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      const body = { name: name.trim(), day0, members: members.map((m) => ({ user_id: m.id, role: m.role })) };
      const r = await act(() => postOnce<TemplateMade>(`/workspace/templates/${template.id}/lists`, body, key.current));
      if (!r) { key.current = crypto.randomUUID(); return; }
      notify.ok(`Đã tạo list với ${r.tasks_created} việc.${skippedText(r.skipped_members.length)}`);
      onCreated(r.list.id);
    } finally { setBusy(false); }
  };
  return (
    <Modal title="Tạo list từ mẫu" open onClose={onClose} dirty={name.trim() !== template.name || members.length > 0}>
      <form className="flex flex-col gap-3" data-testid="make-from-template" onSubmit={(e) => { e.preventDefault(); if (name.trim() && day0) void submit(); }}>
        <Field label="Tên list" required><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={120} aria-label="Tên list" data-testid="make-name" /></Field>
        <Field label="Ngày 0" hint="Hạn các việc tính từ ngày này (ví dụ Ngày 0 + 3)." required><Input type="date" value={day0} onChange={(e) => setDay0(e.target.value)} aria-label="Ngày 0" data-testid="make-day0" /></Field>
        <Field label="Đội ngũ" hint="Bạn là Quản lý list. Người ngoài phạm vi của bạn sẽ không được thêm.">
          <div className="flex flex-col gap-1">
            {members.map((m) => (
              <div key={m.id} className="flex items-center gap-2" data-testid="make-member">
                <span className="min-w-0 flex-1 truncate text-sm"><PersonValue plain id={m.id} name={m.name} /></span>
                <Select value={m.role} onChange={(e) => setMembers((x) => x.map((y) => (y.id === m.id ? { ...y, role: e.target.value as ListRole } : y)))} aria-label={`Vai trò của ${m.name}`} className="!w-auto">{(Object.keys(ROLE_LABEL) as ListRole[]).filter((r) => r !== "manager").map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select>
                <Button variant="ghost" aria-label={`Bỏ ${m.name}`} className="!px-2" onClick={() => setMembers((x) => x.filter((y) => y.id !== m.id))}>Bỏ</Button>
              </div>
            ))}
            <div><PersonSelect label="Thêm người vào list" excludeIds={members.map((m) => m.id)} onPick={(p) => p && setMembers((x) => [...x, { id: p.id, name: p.full_name, role: "member" }])} trigger={<Button variant="secondary" data-testid="make-add-member"><Plus size={13} className="mr-1" aria-hidden />Thêm người</Button>} /></div>
          </div>
        </Field>
        <div className="mt-2 flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Huỷ</Button><Button type="submit" loading={busy} disabled={!name.trim() || !day0} data-testid="make-submit">Tạo list</Button></div>
      </form>
    </Modal>
  );
}

const PRIORITY_OPTIONS = (["high", "medium", "low"] as const).map((p) => ({ value: p, label: PRIORITY_LABEL[p]! }));

/** One sample task or sub-task: name, group (tasks only), priority, relative deadline, receiver role, approval. */
function TplRow({ t, sections, onChange, onRemove, child }: { t: TplChild & { section?: number | null }; sections?: string[]; onChange: (p: Partial<TplTask>) => void; onRemove: () => void; child?: boolean }) {
  return (
    <div className={`grid grid-cols-2 items-end gap-2 sm:grid-cols-3 ${child ? "ml-4 border-l-2 border-border-soft pl-3 sm:ml-8" : ""}`} data-testid={child ? "tpl-child" : "tpl-task"}>
      <label className="col-span-2 flex flex-col gap-1 text-xs font-medium sm:col-span-3"><span>{child ? "Việc con" : "Tên việc"}</span>
        <span className="flex gap-2"><Input value={t.name} onChange={(e) => onChange({ name: e.target.value })} maxLength={200} aria-label={child ? "Tên việc con mẫu" : "Tên việc mẫu"} /><Button variant="ghost" className="!px-2" aria-label={`Xoá ${t.name}`} onClick={onRemove}><Trash2 size={14} aria-hidden /></Button></span>
      </label>
      {!child && sections && (
        <label className="flex flex-col gap-1 text-xs font-medium"><span>Nhóm</span>
          <Select value={t.section === null || t.section === undefined ? "" : String(t.section)} onChange={(e) => onChange({ section: e.target.value === "" ? null : Number(e.target.value) })} aria-label="Nhóm của việc mẫu"><option value="">Không nhóm</option>{sections.map((s, i) => <option key={i} value={i}>{s}</option>)}</Select>
        </label>
      )}
      <label className="flex flex-col gap-1 text-xs font-medium"><span>Ưu tiên</span>
        <Select value={t.priority ?? ""} onChange={(e) => onChange({ priority: (e.target.value || null) as TplChild["priority"] })} aria-label="Ưu tiên của việc mẫu"><option value="">Chưa đặt</option>{PRIORITY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium"><span>Hạn: ngày 0 +</span>
        <Input type="number" inputMode="numeric" min={-3650} max={3650} step={1} value={t.due_offset ?? ""} placeholder="Không" onChange={(e) => onChange({ due_offset: e.target.value === "" ? null : Math.trunc(Number(e.target.value)) })} aria-label="Hạn tương đối (số ngày so với ngày 0)" title={offsetText(t.due_offset)} />
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium"><span>Người nhận</span>
        <Select value={t.assignee ?? ""} onChange={(e) => onChange({ assignee: (e.target.value || null) as TplAssignee | null })} aria-label="Người nhận của việc mẫu"><option value="">Để trống (vào Inbox)</option>{(Object.keys(ASSIGNEE_LABEL) as TplAssignee[]).map((a) => <option key={a} value={a}>{ASSIGNEE_LABEL[a]}</option>)}</Select>
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium"><span>Duyệt</span>
        <Select value={t.approval ?? ""} onChange={(e) => onChange({ approval: (e.target.value || null) as TplChild["approval"] })} aria-label="Cài đặt duyệt của việc mẫu"><option value="">Theo cấp trên</option><option value="required">Cần duyệt</option><option value="none">Không cần duyệt</option></Select>
      </label>
    </div>
  );
}

/** The sample tasks of one template: name, group, priority, relative deadline, receiver role, approval, sub-tasks (design 2.7). */
export function TemplateEditDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useTemplate(id);
  return (
    <Modal title="Sửa việc mẫu" open onClose={onClose} wide>
      {q.isError && q.data === undefined ? <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không tải được mẫu" /> : !q.data ? <Skeleton className="h-40 w-full" /> : <TemplateEditor tpl={q.data} onClose={onClose} />}
    </Modal>
  );
}

function TemplateEditor({ tpl, onClose }: { tpl: TemplateDetail; onClose: () => void }) {
  const act = useAct();
  const [name, setName] = useState(tpl.name);
  const [tasks, setTasks] = useState<TplTask[]>(tpl.payload.tasks);
  const [busy, setBusy] = useState(false);
  const sections = useMemo(() => tpl.payload.sections.map((s) => s.name), [tpl]);
  const edit = (f: (x: TplTask[]) => TplTask[]) => setTasks(f);
  const bad = childAfterParent(tasks);
  const save = async () => {
    setBusy(true);
    try {
      const r = await act(() => put(`/workspace/templates/${tpl.id}`, { name: name.trim(), tasks, version: tpl.version }));
      if (r) { notify.ok("Đã lưu mẫu."); onClose(); }
    } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-col gap-4" data-testid="template-editor">
      <Field label="Tên mẫu" required><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} aria-label="Tên mẫu" /></Field>
      <div className="flex flex-col gap-4">
        {tasks.map((t, i) => (
          <div key={i} className="flex flex-col gap-2 rounded-[10px] border border-border-soft p-3">
            <TplRow t={t} sections={sections} onChange={(p) => edit((x) => setTask(x, i, p))} onRemove={() => edit((x) => removeTask(x, i))} />
            {t.children.map((c, j) => <TplRow key={j} child t={c} onChange={(p) => edit((x) => setChild(x, i, j, p))} onRemove={() => edit((x) => removeChild(x, i, j))} />)}
            <div><Button variant="ghost" className="!min-h-8 text-xs" onClick={() => edit((x) => addChild(x, i, "Việc con"))}><Plus size={12} className="mr-1" aria-hidden />Thêm việc con</Button></div>
          </div>
        ))}
        {tasks.length === 0 && <p className="text-sm text-muted-foreground">Mẫu chưa có việc nào.</p>}
        <div><Button variant="secondary" data-testid="tpl-add" disabled={taskCount(tasks) >= 200} onClick={() => edit((x) => [...x, blankTask("Việc mới")])}><Plus size={13} className="mr-1" aria-hidden />Thêm việc mẫu</Button></div>
      </div>
      {bad && <p role="alert" className="text-sm text-bad">Hạn việc con «{tasks[bad.task]!.children[bad.child]!.name}» không được sau hạn việc cha «{tasks[bad.task]!.name}».</p>}
      <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Đóng</Button><Button loading={busy} disabled={!name.trim() || !!bad || tasks.some((t) => !t.name.trim() || t.children.some((c) => !c.name.trim()))} onClick={() => void save()} data-testid="tpl-save">Lưu mẫu</Button></div>
    </div>
  );
}

/**
 * "Áp mẫu" on a deal (design 2.7, 5.1; mockup ApMau): the sample tasks are made stuck to the deal, no new list. Choose a template (cards), the deal (fixed when opened from a row,
 * searched when opened from the template list), day 0, and see who gets what by when before confirming. Pressing twice makes the tasks once (the Idempotency-Key).
 */
export function ApplyTemplateDialog({ tableId, rowId, templateId, onClose }: { tableId?: string; rowId?: string; /** A template chosen already (opened from the template list). */ templateId?: string; onClose: () => void }) {
  const list = useTemplates();
  const act = useAct();
  const key = useRef(crypto.randomUUID());
  const [picked, setPicked] = useState<string | null>(templateId ?? null);
  const [deal, setDeal] = useState<{ table_id: string; row_id: string; name: string } | null>(null);
  const [day0, setDay0] = useState(vnToday());
  const [busy, setBusy] = useState(false);
  const fixed = useRowInfo(tableId, rowId).data;
  const target = tableId && rowId ? { table_id: tableId, row_id: rowId, name: fixed?.label ?? "" } : deal;
  const detail = useTemplate(picked);
  const lines = detail.data ? planLines(detail.data.payload, day0) : [];
  const apply = async () => {
    if (!picked || !target) return;
    setBusy(true);
    try {
      const r = await act(() => postOnce<{ tasks: unknown[]; leading_found: boolean }>(`/workspace/templates/${picked}/apply`, { table_id: target.table_id, row_id: target.row_id, day0 }, key.current));
      if (!r) { key.current = crypto.randomUUID(); return; }
      notify.ok(`Đã tạo ${r.tasks.length} việc.`);
      if (!r.leading_found && lines.some((l) => l.assignee === "leading")) notify.info("Dòng này chưa có Leading (hoặc Leading ngoài phạm vi của bạn): việc dành cho Leading vào Inbox của bạn.");
      onClose();
    } finally { setBusy(false); }
  };
  return (
    <Modal title="Áp mẫu vào deal" open onClose={onClose} wide>
      <div className="flex flex-col gap-4" data-testid="apply-template">
        {list.isLoading ? <Skeleton className="h-20 w-full" /> : list.isError && list.data === undefined ? <ErrorState error={list.error} onRetry={() => void list.refetch()} title="Không tải được mẫu" /> : (list.data ?? []).length === 0 ? (
          <EmptyState title="Chưa có mẫu nào" hint="Lưu một list thành mẫu trước (menu ⋯ của list)." />
        ) : (
          <>
            <Field label="Mẫu">
              <div role="radiogroup" aria-label="Chọn mẫu" data-testid="apply-pick" className="flex max-h-48 flex-col gap-1.5 overflow-y-auto">
                {(list.data ?? []).map((t) => {
                  const on = picked === t.id;
                  return (
                    <button key={t.id} type="button" role="radio" aria-checked={on} onClick={() => setPicked(t.id)} data-testid="apply-card"
                      className={cn("flex min-h-11 items-center gap-3 rounded-xl border px-3 py-2 text-left sm:min-h-10", on ? "border-primary bg-primary-soft" : "border-border-soft hover:bg-muted")}>
                      <span aria-hidden className={cn("grid size-4 shrink-0 place-items-center rounded-full border", on ? "border-primary" : "border-border")}>{on && <span className="size-2 rounded-full bg-primary" />}</span>
                      <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{t.name}</span><span className="block text-xs text-muted-foreground">{t.sections} nhóm · {t.tasks} việc · {scopeText(t.scope)}</span></span>
                    </button>
                  );
                })}
              </div>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Áp vào">
                {tableId && rowId ? <div className="flex min-h-10 items-center rounded-[11px] border border-border bg-muted px-3 text-sm" data-testid="apply-target">{target?.name ? `Deal · ${target.name}` : "Dòng này"}</div> : deal ? (
                  <div className="flex min-h-10 items-center justify-between gap-2 rounded-[11px] border border-border bg-card px-3 text-sm" data-testid="apply-target"><span className="truncate">Deal · {deal.name}</span><button type="button" className="text-xs text-primary hover:underline" onClick={() => setDeal(null)}>Đổi</button></div>
                ) : <DealSearch onPick={(d) => setDeal({ table_id: d.table_id, row_id: d.row_id, name: d.name })} />}
              </Field>
              <Field label="Ngày 0" hint="Hạn mỗi việc = ngày 0 + số ngày của mẫu."><Input type="date" value={day0} onChange={(e) => setDay0(e.target.value)} aria-label="Ngày 0" data-testid="apply-day0" /></Field>
            </div>
            {picked && (detail.isLoading ? <Skeleton className="h-24 w-full" /> : detail.isError && detail.data === undefined ? <ErrorState error={detail.error} title="Không tải được mẫu" /> : (
              <section aria-label="Việc sẽ tạo" data-testid="apply-preview">
                <h3 className="mb-1.5 text-sm font-semibold">Xem trước · {lines.length} việc</h3>
                {lines.length === 0 ? <p className="text-sm text-muted-foreground">Mẫu này chưa có việc.</p> : (
                  <div className="max-h-[36dvh] overflow-y-auto rounded-xl border border-border-soft">
                    <table className="w-full text-sm">
                      <thead className="sticky top-0 bg-card text-left text-xs text-muted-foreground"><tr><th className="px-3 py-1.5 font-medium">Việc</th><th className="px-3 py-1.5 font-medium">Người nhận</th><th className="px-3 py-1.5 text-right font-medium">Hạn</th></tr></thead>
                      <tbody>
                        {lines.map((l, i) => (
                          <tr key={i} className="border-t border-border-soft" data-testid="apply-line">
                            <td className={cn("max-w-0 truncate px-3 py-1.5", l.child && "pl-8")}>{l.name}</td>
                            <td className="whitespace-nowrap px-3 py-1.5 text-xs text-muted-foreground">{l.assignee ? ASSIGNEE_LABEL[l.assignee] : "Để trống → Inbox"}</td>
                            <td className="num whitespace-nowrap px-3 py-1.5 text-right text-xs tabular-nums text-muted-foreground">{l.due ?? "Không hạn"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            ))}
          </>
        )}
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Huỷ</Button><Button loading={busy} disabled={!picked || !target || !day0 || lines.length === 0} onClick={() => void apply()} data-testid="apply-submit">{lines.length > 0 ? `Tạo ${lines.length} việc` : "Tạo việc"}</Button></div>
      </div>
    </Modal>
  );
}

/** "Nhân bản list" (design 2.7): the settings, groups, fields, matrix and team; the open tasks only if asked. People outside the caller's scope are left out and counted. */
export function DuplicateListDialog({ list, onClose, onCreated }: { list: { id: string; name: string }; onClose: () => void; onCreated: (listId: string) => void }) {
  const act = useAct();
  const [name, setName] = useState(`${list.name} (bản sao)`.slice(0, 120));
  const [withOpen, setWithOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      const r = await act(() => post<TemplateMade>(`/workspace/lists/${list.id}/duplicate`, { name: name.trim(), include_open_tasks: withOpen }));
      if (!r) return;
      notify.ok(`Đã nhân bản list${withOpen ? ` với ${r.tasks_created} việc đang mở` : ""}.${skippedText(r.skipped_members.length)}`);
      onClose();
      onCreated(r.list.id);
    } finally { setBusy(false); }
  };
  return (
    <Modal title="Nhân bản list" open onClose={onClose}>
      <form className="flex flex-col gap-3" data-testid="duplicate-list" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void submit(); }}>
        <Field label="Tên list mới" required><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={120} aria-label="Tên list mới" data-testid="dup-name" /></Field>
        <Switch label="Kèm các việc đang mở" hint="Việc đã xong không được chép. Việc mở thành Cần làm." checked={withOpen} onChange={setWithOpen} testid="dup-open" />
        <div className="mt-2 flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Huỷ</Button><Button type="submit" loading={busy} disabled={!name.trim()} data-testid="dup-submit">Nhân bản</Button></div>
      </form>
    </Modal>
  );
}
