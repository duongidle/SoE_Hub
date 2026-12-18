import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, ExternalLink, Eye, HardDrive, Paperclip, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button, Field, Input, Modal, Notice, Select, Textarea } from "@/components/ui/form";
import { Popover } from "@/components/ui/popover";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { formatWhen } from "@/lib/format-date";
import { uploadFile } from "@/lib/datahub/api";
import { isDriveLink, resolveDriveLink } from "@/lib/google";
import { useDrivePick } from "@/lib/use-drive-pick";
import { DriveIcon } from "./docs/drive-icon";
import { uploadError } from "@/pages/datahub/attachment-field";
import { del, post, put, taskPath, useAct, usePeopleByIds, WS } from "./api";
import { DocDialog } from "./docs/doc-dialog";
import { RegionEditor } from "./region-editor";
import { DialogFoot, DialogHead } from "./choice-chip";
import { FIELD_LABEL, PRIORITY_LABEL, recurrenceText, STATUS_LABEL, vnDateOf, vnStamp, weekdayName } from "./model";
import type { AttachmentRef, HistoryItem, RecurrenceOut, RecurrenceRule, TagRef, TaskContent, DriveItem } from "./types";

/**
 * The one mould of the task dialogs (Module 12 V1-B): 300px wide, a title, one line saying what happens after, the fields, then the buttons (the quiet one left, the main one right).
 * Required fields carry a * in their label.
 */
export function TaskDialog({ title, subtitle, onClose, children, actions }: { title: string; subtitle?: string; onClose: () => void; children: React.ReactNode; actions: React.ReactNode }) {
  return (
    <Modal title={title} open onClose={onClose} maxWidth="max-w-[340px]" headerNode={<DialogHead title={title} subtitle={subtitle} />} footer={<DialogFoot>{actions}</DialogFoot>}>
      <div className="flex flex-col gap-3">{children}</div>
    </Modal>
  );
}

/** A question with a text box (a reason for cancelling, returning, refusing). */
export function ReasonDialog({ title, subtitle, label, confirmLabel, required, danger, onConfirm, onClose }: { title: string; subtitle?: string; label: string; confirmLabel: string; required?: boolean; danger?: boolean; onConfirm: (text: string) => void | Promise<void>; onClose: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <TaskDialog title={title} subtitle={subtitle} onClose={onClose} actions={<>
      <Button variant="ghost" onClick={onClose}>Đóng</Button>
      <Button variant={danger ? "danger" : "primary"} loading={busy} disabled={required && !text.trim()} onClick={async () => { setBusy(true); try { await onConfirm(text.trim()); } finally { setBusy(false); } }}>{confirmLabel}</Button>
    </>}>
      <Field label={label} required={required}><Textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={500} autoFocus aria-label={label} /></Field>
    </TaskDialog>
  );
}

// ---- Mô tả / Kết quả -------------------------------------------------------------------------------------------------------------------------

const HINTS = ["Xong thì có gì? · Việc từ đâu, ai yêu cầu? · Cần file nào? · Đã làm tới đâu?"];
const MEETING_HINTS = ["Ghi biên bản họp. Gõ / để chèn checklist…"];

