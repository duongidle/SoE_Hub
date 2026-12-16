import { AppError } from "@soe/shared";
import type { Executor } from "@soe/db";
import type { AccessContext } from "../../auth/access";

/**
 * The rights a module sets on ONE file after the bytes were uploaded (design module10 2.5: a document hidden from a person, a document that cannot be
 * downloaded). A file is private to its uploader (Module 0), then other modules link it to something others can see (a task, a comment, a cell, a
 * document). A person must not get around a right set on the file by opening it through another place, so EVERY place that gives a download link to someone
 * other than the file's uploader calls assertFileDownload first. A module with such rights registers a gate with registerFileGate (the Workhub
 * documents do, in workspace/doc-rights.ts). A gate says "ok" for a file it knows nothing about.
 */
export interface GateCtx {
  db: Executor;
  access: AccessContext;
  actor: { userId: string };
}
export type GateVerdict = "ok" | "hidden" | "download_blocked";
type Gate = (ctx: GateCtx, fileId: string) => Promise<GateVerdict>;

const gates: Gate[] = [];
export function registerFileGate(g: Gate): void {
  if (!gates.includes(g)) gates.push(g);
}

/** The first refusal of a gate for the caller, or "ok". For a place that leaves a refused file out of a list instead of failing (avatars, `system/avatar.ts`). */
export async function fileDownloadVerdict(ctx: GateCtx, fileId: string): Promise<GateVerdict> {
  for (const g of gates) {
    const v = await g(ctx, fileId);
    if (v !== "ok") return v;
  }
  return "ok";
}

/** Throws when the caller may not download the file: not_found for a file hidden from them (no hint that it exists), forbidden for a blocked download. */
export async function assertFileDownload(ctx: GateCtx, fileId: string): Promise<void> {
  const v = await fileDownloadVerdict(ctx, fileId);
  if (v === "hidden") throw new AppError("not_found", "Không tìm thấy file.");
  if (v === "download_blocked") throw new AppError("forbidden", "Người đăng đã chặn tải về tài liệu này. Bạn chỉ xem trước được.", { reason: "download_blocked", file_id: fileId });
}
