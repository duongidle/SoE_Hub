import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { type Editor, type JSONContent } from "@tiptap/react";
import { useRef, useState } from "react";
import { MarkdownButtons, NotionEditorView, useNotionEditor } from "@/components/rich-editor/shell";
import { lookupPeople } from "@/lib/datahub/api";
import { useLeafChip } from "@/lib/page-chrome";
import { cn } from "@/lib/utils";
import { FileText, ImagePlus, Paperclip, X } from "lucide-react";
import { Button, ErrorText, Input, Notice, PageTitle, Select, Textarea } from "@/components/ui/form";
import { Popover } from "@/components/ui/popover";
import { notify } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api";
import { uploadFile } from "@/lib/datahub/api";
import { CATEGORY_LABEL, IssueList, issuesOf, otherIssues, STATE_LABEL, TYPE_LABEL, type CheckResult } from "../library/common";
import { ArticleView, type ArticleDetail } from "./read";
import { ArticleCover } from "./cover";

interface Form {
  title: string;
  summary: string;
  category: string;
  type: string;
  tags: string;
  for_sale: boolean;
}
const EMPTY: Form = { title: "", summary: "", category: "", type: "", tags: "", for_sale: false };
const FIELDS = ["title", "summary", "body", "category", "type", "tags", "for_sale", "file_ids", "cover"];
const COVER_TYPES = ["image/jpeg", "image/png", "image/webp"];

const wordsOfDoc = (doc: JSONContent | null | undefined): number => {
  let text = "";
  const walk = (n: JSONContent) => { if (n.text) text += n.text + " "; else if (n.type && n.type !== "doc") text += " "; n.content?.forEach(walk); };
  if (doc) walk(doc);
  return text.trim().split(/\s+/).filter(Boolean).length;
};

const tbBtn = (on?: boolean) => cn("inline-flex min-h-9 shrink-0 cursor-pointer items-center rounded-md px-2.5 text-[13px] font-semibold transition-colors hover:bg-primary-soft sm:min-h-7", on ? "text-primary" : "text-foreground");
const Sep = () => <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-border" />;

