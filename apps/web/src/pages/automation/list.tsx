import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Copy, Download, FilePlus2, MoreHorizontal, Pause, Play, Trash2, Upload, Workflow } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import type { AutomationKind } from "@soe/shared";
import { Badge } from "@/components/ui/badge";
import { Button, ConfirmDialog, ErrorText, errorMessage, Field, Input, Modal, PageTitle } from "@/components/ui/form";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/dropdown";
import { FilterCard, FilterDivider, FilterSearch } from "@/components/ui/filter-bar";
import { LIST_HEAD_CLS } from "@/components/ui/list-parts";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { formatWhen } from "@/lib/format-date";
import { useMe } from "@/lib/session";
import { useUrlState } from "@/lib/use-url-state";
import { cn } from "@/lib/utils";
import { AU, auKeys, getAutomation, listAutomations, setStatus, useRecentRuns, useTemplateList, type AutoDetail, type AutoSummary } from "./api";
import { PersonPicker } from "./pickers";
import { STATUS_LABEL, STATUS_TONE } from "./status";
import { downloadExport, importFile } from "./transfer";

const KIND_LABEL: Record<AutomationKind, string> = { personal: "Của tôi", tree: "Quản lý Deal" };
const fold = (v: string) => v.normalize("NFC").toLowerCase();
const URL_DEFAULT = { scope: "all", status: "all", q: "" };

/** Who may make an automation of the deal tree: an Admin (picks the Manager) or a Manager. The server decides in the end. */
function useTreeRights() {
  const me = useMe().data;
  const roles = me?.user.roles ?? [];
  return { me, admin: roles.includes("admin"), tree: roles.includes("admin") || roles.includes("manager") };
}

function CreateDialog({ initialKind, onClose }: { initialKind: AutomationKind; onClose: () => void }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { admin, tree } = useTreeRights();
  const [kind, setKind] = useState<AutomationKind>(initialKind);
  const [name, setName] = useState("");
  const [from, setFrom] = useState<string>("blank");
  const [manager, setManager] = useState("");
  const tpl = useTemplateList(kind === "personal");
  const m = useMutation({
    mutationFn: () => (from === "blank" || kind === "tree" ? api<AutoDetail>("POST", "/automations", { kind, name: name.trim(), ...(kind === "tree" && admin && manager ? { tree_manager_id: manager } : {}) }) : api<AutoDetail>("POST", `/automation-templates/${from}/use`, name.trim() ? { name: name.trim() } : {})),
    onSuccess: (d) => { void qc.invalidateQueries({ queryKey: [AU, "list"] }); onClose(); void nav({ to: "/automation/$id", params: { id: d.id } }); },
  });
  const need = from === "blank" || kind === "tree";
  const ready = (need ? name.trim() : true) && (kind !== "tree" || !admin || !!manager);
  return (
    <Modal title="Tạo automation" open onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (ready) m.mutate(); }}>
        {tree && <Segmented role="radio" label="Loại automation" value={kind} onChange={(k) => { setKind(k); setFrom("blank"); }} items={[{ value: "personal", label: "Của tôi" }, { value: "tree", label: "Quản lý Deal" }]} />}
        {kind === "tree" && admin && <Field label="Manager chủ cây" required><PersonPicker value={manager} onChange={setManager} label="Manager chủ cây" /></Field>}
        {kind === "personal" && (
          <Field label="Bắt đầu từ">
            <div role="radiogroup" aria-label="Bắt đầu từ" className="flex flex-col gap-1.5">
              <label className={cn("flex cursor-pointer flex-col rounded-[12px] border px-3 py-2", from === "blank" ? "border-primary bg-primary-soft" : "border-border hover:border-primary-border")}>
                <input type="radio" name="from" className="sr-only" checked={from === "blank"} onChange={() => setFrom("blank")} data-testid="from-blank" />
                <span className="text-[13px] font-semibold">Trống</span>
                <span className="text-xs text-muted-foreground">Tự chọn khi nào chạy và làm gì.</span>
              </label>
              {(tpl.data ?? []).map((t) => (
                <label key={t.key} className={cn("flex cursor-pointer flex-col rounded-[12px] border px-3 py-2", from === t.key ? "border-primary bg-primary-soft" : "border-border hover:border-primary-border")}>
                  <input type="radio" name="from" className="sr-only" checked={from === t.key} onChange={() => setFrom(t.key)} data-testid={`from-${t.key}`} />
                  <span className="text-[13px] font-semibold">{t.name}</span>
                  <span className="text-xs text-muted-foreground">{t.description}</span>
                </label>
              ))}
            </div>
          </Field>
        )}
        <Field label="Tên automation" required={need} hint={need ? undefined : "Để trống thì dùng tên của mẫu."}>
          <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} data-testid="auto-name" autoFocus />
        </Field>
        <ErrorText error={m.error} />
        <div><Button type="submit" loading={m.isPending} disabled={!ready} data-testid="auto-create-submit">Tạo</Button></div>
      </form>
    </Modal>
  );
}

