import { z } from "zod";
import { defineCommand, defineQuery } from "../../core/registry";
import type { Config } from "../../config";
import type { StorageDriver } from "../../storage/types";
import { AddVersionInput, addVersion, CreateDocInput, CreateLinkInput, createDoc, createLink, deleteDoc, deleteVersion, DocDetail, DocOut, downloadDoc, getDoc, ListDocsInput, listDocs, restoreVersion, SearchDocsInput, searchDocs, SetPermsInput, setPerms, UpdateDocInput, updateDoc, VersionNoInput, retryText, ViewDocInput, ViewOut, viewDoc } from "./docs";

const Id = z.uuid();
const READ = "workspace:task:read" as const;
const WRITE = "workspace:task:write" as const;

/**
 * Module 10 (Stage 10Q-A): the Documents of a list (design module10 2.5, 3.10). The versions and the text of files are Module 0 (system/file-docs.ts); the rights of
 * each document are in doc-rights.ts. A file is first uploaded with file.upload.init + complete (Module 0), then handed to one of these commands.
 */
export function workspaceDocOperations(cfg: Config, storage: StorageDriver) {
  return [
    defineQuery({
      name: "workspace.doc.list",
      summary: "Tài liệu của một list: file đính kèm ở các việc trong list, file tải riêng và link Google Drive, kèm phiên bản hiện hành và quyền của tôi trên từng tài liệu.",
      description: "Chỉ trả tài liệu tôi xem được (quyền riêng từng tài liệu, ma trận quyền của list, quyền xem việc). Lọc theo loại, nguồn, người tải, việc, nhóm công việc, khoảng ngày cập nhật. Mới cập nhật trước.",
      permission: READ,
      aiAllowed: true,
      input: ListDocsInput,
      output: z.object({ items: z.array(DocOut), total: z.number().int(), nextCursor: z.string().nullable() }),
      http: { method: "GET", path: "/workspace/docs" },
      handler: async (ctx, i) => listDocs(ctx, i),
    }),
    defineQuery({
      name: "workspace.doc.search",
      summary: "Tìm tài liệu theo tên, ghi chú, tên việc và nội dung văn bản trong file (PDF có chữ, DOCX, XLSX, PPTX, MD, TXT), không phân biệt dấu và hoa thường.",
      description: "Khớp tên xếp trên khớp nội dung; khớp nội dung kèm `snippet` có từ khoá trong « ». Bỏ `list_id` thì tìm trong mọi list tôi xem được (dùng cho Ctrl+K). Chỉ tìm phiên bản hiện hành. Link Google Drive chỉ tìm theo tên, ghi chú.",
      permission: READ,
      aiAllowed: true,
      input: SearchDocsInput,
      output: z.object({ items: z.array(DocOut) }),
      http: { method: "GET", path: "/workspace/docs/search" },
      handler: async (ctx, i) => searchDocs(ctx, i),
    }),
    defineQuery({
      name: "workspace.doc.get",
      summary: "Một tài liệu: thông tin, lịch sử phiên bản (ai, khi nào, ghi chú), quyền của tôi; người tải và Quản lý list thấy thêm danh sách quyền riêng.",
      permission: READ,
      aiAllowed: true,
      input: z.object({ id: Id }),
      output: DocDetail,
      http: { method: "GET", path: "/workspace/docs/:id" },
      handler: async (ctx, i) => getDoc(ctx, i),
    }),
    defineCommand({
      name: "workspace.doc.create",
      summary: "Tải một file vào Tài liệu của list (phiên bản 1). File đã tải lên bằng file.upload.init và file.upload.complete.",
      description: "Cần quyền tải tài liệu của vai trò trong list (ma trận). File phải của người gọi, chưa thuộc tài liệu nào. Dung lượng tính vào hạn mức của người tải.",
      permission: WRITE,
      aiAllowed: true,
      input: CreateDocInput,
      output: DocDetail,
      http: { method: "POST", path: "/workspace/docs", status: 201 },
      handler: async (ctx, i) => createDoc(ctx, i),
    }),
    defineCommand({
      name: "workspace.doc.link.create",
      summary: "Thêm link Google Drive vào Tài liệu của list (không có phiên bản, không tính hạn mức).",
      description: "Chỉ nhận https://drive.google.com hoặc https://docs.google.com. Tên do người dùng đặt; bỏ trống thì lấy tên file từ Google Drive (cần đã nối Drive và xem được file), không lấy được thì dùng \"Link Google Drive\". Chọn từ hộp chọn file của Google thì gửi thêm `drive_file_id`, `drive_mime` để hiện icon. Chỉ tìm được theo tên và ghi chú; ai mở được file là do quyền chia sẻ của Drive.",
      permission: WRITE,
      aiAllowed: true,
      input: CreateLinkInput,
      output: DocDetail,
      http: { method: "POST", path: "/workspace/docs/links", status: 201 },
      handler: async (ctx, i) => createLink(ctx, i, cfg),
    }),
    defineCommand({
      name: "workspace.doc.update",
      summary: "Đổi tên hoặc ghi chú tài liệu (người tải, Quản lý list, người được cấp quyền sửa).",
      permission: WRITE,
      aiAllowed: true,
      input: UpdateDocInput,
      output: DocDetail,
      http: { method: "PATCH", path: "/workspace/docs/:id" },
      handler: async (ctx, i) => updateDoc(ctx, i),
    }),
    defineCommand({
      name: "workspace.doc.version.add",
      summary: "Tải phiên bản mới cho tài liệu: số phiên bản tăng, bản cũ giữ nguyên. File đã tải lên bằng file.upload.init và file.upload.complete.",
      description: "Mặc định thành viên và Quản lý list; khi tài liệu đã chỉ định người sửa thì chỉ những người đó, người tải và Quản lý list. Dung lượng bản mới tính vào hạn mức của người tải.",
      permission: WRITE,
      aiAllowed: true,
      input: AddVersionInput,
      output: DocDetail,
      http: { method: "POST", path: "/workspace/docs/:id/versions", status: 201 },
      handler: async (ctx, i) => addVersion(ctx, i),
    }),
    defineCommand({
      name: "workspace.doc.text.retry",
      summary: "Thử trích văn bản lại cho phiên bản hiện hành khi lần trích trước lỗi (người tải, Quản lý list, người được cấp quyền sửa).",
      permission: WRITE,
      aiAllowed: true,
      input: z.object({ id: Id }),
      output: DocDetail,
      http: { method: "POST", path: "/workspace/docs/:id/text/retry" },
      handler: async (ctx, i) => retryText(ctx, i),
    }),
    defineCommand({
      name: "workspace.doc.version.restore",
      summary: "Khôi phục một phiên bản cũ làm phiên bản hiện hành (số phiên bản không đổi, không tạo bản mới).",
      permission: WRITE,
      aiAllowed: true,
      input: VersionNoInput,
      output: DocDetail,
      http: { method: "POST", path: "/workspace/docs/:id/versions/:version_no/restore" },
      handler: async (ctx, i) => restoreVersion(ctx, i),
    }),
    defineCommand({
      name: "workspace.doc.version.delete",
      summary: "Xoá một phiên bản cũ (vào thùng rác của Module 0). Không xoá được phiên bản hiện hành.",
      permission: WRITE,
      aiAllowed: false,
      input: VersionNoInput,
      output: DocDetail,
      http: { method: "DELETE", path: "/workspace/docs/:id/versions/:version_no" },
      handler: async (ctx, i) => deleteVersion(ctx, i),
    }),
    defineCommand({
      name: "workspace.doc.delete",
      summary: "Xoá tài liệu cùng mọi phiên bản (vào thùng rác của Module 0). Người tải hoặc Quản lý list.",
      permission: WRITE,
      aiAllowed: false,
      input: z.object({ id: Id }),
      output: z.object({ id: Id }),
      http: { method: "DELETE", path: "/workspace/docs/:id" },
      handler: async (ctx, i) => deleteDoc(ctx, i),
    }),
    defineCommand({
      name: "workspace.doc.perms.set",
      summary: "Đặt quyền riêng của một tài liệu: ẩn khỏi một số người, thêm người ngoài list (cùng cây), người được sửa, chặn tải về.",
      description:
        "Mỗi danh sách gửi lên thay cả danh sách cũ của loại đó; bỏ trống thì giữ nguyên. Quyền riêng ghi đè quyền của list và áp ở mọi chỗ file hiện ra (đính kèm của việc, link tải). Không ẩn được với người tải lên và Quản lý list. Chặn tải: người xem chỉ xem trước; người tải và Quản lý list vẫn tải được. Link Drive theo quyền của Drive, chặn tải không có tác dụng.",
      permission: WRITE,
      aiAllowed: false,
      input: SetPermsInput,
      output: DocDetail,
      http: { method: "PUT", path: "/workspace/docs/:id/perms" },
      handler: async (ctx, i) => setPerms(ctx, i),
    }),
    defineQuery({
      name: "workspace.doc.view",
      summary: "Xem trước tài liệu mà không cần quyền tải: ảnh và PDF mở trực tiếp (link xem ngắn hạn), DOCX/XLSX/PPTX/MD/TXT hiện bằng văn bản đã trích, link Drive trả link.",
      description: "Người bị chặn tải chỉ có đường này. `text_status` cho biết văn bản đã trích chưa (pending, done, skipped, failed). Văn bản cắt ở 300.000 ký tự.",
      permission: READ,
      aiAllowed: true,
      input: ViewDocInput,
      output: ViewOut,
      http: { method: "GET", path: "/workspace/docs/:id/view" },
      handler: async (ctx, i) => viewDoc(ctx, cfg, storage, i),
    }),
    defineQuery({
      name: "workspace.doc.download",
      summary: "Link tải có hạn của tài liệu (phiên bản hiện hành hoặc version_no). Bị từ chối khi tài liệu chặn tải với tôi.",
      permission: READ,
      aiAllowed: true,
      audit: "always",
      input: ViewDocInput,
      output: z.object({ url: z.string(), expires_at: z.string(), filename: z.string(), version: z.number().int() }),
      http: { method: "GET", path: "/workspace/docs/:id/download-url" },
      handler: async (ctx, i) => downloadDoc(ctx, cfg, storage, i),
    }),
  ];
}
