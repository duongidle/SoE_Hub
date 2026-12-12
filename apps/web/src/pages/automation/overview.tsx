import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { PageTitle } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { cn } from "@/lib/utils";
import { attentionCount, auKeys, listAutomations, useAttention } from "./api";
import { AutomationNav } from "./nav";

function Stat({ label, value, to, tone, testid }: { label: string; value: ReactNode; to: string; tone?: "bad"; testid: string }) {
  return (
    <Link to={to} data-testid={testid} className="flex flex-col gap-1 rounded-card border border-border bg-card p-4 shadow-card transition-colors hover:border-primary-border">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <span className={cn("text-[28px] font-semibold leading-none tabular-nums", tone === "bad" && "text-bad")}>{value}</span>
    </Link>
  );
}

/** "Tổng quan": four numbers, each one a link to the screen that lists it. */
export function OverviewPage() {
  const list = useQuery({ queryKey: auKeys.list("all"), queryFn: () => listAutomations("all") });
  const att = useAttention();
  const err = list.error ?? att.error;
  const failed24 = list.data ? list.data.reduce((n, a) => n + a.failed_24h, 0) : null;
  const runs24 = list.data ? list.data.reduce((n, a) => n + a.runs_24h, 0) : null;
  const active = list.data ? list.data.filter((a) => a.status === "active").length : null;
  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Tổng quan</PageTitle>
      <AutomationNav />
      {err ? (
        <ErrorState error={err} onRetry={() => { void list.refetch(); void att.refetch(); }} />
      ) : list.isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-busy="true">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="overview-stats">
          <Stat testid="stat-active" label="Automation đang chạy" value={active ?? "…"} to="/automation?status=active" />
          <Stat testid="stat-runs" label="Lượt chạy 24 giờ" value={runs24 ?? "…"} to="/automation/luot-chay?range=1d" />
          <Stat testid="stat-failed" label="Lỗi 24 giờ" value={failed24 ?? "…"} to="/automation/luot-chay?range=1d&status=failed" tone={failed24 ? "bad" : undefined} />
          <Stat testid="stat-attention" label="Cần xử lý" value={att.data ? attentionCount(att.data) : "…"} to="/automation/can-xu-ly" tone={attentionCount(att.data) > 0 ? "bad" : undefined} />
        </div>
      )}
    </div>
  );
}
