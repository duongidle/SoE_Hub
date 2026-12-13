import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Plus, ShieldCheck, UserRound } from "lucide-react";
import { useState } from "react";
import type { AutomationKind } from "@soe/shared";
import { Badge } from "@/components/ui/badge";
import { LIST_HEAD_CLS } from "@/components/ui/list-parts";
import { RowMenu } from "@/components/ui/v2";
import { Button, ConfirmDialog, ErrorText, errorMessage, Field, Input, Modal, PageTitle, Select } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useMe } from "@/lib/session";
import { useUrlState } from "@/lib/use-url-state";
import { cn } from "@/lib/utils";
import { auKeys, getAutomation, listAutomations, useConnections, type ConnectionBrief } from "./api";
import { AutomationNav } from "./nav";
import { PersonPicker } from "./pickers";

const AUTH_LABEL: Record<ConnectionBrief["auth_kind"], string> = { api_key_header: "API key ở header", bearer: "Bearer token", basic: "Basic (tên:mật khẩu)" };
const KIND_LABEL: Record<AutomationKind, string> = { personal: "Của tôi", tree: "Quản lý Deal" };

/** Create or change a Connection. The saved key is never shown again: on change, an empty box keeps it. */
function ConnectionDialog({ edit, initialKind, onClose }: { edit: ConnectionBrief | null; initialKind: AutomationKind; onClose: () => void }) {
  const qc = useQueryClient();
  const me = useMe().data;
  const roles = me?.user.roles ?? [];
  const admin = roles.includes("admin");
  const tree = admin || roles.includes("manager");
  const [kind, setKind] = useState<AutomationKind>(edit?.kind ?? initialKind);
  const [name, setName] = useState(edit?.name ?? "");
  const [auth, setAuth] = useState<ConnectionBrief["auth_kind"]>(edit?.auth_kind ?? "api_key_header");
  const [header, setHeader] = useState(edit?.header_name ?? "X-API-Key");
  const [secret, setSecret] = useState("");
  const [manager, setManager] = useState("");
  const m = useMutation({
    mutationFn: () =>
      edit
        ? api("PATCH", `/automation-connections/${edit.id}`, { version: edit.version, name: name.trim(), ...(edit.auth_kind === "api_key_header" ? { header_name: header.trim() } : {}), ...(secret ? { secret } : {}) })
        : api("POST", "/automation-connections", { kind, name: name.trim(), auth_kind: auth, ...(auth === "api_key_header" ? { header_name: header.trim() } : {}), secret, ...(kind === "tree" && admin && manager ? { tree_manager_id: manager } : {}) }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: auKeys.connections }); notify.ok(edit ? "Đã lưu kết nối" : "Đã tạo kết nối"); onClose(); },
  });
  const type = edit?.auth_kind ?? auth;
  const ready = !!name.trim() && (edit ? true : !!secret) && (type !== "api_key_header" || !!header.trim()) && (edit || kind !== "tree" || !admin || !!manager);
  return (
    <Modal title={edit ? "Sửa kết nối" : "Thêm kết nối"} open onClose={onClose} dirty={!!secret || name !== (edit?.name ?? "")}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (ready) m.mutate(); }} data-testid="connection-form">
        {!edit && tree && <Segmented role="radio" label="Phạm vi" value={kind} onChange={setKind} items={[{ value: "personal", label: "Của tôi" }, { value: "tree", label: "Quản lý Deal" }]} />}
        {!edit && kind === "tree" && admin && <Field label="Manager chủ cây" required><PersonPicker value={manager} onChange={setManager} label="Manager chủ cây" /></Field>}
        <Field label="Tên kết nối" required><Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} data-testid="conn-name" autoFocus /></Field>
        <Field label="Kiểu xác thực">
          <Select value={type} disabled={!!edit} onChange={(e) => setAuth(e.target.value as ConnectionBrief["auth_kind"])} aria-label="Kiểu xác thực" data-testid="conn-auth">
            {(Object.keys(AUTH_LABEL) as ConnectionBrief["auth_kind"][]).map((k) => <option key={k} value={k}>{AUTH_LABEL[k]}</option>)}
          </Select>
        </Field>
        {type === "api_key_header" && <Field label="Tên header" required><Input value={header} maxLength={60} onChange={(e) => setHeader(e.target.value)} data-testid="conn-header" /></Field>}
        <Field label={edit ? "Khoá (để trống nếu không đổi)" : "Khoá"} required={!edit}>
          <Input type="password" autoComplete="new-password" value={secret} maxLength={4000} placeholder={edit ? "••••••••" : undefined} onChange={(e) => setSecret(e.target.value)} data-testid="conn-secret" />
        </Field>
        <ErrorText error={m.error} />
        <div><Button type="submit" loading={m.isPending} disabled={!ready} data-testid="conn-submit">{edit ? "Lưu" : "Thêm"}</Button></div>
      </form>
    </Modal>
  );
}

const URL_DEFAULT = { scope: "all" };
const AUTH_ICON = { api_key_header: KeyRound, bearer: ShieldCheck, basic: UserRound } as const;

/** How many automations use each connection: counted from the drafts of the automations in the list (the server sends no count). */
function useConnectionUsage(): Map<string, number> {
  const list = useQuery({ queryKey: auKeys.list("all"), queryFn: () => listAutomations("all") });
  const details = useQueries({ queries: (list.data ?? []).slice(0, 200).map((a) => ({ queryKey: auKeys.one(a.id), staleTime: 60_000, refetchOnWindowFocus: false, queryFn: () => getAutomation(a.id) })) });
  const m = new Map<string, number>();
  for (const d of details) {
    const ids = new Set<string>();
    for (const n of d.data?.draft?.nodes ?? []) { const c = (n.config as Record<string, unknown>).connection_id; if (typeof c === "string" && c) ids.add(c); }
    for (const id of ids) m.set(id, (m.get(id) ?? 0) + 1);
  }
  return m;
}

