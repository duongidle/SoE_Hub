import { PageTitle } from "@/components/ui/form";
import { AutomationNav } from "./nav";
import { RunsList } from "./run-list";

/** The page "Lượt chạy" of the menu: every run of every automation I manage. The table is fixed in the screen: only its rows scroll (the shell makes this page "wide", `shell.tsx`). */
export function RunsPage() {
  return (
    <div className="scroll-room contain-scroll-y flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
      <PageTitle>Lượt chạy</PageTitle>
      <AutomationNav />
      <RunsList />
    </div>
  );
}
