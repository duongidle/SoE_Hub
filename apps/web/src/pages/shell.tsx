import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { SaveStatus } from "@/components/ui/save-status";
import { ThemeDecor } from "@/assets/themes/theme-decor";
import { Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import * as Dialog from "@radix-ui/react-dialog";
import { Keyboard, ArrowRightLeft, Bell, Bot, ClipboardCheck, Gauge, HeartPulse, Inbox, LayoutTemplate, MessageSquare, Network, Plug, ScrollText, Share2, ShieldPlus, Search, Ellipsis, Book, Briefcase, CalendarDays, SquareCheckBig, ChevronLeft, Database, FileText, FolderInput, House, LogOut, Menu, Settings, Workflow, Gamepad2, Sparkles, UserPlus, UserRound, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { Brand, BrandMark, BRAND_NAME } from "@/components/brand";
import { Button, iconButtonClass } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import { PageChromeContext, type LeafChip } from "@/lib/page-chrome";
import { api } from "@/lib/api";
import { nextPath } from "@/lib/next-path";
import { disablePush } from "@/lib/push";
import { ThemeSync } from "@/lib/appearance-sync";
import { Palette } from "lucide-react";
import { can, useLiveUpdates, useMe } from "@/lib/session";
import { dateLine, greetingFor } from "@/lib/greeting";
import { initialsOf } from "@/lib/people";
import { Avatar } from "@/components/ui/person";
import { useSearchHotkey } from "@/lib/search-hotkey";
import { HelpButton } from "./feedback/help";
import { BellButton } from "./notify/inbox";
import { SettingsLayout } from "./settings";
import { ShellPalette, type PageEntry } from "./shell-palette";
import { WorkToolsHost } from "./workhub/work-tools";
import { openPalette } from "@/components/command-palette";

const PUBLIC_PATHS = ["/dang-nhap", "/dang-ky", "/quen-mat-khau"];

type NavItem = { to: string; label: string; icon: LucideIcon; permission: string | null; dealOnly?: boolean; guestOnly?: boolean; /** Not for the Guest. */ noGuest?: boolean; onboarding?: boolean; /** Where the label breaks in the narrow icon column; none = one line. */ lines?: [string, string]; /** A count over the icon (Automation: what needs handling). */ badge?: number };

/** Menu items. A user sees an item only when the permission list returned by the API contains its permission. */
const NAV: NavItem[] = [
  { to: "/", label: "Tổng quan", icon: House, permission: null },
  { to: "/quan-ly-deal", label: "Quản lý Deal", icon: Briefcase, permission: "datahub:datahub:use", dealOnly: true },
  { to: "/workhub", label: "Workhub", icon: SquareCheckBig, permission: "workspace:task:read", noGuest: true },
  { to: "/lich", label: "Lịch", icon: CalendarDays, permission: "workspace:task:read", noGuest: true },
  { to: "/onboarding", label: "Onboarding", icon: UserPlus, permission: "onboarding:path:read", onboarding: true },
  { to: "/datahub", label: "Datahub", icon: Database, permission: "datahub:datahub:use" },
  { to: "/du-lieu-duoc-cap", label: "Dữ liệu được cấp", lines: ["Dữ liệu", "được cấp"], icon: FolderInput, permission: "datahub:datahub:use", guestOnly: true },
  { to: "/form", label: "Dynamic Form", icon: FileText, permission: "form:form:create" },
  { to: "/automation", label: "Automation", icon: Workflow, permission: "automation:automation:use", noGuest: true },
  { to: "/gamification", label: "Gamification", icon: Gamepad2, permission: "game:room:play" },
  { to: "/knowledge", label: "Knowledge", icon: Book, permission: "knowledge:article:read" },
  { to: "/ai-hub", label: "AI Hub", icon: Sparkles, permission: "aihub:skill:read" },
];

/** The pages of Cài đặt, by group (V1-G): "personal" ones are for everybody (Sơ đồ tổ chức by permission); "admin" ones are drawn locked for a person without the permission. Not in the sidebar. */
export type SettingsLink = { to: string; label: string; hint: string; permission: string | null; icon: LucideIcon; group: "personal" | "admin" };
export const SETTINGS_LINKS: SettingsLink[] = [
  { to: "/tai-khoan", icon: UserRound, label: "Tài khoản", hint: "Mật khẩu, thiết bị, Google", permission: null, group: "personal" },
  { to: "/tai-khoan/giao-dien", icon: Palette, label: "Giao diện", hint: "Chế độ sáng tối, màu nhấn, nền", permission: null, group: "personal" },
  { to: "/tai-khoan/thong-bao", icon: Bell, label: "Thông báo", hint: "Cách nhận và loại thông báo", permission: null, group: "personal" },
  { to: "/to-chuc", icon: Network, label: "Sơ đồ tổ chức", hint: "Thành viên, vai trò và sơ đồ cây", permission: "org:member:read", group: "personal" },
  { to: "/tai-khoan/token", icon: Sparkles, label: "Kết nối AI", hint: "Kết nối AI của tôi", permission: null, group: "personal" },
  { to: "/tai-khoan/phim-tat", icon: Keyboard, label: "Phím tắt", hint: "Xem và đổi phím tắt Workhub", permission: null, group: "personal" },
  { to: "/gop-y", icon: MessageSquare, label: "Góp ý của tôi", hint: "Góp ý đã gửi và phản hồi", permission: null, group: "personal" },
  { to: "/form/bai-lam", icon: ClipboardCheck, label: "Bài làm của tôi", hint: "Bài kiểm tra đã làm và đáp án", permission: null, group: "personal" },
  { to: "/quan-tri/quyen-bo-sung", icon: ShieldPlus, label: "Phân quyền bổ sung", hint: "Cấp thêm quyền cho từng người", permission: "org:permission:grant", group: "admin" },
  { to: "/cap-du-lieu", icon: Share2, label: "Cấp dữ liệu Guest", hint: "Cho Guest xem dữ liệu được chọn", permission: "guest:grant:manage", group: "admin" },
  { to: "/quan-tri/token", icon: Plug, label: "Duyệt kết nối AI", hint: "Duyệt kết nối AI và token", permission: "auth:token:approve", group: "admin" },
  { to: "/quan-tri/feedback", icon: Inbox, label: "Feedback", hint: "Góp ý của người dùng", permission: "feedback:inbox:manage", group: "admin" },
  { to: "/quan-tri/tai-khoan-he-thong", icon: Bot, label: "Tài khoản hệ thống", hint: "Tài khoản dịch vụ và key API", permission: "auth:service_account:manage", group: "admin" },
  { to: "/quan-tri/nhat-ky", icon: ScrollText, label: "Nhật ký", hint: "Nhật ký thao tác của Admin", permission: "system:audit:read", group: "admin" },
  { to: "/quan-tri/chuyen-giao", icon: ArrowRightLeft, label: "Chuyển giao", hint: "Chuyển dữ liệu của một người sang người khác", permission: "data:transfer", group: "admin" },
  { to: "/quan-tri/datahub-gioi-han", icon: Gauge, label: "Giới hạn Datahub", hint: "Giới hạn dòng, cột, dung lượng", permission: "system:setting:write", group: "admin" },
  { to: "/quan-tri/cai-dat", icon: Settings, label: "Cài đặt hệ thống", hint: "Thiết lập chung của hệ thống", permission: "system:setting:write", group: "admin" },
  { to: "/quan-tri/he-thong", icon: HeartPulse, label: "Tình trạng hệ thống", hint: "API, cơ sở dữ liệu, worker", permission: "system:setting:write", group: "admin" },
  { to: "/quan-tri/template-deal", icon: LayoutTemplate, label: "Mẫu Quản lý Deal", hint: "Mặc định của bảng Deals", permission: "system:setting:write", group: "admin" },
];

/** Pages that need a permission when opened by URL (same permissions the API checks). */
const ROUTE_PERMISSIONS: { prefix: string; permission: string }[] = [
  { prefix: "/quan-ly-deal/template", permission: "datahub:template:write" },
  { prefix: "/quan-ly-deal", permission: "datahub:datahub:use" },
  { prefix: "/du-lieu-duoc-cap", permission: "datahub:datahub:use" },
  { prefix: "/datahub", permission: "datahub:datahub:use" },
  { prefix: "/form/cham-bai", permission: "form:form:create" },
  { prefix: "/form/bai-lam", permission: "form:response:submit" },
  { prefix: "/form", permission: "form:form:create" },
  { prefix: "/onboarding", permission: "onboarding:path:read" },
  { prefix: "/gamification", permission: "game:room:play" },
  { prefix: "/automation", permission: "automation:automation:use" },
  { prefix: "/knowledge/soan", permission: "knowledge:article:post" },
  { prefix: "/knowledge", permission: "knowledge:article:read" },
  { prefix: "/ai-hub/tai-len", permission: "aihub:skill:post" },
  { prefix: "/ai-hub", permission: "aihub:skill:read" },
  { prefix: "/duyet", permission: "knowledge:article:review|aihub:skill:review" },
  { prefix: "/to-chuc", permission: "org:member:read" },
  { prefix: "/cap-du-lieu", permission: "guest:grant:manage" },
  { prefix: "/quan-tri/token", permission: "auth:token:approve" },
  { prefix: "/quan-tri/feedback", permission: "feedback:inbox:manage" },
  { prefix: "/quan-tri/quyen-bo-sung", permission: "org:permission:grant" },
  { prefix: "/quan-tri/tai-khoan-he-thong", permission: "auth:service_account:manage" },
  { prefix: "/quan-tri/nhat-ky", permission: "system:audit:read" },
  { prefix: "/quan-tri/chuyen-giao", permission: "data:transfer" },
  { prefix: "/quan-tri/datahub-gioi-han", permission: "system:setting:write" },
  { prefix: "/quan-tri/cai-dat", permission: "system:setting:write" },
  { prefix: "/quan-tri/he-thong", permission: "system:setting:write" },
  { prefix: "/quan-tri/template-deal", permission: "system:setting:write" },
];

/** "a|b" means any one of the permissions. */
export const canAny = (me: Parameters<typeof can>[0], permission: string) => permission.split("|").some((p) => can(me, p));
const isPublic = (path: string) => PUBLIC_PATHS.includes(path);
const isPlayPath = (path: string) => path === "/play" || path.startsWith("/play/");
const requiredPermission = (path: string) => ROUTE_PERMISSIONS.find((r) => path === r.prefix || path.startsWith(`${r.prefix}/`))?.permission ?? null;

/** The settings entry a path belongs to (longest match), or null. `/tai-khoan/*` (tokens, notification settings) belongs to Cài đặt too. */
export function settingsLinkFor(path: string) {
  const hit = SETTINGS_LINKS.filter((s) => path === s.to || path.startsWith(`${s.to}/`)).sort((x, y) => y.to.length - x.to.length)[0];
  return hit ?? null;
}
export const isSettingsPath = (path: string) => path === "/cai-dat" || settingsLinkFor(path) !== null;

/** The review queue lives inside Knowledge and AI Hub: `/duyet?kind=article|skill` (no kind: Knowledge). */
const reviewKind = () => new URLSearchParams(window.location.search).get("kind") === "skill" ? "skill" : "article";

/** Breadcrumb from the path: the menu item it belongs to (longest prefix), under "Cài đặt" for settings pages. */
type Crumb = { label: string; to?: string };
function crumbs(path: string): Crumb[] {
  if (path === "/cai-dat") return [{ label: "Cài đặt" }];
  if (path === "/duyet") return reviewKind() === "skill" ? [{ label: "AI Hub", to: "/ai-hub" }, { label: "Duyệt skill" }] : [{ label: "Knowledge", to: "/knowledge" }, { label: "Duyệt bài" }];
  if (path.startsWith("/knowledge/soan")) return [{ label: "Knowledge", to: "/knowledge" }, { label: "Bài viết của tôi", to: "/knowledge/cua-toi" }];
  const setting = settingsLinkFor(path);
  if (setting) return [{ label: "Cài đặt", to: "/cai-dat" }, { label: setting.label, to: setting.to }];
  const item = NAV.filter((n) => (n.to === "/" ? path === "/" : path === n.to || path.startsWith(`${n.to}/`))).sort((x, y) => y.to.length - x.to.length)[0];
  if (item) return [{ label: item.label, to: item.to }];
  // The shared-dashboard list moved into the home page (its first tab); the route stays for old links.
  if (path === "/dashboard" || path.startsWith("/dashboard/")) return [{ label: "Tổng quan", to: "/" }, { label: "Dashboard được chia sẻ" }];
  if (path.startsWith("/thong-bao")) return [{ label: "Thông báo", to: "/thong-bao" }];
  return [{ label: BRAND_NAME, to: "/" }];
}

/** Pages whose parent is already in the left bar of the page (Quản lý Deal dashboards and tables): no "back" button. Thanh toán và com and Chốt kỳ are sibling tabs of the module (V1.2-U13), Mẫu is deep. */
const NO_BACK_RE = /^\/quan-ly-deal(?!\/template(?:\/|$))|^\/automation(?:\/(?:tong-quan|luot-chay|can-xu-ly|mau))?$/;
const NO_BACK = NO_BACK_RE;
/** Module roots whose sub bar tabs already name the page: the top bar shows no title. */
const NO_TITLE = new Set(["Automation", "Workhub", "Lịch", "Knowledge", "AI Hub", "Tổng quan"]);

const linkBase = "relative flex min-h-[35px] items-center gap-2 rounded-[9px] px-3 text-[13px] font-medium text-muted-foreground transition-colors duration-[130ms] hover:bg-primary-soft hover:text-foreground";
const linkActive = "[&.active]:bg-primary-soft [&.active]:font-medium [&.active]:text-primary [&.active]:before:absolute [&.active]:before:-left-2 [&.active]:before:top-2 [&.active]:before:bottom-2 [&.active]:before:w-[3px] [&.active]:before:rounded-full [&.active]:before:bg-primary [&.active]:before:content-['']";
// Icon column (12H-43): icon in a 44px circle, label under it; the circle carries the hover and active fill.
const railBase = "group mx-auto flex w-16 flex-col items-center gap-[3px] py-[7px] text-[10px] font-medium leading-[1.2] text-muted-foreground transition-colors duration-[130ms] hover:text-foreground";
const railDisc = "flex h-7 w-10 items-center justify-center rounded-full transition-colors duration-[130ms] group-hover:bg-primary-soft group-[.active]:bg-primary-soft";
const railIconOnly = "mx-auto flex h-7 w-10 items-center justify-center rounded-full text-muted-foreground transition-colors duration-[130ms] hover:bg-primary-soft hover:text-foreground [&.active]:bg-primary-soft [&.active]:text-primary-hover";
const railActive = "[&.active]:font-semibold [&.active]:text-primary-hover [&.active]:hover:text-primary-hover";

/** The menu list: "rail" is the icon column of a wide screen, "list" the horizontal list of the phone drawer. */
function SideNav({ items, variant, label, onLogout, settingsActive, onNavigate, forceActive }: { items: NavItem[]; variant: "rail" | "list"; label: string; onLogout?: () => void; settingsActive?: boolean; onNavigate?: () => void; forceActive?: string | null }) {
  const rail = variant === "rail";
  const entry = (Icon: LucideIcon, text: string, iconOnly = false, lines?: [string, string], badge?: number) =>
    rail && iconOnly ? (
      <Icon size={19} aria-hidden className="shrink-0" />
    ) : rail ? (
      <>
        <span className={cn(railDisc, "relative")}>
          <Icon size={19} aria-hidden className="shrink-0" />
          {!!badge && <span data-testid="nav-badge" aria-label={`${badge} việc cần xử lý`} className="absolute -right-1 -top-1 min-w-4 rounded-full bg-bad-dot px-1 text-center text-[10px] font-semibold leading-4 text-white">{badge > 99 ? "99+" : badge}</span>}
        </span>
        <span className="max-w-[68px] text-center">
          {lines ? (
            <>
              <span className="block">{lines[0]}</span> <span className="block">{lines[1]}</span>
            </>
          ) : (
            text
          )}
        </span>
      </>
    ) : (
      <>
        <Icon size={16} aria-hidden className="shrink-0" />
        <span className="truncate">{text}</span>
        {!!badge && <Badge tone="bad" className="ml-auto" data-testid="nav-badge">{badge > 99 ? "99+" : badge}</Badge>}
      </>
    );
  const cls = (...x: Parameters<typeof cn>) => cn(rail ? [railBase, railActive] : [linkBase, linkActive], ...x);
  const clsIcon = (...x: Parameters<typeof cn>) => (rail ? cn(railIconOnly, ...x) : cls(...x));
  return (
    <nav aria-label={label} className={cn("flex min-h-0 flex-1 flex-col", rail ? "px-0 pb-3" : "px-2 pb-3")}>
      <div className={cn("contain-scroll-y no-scrollbar flex flex-1 flex-col overflow-y-auto", rail ? "gap-1 px-1" : "gap-1.5")}>
        {items.map((n) => (
          <Link key={n.to} to={n.to} onClick={onNavigate} activeOptions={{ exact: n.to === "/" || (!!settingsActive && n.to === "/form") }} className={cls(n.to === forceActive && "active")}>
            {entry(n.icon, n.label, false, n.lines, n.badge)}
          </Link>
        ))}
      </div>
      <div className={cn("mt-2 flex flex-col", rail ? "gap-1" : "gap-1.5 border-t border-border-soft pt-2")}>
        <Link to="/cai-dat" onClick={onNavigate} aria-label={rail ? "Cài đặt" : undefined} title={rail ? "Cài đặt" : undefined} className={clsIcon(settingsActive && "active")}>
          {entry(Settings, "Cài đặt", true)}
        </Link>
        {onLogout && (
          <button type="button" onClick={onLogout} aria-label="Đăng xuất" title={rail ? "Đăng xuất" : undefined} className={clsIcon("cursor-pointer")}>
            {entry(LogOut, "Đăng xuất", true)}
          </button>
        )}
      </div>
    </nav>
  );
}

export function Shell() {
  const location = useRouterState({ select: (s) => s.location });
  const path = location.pathname;
  // During a navigation the router still renders the previous page for a moment. Gate on the page actually shown,
  // so a protected page never mounts (and fetches) for someone who may not see it.
  const shown = useRouterState({ select: (s) => s.resolvedLocation?.pathname ?? s.location.pathname });
  const nav = useNavigate();
  const qc = useQueryClient();
  const meQ = useMe();
  const me = meQ.data;
  const [closing, setClosing] = useState(false);
  // "Onboarding" shows for people who may create plans, and for anyone who has a plan (as the person or as a follower).
  const onb = useQuery({
    queryKey: ["onb", "nav"],
    enabled: !!me && !closing && canAny(me, "onboarding:path:read") && !can(me, "onboarding:path:create"),
        // Both requests leave together: a logout in between must not let the second one go out with a dead session (a stray 401).
    queryFn: async () => (await Promise.all([api<unknown[]>("GET", "/onboarding/plans?scope=mine"), api<unknown[]>("GET", "/onboarding/plans?scope=following")])).reduce((n, l) => n + l.length, 0),
  });
  // The count on "Automation": failed runs not yet handled plus paused automations (the same query and key as the "Cần xử lý" page, so one cache serves both).
  const attn = useQuery({
    queryKey: ["automation", "attention"],
    enabled: !!me && !closing && canAny(me, "automation:automation:use") && !me.user.roles.includes("guest"),
    staleTime: 60_000,
    queryFn: () => api<{ groups: unknown[]; paused: unknown[] }>("GET", "/automation-attention?limit=200"),
  });
  const attnCount = attn.data ? attn.data.groups.length + attn.data.paused.length : 0;
  // The narrow-screen menu closes by itself when the page changes: it is "open" only for the path it was opened on.
  const [openPath, setOpenPath] = useState<string | null>(null);
  const open = openPath === path;
  // Page-owned parts of the top bar: the last breadcrumb and the slot for the page's action buttons.
  const [leaf, setLeafName] = useState<string | null>(null);
  const [leafRename, setLeafRename] = useState<((name: string) => void) | null>(null);
  const setLeaf = useCallback((name: string | null, rename?: (name: string) => void) => { setLeafName(name); setLeafRename(() => rename ?? null); }, []);
  const [leafChip, setChip] = useState<LeafChip | null>(null);
  const [actionsEl, setActionsEl] = useState<HTMLElement | null>(null);
  const [actionCount, setActionCount] = useState(0);
  const [tabsEl, setTabsEl] = useState<HTMLElement | null>(null);
  const [tabCount, setTabCount] = useState(0);
  const [stripEl, setStripEl] = useState<HTMLElement | null>(null);
  const [stripCount, setStripCount] = useState(0);
  const [actionsOpenPath, setActionsOpenPath] = useState<string | null>(null);
  const actionsOpen = actionsOpenPath === path;
  // The actions are portalled in by the page, so React does not bubble their clicks to the panel: listen on the DOM node.
  useEffect(() => {
    if (!actionsEl) return;
    const close = (e: MouseEvent) => { if ((e.target as HTMLElement).closest("button, a")) setActionsOpenPath(null); };
    actionsEl.addEventListener("click", close);
    return () => actionsEl.removeEventListener("click", close);
  }, [actionsEl]);
  const chrome = useMemo(() => ({ setLeaf, setChip, addActions: (d: number) => setActionCount((c) => c + d), actionsEl, addTabs: (d: number) => setTabCount((c) => c + d), tabsEl, addStrip: (d: number) => setStripCount((c) => c + d), stripEl }), [actionsEl, tabsEl, stripEl, setLeaf]);
  // While the session is being closed the signed-in screens leave first, so no page, focus refetch or live stream goes out with the dying session (stray 401).
  useLiveUpdates(!!me && !closing);
  useSearchHotkey();

  useEffect(() => {
    if (meQ.isLoading || path.startsWith("/f/") || isPlayPath(path)) return;
    if (!me) {
      if (!isPublic(path)) void nav({ href: `/dang-nhap?next=${encodeURIComponent(path + location.searchStr)}`, replace: true });
    } else if (me.must_set_password) {
      if (path !== "/dat-mat-khau") void nav({ to: "/dat-mat-khau", replace: true });
    } else if (isPublic(path) || path === "/dat-mat-khau") {
      // Signed in on the login page: go where the login asked (`next`); the login form does the same, whichever runs first must agree.
      void nav({ href: nextPath(), replace: true });
    }
  }, [me, meQ.isLoading, path, location.searchStr, nav]);

  // The page of a person filling a form stands alone, with or without a login.
  if (path.startsWith("/f/") && shown.startsWith("/f/")) return <div className="min-h-dvh"><Outlet /></div>;
  // The phone of a player (/play) stands alone too: no frame of the app, open to people who are not signed in and to Guests (design module14 14.2).
  if (isPlayPath(path) && isPlayPath(shown)) return <Outlet />;
  if (meQ.isLoading) return <p className="p-6 text-sm text-muted-foreground">Đang tải...</p>;
  if (meQ.error) return <p className="p-6 text-sm text-bad" role="alert">Không kết nối được máy chủ. Tải lại trang sau ít phút.</p>;

  // Signed out: only the public pages render. Everything else waits for the redirect above.
  if (!me || closing) {
    return <div className="min-h-dvh px-4 py-6">{!closing && isPublic(path) && isPublic(shown) ? <Outlet /> : null}</div>;
  }
  if (me.must_set_password) {
    return <div className="min-h-dvh px-4 py-6">{path === "/dat-mat-khau" && shown === "/dat-mat-khau" ? <Outlet /> : null}</div>;
  }

  // "Quản lý Deal" is for people who have the datahub (Manager, Leader, User); Admin and Guest have none (Module 4 mục 1.1).
  const hasDeal = me.user.roles.some((r) => ["manager", "leader", "user"].includes(r));
  const items = NAV.filter((n) => (!n.permission || canAny(me, n.permission)) && (!n.dealOnly || hasDeal) && (!n.guestOnly || me.user.roles.includes("guest")) && (!n.noGuest || !me.user.roles.includes("guest")) && (!n.onboarding || can(me, "onboarding:path:create") || (onb.data ?? 0) > 0)).map((n) => (n.to === "/automation" && attnCount > 0 ? { ...n, badge: attnCount } : n));
  const pages: PageEntry[] = [
    ...items.map((n) => ({ to: n.to, label: n.label, icon: n.icon, detail: "Trang" })),
    { to: "/cai-dat", label: "Cài đặt", icon: Settings, detail: "Trang" },
    ...SETTINGS_LINKS.filter((s) => !s.permission || canAny(me, s.permission)).map((s) => ({ to: s.to, label: s.label, icon: s.icon, detail: "Cài đặt" })),
  ];
  const needed = requiredPermission(shown);
  const denied = needed !== null && !canAny(me, needed);
  const logout = async () => {
    flushSync(() => setClosing(true));
    try {
      await qc.cancelQueries();
      // This device stops getting pushes for the person who signs out (module6 8). A failure here must not block the sign-out: the server drops a dead endpoint on its first failed push.
      await disablePush().catch(() => undefined);
      await api("POST", "/auth/logout");
    } finally {
      // Hide the signed-in pages first, then drop their cached data, so no page refetches with a dead session.
      qc.setQueryData(["me"], null);
      await nav({ to: "/dang-nhap", replace: true });
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
      setClosing(false);
    }
  };

  // An open table fills the window (the grid scrolls inside it); other pages are a centered column that scrolls.
  // The pages with the left bar of tables and dashboards (a datahub, Quản lý Deal) run edge to edge: the bar has its own padding.
  const sideBar = shown === "/knowledge" || /^\/ai-hub(\/(?!cua-toi$)[^/]+(\/[^/]+)?)?$/.test(shown) || (shown.startsWith("/datahub/") && shown !== "/datahub/thung-rac") || /^\/quan-ly-deal(\/(?!template|thanh-toan|chot-ky)[^/]+)?$/.test(shown);
  const wide = shown === "/knowledge" || /^\/ai-hub(\/(?!cua-toi$)[^/]+(\/[^/]+)?)?$/.test(shown) || (shown.startsWith("/workhub") || shown === "/lich") || shown.startsWith("/datahub/") || shown.startsWith("/du-lieu-duoc-cap/") || /^\/quan-ly-deal(?!\/(?:chot-ky)(?:\/|$))/.test(shown) || /^\/automation\/(?!(?:tong-quan|can-xu-ly|mau|ket-noi)$)[^/]+$|^\/automation\/luot-chay\/[^/]+$/.test(shown);
  // The form editor fills the window on a wide screen (outline and properties stay put, only the sheet scrolls); on a narrow one the page scrolls.
  const settingsPage = isSettingsPath(shown);
  const formEdit = /^\/form\/[^/]+$/.test(shown) && shown !== "/form/cham-bai" && shown !== "/form/bai-lam";
  const baseTrail = crumbs(shown);
  const reviewActive = shown === "/duyet" ? (reviewKind() === "skill" ? "/ai-hub" : "/knowledge") : null;
  // A name the menu does not know (datahub, form...) ends the breadcrumb; settings pages already carry their label.
  const trail = !leaf || isSettingsPath(shown) || baseTrail.some((t) => t.label === leaf) ? baseTrail : baseTrail[0]?.label === BRAND_NAME ? [{ label: leaf }] : [...baseTrail, { label: leaf }];
  // Top bar (V1-U19): only the open object's name; a deep page gets "‹ parent" in front; a module root whose sub bar already names it shows nothing.
  const last = trail[trail.length - 1];
  const parent = trail.length > 1 ? trail[trail.length - 2] : null;
  const back = parent?.to && !isSettingsPath(shown) && !NO_BACK.test(shown) ? { label: parent.label, to: parent.to } : null;
  const title = !last || (trail.length === 1 && NO_TITLE.has(last.label)) ? null : last;
  const initials = initialsOf(me.user.full_name);
  return (
    <div className="h-dvh">
      <ThemeSync />
      <ShellPalette pages={pages} workhub={can(me, "workspace:task:read") && !me.user.roles.includes("guest")} />
      {can(me, "workspace:task:read") && !me.user.roles.includes("guest") && <WorkToolsHost />}
      <a href="#noi-dung" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-[80] focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:shadow-md">
        Bỏ qua, tới nội dung
      </a>
      <div className="flex h-full overflow-hidden bg-card">
        <aside className="hidden w-[80px] shrink-0 flex-col border-r border-border-soft bg-card lg:flex">
          <div className="flex shrink-0 items-center justify-center pb-2.5 pt-3">
            <Link to="/" aria-label="SoE HUB, về Tổng quan">
              <BrandMark className="size-[34px]" />
            </Link>
          </div>
          <SideNav items={items} variant="rail" label="Menu chính" onLogout={logout} settingsActive={isSettingsPath(shown)} forceActive={reviewActive} />
        </aside>

        <Dialog.Root open={open} onOpenChange={(o) => setOpenPath(o ? path : null)}>
          <Dialog.Portal>
            <Dialog.Overlay className="overlay-fade fixed inset-0 z-50 bg-overlay backdrop-blur-[2px] lg:hidden" />
            <Dialog.Content aria-describedby={undefined} className="drawer-panel fixed inset-y-0 left-0 z-50 flex w-[260px] max-w-[85vw] flex-col bg-sidebar shadow-lg lg:hidden" style={{ animationName: "drawer-in-left" }}>
              <Dialog.Title className="sr-only">Menu</Dialog.Title>
              <div className="flex h-14 shrink-0 items-center px-3">
                <Link to="/" aria-label="SoE HUB, về Tổng quan">
                  <Brand />
                </Link>
              </div>
              {/* A tap on the link of the page already open changes no path, so the menu is closed by the tap itself. */}
              <SideNav items={items} variant="list" label="Menu điện thoại" settingsActive={isSettingsPath(shown)} forceActive={reviewActive} onNavigate={() => setOpenPath(null)} />
            </Dialog.Content>
          </Dialog.Portal>

          <div className="relative isolate flex min-w-0 flex-1 flex-col bg-workspace">
            <ThemeDecor />
            <header className="z-20 flex h-12 shrink-0 items-center gap-2 border-b border-border-soft bg-card px-4 lg:pl-6 lg:pr-5">
              <Dialog.Trigger asChild>
                <Button variant="ghost" className="shrink-0 !px-2 lg:hidden" aria-label="Mở menu" aria-expanded={open}>
                  <Menu size={20} aria-hidden />
                </Button>
              </Dialog.Trigger>
              {shown === "/" ? (
                <p data-testid="home-greeting" className="flex min-w-0 items-baseline gap-1.5 text-[14px]">
                  <span className="flex min-w-0 items-baseline text-[14px] font-semibold leading-[21px] text-foreground">{(() => {
                    const gr = greetingFor(new Date(), me?.user.id ?? "");
                    return (
                      <>
                        <span className="min-w-0 sm:shrink-0">{gr.text}</span>
                        <span className="hidden min-w-0 sm:flex"><span className="shrink-0">,&nbsp;</span><span className="truncate">{me?.user.full_name}</span></span>
                        <span className="shrink-0">{gr.mark}</span>
                      </>
                    );
                  })()}</span>
                  <span className="ml-1 hidden shrink-0 text-[13px] leading-[21px] text-faint sm:inline">{dateLine(new Date())}</span>
                </p>
              ) : (
              <>
                {back && (
                  <Link to={back.to} data-testid="crumb-back" title={`Về ${back.label}`} aria-label={`Về ${back.label}`} className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary">
                    <ChevronLeft size={18} aria-hidden className="shrink-0" />
                  </Link>
                )}
                {/* A page with tabs shows them here instead of its title (SubBarTabs portals into this slot). */}
                <div ref={setTabsEl} data-testid="top-tabs" className={cn("no-scrollbar flex min-w-0 items-stretch self-stretch overflow-x-auto", tabCount > 0 && "flex-1")} />
                {title && tabCount === 0 && (
              <nav aria-label="Vị trí" className="flex min-w-0 items-center text-[14px]">
                <span className="flex min-w-0 items-center">
                  {leafRename && title.label === leaf ? <RenameCrumb name={title.label} onSave={leafRename} /> : <span title={title.label} className="truncate font-semibold text-foreground" aria-current="page">{title.label}</span>}
                </span>
              </nav>
                )}
              </>
              )}
              {leafChip && <Badge tone={leafChip.tone} className="ml-1 shrink-0 whitespace-nowrap max-sm:hidden" data-testid="leaf-chip">{leafChip.label}</Badge>}
              <SaveStatus className="ml-1" />
              <div className="ml-auto flex shrink-0 items-center gap-1">
                {actionCount > 0 && (
                  <Button variant="ghost" className="shrink-0 !px-2 sm:hidden" aria-label="Thao tác của trang" aria-expanded={actionsOpen} onClick={() => setActionsOpenPath(actionsOpen ? null : path)}>
                    <Ellipsis size={20} aria-hidden />
                  </Button>
                )}
                {/* Wide: a row before the bell. Narrow: a panel under the bar, opened by the "..." button (a click on a button inside closes it). */}
                <div
                  id="topbar-actions"
                  ref={setActionsEl}
                  className={cn(
                    "items-center gap-2 sm:flex sm:shrink-0 sm:[&_a]:whitespace-nowrap sm:[&_button]:whitespace-nowrap",
                    actionsOpen ? "fixed inset-x-2 top-14 z-30 flex flex-col items-stretch rounded-card border border-border bg-card p-2 shadow-lg sm:static sm:flex-row sm:items-center sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none" : "hidden",
                  )}
                />
                {actionCount > 0 && <span aria-hidden className="mx-1.5 hidden h-5 w-px shrink-0 bg-border-soft sm:block" />}
                <button type="button" className={iconButtonClass} aria-label="Tìm và chạy lệnh" title="Tìm và chạy lệnh (Ctrl+K)" onClick={openPalette} data-testid="palette-btn">
                  <Search size={16} aria-hidden />
                </button>
                <span className={cn(tabCount > 0 ? "hidden sm:contents" : "contents")}><HelpButton /></span>
                <BellButton me={me} />
                <Link to="/tai-khoan" className="ml-1.5 inline-flex min-h-[30px] items-center gap-2 rounded-lg px-1 text-[13px] hover:bg-primary-soft" aria-label="Tài khoản của tôi">
                  {initials ? (
                    <Avatar name={me.user.full_name} id={me.user.id} className="size-[26px] text-[9px] font-semibold text-primary-hover" />
                  ) : (
                    <span aria-hidden className="inline-flex size-[26px] items-center justify-center rounded-full bg-primary-soft text-primary-hover"><UserRound size={14} /></span>
                  )}
                  <span className="hidden max-w-32 truncate sm:inline">{me.user.full_name}</span>
                </Link>
                <Button variant="ghost" onClick={logout} aria-label="Đăng xuất" className={cn("!px-2 lg:hidden", tabCount > 0 && "max-sm:hidden")}>
                  <LogOut size={18} aria-hidden />
                </Button>
              </div>
            </header>
            {/* The filter strip of a list page (V1-U22): FilterCard portals into it; it stays while the page scrolls. */}
            <div ref={setStripEl} data-testid="filter-strip" className={cn("no-scrollbar relative z-10 h-12 shrink-0 items-center gap-3 overflow-x-auto border-b border-border-soft bg-card px-4 sm:px-6", stripCount > 0 ? "flex" : "hidden")} />
            <div data-scroll-restoration-id="shell-main" className={cn("contain-scroll-y flex min-h-0 flex-1 flex-col", wide ? "overflow-hidden" : settingsPage ? "overflow-y-auto md:overflow-hidden" : formEdit ? "overflow-y-auto lg:overflow-hidden" : "overflow-y-auto")}>
              <PageChromeContext.Provider value={chrome}><main id="noi-dung" tabIndex={-1} className={wide ? ((shown.startsWith("/workhub") || shown === "/lich") || sideBar ? "flex min-h-0 w-full flex-1 flex-col" : "flex min-h-0 w-full flex-1 flex-col px-4 py-4 sm:px-6") : settingsPage ? "flex w-full flex-col px-4 py-6 sm:px-8 md:min-h-0 md:flex-1 md:p-0" : formEdit ? "flex w-full flex-col px-4 py-4 sm:px-6 lg:min-h-0 lg:flex-1" : shown === "/knowledge" ? "flex w-full flex-1 flex-col" : shown.startsWith("/knowledge/soan") ? "w-full px-4 py-4 sm:px-6" : shown === "/" ? "w-full px-4 py-5 sm:px-6" : "w-full px-4 py-6 sm:px-6"}>{denied ? <Forbidden /> : isSettingsPath(shown) ? <SettingsLayout me={me} path={shown}><Outlet /></SettingsLayout> : <Outlet />}</main></PageChromeContext.Provider>
            </div>
          </div>
        </Dialog.Root>
      </div>
    </div>
  );
}

export function Forbidden() {
  return (
    <div className="mx-auto mt-10 max-w-md text-center" role="alert">
      <h1 className="text-xl font-semibold">Không có quyền</h1>
      <p className="mt-2 text-sm text-muted-foreground">Tài khoản của bạn không được mở trang này. Nếu cần, liên hệ quản lý hoặc Admin.</p>
      <Link to="/" className="mt-4 inline-block text-sm text-primary underline">
        Về trang chủ
      </Link>
    </div>
  );
}

/** The last crumb when the page lets the person rename it: a click turns it into a box; Enter or leaving the box saves, Esc cancels. */
function RenameCrumb({ name, onSave }: { name: string; onSave: (name: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(name);
  const done = (save: boolean) => {
    setEditing(false);
    const next = text.trim();
    if (save && next && next !== name) onSave(next);
    else setText(name);
  };
  if (!editing) return <button type="button" data-testid="crumb-rename" title="Bấm để đổi tên" onClick={() => { setText(name); setEditing(true); }} className="min-w-0 truncate rounded-md px-1 font-semibold text-foreground hover:bg-muted" aria-current="page">{name}</button>;
  return <input autoFocus value={text} maxLength={120} aria-label="Tên automation" data-testid="crumb-rename-input" onChange={(e) => setText(e.target.value)} onBlur={() => done(true)} onKeyDown={(e) => { if (e.key === "Enter") done(true); if (e.key === "Escape") done(false); }} className="h-7 min-w-0 max-w-md flex-1 rounded-md border border-primary bg-card px-2 text-[14px] font-semibold outline-none" />;
}
