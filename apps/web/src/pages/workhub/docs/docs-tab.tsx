import { idFromPath } from "@soe/shared";
import { ExternalLink, FileText, HardDrive, SlidersHorizontal, Upload } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, Input, Select } from "@/components/ui/form";
import { FilterSearch } from "@/components/ui/filter-bar";
import { Popover } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, FilteredEmptyState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { uploadFile } from "@/lib/datahub/api";
import { useDrivePick } from "@/lib/use-drive-pick";
import { DriveIcon } from "./drive-icon";
import { cn } from "@/lib/utils";
import { uploadError } from "@/pages/datahub/attachment-field";
import { post, useAct } from "../api";
import type { ListDetail } from "../types";
import { useListDocs } from "./api";
import { DocDialog } from "./doc-dialog";
import { isFiltered, kindLabel, NO_FILTERS, rankByMatch, sizeText, snippetParts, sourceLabel, textLabel, whenText, type DocFilters, type DocItem } from "./model";

const DOC_ID = (s: string | null) => (s ? idFromPath(s) : null);

/** The tab Tài liệu of a list (design module10 2.5): the files and Drive links of the list, with the filters, the search inside the files, the upload and the preview. */
export function ListDocs({ list, doc, onDoc, onOpenTask }: { list: ListDetail; doc: string; onDoc: (path: string | null) => void; onOpenTask: (id: string) => void }) {
  const [text, setText] = useState("");
  const [f, setF] = useState<DocFilters>(NO_FILTERS);
  const base = useListDocs(list.id, NO_FILTERS, "");
  const q = useListDocs(list.id, f, text);
  const searching = !!text.trim();
  const act = useAct();
  const input = useRef<HTMLInputElement>(null);
  const drive = useDrivePick();
  const [busy, setBusy] = useState<string[]>([]);
  const [drag, setDrag] = useState(false);
  // On a narrow screen the filters fold behind one button so the list stays in view.
  const open = list.status === "active" || list.status === "paused";

  const options = useMemo(() => {
    const items = base.items;
    const people = new Map<string, string>();
    const tasks = new Map<string, string>();
    for (const d of items) {
      if (d.uploaded_by.id) people.set(d.uploaded_by.id, d.uploaded_by.name ?? "…");
      if (d.task) tasks.set(d.task.id, d.task.name);
    }
    return { people: [...people], tasks: [...tasks] };
  }, [base.items]);

  const upload = async (files: FileList | File[] | null) => {
    for (const file of Array.from(files ?? [])) {
      setBusy((b) => [...b, file.name]);
      try {
        const up = await uploadFile(file);
        await act(() => post("/workspace/docs", { list_id: list.id, file_id: up.id }));
      } catch (e) {
        notify.error(uploadError(e, file.name));
      } finally {
        setBusy((b) => b.filter((x) => x !== file.name));
      }
    }
    if (input.current) input.current.value = "";
  };

  const chooseDrive = async () => {
    for (const f of await drive.pick()) await act(() => post("/workspace/docs/links", { list_id: list.id, url: f.url, ...(f.name ? { name: f.name } : {}), drive_file_id: f.id, ...(f.mime ? { drive_mime: f.mime } : {}) }));
  };

  const items = searching ? rankByMatch(q.items) : q.items;
  const set = (k: keyof DocFilters) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const clear = () => { setText(""); setF(NO_FILTERS); };

  return (
    <div
      className={cn("flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto rounded-card", drag && "ring-2 ring-primary ring-offset-2")}
      data-testid="list-docs"
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDrag(true); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDrag(false); }}
      onDrop={(e) => { if (e.dataTransfer.files.length > 0) { e.preventDefault(); setDrag(false); void upload(e.dataTransfer.files); } }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <input ref={input} type="file" multiple hidden data-testid="docs-file-input" onChange={(e) => void upload(e.target.files)} />
        <div className="min-w-48 flex-1"><FilterSearch value={text} onChange={setText} placeholder="Tìm theo tên, ghi chú, việc, nội dung file" label="Tìm tài liệu" testid="docs-search" className="lg:w-full" /></div>
        <Select value={f.kind} onChange={(e) => set("kind")(e.target.value)} aria-label="Lọc theo loại" disabled={searching} className="!w-auto min-w-28"><option value="">Loại</option><option value="file">File</option><option value="drive">Link Drive</option></Select>
        <Select value={f.uploader} onChange={(e) => set("uploader")(e.target.value)} aria-label="Lọc theo người tải" disabled={searching} className="!w-auto min-w-28"><option value="">Người tải</option>{options.people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select>
        <Popover label="Lọc tài liệu" width="w-72" trigger={<Button variant="secondary" data-testid="docs-filters-toggle"><SlidersHorizontal size={15} aria-hidden />Lọc{isFiltered(f) ? " (đang lọc)" : ""}</Button>}>
          <div className="flex flex-col gap-2" data-testid="docs-filters">
            <Select value={f.source} onChange={(e) => set("source")(e.target.value)} aria-label="Lọc theo nguồn" disabled={searching} className="!w-auto min-w-36"><option value="">Mọi nguồn</option><option value="task">Đính kèm ở việc</option><option value="upload">Tải riêng</option></Select>
            <Select value={f.task} onChange={(e) => set("task")(e.target.value)} aria-label="Lọc theo việc" disabled={searching} className="!w-auto min-w-36"><option value="">Mọi việc</option>{options.tasks.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select>
            {list.sections.length > 0 && <Select value={f.section} onChange={(e) => set("section")(e.target.value)} aria-label="Lọc theo nhóm công việc" disabled={searching} className="!w-auto min-w-36"><option value="">Mọi nhóm</option>{list.sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>}
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">Cập nhật từ ngày<Input type="date" value={f.from} onChange={(e) => set("from")(e.target.value)} aria-label="Cập nhật từ ngày" disabled={searching} className="!w-auto" /></label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">Cập nhật đến ngày<Input type="date" value={f.to} onChange={(e) => set("to")(e.target.value)} aria-label="Cập nhật đến ngày" disabled={searching} className="!w-auto" /></label>
          </div>
        </Popover>
        <Button onClick={() => input.current?.click()} data-testid="docs-upload"><Upload size={15} aria-hidden />Tải tài liệu lên</Button>
        {drive.available && open && <Button variant="secondary" loading={drive.busy} onClick={() => void chooseDrive()} data-testid="docs-drive-pick"><HardDrive size={15} aria-hidden />Chọn từ Google Drive</Button>}
      </div>
      {(searching || busy.length > 0) && <div className="flex flex-wrap items-center gap-2">
        {busy.map((n) => <span key={n} className="text-xs text-muted-foreground">Đang tải lên {n}…</span>)}
        {searching && !q.isLoading && !q.isError && <span className="text-xs text-muted-foreground" data-testid="docs-result-count">{items.length} kết quả · tên khớp xếp trước, khớp trong nội dung xếp sau</span>}
      </div>}
      {q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không tải được tài liệu" />
      ) : q.isLoading ? (
        <div className="flex flex-col gap-2"><Skeleton className="h-14 w-full" /><Skeleton className="h-14 w-full" /></div>
      ) : items.length === 0 ? (
        searching || isFiltered(f) ? <FilteredEmptyState onClear={clear} /> : <EmptyState title="List này chưa có tài liệu" hint={open ? "Tải file lên hoặc kéo thả vào đây; file đính kèm ở việc tự vào đây." : undefined} />
      ) : (
        <div className="shrink-0 overflow-hidden rounded-card border border-border-soft bg-card" data-testid="docs-table">
          <div className="hidden px-3 py-2 text-xs font-medium text-muted-foreground sm:grid sm:grid-cols-[minmax(0,1fr)_9rem_2.5rem_5.5rem_7.5rem] sm:gap-3" aria-hidden><span>Tài liệu</span><span>Nguồn</span><span>Bản</span><span>Người tải</span><span className="text-right">Cập nhật</span></div>
          <ul className="divide-y divide-border-soft border-t border-border-soft" data-testid="docs-list">
            {items.map((d) => <DocRow key={d.id} d={d} searching={searching} onOpen={() => onDoc(d.id)} onTask={onOpenTask} />)}
          </ul>
        </div>
      )}
      {!searching && q.hasNextPage && <Button variant="secondary" className="self-center" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()} data-testid="docs-more">Xem thêm</Button>}
      {DOC_ID(doc) && <DocDialog id={DOC_ID(doc)!} onClose={() => onDoc(null)} onOpenTask={onOpenTask} />}
    </div>
  );
}

