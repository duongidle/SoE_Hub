import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowUpRight, BookOpen, Copy, Download, FileCode, FileText, MessageSquare, Monitor, PencilLine, ShieldCheck, Users } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { Button, ConfirmDialog, ErrorText, PageTitle } from "@/components/ui/form";
import { PersonChip } from "@/components/ui/person";
import { ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { formatWhen } from "@/lib/format-date";
import { SkillIcon } from "./skill-icon";
import { cn } from "@/lib/utils";
import { CLIENT_LABEL, CopyButton, GROUP_LABEL, StateBadge, TagChips } from "../library/common";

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

/** One block of the overview: a small heading and its content, on the card. */
function Block({ title, icon: I, children, testid }: { title: string; icon: typeof BookOpen; children: React.ReactNode; testid?: string }) {
  return (
    <section className="flex flex-col gap-3" data-testid={testid}>
      <h2 className="flex items-center gap-2 text-[15px] font-semibold"><I size={16} aria-hidden className="text-muted-foreground" />{title}</h2>
      {children}
    </section>
  );
}

/** What a skill does, shown from what the author filled in: sample prompts, one worked example, the source articles, when it stops to ask. */
export function Overview({ s }: { s: SkillDetail }) {
  const prompts = s.sample_prompts ?? [];
  const ex = s.example;
  const sources = s.knowledge_sources ?? [];
  const stops = s.stop_conditions ?? [];
  const resultFile = ex?.result_file ? s.tree.find((t) => t.path === ex.result_file) : undefined;
  return (
    <div className="flex flex-col gap-8" data-testid="overview">
      <p className="text-[15px] leading-relaxed [overflow-wrap:anywhere]">{s.description}</p>
      {prompts.length > 0 && (
        <Block title="Nói với AI thế này" icon={MessageSquare} testid="sample-prompts">
          <ul className="grid gap-2 sm:grid-cols-2">
            {prompts.map((t) => (
              <li key={t} className="flex items-start gap-2 rounded-[12px] border border-border bg-workspace px-3 py-2.5 text-sm">
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">"{t}"</span>
                <button type="button" aria-label={`Sao chép câu: ${t}`} title="Sao chép câu" onClick={() => { void navigator.clipboard?.writeText(t).then(() => notify.ok("Đã sao chép câu")); }} className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"><Copy size={16} aria-hidden /></button>
              </li>
            ))}
          </ul>
        </Block>
      )}
      {ex && (
        <Block title="Ví dụ thực tế" icon={PencilLine} testid="skill-example">
          <div className="overflow-hidden rounded-[12px] border border-border">
            <div className="flex gap-3 border-b border-border-soft bg-workspace px-4 py-3">
              <span className="shrink-0 text-xs font-medium text-muted-foreground">Người dùng nói</span>
              <p className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">"{ex.user_says}"</p>
            </div>
            <ol className="flex flex-col gap-3 px-4 py-4">
              {ex.steps.map((st, i) => (
                <li key={i} className="flex gap-3">
                  <span className="num flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary">{i + 1}</span>
                  <span className="min-w-0 pt-0.5"><span className="block text-sm font-medium [overflow-wrap:anywhere]">{st.text}</span>{st.detail && <span className="block text-[13px] text-muted-foreground [overflow-wrap:anywhere]">{st.detail}</span>}</span>
                </li>
              ))}
            </ol>
            {(ex.result_text || ex.result_file) && (
              <div className="border-t border-border-soft bg-ok-bg/40 px-4 py-3">
                <span className="text-xs font-medium text-ok">Kết quả</span>
                {ex.result_text && <p className="mt-1 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{ex.result_text}</p>}
                {ex.result_file && <p className="mt-1 text-[13px] text-muted-foreground">Bản đầy đủ trong gói: <code className="font-mono text-xs text-foreground">{ex.result_file}</code>{resultFile ? "" : " (không thấy trong gói)"}</p>}
              </div>
            )}
          </div>
        </Block>
      )}
      {(stops.length > 0 || s.side_effects) && (
        <Block title="Skill làm gì và dừng lại hỏi khi nào" icon={ShieldCheck} testid="skill-safety">
          {s.side_effects && <p className={cn("w-fit rounded-md px-2.5 py-1 text-[13px] font-medium", s.side_effects === "writes" ? "bg-warn-bg text-warn" : "bg-ok-bg text-ok")}>{s.side_effects === "writes" ? "Có gửi hoặc ghi dữ liệu" : "Chỉ soạn, không tự gửi hay ghi dữ liệu"}</p>}
          {stops.length > 0 && <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">{stops.map((t) => <li key={t} className="[overflow-wrap:anywhere]">{t}</li>)}</ul>}
        </Block>
      )}
      {sources.length > 0 && (
        <Block title="Lấy thông tin từ bài Knowledge" icon={BookOpen} testid="skill-sources">
          <ul className="divide-y divide-border-soft rounded-[12px] border border-border">
            {sources.map((a) => (
              <li key={a.id}>
                <Link to="/knowledge/$id" params={{ id: a.id }} className="flex min-h-11 items-center gap-3 px-4 py-2.5 hover:bg-muted/40">
                  <FileText size={16} aria-hidden className="shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 text-sm font-medium [overflow-wrap:anywhere]">{a.title}</span>
                  {a.updated_at && <span className="shrink-0 text-xs text-muted-foreground">cập nhật {formatWhen(a.updated_at)}</span>}
                  <ArrowUpRight size={16} aria-hidden className="shrink-0 text-muted-foreground" />
                </Link>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">Khi bài nguồn có bản mới, tác giả skill nhận thông báo để cập nhật gói.</p>
        </Block>
      )}
      {!prompts.length && !ex && !sources.length && !stops.length && !s.side_effects && <p className="text-sm text-muted-foreground">Tác giả chưa thêm câu mẫu hay ví dụ. Xem SKILL.md để biết skill làm gì.</p>}
    </div>
  );
}

export function SkillPage({ id }: { id: string }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [tab, setTab] = useState<Tab>("overview");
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
  const s = q.data;
  const back = <Link to="/ai-hub" search={(x: unknown) => x as never} className="inline-flex min-h-8 w-fit items-center gap-1.5 text-[13px] font-medium text-muted-foreground hover:text-foreground" data-testid="back-to-hub"><ArrowLeft size={16} aria-hidden />AI Hub</Link>;
  if (q.error) return <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-4 px-4 py-6 sm:px-6">{back}<ErrorState error={q.error} onRetry={() => void q.refetch()} /></div>;
  if (!s) return <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6">{back}<p className="mt-4 text-sm text-muted-foreground">Đang tải...</p></div>;
  const title = s.display_name || s.name;
  const recent = s.recent_users ?? [];
  const tabs = [["overview", "Tổng quan", null], ["md", "SKILL.md", null], ["files", "Tệp", s.tree.length], ["versions", "Phiên bản", versions.data?.items.length ?? null]] as const;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <PageTitle>{title}</PageTitle>
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-4 px-4 py-6 sm:px-6">
        {back}
        <header className="flex flex-col gap-5 rounded-card bg-card p-5 shadow-surface sm:flex-row sm:items-start sm:p-6">
          <SkillIcon icon={s.icon} group={s.group} size={56} />
          <div className="min-w-0 flex-1">
            <h2 className="text-[22px] leading-tight font-semibold [overflow-wrap:anywhere]" data-testid="skill-name">{title}</h2>
            {s.display_name && <p className="mt-1 font-mono text-xs text-muted-foreground" data-testid="skill-slug">{s.name}</p>}
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-muted-foreground">
              <PersonChip person={{ id: s.author.id, full_name: s.author.name }} />
              <span>Bản {s.package_version}{s.published_at ? `, cập nhật ${formatWhen(s.published_at)}` : ""}</span>
              {s.state !== "published" && <StateBadge state={s.state} />}
              <span>{s.clients.map((c) => CLIENT_LABEL[c] ?? c).join(", ") || "Chưa ghi nền tảng"}{s.group ? ` · ${GROUP_LABEL[s.group] ?? s.group}` : ""}</span>
            </div>
            {s.tags.length > 0 && <div className="mt-3"><TagChips tags={s.tags} /></div>}
          </div>
          <dl className="flex shrink-0 gap-6 sm:border-l sm:border-border-soft sm:pl-6">
            <div><dt className="text-xs text-muted-foreground">Lượt tải</dt><dd className="num text-[22px] font-semibold" data-testid="download-count">{s.download_count}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Người dùng</dt><dd className="num text-[22px] font-semibold" data-testid="users-count">{s.users_count ?? 0}</dd></div>
          </dl>
        </header>

        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0 rounded-card bg-card shadow-surface">
            <div role="tablist" aria-label="Nội dung skill" className="flex gap-5 overflow-x-auto border-b border-border-soft px-5 sm:px-6">
              {tabs.map(([v, l, n]) => (
                <button key={v} type="button" role="tab" aria-selected={tab === v} onClick={() => setTab(v)} className={cn("-mb-px min-h-12 shrink-0 cursor-pointer border-b-2 text-sm font-medium", tab === v ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>{l}{n !== null && <span className="num ml-1.5 text-xs text-faint">{n}</span>}</button>
              ))}
            </div>
            <div className="p-5 sm:p-6">
              {tab === "overview" && <Overview s={s} />}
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
                    {versions.data?.items.map((v) => <li key={v.version} className="flex flex-wrap items-center gap-2 rounded-[10px] border border-border-soft px-3 py-2">Bản {v.version}<StateBadge state={v.status} />{v.published_at && <span className="text-xs text-muted-foreground">{formatWhen(v.published_at)}</span>}</li>)}
                  </ul>
                  {s.change_note && <p className="mt-3 text-sm text-muted-foreground">Ghi chú bản hiện tại: {s.change_note}</p>}
                </section>
              )}
            </div>
          </div>

          <aside className="flex flex-col gap-4 lg:sticky lg:top-4">
            <section className="flex flex-col gap-3 rounded-card bg-card p-5 shadow-surface" data-testid="install">
              <h2 className="text-[15px] font-semibold">Cài vào Claude Code</h2>
              <div className="relative">
                <pre className="overflow-x-auto rounded-[10px] bg-foreground py-3 pr-11 pl-3.5 font-mono text-xs leading-relaxed text-background"><code data-testid="install-cmd" className="block whitespace-pre-wrap [overflow-wrap:anywhere]">{s.install.claude_code}</code></pre>
                <button type="button" aria-label="Sao chép lệnh" className="absolute top-2 right-2 grid size-7 cursor-pointer place-items-center rounded text-background/70 hover:text-background" onClick={() => { void navigator.clipboard?.writeText(s.install.claude_code).then(() => notify.ok("Đã sao chép lệnh")); }}><Copy size={16} aria-hidden /></button>
              </div>
              <p className="text-xs text-muted-foreground">Cần file zip đã tải ở thư mục hiện tại. Skill nằm ở <code>{s.install.claude_code_path}</code>.</p>
              {/* The copy button takes the room the short "Tải về" leaves (two equal halves of 320px wrapped its label). */}
              <div className="flex gap-2">
                <CopyButton variant="primary" className="min-w-0 flex-1 whitespace-nowrap" getText={() => s.install.claude_code} testid="copy-install">Sao chép lệnh cài</CopyButton>
                <Button variant="secondary" className="shrink-0 whitespace-nowrap" onClick={() => dl.mutate()} loading={dl.isPending} data-testid="download-skill"><Download size={16} aria-hidden />Tải về</Button>
              </div>
              <div className="flex flex-col gap-2 border-t border-border-soft pt-3 text-sm">
                <div className="flex items-center gap-1.5 font-medium"><Monitor size={16} aria-hidden />Claude Desktop, claude.ai</div>
                <ol className="list-decimal space-y-1 pl-5 text-[13px] text-muted-foreground">
                  <li>Tải gói zip ở nút Tải về.</li>
                  <li><b className="text-foreground">Claude Desktop:</b> {s.install.claude_desktop}</li>
                  <li><b className="text-foreground">claude.ai:</b> {s.install.claude_ai}</li>
                </ol>
                <p className="text-xs text-muted-foreground">Đang nối SoE HUB qua MCP? Bảo AI: <b className="text-foreground">"cài skill {s.name}"</b>, nó tự lấy bằng <code>skill_get</code>.</p>
              </div>
              <ErrorText error={dl.error ?? act.error} />
            </section>
            {s.change_note && (
              <section className="rounded-card bg-card p-5 shadow-surface" data-testid="whats-new">
                <h2 className="text-[15px] font-semibold">Bản {s.package_version} có gì mới</h2>
                <p className="mt-2 text-sm whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{s.change_note}</p>
              </section>
            )}
            {recent.length > 0 && (
              <section className="rounded-card bg-card p-5 shadow-surface" data-testid="recent-users">
                <h2 className="flex items-center gap-2 text-[15px] font-semibold"><Users size={16} aria-hidden className="text-muted-foreground" />Người dùng gần đây</h2>
                <ul className="mt-3 flex flex-col gap-2">{recent.map((u) => <li key={u.id}><PersonChip person={u} /></li>)}</ul>
              </section>
            )}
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
