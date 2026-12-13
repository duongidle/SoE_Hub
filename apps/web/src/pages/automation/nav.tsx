import { useNavigate, useRouterState } from "@tanstack/react-router";
import { UnderlineTabs } from "@/components/ui/v2";
import { attentionCount, useAttention } from "./api";

const ITEMS = [
  { value: "overview", label: "Tổng quan", to: "/automation/tong-quan" },
  { value: "list", label: "Automation", to: "/automation" },
  { value: "runs", label: "Lượt chạy", to: "/automation/luot-chay" },
  { value: "attention", label: "Cần xử lý", to: "/automation/can-xu-ly" },
  { value: "templates", label: "Mẫu", to: "/automation/mau" },
  { value: "connections", label: "Kết nối", to: "/automation/ket-noi" },
] as const;
type Section = (typeof ITEMS)[number]["value"];

/** The sections of Automation: one row of tabs above every index page; the count of "Cần xử lý" is the same number as on the menu. */
export function AutomationNav() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const nav = useNavigate();
  const att = useAttention();
  const n = attentionCount(att.data);
  const value: Section = ITEMS.find((i) => i.to !== "/automation" && (path === i.to || path.startsWith(`${i.to}/`)))?.value ?? "list";
  return (
    <div data-testid="automation-nav">
      <UnderlineTabs
        label="Các mục của Automation"
        value={value}
        onChange={(v) => void nav({ to: ITEMS.find((i) => i.value === v)!.to })}
        items={ITEMS.map((i) => ({ value: i.value, label: i.label, testid: `anav-${i.value}`, ...(i.value === "attention" && n > 0 ? { count: n > 99 ? "99+" : n } : {}) }))}
      />
    </div>
  );
}
