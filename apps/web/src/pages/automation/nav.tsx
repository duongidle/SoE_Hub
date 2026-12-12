import { useRouterState } from "@tanstack/react-router";
import { Segmented } from "@/components/ui/segmented";
import { attentionCount, useAttention } from "./api";

const ITEMS = [
  { value: "overview", label: "Tổng quan", to: "/automation/tong-quan" },
  { value: "attention", label: "Cần xử lý", to: "/automation/can-xu-ly" },
  { value: "runs", label: "Lượt chạy", to: "/automation/luot-chay" },
  { value: "list", label: "Automation", to: "/automation" },
  { value: "templates", label: "Mẫu", to: "/automation/mau" },
  { value: "connections", label: "Kết nối", to: "/automation/ket-noi" },
] as const;

/** The sections of Automation (design module13 4): one row of links above every index page; the count of "Cần xử lý" is the same number as on the menu. */
export function AutomationNav() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const att = useAttention();
  const n = attentionCount(att.data);
  const value = ITEMS.find((i) => i.to !== "/automation" && (path === i.to || path.startsWith(`${i.to}/`)))?.value ?? "list";
  return (
    <Segmented
      role="nav"
      label="Các mục của Automation"
      testid="automation-nav"
      value={value}
      items={ITEMS.map((i) => ({ value: i.value, label: i.label, link: { to: i.to }, testid: `anav-${i.value}`, ...(i.value === "attention" && n > 0 ? { count: n > 99 ? "99+" : n } : {}) }))}
    />
  );
}
