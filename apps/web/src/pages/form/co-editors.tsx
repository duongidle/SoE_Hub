// Co-organisers of a form or a game (design module14 8a, Module 7 section 9): the owner shares the editing with other people. The owner adds and
// removes; a co-organiser sees the list and can leave. Built from the share box parts of the datahub (`datahub/share-parts.tsx`), the same look as every
// other share box: one component for the share tab of a form, the dialog of a game and the games list.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ConfirmDialog, ErrorText, errorMessage } from "@/components/ui/form";
import type { PersonInfo } from "@/components/ui/person";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { AccessList, AccessSummary, AddPeopleRow, OwnerRow, PersonAccess, ShareFrame } from "@/pages/datahub/share-parts";

export interface EditorPerson { user_id: string; name: string; email: string | null; added_at: string | null }
export interface EditorList { role: "owner" | "editor"; owner: EditorPerson; editors: EditorPerson[] }
export const editorKeys = { one: (formId: string) => ["form-editors", formId] as const };

const ROLE = [{ value: "editor", label: "Đồng tổ chức" }];

/** The summary, the add row (owner only) and the list. `me` is the id of the person looking (to let a co-organiser leave). */
export function CoEditorsPanel({ formId, me, onLeft }: { formId: string; me: string; onLeft?: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: editorKeys.one(formId), queryFn: () => api<EditorList>("GET", `/forms/${formId}/editors`) });
  const [people, setPeople] = useState<PersonInfo[]>([]);
  const [failure, setFailure] = useState<unknown>(null);
  const [leaving, setLeaving] = useState<EditorPerson | null>(null);
  const [drop, setDrop] = useState<EditorPerson | null>(null);
  const put = (r: EditorList) => qc.setQueryData(editorKeys.one(formId), r);
  const add = useMutation({
    mutationFn: async () => {
      const failed: PersonInfo[] = [];
      let first: unknown = null;
      let last: EditorList | null = null;
      for (const p of people) {
        try { last = await api<EditorList>("POST", `/forms/${formId}/editors`, { user_id: p.id }); } catch (e) { failed.push(p); first ??= e; }
      }
      return { failed, first, last };
    },
    onSuccess: ({ failed, first, last }) => {
      if (last) put(last);
      void qc.invalidateQueries({ queryKey: editorKeys.one(formId) });
      const done = people.length - failed.length;
      if (done > 0) notify.ok(done === 1 ? `Đã chia sẻ cho ${people.find((p) => !failed.includes(p))!.full_name}` : `Đã chia sẻ cho ${done} người`);
      setPeople(failed);
      setFailure(failed.length ? first : null);
    },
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
  const noted = Object.fromEntries(d.editors.map((p) => [p.user_id, "Đã là đồng tổ chức"]));
  return (
    <div className="flex flex-col gap-4" data-testid="co-editors">
      <AccessSummary total={d.editors.length + 1} parts={[{ n: 1, label: "chủ sở hữu" }, ...(d.editors.length ? [{ n: d.editors.length, label: "đồng tổ chức" }] : [])]} />
      {owner && (
        <AddPeopleRow
          people={people}
          onPeople={setPeople}
          excludeIds={[d.owner.user_id]}
          noted={noted}
          teams={false}
          accept={(p) => !p.roles?.includes("guest")}
          submitLabel={people.length > 1 ? `Chia sẻ cho ${people.length} người` : "Chia sẻ"}
          onSubmit={() => add.mutate()}
          pending={add.isPending}
          error={<ErrorText error={add.error ?? failure} />}
          pickedTestid="editor-picked"
          submitTestid="editor-add"
        />
      )}
      <AccessList testid="editor-list">
        <OwnerRow id={d.owner.user_id} name={d.owner.name} />
        {d.editors.map((p) => {
          const mine = p.user_id === me;
          return (
            <PersonAccess
              key={p.user_id}
              testid="editor-row"
              person={{ id: p.user_id, full_name: p.name, email: p.email }}
              permissions={ROLE}
              grant={{
                permission: "editor",
                menuLabel: `Vai trò của ${p.name}`,
                busy: remove.isPending && remove.variables?.user_id === p.user_id,
                readonly: !owner && !mine,
                revokeLabel: mine && !owner ? "Rút khỏi" : "Bỏ đồng tổ chức",
                onPermission: () => undefined,
                onRevoke: () => (mine && !owner ? setLeaving(p) : setDrop(p)),
              }}
            />
          );
        })}
      </AccessList>
      {d.editors.length === 0 && <p className="-mt-2 text-xs text-muted-foreground">Chưa có đồng tổ chức</p>}
      {drop && <ConfirmDialog title="Bỏ đồng tổ chức" message={`${drop.name} không còn sửa được nữa.`} confirmLabel="Bỏ" busy={remove.isPending} onConfirm={() => remove.mutate(drop)} onClose={() => setDrop(null)} />}
      {leaving && <ConfirmDialog title="Rút khỏi" message="Bạn không còn sửa được nữa." confirmLabel="Rút khỏi" busy={remove.isPending} onConfirm={() => remove.mutate(leaving)} onClose={() => setLeaving(null)} />}
    </div>
  );
}

/** A dialog around the panel (the games list and the editor of a game). */
export function CoEditorsDialog({ formId, me, name, onClose, onLeft }: { formId: string; me: string; name: string; onClose: () => void; onLeft?: () => void }) {
  return (
    <ShareFrame title={`Chia sẻ "${name}"`} onClose={onClose}>
      <CoEditorsPanel formId={formId} me={me} onLeft={() => { onClose(); onLeft?.(); }} />
    </ShareFrame>
  );
}
