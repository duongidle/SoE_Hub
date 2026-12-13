import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { LayoutTemplate } from "lucide-react";
import { useState } from "react";
import type { AutomationKind, NodeType } from "@soe/shared";
import { ErrorText, Modal } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { UnderlineTabs } from "@/components/ui/v2";
import { api } from "@/lib/api";
import { useMe } from "@/lib/session";
import { cn } from "@/lib/utils";
import { AU, saveDraft, useCatalog, useTemplateList, type AutoDetail } from "./api";
import { NodeIcon, toneOf } from "./meta";
import { flowWithTrigger } from "./model";
import { PersonPicker } from "./pickers";

/** Who may make an automation of the deal tree: an Admin (picks the Manager) or a Manager. The server decides in the end. */
export function useTreeRights() {
  const me = useMe().data;
  const roles = me?.user.roles ?? [];
  return { me, admin: roles.includes("admin"), tree: roles.includes("admin") || roles.includes("manager") };
}

const TRIGGER_GROUPS: { label: string; match: (t: string) => boolean }[] = [
  { label: "Dữ liệu", match: (t) => t.startsWith("trigger.row.") },
  { label: "Quản lý Deal", match: (t) => t.startsWith("trigger.deal.") },
  { label: "Workhub", match: (t) => t.startsWith("trigger.task.") },
  { label: "Form", match: (t) => t.startsWith("trigger.form.") },
  { label: "Theo thời gian", match: (t) => t === "trigger.schedule" || t === "trigger.date_offset" },
  { label: "Bên ngoài và chạy tay", match: (t) => t === "trigger.webhook" || t === "trigger.manual" },
];

/** "Tạo automation": two tabs. Picking a trigger (or a template) makes the draft at once and opens it; the name can be changed later at the top. */
export function CreateDialog({ initialKind, onClose }: { initialKind: AutomationKind; onClose: () => void }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { admin, tree } = useTreeRights();
  const catalog = useCatalog();
  const [tab, setTab] = useState<"trigger" | "template">("trigger");
  const [kind, setKind] = useState<AutomationKind>(initialKind);
  const [manager, setManager] = useState("");
  const tpl = useTemplateList(kind === "personal");
  const needManager = kind === "tree" && admin;
  const blocked = needManager && !manager;
  const open = (d: AutoDetail, step?: string) => { void qc.invalidateQueries({ queryKey: [AU, "list"] }); onClose(); void nav({ to: "/automation/$id", params: { id: d.id }, search: step ? { step } : undefined } as never); };
  const fromTrigger = useMutation({
    mutationFn: async (type: NodeType) => {
      const label = catalog.data?.nodes.find((n) => n.type === type)?.label ?? "Automation mới";
      const d = await api<AutoDetail>("POST", "/automations", { kind, name: `Automation mới: ${label}`.slice(0, 120), ...(needManager && manager ? { tree_manager_id: manager } : {}) });
      await saveDraft(d.id, d.draft_etag, flowWithTrigger({ id: "t1", type, label: "", config: {} }));
      return d;
    },
    onSuccess: (d) => open(d, "t1"),
  });
  const fromTemplate = useMutation({
    mutationFn: (key: string) => api<AutoDetail>("POST", `/automation-templates/${key}/use`, {}),
    onSuccess: (d) => open(d),
  });
  const busy = fromTrigger.isPending || fromTemplate.isPending;
  const nodes = catalog.data?.nodes.filter((n) => n.group === "trigger") ?? [];
  return (
    <Modal title="Tạo automation" open onClose={onClose} wide>
      <div className="flex flex-col gap-4">
        {tree && (
          <div className="flex flex-wrap items-center gap-3">
            <Segmented role="radio" label="Loại automation" value={kind} onChange={(k) => { setKind(k); if (k === "tree") setTab("trigger"); }} items={[{ value: "personal", label: "Của tôi" }, { value: "tree", label: "Quản lý Deal" }]} />
            {needManager && <div className="w-64"><PersonPicker value={manager} onChange={setManager} label="Manager chủ cây" /></div>}
          </div>
        )}
        <UnderlineTabs label="Cách bắt đầu" value={tab} onChange={setTab} items={[{ value: "trigger", label: "Bắt đầu từ trigger", testid: "create-tab-trigger" }, ...(kind === "personal" ? [{ value: "template" as const, label: "Từ mẫu", testid: "create-tab-template" }] : [])]} />
        <div className={cn("max-h-[60vh] overflow-y-auto pr-1", blocked && "pointer-events-none opacity-50")} aria-disabled={blocked}>
          {tab === "trigger" ? (
            catalog.isLoading ? <Skeleton className="h-40" /> : (
              <div className="flex flex-col gap-4" data-testid="trigger-cards">
                {TRIGGER_GROUPS.map((g) => {
                  const list = nodes.filter((n) => g.match(n.type));
                  if (list.length === 0) return null;
                  return (
                    <section key={g.label} className="flex flex-col gap-2">
                      <h3 className="text-xs font-semibold text-muted-foreground">{g.label}</h3>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {list.map((n) => (
                          <button key={n.type} type="button" disabled={busy || blocked} data-testid={`create-${n.type}`} onClick={() => fromTrigger.mutate(n.type)} className="flex items-start gap-3 rounded-[12px] border border-border-soft bg-card p-3 text-left transition-colors hover:border-primary-border hover:bg-primary-soft/40 disabled:opacity-60">
                            <span aria-hidden className={cn("inline-flex size-9 shrink-0 items-center justify-center rounded-[10px]", toneOf("trigger").tile)}><NodeIcon type={n.type} group="trigger" size={18} /></span>
                            <span className="min-w-0">
                              <span className="block text-[13px] font-semibold">{n.label}</span>
                              <span className="block text-xs text-muted-foreground">{n.description.split(/(?<=[.!?])\s/)[0]}</span>
                            </span>
                          </button>
                        ))}
                      </div>
                    </section>
                  );
                })}
              </div>
            )
          ) : tpl.isLoading ? <Skeleton className="h-40" /> : (
            <div className="grid gap-2 sm:grid-cols-2" data-testid="template-cards">
              {(tpl.data ?? []).map((t) => (
                <button key={t.key} type="button" disabled={busy} data-testid={`from-${t.key}`} onClick={() => fromTemplate.mutate(t.key)} className="flex items-start gap-3 rounded-[12px] border border-border-soft bg-card p-3 text-left transition-colors hover:border-primary-border hover:bg-primary-soft/40 disabled:opacity-60">
                  <span aria-hidden className={cn("inline-flex size-9 shrink-0 items-center justify-center rounded-[10px]", toneOf("trigger").tile)}>{t.trigger_type ? <NodeIcon type={t.trigger_type} group="trigger" size={18} /> : <LayoutTemplate size={18} />}</span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold">{t.name}</span>
                    <span className="line-clamp-2 block text-xs text-muted-foreground">{t.description}</span>
                    <span className="mt-1 block text-[11px] text-faint">{t.node_count} bước</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        <ErrorText error={fromTrigger.error ?? fromTemplate.error} />
      </div>
    </Modal>
  );
}
