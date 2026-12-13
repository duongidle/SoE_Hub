import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Bell, Briefcase, ChevronRight, ClipboardCheck, SquareCheckBig, UserPlus, BookOpen, type LucideIcon } from "lucide-react";
import { api } from "@/lib/api";
import { SectionTitle } from "@/components/ui/v2";
import { cn } from "@/lib/utils";
import { can, useMe } from "@/lib/session";

interface Summary { total: number; groups: { category: string; count: number }[] }
interface CardDef { key: string; icon: LucideIcon; tone: string; unit: string; hint: string; categories: string[] }

const linkCls = "inline-flex h-8 items-center rounded-[9px] px-3 text-[13px] text-foreground transition-colors hover:bg-primary-soft";

/** One card per kind of work waiting; a category without a card of its own falls into "Khác". The tone is the tile colour (token of the meaning). */
const CARDS: CardDef[] = [
  { key: "deal", icon: Briefcase, tone: "bg-bad-bg text-bad", unit: "việc Deal, thanh toán", hint: "đến hạn hoặc cần bạn xử lý", categories: ["deal"] },
  { key: "form", icon: ClipboardCheck, tone: "bg-primary-soft text-primary", unit: "việc về Form", hint: "bài chờ chấm, phiếu cần nhận", categories: ["form"] },
  { key: "workhub", icon: SquareCheckBig, tone: "bg-info-bg text-info", unit: "việc ở Workhub", hint: "đến hạn hoặc chờ bạn duyệt", categories: ["workhub"] },
  { key: "onboarding", icon: UserPlus, tone: "bg-warn-bg text-warn", unit: "việc Onboarding", hint: "người mới cần theo dõi", categories: ["onboarding"] },
  { key: "library", icon: BookOpen, tone: "bg-ok-bg text-ok", unit: "bài chờ duyệt", hint: "Knowledge và AI Hub", categories: ["library"] },
];
const OWN = new Set(CARDS.flatMap((c) => c.categories));
const OTHER: CardDef = { key: "other", icon: Bell, tone: "bg-muted text-muted-foreground", unit: "việc khác", hint: "kết nối AI, dữ liệu, góp ý…", categories: [] };

/**
 * "Cần bạn xử lý" at the top of the home page (V1-S2, mockup TongQuan): a row of count cards. The numbers come from `notification.action_summary` (the open
 * notifications of the person, grouped; the same condition as the "Cần xử lý" tab), so a card only shows for work that exists for this person. A card opens
 * the tab filtered to its group; the single rows are there ("Mở Thông báo"). With nothing to do the block is not drawn.
 */
export function NeedsActionSide() {
  const me = useMe().data;
  const allowed = can(me, "notification:read");
  const q = useQuery({ queryKey: ["notifications", "action-summary"], queryFn: () => api<Summary>("GET", "/notifications/action-summary"), enabled: allowed, retry: false });
  const groups = q.data?.groups ?? [];
  if (!allowed || !q.data || q.data.total === 0) return null;
  const count = (cats: string[]) => groups.filter((g) => cats.includes(g.category)).reduce((s, g) => s + g.count, 0);
  const other = groups.filter((g) => !OWN.has(g.category));
  const cards = [...CARDS.map((c) => ({ c, n: count(c.categories), to: c.categories[0]! })), { c: OTHER, n: other.reduce((s, g) => s + g.count, 0), to: other.length === 1 ? other[0]!.category : "" }].filter((x) => x.n > 0);
  return (
    <section className="min-w-0 rounded-card bg-card p-5 shadow-surface" aria-label="Cần bạn xử lý" data-testid="home-needs-action">
      <SectionTitle count={`${q.data.total} việc`} right={<Link to="/thong-bao" search={{ tab: "action" } as never} className={linkCls} data-testid="home-action-all">Mở Thông báo</Link>}>Cần bạn xử lý</SectionTitle>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(({ c, n, to }) => (
          <Link
            key={c.key}
            to="/thong-bao"
            search={{ tab: "action", ...(to ? { category: to } : {}) } as never}
            data-testid="home-action-card"
            className="group flex min-w-0 items-center gap-3 rounded-lg border border-border-soft bg-muted/50 px-4 py-3.5 transition-colors hover:border-primary-border hover:bg-primary-soft/40"
          >
            <span className={cn("grid size-10 shrink-0 place-items-center rounded-[10px]", c.tone)}><c.icon size={18} strokeWidth={1.8} aria-hidden /></span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-1.5 truncate text-sm font-semibold text-foreground"><span className="num text-lg font-semibold">{n}</span>{c.unit}</span>
              <span className="block truncate text-xs text-muted-foreground">{c.hint}</span>
            </span>
            <ChevronRight size={16} aria-hidden className="shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
          </Link>
        ))}
      </div>
    </section>
  );
}
