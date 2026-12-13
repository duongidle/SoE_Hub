import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { SHARE_PERMISSIONS, SHARE_PERMISSION_LABELS, type SharePermission } from "@soe/shared";
import { ChevronRight, Info, Layers, Table2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ConfirmDialog, ErrorText, Field, Select } from "@/components/ui/form";
import { type PersonInfo } from "@/components/ui/person";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Switch } from "@/components/ui/switch";
import { notify } from "@/components/ui/toast";
import { Tip } from "@/components/ui/tooltip";
import { AccessList, AccessSummary, AddPeopleRow, FoldSection, OwnerRow, PersonAccess, ShareFrame } from "./share-parts";
import { dhKeys, getTable, listShares, removeShare, setShare, setShareOptions, sharedTagged, type Share, type ShareOptionsBody } from "@/lib/datahub/api";
import type { DatahubBrief, TableDetail } from "@/lib/datahub/types";
import { dashKeys, listDashboards } from "@/lib/dashboard/api";
import type { DashboardBrief } from "@/lib/dashboard/types";
import { DashboardShareDialog } from "./dashboard/share-dialog";

const keyOf = (datahubId: string) => ["dh-shares", datahubId] as const;

/** One person at the chosen scope: their share of that table, and/or their share of the whole datahub (which also covers the table). */
interface Access {
  who: Share;
  own: Share | null;
  wide: Share | null;
}

/** Who has access at a scope: "" = whole datahub (only whole-datahub shares); a table id = its own shares plus the whole-datahub ones. People in the order of their first share. */
const accessAt = (shares: Share[], scope: string): Access[] => {
  const m = new Map<string, Access>();
  for (const s of shares) {
    const wide = s.table_id === null;
    if (!wide && s.table_id !== scope) continue;
    const cur = m.get(s.grantee_id) ?? { who: s, own: null, wide: null };
    if (wide && scope !== "") cur.wide = s;
    else cur.own = s;
    m.set(s.grantee_id, cur);
  }
  return [...m.values()];
};

/**
 * Share a whole datahub or one table with a person, as Xem or Sửa dữ liệu (design module2 section 10). Only the owner opens it. One scope box
 * at the top drives the whole box: who is added, who is listed, and (for a table) the row-level rights. A person with both a whole-datahub
 * share and a share of the table really has the higher of the two (the server takes the best level), so a weaker table share carries a note.
 */
export function ShareDialog({ dh, onClose, dashboardId }: { dh: DatahubBrief; onClose: () => void; /** The dashboard that is open on the page: the box starts on it. */ dashboardId?: string }) {
  const dashQ = useQuery({ queryKey: dashKeys.list(dh.id), queryFn: () => listDashboards(dh.id) });
  const [dashSel, setDashSel] = useState<string | null>(dashboardId ?? null);
  const dash = dashSel ? dashQ.data?.find((d) => d.id === dashSel) : undefined;
  // A dashboard is shared with its own box (the one of the dashboard menu); the scope list of this box only leads to it.
  if (dash) return <DashboardShareDialog dashboard={dash} ownerId={dh.owner_id} datahubId={dh.id} onClose={onClose} />;
  if (dashSel && dashQ.isLoading) return null;
  return <DatahubShareDialog dh={dh} onClose={onClose} dashboards={dashQ.data ?? []} onPickDashboard={setDashSel} />;
}

