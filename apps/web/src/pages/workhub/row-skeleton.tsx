import { Skeleton } from "@/components/ui/skeleton";

const BARS = ["w-[55%]", "w-[40%]", "w-[62%]", "w-[35%]", "w-[48%]"];

/** The loading state of a screen of tasks: the same 40px lines as `TaskRow` (tick, name, deadline), so nothing jumps when the rows arrive. */
export function TaskRowsSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="flex flex-col px-1" role="status" aria-label="Đang tải việc" data-testid="rows-skeleton">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-10 items-center gap-3 px-2">
          <Skeleton className="size-[18px] shrink-0 rounded-full" />
          <Skeleton className={`h-2.5 ${BARS[i % BARS.length]}`} />
          <span className="flex-1" />
          <Skeleton className="hidden h-2.5 w-14 sm:block" />
        </div>
      ))}
    </div>
  );
}
