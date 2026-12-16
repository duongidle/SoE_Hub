import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { type Editor, type JSONContent } from "@tiptap/react";
import { useEffect, useRef, useState } from "react";
import { MarkdownButtons, NotionEditorView, useNotionEditor } from "@/components/rich-editor/shell";
import { lookupPeople } from "@/lib/datahub/api";
import { useLeafChip } from "@/lib/page-chrome";
import { cn } from "@/lib/utils";
import { ArrowUpRight, Bot, Calculator, ChevronDown, ChevronRight, Eye, FileText, HelpCircle, ImagePlus, ListChecks, Paperclip, Plus, Send, Sparkles, Trash2, X } from "lucide-react";
import { Button, ErrorText, Input, Modal, Notice, PageTitle, Select, Textarea } from "@/components/ui/form";
import { Popover } from "@/components/ui/popover";
import { notify } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api";
import { uploadFile } from "@/lib/datahub/api";
import { CATEGORY_LABEL, CodeFrame, CopyButton, IssueList, issuesOf, otherIssues, STATE_LABEL, TYPE_LABEL, type CheckResult } from "../library/common";
import { Count, FieldLabel, issuesFor, Rail, Section, SectionIssues, stateOf, type TodoItem } from "../library/compose";
import { SkillIcon } from "../aihub/skill-icon";
import { ArticleView, type ArticleDetail } from "./read";
import { ArticleCover } from "./cover";
import { blocksOf, LIMITS, type ArticleBlocks, type ArticleExample, type FaqItem, type KeyFact } from "./blocks";

interface Form {
  title: string;
  summary: string;
  category: string;
  type: string;
  tags: string;
  for_sale: boolean;
}
const EMPTY: Form = { title: "", summary: "", category: "", type: "", tags: "", for_sale: false };
const FIELDS = ["title", "summary", "body", "category", "type", "tags", "for_sale", "file_ids", "cover", "key_facts", "facts_note", "examples", "faq", "ai_prompt", "blocks"];
const COVER_TYPES = ["image/jpeg", "image/png", "image/webp"];

const wordsOfDoc = (doc: JSONContent | null | undefined): number => {
  let text = "";
  const walk = (n: JSONContent) => { if (n.text) text += n.text + " "; else if (n.type && n.type !== "doc") text += " "; n.content?.forEach(walk); };
  if (doc) walk(doc);
  return text.trim().split(/\s+/).filter(Boolean).length;
};

const tbBtn = (on?: boolean) => cn("inline-flex min-h-9 shrink-0 cursor-pointer items-center rounded-md px-2 text-sm font-semibold transition-colors hover:bg-primary-soft sm:min-h-7", on ? "text-primary" : "text-foreground");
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

