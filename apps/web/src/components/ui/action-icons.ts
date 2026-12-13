import { Ban, CheckCheck, ClipboardCheck, Download, Eye, Link2, Pencil, Play, RotateCcw, Settings, Share2, Trash2, Undo2, Upload } from "lucide-react";
import type { ComponentType } from "react";

/** One icon per operation for the whole app (V1.2-U4): pages ask for an operation by key and never pick the icon themselves. */
export const ACTION_OPS = {
  import: { icon: Upload, label: "Nhập dữ liệu" },
  importJson: { icon: Upload, label: "Nhập JSON" },
  export: { icon: Download, label: "Xuất" },
  share: { icon: Share2, label: "Chia sẻ" },
  trash: { icon: Trash2, label: "Thùng rác" },
  preview: { icon: Eye, label: "Xem trước" },
  copyLink: { icon: Link2, label: "Sao chép link" },
  edit: { icon: Pencil, label: "Sửa" },
  test: { icon: Play, label: "Chạy thử" },
  cancel: { icon: Ban, label: "Huỷ" },
  resolve: { icon: CheckCheck, label: "Đánh dấu đã xử lý" },
  reset: { icon: RotateCcw, label: "Về mặc định" },
  discard: { icon: Undo2, label: "Bỏ thay đổi" },
  review: { icon: ClipboardCheck, label: "Duyệt bài" },
  settings: { icon: Settings, label: "Cài đặt" },
} as const satisfies Record<string, { icon: ComponentType<{ size?: number; "aria-hidden"?: boolean }>; label: string }>;

export type ActionOp = keyof typeof ACTION_OPS;
