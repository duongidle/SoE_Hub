import { Bot, Sparkles } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button, Modal } from "@/components/ui/form";
import { StateChip, type SectionState } from "../library/compose";
import { cn } from "@/lib/utils";
import { CopyButton } from "../library/common";

/** What the hub knows about a draft that an AI connection wrote (`ai` of skill.package.get): the fields it filled and where from. */
export interface AiInfo {
  fields: string[];
  source: { connection: string; at: string; files?: string[] } | null;
}

/** The small "AI" mark beside a field the AI filled in (it disappears when a person edits the field). Temporary home in aihub/, R17-E merges it with Knowledge's. */
export function AiBadge({ className }: { className?: string }) {
  return <span className={cn("inline-flex items-center gap-1 rounded-md bg-ai-bg px-1.5 py-px text-xs font-medium text-ai", className)} data-testid="ai-mark"><Sparkles size={12} aria-hidden />AI</span>;
}

/** The label at the right of a section header: "AI soạn, cậu xem lại". */
export function AiReview() {
  return <span className="inline-flex h-[22px] items-center gap-1 rounded-md bg-ai-bg px-2 text-xs font-medium whitespace-nowrap text-ai"><Sparkles size={12} aria-hidden />AI soạn, cậu xem lại</span>;
}

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });

/** The band at the top of the send page: shown only when an AI connection wrote the draft. The bar is made from the state of each section. */
export function AiBand({ ai, name, counts, command }: { ai: AiInfo; name: string; counts: { ok: number; ai: number; fix: number; empty: number }; command: string }) {
  const [open, setOpen] = useState(false);
  const total = Math.max(1, counts.ok + counts.ai + counts.fix + counts.empty);
  const seg = (n: number, cls: string) => (n > 0 ? <span className={cls} style={{ width: `${(n / total) * 100}%` }} /> : null);
  const when = ai.source ? ` lúc ${timeOf(ai.source.at)} hôm nay` : "";
  return (
    <section className="flex flex-wrap items-center gap-4 rounded-card border border-ai-border bg-ai-bg p-5" data-testid="ai-band" aria-label="Bản nháp do Claude soạn">
      <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-[12px] bg-card text-ai"><Bot size={22} /></span>
      <div className="min-w-0 flex-1 basis-80">
        <h2 className="text-base font-semibold">Claude đã soạn sẵn bản nháp, cậu chỉ cần xem lại</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Gửi qua {ai.source?.connection ?? "Kết nối AI"}{when}{ai.source?.files?.length ? `, kèm gói ${ai.source.files[0]}` : ""}. Claude đọc SKILL.md và các tệp trong gói để điền phần giới thiệu bên dưới.
        </p>
        <div className="mt-3 flex h-1.5 w-full max-w-[360px] gap-0.5 overflow-hidden rounded-full" aria-hidden>
          {seg(counts.ok, "bg-ok-dot")}{seg(counts.ai, "bg-primary")}{seg(counts.fix, "bg-warn-dot")}{seg(counts.empty, "bg-track")}
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground" data-testid="ai-band-counts">{counts.ok} phần ổn · {counts.ai} phần AI soạn cần xem · {counts.fix} phần nên sửa{counts.empty ? ` · ${counts.empty} phần để trống` : ""}</p>
      </div>
      <Button variant="secondary" onClick={() => setOpen(true)} data-testid="ask-claude"><Sparkles size={16} aria-hidden />Nhờ Claude soạn lại</Button>
      {open && (
        <Modal title="Nhờ Claude soạn lại" open onClose={() => setOpen(false)}>
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">Hub không tự gọi model. Chép câu này dán vào Claude của cậu (đã bật Kết nối AI), Claude sẽ soạn lại và lưu vào bản nháp.</p>
            <pre className="rounded-[10px] bg-foreground p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-background [overflow-wrap:anywhere]" data-testid="ask-claude-text">{command}</pre>
            <CopyButton variant="primary" getText={() => command}>Sao chép câu lệnh</CopyButton>
            <p className="text-xs text-muted-foreground">Bản nháp: {name}</p>
          </div>
        </Modal>
      )}
    </section>
  );
}

/** A numbered section of the send page (same look as library/compose `Section`); `ai` shows "AI soạn, cậu xem lại" instead of "Ổn" when the AI filled it and nobody edited it yet. */
export function AiSection({ id, n, title, shows, state, ai, children, testid }: { id: string; n: number; title: string; shows: string; state: { state: SectionState; text?: string }; ai?: boolean; children: ReactNode; testid?: string }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className={cn("scroll-mt-4 rounded-card bg-card shadow-surface", state.state === "warn" && "ring-1 ring-warn-border", state.state === "need" && state.text !== "Chưa điền" && "ring-1 ring-bad-border")} data-testid={testid}>
      <header className="flex flex-wrap items-start gap-x-3 gap-y-2 px-4 pt-5 sm:px-6">
        <span aria-hidden className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground">{n}</span>
        <div className="min-w-40 flex-1">
          <h2 id={`${id}-h`} className="text-lg leading-6 font-semibold">{title}</h2>
          <p className="text-sm text-muted-foreground">{shows}</p>
        </div>
        {ai && state.state === "ok" ? <AiReview /> : <StateChip {...state} />}
      </header>
      <div className="px-4 pt-4 pb-6 sm:px-6">{children}</div>
    </section>
  );
}
