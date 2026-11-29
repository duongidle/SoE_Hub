import { createContext, useCallback, useContext, useMemo, useState } from "react";

/**
 * One size for the big number of every KPI card of a dashboard: each card reports the largest size at which its own number fits, and
 * all cards draw the smallest of them (a row of numbers in different sizes looks untidy). Without a provider a card keeps its own size.
 */
interface KpiSizes {
  report(id: string, size: number | null): void;
  common: number | null;
}
const Ctx = createContext<KpiSizes | null>(null);

export function KpiSizeProvider({ children }: { children: React.ReactNode }) {
  const [sizes, setSizes] = useState<Record<string, number>>({});
  const report = useCallback((id: string, size: number | null) => {
    setSizes((prev) => {
      if (size === null) {
        if (!(id in prev)) return prev;
        const { [id]: _drop, ...rest } = prev;
        void _drop;
        return rest;
      }
      return prev[id] === size ? prev : { ...prev, [id]: size };
    });
  }, []);
  const value = useMemo(() => {
    const all = Object.values(sizes);
    return { report, common: all.length ? Math.min(...all) : null };
  }, [sizes, report]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useKpiSizes = () => useContext(Ctx);
