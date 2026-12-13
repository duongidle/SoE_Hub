import { useState } from "react";
import { Button, Field, Textarea } from "@/components/ui/form";
import type { PersonInfo } from "@/lib/people";
import { PersonSelect, PersonValue } from "./fields";
import { ApprovalKind, TaskDialog } from "./panel-parts";
import { vnStamp } from "./model";
import type { ApprovalStep } from "./types";

export type ForwardKind = "forward" | "approve_forward" | "reassign";

const TITLE: Record<ForwardKind, { title: string; sub: string; confirm: string; note: string; person: string }> = {
  forward: { title: "Chuyển tiếp duyệt", sub: "Việc vẫn Chờ duyệt, người nhận duyệt mới thành người theo dõi", confirm: "Chuyển tiếp", note: "Ghi chú cho người nhận quyền duyệt", person: "Chuyển tới" },
  approve_forward: { title: "Duyệt và chuyển tiếp", sub: "Bạn duyệt xong, việc chuyển cho người duyệt kế tiếp", confirm: "Duyệt và chuyển tiếp", note: "Ghi chú cho người duyệt kế tiếp", person: "Chuyển tới" },
  reassign: { title: "Đổi người duyệt", sub: "Người duyệt mới nhận thông báo", confirm: "Đổi người duyệt", note: "Lý do (không bắt buộc)", person: "Người duyệt mới" },
};

/**
 * Picks the person who holds the approval next (forward, approve and forward, or the giver's change of approver) with an optional note.
 * `excludeIds`: people the server refuses anyway (the receiver, oneself); the server still checks. The dialog stays open on a failure.
 */
export function ForwardDialog({ kind, excludeIds, onClose, onConfirm }: { kind: ForwardKind; excludeIds: string[]; onClose: () => void; onConfirm: (to: PersonInfo, note: string) => Promise<void> }) {
  const [to, setTo] = useState<PersonInfo | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const c = TITLE[kind];
  return (
    <TaskDialog title={c.title} subtitle={c.sub} onClose={onClose} actions={<>
      <Button variant="ghost" onClick={onClose}>Huỷ</Button>
      <Button loading={busy} disabled={!to} onClick={async () => { if (!to) return; setBusy(true); try { await onConfirm(to, note.trim()); } finally { setBusy(false); } }}>{c.confirm}</Button>
    </>}>
      <div className="flex flex-col gap-3" data-testid="forward-dialog">
        <Field label={c.person} required>
          <PersonSelect label={c.person} excludeIds={excludeIds} trigger={<Button variant="secondary" className="justify-start" data-testid="forward-pick">{to ? <PersonValue plain id={to.id} name={to.full_name} /> : "Chọn người"}</Button>} onPick={(p) => p && setTo(p)} />
        </Field>
        <Field label={c.note}><Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={500} aria-label={c.note} /></Field>
      </div>
    </TaskDialog>
  );
}

/** The chain of one approval: who did what, to whom, when. Rounds are the times the receiver reported done. */
export function ApprovalChain({ steps, names }: { steps: ApprovalStep[]; names: (id: string | null) => string | undefined }) {
  return (
    <ul className="flex flex-col gap-1.5 text-[13px]" aria-label="Chuỗi duyệt" data-testid="approval-steps">
      {steps.map((s, i) => {
        const to = s.kind === "forward" || s.kind === "approve_forward" || s.kind === "reassign" ? names(s.approver_id) : undefined;
        const tone = s.kind === "return" ? "bg-bad-dot" : s.kind === "submit" || s.kind === "approve" ? "bg-ok-dot" : "bg-info-dot";
        return (
          <li key={i} className="flex items-center gap-2">
            <span aria-hidden className={`size-2 shrink-0 rounded-full ${tone}`} />
            <span className="min-w-0 flex-1 truncate"><span className="text-faint">Lượt {s.round} · </span>{s.actor_name ?? "Một người"} {(ApprovalKind[s.kind] ?? s.kind).toLowerCase()}{to ? ` → ${to}` : ""}{s.note ? ` · ${s.note}` : ""}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{vnStamp(s.at)}</span>
          </li>
        );
      })}
    </ul>
  );
}
