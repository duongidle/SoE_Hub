import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SHARE_PERMISSIONS, SHARE_PERMISSION_LABELS, type SharePermission } from "@soe/shared";
import { ChevronDown, Info } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog, ErrorText, Field, Modal, Select } from "@/components/ui/form";
import { type PersonInfo } from "@/components/ui/person";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Switch } from "@/components/ui/switch";
import { notify } from "@/components/ui/toast";
import { Tip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { AccessList, AddPeopleRow, OwnerRow, PersonAccess, SHARE_WIDTH } from "./share-parts";
import { dhKeys, getTable, listShares, removeShare, setShare, setShareOptions, sharedTagged, type Share, type ShareOptionsBody } from "@/lib/datahub/api";
import type { DatahubBrief, TableDetail } from "@/lib/datahub/types";

/** The shares of one person together, people in the order of their first share. */
const groupByPerson = (shares: Share[]) => {
  const m = new Map<string, Share[]>();
  for (const s of shares) m.set(s.grantee_id, [...(m.get(s.grantee_id) ?? []), s]);
  return [...m.values()];
};

const keyOf = (datahubId: string) => ["dh-shares", datahubId] as const;

/** Share a whole datahub or one table with a person, as Xem or Sửa dữ liệu (design module2 section 10). Only the owner opens it. */
export function ShareDialog({ dh, onClose }: { dh: DatahubBrief; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keyOf(dh.id), queryFn: () => listShares(dh.id) });
  const tableName = (id: string | null) => (id === null ? "Cả datahub" : (dh.tables.find((t) => t.id === id)?.name ?? "Bảng đã xoá"));
  const change = useMutation({
    mutationFn: (v: { s: Share; permission: SharePermission }) => setShare(dh.id, { grantee_id: v.s.grantee_id, table_id: v.s.table_id, permission: v.permission }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keyOf(dh.id) });
      notify.ok("Đã đổi quyền");
    },
  });
  const revoke = useMutation({
    mutationFn: (s: Share) => removeShare(dh.id, s.id),
    onSuccess: (r, s) => {
      void qc.invalidateQueries({ queryKey: keyOf(dh.id) });
      void qc.invalidateQueries({ queryKey: ["datahub", dh.id] });
      notify.ok(`Đã thu hồi quyền của ${s.grantee_name ?? "người này"}${r.tagged_rows > 0 ? `. ${r.tagged_rows} dòng vẫn ghi tên người này, ô hiện "không còn quyền".` : ""}`);
      setWarn(null);
    },
    onError: () => setWarn(null),
  });
  // Before removing a member, say how many rows still carry their name (the tags stay; the cell then reads "không còn quyền").
  const [warn, setWarn] = useState<{ s: Share; rows: number } | null>(null);
  const askRevoke = useMutation({
    mutationFn: (s: Share) => sharedTagged(dh.id, s.id),
    onSuccess: (r, s) => (r.rows > 0 ? setWarn({ s, rows: r.rows }) : revoke.mutate(s)),
  });

  const shares = q.data ?? [];
  return (
    <Modal title={`Chia sẻ "${dh.name}"`} open onClose={onClose} maxWidth={SHARE_WIDTH}>
      <div className="flex flex-col gap-4">
        <AddShare dh={dh} />
        <AccessList testid="share-list">
          <OwnerRow id={dh.owner_id} name={dh.owner_name} />
          {q.isLoading ? (
            <Skeleton className="m-2 h-12" />
          ) : q.error ? (
            <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không tải được danh sách chia sẻ" />
          ) : (
            groupByPerson(shares).map((g) => (
              <PersonAccess
                key={g[0]!.grantee_id}
                testid="share-row"
                person={{ id: g[0]!.grantee_id, full_name: g[0]!.grantee_name ?? "—", email: g[0]!.grantee_email }}
                permissions={SHARE_PERMISSIONS.map((p) => ({ value: p, label: SHARE_PERMISSION_LABELS[p] }))}
                grants={g.map((s) => ({
                  id: s.id,
                  scope: tableName(s.table_id),
                  permission: s.permission,
                  menuLabel: `Quyền của ${s.grantee_name ?? "người này"} với ${tableName(s.table_id)}`,
                  busy: change.isPending || (askRevoke.isPending && askRevoke.variables?.id === s.id) || (revoke.isPending && revoke.variables?.id === s.id),
                  onPermission: (permission: SharePermission) => change.mutate({ s, permission }),
                  onRevoke: () => askRevoke.mutate(s),
                }))}
              />
            ))
          )}
        </AccessList>
        {!q.isLoading && !q.error && shares.length === 0 && <p className="-mt-2 text-xs text-muted-foreground">Chưa chia sẻ cho ai</p>}
        <ErrorText error={change.error ?? revoke.error ?? askRevoke.error} />
        <SplitOptions dh={dh} />
      </div>
      {warn && (
        <ConfirmDialog
          title="Thu hồi quyền của người đang được tag?"
          message={<>{warn.s.grantee_name ?? "Người này"} đang được ghi tên ở {warn.rows} dòng (ô Người dùng). Thu hồi thì tên vẫn giữ nguyên ở các dòng đó, nhưng ô hiện "không còn quyền" và người này không thấy bảng nữa.</>}
          confirmLabel="Thu hồi quyền"
          busy={revoke.isPending}
          onConfirm={() => revoke.mutate(warn.s)}
          onClose={() => setWarn(null)}
        />
      )}
    </Modal>
  );
}

