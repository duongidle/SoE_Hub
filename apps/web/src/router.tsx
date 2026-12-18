import { createRootRoute, createRoute, createRouter, lazyRouteComponent, Navigate, redirect, useNavigate, useRouterState } from "@tanstack/react-router";
import { idFromPath, idToPath, isUuid } from "@soe/shared";
import { AuditLogPage, DealDefaultsPage, DatahubLimitsPage, ServiceAccountsPage, SettingsPage, TokenApprovalPage, TransferPage } from "@/pages/admin";
import { AccountPage, TokensPage } from "@/pages/account";
import { AnnouncementsDialog } from "@/pages/notify/announcements";
import { NotificationsPage } from "@/pages/notify/inbox";
import { NotificationSettingsPage } from "@/pages/notify/settings";
import { AppearancePage } from "@/pages/appearance";
import { ShortcutsPage } from "@/pages/shortcuts";
import { CodeFlowPage, LoginPage, SetPasswordPage } from "@/pages/auth";
import { SharedDashboardPage, SharedDashboardsPage } from "@/pages/dashboard/shared";
import { GuestGrantsPage } from "@/pages/guest";
import { GuestDataPage, GuestTablePage } from "@/pages/guest-data";
import { Home } from "@/pages/home";
import { OrgPage } from "@/pages/org";
import { ExtraPermissionsPage } from "@/pages/permissions-extra";
import { FeedbackInboxPage, MyFeedbackPage } from "@/pages/feedback/lists";
import { SettingsHubPage } from "@/pages/settings";
import { Shell } from "@/pages/shell";
import { TestBanner } from "@/components/test-banner";
import { SystemPage } from "@/pages/system";

// The Shell gates every route by login and by permission (see pages/shell.tsx).
const rootRoute = createRootRoute({
  component: () => (
    <>
      <TestBanner />
      <Shell />
    </>
  ),
  notFoundComponent: () => <p className="text-muted-foreground">Không tìm thấy trang này.</p>,
});
/**
 * Short links (12H-78): an id in the address is the 22-character code of the UUID, but the route params the pages read stay UUIDs
 * (`parse` on the way in, `stringify` on the way out, so `<Link params={{ id: uuid }}>` writes the short address). An old address with the
 * UUID still opens and is replaced by the short one (`canonical`).
 */
const shortParams = <K extends string>(...names: K[]) => ({
  parse: (p: Record<string, string>) => Object.fromEntries(names.map((n) => [n, idFromPath(p[n] ?? "")])) as Record<K, string>,
  stringify: (p: Record<K, string>) => Object.fromEntries(names.map((n) => [n, idToPath(p[n])])) as Record<string, string>,
});
const canonical = ({ location }: { location: { pathname: string; search: unknown; hash: string } }) => {
  const fixed = location.pathname.split("/").map((seg) => (isUuid(seg) ? idToPath(seg) : seg)).join("/");
  if (fixed !== location.pathname) throw redirect({ to: fixed as never, search: location.search as never, hash: location.hash || undefined, replace: true });
};
const _plainRoute = <P extends string>(path: P, component: () => React.ReactNode) => createRoute({ getParentRoute: () => rootRoute, path, component });
type PlainRoute<P extends string> = ReturnType<typeof _plainRoute<P>>;
const r = <P extends string>(path: P, component: () => React.ReactNode, ...names: string[]): PlainRoute<P> =>
  createRoute({ getParentRoute: () => rootRoute, path, component, ...(names.length ? { params: shortParams(...names), beforeLoad: canonical } : {}) } as never);

/** /thong-bao: the Notifications page; the announcements box is open when the history entry says so (see AnnouncementsRoute). */
function NotificationsRoute(): React.ReactNode {
  const nav = useNavigate();
  const ann: boolean | undefined = useRouterState({ select: (s): boolean | undefined => (s.location.state as { ann?: boolean } | undefined)?.ann });
  return (
    <>
      <NotificationsPage />
      {ann && <AnnouncementsDialog mode="list" onClose={() => void nav({ to: "/thong-bao", replace: true, state: {} as never })} />}
    </>
  );
}

