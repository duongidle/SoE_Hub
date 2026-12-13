import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Download, Monitor, Sparkles, FileText, FileCode } from "lucide-react";
import { useState } from "react";
import { Drawer } from "@/components/ui/drawer";
import { Button, ConfirmDialog, ErrorText } from "@/components/ui/form";
import { PersonChip } from "@/components/ui/person";
import { ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { formatWhen } from "@/lib/format-date";
import { SkillUploadDialog } from "./upload";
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

type Tab = "install" | "md" | "files" | "versions";

/** The detail of one skill in a drawer over the library (module8 7): how to install per client, SKILL.md, the file tree, versions, and the zip. */
export function SkillDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>("install");
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"unpublish" | "archive" | null>(null);
  const [editing, setEditing] = useState(false);
  const q = useQuery({ queryKey: ["aihub", "skill", id], queryFn: () => api<SkillDetail>("GET", `/aihub/skills/${id}`) });
  const versions = useQuery({ queryKey: ["aihub", "versions", id], queryFn: () => api<{ items: VersionRow[] }>("GET", `/posts/${id}/versions`) });
  const file = useQuery({ queryKey: ["aihub", "file", id, open], enabled: !!open, queryFn: () => api<SkillDetail>("GET", `/aihub/skills/${id}?path=${encodeURIComponent(open!)}`) });
  const dl = useMutation({
    mutationFn: () => api<{ filename: string; content_base64: string }>("POST", `/aihub/skills/${id}/download`, {}),
    onSuccess: (r) => { saveBase64(r.filename, r.content_base64); void qc.invalidateQueries({ queryKey: ["aihub", "skill", id] }); },
  });
  const act = useMutation({
    mutationFn: (op: "unpublish" | "archive") => api("POST", `/posts/${id}/${op}`, {}),
    onSuccess: (_d, op) => { void qc.invalidateQueries({ queryKey: ["aihub"] }); notify.ok(op === "unpublish" ? "Đã gỡ xuất bản" : "Đã lưu trữ skill"); onClose(); },
  });
  const s = q.data;
  return (
    <>
      <Drawer
        open
        onClose={onClose}
        title="Chi tiết skill"
        titleNode={s && <><span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-primary-soft text-primary"><Sparkles size={16} strokeWidth={1.8} /></span><span className="min-w-0"><span className="block truncate" data-testid="skill-name">{s.display_name || s.name}</span>{s.display_name && <span className="block truncate font-mono text-[11px] font-normal text-muted-foreground" data-testid="skill-slug">{s.name}</span>}</span></>}
        width="sm:w-[500px]"
        subHeader={s && (
          <div role="tablist" aria-label="Nội dung skill" className="flex gap-5 border-b border-border-soft px-5">
            {([["install", "Cài đặt", null], ["md", "SKILL.md", null], ["files", "Tệp", s.tree.length], ["versions", "Phiên bản", versions.data?.items.length ?? null]] as const).map(([v, l, n]) => (
              <button key={v} type="button" role="tab" aria-selected={tab === v} onClick={() => setTab(v)} className={cn("-mb-px min-h-11 border-b-2 text-[13px] font-medium", tab === v ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>{l}{n !== null && <span className="num ml-1.5 text-xs text-faint">{n}</span>}</button>
            ))}
          </div>
        )}
        footer={s && (
          <div className="flex flex-wrap items-center gap-2">
            <CopyButton variant="primary" getText={() => s.install.claude_code} testid="copy-install">Sao chép lệnh cài</CopyButton>
            <Button variant="ghost" onClick={() => dl.mutate()} loading={dl.isPending} data-testid="download-skill"><Download size={14} aria-hidden />Tải về</Button>
          </div>
        )}
      >
        {q.error && <ErrorState error={q.error} onRetry={() => void q.refetch()} />}
        {!s && !q.error && <p className="text-sm text-muted-foreground">Đang tải...</p>}
        {s && (
          <div className="flex flex-col gap-4">
            {tab === "install" && (
              <section className="flex flex-col gap-4" data-testid="install">
                <p className="text-sm leading-relaxed [overflow-wrap:anywhere]">{s.description}</p>
                <div className="flex flex-col gap-2">
                  <h3 className="text-[13px] font-semibold">Cài vào Claude Code</h3>
                  <div className="relative">
                    <pre className="overflow-x-auto rounded-[10px] bg-foreground py-3 pr-11 pl-3.5 font-mono text-xs leading-relaxed text-background"><code data-testid="install-cmd" className="block whitespace-pre-wrap [overflow-wrap:anywhere]">{s.install.claude_code}</code></pre>
                    <button type="button" aria-label="Sao chép lệnh" className="absolute top-2.5 right-2.5 grid size-6 place-items-center rounded text-background/70 hover:text-background" onClick={() => { void navigator.clipboard?.writeText(s.install.claude_code).then(() => notify.ok("Đã sao chép lệnh")); }}><Copy size={14} aria-hidden /></button>
                  </div>
                  <p className="text-xs text-muted-foreground">Cần file zip đã tải ở thư mục hiện tại. Skill nằm ở <code>{s.install.claude_code_path}</code>.</p>
                </div>
                <dl className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-x-4 gap-y-3 text-sm">
                  <dt className="text-muted-foreground">Người tạo</dt><dd className="flex items-center gap-2"><PersonChip person={{ id: s.author.id, full_name: s.author.name }} /></dd>
                  <dt className="text-muted-foreground">Phiên bản</dt><dd>{s.package_version}{s.published_at ? `, cập nhật ${formatWhen(s.published_at)}` : ""}{s.state !== "published" && <> <StateBadge state={s.state} /></>}</dd>
                  <dt className="text-muted-foreground">Dùng cho</dt><dd className="[overflow-wrap:anywhere]">{s.clients.map((c) => CLIENT_LABEL[c] ?? c).join(", ") || "Chưa ghi"}{s.group ? ` · ${GROUP_LABEL[s.group] ?? s.group}` : ""}</dd>
                  <dt className="text-muted-foreground">Lượt tải</dt><dd data-testid="download-count">{s.download_count}</dd>
                  {s.tags.length > 0 && <><dt className="text-muted-foreground">Thẻ</dt><dd><TagChips tags={s.tags} /></dd></>}
                </dl>
                <div className="flex flex-col gap-2 border-t border-border-soft pt-4 text-sm">
                  <div className="flex items-center gap-1.5 font-medium"><Monitor size={15} aria-hidden strokeWidth={1.8} />Claude Desktop, claude.ai</div>
                  <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
                    <li>Tải gói zip ở nút Tải về.</li>
                    <li><b className="text-foreground">Claude Desktop:</b> {s.install.claude_desktop}</li>
                    <li><b className="text-foreground">claude.ai:</b> {s.install.claude_ai}</li>
                  </ol>
                  <p className="text-xs text-muted-foreground">Đang nối SoE HUB qua MCP? Bảo AI: <b className="text-foreground">"cài skill {s.name}"</b>, nó tự lấy bằng <code>skill_get</code>.</p>
                </div>
                {(s.is_author || s.can_review) && (
                  <div className="flex flex-wrap gap-2">
                    {s.is_author && <Button variant="secondary" onClick={() => setEditing(true)}>Sửa</Button>}
                    {s.can_review && <Button variant="secondary" onClick={() => setConfirm("unpublish")}>Gỡ xuất bản</Button>}
                    <Button variant="secondary" onClick={() => setConfirm("archive")}>Lưu trữ</Button>
                  </div>
                )}
                <ErrorText error={dl.error ?? act.error} />
              </section>
            )}

            {tab === "md" && <pre className="max-h-[60vh] overflow-auto rounded-lg border border-border-soft bg-muted p-3 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]" data-testid="skill-md">{s.skill_md ?? "(không có SKILL.md)"}</pre>}

            {tab === "files" && (
              <section>
                <div className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Cấu trúc gói</div>
                <ul className="rounded-lg border border-border-soft bg-muted p-2 text-sm" data-testid="tree">
                  {s.tree.map((t) => (
                    <li key={t.path} className="flex items-center gap-2 py-0.5">
                      {/\.(py|js|ts|sh)$/.test(t.path) ? <FileCode size={14} aria-hidden className="shrink-0 text-muted-foreground" /> : <FileText size={14} aria-hidden className="shrink-0 text-muted-foreground" />}
                      {t.type === "text" ? <button type="button" className="min-h-8 text-left font-mono text-xs text-primary hover:underline [overflow-wrap:anywhere]" onClick={() => setOpen(t.path)}>{t.path}</button> : <span className="font-mono text-xs [overflow-wrap:anywhere]">{t.path}</span>}
                      <span className="ml-auto shrink-0 text-xs text-muted-foreground">{t.size} byte{t.type !== "text" ? ", không xem được" : ""}</span>
                    </li>
                  ))}
                </ul>
                {open && file.data?.file && <pre className="mt-2 max-h-80 overflow-auto rounded-lg border border-border-soft bg-muted p-3 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]" data-testid="file-view">{file.data.file.content}</pre>}
                <ErrorText error={file.error} />
              </section>
            )}

            {tab === "versions" && (
              <section>
                <ul className="flex flex-col gap-1 text-sm" data-testid="versions">
                  {versions.data?.items.map((v) => <li key={v.version} className="flex flex-wrap items-center gap-2 rounded-lg border border-border-soft px-3 py-2">Bản {v.version}<StateBadge state={v.status} />{v.published_at && <span className="text-xs text-muted-foreground">{formatWhen(v.published_at)}</span>}</li>)}
                </ul>
                {s.change_note && <p className="mt-2 text-sm text-muted-foreground">Ghi chú bản hiện tại: {s.change_note}</p>}
              </section>
            )}
          </div>
        )}
      </Drawer>
      {editing && <SkillUploadDialog id={id} name={s?.name} onClose={() => setEditing(false)} />}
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
    </>
  );
}
