import { useNavigate, useRouterState } from "@tanstack/react-router";
import { idFromPath } from "@soe/shared";
import { Banknote, CalendarCheck, ListChecks, Plus, StickyNote, Timer, type LucideIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { CommandPalette, useCommands, useSource, type PaletteItem, type PaletteSource } from "@/components/command-palette";
import { can, useMe } from "@/lib/session";
import { workhubSource } from "./workhub/palette";
import { QuickAddModal } from "./workhub/quick-add";

/** The Workhub source answers only under "Tất cả": a quick filter asks for one kind, and `home.search` already gives the tasks. */
const workhubInAll: PaletteSource = { ...workhubSource, search: (q, signal, chip) => (chip === "all" ? workhubSource.search!(q, signal, chip) : Promise.resolve([])) };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The deal on screen: a deal table page opened on one row (`/quan-ly-deal/<bảng>?row=<dòng>`). */
function useOpenDeal(): { table_id: string; row_id: string } | null {
  const loc = useRouterState({ select: (s) => s.location });
  return useMemo(() => {
    const m = /^\/quan-ly-deal\/([^/]+)$/.exec(loc.pathname);
    const row = new URLSearchParams(loc.searchStr ?? "").get("row");
    const table = m ? idFromPath(m[1]!) : "";
    const rowId = row ? idFromPath(row) : "";
    return m && UUID.test(table) && UUID.test(rowId) ? { table_id: table, row_id: rowId } : null;
  }, [loc.pathname, loc.searchStr]);
}

export interface PageEntry { to: string; label: string; icon: LucideIcon; detail: string }

/**
 * The palette of the whole app (module 10 9.7), mounted once in the Shell: the pages the person may open, the Workhub source, and the commands
 * that work from any page (they go to Workhub; on Workhub itself the page registers the same commands with the real action and the shortcut keys).
 */
export function ShellPalette({ pages, workhub }: { pages: PageEntry[]; workhub: boolean }) {
  const nav = useNavigate();
  const go = (href: string) => void nav({ href });
  useSource({ id: "pages", title: "Trang", order: 20, items: () => pages.map((p): PaletteItem => ({ id: "page:" + p.to, label: p.label, detail: p.detail, icon: p.icon, href: p.to })) });
  useSource(workhub ? workhubInAll : null);
  const me = useMe().data;
  const deal = useOpenDeal();
  const [adding, setAdding] = useState(false);
  useCommands(workhub ? [
    { id: "workhub.add", label: "Thêm việc", icon: Plus, keys: false, run: () => go("/workhub?v=today&them=1") },
    { id: "workhub.today", label: "Về Hôm nay", icon: CalendarCheck, keys: false, run: () => go("/workhub") },
    { id: "workhub.inbox.process", label: "Xử lý Inbox", icon: ListChecks, keys: false, run: () => go("/workhub?v=inbox&xl=1") },
    // "workhub.focus" (the F key) is the one of the open task or the selection; this one opens the Focus screen from anywhere.
    { id: "workhub.focus.open", label: "Bắt đầu Focus", icon: Timer, keys: false, keywords: "focus pomodoro bam gio tap trung", run: () => go("/workhub?v=focus") },
    { id: "workhub.sticky", label: "Mở Sticky note", icon: StickyNote, keys: false, keywords: "sticky ghi chu dan", run: () => go("/workhub?v=sticky") },
    ...(deal ? [{ id: "workhub.add.deal", label: "Tạo việc cho deal đang mở", detail: "Gắn sẵn deal này", icon: Plus, keys: false, keywords: "tao viec them viec deal", run: () => setAdding(true) }] : []),
  ] : []);
  // Existing screens only: the confirm-payment screen of Quản lý Deal.
  useCommands(can(me, "deal:payment:write") ? [
    { id: "deal.payment.confirm", label: "Xác nhận tiền về", detail: "Khớp khoản tiền về với đợt thanh toán", icon: Banknote, keys: false, keywords: "xac nhan tien ve thanh toan khop", run: () => go("/quan-ly-deal/thanh-toan?tab=match") },
  ] : []);
  return (
    <>
      <CommandPalette />
      {deal && me && <QuickAddModal open={adding} onClose={() => setAdding(false)} defaults={{ assigneeId: me.user.id, row: deal }} />}
    </>
  );
}