function Toolbar({ editor, onExample, onFaq }: { editor: Editor; onExample: () => void; onFaq: () => void }) {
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
      <span className="hidden 2xl:contents">{b("Số thứ tự", () => c().toggleOrderedList().run(), editor.isActive("orderedList"))}</span>
      <Sep />
      <span className="hidden 2xl:contents">{b("Ghi chú", () => c().toggleBlockquote().run(), editor.isActive("blockquote"))}{b("Khối code", () => c().toggleCodeBlock().run(), editor.isActive("codeBlock"))}</span>
      {b("Bảng", () => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run())}
      <Sep />
      <UrlPopover label="Link" active={editor.isActive("link")} initial={() => (editor.getAttributes("link").href as string | undefined) ?? ""} onApply={(u) => { if (u) c().extendMarkRange("link").setLink({ href: u }).run(); else c().extendMarkRange("link").unsetLink().run(); }} onRemove={() => c().extendMarkRange("link").unsetLink().run()} />
      <UrlPopover label="Ảnh" initial={() => ""} onApply={(u) => c().setImage({ src: u }).run()} check={(u) => (/^https?:\/\//.test(u) ? null : "Địa chỉ ảnh phải bắt đầu bằng http:// hoặc https://")} />
      <Sep />
      <span className="hidden 2xl:contents">{b("Checklist", () => c().toggleTaskList().run(), editor.isActive("taskList"))}</span>
      <Sep />
      <button type="button" className={cn(tbBtn(), "gap-1.5 bg-primary-soft text-primary")} onClick={onExample} data-testid="tb-example"><Calculator size={14} aria-hidden />Ví dụ tính</button>
      <button type="button" className={cn(tbBtn(), "gap-1.5 bg-primary-soft text-primary")} onClick={onFaq} data-testid="tb-faq"><HelpCircle size={14} aria-hidden />Hỏi đáp</button>
      <span className="ml-auto hidden whitespace-nowrap px-2 text-sm text-muted-foreground 2xl:inline">Gõ / để chèn khối</span>
      <span className="flex items-center"><MarkdownButtons editor={editor} name="bai-viet" className={tbBtn()} /></span>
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

/** Which section of the page a finding belongs to (by its path), for the list "Trước khi gửi duyệt". */
const SECTION_OF: [string, string][] = [["title", "s-title"], ["summary", "s-title"], ["key_facts", "s-facts"], ["facts_note", "s-facts"], ["body", "s-body"], ["blocks", "s-body"], ["examples", "s-body"], ["faq", "s-body"], ["category", "s-meta"], ["type", "s-meta"], ["tags", "s-meta"], ["for_sale", "s-meta"], ["cover", "s-meta"], ["ai_prompt", "s-links"], ["file_ids", "s-files"]];
const sectionOf = (path: string) => SECTION_OF.find(([p]) => path === p || path.startsWith(`${p}.`))?.[1] ?? "s-title";
const blankFact = (): KeyFact => ({ value: "", label: "", sub: "" });
const blankExample = (): ArticleExample => ({ title: "", intro: "", lines: [{ label: "", value: "" }], result: { label: "", value: "" } });
const fieldCls = "!min-h-9";

/** One figure of "Nắm nhanh": the figure, what it is, what it applies to. */
function FactBox({ f, n, onChange, bad }: { f: KeyFact; n: number; onChange: (f: KeyFact) => void; bad: boolean }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1 rounded-[12px] border bg-card p-3 focus-within:border-primary", bad ? "border-warn-border bg-warn-bg" : "border-border")} data-testid={`fact-${n}`}>
      <input aria-label={`Con số ${n + 1}`} placeholder="8%" value={f.value} maxLength={40} onChange={(e) => onChange({ ...f, value: e.target.value })} className="w-full bg-transparent text-xl leading-7 font-semibold text-primary outline-none placeholder:text-faint" />
      <input aria-label={`Nghĩa của con số ${n + 1}`} placeholder="Bán mới" value={f.label} maxLength={120} onChange={(e) => onChange({ ...f, label: e.target.value })} className="w-full bg-transparent text-sm font-medium outline-none placeholder:text-faint" />
      <input aria-label={`Áp dụng cho, con số ${n + 1}`} placeholder="trên tiền về đợt 1" value={f.sub} maxLength={160} onChange={(e) => onChange({ ...f, sub: e.target.value })} className="w-full bg-transparent text-xs text-muted-foreground outline-none placeholder:text-faint" />
    </div>
  );
}

/** One worked example: name, one line of context, lines label/value, and the result line. */
function ExampleBox({ e, n, onChange, onRemove }: { e: ArticleExample; n: number; onChange: (e: ArticleExample) => void; onRemove: () => void }) {
  const setLine = (i: number, p: Partial<{ label: string; value: string }>) => onChange({ ...e, lines: e.lines.map((l, k) => (k === i ? { ...l, ...p } : l)) });
  return (
    <div className="rounded-[12px] border border-border p-4" data-testid={`example-${n}`}>
      <div className="flex items-center gap-2">
        <span className="shrink-0 text-sm font-semibold text-primary">Ví dụ {n + 1}</span>
        <Input className={fieldCls} aria-label={`Tên ví dụ ${n + 1}`} placeholder="Gia hạn đúng hạn" value={e.title} maxLength={120} onChange={(x) => onChange({ ...e, title: x.target.value })} />
        <button type="button" aria-label={`Xoá ví dụ ${n + 1}`} title="Xoá ví dụ" onClick={onRemove} className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-bad-bg hover:text-bad"><Trash2 size={16} aria-hidden /></button>
      </div>
      <Textarea className="mt-2" rows={2} aria-label={`Bối cảnh ví dụ ${n + 1}`} placeholder="Khách gia hạn gói 60 user, ký trước ngày hết hạn 5 ngày." value={e.intro} maxLength={1000} onChange={(x) => onChange({ ...e, intro: x.target.value })} />
      <div className="mt-3 rounded-[10px] bg-workspace p-3">
        <div className="flex flex-col gap-2">
          {e.lines.map((l, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,160px)_32px] items-center gap-2">
              <Input className={fieldCls} aria-label={`Dòng ${i + 1} ví dụ ${n + 1}: tên`} placeholder="Giá trị gia hạn" value={l.label} maxLength={300} onChange={(x) => setLine(i, { label: x.target.value })} />
              <Input className={cn(fieldCls, "text-right tabular-nums")} aria-label={`Dòng ${i + 1} ví dụ ${n + 1}: giá trị`} placeholder="120.000.000 ₫" value={l.value} maxLength={100} onChange={(x) => setLine(i, { value: x.target.value })} />
              <button type="button" aria-label={`Xoá dòng ${i + 1}`} title="Xoá dòng" onClick={() => onChange({ ...e, lines: e.lines.filter((_, k) => k !== i) })} className="flex size-8 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-bad-bg hover:text-bad"><X size={16} aria-hidden /></button>
            </div>
          ))}
        </div>
        {e.lines.length < LIMITS.exampleLines && <button type="button" onClick={() => onChange({ ...e, lines: [...e.lines, { label: "", value: "" }] })} className="mt-2 inline-flex min-h-8 cursor-pointer items-center gap-1 text-sm font-medium text-primary hover:underline"><Plus size={16} aria-hidden />Thêm dòng</button>}
        <div className="mt-2 grid grid-cols-[minmax(0,1fr)_minmax(0,160px)_32px] items-center gap-2 border-t border-dashed border-border pt-3">
          <Input className={cn(fieldCls, "font-semibold")} aria-label={`Kết quả ví dụ ${n + 1}: tên`} placeholder="Com nhận được" value={e.result.label} maxLength={300} onChange={(x) => onChange({ ...e, result: { ...e.result, label: x.target.value } })} />
          <Input className={cn(fieldCls, "text-right font-semibold text-primary tabular-nums")} aria-label={`Kết quả ví dụ ${n + 1}: giá trị`} placeholder="3.600.000 ₫" value={e.result.value} maxLength={100} onChange={(x) => onChange({ ...e, result: { ...e.result, value: x.target.value } })} />
          <span />
        </div>
      </div>
    </div>
  );
}

