import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ErrorText, Modal } from "@/components/ui/form";
import { type PersonInfo } from "@/components/ui/person";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Switch } from "@/components/ui/switch";
import { notify } from "@/components/ui/toast";
import { addDashShare, dashKeys, getDashboard, listDashShares, removeDashShare, updateDashboard } from "@/lib/dashboard/api";
import type { DashboardBrief } from "@/lib/dashboard/types";
import { AccessList, AccessRow, AddPeopleRow, OwnerRow, SHARE_WIDTH } from "../share-parts";

const keyOf = (id: string) => ["mt-dash-shares", id] as const;

/** Share a dashboard: the person sees its numbers (computed with your rights) without any right on the tables. Owner only. */
export function DashboardShareDialog({ dashboard, ownerId, datahubId, onClose }: { dashboard: DashboardBrief; ownerId: string | null; datahubId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keyOf(dashboard.id), queryFn: () => listDashShares(dashboard.id) });
  const cur = useQuery({ queryKey: dashKeys.one(dashboard.id), queryFn: () => getDashboard(dashboard.id) });
  const guestVisible = !!cur.data?.guest_visible;
  const [people, setPeople] = useState<PersonInfo[]>([]);
  const [failure, setFailure] = useState<unknown>(null);
  const add = useMutation({
    mutationFn: async () => {
      const failed: PersonInfo[] = [];
      let first: unknown = null;
      for (const p of people) {
        try {
          await addDashShare(dashboard.id, p.id);
        } catch (e) {
          failed.push(p);
          first ??= e;
        }
      }
      return { failed, first };
    },
    onSuccess: ({ failed, first }) => {
      void qc.invalidateQueries({ queryKey: keyOf(dashboard.id) });
      const done = people.length - failed.length;
      if (done > 0) notify.ok(done === 1 ? `Đã chia sẻ cho ${people.find((p) => !failed.includes(p))!.full_name}` : `Đã chia sẻ cho ${done} người`);
      setPeople(failed);
      setFailure(failed.length ? first : null);
    },
  });
  const revoke = useMutation({
    mutationFn: (id: string) => removeDashShare(dashboard.id, id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keyOf(dashboard.id) });
      notify.ok("Đã bỏ chia sẻ");
    },
  });
  const guest = useMutation({
    mutationFn: async (on: boolean) => {
      const fresh = await getDashboard(dashboard.id);
      return updateDashboard(dashboard.id, fresh.version, { guest_visible: on });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: dashKeys.one(dashboard.id) });
      void qc.invalidateQueries({ queryKey: dashKeys.list(datahubId) });
    },
  });

  const shares = q.data ?? [];
  return (
    <Modal title={`Chia sẻ dashboard "${dashboard.name}"`} open onClose={onClose} maxWidth={SHARE_WIDTH}>
      <div className="flex flex-col gap-4">
        <AddPeopleRow
          people={people}
          onPeople={setPeople}
          excludeIds={ownerId ? [ownerId, ...shares.map((x) => x.grantee_id)] : shares.map((x) => x.grantee_id)}
          submitLabel={people.length > 1 ? `Chia sẻ cho ${people.length} người` : "Chia sẻ"}
          onSubmit={() => add.mutate()}
          pending={add.isPending}
          error={<ErrorText error={failure ?? add.error} />}
          pickedTestid="dshare-picked"
          submitTestid="dshare-add"
        />
        <AccessList testid="dshare-list">
          {ownerId && <OwnerRow id={ownerId} />}
          {q.isLoading ? (
            <Skeleton className="m-2 h-12" />
          ) : q.error ? (
            <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không tải được danh sách chia sẻ" />
          ) : (
            shares.map((s) => (
              <AccessRow
                key={s.id}
                testid="dshare-row"
                person={{ id: s.grantee_id, full_name: s.full_name ?? "—", email: s.email }}
                sub={s.email ?? ""}
                permission="view"
                permissions={[{ value: "view", label: "Xem" }]}
                menuLabel={`Quyền của ${s.full_name ?? "người này"}`}
                busy={revoke.isPending && revoke.variables === s.id}
                onPermission={() => undefined}
                onRevoke={() => revoke.mutate(s.id)}
              />
            ))
          )}
        </AccessList>
        {!q.isLoading && !q.error && shares.length === 0 && <p className="-mt-2 text-xs text-muted-foreground">Chưa chia sẻ cho ai</p>}
        <ErrorText error={revoke.error} />
        <section aria-label="Guest" className="border-t border-border-soft pt-2">
          <Switch
            checked={guestVisible}
            disabled={guest.isPending || !cur.data}
            onChange={(v) => guest.mutate(v)}
            testid="dshare-guest"
            label="Cho Guest được cấp dữ liệu Dashboard xem"
            hint="Guest chỉ thấy dashboard bạn mở ở đây"
          />
          <ErrorText error={guest.error} />
        </section>
      </div>
    </Modal>
  );
}
