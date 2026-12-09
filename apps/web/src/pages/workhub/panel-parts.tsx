import { useQuery, useQueryClient } from "@tanstack/react-query";
import { EditorContent, useEditor } from "@tiptap/react";
import { Bold, Download, Italic, List, ListOrdered, Paperclip, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, Field, Input, Modal, Notice, Select, Textarea } from "@/components/ui/form";
import { Popover } from "@/components/ui/popover";
import { notify } from "@/components/ui/toast";
import { ApiError, api } from "@/lib/api";
import { uploadFile } from "@/lib/datahub/api";
import { useReportSave, type SaveState } from "@/lib/save-status";
import { cn } from "@/lib/utils";
import { EDITOR_EXTENSIONS } from "@/pages/library/common";
import { uploadError } from "@/pages/datahub/attachment-field";
import { del, post, put, taskPath, useAct, usePeopleByIds, WS } from "./api";
import { FIELD_LABEL, PRIORITY_LABEL, recurrenceText, STATUS_LABEL, vnDateOf, vnStamp, weekdayName } from "./model";
import type { AttachmentRef, HistoryItem, RecurrenceOut, RecurrenceRule, TagRef, TaskContent } from "./types";

/** A question with a text box (a reason for cancelling, returning, refusing). */
export function ReasonDialog({ title, label, confirmLabel, required, danger, onConfirm, onClose }: { title: string; label: string; confirmLabel: string; required?: boolean; danger?: boolean; onConfirm: (text: string) => void | Promise<void>; onClose: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} open onClose={onClose}>
      <Field label={label} required={required}><Textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={500} autoFocus aria-label={label} /></Field>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Đóng</Button>
        <Button variant={danger ? "danger" : "primary"} loading={busy} disabled={required && !text.trim()} onClick={async () => { setBusy(true); try { await onConfirm(text.trim()); } finally { setBusy(false); } }}>{confirmLabel}</Button>
      </div>
    </Modal>
  );
}

// ---- Mô tả / Kết quả -------------------------------------------------------------------------------------------------------------------------

const toolBtn = "grid size-9 place-items-center rounded-md text-muted-foreground hover:bg-primary-soft hover:text-foreground aria-pressed:bg-primary-soft aria-pressed:text-primary sm:size-7";