function ArticleEditor({ id: initialId, initial }: { id?: string; initial: ArticleDetail | null }) {
  const nav = useNavigate();
  const c0 = initial?.content;
  const b0 = blocksOf(c0);
  const [id, setId] = useState<string | undefined>(initialId);
  const [form, setForm] = useState<Form>(c0 ? { title: c0.title, summary: c0.summary, category: c0.category ?? "", type: c0.type ?? "", tags: c0.tags.join(", "), for_sale: c0.for_sale } : EMPTY);
  const [facts, setFacts] = useState<KeyFact[]>(() => [0, 1, 2].map((i) => b0.key_facts[i] ?? blankFact()));
  const [factsNote, setFactsNote] = useState(b0.facts_note);
  const [examples, setExamples] = useState<ArticleExample[]>(b0.examples);
  const [faq, setFaq] = useState<FaqItem[]>(b0.faq);
  const [aiPrompt, setAiPrompt] = useState(b0.ai_prompt);
  const [files, setFiles] = useState<{ id: string; filename: string }[]>(initial?.attachments.map((f) => ({ id: f.id, filename: f.filename })) ?? []);
  const [check, setCheck] = useState<CheckResult | null>(null);
  // Cover image: the chosen file only (the first image of the body is a server-side fallback, not shown as "chosen").
  const [cover, setCover] = useState<{ id: string; url: string } | null>(c0?.cover ? { id: c0.cover, url: initial?.cover_url ?? "" } : null);
  const coverInput = useRef<HTMLInputElement>(null);
  const docRef = useRef<JSONContent | null>(c0?.body ?? null);
  const [words, setWords] = useState(() => wordsOfDoc(c0?.body));
  // The body the preview draws: follows the editor 400 ms after the last key (a preview per key would redraw the whole article).
  const [previewDoc, setPreviewDoc] = useState<JSONContent | null>(c0?.body ?? null);
  const previewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [rev, setRev] = useState(0);
  // Fields the AI filled in the last save (module8 R17): a field the person changed in this session loses its mark.
  const aiFieldSet = new Set(initial?.ai?.fields ?? []);
  const [bodyEdited, setBodyEdited] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [fullPreview, setFullPreview] = useState(false);
  const [recompose, setRecompose] = useState(false);
  const [openFold, setOpenFold] = useState<string | null>(b0.examples.length ? "ex-0" : null);
  const { editor, view: editorView } = useNotionEditor({
    content: c0?.body ?? "",
    editable: true,
    attributes: { class: "tiptap-doc", "aria-label": "Nội dung bài", "data-testid": "body-editor" },
    ctx: { searchPeople: async (q) => (await lookupPeople({ q })).map((p) => ({ id: p.id, label: p.full_name })) },
    onUpdate: (e) => {
      docRef.current = e.getJSON();
      setBodyEdited(true);
      setWords(e.getText().trim().split(/\s+/).filter(Boolean).length);
      if (previewTimer.current) clearTimeout(previewTimer.current);
      previewTimer.current = setTimeout(() => { setPreviewDoc(docRef.current); setRev((r) => r + 1); }, 400);
    },
  });
  useEffect(() => () => { if (previewTimer.current) clearTimeout(previewTimer.current); }, []);
  // Top bar chip: "Bản nháp mới" until the first save, then the state of the article (same labels as "Bài viết của tôi").
  const [saved, setSaved] = useState(false);
  const stateKey = saved ? "draft" : initial ? (initial.working?.status ?? initial.state) : null;
  const chip = stateKey ? (STATE_LABEL[stateKey] ?? { label: stateKey, tone: "muted" as const }) : { label: "Bản nháp mới", tone: "muted" as const };
  useLeafChip(chip.label, chip.tone);
  const fileInput = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const touch = () => setRev((r) => r + 1);
  const set = (p: Partial<Form>) => { setForm((f) => ({ ...f, ...p })); touch(); };
  const tagSuggest = useQuery({ queryKey: ["knowledge", "tags"], queryFn: () => api<{ items: (string | { tag: string })[] }>("GET", "/knowledge/tags") });
  const tagList = form.tags.split(",").map((t) => t.trim()).filter(Boolean);
  const keptFacts = facts.filter((f) => f.value.trim() || f.label.trim() || f.sub.trim());

  const keptExamples = examples.filter((e) => e.title.trim() || e.intro.trim() || e.result.label.trim() || e.result.value.trim() || e.lines.some((l) => l.label.trim() || l.value.trim()));
  const keptFaq = faq.filter((f) => f.q.trim() || f.a.trim());
  const blocks = (): ArticleBlocks => ({ key_facts: keptFacts, facts_note: factsNote, examples: keptExamples, faq: keptFaq, ai_prompt: aiPrompt });
  const curMap: Record<string, string> = { title: form.title, summary: form.summary, category: form.category, type: form.type, tags: tagList.join(","), for_sale: String(form.for_sale), key_facts: JSON.stringify(keptFacts), facts_note: factsNote, examples: JSON.stringify(keptExamples), faq: JSON.stringify(keptFaq), ai_prompt: aiPrompt, cover: cover?.id ?? "" };
  const [snap] = useState(curMap);
  const aiOn = (k: string) => aiFieldSet.has(k) && (k === "body" ? !bodyEdited : curMap[k] === snap[k]);
  const addExample = () => { if (examples.length >= LIMITS.examples) return; setExamples((xs) => [...xs, blankExample()]); setOpenFold(`ex-${examples.length}`); touch(); };
  const addFaq = () => { setOpenFold("faq"); if (faq.length >= LIMITS.faq) return; setFaq((xs) => [...xs, { q: "", a: "" }]); touch(); };
  const payload = () => ({
    title: form.title,
    summary: form.summary,
    body: docRef.current ?? { type: "doc", content: [] },
    category: form.category || null,
    type: form.type || null,
    tags: tagList,
    for_sale: form.for_sale,
    file_ids: files.map((f) => f.id),
    cover: cover?.id ?? null,
    ...blocks(),
  });
  const onFail = (e: unknown) => setCheck(issuesOf(e));
  const save = useMutation({
    mutationFn: () => api<{ post_id: string; check: CheckResult }>("POST", "/knowledge/articles", { id, ...payload() }),
    onSuccess: (r) => { setId(r.post_id); setSaved(true); setSavedAt(new Date()); setCheck(r.check); notify.ok("Đã lưu nháp"); },
  });
  // A reply to an older check never overwrites a newer one: each call carries the edit count it was made at.
  const revRef = useRef(0);
  useEffect(() => { revRef.current = rev; }, [rev]);
  const [manual, setManual] = useState(false);
  const dry = useMutation({
    mutationFn: (_at: number) => api<{ ok: boolean } & CheckResult>("POST", "/knowledge/articles/submit", { id, check_only: true, ...payload() }),
    onSuccess: (r, at) => { if (at === revRef.current) setCheck({ errors: r.errors, warnings: r.warnings }); },
    onSettled: () => setManual(false),
  });
  // After the first check the labels follow the edits: the same rule check runs again 1.2 s after the last change (no AI, the server's rules).
  const checked = check !== null;
  // An article that already exists is checked when it opens, so the labels and the list on the right are filled from the start.
  useEffect(() => { if (initialId) dry.mutate(0); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!checked || rev === 0) return;
    const t = setTimeout(() => dry.mutate(rev), 1200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev, checked]);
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
    onSuccess: (f) => { setFiles((x) => [...x, f]); touch(); },
  });
  const uploadCover = useMutation({
    mutationFn: async (f: File) => {
      if (!COVER_TYPES.includes(f.type)) throw new Error("Ảnh bìa phải là jpg, png hoặc webp.");
      const file = await uploadFile(f, f.type);
      return { id: file.id, url: URL.createObjectURL(f) };
    },
    onSuccess: (c) => { setCover(c); touch(); },
  });
  const known = (suggest: Array<string | { tag: string }> | undefined) => (suggest ?? []).map((t) => (typeof t === "string" ? t : t.tag));
  const busy = save.isPending || send.isPending || (dry.isPending && !checked);
  const minutes = Math.max(1, Math.round(words / 200));

  // Labels of the sections: the server's rules when a check has run, else only "is it filled". A section the AI filled and the person has not touched asks to be read.
  const base = {
    title: stateOf(check, ["title", "summary"], !!form.title.trim() && !!form.summary.trim(), true),
    facts: stateOf(check, ["key_facts", "facts_note"], keptFacts.length > 0 || !!factsNote.trim()),
    body: stateOf(check, ["body", "blocks", "examples", "faq"], words > 0, true),
    meta: stateOf(check, ["category", "type", "tags", "for_sale", "cover"], !!form.category && !!form.type, true),
    links: stateOf(check, ["ai_prompt"], !!aiPrompt.trim()),
  };
  const AI_OF: Record<keyof typeof base, string[]> = { title: ["title", "summary"], facts: ["key_facts", "facts_note"], body: ["body", "examples", "faq"], meta: ["category", "type", "tags", "for_sale", "cover"], links: ["ai_prompt"] };
  const st = { ...base };
  for (const k of Object.keys(base) as (keyof typeof base)[]) if (base[k].state === "ok" && AI_OF[k].some(aiOn)) st[k] = { state: "ai" };
  if (st.body.state === "ok") st.body = { state: "ok", text: `${words.toLocaleString("vi-VN")} từ · ${minutes} phút đọc` };
  if ((st.meta.state === "ok" || st.meta.state === "ai") && !cover) st.meta = { state: "empty", text: "Thiếu ảnh bìa" };
  const path = initial?.path;
  const hasLinks = !!path || !!initial?.used_by_skills?.length;
  if (st.links.state === "ok" || st.links.state === "ai" || st.links.state === "empty") st.links = hasLinks ? { state: "ok", text: "Tự nối" } : st.links;

  // Band "Claude đã soạn sẵn bản nháp": how the five sections stand.
  const ai = initial?.ai && initial.ai.fields.length > 0 ? initial.ai : null;
  const tally = { ok: 0, review: 0, fix: 0, empty: 0 };
  for (const k of Object.keys(st) as (keyof typeof st)[]) {
    const s = st[k].state;
    if (s === "ai") tally.review++; else if (s === "warn" || s === "need") tally.fix++; else if (s === "empty" && !(k === "links" && hasLinks)) tally.empty++; else tally.ok++;
  }

  // "Trước khi gửi duyệt": every finding of the check, then what is still missing, then what is fine.
  const todo: TodoItem[] = [];
  for (const e of check?.errors ?? []) todo.push({ state: "need", text: e.message, to: sectionOf(e.path) });
  for (const w of check?.warnings ?? []) todo.push({ state: "warn", text: w.message, to: sectionOf(w.path) });
  if (ai && tally.review > 0) todo.push({ state: "ai", text: `Xem lại ${tally.review} phần Claude soạn`, to: (["title", "facts", "body", "meta", "links"] as const).filter((k) => st[k].state === "ai").map((k) => ({ title: "s-title", facts: "s-facts", body: "s-body", meta: "s-meta", links: "s-links" })[k])[0] ?? "s-title" });
  const missing = [!form.title.trim() && "tiêu đề", !form.summary.trim() && "tóm tắt", words === 0 && "nội dung", !form.category && "danh mục", !form.type && "loại bài"].filter(Boolean) as string[];
  if (!check && missing.length) todo.push({ state: "need", text: `Chưa điền ${missing.join(", ")}`, to: !form.title.trim() || !form.summary.trim() ? "s-title" : words === 0 ? "s-body" : "s-meta" });
  if (!cover) todo.push({ state: "empty", text: "Chưa có ảnh bìa, sẽ dùng bìa tự dựng", to: "s-meta" });
  if (!keptFacts.length) todo.push({ state: "empty", text: "Chưa có khối Nắm nhanh, trang đọc tự ẩn khối này", to: "s-facts" });
  if (check && !check.errors.some((e) => ["title", "summary", "category", "type"].includes(e.path)) && !missing.length) todo.push({ state: "ok", text: "Đủ tiêu đề, tóm tắt, danh mục, loại bài", to: "s-title" });
  if (check && !check.errors.some((e) => e.code === "secret_found")) todo.push({ state: "ok", text: "Không có khoá, mật khẩu hay token trong bài", to: "s-body" });

  const previewContent: ArticleDetail["content"] = { title: form.title || "Tiêu đề bài", summary: form.summary, body: previewDoc, category: form.category || null, type: form.type || null, tags: tagList, for_sale: form.for_sale, ...blocks() };
  const others = otherIssues(check, FIELDS);
  const hhmm = (d: Date) => d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", hour12: false });
  const aiTag = (k: string) => (aiOn(k) ? <AiMark /> : null);
  return (
    <div className="mx-auto max-w-[1400px] pb-16">
      <PageTitle actions={<>
        {savedAt && <span className="mr-1 text-sm text-muted-foreground" data-testid="saved-at">Đã lưu {hhmm(savedAt)}</span>}
        <Button variant="ghost" onClick={() => setFullPreview(true)} data-testid="open-preview"><Eye size={16} aria-hidden />Xem trước</Button>
        <Button variant="secondary" loading={save.isPending} disabled={busy} onClick={() => save.mutate()} data-testid="save-draft">Lưu nháp</Button>
        <Button loading={send.isPending} disabled={busy} onClick={() => send.mutate()} data-testid="submit"><Send size={14} aria-hidden />Gửi duyệt</Button>
      </>}>{initialId ? "Sửa bài" : "Viết bài"}</PageTitle>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="flex min-w-0 flex-col gap-5">
          {ai && <AiBand ai={ai} tally={tally} onRedo={() => setRecompose(true)} />}
          <Section id="s-title" n={1} title="Tiêu đề và tóm tắt" shows="Hiện ở đầu trang đọc, thẻ bài và kết quả tìm" state={st.title}>
            <FieldLabel htmlFor="f-title" right={<Count n={form.title.length} max={150} />}>Tiêu đề <span className="text-bad" aria-hidden>*</span>{aiTag("title")}</FieldLabel>
            <Input id="f-title" className="font-semibold" aria-label="Tiêu đề" placeholder="Ví dụ: Cách tính com cho deal gia hạn từ kỳ tháng 1" value={form.title} maxLength={1000} onChange={(e) => set({ title: e.target.value })} data-testid="f-title" />
            <SectionIssues check={check} paths={["title"]} />
            <div className="mt-4">
              <FieldLabel htmlFor="f-summary" right={<Count n={form.summary.length} max={300} />}>Tóm tắt <span className="text-bad" aria-hidden>*</span>{aiTag("summary")}</FieldLabel>
              <Textarea id="f-summary" aria-label="Tóm tắt" rows={2} placeholder="Hai câu nói bài giúp người đọc làm được gì." value={form.summary} onChange={(e) => set({ summary: e.target.value })} data-testid="f-summary" />
            </div>
            <SectionIssues check={check} paths={["summary"]} />
          </Section>

          <Section id="s-facts" n={2} title="Nắm nhanh trong 30 giây" shows="Khối ba con số ở đầu bài. Sale đọc khối này trước tiên" state={st.facts} testid="facts-section">
            <div className="grid gap-3 sm:grid-cols-3">
              {facts.map((f, n) => <FactBox key={n} f={f} n={n} bad={issuesFor(check, [`key_facts.${keptFacts.indexOf(f)}`]).warnings.length > 0 && keptFacts.includes(f)} onChange={(v) => { setFacts((xs) => xs.map((x, k) => (k === n ? v : x))); touch(); }} />)}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">Mỗi ô gồm con số, nghĩa của nó và phạm vi áp dụng. Ô để trống không hiện ra. Con số nên có trong nội dung hoặc ví dụ để người đọc biết nó từ đâu ra.</p>
            <SectionIssues check={check} paths={["key_facts"]} />
            <div className="mt-4">
              <FieldLabel htmlFor="f-facts-note" optional right={<Count n={factsNote.length} max={LIMITS.factsNote} />}>Lưu ý đi kèm{aiTag("facts_note")}</FieldLabel>
              <Input id="f-facts-note" placeholder="Gia hạn trễ quá 30 ngày thì tính như bán mới." value={factsNote} maxLength={600} onChange={(e) => { setFactsNote(e.target.value); touch(); }} data-testid="f-facts-note" />
            </div>
            <SectionIssues check={check} paths={["facts_note"]} />
          </Section>

          <Section id="s-body" n={3} title="Nội dung" shows="Phần thân bài. Mục lục bên phải trang đọc lấy từ các đề mục" state={st.body}>
            <div className="tiptap-edit overflow-hidden rounded-[12px] border border-border bg-card">
              {editor && <Toolbar editor={editor} onExample={addExample} onFaq={addFaq} />}
              <NotionEditorView editor={editor} view={editorView} hints={["Viết nội dung chi tiết bài hướng dẫn, quy trình hoặc tài liệu sản phẩm tại đây... Gõ / để chèn khối."]} />
            </div>
            <div className="mt-3 flex flex-col gap-2" data-testid="examples-section">
              {examples.map((x, n) => (
                <Fold key={n} icon={Calculator} open={openFold === `ex-${n}`} onToggle={() => setOpenFold(openFold === `ex-${n}` ? null : `ex-${n}`)} label={`Ví dụ ${n + 1} · ${x.title.trim() || "chưa đặt tên"}`}>
                  <ExampleBox e={x} n={n} onChange={(v) => { setExamples((xs) => xs.map((y, k) => (k === n ? v : y))); touch(); }} onRemove={() => { setExamples((xs) => xs.filter((_, k) => k !== n)); setOpenFold(null); touch(); }} />
                </Fold>
              ))}
              {examples.length < LIMITS.examples && <button type="button" onClick={addExample} className="inline-flex min-h-8 w-fit cursor-pointer items-center gap-1.5 text-sm font-medium text-primary hover:underline" data-testid="add-example"><Plus size={16} aria-hidden />Thêm ví dụ tính</button>}
            </div>
            <div className="mt-2 flex flex-col gap-2" data-testid="faq-section">
              {faq.length > 0 && (
                <Fold icon={HelpCircle} open={openFold === "faq"} onToggle={() => setOpenFold(openFold === "faq" ? null : "faq")} label={`Khối hỏi đáp · ${faq.length} câu`}>
                  <div className="flex flex-col gap-3">
                    {faq.map((f, n) => (
                      <div key={n} className="rounded-[12px] border border-border p-3" data-testid={`faq-${n}`}>
                        <div className="flex items-center gap-2">
                          <Input className={fieldCls} aria-label={`Câu hỏi ${n + 1}`} placeholder="Khách trả tiền gia hạn làm hai đợt thì sao?" value={f.q} maxLength={500} onChange={(e) => { setFaq((xs) => xs.map((x, k) => (k === n ? { ...x, q: e.target.value } : x))); touch(); }} />
                          <button type="button" aria-label={`Xoá câu hỏi ${n + 1}`} title="Xoá câu hỏi" onClick={() => { setFaq((xs) => xs.filter((_, k) => k !== n)); touch(); }} className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-bad-bg hover:text-bad"><Trash2 size={16} aria-hidden /></button>
                        </div>
                        <Textarea className="mt-2" rows={2} aria-label={`Trả lời câu ${n + 1}`} placeholder="Câu trả lời ngắn, đủ ý." value={f.a} maxLength={3000} onChange={(e) => { setFaq((xs) => xs.map((x, k) => (k === n ? { ...x, a: e.target.value } : x))); touch(); }} />
                      </div>
                    ))}
                    {faq.length < LIMITS.faq && <Button variant="secondary" className="w-fit" onClick={() => { setFaq((xs) => [...xs, { q: "", a: "" }]); touch(); }} data-testid="add-faq"><Plus size={16} aria-hidden />Thêm câu hỏi</Button>}
                  </div>
                </Fold>
              )}
              {faq.length === 0 && <button type="button" onClick={addFaq} className="inline-flex min-h-8 w-fit cursor-pointer items-center gap-1.5 text-sm font-medium text-primary hover:underline" data-testid="add-faq"><Plus size={16} aria-hidden />Thêm câu hỏi thường gặp</button>}
            </div>
            <SectionIssues check={check} paths={["body", "blocks", "examples", "faq"]} />
          </Section>

          <Section id="s-meta" n={4} title="Phân loại và hiển thị" shows="Dùng cho bộ lọc, thẻ bài và quyền đọc của Guest Sale" state={st.meta}>
            <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_240px]">
              <div className="flex min-w-0 flex-col gap-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <FieldLabel>Danh mục <span className="text-bad" aria-hidden>*</span>{aiTag("category")}</FieldLabel>
                    <Select aria-label="Danh mục" value={form.category} onChange={(e) => set({ category: e.target.value })} data-testid="f-category">
                      <option value="">Chọn danh mục…</option>
                      {Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </Select>
                  </div>
                  <div>
                    <FieldLabel>Loại bài <span className="text-bad" aria-hidden>*</span>{aiTag("type")}</FieldLabel>
                    <Select aria-label="Loại bài" value={form.type} onChange={(e) => set({ type: e.target.value })} data-testid="f-type">
                      <option value="">Chọn loại bài…</option>
                      {Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </Select>
                  </div>
                </div>
                <div>
                  <FieldLabel htmlFor="f-tags" right={<Count n={tagList.length} max={10} />}>Thẻ{aiTag("tags")}</FieldLabel>
                  <TagInput tags={tagList} onChange={(t) => set({ tags: t.join(", ") })} />
                  <datalist id="kn-tags">{known(tagSuggest.data?.items).map((t) => <option key={t} value={t} />)}</datalist>
                </div>
                <div className="flex items-center justify-between gap-4 rounded-[12px] border border-border px-4 py-3">
                  <span className="min-w-0">
                    <span id="for-sale-label" className="block text-base font-medium">Cho sale</span>
                    <span className="block text-sm text-muted-foreground">Guest mẫu Sale đọc được bài này. Bài không có email hay số điện thoại.</span>
                  </span>
                  <button type="button" role="switch" aria-checked={form.for_sale} aria-labelledby="for-sale-label" onClick={() => set({ for_sale: !form.for_sale })} data-testid="f-for-sale"
                    className={cn("relative h-6 w-10 shrink-0 cursor-pointer rounded-full transition-colors focus-visible:ring-1 focus-visible:ring-primary focus-visible:outline-none", form.for_sale ? "bg-primary" : "bg-border")}>
                    <span aria-hidden className={cn("absolute top-0.5 left-0.5 size-5 rounded-full bg-knob shadow-sm transition-transform", form.for_sale && "translate-x-4")} />
                  </button>
                </div>
              </div>
              <div>
                <FieldLabel right="16:9">Ảnh bìa</FieldLabel>
                <div className="relative overflow-hidden rounded-[12px] border border-border" data-testid="cover-field">
                  {cover?.url ? <ArticleCover url={cover.url} category={form.category} /> : (
                    <button type="button" onClick={() => coverInput.current?.click()} className="relative block w-full cursor-pointer" data-testid="cover-pick" aria-label="Chọn ảnh bìa">
                      <ArticleCover url={null} category={form.category || null} />
                      <span className="absolute top-2 right-2 rounded-md bg-card px-1.5 text-xs leading-5 text-muted-foreground">Bìa tự dựng</span>
                    </button>
                  )}
                  {cover && (
                    <span className="absolute top-2 right-2 flex gap-1.5">
                      <Button variant="secondary" className="!min-h-7 !px-2.5 !text-xs" onClick={() => coverInput.current?.click()} loading={uploadCover.isPending}>Đổi</Button>
                      <button type="button" aria-label="Gỡ ảnh bìa" title="Gỡ ảnh bìa" onClick={() => { setCover(null); touch(); }} className="flex size-7 cursor-pointer items-center justify-center rounded-md bg-card text-muted-foreground shadow-surface hover:text-bad" data-testid="cover-remove"><X size={16} aria-hidden /></button>
                    </span>
                  )}
                  <input ref={coverInput} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" tabIndex={-1} aria-label="Chọn ảnh bìa" data-testid="cover-input" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadCover.mutate(f); e.target.value = ""; }} />
                </div>
                {!cover && <button type="button" onClick={() => coverInput.current?.click()} className="mt-2 inline-flex min-h-8 cursor-pointer items-center gap-1.5 text-sm font-medium text-primary hover:underline"><ImagePlus size={16} aria-hidden />{uploadCover.isPending ? "Đang tải lên…" : "Tải ảnh lên"}</button>}
                <p className="mt-0.5 text-xs text-muted-foreground">Để trống thì dùng bìa theo màu danh mục. jpg, png hoặc webp.</p>
                <ErrorText error={uploadCover.error} />
              </div>
            </div>
            <SectionIssues check={check} paths={["category", "type", "tags", "for_sale", "cover"]} />
          </Section>

          <Section id="s-links" n={5} title="Bài này còn hiện ở đâu" shows="Phần hệ thống tự nối. Cậu chỉ xem, không cần nhập" state={st.links}>
            {hasLinks && (
              <ul className="mb-4 divide-y divide-border-soft rounded-[12px] border border-border">
                {path && (
                  <li className="flex items-center gap-3 px-4 py-3" data-testid="links-path">
                    <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-primary-soft text-primary"><ListChecks size={18} /></span>
                    <div className="min-w-0 flex-1"><p className="text-base font-medium">{path.name} · bài {path.position} trên {path.total}</p><p className="text-sm text-muted-foreground">Leader gắn bài vào lộ trình. Muốn đổi vị trí thì sửa ở lộ trình.</p></div>
                    <Link to="/knowledge" className="inline-flex shrink-0 items-center gap-0.5 text-sm font-medium text-primary hover:underline">Mở lộ trình<ArrowUpRight size={16} aria-hidden /></Link>
                  </li>
                )}
                {initial?.used_by_skills?.map((s) => (
                  <li key={s.id} className="flex items-center gap-3 px-4 py-3">
                    <SkillIcon icon={s.icon} size={36} />
                    <div className="min-w-0 flex-1"><p className="truncate text-base font-medium">Skill {s.display_name || s.name} lấy số từ bài này</p><p className="text-sm text-muted-foreground">Tác giả skill khai bài này là nguồn. Khi bài được duyệt bản mới, họ nhận thông báo để cập nhật skill.</p></div>
                    <Link to="/ai-hub/$id" params={{ id: s.id }} className="inline-flex shrink-0 items-center gap-0.5 text-sm font-medium text-primary hover:underline">Xem skill<ArrowUpRight size={16} aria-hidden /></Link>
                  </li>
                ))}
              </ul>
            )}
            <FieldLabel htmlFor="f-ai-prompt" optional right={<Count n={aiPrompt.length} max={LIMITS.aiPrompt} />}>Câu gợi ý để sale hỏi AI{aiTag("ai_prompt")}</FieldLabel>
            <Input id="f-ai-prompt" placeholder="Gia hạn 80 user, mua thêm 20 user thì com của tôi bao nhiêu?" value={aiPrompt} maxLength={400} onChange={(e) => { setAiPrompt(e.target.value); touch(); }} data-testid="f-ai-prompt" />
            <p className="mt-1.5 text-xs text-muted-foreground">Hiện ở thẻ "Hỏi AI của bạn" cạnh bài.</p>
            <SectionIssues check={check} paths={["ai_prompt"]} />
          </Section>

          <section id="s-files" className="scroll-mt-4 rounded-card bg-card px-4 py-4 shadow-surface sm:px-6" aria-label="Tệp đính kèm">
            <div className="flex flex-wrap items-center gap-2"
              onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); for (const f of Array.from(e.dataTransfer.files)) upload.mutate(f); }}>
              <Paperclip size={16} aria-hidden className="text-muted-foreground" />
              <span className="text-base font-semibold">Tệp đính kèm</span>
              {files.map((f) => (
                <span key={f.id} className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-muted py-0.5 pr-0.5 pl-2 text-sm">
                  <FileText size={16} aria-hidden className="shrink-0 text-muted-foreground" /><span className="min-w-0 [overflow-wrap:anywhere]">{f.filename}</span>
                  <button type="button" aria-label={`Bỏ file ${f.filename}`} title="Bỏ file" className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-bad-bg hover:text-bad" onClick={() => { setFiles((x) => x.filter((y) => y.id !== f.id)); touch(); }}><X size={16} aria-hidden /></button>
                </span>
              ))}
              <span className="flex-1" />
              <input ref={fileInput} type="file" multiple className="sr-only" tabIndex={-1} aria-label="Chọn file đính kèm" onChange={(e) => { for (const f of Array.from(e.target.files ?? [])) upload.mutate(f); e.target.value = ""; }} />
              <Button variant="ghost" className={cn("!min-h-8 !text-primary", drag && "bg-primary-soft")} loading={upload.isPending} onClick={() => fileInput.current?.click()}><Plus size={16} aria-hidden />Thêm tệp</Button>
            </div>
            <IssueList check={check} path="file_ids" />
          </section>
        </div>

        <Rail
          todo={todo}
          full={fullPreview}
          onFull={setFullPreview}
          hint={<>
            {others && (others.errors.length > 0 || others.warnings.length > 0) && <IssueList check={others} all />}
            <ErrorText error={save.error ?? (checked ? null : dry.error) ?? upload.error ?? (issuesOf(send.error) ? null : send.error)} />
            {check && !check.errors.length && (check.warnings.length ? <p className="rounded-md border border-warn-border bg-warn-bg px-3 py-2 text-sm">Đạt kiểm tra, còn {check.warnings.length} việc nên sửa. Bài vẫn gửi được.</p> : <Notice>Đạt kiểm tra tự động.</Notice>)}
          </>}
          actions={
            <Button variant="secondary" className="!min-h-9 w-full" loading={dry.isPending && (manual || !checked)} disabled={busy} onClick={() => { setManual(true); dry.mutate(rev); }} data-testid="check">Kiểm tra lại</Button>
          }
          preview={<div className="p-6"><div className="rounded-card bg-card px-10 py-8 shadow-surface"><ArticleView content={previewContent} state="published" /></div></div>}
          previewWidth={880}
          previewLabel="Trang đọc như sale sẽ thấy. Phần để trống không hiện ra."
        />
      </div>
      {recompose && <RecomposeDialog id={id} onClose={() => setRecompose(false)} />}
    </div>
  );
}

