// Co-organisers of a form or a game (design module14 8a, Module 7 section 9): the owner shares the editing with other people. The owner adds and
// removes; a co-organiser sees the list and can leave. One component for the share tab of a form, the dialog of a game and the games list.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { UserPlus, X } from "lucide-react";
import { useState } from "react";
import { Button, ConfirmDialog, errorMessage, Modal } from "@/components/ui/form";
import { PeoplePicker } from "@/components/ui/people-picker";
import { Avatar } from "@/components/ui/person";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import type { PersonInfo } from "@/lib/people";

export interface EditorPerson { user_id: string; name: string; email: string | null; added_at: string | null }
export interface EditorList { role: "owner" | "editor"; owner: EditorPerson; editors: EditorPerson[] }
export const editorKeys = { one: (formId: string) => ["form-editors", formId] as const };

function Row({ p, note, onRemove, removeLabel }: { p: EditorPerson; note?: string; onRemove?: () => void; removeLabel?: string }) {
  return (
    <li className="flex min-h-11 items-center gap-3 py-1.5" data-testid="editor-row">
      <Avatar name={p.name} id={p.user_id} size="md" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{p.name}</span>
        {p.email && <span className="block truncate text-xs text-muted-foreground">{p.email}</span>}
      </span>
      {note && <span className="text-xs text-muted-foreground">{note}</span>}
      {onRemove && <Button variant="ghost" className="!px-2" onClick={onRemove} aria-label={removeLabel ?? `Bỏ ${p.name}`} data-testid="editor-remove"><X size={16} aria-hidden /></Button>}
    </li>
  );
}

/** The list and the buttons. `me` is the id of the person looking (to let a co-organiser leave). */
export function CoEditorsPanel({ formId, me, onLeft }: { formId: string; me: string; onLeft?: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: editorKeys.one(formId), queryFn: () => api<EditorList>("GET", `/forms/${formId}/editors`) });
  const [adding, setAdding] = useState(false);
  const [leaving, setLeaving] = useState<EditorPerson | null>(null);
  const [drop, setDrop] = useState<EditorPerson | null>(null);
  const put = (r: EditorList) => qc.setQueryData(editorKeys.one(formId), r);
  const add = useMutation({
    mutationFn: async (people: PersonInfo[]) => { let last: EditorList | null = null; for (const p of people) last = await api<EditorList>("POST", `/forms/${formId}/editors`, { user_id: p.id }); return last; },
    onSuccess: (r) => { if (r) put(r); setAdding(false); notify.ok("Đã chia sẻ"); },
    onError: (e) => { notify.error(errorMessage(e)); void qc.invalidateQueries({ queryKey: editorKeys.one(formId) }); },
  });
  const remove = useMutation({
    mutationFn: (p: EditorPerson) => api<EditorList>("DELETE", `/forms/${formId}/editors/${p.user_id}`),
    onSuccess: (r, p) => { setDrop(null); setLeaving(null); if (p.user_id === me) { void qc.invalidateQueries({ queryKey: ["games"] }); onLeft?.(); } else put(r); },
    onError: (e) => notify.error(errorMessage(e)),
  });
  if (q.isLoading) return <Skeleton className="h-24" />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data!;
  const owner = d.role === "owner";
  return (
    <div className="flex flex-col gap-2" data-testid="co-editors">
      <ul className="flex flex-col divide-y divide-border-soft">
        <Row p={d.owner} note="Chủ" />
        {d.editors.map((p) => (
          <Row key={p.user_id} p={p} note={p.user_id === me ? "Bạn" : undefined}
            onRemove={owner ? () => setDrop(p) : p.user_id === me ? () => setLeaving(p) : undefined} removeLabel={p.user_id === me ? "Rút khỏi" : undefined} />
        ))}
      </ul>
      {d.editors.length === 0 && <p className="py-1 text-sm text-muted-foreground">Chưa có đồng tổ chức.</p>}
      {owner && <div><Button variant="secondary" onClick={() => setAdding(true)} data-testid="editor-add"><UserPlus size={14} aria-hidden /> Thêm người</Button></div>}
      {adding && (
        <Modal title="Thêm đồng tổ chức" open onClose={() => setAdding(false)} maxWidth="max-w-md">
          <PeoplePicker value={[]} teams={false} doneLabel="Thêm" excludeIds={[d.owner.user_id, ...d.editors.map((p) => p.user_id)]} accept={(p) => !p.roles?.includes("guest")} onDone={(people) => (people.length ? add.mutate(people) : setAdding(false))} onCancel={() => setAdding(false)} />
        </Modal>
      )}
      {drop && <ConfirmDialog title="Bỏ đồng tổ chức" message={`${drop.name} không còn sửa được nữa.`} confirmLabel="Bỏ" busy={remove.isPending} onConfirm={() => remove.mutate(drop)} onClose={() => setDrop(null)} />}
      {leaving && <ConfirmDialog title="Rút khỏi" message="Bạn không còn sửa được nữa." confirmLabel="Rút khỏi" busy={remove.isPending} onConfirm={() => remove.mutate(leaving)} onClose={() => setLeaving(null)} />}
    </div>
  );
}

/** A dialog around the panel (the games list and the editor of a game). */
export function CoEditorsDialog({ formId, me, name, onClose, onLeft }: { formId: string; me: string; name: string; onClose: () => void; onLeft?: () => void }) {
  return (
    <Modal title={`Chia sẻ: ${name}`} open onClose={onClose} maxWidth="max-w-lg">
      <CoEditorsPanel formId={formId} me={me} onLeft={() => { onClose(); onLeft?.(); }} />
    </Modal>
  );
}
