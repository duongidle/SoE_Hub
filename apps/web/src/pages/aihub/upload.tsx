import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import type { PageAction } from "@/lib/page-actions";
import { BookOpen, Check, CircleCheck, CircleX, Eye, FileText, Folder, FolderOpen, MessageSquare, Plus, Save, Search, Send, Trash2, TriangleAlert, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Button, ErrorText, Input, Modal, PageTitle, Select, Textarea } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useMe } from "@/lib/session";
import { CLIENT_LABEL, GROUP_LABEL, issuesOf, type CheckResult, type Issue } from "../library/common";
import { Count, FieldLabel, issuesFor, LineList, Rail, Section, SectionIssues, stateOf, type TodoItem } from "../library/compose";
import { AiBadge, AiBand, type AiInfo } from "../library/ai-band";
import { AskClaudeDialog } from "./ask-claude";
import { readForEdit } from "../library/read-for-edit";
import { Overview, type SkillDetail, type SkillExample } from "./detail";
import { SKILL_ICON, SkillIcon } from "./skill-icon";

type Pkg = { kind: "zip"; name: string; zip_base64: string } | { kind: "files"; name: string; files: { path: string; content: string; encoding: "utf8" | "base64" }[] };
const IMAGE = /\.(png|jpe?g|gif|webp)$/i;

