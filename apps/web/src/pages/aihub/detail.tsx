import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Bot, Check, ChevronRight, Copy, Download, FileCode, FileText, MessageSquare, Star, ShieldCheck, BookOpen } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import type { PageAction } from "@/lib/page-actions";
import { Button, ConfirmDialog, ErrorText, PageTitle } from "@/components/ui/form";
import { Avatar } from "@/components/ui/person";
import { Segmented } from "@/components/ui/segmented";
import { ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { formatWhen } from "@/lib/format-date";
import { SkillIcon } from "./skill-icon";
import { cn } from "@/lib/utils";
import { CopyButton, StateBadge } from "../library/common";
import { ClientChips, TeamPickBadge } from "./skill-icon";
import type { AiInfo } from "../library/ai-band";

export interface SkillDetail {
  id: string;
  state: string;
  name: string;
  display_name: string | null;
  description: string;
  group: string | null;
  tags: string[];
  clients: string[];
  package_version: string;
  change_note: string;
  author: { id: string; name: string };
  published_at: string | null;
  download_count: number;
  tree: { path: string; size: number; type: "text" | "image" | "other" }[];
  skill_md: string | null;
  install: { claude_code: string; claude_code_path: string; claude_desktop: string; claude_ai: string };
  is_author: boolean;
  can_review: boolean;
  file?: { path: string; encoding: string; content: string };
  icon?: string | null;
  sample_prompts?: string[];
  example?: SkillExample | null;
  stop_conditions?: string[];
  side_effects?: "none" | "writes" | null;
  knowledge_sources?: { id: string; title: string; updated_at: string | null }[];
  users_count?: number;
  recent_users?: { id: string; full_name: string }[];
  team_pick?: boolean;
  top_team?: { manager_id: string; name: string; count: number } | null;
  whats_new?: { version: string; note: string } | null;
  approved_by?: { id: string; name: string; at: string | null; self: boolean } | null;
  ai?: AiInfo | null;
}
export interface SkillExample {
  user_says: string;
  steps: { text: string; detail: string }[];
  result_file: string | null;
  result_text: string;
}
interface VersionRow {
  version: number;
  status: string;
  published_at: string | null;
}

/** The text of a zip the server sends as base64: a Blob the browser saves. */
export function saveBase64(name: string, b64: string, type = "application/zip") {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

type Tab = "overview" | "md" | "files" | "versions";

/** The route /ai-hub/$id: a full page for one skill (redesign 16/12, was a drawer over the list). */
export function SkillRoute() {
  const { id } = useParams({ strict: false }) as { id: string };
  return <SkillPage key={id} id={id} />;
}

/** One block of the overview: a heading (with a line under it) and its content. */
function Block({ title, sub, children, testid }: { title: string; sub?: string; children: React.ReactNode; testid?: string }) {
  return (
    <section className="flex flex-col gap-3" data-testid={testid}>
      <div>
        <h2 className="text-lg font-semibold">{title}</h2>
        {sub && <p className="text-sm text-muted-foreground">{sub}</p>}
      </div>
      {children}
    </section>
  );
}

const shortDay = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" }) : "");

/** What a skill does, shown from what the author filled in: sample prompts, one worked example, the source articles, when it stops to ask. */
export function Overview({ s, onFiles }: { s: SkillDetail; onFiles?: () => void }) {
  const prompts = s.sample_prompts ?? [];
  const ex = s.example;
  const sources = s.knowledge_sources ?? [];
  const stops = s.stop_conditions ?? [];
  const assets = s.tree.filter((t) => t.path.startsWith("assets/")).slice(0, 3);
  const resultFile = ex?.result_file ? s.tree.find((t) => t.path === ex.result_file) : undefined;
  const preview = useQuery({
    queryKey: ["aihub", "file", s.id, ex?.result_file],
    enabled: !!ex?.result_file && !ex.result_text && !!resultFile && resultFile.type === "text" && s.id !== "new",
    queryFn: () => api<SkillDetail>("GET", `/aihub/skills/${s.id}?path=${encodeURIComponent(ex!.result_file!)}`),
  });
  const resultBody = ex?.result_text || preview.data?.file?.content.split("\n").slice(0, 14).join("\n") || "";
  return (
    <div className="flex flex-col gap-8" data-testid="overview">
      {prompts.length > 0 && (
        <Block title="Nhờ Claude bằng lời thường" sub="Cài xong, bạn chỉ cần nói như với đồng nghiệp. Claude tự nhận ra lúc cần dùng skill này." testid="sample-prompts">
          <ul className="grid gap-3 sm:grid-cols-3">
            {prompts.map((t) => (
              <li key={t} className="flex items-start gap-2.5 rounded-[12px] border border-border bg-card px-4 py-3 text-sm">
                <MessageSquare size={16} aria-hidden className="mt-0.5 shrink-0 text-primary" />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">“{t}”</span>
                <button type="button" aria-label={`Sao chép câu: ${t}`} title="Sao chép câu" onClick={() => { void navigator.clipboard?.writeText(t).then(() => notify.ok("Đã sao chép câu")); }} className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"><Copy size={16} aria-hidden /></button>
              </li>
            ))}
          </ul>
        </Block>
      )}
      {ex && (
        <Block title="Ví dụ thực tế" testid="skill-example">
          <div className="grid overflow-hidden rounded-card border border-border bg-card md:grid-cols-2">
            <div className="flex flex-col gap-4 p-5">
              <div>
                <p className="mb-2 text-xs font-medium text-muted-foreground">Bạn nói</p>
                <p className="rounded-[12px] bg-primary-soft px-4 py-3 text-base [overflow-wrap:anywhere]">{ex.user_says}</p>
              </div>
              <div>
                <p className="mb-2 text-xs font-medium text-muted-foreground">Claude làm</p>
                <ol className="flex flex-col gap-3">
                  {ex.steps.map((st, i) => (
                    <li key={i} className="flex gap-3">
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-ok-bg text-ok"><Check size={14} aria-hidden /></span>
                      <span className="min-w-0"><span className="block text-sm font-medium [overflow-wrap:anywhere]">{st.text}</span>{st.detail && <span className="block font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">{st.detail}</span>}</span>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
            {(resultBody || ex.result_file) && (
              <div className="flex flex-col gap-3 border-t border-border-soft bg-workspace p-5 md:border-t-0 md:border-l">
                {ex.result_file && <p className="flex items-center gap-2 font-mono text-xs font-medium"><FileText size={14} aria-hidden className="text-muted-foreground" /><span className="[overflow-wrap:anywhere]">{ex.result_file}</span>{!resultFile && <span className="font-sans font-normal text-muted-foreground">(không thấy trong gói)</span>}</p>}
                {resultBody && <div className="rounded-[12px] bg-card p-4 text-sm leading-relaxed whitespace-pre-wrap shadow-surface [overflow-wrap:anywhere]">{resultBody}</div>}
              </div>
            )}
          </div>
        </Block>
      )}
      {(sources.length > 0 || assets.length > 0) && (
        <Block title="Skill lấy thông tin từ đâu" sub="Giá và chính sách lấy từ bài Knowledge đã duyệt, không dùng số Claude tự nhớ." testid="skill-sources">
          <ul className="divide-y divide-border-soft overflow-hidden rounded-card border border-border bg-card">
            {sources.map((a) => (
              <li key={a.id}>
                <Link to="/knowledge/$id" params={{ id: a.id }} className="flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-muted/40">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-primary-soft text-primary"><BookOpen size={16} aria-hidden /></span>
                  <span className="min-w-0 flex-1"><span className="block text-sm font-semibold [overflow-wrap:anywhere]">{a.title}</span><span className="block text-xs text-muted-foreground">Bài Knowledge{a.updated_at ? ` · cập nhật ${shortDay(a.updated_at)}` : ""}</span></span>
                  <ChevronRight size={16} aria-hidden className="shrink-0 text-muted-foreground" />
                </Link>
              </li>
            ))}
            {assets.map((t) => (
              <li key={t.path}>
                <button type="button" onClick={onFiles} disabled={!onFiles} className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left enabled:cursor-pointer enabled:hover:bg-muted/40">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-warn-bg text-warn"><FileText size={16} aria-hidden /></span>
                  <span className="min-w-0 flex-1"><span className="block text-sm font-semibold [overflow-wrap:anywhere]">{t.path.split("/").pop()}</span><span className="block text-xs text-muted-foreground">Tệp trong skill</span></span>
                  <ChevronRight size={16} aria-hidden className="shrink-0 text-muted-foreground" />
                </button>
              </li>
            ))}
          </ul>
        </Block>
      )}
      {(stops.length > 0 || s.side_effects) && (
        <Block title="Skill sẽ dừng lại hỏi bạn khi" testid="skill-safety">
          {stops.length > 0 && <ul className="flex flex-col gap-2 text-base">{stops.map((t) => <li key={t} className="flex items-start gap-3 [overflow-wrap:anywhere]"><span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-warn-dot" />{t}</li>)}</ul>}
          {s.side_effects && <p className={cn("flex items-center gap-1.5 text-sm", s.side_effects === "writes" ? "text-warn" : "text-muted-foreground")}><ShieldCheck size={16} aria-hidden />{s.side_effects === "writes" ? "Skill có gửi hoặc ghi dữ liệu ra ngoài, nên dừng lại hỏi trước." : "Skill chỉ soạn file, không tự gửi hay ghi dữ liệu."}</p>}
        </Block>
      )}
      {!prompts.length && !ex && !sources.length && !stops.length && !s.side_effects && <p className="text-sm text-muted-foreground">Tác giả chưa thêm câu mẫu hay ví dụ. Xem SKILL.md để biết skill làm gì.</p>}
    </div>
  );
}

type Platform = "desktop" | "code" | "web";

/** The right column: install steps for the platform the reader picks. */
function InstallCard({ s, dl, platform, setPlatform }: { s: SkillDetail; dl: { mutate: () => void; isPending: boolean }; platform: Platform; setPlatform: (p: Platform) => void }) {
  const zip = (
    <Button className="w-full" onClick={() => dl.mutate()} loading={dl.isPending} data-testid="download-skill"><Download size={16} aria-hidden />Tải {s.name}.zip</Button>
  );
  const sample = s.sample_prompts?.[0];
  const step = (n: number, title: string, body?: React.ReactNode) => (
    <li className="flex gap-3">
      <span className="num mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary">{n}</span>
      <div className="min-w-0 flex-1"><p className="text-sm font-semibold">{title}</p>{body}</div>
    </li>
  );
  return (
    <section className="flex flex-col gap-4 rounded-card bg-card p-5 shadow-surface" data-testid="install">
      <h2 className="text-lg font-semibold">Cài vào Claude</h2>
      <Segmented<Platform> label="Nền tảng" role="tab" fill value={platform} onChange={setPlatform} items={[{ value: "desktop", label: "Desktop" }, { value: "code", label: "Claude Code" }, { value: "web", label: "claude.ai" }]} testid="install-platform" />
      <ol className="flex flex-col gap-4">
        {platform === "desktop" && <>
          {step(1, "Tải gói skill", <div className="mt-2">{zip}</div>)}
          {step(2, "Thêm vào Claude Desktop", <p className="text-sm text-muted-foreground">{s.install.claude_desktop}</p>)}
          {sample && step(3, "Thử một câu", <p className="text-sm text-muted-foreground">“{sample}”</p>)}
        </>}
        {platform === "code" && <>
          {step(1, "Chạy lệnh cài", <div className="mt-2 flex flex-col gap-2">
            <div className="relative"><pre className="overflow-x-auto rounded-[10px] bg-foreground py-3 pr-11 pl-3.5 font-mono text-xs leading-relaxed text-background"><code data-testid="install-cmd" className="block whitespace-pre-wrap [overflow-wrap:anywhere]">{s.install.claude_code}</code></pre>
              <button type="button" aria-label="Sao chép lệnh" className="absolute top-2 right-2 grid size-7 cursor-pointer place-items-center rounded text-background/70 hover:text-background" onClick={() => { void navigator.clipboard?.writeText(s.install.claude_code).then(() => notify.ok("Đã sao chép lệnh")); }}><Copy size={16} aria-hidden /></button></div>
            <p className="text-xs text-muted-foreground">Cần file zip đã tải ở thư mục hiện tại. Skill nằm ở <code>{s.install.claude_code_path}</code>.</p>
            <CopyButton variant="primary" className="w-full" getText={() => s.install.claude_code} testid="copy-install">Sao chép lệnh cài</CopyButton>
          </div>)}
          {step(2, "Chưa có file zip?", <div className="mt-2">{zip}</div>)}
          {sample && step(3, "Thử một câu", <p className="text-sm text-muted-foreground">“{sample}”</p>)}
        </>}
        {platform === "web" && <>
          {step(1, "Tải gói skill", <div className="mt-2">{zip}</div>)}
          {step(2, "Thêm vào claude.ai", <p className="text-sm text-muted-foreground">{s.install.claude_ai}</p>)}
          {sample && step(3, "Thử một câu", <p className="text-sm text-muted-foreground">“{sample}”</p>)}
        </>}
      </ol>
      <div className="flex items-start gap-2.5 rounded-[12px] bg-primary-soft/60 px-3 py-3 text-sm" data-testid="mcp-install">
        <Bot size={16} aria-hidden className="mt-0.5 shrink-0 text-primary" />
        <p className="min-w-0 flex-1">Đã bật Kết nối AI? Nói “cài skill {s.name} từ AI Hub”.</p>
        <button type="button" aria-label="Sao chép câu" title="Sao chép câu" className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-card hover:text-foreground" onClick={() => { void navigator.clipboard?.writeText(`cài skill ${s.name} từ AI Hub`).then(() => notify.ok("Đã sao chép câu")); }}><Copy size={16} aria-hidden /></button>
      </div>
    </section>
  );
}

export function SkillPage({ id }: { id: string }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [tab, setTab] = useState<Tab>("overview");
  const [platform, setPlatform] = useState<Platform>("desktop");
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"unpublish" | "archive" | null>(null);
  const q = useQuery({ queryKey: ["aihub", "skill", id], queryFn: () => api<SkillDetail>("GET", `/aihub/skills/${id}`) });
  const versions = useQuery({ queryKey: ["aihub", "versions", id], queryFn: () => api<{ items: VersionRow[] }>("GET", `/posts/${id}/versions`) });
  const file = useQuery({ queryKey: ["aihub", "file", id, open], enabled: !!open, queryFn: () => api<SkillDetail>("GET", `/aihub/skills/${id}?path=${encodeURIComponent(open!)}`) });
  const dl = useMutation({
    mutationFn: () => api<{ filename: string; content_base64: string }>("POST", `/aihub/skills/${id}/download`, {}),
    onSuccess: (r) => { saveBase64(r.filename, r.content_base64); void qc.invalidateQueries({ queryKey: ["aihub", "skill", id] }); },
  });
  const act = useMutation({
    mutationFn: (op: "unpublish" | "archive") => api("POST", `/posts/${id}/${op}`, {}),
    onSuccess: (_d, op) => { void qc.invalidateQueries({ queryKey: ["aihub"] }); notify.ok(op === "unpublish" ? "Đã gỡ xuất bản" : "Đã lưu trữ skill"); void nav({ to: "/ai-hub" }); },
  });
  const pickM = useMutation({
    mutationFn: (pick: boolean) => api("POST", `/aihub/skills/${id}/team-pick`, { pick }),
    onSuccess: (_d, pick) => { void qc.invalidateQueries({ queryKey: ["aihub"] }); notify.ok(pick ? "Đã đánh dấu Team chọn" : "Đã bỏ Team chọn"); },
    onError: (e) => notify.error(e instanceof Error ? e.message : "Không đổi được Team chọn"),
  });
  const s = q.data;
  const back = <Link to="/ai-hub" search={(x: unknown) => x as never} className="inline-flex min-h-8 w-fit items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground" data-testid="back-to-hub"><ArrowLeft size={16} aria-hidden />AI Hub</Link>;
  if (q.error) return <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-4 px-4 py-6 sm:px-6">{back}<ErrorState error={q.error} onRetry={() => void q.refetch()} /></div>;
  if (!s) return <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6">{back}<p className="mt-4 text-sm text-muted-foreground">Đang tải...</p></div>;
  const title = s.display_name || s.name;
  const recent = s.recent_users ?? [];
  const tabs = [["overview", "Tổng quan", null], ["md", "SKILL.md", null], ["files", "Tệp", s.tree.length], ["versions", "Phiên bản", versions.data?.items.length ?? null]] as const;
  const notes = (s.whats_new?.note ?? "").split("\n").map((x) => x.replace(/^[-•]\s*/, "").trim()).filter(Boolean);
  const actions: PageAction[] = s.can_review && s.state === "published"
    ? [{ key: "team-pick", label: s.team_pick ? "Bỏ Team chọn" : "Đánh dấu Team chọn", icon: Star, priority: "menu", loading: pickM.isPending, onClick: () => pickM.mutate(!s.team_pick), testid: "team-pick-toggle" }]
    : [];
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <PageTitle items={actions}>{title}</PageTitle>
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-4 py-6 sm:px-6">
        {back}
        <header className="flex flex-col gap-5 rounded-card bg-card p-5 shadow-surface sm:p-6 lg:flex-row lg:items-center">
          <SkillIcon icon={s.icon} group={s.group} size={64} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 className="text-2xl leading-tight font-semibold [overflow-wrap:anywhere]" data-testid="skill-name">{title}</h2>
              {s.team_pick && <TeamPickBadge />}
              {s.state !== "published" && <StateBadge state={s.state} />}
            </div>
            <p className="mt-1.5 text-base text-muted-foreground [overflow-wrap:anywhere]">{s.description}</p>
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 text-foreground"><Avatar name={s.author.name} id={s.author.id} />{s.author.name}</span>
              <span className="font-mono text-xs" data-testid="skill-slug">{s.name}</span>
              <span className="num">· v{s.package_version}</span>
              {s.published_at && <span>Cập nhật {shortDay(s.published_at)}</span>}
              <ClientChips clients={s.clients} />
            </div>
          </div>
          <dl className="grid shrink-0 grid-cols-3 divide-x divide-border-soft rounded-[14px] border border-border-soft text-center">
            <div className="px-5 py-3"><dd className="num text-2xl font-semibold" data-testid="download-count">{s.download_count}</dd><dt className="text-xs text-muted-foreground">lượt tải</dt></div>
            <div className="px-5 py-3"><dd className="num text-2xl font-semibold" data-testid="users-count">{s.users_count ?? 0}</dd><dt className="text-xs text-muted-foreground">người đang dùng</dt></div>
            <div className="flex flex-col items-center justify-center gap-1 px-5 py-3 text-ok" title={s.approved_by ? `Duyệt bởi ${s.approved_by.name}` : undefined}><ShieldCheck size={22} aria-hidden /><span className="text-xs">{s.state === "published" ? "Đã duyệt" : "Chưa duyệt"}</span></div>
          </dl>
        </header>

        <div role="tablist" aria-label="Nội dung skill" className="flex gap-6 overflow-x-auto border-b border-border-soft">
          {tabs.map(([v, l, n]) => (
            <button key={v} type="button" role="tab" aria-selected={tab === v} onClick={() => setTab(v)} className={cn("-mb-px min-h-11 shrink-0 cursor-pointer border-b-2 text-base font-medium", tab === v ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>{l}{n !== null && <span className="num ml-1.5 text-xs text-faint">{n}</span>}</button>
          ))}
        </div>

        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0">
            {tab === "overview" && <Overview s={s} onFiles={() => setTab("files")} />}
            {tab === "md" && <pre className="max-h-[70vh] overflow-auto rounded-[12px] border border-border-soft bg-muted p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]" data-testid="skill-md">{s.skill_md ?? "(không có SKILL.md)"}</pre>}
            {tab === "files" && (
              <section>
                <ul className="rounded-[12px] border border-border-soft bg-muted p-2 text-sm" data-testid="tree">
                  {s.tree.map((t) => (
                    <li key={t.path} className="flex items-center gap-2 px-1 py-0.5">
                      {/\.(py|js|ts|sh)$/.test(t.path) ? <FileCode size={16} aria-hidden className="shrink-0 text-muted-foreground" /> : <FileText size={16} aria-hidden className="shrink-0 text-muted-foreground" />}
                      {t.type === "text" ? <button type="button" className="min-h-8 cursor-pointer text-left font-mono text-xs text-primary hover:underline [overflow-wrap:anywhere]" onClick={() => setOpen(t.path)}>{t.path}</button> : <span className="font-mono text-xs [overflow-wrap:anywhere]">{t.path}</span>}
                      <span className="ml-auto shrink-0 text-xs text-muted-foreground">{t.size} byte{t.type !== "text" ? ", không xem được" : ""}</span>
                    </li>
                  ))}
                </ul>
                {open && file.data?.file && <pre className="mt-3 max-h-96 overflow-auto rounded-[12px] border border-border-soft bg-muted p-4 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]" data-testid="file-view">{file.data.file.content}</pre>}
                <ErrorText error={file.error} />
              </section>
            )}
            {tab === "versions" && (
              <section>
                <ul className="flex flex-col gap-2 text-sm" data-testid="versions">
                  {versions.data?.items.map((v) => <li key={v.version} className="flex flex-wrap items-center gap-2 rounded-[10px] border border-border-soft bg-card px-3 py-2">Bản {v.version}<StateBadge state={v.status} />{v.published_at && <span className="text-xs text-muted-foreground">{formatWhen(v.published_at)}</span>}</li>)}
                </ul>
                {s.change_note && <p className="mt-3 text-sm text-muted-foreground">Ghi chú bản hiện tại: {s.change_note}</p>}
              </section>
            )}
          </div>

          <aside className="flex flex-col gap-4 lg:sticky lg:top-4">
            <InstallCard s={s} dl={dl} platform={platform} setPlatform={setPlatform} />
            {(notes.length > 0 || s.change_note) && (
              <section className="rounded-card bg-card p-5 shadow-surface" data-testid="whats-new">
                <div className="flex items-baseline justify-between gap-2"><h2 className="text-base font-semibold">Có gì mới ở v{s.whats_new?.version ?? s.package_version}</h2>{s.published_at && <span className="num text-xs text-muted-foreground">{shortDay(s.published_at)}</span>}</div>
                {notes.length > 0 ? <ul className="mt-3 flex flex-col gap-1.5 text-sm">{notes.map((n) => <li key={n} className="flex items-start gap-2.5"><span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-primary" />{n}</li>)}</ul> : <p className="mt-3 text-sm whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{s.change_note}</p>}
                {(versions.data?.items.length ?? 0) > 1 && <button type="button" onClick={() => setTab("versions")} className="mt-3 cursor-pointer text-sm font-medium text-primary hover:underline">Xem {versions.data!.items.length} phiên bản</button>}
              </section>
            )}
            {(recent.length > 0 || (s.users_count ?? 0) > 0) && (
              <section className="rounded-card bg-card p-5 shadow-surface" data-testid="recent-users">
                <h2 className="text-base font-semibold">Ai đang dùng</h2>
                <div className="mt-3 flex items-center gap-3">
                  <span className="flex -space-x-1.5">{recent.slice(0, 4).map((u) => <Avatar key={u.id} name={u.full_name} id={u.id} size="md" className="ring-2 ring-card" />)}</span>
                  <span className="text-sm text-muted-foreground">{s.top_team ? `${s.top_team.count} người trong team ${s.top_team.name}` : `${s.users_count ?? recent.length} người trong team`}</span>
                </div>
              </section>
            )}
            <ErrorText error={dl.error ?? act.error} />
            {(s.is_author || s.can_review) && (
              <div className="flex flex-wrap gap-2">
                {s.is_author && <Button variant="secondary" onClick={() => void nav({ to: "/ai-hub/tai-len/$id", params: { id } })} data-testid="edit-skill">Sửa</Button>}
                {s.can_review && <Button variant="secondary" onClick={() => setConfirm("unpublish")}>Gỡ xuất bản</Button>}
                <Button variant="secondary" onClick={() => setConfirm("archive")}>Lưu trữ</Button>
              </div>
            )}
          </aside>
        </div>
      </div>
      {confirm && (
        <ConfirmDialog
          title={confirm === "unpublish" ? "Gỡ xuất bản skill này?" : "Lưu trữ skill này?"}
          message={confirm === "unpublish" ? "Skill về lại nháp của tác giả, người dùng không thấy và không tải được nữa." : "Skill ẩn khỏi danh sách và tìm kiếm."}
          confirmLabel={confirm === "unpublish" ? "Gỡ xuất bản" : "Lưu trữ"}
          busy={act.isPending}
          onClose={() => setConfirm(null)}
          onConfirm={() => act.mutate(confirm)}
        />
      )}
    </div>
  );
}