/** The mark "✦ AI" next to a field the AI filled and the person has not changed. */
function AiMark() {
  return <span className="inline-flex items-center gap-1 rounded-md bg-ai-bg px-1.5 text-xs font-medium text-ai" data-testid="ai-mark"><Sparkles size={12} aria-hidden />AI</span>;
}

/** A folded block of the body (an example, the FAQ): one row that opens in place. */
function Fold({ icon: I, label, open, onToggle, children }: { icon: typeof Calculator; label: string; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <div className={cn("rounded-[12px]", open ? "border border-dashed border-primary-border bg-card" : "bg-workspace")}>
      <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 px-4 text-left text-sm text-foreground">
        <I size={16} aria-hidden className={open ? "text-primary" : "text-muted-foreground"} />
        <span className={cn("min-w-0 flex-1 truncate", open && "font-medium text-primary")}>{label}</span>
        {open ? <ChevronDown size={16} aria-hidden className="text-muted-foreground" /> : <ChevronRight size={16} aria-hidden className="text-muted-foreground" />}
      </button>
      {open && <div className="px-4 pb-4">{children}</div>}
    </div>
  );
}

/** Tags as chips: Enter or a comma adds one, Backspace on an empty box removes the last. */
function TagInput({ tags, onChange }: { tags: string[]; onChange: (t: string[]) => void }) {
  const [v, setV] = useState("");
  const commit = (raw: string) => {
    const add = raw.split(",").map((t) => t.trim()).filter(Boolean);
    setV("");
    if (!add.length) return;
    const next = [...tags];
    for (const t of add) if (!next.includes(t) && next.length < 10) next.push(t);
    onChange(next);
  };
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-[10px] border border-border bg-card px-2 py-1 focus-within:border-primary">
      {tags.map((t) => (
        <span key={t} className="inline-flex h-6 items-center gap-1 rounded-md bg-muted pr-1 pl-2 text-sm font-medium">#{t}
          <button type="button" aria-label={`Bỏ thẻ ${t}`} onClick={() => onChange(tags.filter((x) => x !== t))} className="flex size-4 cursor-pointer items-center justify-center rounded text-muted-foreground hover:text-bad"><X size={12} aria-hidden /></button>
        </span>
      ))}
      <input
        id="f-tags" aria-label="Thẻ" list="kn-tags" data-testid="f-tags" placeholder={tags.length ? "Thêm thẻ…" : "com, gia-hạn, chốt-kỳ"} value={v}
        className="h-7 min-w-28 flex-1 bg-transparent text-sm outline-none placeholder:text-faint max-sm:text-base"
        onChange={(e) => { if (e.target.value.includes(",")) commit(e.target.value); else setV(e.target.value); }}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(v); } else if (e.key === "Backspace" && !v && tags.length) onChange(tags.slice(0, -1)); }}
        onBlur={() => commit(v)}
      />
    </div>
  );
}