/** The old route /thong-bao-chung (the link inside an announcement notification) lands on /thong-bao with the box open, so the top bar has one trail. */
function AnnouncementsRoute() {
  return <Navigate to="/thong-bao" replace state={{ ann: true } as never} />;
}

// The Datahub screens (grid library included) load when first opened, not with the login page.
const lazyPage = <P extends string>(path: P, load: () => Promise<Record<string, unknown>>, exportName: string, ...names: string[]): PlainRoute<P> =>
  createRoute({ getParentRoute: () => rootRoute, path, component: lazyRouteComponent(load as never, exportName as never), ...(names.length ? { params: shortParams(...names), beforeLoad: canonical } : {}) } as never);

/** An old address with a parent id and a child id: redirects to the address of the child alone. */
const legacy = <P extends string>(path: P, names: string[], to: string, keep: string): PlainRoute<P> =>
  createRoute({
    getParentRoute: () => rootRoute,
    path,
    params: shortParams(...names),
    beforeLoad: ({ params, location }: { params: Record<string, string>; location: { search: unknown } }) => {
      throw redirect({ to: to as never, params: { [keep]: params[keep] } as never, search: location.search as never, replace: true });
    },
  } as never);

/** An old page that moved: the address still opens and sends to the new place. */
const moved = <P extends string>(path: P, to: string, search?: Record<string, string>): PlainRoute<P> =>
  createRoute({ getParentRoute: () => rootRoute, path, beforeLoad: () => { throw redirect({ to: to as never, search: search as never, replace: true }); } } as never);

/**
 * The scroll boxes of the page (the Shell's box, and every box inside the page content). The router carries saved scroll positions from the page you leave to the elements at the same DOM path
 * on the page you open (a path is the only name most boxes have), so a box scrolled on Workhub scrolled the box of Knowledge that sits at that path.
 * Boxes in this list are not carried: a new page opens them at the top, and Back puts back what that page saved for itself. The list is read on
 * every navigation, so it is an iterable and not a fixed array.
 */
let shownPath = "";
const scrollBoxes = {
  *[Symbol.iterator](): Iterator<() => Element> {
    const main = document.querySelector("[data-scroll-restoration-id='shell-main']");
    if (main) yield () => main;
    // A change of the search params inside one page (a tab, a filter, a row opened) keeps the boxes where they are.
    const samePage = location.pathname === shownPath;
    shownPath = location.pathname;
    if (samePage) return;
    for (const el of document.querySelectorAll("#noi-dung *")) {
      const { overflowY, overflowX } = getComputedStyle(el);
      if (overflowY === "visible" && overflowX === "visible") continue;
      // A box that opens at a place of its own (the grid of the Lịch, at 7:30) is put there, not at the top.
      const open = (el as HTMLElement).dataset.openScroll;
      if (open !== undefined) yield () => ({ scrollTo: () => { (el as HTMLElement).scrollTop = Number(open); } }) as unknown as Element;
      else yield () => el;
    }
  },
};