const toBase64 = (buf: ArrayBuffer) => {
  let s = "";
  const b = new Uint8Array(buf);
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
async function readFiles(list: { path: string; file: File }[]): Promise<Pkg> {
  // A folder is dropped as "<folder>/SKILL.md": the folder name is not part of the package.
  const roots = new Set(list.map((x) => x.path.split("/")[0]));
  const strip = roots.size === 1 && list.every((x) => x.path.includes("/"));
  const files = await Promise.all(
    list.map(async ({ path, file }) => {
      const p = strip ? path.split("/").slice(1).join("/") : path;
      return IMAGE.test(p) ? { path: p, content: toBase64(await file.arrayBuffer()), encoding: "base64" as const } : { path: p, content: await file.text(), encoding: "utf8" as const };
    }),
  );
  return { kind: "files", name: `${[...roots][0] ?? "thư mục"} (${files.length} file)`, files };
}
type Entry = { isFile: boolean; isDirectory: boolean; name: string; file?: (cb: (f: File) => void) => void; createReader?: () => { readEntries: (cb: (e: Entry[]) => void) => void } };
async function walk(entry: Entry, prefix: string, out: { path: string; file: File }[]): Promise<void> {
  if (entry.isFile) {
    const file = await new Promise<File>((res) => entry.file!(res));
    out.push({ path: prefix + entry.name, file });
  } else if (entry.isDirectory) {
    const reader = entry.createReader!();
    for (;;) {
      const batch = await new Promise<Entry[]>((res) => reader.readEntries(res));
      if (!batch.length) break;
      for (const e of batch) await walk(e, `${prefix}${entry.name}/`, out);
    }
  }
}

/** Which section a finding belongs to, by its path (aihub/kind.ts). */
const SECTION_OF: [string, string][] = [["files", "s-package"], ["SKILL.md", "s-package"], ["display_name", "s-intro"], ["group", "s-intro"], ["tags", "s-intro"], ["clients", "s-intro"], ["icon", "s-intro"], ["sample_prompts", "s-prompts"], ["example", "s-example"], ["knowledge_sources", "s-sources"], ["stop_conditions", "s-safety"], ["side_effects", "s-safety"], ["version", "s-version"], ["replaces", "s-version"], ["change_note", "s-version"]];
const sectionOf = (path: string) => SECTION_OF.find(([p]) => path === p || path.startsWith(`${p}.`) || path.startsWith(`${p}#`))?.[1] ?? "s-package";
const AI_FIELDS: Record<string, string[]> = { pkg: [], intro: ["display_name", "description", "group", "clients", "tags", "icon"], prompts: ["sample_prompts"], example: ["example"], sources: ["knowledge_sources"], safety: ["stop_conditions", "side_effects"], version: ["change_note"] };
const MAX = { prompts: 5, prompt: 200, steps: 6, sources: 10, stops: 6 };
const blankExample = (): SkillExample => ({ user_says: "", steps: [{ text: "", detail: "" }], result_file: null, result_text: "" });
type Source = { id: string; title: string; updated_at?: string | null };

/** What the edit page loads: the working version, or the live one (`version_status` "published") when there is no draft. */
type EditSkill = SkillDetail & { replaces: string | null; version_status: string; ai?: AiInfo | null };

/** The routes /ai-hub/tai-len and /ai-hub/tai-len/$id: send a new skill, or a new version of one of mine. */
export function UploadRoute() {
  const { id } = useParams({ strict: false }) as { id?: string };
  // The working version, or the live one when a published skill has no draft yet.
  const q = useQuery({ queryKey: ["aihub", "skill", id, "edit"], enabled: !!id, gcTime: 0, retry: false, queryFn: () => readForEdit<EditSkill>(`/aihub/skills/${id}`) });
  if (id && q.error) return <div className="px-6 py-6"><ErrorText error={q.error} /></div>;
  if (id && !q.data) return <p className="px-6 py-6 text-sm text-muted-foreground">Đang tải...</p>;
  // The plain live read answers for any reader; only the author gets an editable form (the server would refuse the save anyway).
  if (q.data && !q.data.is_author) return <div className="px-6 py-6"><ErrorText error={new Error("Chỉ tác giả sửa được skill này.")} /></div>;
  return <SkillUploadPage key={id ?? "new"} id={id} initial={q.data ?? null} />;
}

/** Search published articles to use as the skill's sources (the server checks they are published). */
function SourcePicker({ value, onChange, stale, onDismiss }: { value: Source[]; onChange: (v: Source[]) => void; stale: (id: string) => (Issue & { days?: number; post_id?: string }) | undefined; onDismiss: (id: string) => void }) {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 300); return () => clearTimeout(t); }, [text]);
  const found = useQuery({ queryKey: ["knowledge", "pick", q], enabled: q.length >= 2, queryFn: () => api<{ id: string; title: string }[]>("GET", `/knowledge/search?limit=6&q=${encodeURIComponent(q)}`) });
  const picked = new Set(value.map((x) => x.id));
  const rows = (found.data ?? []).filter((a) => !picked.has(a.id));
  return (
    <div className="flex flex-col gap-3">
      {value.length > 0 && (
        <ul className="divide-y divide-border-soft overflow-hidden rounded-[12px] border border-border" data-testid="sources">
          {value.map((a) => {
            const w = stale(a.id);
            return (
              <li key={a.id} className={w ? "bg-warn-bg/60" : undefined}>
                <div className="flex min-h-14 items-center gap-3 px-3 py-2">
                  <BookOpen size={16} aria-hidden className={w ? "shrink-0 text-warn" : "shrink-0 text-primary"} />
                  <span className="min-w-0 flex-1"><Link to="/knowledge/$id" params={{ id: a.id }} className="block text-sm font-semibold hover:underline [overflow-wrap:anywhere]">{a.title}</Link><span className="block text-xs text-muted-foreground">Bài Knowledge{a.updated_at ? ` · cập nhật ${new Date(a.updated_at).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" })}` : ""}</span></span>
                  <button type="button" aria-label={`Bỏ bài ${a.title}`} title="Bỏ bài" onClick={() => onChange(value.filter((x) => x.id !== a.id))} className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-bad-bg hover:text-bad"><X size={16} aria-hidden /></button>
                </div>
                {w && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 pb-3 pl-10 text-sm" data-testid="stale-source">
                    <span className="min-w-0 flex-1 basis-60"><b className="font-semibold">Nên làm:</b> {w.message} {w.hint}</span>
                    <button type="button" onClick={() => onDismiss(w.post_id ?? w.message)} className="cursor-pointer text-sm font-medium text-muted-foreground hover:text-foreground">Bỏ qua</button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {value.length < MAX.sources && (
        <div className="relative">
          <Search size={16} aria-hidden className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" />
          <Input className="!pl-9" aria-label="Tìm bài Knowledge" placeholder="Tìm bài Knowledge theo tên, ví dụ: bảng giá" value={text} onChange={(e) => setText(e.target.value)} data-testid="source-search" />
          {q.length >= 2 && (
            <ul className="mt-2 rounded-[12px] border border-border bg-card" data-testid="source-results">
              {found.isPending && <li className="px-3 py-2 text-sm text-muted-foreground">Đang tìm...</li>}
              {!found.isPending && rows.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">Không có bài khớp</li>}
              {rows.map((a) => (
                <li key={a.id}>
                  <button type="button" onClick={() => { onChange([...value, { id: a.id, title: a.title }]); setText(""); }} className="flex min-h-10 w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted">
                    <Plus size={16} aria-hidden className="shrink-0 text-primary" /><span className="min-w-0 [overflow-wrap:anywhere]">{a.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export function SkillUploadPage({ id: initialId, initial }: { id?: string; initial: EditSkill | null }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [id, setId] = useState(initialId);
  const [pkg, setPkg] = useState<Pkg | null>(null);
  const [form, setForm] = useState({
    group: initial?.group ?? "", tags: initial?.tags.join(", ") ?? "", clients: initial?.clients ?? ([] as string[]),
    version: initial?.package_version ?? "1.0.0", change_note: initial?.change_note ?? "",
    // Opened from the live version (no draft): its `replaces` link is usually already applied (the replaced skill was archived when
    // this version went live), so a new version starts without it, as the old upload dialog did; the author can pick it again.
    replaces: initial?.version_status === "published" ? "" : (initial?.replaces ?? ""),
  });
  const [displayName, setDisplayName] = useState(initial?.display_name ?? "");
  const [icon, setIcon] = useState<string | null>(initial?.icon ?? null);
  const [prompts, setPrompts] = useState<string[]>(initial?.sample_prompts ?? []);
  const [example, setExample] = useState<SkillExample | null>(initial?.example ?? null);
  const [sources, setSources] = useState<Source[]>(initial?.knowledge_sources?.map((x) => ({ id: x.id, title: x.title, updated_at: x.updated_at })) ?? []);
  const [stops, setStops] = useState<string[]>(initial?.stop_conditions ?? []);
  const [sideEffects, setSideEffects] = useState<"none" | "writes" | null>(initial?.side_effects ?? null);
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [readErr, setReadErr] = useState<string | null>(null);
  const [rev, setRev] = useState(0);
  const [askOpen, setAskOpen] = useState(false);
  const touch = () => setRev((r) => r + 1);
  const folder = useRef<HTMLInputElement>(null);
  const zipIn = useRef<HTMLInputElement>(null);
  const meId = useMe().data?.user.id;
  const published = useQuery({ queryKey: ["aihub", "published-names", meId], queryFn: () => api<{ id: string; name: string }[]>("GET", `/aihub/search?limit=50&sort=newest&author_id=${meId}`), enabled: !!meId });
  const set = (p: Partial<typeof form>) => { setForm((f) => ({ ...f, ...p })); touch(); };
  const tagList = form.tags.split(",").map((t) => t.trim()).filter(Boolean);
  const exampleOut = example && (example.user_says.trim() || example.steps.some((s) => s.text.trim()) || example.result_text.trim() || example.result_file) ? { ...example, steps: example.steps.filter((s) => s.text.trim() || s.detail.trim()) } : null;
  const body = () => ({
    ...(pkg ? (pkg.kind === "zip" ? { zip_base64: pkg.zip_base64 } : { files: pkg.files }) : {}),
    display_name: displayName.trim() || null,
    group: form.group || null,
    tags: tagList,
    clients: form.clients,
    version: form.version,
    change_note: form.change_note,
    replaces: form.replaces || null,
    icon,
    sample_prompts: prompts.map((t) => t.trim()).filter(Boolean),
    example: exampleOut,
    knowledge_sources: sources.map((s) => s.id),
    stop_conditions: stops.map((t) => t.trim()).filter(Boolean),
    side_effects: sideEffects,
  });
  const pick = async (fn: () => Promise<Pkg>) => {
    setReadErr(null);
    try { setPkg(await fn()); setCheck(null); touch(); } catch (e) { setReadErr(e instanceof Error ? e.message : "Không đọc được gói."); }
  };
  const onZip = (f: File) => void pick(async () => ({ kind: "zip", name: f.name, zip_base64: toBase64(await f.arrayBuffer()) }));
  // A reply to an older check never overwrites a newer one: each call carries the edit count it was made at.
  const revRef = useRef(0);
  useEffect(() => { revRef.current = rev; }, [rev]);
  const [checkedAt, setCheckedAt] = useState(-1);
  const dry = useMutation({
    mutationFn: (_at: number) => api<{ ok: boolean } & CheckResult>("POST", "/aihub/skills/submit", { id, check_only: true, ...body() }),
    onSuccess: (r, at) => { if (at === revRef.current) { setCheck({ errors: r.errors, warnings: r.warnings }); setCheckedAt(at); } },
  });
  const ready = !!pkg || !!id;
  // After the first check, the labels follow the edits: the same rule check runs 1.2 s after the last change (no AI).
  const checked = check !== null;
  useEffect(() => {
    // Not while a new package is picked: each check would send the whole zip again. The author presses Kiểm tra instead.
    if (!checked || rev === 0 || !ready || pkg) return;
    const t = setTimeout(() => dry.mutate(rev), 1200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev, checked]);
  const send = useMutation({
    mutationFn: () => api<{ post_id: string; published: boolean; check: CheckResult }>("POST", "/aihub/skills/submit", { id, ...body() }),
    onSuccess: (r) => {
      setId(r.post_id);
      notify.ok(r.published ? "Đã xuất bản" : "Đã gửi duyệt");
      void qc.invalidateQueries({ queryKey: ["aihub"] });
      void qc.invalidateQueries({ queryKey: ["skill"] });
      void nav({ to: "/ai-hub" });
    },
    onError: (e) => setCheck(issuesOf(e)),
  });
  const busy = (dry.isPending && !checked) || send.isPending;
    const shownName = initial?.name;

  const st = {
    pkg: stateOf(check, ["files", "SKILL.md"], ready, true),
    intro: stateOf(check, ["display_name", "group", "tags", "clients", "icon"], !!form.group, true),
    prompts: stateOf(check, ["sample_prompts"], prompts.some((t) => t.trim())),
    example: stateOf(check, ["example"], !!exampleOut),
    sources: stateOf(check, ["knowledge_sources"], sources.length > 0),
    safety: stateOf(check, ["stop_conditions", "side_effects"], !!sideEffects || stops.some((t) => t.trim())),
    version: stateOf(check, ["version", "replaces", "change_note"], !!form.version.trim(), true),
  };
  if (st.pkg.state === "ok" && pkg) st.pkg = { state: "ok", text: pkg.kind === "files" ? `${pkg.files.length} file` : "Đã chọn zip" };

  const todo: TodoItem[] = [];
  for (const e of check?.errors ?? []) todo.push({ state: "need", text: e.message, to: sectionOf(e.path) });
  for (const w of check?.warnings ?? []) todo.push({ state: "warn", text: w.message, to: sectionOf(w.path) });
  if (!check) {
    if (!ready) todo.push({ state: "need", text: "Chưa chọn gói skill", to: "s-package" });
    if (!form.group) todo.push({ state: "need", text: "Chưa chọn nhóm", to: "s-intro" });
  }
  if (check && !check.errors.some((e) => e.code === "secret_found")) todo.push({ state: "ok", text: "Không có khoá, mật khẩu hay token trong gói", to: "s-package" });

  const summary = check && (check.errors.length ? <><CircleX size={16} aria-hidden className="shrink-0 text-bad" />{check.errors.length} lỗi, {check.warnings.length} cảnh báo</> : check.warnings.length ? <><TriangleAlert size={16} aria-hidden className="shrink-0 text-warn" />Đạt, {check.warnings.length} cảnh báo</> : <><CircleCheck size={16} aria-hidden className="shrink-0 text-ok" />Đạt kiểm tra tự động</>);
  const previewName = displayName.trim() || shownName || (pkg ? pkg.name.replace(/\.zip$/i, "") : "Tên skill");
  const preview: SkillDetail = {
    id: id ?? "new", state: "published", name: shownName ?? "", display_name: previewName, description: initial?.description ?? "Mô tả lấy từ dòng description trong SKILL.md.", group: form.group || null, tags: tagList, clients: form.clients,
    package_version: form.version, change_note: form.change_note, author: { id: meId ?? "", name: "" }, published_at: null, download_count: 0, tree: pkg?.kind === "files" ? pkg.files.map((f) => ({ path: f.path, size: f.content.length, type: "text" as const })) : (initial?.tree ?? []), skill_md: null,
    install: { claude_code: "", claude_code_path: "", claude_desktop: "", claude_ai: "" }, is_author: false, can_review: false,
    icon, sample_prompts: prompts.filter((t) => t.trim()), example: exampleOut, stop_conditions: stops.filter((t) => t.trim()), side_effects: sideEffects, knowledge_sources: sources.map((s) => ({ ...s, updated_at: null })),
  };
  const setStep = (i: number, p: Partial<{ text: string; detail: string }>) => { if (example) { setExample({ ...example, steps: example.steps.map((s, k) => (k === i ? { ...s, ...p } : s)) }); touch(); } };

  // A draft opened for editing is checked once at once, so the stale-source warnings show as soon as the page does.
  useEffect(() => { if (initialId) dry.mutate(0); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const ai = initial?.ai && initial.ai.fields.length ? initial.ai : null;
  const [edited, setEdited] = useState<Set<string>>(new Set());
  const mark = (...k: string[]) => setEdited((s) => new Set([...s, ...k]));
  const aiOn = (k: string) => !!ai?.fields.includes(k) && !edited.has(k);
  const aiIn = (sec: keyof typeof AI_FIELDS) => AI_FIELDS[sec]!.some(aiOn);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const saveDraft = useMutation({
    mutationFn: () => api<{ post_id: string }>("POST", "/aihub/skills", { id, ...body() }),
    onSuccess: (r) => { setId(r.post_id); setSavedAt(new Date()); void qc.invalidateQueries({ queryKey: ["aihub"] }); notify.ok("Đã lưu nháp"); },
    onError: (e) => setCheck(issuesOf(e)),
  });
  const notes = form.change_note.split("\n");
  const treePaths = pkg?.kind === "files" ? pkg.files.map((f) => ({ path: f.path, size: f.content.length })) : (initial?.tree ?? []).map((t) => ({ path: t.path, size: t.size }));
  const treeRows = (() => {
    const rows: { name: string; depth: number; dir: boolean }[] = [];
    const seen = new Set<string>();
    for (const t of [...treePaths].sort((a, b) => a.path.localeCompare(b.path))) {
      const parts = t.path.split("/");
      parts.forEach((part, i) => {
        const key = parts.slice(0, i + 1).join("/");
        if (seen.has(key)) return;
        seen.add(key);
        rows.push({ name: part, depth: i, dir: i < parts.length - 1 });
      });
    }
    return rows;
  })();
  const totalKb = Math.max(1, Math.round(treePaths.reduce((n, t) => n + t.size, 0) / 1024));
  const rule = (label: string, hint: string | null, paths: string[], code?: string) => {
    const f = issuesFor(check, paths);
    const errs = code ? f.errors.filter((e) => e.code === code) : f.errors;
    const warns = code ? f.warnings.filter((e) => e.code === code) : f.warnings;
    return { label, hint, state: !check ? "idle" : errs.length ? "bad" : warns.length ? "warn" : "ok" } as { label: string; hint: string | null; state: "idle" | "bad" | "warn" | "ok" };
  };
  const rules = [
    rule("SKILL.md hợp lệ, có name và description", initial?.name ? `${initial.name}` : null, ["SKILL.md"]),
    rule("name đúng chuẩn và chưa ai dùng", "chữ thường, số, gạch ngang", ["SKILL.md#name"]),
    rule("Tệp được nhắc trong SKILL.md đều có trong gói", null, ["files"]),
    rule("Không có khoá, token, tệp .env hay đường dẫn máy cá nhân", null, ["files", "SKILL.md"], "secret_found"),
    rule("description có nói khi nào dùng", null, ["SKILL.md#description"]),
  ];
  const stale = (check?.warnings ?? []).filter((w) => w.code === "source_updated_since" && !dismissed.has(String((w as Issue & { post_id?: string }).post_id ?? w.message))) as (Issue & { post_id?: string; days?: number })[];
  const staleFor = (sid: string) => stale.find((w) => w.post_id === sid);
  const secs = [st.pkg, st.intro, st.prompts, st.example, st.sources, st.safety, st.version];
  const keys = ["pkg", "intro", "prompts", "example", "sources", "safety", "version"] as const;
  const counts = { ok: 0, review: 0, fix: 0, empty: 0 };
  secs.forEach((x, n) => { if (x.state === "warn" || x.state === "need") counts.fix++; else if (x.state === "empty") counts.empty++; else if (aiIn(keys[n]!)) counts.review++; else counts.ok++; });
  const askCommand = `Soạn lại bản nháp skill "${initial?.display_name || initial?.name || shownName || "skill"}" trên AI Hub (id ${id ?? "chưa có"}): đọc SKILL.md và các tệp trong gói, điền lại tên hiển thị, câu mẫu, ví dụ thực tế, điểm dừng, rồi lưu bằng skill_submit (không gửi duyệt).`;
  const actions: PageAction[] = [
    { key: "preview", label: "Xem trước", icon: Eye, priority: "secondary", onClick: () => setPreviewOpen(true), testid: "preview-open" },
    { key: "save", label: "Lưu nháp", icon: Save, priority: "secondary", disabled: !ready, loading: saveDraft.isPending, onClick: () => saveDraft.mutate(), testid: "save-draft" },
    { key: "submit", label: "Gửi duyệt", icon: Send, priority: "primary", disabled: !ready || busy, loading: send.isPending, onClick: () => send.mutate(), testid: "submit" },
  ];
  const previewNode = (
    <div className="p-6">
      <div className="flex items-start gap-4 rounded-card bg-card p-6 shadow-surface">
        <SkillIcon icon={icon} group={form.group} size={64} />
        <div className="min-w-0"><p className="text-2xl leading-tight font-semibold">{previewName}</p><p className="mt-1 text-sm text-muted-foreground">{preview.description}</p><p className="mt-1 text-sm text-muted-foreground">v{form.version}{form.group ? ` · ${GROUP_LABEL[form.group] ?? form.group}` : ""}</p></div>
      </div>
      <div className="mt-4 rounded-card bg-card p-6 shadow-surface"><Overview s={preview} /></div>
    </div>
  );
  const textFiles = pkg?.kind === "files" ? pkg.files.map((f) => f.path) : (initial?.tree.filter((t) => t.type === "text").map((t) => t.path) ?? []);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <PageTitle items={actions} actions={savedAt ? <span className="num text-sm text-muted-foreground" data-testid="saved-at">Đã lưu {savedAt.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}</span> : null}>Gửi skill · bản nháp</PageTitle>
      <div className="mx-auto w-full max-w-[1400px] px-4 py-6 pb-16 sm:px-6">
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
          <div className="flex min-w-0 flex-col gap-5">
            {ai && (
              <AiBand
                label="Bản nháp do Claude soạn"
                description={`Gửi qua ${ai.source?.connection ?? "Kết nối AI"}${ai.source ? ` lúc ${new Date(ai.source.at).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })} hôm nay` : ""}${ai.source?.files?.length ? `, kèm gói ${ai.source.files[0]}` : ""}. Claude đọc SKILL.md và các tệp trong gói để điền phần giới thiệu bên dưới.`}
                tally={counts}
                onRedo={() => setAskOpen(true)}
                redoTestid="ask-claude"
                countsTestid="ai-band-counts"
              />
            )}
            <Section id="s-package" n={1} title={initialId && shownName ? `Gói skill ${shownName}` : "Gói skill"} shows="Phần người dùng tải về và cài. Hệ thống kiểm tra theo chuẩn Agent Skills." state={st.pkg}>
              {ready && treeRows.length > 0 && (
                <div className="mb-4 grid gap-5 md:grid-cols-[minmax(0,260px)_minmax(0,1fr)]" data-testid="pkg-tree">
                  <div className="rounded-[12px] border border-border-soft bg-workspace p-3">
                    <p className="flex items-center justify-between gap-2 px-1 pb-2 text-sm font-medium"><span className="inline-flex min-w-0 items-center gap-1.5"><FolderOpen size={16} aria-hidden className="shrink-0 text-muted-foreground" /><span className="truncate font-mono text-sm">{shownName ?? (pkg ? pkg.name.replace(/\.zip$/i, "") : "gói")}</span></span><span className="num shrink-0 text-xs text-muted-foreground">{treePaths.length} tệp · {totalKb} KB</span></p>
                    <ul className="flex flex-col gap-0.5 font-mono text-xs">
                      {treeRows.map((r, n) => <li key={n} className="flex items-center gap-1.5 py-0.5" style={{ paddingLeft: r.depth * 14 }}>{r.dir ? <Folder size={14} aria-hidden className="shrink-0 text-muted-foreground" /> : <FileText size={14} aria-hidden className="shrink-0 text-muted-foreground" />}<span className="truncate">{r.name}</span></li>)}
                    </ul>
                  </div>
                  <ul className="flex flex-col gap-3" data-testid="pkg-rules">
                    {rules.map((r) => (
                      <li key={r.label} className="flex items-start gap-2.5 text-sm">
                        <span aria-hidden className={cn("mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full", r.state === "ok" ? "bg-ok-bg text-ok" : r.state === "bad" ? "bg-bad-bg text-bad" : r.state === "warn" ? "bg-warn-bg text-warn" : "bg-muted text-muted-foreground")}>{r.state === "ok" ? <Check size={12} /> : r.state === "idle" ? <span className="size-1.5 rounded-full bg-current" /> : <TriangleAlert size={12} />}</span>
                        <span><span className="block">{r.label}</span>{r.hint && <span className="block text-xs text-muted-foreground">{r.hint}</span>}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div
                className="flex gap-3 rounded-[12px] border border-dashed border-primary-border bg-primary-soft/40 p-4 text-sm"
                data-testid="dropzone"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const items = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry() as Entry | null).filter((x): x is Entry => !!x);
                  const zip = [...e.dataTransfer.files].find((f) => /\.zip$/i.test(f.name));
                  if (zip) return onZip(zip);
                  void pick(async () => { const out: { path: string; file: File }[] = []; for (const en of items) await walk(en, "", out); return readFiles(out); });
                }}
              >
                <span className="flex size-10 shrink-0 items-center justify-center rounded-[12px] border border-primary-border bg-card text-primary"><Upload size={20} aria-hidden /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-muted-foreground">Chọn file zip, chọn thư mục, hoặc kéo thả vào đây. Thư mục có <b className="font-semibold text-foreground">SKILL.md</b> ở gốc, đầu file có <code className="font-mono text-xs text-primary">name</code> và <code className="font-mono text-xs text-primary">description</code>.</p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <input ref={zipIn} type="file" accept=".zip" aria-label="Chọn file zip" data-testid="zip-input" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onZip(f); e.target.value = ""; }} />
                    <Button type="button" variant="secondary" onClick={() => zipIn.current?.click()}><Upload size={16} aria-hidden />{pkg ? "Đổi file zip" : "Chọn file zip"}</Button>
                    <Button type="button" variant="secondary" onClick={() => folder.current?.click()}><Folder size={16} aria-hidden />Chọn thư mục</Button>
                    <input
                      ref={folder}
                      type="file"
                      className="hidden"
                      aria-label="Chọn thư mục"
                      // @ts-expect-error webkitdirectory is not in the React types
                      webkitdirectory=""
                      multiple
                      onChange={(e) => { const fs = [...(e.target.files ?? [])]; if (fs.length) void pick(() => readFiles(fs.map((file) => ({ path: (file as File & { webkitRelativePath: string }).webkitRelativePath || file.name, file })))); e.target.value = ""; }}
                    />
                    {pkg ? <span className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]" data-testid="pkg-name">Đã chọn: {pkg.name}</span> : <span className="text-sm text-muted-foreground">{initialId ? "Không chọn gói mới thì giữ gói đang có, chỉ gửi lại các trường bên dưới." : "Chưa có tệp nào được chọn"}</span>}
                  </div>
                  {readErr && <p role="alert" className="mt-2 text-sm text-bad">{readErr}</p>}
                </div>
              </div>
              <SectionIssues check={check} paths={["files", "SKILL.md"]} />
            </Section>

            <Section id="s-intro" n={2} title="Tên và giới thiệu" shows="Đầu trang skill và thẻ skill trong AI Hub" state={st.intro} ai={aiIn("intro")}>
              <div className="grid gap-5 sm:grid-cols-[auto_minmax(0,1fr)]">
                <div>
                  <FieldLabel optional>Biểu tượng</FieldLabel>
                  <div role="radiogroup" aria-label="Biểu tượng" className="grid grid-cols-3 gap-2" data-testid="f-icon">
                    {Object.entries(SKILL_ICON).map(([k, v]) => (
                      <button key={k} type="button" role="radio" aria-checked={icon === k || (!icon && k === "sparkles")} aria-label={v.label} title={v.label} onClick={() => { setIcon(k === "sparkles" ? null : k); mark("icon"); touch(); }}
                        className={cn("cursor-pointer rounded-[14px] border-2 p-0.5", icon === k || (!icon && k === "sparkles") ? "border-primary" : "border-transparent hover:border-border")}>
                        <SkillIcon icon={k} group={form.group} size={40} />
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex min-w-0 flex-col gap-4">
                  <div>
                    <FieldLabel htmlFor="f-display-name" optional right={<Count n={displayName.length} max={80} />}>Tên hiển thị{aiOn("display_name") && <AiBadge className="ml-2" />}</FieldLabel>
                    <Input id="f-display-name" maxLength={80} placeholder="Ví dụ: Tính com dự kiến" value={displayName} onChange={(e) => { setDisplayName(e.target.value); mark("display_name"); touch(); }} data-testid="f-display-name" />
                    <p className="mt-1.5 text-xs text-muted-foreground">Tiếng Việt có dấu. Để trống thì hiện tên skill trong SKILL.md.</p>
                  </div>
                  <div>
                    <FieldLabel htmlFor="f-description">Một câu nói skill làm gì{aiOn("description") && <AiBadge className="ml-2" />}</FieldLabel>
                    <Textarea id="f-description" rows={3} readOnly value={initial?.description ?? ""} placeholder="Lấy từ dòng description trong SKILL.md" data-testid="f-description" />
                    <p className="mt-1.5 text-xs text-muted-foreground">Sửa dòng description trong SKILL.md rồi đổi gói để cập nhật.</p>
                  </div>
                </div>
              </div>
              <div className="mt-5 grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                <div>
                  <FieldLabel>Nhóm <span className="text-bad" aria-hidden>*</span>{aiOn("group") && <AiBadge className="ml-2" />}</FieldLabel>
                  <Select aria-label="Nhóm" value={form.group} onChange={(e) => { set({ group: e.target.value }); mark("group"); }} data-testid="f-group">
                    <option value="">Chọn nhóm phân hệ...</option>
                    {Object.entries(GROUP_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </Select>
                </div>
                <fieldset>
                  <legend className="mb-1.5 text-sm font-medium">Dùng được ở{aiOn("clients") && <AiBadge className="ml-2" />}</legend>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {Object.entries(CLIENT_LABEL).map(([k, v]) => {
                      const on = form.clients.includes(k);
                      return (
                        <label key={k} className={cn("flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] border px-3 py-2 text-sm leading-tight transition-colors", on ? "border-primary-border bg-primary-soft text-primary" : "border-border bg-card hover:bg-primary-soft/50")}>
                          <input type="checkbox" className="sr-only" checked={on} onChange={(e) => { set({ clients: e.target.checked ? [...form.clients, k] : form.clients.filter((c) => c !== k) }); mark("clients"); }} />
                          {on && <Check size={14} aria-hidden />}{v}
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              </div>
              <div className="mt-4">
                <FieldLabel htmlFor="f-tags" right="Cách nhau dấu phẩy">Thẻ{aiOn("tags") && <AiBadge className="ml-2" />}</FieldLabel>
                <Input id="f-tags" aria-label="Thẻ" placeholder="bant, deal, hoa-hong" value={form.tags} onChange={(e) => { set({ tags: e.target.value }); mark("tags"); }} data-testid="f-tags" />
              </div>
              <SectionIssues check={check} paths={["display_name", "group", "tags", "clients", "icon"]} />
            </Section>

            <Section id="s-prompts" n={3} title="Nhờ Claude bằng lời thường" shows="Ba câu mẫu ở đầu phần tổng quan. Người dùng copy để thử." state={st.prompts} ai={aiIn("prompts")} testid="prompts-section">
              <LineList value={prompts} onChange={(v) => { setPrompts(v); mark("sample_prompts"); touch(); }} max={MAX.prompts} maxLen={MAX.prompt} placeholder="Làm báo giá cho khách 30 user, gói Pro" label="Câu mẫu" addLabel="Thêm câu" marker={<MessageSquare size={16} className="text-primary" />} testid="f-prompts" />
              <SectionIssues check={check} paths={["sample_prompts"]} />
            </Section>

            <Section id="s-example" n={4} title="Ví dụ thực tế" shows="Cho người dùng thấy trước kết quả khi cài. Dùng tên khách giả." state={st.example} ai={aiIn("example")} testid="example-section">
              {!example ? (
                <Button variant="secondary" className="w-fit" onClick={() => { setExample(blankExample()); touch(); }} data-testid="add-example"><Plus size={16} aria-hidden />Thêm ví dụ</Button>
              ) : (
                <div className="grid gap-5 md:grid-cols-2">
                  <div className="flex min-w-0 flex-col gap-4">
                    <div>
                      <FieldLabel htmlFor="f-user-says">Người dùng nói{aiOn("example") && <AiBadge className="ml-2" />}</FieldLabel>
                      <Textarea id="f-user-says" rows={3} placeholder="Làm báo giá cho Công ty Mẫu A, 30 user, gói Pro" value={example.user_says} maxLength={1000} onChange={(e) => { setExample({ ...example, user_says: e.target.value }); mark("example"); touch(); }} data-testid="f-user-says" />
                    </div>
                    <div>
                      <FieldLabel>Claude làm</FieldLabel>
                      <ol className="flex flex-col gap-2">
                        {example.steps.map((s, i) => (
                          <li key={i} className="flex flex-col gap-1.5 rounded-[12px] border border-border-soft p-2">
                            <div className="flex items-center gap-2">
                              <span className="num flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary">{i + 1}</span>
                              <Input aria-label={`Bước ${i + 1}`} placeholder="Đọc bảng giá" value={s.text} maxLength={300} onChange={(e) => { setStep(i, { text: e.target.value }); mark("example"); }} />
                              <button type="button" aria-label={`Xoá bước ${i + 1}`} title="Xoá bước" onClick={() => { setExample({ ...example, steps: example.steps.filter((_, k) => k !== i) }); touch(); }} className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-bad-bg hover:text-bad"><X size={16} aria-hidden /></button>
                            </div>
                            <Input className="ml-8 !w-[calc(100%-2rem)] !font-mono !text-xs" aria-label={`Chi tiết bước ${i + 1}`} placeholder="references/bang-gia.md" value={s.detail} maxLength={300} onChange={(e) => { setStep(i, { detail: e.target.value }); mark("example"); }} />
                          </li>
                        ))}
                      </ol>
                      {example.steps.length < MAX.steps && <button type="button" onClick={() => { setExample({ ...example, steps: [...example.steps, { text: "", detail: "" }] }); touch(); }} className="mt-2 inline-flex min-h-8 cursor-pointer items-center gap-1 text-sm font-medium text-primary hover:underline"><Plus size={16} aria-hidden />Thêm bước</button>}
                    </div>
                  </div>
                  <div className="flex min-w-0 flex-col gap-4">
                    <div>
                      <FieldLabel optional>Kết quả lấy từ tệp{aiOn("example") && <AiBadge className="ml-2" />}</FieldLabel>
                      <Select aria-label="File kết quả trong gói" value={example.result_file ?? ""} onChange={(e) => { setExample({ ...example, result_file: e.target.value || null }); mark("example"); touch(); }} data-testid="f-result-file">
                        <option value="">Không chọn file</option>
                        {example.result_file && !textFiles.includes(example.result_file) && <option value={example.result_file}>{example.result_file}</option>}
                        {textFiles.map((p) => <option key={p} value={p}>{p}</option>)}
                      </Select>
                    </div>
                    <div>
                      <FieldLabel htmlFor="f-result-text" optional>Kết quả ngắn</FieldLabel>
                      <Textarea id="f-result-text" rows={5} placeholder="Báo giá 1 trang, tổng 54.000.000 ₫, gửi kèm điều khoản." value={example.result_text} maxLength={2000} onChange={(e) => { setExample({ ...example, result_text: e.target.value }); mark("example"); touch(); }} data-testid="f-result-text" />
                    </div>
                    <p className="flex items-start gap-2 rounded-[12px] bg-ai-bg px-3 py-2.5 text-sm text-ai"><Eye size={16} aria-hidden className="mt-0.5 shrink-0" />Tên khách trong ví dụ là tên giả. Hệ thống sẽ cảnh báo nếu ví dụ có tên khách thật hoặc email.</p>
                    <button type="button" onClick={() => { setExample(null); touch(); }} className="inline-flex min-h-8 w-fit cursor-pointer items-center gap-1 text-sm font-medium text-muted-foreground hover:text-bad"><Trash2 size={16} aria-hidden />Bỏ ví dụ</button>
                  </div>
                </div>
              )}
              <SectionIssues check={check} paths={["example"]} />
            </Section>

            <Section id="s-sources" n={5} title="Skill lấy thông tin từ đâu" shows="Người dùng biết số trong skill có nguồn đã duyệt." state={stale.length ? { state: "warn", text: `${stale.length} việc nên làm` } : st.sources} ai={aiIn("sources")} testid="sources-section">
              <SourcePicker value={sources} onChange={(v) => { setSources(v); mark("knowledge_sources"); touch(); }} stale={staleFor} onDismiss={(sid) => setDismissed((d) => new Set([...d, sid]))} />
              <SectionIssues check={check ? { errors: check.errors, warnings: check.warnings.filter((w) => w.code !== "source_updated_since") } : null} paths={["knowledge_sources"]} />
            </Section>

            <Section id="s-safety" n={6} title="Khi nào skill dừng lại hỏi" shows="Người dùng và người duyệt biết skill được làm gì, không được làm gì." state={st.safety} ai={aiIn("safety")} testid="safety-section">
              <FieldLabel optional={sideEffects !== "writes"}>Skill sẽ hỏi lại người dùng khi{aiOn("stop_conditions") && <AiBadge className="ml-2" />}</FieldLabel>
              <LineList value={stops} onChange={(v) => { setStops(v); mark("stop_conditions"); touch(); }} max={MAX.stops} maxLen={MAX.prompt} placeholder="Trước khi gửi email cho khách" label="Điểm dừng" addLabel="Thêm điểm dừng" marker={<span className="size-2 rounded-full bg-warn-dot" />} testid="f-stops" />
              <p className="mt-5 mb-1.5 text-sm font-medium">Skill có tự gửi gì ra ngoài không?</p>
              <div role="radiogroup" aria-label="Skill có tự gửi hoặc ghi dữ liệu không" className="grid gap-2 sm:grid-cols-2" data-testid="f-side-effects">
                {([["none", "Không, chỉ soạn file", "Người dùng tự gửi cho khách"], ["writes", "Có gửi hoặc ghi dữ liệu", "Email, tin nhắn, Datahub. Người duyệt sẽ xem kỹ hơn"]] as const).map(([v, l, d]) => (
                  <button key={v} type="button" role="radio" aria-checked={sideEffects === v} onClick={() => { setSideEffects(sideEffects === v ? null : v); mark("side_effects"); touch(); }} className={cn("flex cursor-pointer items-start gap-3 rounded-[12px] border px-4 py-3 text-left", sideEffects === v ? "border-primary-border bg-primary-soft" : "border-border hover:bg-muted/40")}>
                    <span aria-hidden className={cn("mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border", sideEffects === v ? "border-primary" : "border-border")}>{sideEffects === v && <span className="size-2 rounded-full bg-primary" />}</span>
                    <span><span className="block text-sm font-medium">{l}</span><span className="block text-xs text-muted-foreground">{d}</span></span>
                  </button>
                ))}
              </div>
              <SectionIssues check={check} paths={["stop_conditions", "side_effects"]} />
            </Section>

            <Section id="s-version" n={7} title="Phiên bản" shows='Khối "Có gì mới" và lịch sử phiên bản.' state={st.version} ai={aiIn("version")}>
              <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                <div>
                  <FieldLabel htmlFor="f-version">Số phiên bản <span className="text-bad" aria-hidden>*</span></FieldLabel>
                  <Input id="f-version" className="font-mono" value={form.version} onChange={(e) => set({ version: e.target.value })} data-testid="f-version" />
                </div>
                {(published.data?.length || form.replaces) ? (
                  <div>
                    <FieldLabel optional>Bản mới của skill</FieldLabel>
                    <Select aria-label="Bản mới của skill đã có" value={form.replaces} onChange={(e) => set({ replaces: e.target.value })} data-testid="f-replaces">
                      <option value="">Không, đây là skill mới</option>
                      {published.data?.filter((x) => x.id !== id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </Select>
                  </div>
                ) : null}
              </div>
              <div className="mt-4" data-testid="f-change-note">
                <FieldLabel optional>Có gì mới{aiOn("change_note") && <AiBadge className="ml-2" />}</FieldLabel>
                <LineList value={notes} onChange={(v) => { set({ change_note: v.join("\n") }); mark("change_note"); }} max={6} maxLen={200} placeholder="Điểm mới hoặc cải tiến chính của bản này" label="Điểm mới" addLabel="Thêm dòng" marker={<span className="size-2 rounded-full bg-primary" />} />
              </div>
              <SectionIssues check={check} paths={["version", "replaces", "change_note"]} />
            </Section>
          </div>

          <Rail
            todo={todo}
            hint={<>
              {check && <p className="flex items-center gap-1.5 text-sm" data-testid="check-summary">{summary}</p>}
              {check && pkg && rev !== checkedAt && <p className="text-sm text-muted-foreground">Sửa xong thì bấm <b className="font-semibold text-foreground">Kiểm tra</b> lại để cập nhật nhãn.</p>}
              {!check && <p className="text-sm text-muted-foreground">Chọn gói rồi bấm <b className="font-semibold text-foreground">Kiểm tra</b> trước khi gửi duyệt.</p>}
              <ErrorText error={(checked ? null : dry.error) ?? (issuesOf(send.error) ? null : send.error) ?? (issuesOf(saveDraft.error) ? null : saveDraft.error)} />
            </>}
            actions={
              <Button variant="secondary" className="w-full !min-h-10 !border-primary-border !bg-primary-soft !text-primary" loading={dry.isPending && (!checked || !!pkg)} disabled={!ready || send.isPending} onClick={() => dry.mutate(rev)} data-testid="check">Kiểm tra</Button>
            }
            preview={previewNode}
            previewWidth={880}
            previewLabel="Trang skill như đồng nghiệp sẽ thấy. Lượt tải và số người dùng do hệ thống đếm."
          />
        </div>
      </div>
      {previewOpen && <Modal title="Xem trước" open onClose={() => setPreviewOpen(false)} maxWidth="max-w-[1200px]"><div className="bg-workspace p-2" inert>{previewNode}</div></Modal>}
      {askOpen && <AskClaudeDialog name={initial?.display_name || initial?.name || "skill"} command={askCommand} onClose={() => setAskOpen(false)} />}
    </div>
  );
}
