// Step "Phản hồi" (design module7 7, 14; look after Google Forms): numbers on top, then the tabs Tóm tắt / Câu hỏi / Cá nhân.
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Copy, ExternalLink, Share2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/form";
import { ErrorState } from "@/components/ui/states";
import { Switch } from "@/components/ui/switch";
import { notify } from "@/components/ui/toast";
import { formatDateTime } from "@soe/shared";
import { api } from "@/lib/api";
import { getTable } from "@/lib/datahub/api";
import { useUrlState } from "@/lib/use-url-state";
import type { FormDetail } from "./model";
import { fmtNum, UnderTabs, type Summary } from "./responses-parts";
import { PersonTab } from "./responses-person";
import { QuestionTab } from "./responses-question";
import { SummaryTab } from "./responses-summary";

const STATE_LABEL: Record<string, string> = { open: "Đang nhận", paused: "Tạm dừng", closed: "Đã đóng", draft: "Nháp", not_started: "Chưa tới giờ mở" };
const VIEWS = { muc: "tom-tat", cau: "1" };
type View = "tom-tat" | "cau-hoi" | "ca-nhan";

const Stat = ({ label, children, sub, testid }: { label: React.ReactNode; children: React.ReactNode; sub?: React.ReactNode; testid?: string }) => (
  <div className="min-w-0 rounded-xl border border-border-soft bg-muted/40 px-3 py-2 sm:px-4 sm:py-3" data-testid={testid}>
    <span className="text-xs font-medium text-muted-foreground">{label}</span>
    <div className="mt-0.5 text-lg font-semibold leading-tight tabular-nums sm:text-[22px]">{children}</div>
    {sub && <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>}
  </div>
);