function DatahubShareDialog({ dh, onClose, dashboards, onPickDashboard }: { dh: DatahubBrief; onClose: () => void; dashboards: DashboardBrief[]; onPickDashboard: (id: string) => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keyOf(dh.id), queryFn: () => listShares(dh.id) });
  const [scope, setScope] = useState("");
  // Picking a table from the whole-datahub list moves the scope there and scrolls to its row-level section.
  const jump = useRef(false);
  useEffect(() => {
    if (!jump.current || scope === "") return;
    jump.current = false;
    requestAnimationFrame(() => document.querySelector('[data-testid="split-options"]')?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  }, [scope, q.data]);
  const scopeName = scope === "" ? "Cả datahub" : (dh.tables.find((t) => t.id === scope)?.name ?? "Bảng đã xoá");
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

  const rows = accessAt(q.data ?? [], scope);
  const perms = SHARE_PERMISSIONS.map((p) => ({ value: p, label: SHARE_PERMISSION_LABELS[p] }));
  const splitTable = dh.tables.find((t) => t.id === scope && t.kind !== "merged");
  // The summary and the "already has access" notes come from the same list as the rows below.
  const counts = SHARE_PERMISSIONS.map((p) => ({ n: rows.filter((r) => (r.own ?? r.wide!).permission === p).length, label: SHARE_PERMISSION_LABELS[p].toLocaleLowerCase("vi") })).filter((c) => c.n > 0);
  const noted = Object.fromEntries(rows.map((r) => [r.who.grantee_id, `Đã có quyền ${SHARE_PERMISSION_LABELS[(r.own ?? r.wide!).permission]}`]));
  return (
    <ShareFrame title={`Chia sẻ "${dh.name}"`} onClose={onClose}>
        {!q.isLoading && !q.error && <AccessSummary total={rows.length + 1} parts={[{ n: 1, label: "chủ sở hữu" }, ...counts]} />}
        <Select
          value={scope}
          onChange={(e) => (e.target.value.startsWith("dash:") ? onPickDashboard(e.target.value.slice(5)) : setScope(e.target.value))}
          aria-label="Phạm vi chia sẻ"
          leading={<span className="inline-flex items-center gap-1.5 text-[13px]">{scope === "" ? <Layers size={16} /> : <Table2 size={16} />}Phạm vi:</span>}
        >
          <option value="">Cả datahub</option>
          {dh.tables.map((t) => (
            <option key={t.id} value={t.id}>{t.name}</option>
          ))}
          {dashboards.length > 0 && (
            <optgroup label="Dashboard">
              {dashboards.map((d) => <option key={d.id} value={`dash:${d.id}`}>{d.name}</option>)}
            </optgroup>
          )}
        </Select>
        <AddShare dh={dh} scope={scope} noted={noted} />
        <AccessList testid="share-list">
          <OwnerRow id={dh.owner_id} name={dh.owner_name} />
          {q.isLoading ? (
            <Skeleton className="m-2 h-12" />
          ) : q.error ? (
            <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không tải được danh sách chia sẻ" />
          ) : (
            rows.map((r) => {
              const s = r.own ?? r.wide!;
              const inherited = !r.own;
              return (
                <PersonAccess
                  key={s.grantee_id}
                  testid="share-row"
                  person={{ id: s.grantee_id, full_name: s.grantee_name ?? "—", email: s.grantee_email }}
                  permissions={perms}
                  grant={{
                    permission: s.permission,
                    menuLabel: `Quyền của ${s.grantee_name ?? "người này"} với ${scopeName}`,
                    busy: change.isPending || (askRevoke.isPending && askRevoke.variables?.id === s.id) || (revoke.isPending && revoke.variables?.id === s.id),
                    inherited: inherited ? "Từ cả datahub" : undefined,
                    stronger: !inherited && r.wide?.permission === "edit_data" && s.permission === "view" ? "Cả datahub: Sửa dữ liệu" : undefined,
                    onPermission: (permission: SharePermission) => change.mutate({ s, permission }),
                    onRevoke: () => askRevoke.mutate(s),
                  }}
                />
              );
            })
          )}
        </AccessList>
        {!q.isLoading && !q.error && rows.length === 0 && <p className="-mt-2 text-xs text-muted-foreground">Chưa chia sẻ cho ai</p>}
        <ErrorText error={change.error ?? revoke.error ?? askRevoke.error} />
        {splitTable && <SplitOptions key={splitTable.id} tableId={splitTable.id} />}
        {scope === "" && (
          <SplitOverview
            tables={dh.tables.filter((t) => t.kind !== "merged")}
            onPick={(id) => {
              jump.current = true;
              setScope(id);
            }}
          />
        )}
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
    </ShareFrame>
  );
}

function AddShare({ dh, scope, noted }: { dh: DatahubBrief; scope: string; noted: Record<string, string> }) {
  const qc = useQueryClient();
  const [people, setPeople] = useState<PersonInfo[]>([]);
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
      noted={noted}
    >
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
function SplitOptions({ tableId }: { tableId: string }) {
  const q = useQuery({ queryKey: dhKeys.table(tableId), queryFn: () => getTable(tableId), enabled: tableId !== "" });
  return (
    <FoldSection label="Phân quyền theo dòng" testid="split-options" defaultOpen>
      {q.isLoading ? <Skeleton className="h-24 w-full" /> : q.error || !q.data ? <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không tải được bảng" /> : <SplitForm key={q.data.id} table={q.data} />}
    </FoldSection>
  );
}

/** At the whole-datahub scope: every normal table with its split-lock state; a row moves the scope to that table. */
function SplitOverview({ tables, onPick }: { tables: DatahubBrief["tables"]; onPick: (id: string) => void }) {
  const qs = useQueries({ queries: tables.map((t) => ({ queryKey: dhKeys.table(t.id), queryFn: () => getTable(t.id) })) });
  if (tables.length === 0) return null;
  return (
    <FoldSection label="Phân quyền theo dòng" testid="split-overview" defaultOpen>
      <ul className="-mx-2 flex flex-col">
        {tables.map((t, i) => {
          const d = qs[i]?.data;
          return (
            <li key={t.id}>
              <button type="button" onClick={() => onPick(t.id)} data-testid="split-table" className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-[13px] hover:bg-muted/60 sm:min-h-9">
                <span className="min-w-0 flex-1 truncate font-medium">{t.name}</span>
                <span className="shrink-0 text-muted-foreground">{d ? `Khoá phân chia: ${d.key_split?.enabled ? "Bật" : "Tắt"}` : "…"}</span>
                <ChevronRight size={16} aria-hidden className="shrink-0 text-muted-foreground" />
              </button>
            </li>
          );
        })}
      </ul>
    </FoldSection>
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
        <fieldset className="mb-1 flex flex-col gap-0.5 rounded-xl bg-muted px-3 py-2" data-testid="split-keys" disabled={m.isPending}>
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
