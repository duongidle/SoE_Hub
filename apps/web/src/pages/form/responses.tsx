// Step "Phản hồi" (design module7 7, 14; V1.2-F mockup): a header card (count, figures, "Mở bảng", the tabs), then Tóm tắt / Câu hỏi / Cá nhân.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Copy, Database, Share2, Table2 } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { Button, buttonClass } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState, NoAccessState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { UnderlineTabs } from "@/components/ui/v2";
import { formatDateTime } from "@soe/shared";
import { api } from "@/lib/api";
import { getTable } from "@/lib/datahub/api";
import { useUrlState } from "@/lib/use-url-state";
import { cn } from "@/lib/utils";
import type { FormDetail } from "./model";
import { fmtNum, isNoAccess, TileSkeleton, withLevelMax, type Summary } from "./responses-parts";
import { PersonTab } from "./responses-person";
import { QuestionTab } from "./responses-question";
import { SummaryTab } from "./responses-summary";

const VIEWS = { muc: "tom-tat", cau: "1" };
type View = "tom-tat" | "cau-hoi" | "ca-nhan";
const TABS: { value: View; label: string; testid: string }[] = [
  { value: "tom-tat", label: "Tóm tắt", testid: "resp-tab-tom-tat" },
  { value: "cau-hoi", label: "Câu hỏi", testid: "resp-tab-cau-hoi" },
  { value: "ca-nhan", label: "Cá nhân", testid: "resp-tab-ca-nhan" },
];

const Dot = () => <span aria-hidden className="mx-1.5 text-faint">·</span>;

/** A figure tile of a quiz (average score, pass rate, waiting to be graded). */
function Tile({ label, testid, children, warn }: { label: string; testid: string; children: ReactNode; warn?: boolean }) {
  return (
    <div className="flex min-w-32 flex-col gap-1 rounded-xl bg-muted px-4 py-3" data-testid={testid}>
      <span className="text-xs text-muted-foreground">{label}</span>
      <b className={cn("text-xl font-semibold tabular-nums", warn && "text-warn")}>{children}</b>
    </div>
  );
}

