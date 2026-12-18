import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { LayoutTemplate } from "lucide-react";
import { Button, errorMessage, PageTitle } from "@/components/ui/form";
import { FilterCard, FilterSearch } from "@/components/ui/filter-bar";
import { LIST_HEAD_CLS } from "@/components/ui/list-parts";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useUrlState } from "@/lib/use-url-state";
import { cn } from "@/lib/utils";
import { AU, useTemplateList, type AutoDetail, type TemplateInfo } from "./api";
import { TriggerCell } from "./chain";
import { NodeIcon, toneOf } from "./meta";
import { AutomationNav } from "./nav";

/** "Dùng mẫu": makes a draft from the template and opens it. Shared by the list of templates and the tiles of "Bắt đầu nhanh từ mẫu". */
export function useUseTemplate(t: TemplateInfo) {
  const nav = useNavigate();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<AutoDetail>("POST", `/automation-templates/${t.key}/use`, {}),
    onSuccess: (d) => { void qc.invalidateQueries({ queryKey: [AU, "list"] }); notify.ok("Đã tạo automation nháp từ mẫu"); void nav({ to: "/automation/$id", params: { id: d.id } }); },
    onError: (e) => notify.error(errorMessage(e)),
  });
}

const COLS = "gap-3 grid-cols-[minmax(0,1fr)_auto] md:gap-6 md:grid-cols-[minmax(0,1fr)_220px_96px_112px]";
const NO_CHAIN = { trigger: null, steps: [] };
const fold = (v: string) => v.normalize("NFC").toLowerCase();

/** A row of the table of templates: icon, name, one line of what it does, how it starts, the number of steps and "Dùng mẫu" (the whole row does the same). */
function TemplateRow({ t }: { t: TemplateInfo }) {
  const use = useUseTemplate(t);
  const go = () => { if (!use.isPending) use.mutate(); };
  return (
    <div role="row" data-testid="template-row" onClick={go} className={cn("grid min-h-[68px] cursor-pointer items-center border-b border-border-soft px-4 py-2.5 last:border-b-0 hover:bg-primary-soft/40 md:h-[68px]", COLS)}>
      <div role="cell" className="flex min-w-0 items-center gap-3">
        <span aria-hidden className={cn("inline-flex size-9 shrink-0 items-center justify-center rounded-[10px] max-sm:hidden", toneOf("trigger").tile)}>{t.trigger_type ? <NodeIcon type={t.trigger_type} group="trigger" size={18} /> : <LayoutTemplate size={18} />}</span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="truncate text-sm font-semibold" title={t.name}>{t.name}</span>
          <span className="truncate text-xs text-muted-foreground" title={t.description}>{t.description}</span>
        </span>
      </div>
      <span role="cell" className="min-w-0 max-md:hidden"><TriggerCell type={t.trigger_type ?? undefined} chain={NO_CHAIN} /></span>
      <span role="cell" className="text-xs text-muted-foreground max-md:hidden">{t.node_count} bước</span>
      <span role="cell" className="flex justify-end">
        <Button variant="secondary" onClick={(e) => { e.stopPropagation(); go(); }} loading={use.isPending} data-testid="template-use">Dùng mẫu</Button>
      </span>
    </div>
  );
}

/** "Mẫu": the library of personal templates, laid out like the list of automations; one click makes a draft the person fills in. */
export function TemplatesPage() {
  const q = useTemplateList();
  const [url, setUrl] = useUrlState({ q: "" });
  const needle = fold(url.q.trim());
  const all = q.data ?? [];
  const shown = all.filter((t) => !needle || fold(`${t.name} ${t.description}`).includes(needle));
  return (
    <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-6 sm:gap-7">
      <PageTitle>Mẫu</PageTitle>
      <AutomationNav />
      <FilterCard>
        <FilterSearch value={url.q} onChange={(v) => setUrl({ q: v })} placeholder="Tìm mẫu" label="Tìm mẫu" />
      </FilterCard>
      {q.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true" aria-label="Đang tải mẫu">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-[64px]" />)}</div>
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : all.length === 0 ? (
        <EmptyState icon={LayoutTemplate} title="Chưa có mẫu" />
      ) : shown.length === 0 ? (
        <div className="flex items-center gap-3 rounded-card bg-card px-4 py-6 text-sm text-muted-foreground shadow-surface">Không có mẫu khớp.<Button variant="secondary" onClick={() => setUrl({ q: "" })}>Xoá lọc</Button></div>
      ) : (
        <div role="table" aria-label="Mẫu automation" data-testid="template-list" className="overflow-hidden rounded-card bg-card shadow-surface">
          <div role="row" className={cn(LIST_HEAD_CLS, COLS, "max-md:[&>:nth-child(n+2):nth-child(-n+3)]:hidden")}>
            <span role="columnheader">Mẫu</span><span role="columnheader">Kích hoạt</span><span role="columnheader">Các bước</span><span />
          </div>
          {shown.map((t) => <TemplateRow key={t.key} t={t} />)}
        </div>
      )}
    </div>
  );
}
