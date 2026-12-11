import { Download, ExternalLink, Pencil, RotateCcw, ShieldCheck, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, ConfirmDialog, Field, Input, Modal, Textarea } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { saveFromUrl, storageAddress, uploadFile } from "@/lib/datahub/api";
import { uploadError } from "@/pages/datahub/attachment-field";
import { del, patch, post, useAct } from "../api";
import { docDownloadUrl, useDoc, useDocView } from "./api";
import { PermsDialog } from "./doc-perms";
import { canRetryText, kindLabel, sizeText, sourceLabel, textLabel, whenText, type DocDetail, type DocVersion } from "./model";

/** One document opened: the preview (image, PDF, the extracted text of an office file, a Drive link), the actions of the person and the history of versions. */
export function DocDialog({ id, onClose, onOpenTask }: { id: string; onClose: () => void; onOpenTask: (id: string) => void }) {
  const q = useDoc(id);
  const act = useAct();
  const [vno, setVno] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [newVersion, setNewVersion] = useState(false);
  const [perms, setPerms] = useState(false);
  const [confirm, setConfirm] = useState<"doc" | DocVersion | null>(null);
  const d = q.data;

  const download = async (versionNo?: number) => {
    try {
      const r = await docDownloadUrl(id, versionNo);
      saveFromUrl(r.url, r.filename);
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Không tải được file.");
    }
  };

  return (
    <Modal title={d?.name ?? "Tài liệu"} open onClose={onClose} wide>
      {q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không mở được tài liệu" />
      ) : !d ? (
        <div className="flex flex-col gap-2"><Skeleton className="h-6 w-1/2" /><Skeleton className="h-64 w-full" /></div>
      ) : (
        <div className="flex flex-col gap-4" data-testid="doc-dialog">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {d.version !== null && <Badge tone="muted" className="tabular-nums" data-testid="doc-dialog-version">v{d.version}</Badge>}
            <span>{kindLabel(d)}</span>
            {d.kind === "file" && <span className="tabular-nums">{sizeText(d.size_bytes)}</span>}
            <span>{d.uploaded_by.name ?? "—"}</span>
            <span className="tabular-nums">{whenText(d.updated_at)}</span>
            {d.source === "task" && d.task ? <button type="button" className="text-primary hover:underline" onClick={() => onOpenTask(d.task!.id)}>{sourceLabel(d)}</button> : <span>{sourceLabel(d)}</span>}
            {d.block_download && <Badge tone="warn" data-testid="doc-blocked">Chặn tải về</Badge>}
            {textLabel(d.text) && <Badge tone={textLabel(d.text)!.tone === "bad" ? "bad" : textLabel(d.text)!.tone === "warn" ? "warn" : "muted"}>{textLabel(d.text)!.label}</Badge>}
          </div>
          {d.note && <p className="text-sm [overflow-wrap:anywhere]">{d.note}</p>}
          <div className="flex flex-wrap gap-2" data-testid="doc-actions">
            {d.can.download && d.kind === "file" && <Button variant="secondary" onClick={() => void download(vno ?? undefined)} data-testid="doc-download"><Download size={15} aria-hidden />Tải về</Button>}
            {d.kind === "drive" && d.drive_url && <a className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border px-3 text-sm hover:bg-muted sm:min-h-9" href={d.drive_url} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} aria-hidden />Mở trên Google Drive</a>}
            {d.can.new_version && d.kind === "file" && <Button variant="secondary" onClick={() => setNewVersion(true)} data-testid="doc-new-version"><Upload size={15} aria-hidden />Tải phiên bản mới</Button>}
            {d.can.edit && <Button variant="secondary" onClick={() => setEditing((x) => !x)} data-testid="doc-edit"><Pencil size={15} aria-hidden />Đổi tên, ghi chú</Button>}
            {canRetryText(d) && <Button variant="secondary" onClick={() => void act(() => post(`/workspace/docs/${id}/text/retry`))} data-testid="doc-retry"><RotateCcw size={15} aria-hidden />Thử lại</Button>}
            {d.can.set_perms && <Button variant="secondary" onClick={() => setPerms(true)} data-testid="doc-perms"><ShieldCheck size={15} aria-hidden />Quyền</Button>}
            {d.can.delete && <Button variant="ghost" onClick={() => setConfirm("doc")} data-testid="doc-delete"><Trash2 size={15} aria-hidden />Xoá</Button>}
          </div>
          {editing && <EditForm d={d} onDone={() => setEditing(false)} />}
          <Preview id={id} d={d} vno={vno} />
          {d.kind === "file" && d.versions.length > 0 && (
            <section aria-label="Lịch sử phiên bản" className="flex flex-col gap-1.5" data-testid="doc-versions">
              <h3 className="text-sm font-semibold">Phiên bản</h3>
              {d.versions.map((v) => (
                <div key={v.file_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border-soft bg-card px-3 py-2 text-sm" data-testid="doc-version-row">
                  <Badge tone={v.is_current ? "primary" : "muted"} className="tabular-nums">v{v.version}</Badge>
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <span className="block truncate" title={v.filename}>{v.filename}</span>
                    <span className="block text-xs text-muted-foreground">{v.uploaded_by_name ?? "—"} · {whenText(v.created_at)} · {sizeText(v.size_bytes)}{v.note ? ` · ${v.note}` : ""}</span>
                  </span>
                  <span className="flex flex-wrap gap-1">
                    <Button variant="ghost" className="!px-2" aria-pressed={(vno ?? d.version) === v.version} onClick={() => setVno(v.is_current ? null : v.version)}>Xem</Button>
                    {d.can.download && <Button variant="ghost" className="!px-2" aria-label={`Tải phiên bản ${v.version}`} onClick={() => void download(v.version)}><Download size={15} aria-hidden /></Button>}
                    {d.can.edit && !v.is_current && <Button variant="ghost" onClick={() => void act(() => post(`/workspace/docs/${id}/versions/${v.version}/restore`)).then(() => setVno(null))} data-testid="version-restore">Khôi phục</Button>}
                    {d.can.edit && !v.is_current && <Button variant="ghost" className="!px-2" aria-label={`Xoá phiên bản ${v.version}`} onClick={() => setConfirm(v)}><Trash2 size={15} aria-hidden /></Button>}
                  </span>
                </div>
              ))}
            </section>
          )}
        </div>
      )}
      {newVersion && d && <NewVersion id={id} onClose={() => setNewVersion(false)} />}
      {perms && d && <PermsDialog d={d} onClose={() => setPerms(false)} />}
      {confirm === "doc" && <ConfirmDialog title="Xoá tài liệu?" message="Tài liệu và mọi phiên bản vào thùng rác. File đính kèm ở việc cũng được gỡ khỏi việc." confirmLabel="Xoá" onClose={() => setConfirm(null)} onConfirm={() => void act(() => del(`/workspace/docs/${id}`)).then((r) => { setConfirm(null); if (r) onClose(); })} />}
      {confirm && confirm !== "doc" && <ConfirmDialog title={`Xoá phiên bản ${confirm.version}?`} message="Bản này vào thùng rác; các phiên bản khác giữ nguyên." confirmLabel="Xoá" onClose={() => setConfirm(null)} onConfirm={() => { const v = confirm; void act(() => del(`/workspace/docs/${id}/versions/${v.version}`)).then(() => { setConfirm(null); setVno(null); }); }} />}
    </Modal>
  );
}

function Preview({ id, d, vno }: { id: string; d: DocDetail; vno: number | null }) {
  const v = useDocView(id, vno);
  if (v.isError) return <ErrorState error={v.error} onRetry={() => void v.refetch()} title="Không xem trước được" />;
  if (!v.data) return <Skeleton className="h-64 w-full" />;
  const x = v.data;
  return (
    <div className="min-h-40 rounded-card border border-border bg-muted p-2" data-testid="doc-preview" data-mode={x.mode}>
      {x.mode === "inline" && x.url ? (
        (x.content_type ?? "").startsWith("image/") ? <img src={storageAddress(x.url)} alt={x.filename ?? d.name} className="mx-auto max-h-[65vh] max-w-full object-contain" /> : <iframe title={`Xem trước ${x.filename ?? d.name}`} src={storageAddress(x.url)} className="h-[65vh] w-full rounded bg-card" />
      ) : x.mode === "text" ? (
        x.text_status === "pending" ? <p className="p-3 text-sm text-muted-foreground">Đang trích văn bản để xem trước…</p>
        : x.text ? <div><pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap rounded bg-card p-3 text-sm [overflow-wrap:anywhere]" data-testid="doc-preview-text">{x.text}</pre>{x.text_truncated && <p className="px-1 pt-1 text-xs text-warn">Chỉ hiện phần đầu của văn bản.</p>}</div>
        : <p className="p-3 text-sm text-muted-foreground">{x.text_status === "failed" ? "Không trích được văn bản của file này." : "File này không có văn bản để xem trước."}</p>
      ) : x.mode === "link" && x.url ? (
        <p className="p-3 text-sm">Link Google Drive: <a className="text-primary hover:underline [overflow-wrap:anywhere]" href={x.url} target="_blank" rel="noopener noreferrer">{x.url}</a></p>
      ) : (
        <p className="p-3 text-sm text-muted-foreground">Không xem trước được loại file này.{x.can_download ? " Tải về để mở." : ""}</p>
      )}
    </div>
  );
}

function EditForm({ d, onDone }: { d: DocDetail; onDone: () => void }) {
  const act = useAct();
  const [name, setName] = useState(d.name);
  const [note, setNote] = useState(d.note ?? "");
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-col gap-2 rounded-card border border-border-soft p-3" data-testid="doc-edit-form">
      <Field label="Tên tài liệu"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} aria-label="Tên tài liệu" /></Field>
      <Field label="Ghi chú"><Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={2000} aria-label="Ghi chú" /></Field>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>Đóng</Button>
        <Button loading={busy} disabled={!name.trim()} onClick={async () => { setBusy(true); try { const r = await act(() => patch(`/workspace/docs/${d.id}`, { name: name.trim(), note: note.trim() || null, version: d.row_version })); if (r) onDone(); } finally { setBusy(false); } }}>Lưu</Button>
      </div>
    </div>
  );
}

function NewVersion({ id, onClose }: { id: string; onClose: () => void }) {
  const act = useAct();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const up = await uploadFile(file);
      const r = await act(() => post(`/workspace/docs/${id}/versions`, { file_id: up.id, note: note.trim() || undefined }));
      if (r) onClose();
    } catch (e) {
      notify.error(uploadError(e, file.name));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Tải phiên bản mới" open onClose={onClose}>
      <div className="flex flex-col gap-3">
        <input ref={input} type="file" hidden data-testid="version-file-input" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => input.current?.click()}><Upload size={15} aria-hidden />Chọn file</Button>
          <span className="min-w-0 truncate text-sm text-muted-foreground">{file ? `${file.name} (${sizeText(file.size)})` : "Chưa chọn file"}</span>
        </div>
        <Field label="Ghi chú thay đổi"><Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={2000} aria-label="Ghi chú thay đổi" /></Field>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Đóng</Button>
          <Button loading={busy} disabled={!file} onClick={() => void go()} data-testid="version-submit">Tải lên</Button>
        </div>
      </div>
    </Modal>
  );
}