/** `onShare` jumps to the Share step (the editor passes it). */
export function ResponsesTab({ form, onShare, onChooseTarget }: { form: FormDetail; onShare?: () => void; reload?: () => void; onChooseTarget?: () => void }) {
  const [{ muc, cau }, setUrl] = useUrlState(VIEWS);
  const view = (TABS.some((t) => t.value === muc) ? muc : "tom-tat") as View;
  const none = form.response_count === 0;
  const sum = useQuery({ queryKey: ["form-summary", form.id, form.response_count], queryFn: () => api<Summary>("GET", `/forms/${form.id}/responses/summary`), enabled: !none });
  const table = useQuery({ queryKey: ["form-table", form.table_id], queryFn: () => getTable(form.table_id!), enabled: !!form.table_id });
  const link = `${window.location.origin}/f/${form.code}`;
  const copy = () => { void navigator.clipboard?.writeText(link).then(() => notify.ok("Đã sao chép link")); };
  // the top of each rating/scale comes from the config the server counted with (published, or the draft before the first publish)
  const cfg = form.published ?? form.draft;
  const s = useMemo(() => (sum.data ? withLevelMax(sum.data, cfg) : undefined), [sum.data, cfg]);
  const qn = Number(cau) || 1;
  const last = s?.last_at ?? form.last_response_at;

  const hero = (
    <section className="overflow-hidden rounded-card bg-card shadow-surface" aria-label="Kết quả phản hồi" data-testid="resp-stats">
      <div className="flex flex-wrap items-center gap-4 px-5 py-5 sm:gap-6 sm:px-7 sm:pt-6">
        <div className="min-w-0 flex-1" data-testid="stat-total">
          <div className="flex items-baseline gap-2.5">
            <span className="text-2xl font-semibold leading-tight tabular-nums" data-testid="response-count"><span className="sr-only">Tổng </span>{form.response_count}<span className="sr-only"> phản hồi</span></span>
            <span aria-hidden className="text-base font-medium text-muted-foreground">phản hồi</span>
          </div>
          <div className="mt-2 flex flex-wrap items-center text-sm text-muted-foreground">
            {sum.isLoading ? <Skeleton className="h-3.5 w-56" /> : (
              <>
                <span data-testid="stat-questions">{s?.question_count ?? "—"} câu hỏi</span>
                {s?.today ? <><Dot /><span className="font-medium text-ok" data-testid="stat-today">+{s.today} hôm nay</span></> : null}
                {last && <><Dot /><span data-testid="stat-last">Gần nhất <span className="tabular-nums">{formatDateTime(last)}</span></span></>}
              </>
            )}
          </div>
        </div>
        {s?.quiz && (
          <div className="flex flex-wrap gap-3">
            <Tile label="Điểm trung bình" testid="stat-avg">{s.quiz.avg_score === null ? "—" : <>{fmtNum(s.quiz.avg_score)}<small className="ml-1 text-sm font-medium text-muted-foreground">/ {fmtNum(s.quiz.max_score ?? 0)}</small></>}</Tile>
            <Tile label="Tỉ lệ đạt" testid="stat-pass">{s.quiz.pass_rate === null ? "—" : `${fmtNum(s.quiz.pass_rate)}%`}</Tile>
            {s.quiz.pending > 0 && <Tile label="Chờ chấm" testid="stat-pending" warn>{s.quiz.pending}</Tile>}
          </div>
        )}
        {table.data && <Link to="/datahub/bang/$tableId" params={{ tableId: table.data.id }} className={buttonClass({ variant: "secondary", className: "self-start" })} data-testid="open-table"><Table2 size={14} aria-hidden />Mở bảng</Link>}
      </div>
      {!none && <UnderlineTabs label="Xem phản hồi" items={TABS} value={view} onChange={(v) => setUrl({ muc: v })} className="h-12 items-end justify-center gap-8 border-b-0 border-t px-4 sm:px-7 [&>button]:mb-0" />}
    </section>
  );

  let body: ReactNode;
  if (!form.table_id && none) {
    body = (
      <div className="rounded-card bg-card px-4 py-12 text-center shadow-surface" data-testid="responses-no-table">
        <div aria-hidden className="mx-auto mb-3 flex size-14 items-center justify-center rounded-2xl bg-primary-soft text-primary"><Database size={26} /></div>
        <h3 className="text-base font-semibold">Chưa có nơi lưu</h3>
        <p className="mx-auto mt-1 max-w-sm text-xs text-muted-foreground">Chọn bảng để form nhận và lưu phản hồi.</p>
        {onChooseTarget && <div className="mt-4 flex justify-center"><Button onClick={onChooseTarget} data-testid="responses-choose-target">Chọn nơi lưu</Button></div>}
      </div>
    );
  } else if (none) {
    body = (
      <div className="rounded-card bg-card px-4 py-12 text-center shadow-surface" data-testid="responses-empty">
        <div aria-hidden className="mx-auto mb-3 flex size-14 items-center justify-center rounded-2xl bg-primary-soft text-primary"><Share2 size={26} /></div>
        <h3 className="text-base font-semibold">Chưa có phản hồi</h3>
        <p className="mx-auto mt-1 max-w-sm text-xs text-muted-foreground">{form.published_version === 0 ? "Xuất bản form rồi gửi link cho người cần điền, phản hồi sẽ hiện ở đây." : "Gửi link cho người cần điền, phản hồi sẽ hiện ở đây ngay khi họ nộp."}</p>
        <div className="mt-4 flex justify-center gap-2">
          <Button onClick={copy} data-testid="empty-copy-link"><Copy size={14} aria-hidden /> Sao chép link form</Button>
          {onShare && <Button variant="secondary" onClick={onShare} data-testid="empty-share">Chia sẻ</Button>}
        </div>
      </div>
    );
  } else if (sum.error) {
    body = isNoAccess(sum.error) ? <NoAccessState hint="Chỉ chủ form xem được kết quả phản hồi." /> : <ErrorState error={sum.error} onRetry={() => void sum.refetch()} />;
  } else if (!s) {
    body = view === "tom-tat"
      ? <div className="flex flex-col gap-4"><Skeleton className="h-9 w-80 max-w-full" /><TileSkeleton /></div>
      : <div className="flex flex-col gap-4" aria-busy="true" aria-label="Đang tải"><Skeleton className="h-14 w-full rounded-card" /><Skeleton className="h-80 w-full rounded-card" /></div>;
  } else if (view === "tom-tat") {
    body = <SummaryTab sum={s} onOpenQuestion={(n) => setUrl({ muc: "cau-hoi", cau: String(n) })} />;
  } else if (view === "cau-hoi") {
    body = s.questions.length ? <QuestionTab formId={form.id} sum={s} index={qn} onIndex={(n) => setUrl({ cau: String(n) })} /> : <p className="text-xs text-muted-foreground">Form chưa có câu hỏi nối với bảng.</p>;
  } else {
    body = <PersonTab formId={form.id} total={s.total} tableId={form.table_id} hasTasks={!!form.options.tasks?.enabled} />;
  }

  return <div className="flex flex-col gap-4">{hero}{body}</div>;
}
