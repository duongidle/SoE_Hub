import { Flag } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { FLAG_HINT, flagText } from "./lists-overview-model";
import type { ListFlag } from "./types";

/** The red/amber flag chips of a list the person manages (design 2.6); `null` flags = the person does not manage the list, nothing is shown. */
export function FlagChips({ flags, idleDays, lateGroups }: { flags: ListFlag[] | null | undefined; idleDays: number | null | undefined; lateGroups?: number | null }) {
  if (!flags || flags.length === 0) return null;
  return (
    <span className="flex flex-wrap items-center gap-1" data-testid="list-flags">
      {flags.map((f) => <Badge key={f} tone="warn" title={FLAG_HINT[f]} data-testid={`flag-${f}`}><Flag size={11} aria-hidden className="mr-1" />{flagText(f, idleDays ?? null, lateGroups ?? null)}</Badge>)}
    </span>
  );
}
