import { useMe } from "@/lib/session";
import { DashboardTabs } from "./home-tabs";
import { NeedsActionSide } from "./home-action";
import { AnnouncementSide, OnboardingSide, RecentSide, RemindersSide } from "./home-side";

/** Tổng quan (V1-D): what waits for you, the onboarding strip (when a plan is running), the pinned dashboards, and a row of three cards at the end. */
export function Home() {
  const me = useMe().data;
  return (
    <div className="flex w-full flex-col gap-4">
      <h1 className="sr-only">Xin chào, {me?.user.full_name}</h1>
      <NeedsActionSide />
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