/** `onShare` jumps to the Share step (the editor passes it); `reload` re-reads the form after the status changed. */
export function ResponsesTab({ form, onShare, reload }: { form: FormDetail; onShare?: () => void; reload?: () => void }) {
  const [{ muc, cau }, setUrl] = useUrlState(VIEWS);
  const view = (["tom-tat", "cau-hoi", "ca-nhan"].includes(muc) ? muc : "tom-tat") as View;
  const none = form.response_count === 0;
  const sum = useQuery({ queryKey: ["form-summary", form.id, form.response_count], queryFn: () => api<Summary>("GET", `/forms/${form.id}/responses/summary`), enabled: !none });
  const table = useQuery({ queryKey: ["form-table", form.table_id], queryFn: () => getTable(form.table_id!), enabled: !!form.table_id });
  const status = useMutation({ mutationFn: (s: "open" | "paused") => api("POST", `/forms/${form.id}/status`, { status: s }), onSuccess: () => reload?.() });
  const link = `${window.location.origin}/f/${form.code}`;
  const copy = () => { void navigator.clipboard?.writeText(link).then(() => notify.ok("Đã sao chép link")); };
  const tableTo = table.data ? { to: "/datahub/bang/$tableId" as const, params: { tableId: table.data.id } } : null;
  const s = sum.data;
  const canToggle = form.published_version > 0 && (form.status === "open" || form.status === "paused");
  const qn = Number(cau) || 1;

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="rounded-card border border-border bg-card shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4 sm:px-5">
          <h2 className="text-lg font-semibold">Kết quả phản hồi</h2>
          <div className="flex flex-wrap items-center gap-3">
            {!canToggle && <Badge tone="muted">{STATE_LABEL[form.state] ?? form.state}</Badge>}
            <Switch checked={form.status === "open"} disabled={!canToggle || status.isPending} onChange={(v) => status.mutate(v ? "open" : "paused")} label="Nhận phản hồi" className="min-h-0 items-center gap-2 py-0 sm:min-h-0" testid="accept-toggle" />
            {tableTo && <Link {...tableTo} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium hover:bg-muted sm:min-h-8" data-testid="open-table"><ExternalLink size={14} aria-hidden />Mở bảng</Link>}
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2 p-4 sm:gap-3 sm:px-5">
          <Stat label="Phản hồi" testid="stat-total" sub={!!s?.today && <span className="font-medium text-ok" data-testid="stat-today">+{s.today} hôm nay</span>}>
            <span data-testid="response-count"><span className="sr-only">Tổng </span>{form.response_count}<span className="sr-only"> phản hồi</span></span>
          </Stat>
          <Stat label="Câu hỏi" testid="stat-questions">{s?.question_count ?? "—"}</Stat>
          {s?.quiz ? (
            <Stat label={<><span className="sm:hidden">Điểm TB</span><span className="hidden sm:inline">Điểm trung bình</span></>} testid="stat-avg" sub={<>{s.quiz.pass_rate !== null && <span>Đạt {fmtNum(s.quiz.pass_rate)}%</span>}{s.quiz.pending > 0 && <span className="text-warn">{s.quiz.pass_rate !== null ? " · " : ""}{s.quiz.pending} chờ chấm</span>}</>}>
              {s.quiz.avg_score === null ? "—" : <>{fmtNum(s.quiz.avg_score)}<span className="whitespace-nowrap text-xs font-medium text-muted-foreground sm:text-sm"> / {fmtNum(s.quiz.max_score ?? 0)}</span></>}
            </Stat>
          ) : (
            <Stat label={<><span className="sm:hidden">Gần nhất</span><span className="hidden sm:inline">Phản hồi gần nhất</span></>} testid="stat-last"><span className="text-xs sm:text-base">{formatDateTime(s?.last_at ?? form.last_response_at)}</span></Stat>
          )}
        </div>
        {!none && <UnderTabs value={view} onChange={(v) => setUrl({ muc: v })} items={[{ value: "tom-tat", label: "Tóm tắt" }, { value: "cau-hoi", label: "Câu hỏi" }, { value: "ca-nhan", label: "Cá nhân" }]} />}
      </div>

      {none ? (
        <div className="rounded-card border border-dashed border-border bg-card px-4 py-12 text-center" data-testid="responses-empty">
          <div aria-hidden className="mx-auto mb-3 flex size-14 items-center justify-center rounded-2xl bg-primary-soft text-primary"><Share2 size={26} /></div>
          <h3 className="text-base font-semibold">Chưa có phản hồi</h3>
          <p className="mx-auto mt-1 max-w-sm text-xs text-muted-foreground">{form.published_version === 0 ? "Xuất bản form rồi gửi link cho người cần điền, phản hồi sẽ hiện ở đây." : "Gửi link cho người cần điền, phản hồi sẽ hiện ở đây ngay khi họ nộp."}</p>
          <div className="mt-4 flex justify-center gap-2">
            <Button onClick={copy} data-testid="empty-copy-link"><Copy size={14} aria-hidden /> Sao chép link form</Button>
            {onShare && <Button variant="secondary" onClick={onShare} data-testid="empty-share">Chia sẻ</Button>}
          </div>
        </div>
      ) : sum.error ? <ErrorState error={sum.error} onRetry={() => void sum.refetch()} /> : !s ? <p className="text-xs text-muted-foreground">Đang tải…</p> : (
        <>
          {view === "tom-tat" && <SummaryTab sum={s} onOpenQuestion={(n) => setUrl({ muc: "cau-hoi", cau: String(n) })} />}
          {view === "cau-hoi" && (s.questions.length ? <QuestionTab formId={form.id} sum={s} index={qn} onIndex={(n) => setUrl({ cau: String(n) })} /> : <p className="text-xs text-muted-foreground">Form chưa có câu hỏi nối với bảng.</p>)}
          {view === "ca-nhan" && <PersonTab formId={form.id} total={s.total} questionCount={s.question_count || s.questions.length} tableId={form.table_id} hasTasks={!!form.options.tasks?.enabled} />}
        </>
      )}
    </div>
  );
}