/** Link and image address: a small panel opened by the toolbar button (the toolbar itself has no text box). */
function UrlPopover({ label, active, initial, onApply, onRemove, check }: { label: string; active?: boolean; initial: () => string; onApply: (url: string) => void; onRemove?: () => void; check?: (url: string) => string | null }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const apply = () => {
    const u = url.trim();
    const bad = check?.(u) ?? null;
    setErr(bad);
    if (bad) return;
    onApply(u);
    setOpen(false);
  };
  return (
    <Popover
      label={label}
      open={open}
      onOpenChange={(o) => { setOpen(o); if (o) { setUrl(initial()); setErr(null); } }}
      width="w-80"
      trigger={<button type="button" className={tbBtn(active)} aria-label={label} title={label}>{label}</button>}
    >
      <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); apply(); }}>
        <Input aria-label={`Địa chỉ ${label.toLowerCase()}`} placeholder="https://..." value={url} onChange={(e) => setUrl(e.target.value)} aria-invalid={!!err} />
        {err && <span role="alert" className="text-xs text-bad">{err}</span>}
        <div className="flex justify-end gap-2">
          {onRemove && active && <Button variant="secondary" onClick={() => { onRemove(); setOpen(false); }}>Bỏ link</Button>}
          <Button type="submit">Chèn</Button>
        </div>
      </form>
    </Popover>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  const b = (label: string, run: () => void, active?: boolean, italic?: boolean) => (
    <button type="button" className={cn(tbBtn(active), italic && "italic")} aria-label={label} aria-pressed={active ?? undefined} title={label} onClick={run}>{label}</button>
  );
  const c = () => editor.chain().focus();
  return (
    <div className="flex flex-wrap items-center gap-0.5 border-b border-border bg-muted/40 px-2 py-1.5" data-testid="toolbar">
      {b("H2", () => c().toggleHeading({ level: 2 }).run(), editor.isActive("heading", { level: 2 }))}
      {b("H3", () => c().toggleHeading({ level: 3 }).run(), editor.isActive("heading", { level: 3 }))}
      <Sep />
      {b("Đậm", () => c().toggleBold().run(), editor.isActive("bold"))}
      {b("Nghiêng", () => c().toggleItalic().run(), editor.isActive("italic"), true)}
      <Sep />
      {b("Danh sách", () => c().toggleBulletList().run(), editor.isActive("bulletList"))}
      {b("Số thứ tự", () => c().toggleOrderedList().run(), editor.isActive("orderedList"))}
      <Sep />
      {b("Ghi chú", () => c().toggleBlockquote().run(), editor.isActive("blockquote"))}
      {b("Khối code", () => c().toggleCodeBlock().run(), editor.isActive("codeBlock"))}
      {b("Bảng", () => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run())}
      <Sep />
      <UrlPopover label="Link" active={editor.isActive("link")} initial={() => (editor.getAttributes("link").href as string | undefined) ?? ""} onApply={(u) => { if (u) c().extendMarkRange("link").setLink({ href: u }).run(); else c().extendMarkRange("link").unsetLink().run(); }} onRemove={() => c().extendMarkRange("link").unsetLink().run()} />
      <UrlPopover label="Ảnh" initial={() => ""} onApply={(u) => c().setImage({ src: u }).run()} check={(u) => (/^https?:\/\//.test(u) ? null : "Địa chỉ ảnh phải bắt đầu bằng http:// hoặc https://")} />
      <Sep />
      {b("Checklist", () => c().toggleTaskList().run(), editor.isActive("taskList"))}
      <span className="ml-auto flex items-center"><MarkdownButtons editor={editor} name="bai-viet" className={tbBtn()} /></span>
    </div>
  );
}

export function ArticleEditorPage() {
  const params = useParams({ strict: false }) as { id?: string };
  const q = useQuery({ queryKey: ["knowledge", "edit", params.id], enabled: !!params.id, gcTime: 0, queryFn: () => api<ArticleDetail>("GET", `/knowledge/articles/${params.id}?source=working`) });
  if (params.id && q.error) return <ErrorText error={q.error} />;
  if (params.id && !q.data) return <p className="text-sm text-muted-foreground">Đang tải...</p>;
  return <ArticleEditor key={params.id ?? "new"} id={params.id} initial={q.data ?? null} />;
}

function ArticleEditor({ id: initialId, initial }: { id?: string; initial: ArticleDetail | null }) {
  const params = { id: initialId };
  const nav = useNavigate();
  const c0 = initial?.content;
  const [id, setId] = useState<string | undefined>(params.id);
  const [form, setForm] = useState<Form>(c0 ? { title: c0.title, summary: c0.summary, category: c0.category ?? "", type: c0.type ?? "", tags: c0.tags.join(", "), for_sale: c0.for_sale } : EMPTY);
  const [files, setFiles] = useState<{ id: string; filename: string }[]>(initial?.attachments.map((f) => ({ id: f.id, filename: f.filename })) ?? []);
  const [check, setCheck] = useState<CheckResult | null>(null);
  // Cover image: the chosen file only (the first image of the body is a server-side fallback, not shown as "chosen").
  const [cover, setCover] = useState<{ id: string; url: string } | null>(c0?.cover ? { id: c0.cover, url: initial?.cover_url ?? "" } : null);
  const coverInput = useRef<HTMLInputElement>(null);
  const loaded = true;
  const docRef = useRef<JSONContent | null>(c0?.body ?? null);
  const [words, setWords] = useState(() => wordsOfDoc(c0?.body));
  const countWords = (e: Editor) => setWords(e.getText().trim().split(/\s+/).filter(Boolean).length);
  const { editor, view: editorView } = useNotionEditor({
    content: c0?.body ?? "",
    editable: true,
    attributes: { class: "tiptap-doc", "aria-label": "Nội dung bài", "data-testid": "body-editor" },
    ctx: { searchPeople: async (q) => (await lookupPeople({ q })).map((p) => ({ id: p.id, label: p.full_name })) },
    onUpdate: (e) => { docRef.current = e.getJSON(); countWords(e); },
  });
  const [preview, setPreview] = useState<JSONContent | null | false>(false);
  // Top bar chip: "Bản nháp mới" until the first save, then the state of the article (same labels as "Bài viết của tôi").
  const [saved, setSaved] = useState(false);
  const stateKey = saved ? "draft" : initial ? (initial.working?.status ?? initial.state) : null;
  const chip = stateKey ? (STATE_LABEL[stateKey] ?? { label: stateKey, tone: "muted" as const }) : { label: "Bản nháp mới", tone: "muted" as const };
  useLeafChip(chip.label, chip.tone);
  const fileInput = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const set = (p: Partial<Form>) => setForm((f) => ({ ...f, ...p }));
  const tagSuggest = useQuery({ queryKey: ["knowledge", "tags"], queryFn: () => api<{ items: (string | { tag: string })[] }>("GET", "/knowledge/tags") });

  const payload = () => ({
    title: form.title,
    summary: form.summary,
    body: docRef.current ?? { type: "doc", content: [] },
    category: form.category || null,
    type: form.type || null,
    tags: form.tags.split(",").map((t) => t.trim()).filter(Boolean),
    for_sale: form.for_sale,
    file_ids: files.map((f) => f.id),
    cover: cover?.id ?? null,
  });
  const onFail = (e: unknown) => setCheck(issuesOf(e));
  const save = useMutation({
    mutationFn: () => api<{ post_id: string; check: CheckResult }>("POST", "/knowledge/articles", { id, ...payload() }),
    onSuccess: (r) => { setId(r.post_id); setSaved(true); setCheck(r.check); notify.ok("Đã lưu nháp"); },
  });
  const dry = useMutation({
    mutationFn: () => api<{ ok: boolean } & CheckResult>("POST", "/knowledge/articles/submit", { id, check_only: true, ...payload() }),
    onSuccess: (r) => setCheck(r),
  });
  const send = useMutation({
    mutationFn: () => api<{ published: boolean }>("POST", "/knowledge/articles/submit", { id, ...payload() }),
    onSuccess: (r) => { notify.ok(r.published ? "Đã xuất bản" : "Đã gửi duyệt"); void nav({ to: "/knowledge", search: { muc: "cua-toi" } as never }); },
    onError: onFail,
  });
  const upload = useMutation({
    mutationFn: async (f: File) => {
      const init = await api<{ file: { id: string }; upload: { url: string; headers: Record<string, string> } }>("POST", "/files", { filename: f.name, content_type: f.type || "application/octet-stream", size_bytes: f.size });
      const put = await fetch(init.upload.url, { method: "PUT", headers: init.upload.headers, body: f });
      if (!put.ok) throw new ApiError(put.status, null);
      await api("POST", `/files/${init.file.id}/complete`, {});
      return { id: init.file.id, filename: f.name };
    },
    onSuccess: (f) => setFiles((x) => [...x, f]),
  });
  const uploadCover = useMutation({
    mutationFn: async (f: File) => {
      if (!COVER_TYPES.includes(f.type)) throw new Error("Ảnh bìa phải là jpg, png hoặc webp.");
      const file = await uploadFile(f, f.type);
      return { id: file.id, url: URL.createObjectURL(f) };
    },
    onSuccess: (c) => setCover(c),
  });
  const known = (suggest: Array<string | { tag: string }> | undefined) => (suggest ?? []).map((t) => (typeof t === "string" ? t : t.tag));
  const busy = save.isPending || send.isPending || dry.isPending;
  const tagCount = form.tags.split(",").map((x) => x.trim()).filter(Boolean).length;
  const over = (n: number, max: number) => (n > max ? "text-bad" : "text-muted-foreground");
  const rowLabel = (text: string, required: boolean, right?: React.ReactNode) => (
    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
      <span className="text-sm font-semibold whitespace-nowrap">{text}{required && <span className="text-bad" aria-hidden> *</span>}</span>
      {right}
    </div>
  );
  return (
    <div className="mx-auto max-w-[1600px]">
      <PageTitle>{params.id ? "Sửa bài" : "Viết bài"}</PageTitle>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_420px]">
        <div className="flex min-w-0 flex-col gap-4 rounded-card bg-card p-6 shadow-surface">
          <div>
            {rowLabel("Tiêu đề", true, <span className={cn("num text-xs", over(form.title.length, 150))}>{form.title.length} / 150 ký tự</span>)}
            <Input aria-label="Tiêu đề" placeholder="Nhập tiêu đề bài viết rõ ràng, súc tích..." value={form.title} maxLength={1000} onChange={(e) => set({ title: e.target.value })} data-testid="f-title" />
            <IssueList check={check} path="title" />
          </div>
          <div>
            {rowLabel("Tóm tắt", true, <span className={cn("num text-xs", over(form.summary.length, 300))}>{form.summary.length} / 300 ký tự · hiện ở thẻ bài và kết quả tìm</span>)}
            <Textarea aria-label="Tóm tắt" rows={3} placeholder="Tóm tắt nội dung cốt lõi giúp đồng nghiệp nắm nhanh ý chính..." value={form.summary} onChange={(e) => set({ summary: e.target.value })} data-testid="f-summary" />
            <IssueList check={check} path="summary" />
          </div>
          <div>
            {rowLabel("Nội dung", true,
              <span className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="num">{words} từ</span>
                <Button variant="secondary" className="!min-h-7 !px-2.5 !text-xs" aria-pressed={preview !== false} onClick={() => setPreview(preview === false ? (docRef.current ?? { type: "doc", content: [] }) : false)} data-testid="preview-toggle">{preview === false ? "Xem trước" : "Sửa"}</Button>
              </span>,
            )}
            {preview !== false && (
              <div className="min-h-[340px] rounded-[9px] border border-border bg-card p-5" data-testid="preview">
                <ArticleView content={{ title: form.title, summary: form.summary, body: preview, category: form.category || null, type: form.type || null, tags: form.tags.split(",").map((x) => x.trim()).filter(Boolean), for_sale: form.for_sale }} state="published" />
              </div>
            )}
            <div className={cn("tiptap-edit overflow-hidden rounded-[9px] border border-border bg-card", preview !== false && "hidden")}>
              {editor && <Toolbar editor={editor} />}
              <NotionEditorView editor={editor} view={editorView} hints={["Viết nội dung chi tiết bài hướng dẫn, quy trình hoặc tài liệu sản phẩm tại đây... Gõ / để chèn khối."]} />
            </div>
            <IssueList check={check} path="body" />
          </div>
        </div>
        <aside className="flex flex-col gap-4 lg:sticky lg:top-2">
          <div className="flex flex-col gap-4 rounded-card bg-card p-5 shadow-surface">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">Thuộc tính</h2>
              <span className="text-xs text-muted-foreground">Bắt buộc (*)</span>
            </div>
            <div>
              {rowLabel("Ảnh bìa", false, <span className="text-xs text-muted-foreground">Tỉ lệ 16:9 · jpg, png, webp</span>)}
              <div className="relative overflow-hidden rounded-[10px] border border-border" data-testid="cover-field">
                {cover?.url ? <ArticleCover url={cover.url} category={form.category} /> : (
                  <button type="button" onClick={() => coverInput.current?.click()} className="flex aspect-video w-full cursor-pointer flex-col items-center justify-center gap-1.5 bg-muted/40 text-[13px] text-muted-foreground transition-colors hover:bg-primary-soft hover:text-primary" data-testid="cover-pick">
                    <ImagePlus size={22} aria-hidden />{uploadCover.isPending ? "Đang tải lên…" : "Chọn ảnh bìa"}
                  </button>
                )}
                {cover && (
                  <span className="absolute top-2 right-2 flex gap-1.5">
                    <Button variant="secondary" className="!min-h-7 !px-2.5 !text-xs" onClick={() => coverInput.current?.click()} loading={uploadCover.isPending}>Đổi</Button>
                    <button type="button" aria-label="Gỡ ảnh bìa" title="Gỡ ảnh bìa" onClick={() => setCover(null)} className="flex size-7 cursor-pointer items-center justify-center rounded-md bg-card text-muted-foreground shadow-surface hover:text-bad" data-testid="cover-remove"><X size={14} aria-hidden /></button>
                  </span>
                )}
                <input ref={coverInput} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" tabIndex={-1} aria-label="Chọn ảnh bìa" data-testid="cover-input" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadCover.mutate(f); e.target.value = ""; }} />
              </div>
              <IssueList check={check} path="cover" />
              <ErrorText error={uploadCover.error} />
            </div>
            <div>
              {rowLabel("Danh mục", true)}
              <Select aria-label="Danh mục" value={form.category} onChange={(e) => set({ category: e.target.value })} data-testid="f-category">
                <option value="">Chọn danh mục…</option>
                {Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
              <IssueList check={check} path="category" />
            </div>
            <div>
              {rowLabel("Loại bài", true)}
              <Select aria-label="Loại bài" value={form.type} onChange={(e) => set({ type: e.target.value })} data-testid="f-type">
                <option value="">Chọn loại bài…</option>
                {Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
              <IssueList check={check} path="type" />
            </div>
            <div>
              {rowLabel("Thẻ", false, <span className={cn("num text-xs", over(tagCount, 10))}>{tagCount} / 10</span>)}
              <Input aria-label="Thẻ" list="kn-tags" placeholder="Nhập thẻ, cách nhau dấu phẩy..." value={form.tags} onChange={(e) => set({ tags: e.target.value })} data-testid="f-tags" />
              <p className="mt-1.5 text-xs text-muted-foreground">Cách nhau dấu phẩy, tối đa 10 thẻ</p>
              <datalist id="kn-tags">{known(tagSuggest.data?.items).map((t) => <option key={t} value={t} />)}</datalist>
            </div>
            <div className="flex items-center justify-between gap-4 border-t border-border-soft pt-4">
              <span className="min-w-0">
                <span id="for-sale-label" className="block text-sm font-semibold">Cho sale</span>
                <span className="block text-xs text-muted-foreground">Guest mẫu Sale đọc được bài này</span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={form.for_sale}
                aria-labelledby="for-sale-label"
                onClick={() => set({ for_sale: !form.for_sale })}
                data-testid="f-for-sale"
                className={cn("relative h-6 w-10 shrink-0 cursor-pointer rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none", form.for_sale ? "bg-primary" : "bg-border")}
              >
                <span aria-hidden className={cn("absolute top-0.5 left-0.5 size-5 rounded-full bg-knob shadow-sm transition-transform", form.for_sale && "translate-x-4")} />
              </button>
            </div>
            <IssueList check={check} path="for_sale" />
            <div className="border-t border-border-soft pt-4">
              {rowLabel("File đính kèm", false)}
              {files.length > 0 && (
                <ul className="mb-2 flex flex-col gap-1.5">
                  {files.map((f) => (
                    <li key={f.id} className="flex items-center gap-2 rounded-lg border border-border-soft bg-muted/40 px-2.5 py-1.5 text-sm">
                      <FileText size={14} aria-hidden className="shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{f.filename}</span>
                      <button type="button" aria-label={`Bỏ file ${f.filename}`} title="Bỏ file" className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-bad-bg hover:text-bad" onClick={() => setFiles((x) => x.filter((y) => y.id !== f.id))}><X size={14} aria-hidden /></button>
                    </li>
                  ))}
                </ul>
              )}
              <div
                className={cn("flex items-center gap-2 rounded-[10px] border border-dashed px-3 py-2.5 text-[13px] text-muted-foreground", drag ? "border-primary bg-primary-soft" : "border-border")}
                onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => { e.preventDefault(); setDrag(false); for (const f of Array.from(e.dataTransfer.files)) upload.mutate(f); }}
              >
                <Paperclip size={16} aria-hidden className="shrink-0 text-primary" />
                <span className="min-w-0 flex-1 truncate">{upload.isPending ? "Đang tải lên…" : "Chọn tệp đính kèm…"}</span>
                <input ref={fileInput} type="file" multiple className="sr-only" tabIndex={-1} aria-label="Chọn file đính kèm" onChange={(e) => { for (const f of Array.from(e.target.files ?? [])) upload.mutate(f); e.target.value = ""; }} />
                <Button variant="secondary" className="!min-h-7 !px-2.5 !text-xs !text-primary" onClick={() => fileInput.current?.click()}>Chọn tệp</Button>
              </div>
              <IssueList check={check} path="file_ids" />
            </div>
          </div>
          <div className="flex flex-col gap-3 rounded-card bg-card p-5 shadow-surface" aria-label="Kết quả kiểm tra">
            <IssueList check={otherIssues(check, FIELDS)} all />
            <ErrorText error={save.error ?? dry.error ?? upload.error ?? (issuesOf(send.error) ? null : send.error)} />
            {check && !check.errors.length && !check.warnings.length && <Notice>Đạt kiểm tra tự động.</Notice>}
            {!check && <p className="text-[13px] text-muted-foreground">Bấm <b className="text-foreground">"Kiểm tra"</b> để xem lỗi và cảnh báo trước khi gửi duyệt.</p>}
            <div className="grid grid-cols-3 gap-2">
              <Button variant="secondary" className="!min-h-10" loading={save.isPending} disabled={busy || !loaded} onClick={() => save.mutate()} data-testid="save-draft">Lưu nháp</Button>
              <Button variant="secondary" className="!min-h-10 !border-primary-border !bg-primary-soft !text-primary hover:!bg-primary-border" loading={dry.isPending} disabled={busy || !loaded} onClick={() => dry.mutate()} data-testid="check">Kiểm tra</Button>
              <Button className="!min-h-10" loading={send.isPending} disabled={busy || !loaded} onClick={() => send.mutate()} data-testid="submit">Gửi duyệt</Button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