/** The editor of one region of a task (the editor of Knowledge, no extras in wave 1). Saves itself 1 s after typing stops and when it loses focus. */
export function RichField({ taskId, region, label, content, editable }: { taskId: string; region: "description" | "result"; label: string; content: TaskContent | undefined; editable: boolean }) {
  const qc = useQueryClient();
  const version = useRef(content?.version ?? 0);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [state, setState] = useState<SaveState>("idle");
  const [conflict, setConflict] = useState<number | null>(null);
  useReportSave(`ws-content-${region}`, state);
  const editorRef = useRef<ReturnType<typeof useEditor>>(null);
  const canEdit = useRef(editable);

  const save = async (force?: number) => {
    const ed = editorRef.current;
    if (!ed || !dirty.current) return;
    clearTimeout(timer.current);
    setState("saving");
    try {
      const r = await put<{ version: number }>(taskPath(taskId, `/content/${region}`), { text: ed.getText(), json: ed.getJSON(), version: force ?? version.current });
      version.current = r.version;
      dirty.current = false;
      setConflict(null);
      setState("saved");
      void qc.invalidateQueries({ queryKey: [WS, "history", taskId] });
    } catch (e) {
      if (e instanceof ApiError && e.code === "conflict" && typeof e.details?.current_version === "number") {
        setConflict(e.details.current_version);
        setState("error");
      } else {
        setState("error");
        notify.error(e instanceof Error ? e.message : "Không lưu được.");
      }
    }
  };
  const later = () => { if (!canEdit.current) return; dirty.current = true; clearTimeout(timer.current); timer.current = setTimeout(() => void save(), 1000); };

  const editor = useEditor(
    {
      extensions: EDITOR_EXTENSIONS,
      content: (content?.content as object | null) ?? "",
      editable,
      onUpdate: later,
      onBlur: () => void save(),
      editorProps: { attributes: { class: "tiptap-doc min-h-[4.5rem] !max-w-none px-3 py-2 text-sm", "aria-label": label, "data-testid": `editor-${region}` } },
    },
    [taskId, region],
  );
  useEffect(() => { editorRef.current = editor; }, [editor]);
  useEffect(() => { canEdit.current = editable; editor?.setEditable(editable, false); }, [editor, editable]);
  // Leaving the panel with a change not yet sent: send it.
  useEffect(() => () => { clearTimeout(timer.current); void save(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const takeServer = async () => {
    const fresh = await api<{ contents: TaskContent[] }>("GET", taskPath(taskId));
    const c = fresh.contents.find((x) => x.region === region);
    version.current = c?.version ?? 0;
    dirty.current = false;
    editor?.commands.setContent((c?.content as object | null) ?? "");
    setConflict(null);
    setState("idle");
  };

  return (
    <div className={cn("rounded-[10px] border border-border bg-card", !editable && "bg-muted/40")}>
      {editable && editor && (
        <div className="flex items-center gap-0.5 border-b border-border-soft px-1.5 py-1" role="toolbar" aria-label={`Định dạng ${label}`}>
          <button type="button" className={toolBtn} aria-pressed={editor.isActive("bold")} aria-label="In đậm" onClick={() => editor.chain().focus().toggleBold().run()}><Bold size={14} aria-hidden /></button>
          <button type="button" className={toolBtn} aria-pressed={editor.isActive("italic")} aria-label="In nghiêng" onClick={() => editor.chain().focus().toggleItalic().run()}><Italic size={14} aria-hidden /></button>
          <button type="button" className={toolBtn} aria-pressed={editor.isActive("bulletList")} aria-label="Danh sách chấm" onClick={() => editor.chain().focus().toggleBulletList().run()}><List size={14} aria-hidden /></button>
          <button type="button" className={toolBtn} aria-pressed={editor.isActive("orderedList")} aria-label="Danh sách số" onClick={() => editor.chain().focus().toggleOrderedList().run()}><ListOrdered size={14} aria-hidden /></button>
        </div>
      )}
      <EditorContent editor={editor} />
      {conflict !== null && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 border-t border-warn-border bg-warn-bg p-3 text-sm">
          <span>Phần này vừa được người khác sửa.</span>
          <span className="flex gap-2"><Button variant="secondary" onClick={() => void takeServer()}>Lấy bản mới</Button><Button onClick={() => void save(conflict)}>Giữ bản của tôi</Button></span>
        </div>
      )}
    </div>
  );
}

// ---- đính kèm --------------------------------------------------------------------------------------------------------------------------------

const sizeText = (b: number): string => (b >= 1_048_576 ? `${(b / 1_048_576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`);

export function Attachments({ taskId, region, items, editable }: { taskId: string; region: "description" | "result"; items: AttachmentRef[]; editable: boolean }) {
  const act = useAct();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string[]>([]);
  const mine = items.filter((a) => a.region === region);
  const upload = async (files: FileList | null) => {
    for (const file of Array.from(files ?? [])) {
      setBusy((b) => [...b, file.name]);
      try {
        const f = await uploadFile(file);
        await act(() => post(taskPath(taskId, "/attachments"), { file_id: f.id, region }));
      } catch (e) {
        notify.error(uploadError(e, file.name));
      } finally {
        setBusy((b) => b.filter((x) => x !== file.name));
      }
    }
    if (input.current) input.current.value = "";
  };
  const download = async (a: AttachmentRef) => {
    try {
      const r = await api<{ url: string }>("GET", taskPath(taskId, `/attachments/${a.file_id}/download-url`));
      window.open(r.url, "_blank", "noopener");
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Không tải được file.");
    }
  };
  if (!editable && mine.length === 0) return null;
  return (
    <div className="mt-2 flex flex-col gap-1.5" data-testid={`attachments-${region}`}>
      {mine.map((a) => (
        <div key={a.file_id} className="flex min-h-11 items-center gap-2 rounded-lg border border-border-soft bg-card px-2.5 text-sm sm:min-h-9" data-testid="attachment">
          <Paperclip size={14} className="shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1 truncate" title={a.filename}>{a.filename}</span>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{sizeText(a.size_bytes)}</span>
          <Button variant="ghost" className="!px-2" aria-label={`Tải về ${a.filename}`} onClick={() => void download(a)}><Download size={15} aria-hidden /></Button>
          {editable && <Button variant="ghost" className="!px-2" aria-label={`Gỡ ${a.filename}`} onClick={() => void act(() => del(taskPath(taskId, `/attachments/${a.file_id}`)))}><X size={15} aria-hidden /></Button>}
        </div>
      ))}
      {busy.map((n) => <div key={n} className="px-2.5 text-xs text-muted-foreground">Đang tải lên {n}…</div>)}
      {editable && (
        <div>
          <input ref={input} type="file" multiple hidden onChange={(e) => void upload(e.target.files)} data-testid={`file-input-${region}`} />
          <Button variant="secondary" onClick={() => input.current?.click()}><Paperclip size={14} aria-hidden />Đính kèm file</Button>
        </div>
      )}
    </div>
  );
}

// ---- tag -------------------------------------------------------------------------------------------------------------------------------------

export function TagEditor({ taskId, tags, editable }: { taskId: string; tags: TagRef[]; editable: boolean }) {
  const act = useAct();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [scope, setScope] = useState<"personal" | "shared">("personal");
  const all = useQuery({ queryKey: [WS, "tags", q], enabled: open, queryFn: () => api<{ items: TagRef[] }>("GET", `/workspace/tags${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`) });
  const have = new Set(tags.map((t) => t.id));
  const add = (id: string) => act(() => post(taskPath(taskId, "/tags"), { tag_id: id }));
  const create = async () => {
    const t = await act(() => post<TagRef>("/workspace/tags", { name: q.trim(), scope }));
    if (t) { await add(t.id); setQ(""); }
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {tags.map((t) => (
        <span key={t.id} className="inline-flex min-h-7 items-center gap-1 rounded-full border border-border-soft bg-muted px-2 text-xs" data-testid="tag-chip">
          #{t.name}{t.scope === "personal" && <span className="text-faint">(riêng)</span>}
          {editable && <button type="button" aria-label={`Bỏ tag ${t.name}`} className="grid size-6 place-items-center rounded-full hover:bg-card" onClick={() => void act(() => del(taskPath(taskId, `/tags/${t.id}`)))}><X size={12} aria-hidden /></button>}
        </span>
      ))}
      {tags.length === 0 && !editable && <span className="text-muted-foreground">Chưa có</span>}
      {editable && (
        <Popover label="Thêm tag" open={open} onOpenChange={setOpen} width="w-[18rem]" modal trigger={<Button variant="ghost" className="!min-h-8 text-xs">+ Tag</Button>}>
          <div className="flex flex-col gap-2">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm hoặc tạo tag" aria-label="Tên tag" autoFocus maxLength={60} />
            <ul className="flex max-h-48 flex-col overflow-y-auto">
              {(all.data?.items ?? []).filter((t) => !have.has(t.id)).map((t) => (
                <li key={t.id}><button type="button" className="flex min-h-11 w-full items-center justify-between rounded-lg px-2 text-left hover:bg-primary-soft sm:min-h-8" onClick={() => void add(t.id)}><span>#{t.name}</span><span className="text-xs text-faint">{t.scope === "personal" ? "riêng" : "chung"}</span></button></li>
              ))}
            </ul>
            {q.trim() && !(all.data?.items ?? []).some((t) => t.name.toLowerCase() === q.trim().toLowerCase()) && (
              <div className="flex items-center gap-2">
                <Select value={scope} onChange={(e) => setScope(e.target.value as "personal" | "shared")} aria-label="Loại tag"><option value="personal">Tag riêng</option><option value="shared">Tag chung</option></Select>
                <Button onClick={() => void create()}>Tạo</Button>
              </div>
            )}
          </div>
        </Popover>
      )}
    </div>
  );
}

// ---- lặp -------------------------------------------------------------------------------------------------------------------------------------

const FREQ_LABEL: Record<string, string> = { none: "Không lặp", day: "Theo ngày", weekday: "Mỗi ngày làm việc", week: "Theo tuần", month: "Theo tháng", year: "Theo năm" };
const UNIT: Record<string, string> = { day: "ngày", week: "tuần", month: "tháng", year: "năm" };

export function RecurrenceEditor({ task, editable }: { task: { id: string; recurrence_id: string | null; due_date: string | null; status: string }; editable: boolean }) {
  const act = useAct();
  const q = useQuery({ queryKey: [WS, "rec", task.id, task.recurrence_id], enabled: !!task.recurrence_id, queryFn: () => api<{ recurrence: RecurrenceOut | null; once: unknown }>("GET", taskPath(task.id, "/recurrence")) });
  const cur = q.data?.recurrence ?? null;
  const [open, setOpen] = useState(false);
  const [freq, setFreq] = useState("none");
  const [interval, setIntervalN] = useState(1);
  const [days, setDays] = useState<number[]>([]);
  const [mode, setMode] = useState<"day" | "nth_weekday" | "last_day">("day");
  const [monthDay, setMonthDay] = useState(1);
  const [nth, setNth] = useState(1);
  const [wd, setWd] = useState(1);
  const [anchor, setAnchor] = useState<"due" | "completion">("due");
  const [end, setEnd] = useState<"never" | "until" | "count">("never");
  const [until, setUntil] = useState("");
  const [count, setCount] = useState(5);
  const [scope, setScope] = useState<"following" | "this">("following");
  const init = () => {
    const r = cur?.rule;
    setFreq(r?.freq ?? "none");
    setIntervalN(r?.interval ?? 1);
    setDays(r?.weekdays ?? []);
    setMode(r?.month_mode ?? "day");
    setMonthDay(r?.month_day ?? Number(task.due_date?.slice(8, 10) ?? 1));
    setNth(r?.nth ?? 1);
    setWd(r?.weekday ?? 1);
    setAnchor(cur?.anchor ?? "due");
    setEnd(cur?.end_kind ?? "never");
    setUntil(cur?.until_date ?? "");
    setCount(cur?.max_count ?? 5);
    setScope("following");
  };

  const rule = (): RecurrenceRule | null => {
    if (freq === "none") return null;
    const r: RecurrenceRule = { freq: freq as RecurrenceRule["freq"], interval: freq === "weekday" ? 1 : interval };
    if (freq === "week" && days.length) r.weekdays = days;
    if (freq === "month") {
      r.month_mode = mode;
      if (mode === "day") r.month_day = monthDay;
      if (mode === "nth_weekday") { r.nth = nth; r.weekday = wd; }
    }
    return r;
  };
  const save = async () => {
    const r = rule();
    const body = r ? { recurrence: { rule: r, anchor, end_kind: end, until_date: end === "until" ? until || null : null, max_count: end === "count" ? count : null }, scope } : { recurrence: null, scope };
    const ok = await act(() => put(taskPath(task.id, "/recurrence"), body));
    if (ok) setOpen(false);
  };
  const text = cur ? recurrenceText(cur.rule) : "Không lặp";
  const trigger = <Button variant="ghost" className="!min-h-8 !px-2 text-sm" disabled={!editable} aria-label="Đặt lặp">{text}</Button>;
  if (!editable) return <span>{text}</span>;
  return (
    <Popover label="Việc lặp" open={open} onOpenChange={(o) => { if (o) init(); setOpen(o); }} trigger={trigger} width="w-[21rem]" modal>
      <div className="flex flex-col gap-3" data-testid="recurrence-editor">
        {!task.due_date && <Notice>Đặt hạn cho việc trước, rồi mới đặt lặp.</Notice>}
        <Field label="Chu kỳ"><Select value={freq} onChange={(e) => setFreq(e.target.value)} aria-label="Chu kỳ">{Object.entries(FREQ_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        {freq !== "none" && freq !== "weekday" && (
          <Field label={`Mỗi bao nhiêu ${UNIT[freq] ?? ""}`}><Input type="number" min={1} max={365} value={interval} onChange={(e) => setIntervalN(Math.max(1, Number(e.target.value) || 1))} aria-label="Khoảng lặp" /></Field>
        )}
        {freq === "week" && (
          <div role="group" aria-label="Các thứ" className="flex flex-wrap gap-1">
            {[1, 2, 3, 4, 5, 6, 7].map((n) => <button key={n} type="button" aria-pressed={days.includes(n)} onClick={() => setDays((s) => (s.includes(n) ? s.filter((x) => x !== n) : [...s, n].sort()))} className="min-h-9 min-w-9 rounded-lg border border-border px-2 text-xs aria-pressed:border-primary aria-pressed:bg-primary-soft aria-pressed:text-primary">{weekdayName(n)}</button>)}
          </div>
        )}
        {freq === "month" && (
          <>
            <Select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} aria-label="Cách chọn ngày"><option value="day">Một ngày số</option><option value="nth_weekday">Thứ X thứ N của tháng</option><option value="last_day">Ngày cuối tháng</option></Select>
            {mode === "day" && <Input type="number" min={1} max={31} value={monthDay} onChange={(e) => setMonthDay(Math.min(31, Math.max(1, Number(e.target.value) || 1)))} aria-label="Ngày trong tháng" />}
            {mode === "nth_weekday" && (
              <div className="flex gap-2">
                <Select value={String(nth)} onChange={(e) => setNth(Number(e.target.value))} aria-label="Thứ tự"><option value="1">Đầu tiên</option><option value="2">Thứ hai</option><option value="3">Thứ ba</option><option value="4">Thứ tư</option><option value="-1">Cuối cùng</option></Select>
                <Select value={String(wd)} onChange={(e) => setWd(Number(e.target.value))} aria-label="Thứ">{[1, 2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{weekdayName(n)}</option>)}</Select>
              </div>
            )}
          </>
        )}
        {freq !== "none" && (
          <>
            <Field label="Tính từ"><Select value={anchor} onChange={(e) => setAnchor(e.target.value as typeof anchor)} aria-label="Tính từ"><option value="due">Hạn (đúng lịch kể cả khi trễ)</option><option value="completion">Ngày hoàn thành</option></Select></Field>
            <Field label="Kết thúc">
              <Select value={end} onChange={(e) => setEnd(e.target.value as typeof end)} aria-label="Kết thúc"><option value="never">Không bao giờ</option><option value="until">Đến ngày</option><option value="count">Sau N lần</option></Select>
            </Field>
            {end === "until" && <Input type="date" value={until} onChange={(e) => setUntil(e.target.value)} aria-label="Ngày kết thúc" />}
            {end === "count" && <Input type="number" min={1} max={1000} value={count} onChange={(e) => setCount(Math.max(1, Number(e.target.value) || 1))} aria-label="Số lần" />}
          </>
        )}
        {cur && (
          <div role="radiogroup" aria-label="Phạm vi sửa" className="flex flex-col gap-1 text-sm">
            <label className="flex min-h-9 items-center gap-2"><input type="radio" name="rec-scope" checked={scope === "following"} onChange={() => setScope("following")} />Mọi lần sau</label>
            <label className="flex min-h-9 items-center gap-2"><input type="radio" name="rec-scope" checked={scope === "this"} onChange={() => setScope("this")} />Chỉ lần này</label>
          </div>
        )}
        <div className="flex justify-end"><Button onClick={() => void save()} disabled={freq !== "none" && !task.due_date}>Lưu</Button></div>
      </div>
    </Popover>
  );
}

// ---- lịch sử ---------------------------------------------------------------------------------------------------------------------------------

function valueText(field: string, v: unknown, people: Map<string, { full_name: string }>): string {
  if (v === null || v === undefined || v === "") return "trống";
  if (field === "status") return STATUS_LABEL[String(v)] ?? String(v);
  if (field === "priority") return PRIORITY_LABEL[String(v)] ?? String(v);
  if (field === "assignee_id" || field === "assigner_id") return people.get(String(v))?.full_name ?? "một người";
  if (field === "plan_start" || field === "plan_end" || field === "due_at") return vnStamp(String(v));
  if (field === "estimate_min") return `${v} phút`;
  if (field === "approval") return v === "required" ? "Cần duyệt" : "Không cần duyệt";
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.version === "number") return `phiên bản ${o.version}`;
    if (o.region === "description" || o.region === "result") return o.region === "result" ? "Kết quả" : "Mô tả";
    if (typeof o.name === "string") return o.name;
    if (typeof o.user_id === "string") return people.get(o.user_id)?.full_name ?? "một người";
    if (typeof o.state === "string") return ({ requested: "đã xin", accepted: "được đồng ý", rejected: "bị từ chối", withdrawn: "đã rút" } as Record<string, string>)[o.state] ?? o.state;
    return "";
  }
  return String(v);
}

export function HistoryList({ items }: { items: HistoryItem[] }) {
  const ids = items.flatMap((h) => [h.actor_id, ...[h.old, h.new].flatMap((x) => (x && typeof x === "object" ? [(x as { user_id?: string }).user_id] : typeof x === "string" && (h.field === "assignee_id" || h.field === "assigner_id") ? [x] : []))]);
  const people = usePeopleByIds(ids);
  if (items.length === 0) return <p className="text-sm text-muted-foreground">Chưa có thay đổi nào.</p>;
  return (
    <ol className="flex flex-col gap-2" data-testid="history">
      {[...items].reverse().map((h) => {
        const who = h.actor_name ?? "Hệ thống";
        const label = FIELD_LABEL[h.field] ?? h.field;
        const from = valueText(h.field, h.old, people);
        const to = valueText(h.field, h.new, people);
        const via = h.via && h.via !== "web" ? (h.connection_name ? ` qua ${h.connection_name}` : ` qua ${h.via === "mcp" ? "AI" : h.via}`) : "";
        return (
          <li key={h.id} className="rounded-lg border border-border-soft bg-card px-3 py-2 text-sm [overflow-wrap:anywhere]">
            <span className="font-medium">{who}{via}</span> · {label}{h.old !== null && h.old !== undefined ? <>: {from} → {to}</> : <>: {to}</>}
            <span className="ml-2 text-xs tabular-nums text-muted-foreground">{vnStamp(h.at)}</span>
          </li>
        );
      })}
    </ol>
  );
}

export const ApprovalKind: Record<string, string> = { approve: "Đã duyệt", return: "Trả lại", forward: "Chuyển tiếp", approve_forward: "Duyệt và chuyển tiếp", submit: "Báo xong", reassign: "Đổi người duyệt" };
export const dayOf = vnDateOf;
export { Badge };
