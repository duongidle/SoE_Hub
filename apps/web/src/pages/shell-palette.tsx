import { useNavigate } from "@tanstack/react-router";
import { CalendarCheck, ListChecks, Plus, StickyNote, Timer, type LucideIcon } from "lucide-react";
import { CommandPalette, useCommands, useSource, type PaletteItem } from "@/components/command-palette";
import { workhubSource } from "./workhub/palette";

export interface PageEntry { to: string; label: string; icon: LucideIcon; detail: string }

/**
 * The palette of the whole app (module 10 9.7), mounted once in the Shell: the pages the person may open, the Workhub source, and the commands
 * that work from any page (they go to Workhub; on Workhub itself the page registers the same commands with the real action and the shortcut keys).
 */
export function ShellPalette({ pages, workhub }: { pages: PageEntry[]; workhub: boolean }) {
  const nav = useNavigate();
  const go = (href: string) => void nav({ href });
  useSource({ id: "pages", title: "Trang", order: 20, items: () => pages.map((p): PaletteItem => ({ id: "page:" + p.to, label: p.label, detail: p.detail, icon: p.icon, href: p.to })) });
  useSource(workhub ? workhubSource : null);
  useCommands(workhub ? [
    { id: "workhub.add", label: "Thêm việc", icon: Plus, keys: false, run: () => go("/workhub?v=today&them=1") },
    { id: "workhub.today", label: "Về Hôm nay", icon: CalendarCheck, keys: false, run: () => go("/workhub") },
    { id: "workhub.inbox.process", label: "Xử lý Inbox", icon: ListChecks, keys: false, run: () => go("/workhub?v=inbox&xl=1") },
    // "workhub.focus" (the F key) is the one of the open task or the selection; this one opens the Focus screen from anywhere.
    { id: "workhub.focus.open", label: "Bắt đầu Focus", icon: Timer, keys: false, keywords: "focus pomodoro bam gio tap trung", run: () => go("/workhub?v=focus") },
    { id: "workhub.sticky", label: "Mở Sticky note", icon: StickyNote, keys: false, keywords: "sticky ghi chu dan", run: () => go("/workhub?v=sticky") },
  ] : []);
  return <CommandPalette />;
}