function AddShare({ dh }: { dh: DatahubBrief }) {
  const qc = useQueryClient();
  const [people, setPeople] = useState<PersonInfo[]>([]);
  const [scope, setScope] = useState<string>("");
  const [permission, setPermission] = useState<SharePermission>("view");
  const [failure, setFailure] = useState<unknown>(null);
  const m = useMutation({
    mutationFn: async () => {
      const failed: PersonInfo[] = [];
      let first: unknown = null;
      for (const p of people) {
        try {
          await setShare(dh.id, { grantee_id: p.id, table_id: scope || null, permission });
        } catch (e) {
          failed.push(p);
          first ??= e;
        }
      }
      return { failed, first };
    },
    onSuccess: ({ failed, first }) => {
      void qc.invalidateQueries({ queryKey: keyOf(dh.id) });
      const done = people.length - failed.length;
      if (done > 0) notify.ok(done === 1 ? `Đã chia sẻ cho ${people.find((p) => !failed.includes(p))!.full_name}` : `Đã chia sẻ cho ${done} người`);
      setPeople(failed);
      setFailure(failed.length ? first : null);
    },
  });
  return (
    <AddPeopleRow
      people={people}
      onPeople={setPeople}
      excludeIds={[dh.owner_id]}
      submitLabel={people.length > 1 ? `Chia sẻ cho ${people.length} người` : "Chia sẻ"}
      onSubmit={() => m.mutate()}
      pending={m.isPending}
      error={<ErrorText error={m.error ?? failure} />}
      pickedTestid="share-picked"
    >
      <Select value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Phạm vi chia sẻ" className="w-auto min-w-0 flex-1 sm:max-w-[220px]">
        <option value="">Cả datahub (kể cả bảng tạo sau)</option>
        {dh.tables.map((t) => (
          <option key={t.id} value={t.id}>Chỉ bảng: {t.name}</option>
        ))}
      </Select>
      <Select value={permission} onChange={(e) => setPermission(e.target.value as SharePermission)} aria-label="Quyền chia sẻ" className="w-auto min-w-0">
        {SHARE_PERMISSIONS.map((p) => (
          <option key={p} value={p}>{SHARE_PERMISSION_LABELS[p]}</option>
        ))}
      </Select>
    </AddPeopleRow>
  );
}

/**
 * Split lock and bulk adding of one table (design module2 section 10): who sees which rows, which columns decide that, and whether members
 * may add many rows at once. A fold at the foot of the box, closed unless the chosen table already has the lock. Every switch saves at once
 * (a failed save puts the switch back); the server checks everything (key columns must be Người dùng columns).
 */
