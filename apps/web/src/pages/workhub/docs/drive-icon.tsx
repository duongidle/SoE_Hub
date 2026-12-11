import { ClipboardList, File, FileSpreadsheet, FileText, Folder, Image as ImageIcon, Link2, Presentation, Video } from "lucide-react";

/** The kinds the server gives a Drive link (from its MIME type): docs, sheets, slides, forms, pdf, folder, image, video, file. */
const ICONS = { docs: FileText, sheets: FileSpreadsheet, slides: Presentation, forms: ClipboardList, pdf: FileText, folder: Folder, image: ImageIcon, video: Video, file: File } as const;
export const DRIVE_KIND_LABEL: Record<string, string> = { docs: "Google Docs", sheets: "Google Sheets", slides: "Google Slides", forms: "Google Forms", pdf: "PDF", folder: "Thư mục Drive", image: "Ảnh", video: "Video", file: "File Drive" };

/** The icon of a link to Google Drive by the kind of file; a link with no kind (pasted by hand, not resolved) gets the plain link icon. */
export function DriveIcon({ icon, size = 16, className }: { icon: string | null | undefined; size?: number; className?: string }) {
  const I = icon && icon in ICONS ? ICONS[icon as keyof typeof ICONS] : Link2;
  return <I size={size} className={className} aria-hidden />;
}