const SEG = { ok: "bg-ok-dot", review: "bg-ai-dot", fix: "bg-warn-dot", empty: "bg-border" } as const;
const hhmmOf = (iso: string) => {
  const d = new Date(iso);
  const same = d.toDateString() === new Date().toDateString();
  const t = d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", hour12: false });
  return same ? `${t} hôm nay` : `${t} ${d.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" })}`;
};

/** "Claude đã soạn sẵn bản nháp": shown only when the last save came from an AI connection (module8 R17). The hub itself never calls a model. */
function AiBand({ ai, tally, onRedo }: { ai: NonNullable<ArticleDetail["ai"]>; tally: { ok: number; review: number; fix: number; empty: number }; onRedo: () => void }) {
  const src = ai.source;
  const parts = [
    tally.ok > 0 && `${tally.ok} phần ổn`,
    tally.review > 0 && `${tally.review} phần AI soạn cần xem`,
    tally.fix > 0 && `${tally.fix} phần nên sửa`,
    tally.empty > 0 && `${tally.empty} phần để trống`,
  ].filter(Boolean);
  return (
    <section className="flex flex-wrap items-center gap-4 rounded-card border border-ai-border bg-ai-bg px-5 py-4" aria-label="Bản nháp do AI soạn" data-testid="ai-band">
      <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-card text-ai shadow-surface"><Bot size={20} /></span>
      <div className="min-w-0 flex-1 basis-80">
        <h2 className="text-base font-semibold">Claude đã soạn sẵn bản nháp, cậu chỉ cần xem lại</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {src ? `Soạn qua Kết nối AI lúc ${hhmmOf(src.at)}${src.files.length ? `, từ tệp ${src.files.join(", ")}` : ""}. ` : "Soạn qua Kết nối AI. "}
          Ô có dấu <span className="font-medium text-ai">✦ AI</span> là Claude điền, cậu sửa ô nào thì dấu đó mất.
        </p>
        <div className="mt-3 flex h-1 gap-1 overflow-hidden rounded-full" role="img" aria-label={parts.join(", ")}>
          {(["ok", "review", "fix", "empty"] as const).filter((k) => tally[k] > 0).map((k) => <span key={k} className={SEG[k]} style={{ flexGrow: tally[k] }} />)}
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">{parts.join(" · ")}</p>
      </div>
      <Button variant="secondary" onClick={onRedo} data-testid="ai-redo"><Sparkles size={14} aria-hidden />Nhờ Claude soạn lại</Button>
    </section>
  );
}