/** The editor of one region of a task (Mô tả, Kết quả): the shared Notion-style editor (`RegionEditor`), files kept on the task. */
export function RichField({ taskId, region, label, title, content, editable, meeting, attachments, drive }: { /** Files and Drive links of the region: their buttons share one row with the history button under the text. */ attachments?: AttachmentRef[]; drive?: DriveItem[]; /** A meeting: the result region is the minutes. */ meeting?: boolean; taskId: string; region: "description" | "result"; label: string; /** The heading shown above the text (the format bar sits at its right). */ title?: string; content: TaskContent | undefined; editable: boolean }) {
  const qc = useQueryClient();
  const attach = {
    upload: async (file: File) => {
      const f = await uploadFile(file);
      await post(taskPath(taskId, "/attachments"), { file_id: f.id, region });
      void qc.invalidateQueries({ queryKey: [WS, "task", taskId] });
      return { id: f.id, filename: f.filename, size_bytes: f.size_bytes };
    },
    download: async (fileId: string) => {
      try {
        const r = await api<{ url: string }>("GET", taskPath(taskId, `/attachments/${fileId}/download-url`));
        window.open(r.url, "_blank", "noopener");
      } catch (e) {
        notify.error(e instanceof Error ? e.message : "Không tải được file.");
      }
    },
  };
  return (
    <RegionEditor
      object={{ type: "task", id: taskId }}
      region={region}
      label={label}
      title={title}
      testid={`editor-${region}`}
      content={content?.content ?? null}
      version={content?.version ?? 0}
      editable={editable}
      hints={region === "description" ? HINTS : meeting ? MEETING_HINTS : undefined}
      attach={attach}
      footer={attachments ? (history) => <Attachments taskId={taskId} region={region} items={attachments} drive={drive} editable={editable} leading={history} /> : undefined}
      save={async (json, text, version) => (await put<{ version: number }>(taskPath(taskId, `/content/${region}`), { text, json, version })).version}
      reload={async () => {
        const fresh = await api<{ contents: TaskContent[] }>("GET", taskPath(taskId));
        const c = fresh.contents.find((x) => x.region === region);
        return { content: c?.content ?? null, version: c?.version ?? 0 };
      }}
      onSaved={() => void qc.invalidateQueries({ queryKey: [WS, "history", taskId] })}
    />
  );
}

// ---- đính kèm --------------------------------------------------------------------------------------------------------------------------------

const sizeText = (b: number): string => (b >= 1_048_576 ? `${(b / 1_048_576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`);

interface DriveRef { doc_id: string; name: string; url: string; drive_icon: string | null }

/** The Drive links of a task come with the task (`drive` of workspace.task.get), for a task with or without a list. */
const driveOf = (items: DriveItem[], region: "description" | "result"): DriveRef[] => items.filter((d) => d.region === region).map((d) => ({ doc_id: d.doc_id, name: d.name, url: d.url, drive_icon: d.drive_icon ?? null }));

