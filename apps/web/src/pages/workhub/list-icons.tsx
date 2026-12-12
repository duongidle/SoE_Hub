import { Archive, BarChart3, Bell, Book, Briefcase, Bug, Calendar, Camera, CheckSquare, Clipboard, Cloud, Coffee, Compass, CreditCard, Database, FileText, Flag, Flame, Folder, Gift, Globe, GraduationCap, Handshake, Heart, Home, Inbox, Key, Layers, Lightbulb, Link, Mail, Map, Megaphone, MessageSquare, Package, Phone, PieChart, Puzzle, Rocket, Search, Settings, Shield, ShoppingCart, Star, Target, Trophy, Truck, Users, Wallet, Wrench, Zap, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { Input } from "@/components/ui/form";
import { cn } from "@/lib/utils";

/** The icons a list or a folder can take (Module 12 V1-B): picked from this grid, stored as "lucide:<name>". An older emoji icon still shows. */
export const LIST_ICONS: Record<string, { Icon: LucideIcon; label: string }> = {
  archive: { Icon: Archive, label: "Lưu trữ" }, chart: { Icon: BarChart3, label: "Biểu đồ" }, bell: { Icon: Bell, label: "Chuông" }, book: { Icon: Book, label: "Sách" }, briefcase: { Icon: Briefcase, label: "Cặp" },
  bug: { Icon: Bug, label: "Lỗi" }, calendar: { Icon: Calendar, label: "Lịch" }, camera: { Icon: Camera, label: "Máy ảnh" }, check: { Icon: CheckSquare, label: "Việc" }, clipboard: { Icon: Clipboard, label: "Bảng ghi" },
  cloud: { Icon: Cloud, label: "Mây" }, coffee: { Icon: Coffee, label: "Cà phê" }, compass: { Icon: Compass, label: "La bàn" }, card: { Icon: CreditCard, label: "Thẻ" }, database: { Icon: Database, label: "Dữ liệu" },
  file: { Icon: FileText, label: "Tài liệu" }, flag: { Icon: Flag, label: "Cờ" }, flame: { Icon: Flame, label: "Lửa" }, folder: { Icon: Folder, label: "Thư mục" }, gift: { Icon: Gift, label: "Quà" },
  globe: { Icon: Globe, label: "Toàn cầu" }, education: { Icon: GraduationCap, label: "Đào tạo" }, handshake: { Icon: Handshake, label: "Hợp tác" }, heart: { Icon: Heart, label: "Yêu thích" }, home: { Icon: Home, label: "Nhà" },
  inbox: { Icon: Inbox, label: "Hộp thư" }, key: { Icon: Key, label: "Khoá" }, layers: { Icon: Layers, label: "Lớp" }, idea: { Icon: Lightbulb, label: "Ý tưởng" }, link: { Icon: Link, label: "Liên kết" },
  mail: { Icon: Mail, label: "Thư" }, map: { Icon: Map, label: "Bản đồ" }, megaphone: { Icon: Megaphone, label: "Thông báo" }, chat: { Icon: MessageSquare, label: "Trao đổi" }, package: { Icon: Package, label: "Gói" },
  phone: { Icon: Phone, label: "Điện thoại" }, pie: { Icon: PieChart, label: "Tỷ trọng" }, puzzle: { Icon: Puzzle, label: "Ghép" }, rocket: { Icon: Rocket, label: "Khởi động" }, search: { Icon: Search, label: "Tìm" },
  settings: { Icon: Settings, label: "Cài đặt" }, shield: { Icon: Shield, label: "Bảo vệ" }, cart: { Icon: ShoppingCart, label: "Mua hàng" }, star: { Icon: Star, label: "Sao" }, target: { Icon: Target, label: "Mục tiêu" },
  trophy: { Icon: Trophy, label: "Cúp" }, truck: { Icon: Truck, label: "Giao hàng" }, users: { Icon: Users, label: "Đội nhóm" }, wallet: { Icon: Wallet, label: "Ví" }, wrench: { Icon: Wrench, label: "Công cụ" }, zap: { Icon: Zap, label: "Nhanh" },
};
export const iconKey = (icon: string | null | undefined): string | null => (icon && icon.startsWith("lucide:") && LIST_ICONS[icon.slice(7)] ? icon.slice(7) : null);
export const hasEmojiIcon = (s: string | null | undefined): s is string => !!s && /\p{Extended_Pictographic}/u.test(s);

/** The icon of a list or folder: a lucide icon, an old emoji, or nothing. */
export function ListIconView({ icon, size = 14, className, style }: { icon: string | null | undefined; size?: number; className?: string; style?: React.CSSProperties }) {
  const k = iconKey(icon);
  if (k) { const { Icon } = LIST_ICONS[k]!; return <Icon size={size} aria-hidden className={className} style={style} />; }
  if (hasEmojiIcon(icon)) return <span aria-hidden className={cn("leading-none", className)} style={{ fontSize: size }}>{icon}</span>;
  return null;
}

/** A grid of icons with a search box; picking the chosen one again clears it. */
export function IconPick({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [q, setQ] = useState("");
  const term = q.trim().toLowerCase();
  const shown = Object.entries(LIST_ICONS).filter(([k, v]) => !term || k.includes(term) || v.label.toLowerCase().includes(term));
  const chosen = iconKey(value);
  return (
    <div className="flex flex-col gap-2" data-testid="icon-pick">
      <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm icon" aria-label="Tìm icon" />
      <div role="radiogroup" aria-label="Icon" className="contain-scroll-y grid max-h-40 grid-cols-8 gap-1 overflow-y-auto rounded-lg border border-border-soft p-1.5">
        {shown.map(([k, { Icon, label }]) => (
          <button key={k} type="button" role="radio" aria-checked={chosen === k} aria-label={label} title={label} onClick={() => onChange(chosen === k ? "" : `lucide:${k}`)} className={cn("grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-muted", chosen === k && "bg-primary-soft text-primary ring-1 ring-primary-border")}>
            <Icon size={16} aria-hidden />
          </button>
        ))}
        {shown.length === 0 && <span className="col-span-8 px-2 py-3 text-center text-sm text-muted-foreground">Không có icon nào khớp.</span>}
      </div>
    </div>
  );
}