/** "Kết nối": the keys the HTTP step uses. The list shows that a key is saved, never the key. */
export function ConnectionsPage() {
  const qc = useQueryClient();
  const q = useConnections();
  const me = useMe().data;
  const tree = !!me?.user.roles.some((r) => r === "admin" || r === "manager");
  const [url, setUrl] = useUrlState(URL_DEFAULT);
  const [dialog, setDialog] = useState<{ edit: ConnectionBrief | null } | null>(null);
  const [del, setDel] = useState<ConnectionBrief | null>(null);
  const rm = useMutation({
    mutationFn: (c: ConnectionBrief) => api("DELETE", `/automation-connections/${c.id}?version=${c.version}`),
    onSuccess: () => { setDel(null); notify.ok("Đã xoá kết nối"); void qc.invalidateQueries({ queryKey: auKeys.connections }); },
    onError: (e) => { setDel(null); notify.error(errorMessage(e)); },
  });
  const all = q.data ?? [];
  const hasTree = tree || all.some((c) => c.kind === "tree");
  const shown = all.filter((c) => url.scope === "all" || c.kind === url.scope);
  const usage = useConnectionUsage();
  const cols = "grid-cols-[minmax(0,1fr)_40px] md:grid-cols-[minmax(0,1fr)_110px_90px_130px_130px_40px]";
  return (
    <div className="flex flex-col gap-4">
      <PageTitle actions={<Button onClick={() => setDialog({ edit: null })} data-testid="conn-add"><Plus size={14} aria-hidden /> Thêm kết nối</Button>}>Kết nối</PageTitle>
      <AutomationNav />
      {hasTree && (
        <div>
          <Segmented role="tab" label="Phạm vi kết nối" value={url.scope} onChange={(scope) => setUrl({ scope })} items={[
            { value: "all", label: "Tất cả", count: q.data ? all.length : undefined },
            { value: "personal", label: "Của tôi", count: q.data ? all.filter((c) => c.kind === "personal").length : undefined },
            { value: "tree", label: "Quản lý Deal", count: q.data ? all.filter((c) => c.kind === "tree").length : undefined },
          ]} />
        </div>
      )}
      {q.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-12" />)}</div>
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : all.length === 0 ? (
        <EmptyState icon={KeyRound} title="Chưa có kết nối" cta={{ label: "Thêm kết nối", onClick: () => setDialog({ edit: null }), icon: <Plus size={16} aria-hidden /> }} />
      ) : shown.length === 0 ? (
        <div className="rounded-card bg-card px-4 py-6 text-sm text-muted-foreground shadow-surface">Không có kết nối trong phạm vi này.</div>
      ) : (
        <div role="table" aria-label="Danh sách kết nối" data-testid="connection-list" className="overflow-hidden rounded-card bg-card shadow-surface">
          <div role="row" className={cn(LIST_HEAD_CLS, cols, "max-md:[&>:nth-child(n+3)]:hidden")}>
            <span role="columnheader">Tên</span><span role="columnheader" className="max-md:hidden">Phạm vi</span><span role="columnheader" className="max-md:hidden">Đang dùng</span><span role="columnheader" className="max-md:hidden">Chủ</span><span role="columnheader" className="max-md:hidden">Khoá</span><span />
          </div>
          {shown.map((c) => {
            const Icon = AUTH_ICON[c.auth_kind];
            const n = usage.get(c.id) ?? 0;
            return (
              <div key={c.id} role="row" data-testid="connection-row" className={cn("grid items-center gap-3 border-b border-border-soft px-4 py-2.5 text-[13px] last:border-b-0", cols)}>
                <span role="cell" className="flex min-w-0 items-center gap-3">
                  <span aria-hidden className="inline-flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-primary-soft text-primary"><Icon size={18} /></span>
                  <span className="min-w-0"><span className="block truncate font-semibold">{c.name}</span><span className="block truncate text-xs text-muted-foreground">{AUTH_LABEL[c.auth_kind]}{c.header_name ? ` · ${c.header_name}` : ""}</span></span>
                </span>
                <span role="cell" className="max-md:hidden"><Badge tone={c.kind === "tree" ? "info" : "muted"}>{KIND_LABEL[c.kind]}</Badge></span>
                <span role="cell" className="text-xs tabular-nums text-muted-foreground max-md:hidden">{n === 0 ? "Chưa dùng" : `${n} automation`}</span>
                <span role="cell" className="truncate text-xs text-muted-foreground max-md:hidden">{c.owner_name ?? "—"}</span>
                <span role="cell" className="text-xs tracking-wider text-muted-foreground max-md:hidden">Đã lưu ••••</span>
                <span role="cell">
                  <RowMenu label={`Tuỳ chọn cho ${c.name}`} items={[{ key: "edit", label: "Sửa", onClick: () => setDialog({ edit: c }) }, { key: "del", label: "Xoá", danger: true, onClick: () => setDel(c) }]} />
                </span>
              </div>
            );
          })}
        </div>
      )}
      {dialog && <ConnectionDialog key={dialog.edit?.id ?? "new"} edit={dialog.edit} initialKind={url.scope === "tree" && tree ? "tree" : "personal"} onClose={() => setDialog(null)} />}
      {del && <ConfirmDialog title="Xoá kết nối" message={`Xoá "${del.name}"? Các bước HTTP đang dùng kết nối này sẽ báo lỗi cho tới khi chọn kết nối khác.`} confirmLabel="Xoá" busy={rm.isPending} onConfirm={() => rm.mutate(del)} onClose={() => setDel(null)} />}
    </div>
  );
}
