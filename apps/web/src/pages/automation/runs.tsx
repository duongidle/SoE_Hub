import { PageTitle } from "@/components/ui/form";
import { AutomationNav } from "./nav";
import { RunsList } from "./run-list";

/** The page "Lượt chạy" of the menu: every run of every automation I manage. */
export function RunsPage() {
  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Lượt chạy</PageTitle>
      <AutomationNav />
      <RunsList />
    </div>
  );
}