function SplitOptions({ dh }: { dh: DatahubBrief }) {
  const tables = dh.tables.filter((t) => t.kind !== "merged");
  const [tableId, setTableId] = useState(tables[0]?.id ?? "");
  const [folded, setFolded] = useState<boolean | null>(null);
  const q = useQuery({ queryKey: dhKeys.table(tableId), queryFn: () => getTable(tableId), enabled: tableId !== "" });
  const open = folded ?? !!q.data?.key_split?.enabled;
  return (
    <section aria-label="Phân quyền theo dòng" className="border-t border-border-soft pt-2" data-testid="split-options">
      <button type="button" aria-expanded={open} onClick={() => setFolded(!open)} className="flex min-h-11 w-full cursor-pointer items-center justify-between rounded-md text-[13px] font-semibold hover:text-primary sm:min-h-9">
        Phân quyền theo dòng
        <ChevronDown size={16} aria-hidden className={cn("text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="flex flex-col gap-2 pt-1">
          {tables.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">Datahub chưa có bảng nào.</p>
          ) : (
            <>
              <Select value={tableId} onChange={(e) => setTableId(e.target.value)} aria-label="Bảng cần đặt phân quyền">
                {tables.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </Select>
              {q.isLoading ? <Skeleton className="h-24 w-full" /> : q.error || !q.data ? <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không tải được bảng" /> : <SplitForm key={q.data.id} table={q.data} />}
            </>
          )}
        </div>
      )}
    </section>
  );
}

const Help = ({ text }: { text: string }) => (
  <Tip label={text}>
    <button type="button" aria-label="Giải thích" className="inline-flex text-muted-foreground hover:text-foreground"><Info size={13} aria-hidden /></button>
  </Tip>
);

interface SplitState {
  enabled: boolean;
  keys: string[];
  primary: string;
  bulk: boolean;
}

function SplitForm({ table }: { table: TableDetail }) {
  const qc = useQueryClient();
  const userCols = table.columns.filter((c) => c.type === "user");
  const cur = table.key_split;
  const [st, setSt] = useState<SplitState>({ enabled: cur?.enabled ?? false, keys: cur?.key_columns.map((k) => k.key) ?? [], primary: cur?.primary ?? "", bulk: table.members_bulk_create !== false });
  const m = useMutation({
    mutationFn: (v: { next: SplitState; prev: SplitState }) => {
      const { next } = v;
      const body: ShareOptionsBody = { key_split: next.enabled, key_columns: next.keys, key_primary: next.keys.length ? (next.keys.includes(next.primary) ? next.primary : next.keys[0]!) : null, members_bulk_create: next.bulk };
      return setShareOptions(table.id, body);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: dhKeys.table(table.id) });
      void qc.invalidateQueries({ queryKey: dhKeys.datahub(table.datahub_id) });
      notify.ok("Đã lưu phân quyền theo dòng");
    },
    onError: (_e, v) => setSt(v.prev),
  });
  // Saves at once. A lock with no key column yet is only opened here (the list of columns shows); the save goes out with the first column ticked.
  const apply = (next: SplitState) => {
    const prev = st;
    setSt(next);
    if (next.enabled && next.keys.length === 0) return;
    m.mutate({ next, prev });
  };
  const toggle = (key: string) => apply({ ...st, keys: st.keys.includes(key) ? st.keys.filter((x) => x !== key) : st.keys.length >= 5 ? st.keys : [...st.keys, key] });
  const noKeyCol = userCols.length === 0;
  return (
    <div className="flex flex-col">
      <Switch
        checked={st.enabled}
        onChange={(v) => apply({ ...st, enabled: v })}
        disabled={m.isPending}
        testid="split-enabled"
        label={<span className="inline-flex items-center gap-1.5">Khoá phân chia <Help text="Thành viên chỉ thấy dòng có tên mình hoặc người mình quản lý ở các cột khoá; chủ bảng thấy mọi dòng." /></span>}
        hint="Thành viên chỉ thấy dòng của mình và cấp dưới"
      />
      {(st.enabled || st.keys.length > 0) && (
        <fieldset className="mb-1 flex flex-col gap-0.5 rounded-lg border border-border-soft p-2" data-testid="split-keys" disabled={m.isPending}>
          <legend className="px-1 text-xs text-muted-foreground">Cột khoá (1–5 cột kiểu Người dùng)</legend>
          {noKeyCol ? (
            <p className="text-[13px] text-muted-foreground">Bảng chưa có cột kiểu Người dùng. Thêm một cột Người dùng rồi quay lại đây.</p>
          ) : (
            userCols.map((c) => (
              <label key={c.id} className="flex min-h-11 items-center gap-2 text-[13px] sm:min-h-8">
                <input type="checkbox" className="size-4" checked={st.keys.includes(c.key)} onChange={() => toggle(c.key)} />
                <span className="[overflow-wrap:anywhere]">{c.name}</span>
              </label>
            ))
          )}
          {st.keys.length > 1 && (
            <Field label="Cột khoá chính" hint="Khi thành viên thêm dòng, tên họ tự điền vào cột này.">
              <Select value={st.keys.includes(st.primary) ? st.primary : st.keys[0]} onChange={(e) => apply({ ...st, primary: e.target.value })} aria-label="Cột khoá chính">
                {st.keys.map((k) => <option key={k} value={k}>{userCols.find((c) => c.key === k)?.name ?? k}</option>)}
              </Select>
            </Field>
          )}
        </fieldset>
      )}
      <Switch
        checked={st.bulk}
        onChange={(v) => apply({ ...st, bulk: v })}
        disabled={m.isPending}
        testid="split-bulk"
        label={<span className="inline-flex items-center gap-1.5">Thành viên được thêm dòng hàng loạt <Help text="Nhập file, dán sinh dòng mới, API nhiều dòng; chủ luôn được." /></span>}
        hint="Nhập file, dán, API nhiều dòng"
      />
      <ErrorText error={m.error} />
    </div>
  );
}
