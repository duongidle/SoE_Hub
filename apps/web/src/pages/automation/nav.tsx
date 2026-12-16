import { useNavigate, useRouterState } from "@tanstack/react-router";
import { SubBarTabs } from "@/components/ui/sub-bar";
import { attentionCount, useAttention } from "./api";

const ITEMS = [
  { value: "list", label: "Automation", to: "/automation" },
  { value: "runs", label: "Lượt chạy", to: "/automation/luot-chay" },
  { value: "templates", label: "Mẫu", to: "/automation/mau" },
  { value: "connections", label: "Kết nối", to: "/automation/ket-noi" },
] as const;
type Section = (typeof ITEMS)[number]["value"];

/** The sections of Automation: one row of tabs above every index page. What needs a person sits on top of the list itself, so the "Automation" tab carries its count. */
export function AutomationNav() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const nav = useNavigate();
  const att = useAttention();
  const n = attentionCount(att.data);
  const value: Section = ITEMS.find((i) => i.to !== "/automation" && (path === i.to || path.startsWith(`${i.to}/`)))?.value ?? "list";
  return (
    <SubBarTabs
      testid="automation-nav"
        label="Các mục của Automation"
        value={value}
        onChange={(v) => void nav({ to: ITEMS.find((i) => i.value === v)!.to })}
        items={ITEMS.map((i) => ({ value: i.value, label: i.label, testid: `anav-${i.value}`, ...(i.value === "list" && n > 0 ? { count: n > 99 ? "99+" : n } : {}) }))}
    />
  );
}