/** "Nhờ Claude soạn lại": a sentence to copy into the person's own Claude. The reply goes back through Kết nối AI. */
function RecomposeDialog({ id, onClose }: { id: string | undefined; onClose: () => void }) {
  const cmd = id
    ? `Dùng Kết nối AI của SoE Hub: đọc bài Knowledge có id ${id} bằng knowledge_get, đọc cả các tệp đính kèm, soạn lại các phần còn thiếu hoặc còn yếu, rồi gửi bản mới bằng knowledge_submit với id này. Giữ nguyên các phần tôi đã sửa tay.`
    : "";
  return (
    <Modal title="Nhờ Claude soạn lại" open onClose={onClose} maxWidth="max-w-[560px]">
      <div className="flex flex-col gap-3 text-sm">
        <p className="text-muted-foreground">SoE Hub không tự gọi AI. Cậu chép câu lệnh dưới đây sang Claude đã nối qua Kết nối AI. Claude đọc bài này, soạn lại rồi gửi bản mới về đúng bài (công cụ <span className="font-mono">knowledge_submit</span>), nên bài sẽ vào hàng chờ duyệt.</p>
        {id ? (
          <>
            <CodeFrame label="Câu lệnh cho Claude"><span data-testid="ai-redo-cmd">{cmd}</span></CodeFrame>
            <div className="flex justify-end"><CopyButton getText={() => cmd} testid="ai-redo-copy"><Bot size={14} aria-hidden />Sao chép câu lệnh</CopyButton></div>
          </>
        ) : <Notice>Lưu nháp trước để bài có mã, rồi quay lại đây.</Notice>}
        <p className="text-xs text-muted-foreground">Chưa nối AI? Vào <Link to="/tai-khoan/token" className="text-primary hover:underline">Kết nối AI</Link> để bật.</p>
      </div>
    </Modal>
  );
}
