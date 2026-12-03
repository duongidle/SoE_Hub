import { useMe } from "@/lib/session";
import { DashboardTabs } from "./home-tabs";
import { AnnouncementSide, OnboardingSide, RecentSide, RemindersSide } from "./home-side";

/** Tổng quan (design module12 mockup `de_xuat/tong_quan_v2.html`): one column. The onboarding strip (when a plan is running), the dashboard card, and a row of three cards at the end. */
export function Home() {
  const me = useMe().data;
  return (
    <div className="mx-auto flex w-full max-w-[1320px] flex-col gap-4">
      <h1 className="sr-only">Xin chào, {me?.user.full_name}</h1>
      <OnboardingSide />
      <DashboardTabs />
      <div className="flex flex-col gap-4 lg:flex-row">
        <RecentSide />
        <RemindersSide />
        <AnnouncementSide />
      </div>
    </div>
  );
}
