import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { SubBarTabs } from "@/components/ui/sub-bar";
import { dealKeys, getDealHome, type DealTable } from "@/lib/datahub/deal-api";
import { can, useMe, type Me } from "@/lib/session";

/** The tabs of Quản lý Deal that open another page (V1.2-U13): Thanh toán và com (needs the payment tables) and Chốt kỳ (Manager). */
export function dealExtraTabs(tables: DealTable[], me: Me | null | undefined) {
  return [
    ...(tables.some((t) => t.role_set === "payments") ? [{ value: "payments", label: "Thanh toán và com", to: "/quan-ly-deal/thanh-toan", testid: "open-payments-page" }] : []),
    ...(can(me, "deal:payment:write") ? [{ value: "period", label: "Chốt kỳ", to: "/quan-ly-deal/chot-ky", testid: "open-period-page" }] : []),
  ];
}

/**
 * The one tab strip of the module on its sibling pages (Thanh toán và com, Chốt kỳ): the same tabs as on the tables page
 * (Dashboard n | Bảng n | Thanh toán và com | Chốt kỳ), the page's own lit. Dashboard and Bảng lead back to the tables page.
 */
export function DealModuleTabs({ active }: { active: "payments" | "period" }) {
  const me = useMe().data;
  const nav = useNavigate();
  const home = useQuery({ queryKey: dealKeys.home, queryFn: getDealHome }).data;
  const tables = home?.tables ?? [];
  const hasDash = tables.some((t) => t.role_set === "deals");
  const items = [
    ...(hasDash ? [{ value: "dashboards", label: "Dashboard", count: 1, testid: "side-tab-dashboards" }] : []),
    { value: "tables", label: "Bảng", count: tables.length, testid: "side-tab-tables" },
    ...dealExtraTabs(tables, me).map((e) => ({ value: e.value, label: e.label, testid: e.testid })),
  ];
  const go = (v: string) => {
    if (v === "dashboards") void nav({ to: "/quan-ly-deal/dashboard" });
    else if (v === "tables") void (tables[0] ? nav({ to: "/quan-ly-deal/$tableId", params: { tableId: tables[0].id } }) : nav({ to: "/quan-ly-deal" }));
    else void nav({ to: dealExtraTabs(tables, me).find((e) => e.value === v)?.to ?? "/quan-ly-deal" });
  };
  return <SubBarTabs label="Quản lý Deal" value={active as string} onChange={go} items={items} />;
}
