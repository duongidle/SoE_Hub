import { Briefcase, Building2, Calendar, ChartColumn, ClipboardList, Database, FileText, GraduationCap, Globe, HeartHandshake, Headset, Layers, Lightbulb, Megaphone, Package, Rocket, Shield, ShoppingCart, Star, Table2, Target, Truck, Users, Wallet, type LucideIcon } from "lucide-react";
import { DATAHUB_ICONS, type DatahubIcon } from "@soe/shared";
import { cn } from "@/lib/utils";

/** The icon of a datahub: the name is stored on the server (a fixed list), the lucide icon and the soft colour are decided here, one colour per icon. */
const PRIMARY = "bg-primary-soft text-primary";
const INFO = "bg-info-bg text-info";
const AI = "bg-ai-bg text-ai";
const OK = "bg-ok-bg text-ok";
const WARN = "bg-warn-bg text-warn";
const BAD = "bg-bad-bg text-bad";

export const DATAHUB_ICON_DEFS: Record<DatahubIcon, { Icon: LucideIcon; label: string; tone: string }> = {
  database: { Icon: Database, label: "Cơ sở dữ liệu", tone: PRIMARY },
  table: { Icon: Table2, label: "Bảng", tone: INFO },
  users: { Icon: Users, label: "Nhóm người", tone: AI },
  briefcase: { Icon: Briefcase, label: "Công việc", tone: WARN },
  chart: { Icon: ChartColumn, label: "Biểu đồ", tone: OK },
  target: { Icon: Target, label: "Mục tiêu", tone: BAD },
  megaphone: { Icon: Megaphone, label: "Marketing", tone: WARN },
  headset: { Icon: Headset, label: "Chăm sóc khách hàng", tone: INFO },
  package: { Icon: Package, label: "Kho hàng", tone: WARN },
  wallet: { Icon: Wallet, label: "Tài chính", tone: OK },
  calendar: { Icon: Calendar, label: "Lịch", tone: INFO },
  clipboard: { Icon: ClipboardList, label: "Danh sách việc", tone: AI },
  "graduation-cap": { Icon: GraduationCap, label: "Đào tạo", tone: PRIMARY },
  building: { Icon: Building2, label: "Công ty", tone: INFO },
  "file-text": { Icon: FileText, label: "Tài liệu", tone: PRIMARY },
  "shopping-cart": { Icon: ShoppingCart, label: "Bán hàng", tone: AI },
  truck: { Icon: Truck, label: "Vận chuyển", tone: WARN },
  "heart-handshake": { Icon: HeartHandshake, label: "Đối tác", tone: BAD },
  lightbulb: { Icon: Lightbulb, label: "Ý tưởng", tone: WARN },
  rocket: { Icon: Rocket, label: "Dự án mới", tone: PRIMARY },
  shield: { Icon: Shield, label: "Tuân thủ", tone: OK },
  globe: { Icon: Globe, label: "Thị trường", tone: INFO },
  layers: { Icon: Layers, label: "Nhiều lớp", tone: AI },
  star: { Icon: Star, label: "Nổi bật", tone: WARN },
};

const isIcon = (v: string | null | undefined): v is DatahubIcon => !!v && (DATAHUB_ICONS as readonly string[]).includes(v);

/** A rounded square with the icon of the datahub (the default icon when none was chosen). */
export function DhIcon({ icon, box = "size-10", size = 20, className }: { icon?: string | null; box?: string; size?: number; className?: string }) {
  const def = DATAHUB_ICON_DEFS[isIcon(icon) ? icon : "database"];
  return (
    <span aria-hidden className={cn("flex shrink-0 items-center justify-center rounded-lg", def.tone, box, className)}>
      <def.Icon size={size} />
    </span>
  );
}