function RowMenu({ a, onDelete, onToggle, onDuplicate }: { a: AutoSummary; onDelete: () => void; onToggle: () => void; onDuplicate: () => void }) {
  const nav = useNavigate();
  return (
    <Menu trigger={<Button variant="ghost" className="!px-2" aria-label={`Tuỳ chọn cho ${a.name}`}><MoreHorizontal size={20} aria-hidden /></Button>}>
      <MenuItem onSelect={() => void nav({ to: "/automation/$id", params: { id: a.id } })}><Workflow size={16} aria-hidden /> Mở</MenuItem>
      <MenuItem disabled={!a.published_version} onSelect={onToggle}>{a.status === "active" ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />} {a.status === "active" ? "Tạm dừng" : "Bật"}</MenuItem>
      <MenuItem onSelect={onDuplicate}><Copy size={16} aria-hidden /> Nhân bản</MenuItem>
      <MenuItem onSelect={() => void downloadExport(a.id, a.name).catch((e) => notify.error(errorMessage(e)))}><Download size={16} aria-hidden /> Xuất JSON</MenuItem>
      <MenuSeparator />
      <MenuItem danger onSelect={onDelete}><Trash2 size={16} aria-hidden /> Xoá</MenuItem>
    </Menu>
  );
}

export function AutomationListPage() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const { admin, tree } = useTreeRights();
  const [url, setUrl] = useUrlState(URL_DEFAULT);
  const [creating, setCreating] = useState(false);
  const [del, setDel] = useState<AutoSummary | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const list = useQuery({ queryKey: auKeys.list("all"), queryFn: () => listAutomations("all") });
  const runs = useRecentRuns();
  const refresh = () => void qc.invalidateQueries({ queryKey: [AU, "list"] });
  const toggle = useMutation({ mutationFn: (a: AutoSummary) => setStatus(a.id, a.status === "active" ? "paused" : "active"), onSuccess: refresh, onError: (e) => notify.error(errorMessage(e)) });
  const dup = useMutation({ mutationFn: (a: AutoSummary) => api<AutoDetail>("POST", `/automations/${a.id}/duplicate`, {}), onSuccess: (d) => { notify.ok("Đã nhân bản"); void nav({ to: "/automation/$id", params: { id: d.id } }); }, onError: (e) => notify.error(errorMessage(e)) });
  const rm = useMutation({
    mutationFn: async (a: AutoSummary) => api("DELETE", `/automations/${a.id}?version=${(await getAutomation(a.id)).version}`),
    onSuccess: () => { setDel(null); notify.ok("Đã xoá automation"); refresh(); },
    onError: (e) => notify.error(errorMessage(e)),
  });
  const importer = useMutation({
    mutationFn: (f: File) => importFile(f, url.scope === "tree" && tree && !admin ? "tree" : "personal"),
    onSuccess: (d) => { notify.ok("Đã nhập thành bản nháp"); void nav({ to: "/automation/$id", params: { id: d.id } }); },
    onError: (e) => notify.error(errorMessage(e)),
  });

  const all = list.data ?? [];
  const hasTree = tree || all.some((a) => a.kind === "tree");
  const [since] = useState(() => Date.now() - 24 * 3600_000);
  const stats = useMemo(() => {
    const day = since;
    const m = new Map<string, { last: string | null; failed: number }>();
    for (const r of runs.data ?? []) {
      const s = m.get(r.automation_id) ?? { last: null, failed: 0 };
      s.last ??= r.created_at;
      if (r.status === "failed" && new Date(r.created_at).getTime() >= day) s.failed++;
      m.set(r.automation_id, s);
    }
    return m;
  }, [runs.data, since]);
  const needle = fold(url.q.trim());
  const shown = all.filter((a) => (url.scope === "all" || (url.scope === "tree" ? a.kind === "tree" : a.kind === "personal")) && (url.status === "all" || a.status === url.status) && (!needle || fold(a.name).includes(needle)));
  const cnt = (n: number) => (list.data ? n : undefined);
  const cols = "grid-cols-[minmax(0,1fr)_96px_40px] md:grid-cols-[minmax(0,1fr)_120px_110px_150px_80px_40px]";
  const create = (
    <>
      <input ref={file} type="file" accept="application/json,.json" className="sr-only" aria-label="Chọn tệp JSON để nhập" data-testid="import-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) importer.mutate(f); }} />
      <Button variant="secondary" onClick={() => file.current?.click()} loading={importer.isPending} data-testid="auto-import"><Upload size={14} aria-hidden /> Nhập JSON</Button>
      <Button onClick={() => setCreating(true)} data-testid="auto-create"><FilePlus2 size={14} aria-hidden /> Tạo automation</Button>
    </>
  );

  return (
    <div className="flex flex-col gap-4">
      <PageTitle actions={create}>Automation</PageTitle>
      <FilterCard>
        <Segmented role="tab" label="Lọc automation" value={url.scope} onChange={(scope) => setUrl({ scope })} items={[
          { value: "all", label: "Tất cả", count: cnt(all.length) },
          { value: "personal", label: "Của tôi", count: cnt(all.filter((a) => a.kind === "personal").length) },
          ...(hasTree ? [{ value: "tree", label: "Quản lý Deal", count: cnt(all.filter((a) => a.kind === "tree").length) }] : []),
        ]} />
        <FilterDivider />
        <Segmented role="tab" label="Trạng thái" value={url.status} onChange={(status) => setUrl({ status })} items={[{ value: "all", label: "Mọi trạng thái" }, { value: "active", label: "Đang chạy" }, { value: "paused", label: "Tạm dừng" }, { value: "draft", label: "Nháp" }]} />
        <FilterSearch value={url.q} onChange={(q) => setUrl({ q })} placeholder="Tìm automation…" label="Tìm automation" />
      </FilterCard>
      {list.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true" aria-label="Đang tải danh sách">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-14" />)}</div>
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : all.length === 0 ? (
        <EmptyState icon={Workflow} title="Chưa có automation nào" hint="Tạo automation để làm việc lặp lại giúp bạn, hoặc bắt đầu từ một mẫu." cta={{ label: "Tạo automation", onClick: () => setCreating(true), icon: <FilePlus2 size={16} aria-hidden /> }} />
      ) : shown.length === 0 ? (
        <div className="flex items-center gap-3 rounded-card border border-border bg-card px-4 py-6 text-sm text-muted-foreground">Không có automation khớp.<Button variant="secondary" onClick={() => setUrl({ scope: "all", status: "all", q: "" })}>Xoá lọc</Button></div>
      ) : (
        <div role="table" aria-label="Danh sách automation" data-testid="automation-list" className="overflow-hidden rounded-card border border-border bg-card shadow-card">
          <div role="row" className={cn(LIST_HEAD_CLS, cols, "max-md:[&>:nth-child(n+4)]:hidden")}>
            <span role="columnheader">Tên</span><span role="columnheader" className="max-md:hidden">Loại</span><span role="columnheader">Trạng thái</span><span role="columnheader" className="max-md:hidden">Lần chạy gần nhất</span><span role="columnheader" className="max-md:hidden">Lỗi 24 giờ</span><span />
          </div>
          {shown.map((a) => {
            const st = stats.get(a.id);
            const last = a.last_run_at ?? st?.last ?? null;
            const failed = a.failed_24h ?? st?.failed ?? 0;
            return (
              <div key={a.id} role="row" data-testid="automation-row" className={cn("relative grid items-center gap-3 border-b border-border-soft px-4 py-2.5 last:border-b-0 hover:bg-primary-soft/40", cols)}>
                <Link to="/automation/$id" params={{ id: a.id }} role="cell" aria-label={`Mở ${a.name}`} className="min-w-0 after:absolute after:inset-0">
                  <span className="block truncate text-[13px] font-semibold">{a.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{a.description || `${a.node_count} bước${a.owner_name && a.kind === "tree" ? ` · cây của ${a.owner_name}` : ""}`}</span>
                </Link>
                <span role="cell" className="max-md:hidden"><Badge tone={a.kind === "tree" ? "info" : "muted"}>{KIND_LABEL[a.kind]}</Badge></span>
                <span role="cell"><Badge tone={STATUS_TONE[a.status]} title={a.paused_reason ?? undefined}>{STATUS_LABEL[a.status]}</Badge></span>
                <span role="cell" className="text-xs text-muted-foreground max-md:hidden">{last ? formatWhen(last) : "Chưa chạy"}</span>
                <span role="cell" className={cn("text-xs tabular-nums max-md:hidden", failed > 0 ? "font-semibold text-bad" : "text-muted-foreground")}>{failed > 0 ? failed : "0"}</span>
                <span role="cell" className="relative z-10"><RowMenu a={a} onDelete={() => setDel(a)} onToggle={() => toggle.mutate(a)} onDuplicate={() => dup.mutate(a)} /></span>
              </div>
            );
          })}
        </div>
      )}
      <ErrorText error={null} />
      {creating && <CreateDialog initialKind={url.scope === "tree" && tree ? "tree" : "personal"} onClose={() => setCreating(false)} />}
      {del && <ConfirmDialog title="Xoá automation" message={`Xoá "${del.name}"? Các lượt chạy cũ vẫn còn trong lịch sử.`} confirmLabel="Xoá" busy={rm.isPending} onConfirm={() => rm.mutate(del)} onClose={() => setDel(null)} />}
    </div>
  );
}