export const router = createRouter({
  // Back or forward returns to the old scroll position; a new page opens at the top (every scroll box, see scrollBoxes).
  scrollRestoration: true,
  scrollToTopSelectors: scrollBoxes as never,
  routeTree: rootRoute.addChildren([
    r("/", Home),
    r("/dang-nhap", LoginPage),
    r("/dang-ky", () => <CodeFlowPage purpose="activate" />),
    r("/quen-mat-khau", () => <CodeFlowPage purpose="reset" />),
    r("/dat-mat-khau", SetPasswordPage),
    lazyPage("/datahub", () => import("@/pages/datahub/list"), "DatahubListPage"),
    lazyPage("/datahub/thung-rac", () => import("@/pages/datahub/trash"), "TrashPage"),
    lazyPage("/datahub/$datahubId", () => import("@/pages/datahub/detail"), "DatahubPage", "datahubId"),
    lazyPage("/datahub/$datahubId/dashboard", () => import("@/pages/datahub/detail"), "DatahubPage", "datahubId"),
    lazyPage("/datahub/bang/$tableId", () => import("@/pages/datahub/detail"), "DatahubPage", "tableId"),
    lazyPage("/datahub/dashboard/$dashboardId", () => import("@/pages/datahub/detail"), "DatahubPage", "dashboardId"),
    // Old addresses with both ids: only a way in, they are replaced by the short ones.
    legacy("/datahub/$datahubId/dashboard/$dashboardId", ["datahubId", "dashboardId"], "/datahub/dashboard/$dashboardId", "dashboardId"),
    legacy("/datahub/$datahubId/$tableId", ["datahubId", "tableId"], "/datahub/bang/$tableId", "tableId"),
    lazyPage("/quan-ly-deal", () => import("@/pages/deal/home"), "DealHomePage"),
    lazyPage("/quan-ly-deal/dashboard", () => import("@/pages/deal/home"), "DealDashboardPage"),
    lazyPage("/quan-ly-deal/template", () => import("@/pages/deal/template"), "TemplatePage"),
    lazyPage("/quan-ly-deal/thanh-toan", () => import("@/pages/deal/payments"), "PaymentsPage"),
    lazyPage("/quan-ly-deal/chot-ky", () => import("@/pages/deal/period"), "PeriodPage"),
    lazyPage("/quan-ly-deal/$tableId", () => import("@/pages/deal/home"), "DealHomePage", "tableId"),
    lazyPage("/f/$code", () => import("@/pages/form/fill"), "FillPage"),
    lazyPage("/automation", () => import("@/pages/automation/list"), "AutomationListPage"),
    // "Tổng quan" and "Cần xử lý" are on the list page now (its top section); old links still open it.
    moved("/automation/tong-quan", "/automation"),
    moved("/automation/can-xu-ly", "/automation"),
    lazyPage("/automation/luot-chay", () => import("@/pages/automation/runs"), "RunsPage"),
    lazyPage("/automation/luot-chay/$runId", () => import("@/pages/automation/run-detail"), "RunDetailPage", "runId"),
    lazyPage("/automation/mau", () => import("@/pages/automation/templates"), "TemplatesPage"),
    moved("/automation/ket-noi", "/automation"),
    lazyPage("/automation/$id", () => import("@/pages/automation/builder"), "AutomationPage", "id"),
    lazyPage("/gamification", () => import("@/pages/game/list"), "GamesPage"),
    lazyPage("/gamification/rooms/$roomId/host", () => import("@/pages/game/host"), "HostPage", "roomId"),
    lazyPage("/gamification/$id", () => import("@/pages/game/editor"), "GameEditorPage", "id"),
    lazyPage("/play", () => import("@/pages/game/play"), "PlayPage"),
    lazyPage("/workhub", () => import("@/pages/workhub/index"), "WorkhubPage"),
    lazyPage("/lich", () => import("@/pages/calendar/index"), "CalendarPage"),
    lazyPage("/form", () => import("@/pages/form/list"), "FormListPage"),
    lazyPage("/form/cham-bai", () => import("@/pages/form/grading"), "GradingPage"),
    lazyPage("/form/bai-lam", () => import("@/pages/form/grading"), "MyQuizPage"),
    lazyPage("/form/$id", () => import("@/pages/form/editor"), "FormEditorPage", "id"),
    lazyPage("/onboarding", () => import("@/pages/onboarding/me"), "MyOnboardingPage"),
    lazyPage("/onboarding/theo-doi", () => import("@/pages/onboarding/follow"), "FollowPage"),
    lazyPage("/onboarding/nhan-su/$planId", () => import("@/pages/onboarding/follow"), "StaffPage", "planId"),
    lazyPage("/onboarding/lo-trinh", () => import("@/pages/onboarding/plans"), "PlanListPage"),
    lazyPage("/onboarding/lo-trinh/$planId", () => import("@/pages/onboarding/editor"), "PlanEditorPage", "planId"),
    lazyPage("/knowledge", () => import("@/pages/knowledge/home"), "KnowledgeHomePage"),
    moved("/knowledge/cua-toi", "/knowledge", { muc: "cua-toi" }),
    lazyPage("/knowledge/viet", () => import("@/pages/knowledge/editor"), "ArticleEditorPage"),
    lazyPage("/knowledge/soan", () => import("@/pages/knowledge/editor"), "ArticleEditorPage"),
    lazyPage("/knowledge/soan/$id", () => import("@/pages/knowledge/editor"), "ArticleEditorPage", "id"),
    lazyPage("/knowledge/lo-trinh", () => import("@/pages/knowledge/paths"), "PathsPage"),
    lazyPage("/knowledge/lo-trinh/$id", () => import("@/pages/knowledge/paths"), "PathEditPage", "id"),
    lazyPage("/knowledge/$id", () => import("@/pages/knowledge/read"), "ArticlePage", "id"),
    lazyPage("/ai-hub", () => import("@/pages/aihub/list"), "AiHubPage"),
    lazyPage("/ai-hub/cua-toi", () => import("@/pages/aihub/mine-page"), "MySkillsPage"),
    lazyPage("/ai-hub/tai-len", () => import("@/pages/aihub/upload"), "UploadRoute"),
    lazyPage("/ai-hub/tai-len/$id", () => import("@/pages/aihub/upload"), "UploadRoute", "id"),
    lazyPage("/ai-hub/bo-skill", () => import("@/pages/aihub/sets"), "SetsPage"),
    lazyPage("/ai-hub/bo-skill/$id", () => import("@/pages/aihub/sets"), "SetEditPage", "id"),
    lazyPage("/ai-hub/$id", () => import("@/pages/aihub/detail"), "SkillRoute", "id"),
    lazyPage("/duyet", () => import("@/pages/review/queue"), "ReviewQueuePage"),
    r("/dashboard", SharedDashboardsPage),
    r("/dashboard/$dashboardId", SharedDashboardPage, "dashboardId"),
    r("/to-chuc", OrgPage),
    r("/cai-dat", SettingsHubPage),
    r("/tai-khoan", AccountPage),
    r("/tai-khoan/token", TokensPage),
    r("/thong-bao", NotificationsRoute),
    r("/thong-bao-chung", AnnouncementsRoute),
    r("/nhac-hen", () => <Navigate to="/thong-bao" replace />),
    r("/tai-khoan/thong-bao", NotificationSettingsPage),
    r("/tai-khoan/giao-dien", AppearancePage),
    r("/tai-khoan/phim-tat", ShortcutsPage),
    r("/gop-y", MyFeedbackPage),
    r("/quan-tri/feedback", FeedbackInboxPage),
    r("/quan-tri/quyen-bo-sung", ExtraPermissionsPage),
    r("/cap-du-lieu", GuestGrantsPage),
    r("/du-lieu-duoc-cap", GuestDataPage),
    r("/du-lieu-duoc-cap/$tableId", GuestTablePage, "tableId"),
    r("/quan-tri/token", TokenApprovalPage),
    r("/quan-tri/tai-khoan-he-thong", ServiceAccountsPage),
    r("/quan-tri/nhat-ky", AuditLogPage),
    r("/quan-tri/chuyen-giao", TransferPage),
    r("/quan-tri/datahub-gioi-han", DatahubLimitsPage),
    r("/quan-tri/cai-dat", SettingsPage),
    r("/quan-tri/he-thong", SystemPage),
    r("/quan-tri/template-deal", DealDefaultsPage),
  ]),
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