const EXT_TONE: Record<string, string> = { XLSX: "bg-ok-bg text-ok", XLS: "bg-ok-bg text-ok", CSV: "bg-ok-bg text-ok", PDF: "bg-bad-bg text-bad", DOCX: "bg-info-bg text-info", DOC: "bg-info-bg text-info", PPTX: "bg-warn-bg text-warn", PPT: "bg-warn-bg text-warn" };
const extOf = (name: string) => (name.includes(".") ? name.split(".").pop()!.slice(0, 4).toUpperCase() : "");

function DocRow({ d, searching, onOpen, onTask }: { d: DocItem; searching: boolean; onOpen: () => void; onTask: (id: string) => void }) {
  const t = textLabel(d.text);
  const ext = d.kind === "file" ? extOf(d.name) : "";
  return (
    <li className="flex flex-col gap-1 px-3 py-2.5 sm:grid sm:grid-cols-[minmax(0,1fr)_9rem_2.5rem_5.5rem_7.5rem] sm:items-center sm:gap-3" data-testid="doc-row">
      <button type="button" onClick={onOpen} className="flex min-h-11 min-w-0 items-center gap-2.5 text-left sm:min-h-9" data-testid="doc-open" aria-label={`Mở ${d.name}`}>
        {d.kind === "drive" ? <DriveIcon icon={d.drive_icon} className="shrink-0 text-muted-foreground" /> : <span aria-hidden className={cn("grid size-7 shrink-0 place-items-center rounded-lg text-[9px] font-bold", EXT_TONE[ext] ?? "bg-muted text-muted-foreground")}>{ext || <FileText size={14} />}</span>}
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm font-medium">{d.name}</span>
          </span>
          {searching && d.snippet ? <span className="mt-0.5 block text-xs text-muted-foreground [overflow-wrap:anywhere]" data-testid="doc-snippet">{snippetParts(d.snippet).map((p, i) => (p.hit ? <b key={i} className="font-semibold text-foreground">{p.text}</b> : <span key={i}>{p.text}</span>))}</span> : <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground"><span className="shrink-0">{kindLabel(d)}{d.kind === "file" && d.size_bytes !== null ? ` · ${sizeText(d.size_bytes)}` : ""}</span>{t && <Badge tone={t.tone === "bad" ? "bad" : t.tone === "warn" ? "warn" : "muted"} className="min-w-0 truncate" data-testid="doc-text-state">{t.label}</Badge>}</span>}
        </span>
      </button>
      {d.source === "task" && d.task ? (
        <button type="button" className="inline-flex min-w-0 items-center gap-1 text-left text-xs text-primary hover:underline" onClick={() => onTask(d.task!.id)} data-testid="doc-source"><span className="truncate">Việc: {d.task.name}</span><ExternalLink size={11} aria-hidden className="shrink-0" /></button>
      ) : (
        <span className="truncate text-xs text-muted-foreground" data-testid="doc-source">{sourceLabel(d)}</span>
      )}
      <span className="text-xs tabular-nums" data-testid="doc-version">{d.version !== null ? `v${d.version}` : ""}</span>
      <span className="truncate text-xs">{d.uploaded_by.name ?? "—"}</span>
      <span className="text-xs tabular-nums text-muted-foreground sm:text-right">{whenText(d.updated_at)}</span>
    </li>
  );
}
