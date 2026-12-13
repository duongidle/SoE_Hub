import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { LayoutTemplate } from "lucide-react";
import { Button, errorMessage, PageTitle } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { AU, useTemplateList, type AutoDetail, type TemplateInfo } from "./api";
import { cn } from "@/lib/utils";
import { NodeIcon, toneOf } from "./meta";
import { AutomationNav } from "./nav";

/** A template as a card: icon, name, what it does in one sentence, the number of steps and "Dùng mẫu" (it makes a draft and opens it). */
export function TemplateCard({ t }: { t: TemplateInfo }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const use = useMutation({
    mutationFn: () => api<AutoDetail>("POST", `/automation-templates/${t.key}/use`, {}),
    onSuccess: (d) => { void qc.invalidateQueries({ queryKey: [AU, "list"] }); notify.ok("Đã tạo automation nháp từ mẫu"); void nav({ to: "/automation/$id", params: { id: d.id } }); },
    onError: (e) => notify.error(errorMessage(e)),
  });
  return (
    <li className="flex min-h-[168px] flex-col gap-2 rounded-card bg-card p-4 shadow-surface" data-testid="template-card">
      <span aria-hidden className={cn("inline-flex size-9 items-center justify-center rounded-[10px]", toneOf("trigger").tile)}>{t.trigger_type ? <NodeIcon type={t.trigger_type} group="trigger" size={18} /> : <LayoutTemplate size={18} />}</span>
      <h2 className="text-[14px] font-semibold leading-snug">{t.name}</h2>
      <p className="line-clamp-3 text-[13px] text-muted-foreground">{t.description}</p>
      <div className="mt-auto flex items-center justify-between gap-2 pt-1">
        <span className="text-xs text-muted-foreground">{t.node_count} bước</span>
        <Button variant="secondary" onClick={() => use.mutate()} loading={use.isPending} data-testid="template-use">Dùng mẫu</Button>
      </div>
    </li>
  );
}

/** "Mẫu": the library of personal templates; one click makes a draft the person fills in. */
export function TemplatesPage() {
  const q = useTemplateList();
  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Mẫu</PageTitle>
      <AutomationNav />
      {q.isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-busy="true" aria-label="Đang tải mẫu">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-[168px]" />)}</div>
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : (q.data ?? []).length === 0 ? (
        <EmptyState icon={LayoutTemplate} title="Chưa có mẫu" />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="template-list">{(q.data ?? []).map((t) => <TemplateCard key={t.key} t={t} />)}</ul>
      )}
    </div>
  );
}