export function Attachments({ taskId, region, items, drive: driveItems = [], editable, leading }: { /** First in the row of buttons (the history button). */ leading?: React.ReactNode; taskId: string; region: "description" | "result"; items: AttachmentRef[]; drive?: DriveItem[]; editable: boolean }) {
  const act = useAct();
  const drive = useDrivePick();
  const [local, setLocal] = useState<DriveRef[]>([]);
  const listed = driveOf(driveItems, region);
  const links = [...listed, ...local.filter((l) => !listed.some((x) => x.doc_id === l.doc_id))];
  const [paste, setPaste] = useState("");
  const [sending, setSending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string[]>([]);
  const mine = items.filter((a) => a.region === region);
  const [docId, setDocId] = useState<string | null>(null);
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
  const addDrive = async (b: { url: string; name?: string; drive_file_id?: string; drive_mime?: string }) => {
    const r = await act(() => post<DriveRef & { url: string }>(taskPath(taskId, "/drive"), { region, ...b }));
    if (r) setLocal((l) => [...l, { doc_id: r.doc_id, name: r.name, url: r.url, drive_icon: r.drive_icon }]);
  };
  const chooseDrive = async () => {
    for (const f of await drive.pick()) await addDrive({ url: f.url, name: f.name || undefined, drive_file_id: f.id, drive_mime: f.mime || undefined });
  };
  const pasteLink = async (text: string) => {
    setSending(true);
    try { await pasteLinkNow(text); } finally { setSending(false); }
  };
  const pasteLinkNow = async (text: string) => {
    const url = text.trim();
    if (!url) return;
    if (!isDriveLink(url)) { notify.error("Chỉ nhận link Google Drive, Docs, Sheets, Slides hoặc Forms."); return; }
    setPaste("");
    // The name comes from Drive; when it cannot be read the server keeps the plain link with a generic name.
    const r = await resolveDriveLink(url).catch(() => null);
    await addDrive({ url, ...(r?.resolved && r.name ? { name: r.name } : {}), ...(r?.drive_file_id ? { drive_file_id: r.drive_file_id } : {}), ...(r?.mime ? { drive_mime: r.mime } : {}) });
  };
  const removeDrive = async (d: DriveRef) => {
    await act(() => del(taskPath(taskId, `/drive/${d.doc_id}`)));
    setLocal((l) => l.filter((x) => x.doc_id !== d.doc_id));
  };
  const download = async (a: AttachmentRef) => {
    try {
      const r = await api<{ url: string }>("GET", taskPath(taskId, `/attachments/${a.file_id}/download-url`));
      window.open(r.url, "_blank", "noopener");
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Không tải được file.");
    }
  };
  if (!leading && !editable && mine.length === 0 && links.length === 0) return null;
  const iconBtn = "!min-h-8 !px-2 text-muted-foreground";
  return (
    <div className="flex flex-col gap-1.5" data-testid={`attachments-${region}`}>
      <div className="flex items-center justify-end gap-1" data-testid={`attachments-bar-${region}`}>
        {leading}
        {editable && (
          <>
            <input ref={input} type="file" multiple hidden onChange={(e) => void upload(e.target.files)} data-testid={`file-input-${region}`} />
            <Button variant="ghost" className={iconBtn} aria-label="Đính kèm file" title="Đính kèm file" onClick={() => input.current?.click()}><Paperclip size={15} aria-hidden /></Button>
            <DriveSlot region={region} drive={drive} iconBtn={iconBtn} paste={paste} setPaste={setPaste} sending={sending} onPick={() => void chooseDrive()} onPasteLink={pasteLink} />
          </>
        )}
      </div>
      {mine.map((a) => (
        <div key={a.file_id} className="flex min-h-11 items-center gap-2 rounded-lg border border-border-soft bg-card px-2.5 text-sm sm:min-h-9" data-testid="attachment">
          <Paperclip size={14} className="shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1 truncate" title={a.filename}>{a.filename}</span>
          {a.doc_id && a.version !== null && <button type="button" className="shrink-0 rounded-full border border-border-soft bg-muted px-2 py-0.5 text-xs tabular-nums text-muted-foreground hover:bg-border" aria-label={`Phiên bản ${a.version} của ${a.filename}, mở lịch sử phiên bản`} title="Lịch sử phiên bản" data-testid="attachment-version" onClick={() => setDocId(a.doc_id)}>v{a.version}</button>}
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{sizeText(a.size_bytes)}</span>
          {a.download_blocked ? (
            a.doc_id && <Button variant="ghost" className="!px-2" aria-label={`Xem trước ${a.filename}`} data-testid="attachment-preview" onClick={() => setDocId(a.doc_id)}><Eye size={15} aria-hidden /></Button>
          ) : (
            <Button variant="ghost" className="!px-2" aria-label={`Tải về ${a.filename}`} onClick={() => void download(a)}><Download size={15} aria-hidden /></Button>
          )}
          {editable && <Button variant="ghost" className="!px-2" aria-label={`Gỡ ${a.filename}`} onClick={() => void act(() => del(taskPath(taskId, `/attachments/${a.file_id}`)))}><X size={15} aria-hidden /></Button>}
        </div>
      ))}
      {links.map((d) => (
        <div key={d.doc_id} className="flex min-h-11 items-center gap-2 rounded-lg border border-border-soft bg-card px-2.5 text-sm sm:min-h-9" data-testid="attachment-drive">
          <DriveIcon icon={d.drive_icon} size={14} className="shrink-0 text-muted-foreground" />
          <a href={d.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate hover:underline" title={d.name}>{d.name}</a>
          <ExternalLink size={13} className="shrink-0 text-faint" aria-hidden />
          {editable && <Button variant="ghost" className="!px-2" aria-label={`Gỡ ${d.name}`} onClick={() => void removeDrive(d)}><X size={15} aria-hidden /></Button>}
        </div>
      ))}
      {busy.map((n) => <div key={n} className="px-2.5 text-xs text-muted-foreground">Đang tải lên {n}…</div>)}
      {docId && <DocDialog id={docId} onClose={() => setDocId(null)} onOpenTask={() => setDocId(null)} />}
    </div>
  );
}

/**
 * The Google Drive button of an attachment row, one small icon at the right. The box to paste a link opens to the LEFT of the icon (over the other buttons, not pushing anything) when the mouse
 * is on the icon or the keyboard is in it; it folds 300ms after the mouse leaves, unless it holds focus or text or is sending. Esc folds it. Click: the Google Picker when it is there, else the box
 * opens with the cursor in it. A touch screen has no hover: the first tap opens the box, the second opens the Picker.
 */
function DriveSlot({ region, drive, iconBtn, paste, setPaste, sending, onPick, onPasteLink }: { region: string; drive: ReturnType<typeof useDrivePick>; iconBtn: string; paste: string; setPaste: (v: string) => void; sending: boolean; onPick: () => void; onPasteLink: (text: string) => Promise<void> }) {
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [tap, setTap] = useState(false);
  const [want, setWant] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const last = useRef<{ type: string; open: boolean }>({ type: "mouse", open: false });
  useEffect(() => { if (want > 0) field.current?.focus(); }, [want]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const open = hover || focus || tap || paste !== "" || sending;
  const enter = () => { if (timer.current) clearTimeout(timer.current); setHover(true); };
  const leave = () => { if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => setHover(false), 300); };
  const fold = () => { setHover(false); setTap(false); setPaste(""); if (box.current?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur(); };
  const submit = async (text: string) => { await onPasteLink(text); fold(); };
  const label = "Dán link Google Drive";
  return (
    <div ref={box} className="relative flex items-center" onPointerEnter={(e) => { if (e.pointerType !== "touch") enter(); }} onPointerLeave={(e) => { if (e.pointerType !== "touch") leave(); }}
      onFocusCapture={() => setFocus(true)} onBlurCapture={(e) => { if (!box.current?.contains(e.relatedTarget as Node | null)) { setFocus(false); setTap(false); } }}
      onKeyDown={(e) => { if (e.key === "Escape" && open) { e.stopPropagation(); fold(); } }}>
      <Button variant="ghost" className={iconBtn} aria-label={drive.shown ? "Chọn từ Google Drive hoặc dán link" : label} aria-expanded={open} title={drive.shown ? drive.title : label} loading={drive.busy}
        data-testid={drive.shown ? `drive-pick-${region}` : `drive-paste-open-${region}`}
        onPointerDown={(e) => { last.current = { type: e.pointerType, open }; }}
        onClick={() => {
          if (last.current.type === "touch" && !last.current.open) { setTap(true); return; }
          last.current = { type: "mouse", open };
          if (drive.shown) onPick(); else { setTap(true); setWant((n) => n + 1); }
        }}><HardDrive size={15} aria-hidden /></Button>
      <div className={cn("absolute right-full top-1/2 z-10 mr-1 -translate-y-1/2 overflow-hidden rounded-xl bg-card p-[3px] motion-reduce:![transition:none]", open ? "visible w-[226px] opacity-100 [transition:width_200ms_ease-out,opacity_200ms_ease-out,visibility_0s]" : "invisible w-0 opacity-0 [transition:width_200ms_ease-out,opacity_200ms_ease-out,visibility_0s_200ms]")} aria-hidden={!open}>
        <Input ref={field} value={paste} onChange={(e) => setPaste(e.target.value)} onPaste={(e) => { const t = e.clipboardData.getData("text/plain"); if (isDriveLink(t)) { e.preventDefault(); void submit(t); } }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void submit(paste); } }} placeholder={label} aria-label={label} tabIndex={open ? 0 : -1} className="!h-8 !w-[220px] !min-w-0 !text-xs" data-testid={`drive-paste-${region}`} />
      </div>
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
    const t = await act(() => post<TagRef>("/workspace/tags/ensure", { path: q.trim(), scope }));
    if (t) { await add(t.id); setQ(""); }
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {tags.map((t) => (
        <span key={t.id} className="inline-flex min-h-7 items-center gap-1 rounded-full border border-border-soft bg-muted px-2 text-xs" data-testid="tag-chip">
          #{t.path ?? t.name}{t.scope === "personal" && <span className="text-faint">(riêng)</span>}
          {editable && <button type="button" aria-label={`Bỏ tag ${t.name}`} className="grid size-6 place-items-center rounded-full hover:bg-card" onClick={() => void act(() => del(taskPath(taskId, `/tags/${t.id}`)))}><X size={12} aria-hidden /></button>}
        </span>
      ))}
      {tags.length === 0 && !editable && <span className="text-muted-foreground">Chưa có</span>}
      {editable && (
        <Popover label="Thêm tag" open={open} onOpenChange={setOpen} width="w-[18rem]" modal trigger={<Button variant="ghost" className="!min-h-8 !-ml-2 !px-2 !text-[13px] !font-normal text-primary">+ Tag</Button>}>
          <div className="flex flex-col gap-2">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm hoặc tạo tag" aria-label="Tên tag" autoFocus maxLength={400} />
            <ul className="flex max-h-48 flex-col overflow-y-auto">
              {(all.data?.items ?? []).filter((t) => !have.has(t.id)).map((t) => (
                <li key={t.id}><button type="button" className="flex min-h-11 w-full items-center justify-between rounded-lg px-2 text-left hover:bg-primary-soft sm:min-h-8" onClick={() => void add(t.id)}><span>#{t.path ?? t.name}</span><span className="text-xs text-faint">{t.scope === "personal" ? "riêng" : "chung"}</span></button></li>
              ))}
            </ul>
            {q.trim() && !(all.data?.items ?? []).some((t) => (t.path ?? t.name).toLowerCase() === q.trim().toLowerCase()) && (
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
  const trigger = <Button variant="ghost" className="!min-h-8 !-ml-2 !px-2 !text-[13px] !font-normal" disabled={!editable} aria-label="Đặt lặp">{text}</Button>;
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
  if (field === "plan_start" || field === "plan_end" || field === "due_at" || field === "completed_at") return vnStamp(String(v));
  if (field === "is_private") return v === true ? "bật" : "tắt";
  if (field === "current_approver_id") return people.get(String(v))?.full_name ?? "một người";
  if (field === "row_id" || field === "row_table_id") return "một dòng";
  if (Array.isArray(v)) return v.length === 0 ? "trống" : v.map((x) => (typeof x === "string" ? (people.get(x)?.full_name ?? (field === "watchers" || field === "pending_approver_ids" ? "một người" : x)) : typeof x === "object" && x ? valueText(field, x, people) : String(x))).filter(Boolean).join(", ") || `${v.length} mục`;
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
  const ids = items.flatMap((h) => [h.actor_id, ...[h.old, h.new].flatMap((x) => (x && typeof x === "object" ? [(x as { user_id?: string }).user_id] : typeof x === "string" && (h.field === "assignee_id" || h.field === "assigner_id" || h.field === "current_approver_id") ? [x] : Array.isArray(x) && (h.field === "watchers" || h.field === "pending_approver_ids") ? (x as unknown[]).filter((y): y is string => typeof y === "string") : []))]);
  const people = usePeopleByIds(ids);
  if (items.length === 0) return <p className="text-sm text-muted-foreground">Chưa có thay đổi nào.</p>;
  const list = [...items].reverse();
  return (
    <ol className="flex flex-col" data-testid="history">
      {list.map((h, i) => {
        const who = h.actor_name ?? "Hệ thống";
        const label = FIELD_LABEL[h.field] ?? h.field;
        const from = valueText(h.field, h.old, people);
        const to = valueText(h.field, h.new, people);
        const via = h.via && h.via !== "web" ? (h.connection_name ? ` qua ${h.connection_name}` : ` qua ${h.via === "mcp" ? "AI" : h.via}`) : "";
        return (
          <li key={h.id} className="relative pb-4 pl-5 text-[13px] [overflow-wrap:anywhere]">
            <span aria-hidden className="absolute left-0 top-[7px] size-2 rounded-full bg-border" />
            {i < list.length - 1 && <span aria-hidden className="absolute bottom-0 left-[3.5px] top-[17px] w-px bg-border-soft" />}
            <div><span className="font-medium">{who}{via}</span> · {label}{h.old !== null && h.old !== undefined ? <>: {from} → {to}</> : <>: {to}</>}</div>
            <time dateTime={h.at} title={vnStamp(h.at)} className="text-xs tabular-nums text-muted-foreground">{formatWhen(h.at)}</time>
          </li>
        );
      })}
    </ol>
  );
}

export const ApprovalKind: Record<string, string> = { approve: "Đã duyệt", return: "Trả lại", forward: "Chuyển tiếp", approve_forward: "Duyệt và chuyển tiếp", submit: "Báo xong", reassign: "Đổi người duyệt" };
export const dayOf = vnDateOf;
export { Badge };
