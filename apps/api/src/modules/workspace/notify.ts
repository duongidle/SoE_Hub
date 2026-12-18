import { idToPath } from "@soe/shared";
import { NOTIFICATION_TYPES } from "../notification/catalog";
import { defineNotification } from "../notification/notify";
import { vnShow } from "../notification/due-engine";
import type { z } from "zod";
import type { CommentEvent, ContentMentionEvent, TaskEventBase } from "./events";

/**
 * Notifications of Workhub (design module10 7). They listen to the `ws.*` outbox events and go through the one door `notify.send` (module 6): the person who
 * did the thing is never told (the door drops the actor), a switched-off type is dropped, and a PRIVATE task tells nobody (its owner did it himself).
 * Types that are not triggered by an event (due reminders, meeting and plan-start reminders, the digest part) are sent by `due.ts`.
 *
 * Not here on purpose: comments (10D), documents of a list (round 3), late sections and cooling lists (round 2, "cờ cần chú ý"), overload (round 2, Workload).
 */
type Base = z.infer<typeof TaskEventBase>;
type Created = Base & { source_module: string | null; recurrence_seq: number | null };
type Updated = Base & { changed: string[]; changes: { field: string; old: unknown; new: unknown }[] };
type Status = Base & { from: string; to: string; reason: string | null };
type DueReq = { task_id: string; name: string; state: "requested" | "accepted" | "rejected" | "withdrawn"; requested_by: string; assigner_id: string; assignee_id: string | null; old_due_date: string | null; new_due_date: string; reason: string; decision_note: string | null; is_private: boolean };
type ListEv = { list_id: string; owner_id: string; kind: string; name: string; change: string; member_id: string | null; member_op: string | null; member_role: string | null };

export const taskLink = (taskId: string): string => `/workhub?viec=${idToPath(taskId)}`;
const CAT = "workhub";
const ROLE_NAME: Record<string, string> = { manager: "Quản lý list", member: "Thành viên", follower: "Người theo dõi" };
const dueText = (d: string | null): string => (d ? ` Hạn ${vnShow(d)}.` : "");
const quoted = (n: string): string => `"${n}"`;

/** A task created by a module, or the 2nd and later task of a recurrence, is not announced one by one (design 7: onboarding, recurrence, template). The first of a chain is the person's own call. */
const isAutomatic = (p: Created): boolean => p.source_module !== null || (p.recurrence_seq ?? 1) > 1;
const changed = (p: Updated, ...fields: string[]): { field: string; old: unknown; new: unknown } | undefined => p.changes.find((c) => fields.includes(c.field));
const without = (ids: string[], ...skip: (string | null)[]): string[] => ids.filter((x) => !skip.includes(x));
const one = (id: string | null | undefined): string[] => (id ? [id] : []);

defineNotification({
  type: NOTIFICATION_TYPES.workspaceAssigned,
  category: CAT,
  label: "Bạn được giao việc",
  description: "Có người giao việc cho bạn (hoặc đổi người nhận thành bạn), kể cả việc con và việc nằm ở Inbox.",
  on: ["ws.task.created", "ws.task.updated"],
  mandatory: true,
  priority: "important",
  recipients: (ev) => {
    if (ev.event === "ws.task.created") {
      const p = ev.payload as Created;
      return p.is_private || isAutomatic(p) ? [] : one(p.assignee_id);
    }
    const p = ev.payload as Updated;
    const c = changed(p, "assignee_id");
    return p.is_private || !c || c.new !== p.assignee_id ? [] : one(p.assignee_id);
  },
  object: (ev) => ({ type: "ws_task", id: (ev.payload as Base).task_id }),
  render: (ev, _r, by) => {
    const p = ev.payload as Base;
    return ev.event === "ws.task.created"
      ? { title: "Bạn được giao một việc", body: `${by} giao cho bạn việc ${quoted(p.name)}.${dueText(p.due_date)}`, link: taskLink(p.task_id), data: { task_id: p.task_id } }
      : { title: "Bạn là người nhận một việc", body: `${by} chuyển việc ${quoted(p.name)} cho bạn.${dueText(p.due_date)}`, link: taskLink(p.task_id), data: { task_id: p.task_id } };
  },
});

const onStatus = (ev: { event: string; payload: unknown }, from: string | null, to: string): Status | null => {
  if (ev.event !== "ws.task.status_changed") return null;
  const p = ev.payload as Status;
  return p.is_private || p.to !== to || (from !== null && p.from !== from) ? null : p;
};

defineNotification({
  type: NOTIFICATION_TYPES.workspaceReview,
  category: CAT,
  label: "Việc chờ bạn duyệt",
  description: "Người nhận báo xong một việc và bạn là người duyệt hiện tại, hoặc người duyệt trước chuyển tiếp việc cho bạn.",
  on: ["ws.task.status_changed", "ws.task.updated"],
  mandatory: true,
  priority: "important",
  recipients: (ev) => {
    if (ev.event === "ws.task.status_changed") return one(onStatus(ev, null, "review")?.current_approver_id);
    const p = ev.payload as Updated;
    const c = changed(p, "current_approver_id");
    return p.is_private || p.status !== "review" || !c || c.new !== p.current_approver_id ? [] : one(p.current_approver_id);
  },
  object: (ev) => ({ type: "ws_task", id: (ev.payload as Base).task_id }),
  // Cần xử lý: settled when the task leaves Chờ duyệt (approved, returned, cancelled) or the approval goes to someone else.
  action: {
    resolveOn: [
      { event: "ws.task.status_changed", objects: (ev) => { const p = ev.payload as Status; return p.from === "review" && p.to !== "review" ? [{ type: "ws_task", id: p.task_id }] : []; } },
      { event: "ws.task.updated", objects: (ev) => { const p = ev.payload as Updated; return changed(p, "current_approver_id") ? [{ type: "ws_task", id: p.task_id }] : []; } },
    ],
  },
  render: (ev, _r, by) => {
    const p = ev.payload as Status;
    if (ev.event === "ws.task.updated") return { title: "Việc chờ bạn duyệt", body: `${by} chuyển cho bạn quyền duyệt việc ${quoted(p.name)}.`, link: taskLink(p.task_id), data: { task_id: p.task_id } };
    return { title: "Việc chờ bạn duyệt", body: `${by} báo xong việc ${quoted(p.name)}, chờ bạn duyệt.`, link: taskLink(p.task_id), data: { task_id: p.task_id } };
  },
});

defineNotification({
  type: NOTIFICATION_TYPES.workspaceApproved,
  category: CAT,
  label: "Việc của bạn được duyệt",
  description: "Người duyệt đã duyệt kết quả, việc sang Xong.",
  on: "ws.task.status_changed",
  mandatory: true,
  recipients: (ev) => one(onStatus(ev, "review", "done")?.assignee_id),
  object: (ev) => ({ type: "ws_task", id: (ev.payload as Base).task_id }),
  render: (ev, _r, by) => {
    const p = ev.payload as Status;
    return { title: "Việc của bạn được duyệt", body: `${by} đã duyệt việc ${quoted(p.name)}.`, link: taskLink(p.task_id), data: { task_id: p.task_id } };
  },
});

defineNotification({
  type: NOTIFICATION_TYPES.workspaceReturned,
  category: CAT,
  label: "Việc của bạn bị trả lại",
  description: "Người duyệt trả việc lại kèm lý do để bạn làm tiếp.",
  on: "ws.task.status_changed",
  mandatory: true,
  priority: "important",
  recipients: (ev) => one(onStatus(ev, "review", "doing")?.assignee_id),
  object: (ev) => ({ type: "ws_task", id: (ev.payload as Base).task_id }),
  render: (ev, _r, by) => {
    const p = ev.payload as Status;
    return { title: "Việc của bạn bị trả lại", body: `${by} trả lại việc ${quoted(p.name)}${p.reason ? `. Lý do: ${p.reason}` : ""}.`, link: taskLink(p.task_id), data: { task_id: p.task_id } };
  },
});

defineNotification({
  type: NOTIFICATION_TYPES.workspaceCancelled,
  category: CAT,
  label: "Việc của bạn bị huỷ",
  description: "Người giao hoặc người quản lý huỷ một việc bạn đang nhận.",
  on: "ws.task.status_changed",
  mandatory: true,
  recipients: (ev) => one(onStatus(ev, null, "cancelled")?.assignee_id),
  object: (ev) => ({ type: "ws_task", id: (ev.payload as Base).task_id }),
  render: (ev, _r, by) => {
    const p = ev.payload as Status;
    return { title: "Việc của bạn bị huỷ", body: `${by} huỷ việc ${quoted(p.name)}${p.reason ? `. Lý do: ${p.reason}` : ""}.`, link: taskLink(p.task_id), data: { task_id: p.task_id } };
  },
});

/** The followers of a task hear of: done, returned, cancelled, a new deadline. The receiver is told by the types above, so never twice. */
defineNotification({
  type: NOTIFICATION_TYPES.workspaceFollowed,
  category: CAT,
  label: "Việc bạn theo dõi có thay đổi",
  description: "Việc bạn theo dõi xong, bị trả lại, bị huỷ hoặc đổi thời hạn.",
  on: ["ws.task.status_changed", "ws.task.updated"],
  recipients: (ev) => {
    if (ev.event === "ws.task.status_changed") {
      const p = ev.payload as Status;
      const hit = !p.is_private && (p.to === "done" || p.to === "cancelled" || (p.from === "review" && p.to === "doing"));
      return hit ? without(p.watcher_ids, p.assignee_id) : [];
    }
    const p = ev.payload as Updated;
    return !p.is_private && changed(p, "due_date", "due_at") ? without(p.watcher_ids, p.assignee_id) : [];
  },
  object: (ev) => ({ type: "ws_task", id: (ev.payload as Base).task_id }),
  render: (ev, _r, by) => {
    const link = taskLink((ev.payload as Base).task_id);
    if (ev.event === "ws.task.updated") {
      const p = ev.payload as Updated;
      return { title: "Việc bạn theo dõi đổi thời hạn", body: `${by} đổi thời hạn việc ${quoted(p.name)}.${dueText(p.due_date)}`, link, data: { task_id: p.task_id } };
    }
    const p = ev.payload as Status;
    const what = p.to === "done" ? "đã xong" : p.to === "cancelled" ? "bị huỷ" : "bị trả lại";
    return { title: `Việc bạn theo dõi ${what}`, body: `Việc ${quoted(p.name)} ${what} (${by}).${p.reason && p.to !== "done" ? ` Lý do: ${p.reason}` : ""}`, link, data: { task_id: p.task_id } };
  },
});

defineNotification({
  type: NOTIFICATION_TYPES.workspaceDueChanged,
  category: CAT,
  label: "Thời hạn việc của bạn bị đổi",
  description: "Người giao đổi thời hạn của một việc bạn đang nhận.",
  on: "ws.task.updated",
  recipients: (ev) => {
    const p = ev.payload as Updated;
    // Accepting a request to move the deadline carries a `due_request` change: the receiver hears it from the decision, not twice.
    return p.is_private || !changed(p, "due_date", "due_at") || changed(p, "due_request") ? [] : one(p.assignee_id);
  },
  object: (ev) => ({ type: "ws_task", id: (ev.payload as Base).task_id }),
  render: (ev, _r, by) => {
    const p = ev.payload as Updated;
    return { title: "Thời hạn việc của bạn bị đổi", body: `${by} đổi thời hạn việc ${quoted(p.name)}.${dueText(p.due_date)}`, link: taskLink(p.task_id), data: { task_id: p.task_id } };
  },
});

defineNotification({
  type: NOTIFICATION_TYPES.workspaceDueRequested,
  category: CAT,
  label: "Có người xin dời hạn",
  description: "Người nhận xin dời hạn một việc bạn giao, chờ bạn quyết định.",
  on: "ws.task.due_request",
  mandatory: true,
  priority: "important",
  recipients: (ev) => {
    const p = ev.payload as DueReq;
    return p.is_private || p.state !== "requested" ? [] : one(p.assigner_id);
  },
  object: (ev) => ({ type: "ws_task", id: (ev.payload as DueReq).task_id }),
  // Cần xử lý: settled when the request is accepted, rejected or withdrawn.
  action: { resolveOn: [{ event: "ws.task.due_request", objects: (ev) => { const p = ev.payload as DueReq; return p.state === "requested" ? [] : [{ type: "ws_task", id: p.task_id }]; } }] },
  render: (ev, _r, by) => {
    const p = ev.payload as DueReq;
    return { title: "Có người xin dời hạn", body: `${by} xin dời hạn việc ${quoted(p.name)}${p.old_due_date ? ` từ ${vnShow(p.old_due_date)}` : ""} sang ${vnShow(p.new_due_date)}. Lý do: ${p.reason}`, link: taskLink(p.task_id), data: { task_id: p.task_id } };
  },
});

defineNotification({
  type: NOTIFICATION_TYPES.workspaceDueDecided,
  category: CAT,
  label: "Yêu cầu dời hạn có kết quả",
  description: "Người giao đồng ý hoặc không đồng ý yêu cầu dời hạn của bạn.",
  on: "ws.task.due_request",
  mandatory: true,
  recipients: (ev) => {
    const p = ev.payload as DueReq;
    return p.is_private || (p.state !== "accepted" && p.state !== "rejected") ? [] : one(p.requested_by);
  },
  object: (ev) => ({ type: "ws_task", id: (ev.payload as DueReq).task_id }),
  render: (ev, _r, by) => {
    const p = ev.payload as DueReq;
    return p.state === "accepted"
      ? { title: "Yêu cầu dời hạn được đồng ý", body: `${by} đồng ý dời hạn việc ${quoted(p.name)} sang ${vnShow(p.new_due_date)}.`, link: taskLink(p.task_id), data: { task_id: p.task_id } }
      : { title: "Yêu cầu dời hạn không được đồng ý", body: `${by} không đồng ý dời hạn việc ${quoted(p.name)}${p.decision_note ? `. ${p.decision_note}` : ""}`, link: taskLink(p.task_id), data: { task_id: p.task_id } };
  },
});

defineNotification({
  type: NOTIFICATION_TYPES.workspaceListMember,
  category: CAT,
  label: "Bạn được thêm vào một list",
  description: "Có người thêm bạn vào đội ngũ của một list.",
  on: "ws.list.changed",
  recipients: (ev) => {
    const p = ev.payload as ListEv;
    return p.change === "members_changed" && p.member_op === "added" && p.kind === "team" ? one(p.member_id) : [];
  },
  object: (ev) => ({ type: "ws_list", id: (ev.payload as ListEv).list_id }),
  render: (ev, _r, by) => {
    const p = ev.payload as ListEv;
    return { title: "Bạn được thêm vào một list", body: `${by} thêm bạn vào list ${quoted(p.name)} với vai trò ${ROLE_NAME[p.member_role ?? ""] ?? "Thành viên"}.`, link: `/workhub?list=${idToPath(p.list_id)}`, data: { list_id: p.list_id } };
  },
});

// ---- comments (design module10 6, 7) ----------------------------------------------------------------------------------------------------------
type CommentEv = z.infer<typeof CommentEvent>;
const WHAT: Record<string, string> = { task: "việc", list: "list", row: "dòng" };
const commentBody = (by: string, p: CommentEv, verb: string): string => `${by} ${verb} ${WHAT[p.object_type]} ${quoted(p.object_label)}: ${quoted(p.excerpt)}`;
const commentObject = (ev: { payload: unknown }) => {
  const p = ev.payload as CommentEv;
  return { type: p.object_type === "task" ? "ws_task" : p.object_type === "list" ? "ws_list" : "dh_row", id: p.object_id };
};
const commentData = (p: CommentEv) => ({ comment_id: p.comment_id, object_type: p.object_type, object_id: p.object_id, ...(p.table_id ? { table_id: p.table_id } : {}) });

defineNotification({
  type: NOTIFICATION_TYPES.workspaceCommentMention,
  category: CAT,
  label: "Bạn được nhắc tên trong bình luận",
  description: "Có người nhắc tên bạn (@) trong bình luận trên việc, list hoặc dòng Datahub bạn xem được.",
  on: "ws.comment.changed",
  mandatory: true,
  priority: "important",
  recipients: (ev) => {
    const p = ev.payload as CommentEv;
    return p.state === "deleted" ? [] : p.mention_ids;
  },
  object: commentObject,
  render: (ev, _r, by) => {
    const p = ev.payload as CommentEv;
    return { title: "Bạn được nhắc tên trong một bình luận", body: commentBody(by, p, "nhắc bạn ở"), link: p.link, data: commentData(p) };
  },
});

defineNotification({
  type: NOTIFICATION_TYPES.workspaceCommentReply,
  category: CAT,
  label: "Bình luận của bạn có trả lời",
  description: "Có người trả lời bình luận của bạn.",
  on: "ws.comment.changed",
  recipients: (ev) => {
    const p = ev.payload as CommentEv;
    return p.state === "created" ? one(p.reply_to_id) : [];
  },
  object: commentObject,
  render: (ev, _r, by) => {
    const p = ev.payload as CommentEv;
    return { title: "Có người trả lời bình luận của bạn", body: commentBody(by, p, "trả lời bạn ở"), link: p.link, data: commentData(p) };
  },
});

defineNotification({
  type: NOTIFICATION_TYPES.workspaceComment,
  category: CAT,
  label: "Bình luận mới trên việc hoặc list của bạn",
  description: "Việc: có bình luận mới khi bạn là người giao, người nhận hoặc người theo dõi. List: bạn là Quản lý list. Dòng Datahub chỉ báo người được nhắc tên.",
  on: "ws.comment.changed",
  recipients: (ev) => {
    const p = ev.payload as CommentEv;
    return p.state === "created" && !p.is_private ? p.audience_ids : [];
  },
  object: commentObject,
  render: (ev, _r, by) => {
    const p = ev.payload as CommentEv;
    return { title: p.object_type === "list" ? "Bình luận mới trên list" : "Bình luận mới trên việc", body: commentBody(by, p, "bình luận ở"), link: p.link, data: commentData(p) };
  },
});

// "@" in a Description, a Result or the note of a list (design module10 3.2, 7): only the people newly named since the last save, and only who sees the object.
type ContentMentionEv = z.infer<typeof ContentMentionEvent>;
const REGION_NAME: Record<string, string> = { description: "Mô tả", result: "Kết quả", note: "ghi chú" };
defineNotification({
  type: NOTIFICATION_TYPES.workspaceMention,
  category: CAT,
  label: "Bạn được nhắc tên trong nội dung",
  description: "Có người nhắc tên bạn (@) trong Mô tả, Kết quả của một việc hoặc ghi chú của một list bạn xem được.",
  on: "ws.content.mention",
  recipients: (ev) => {
    const p = ev.payload as ContentMentionEv;
    return p.is_private ? [] : p.mention_ids;
  },
  object: (ev) => {
    const p = ev.payload as ContentMentionEv;
    return { type: p.object_type === "task" ? "ws_task" : "ws_list", id: p.object_id };
  },
  render: (ev, _r, by) => {
    const p = ev.payload as ContentMentionEv;
    return { title: "Bạn được nhắc tên", body: `${by} nhắc bạn ở ${REGION_NAME[p.region]} của ${p.object_type === "list" ? "list" : "việc"} ${quoted(p.object_label)}.`, link: p.link, data: { object_type: p.object_type, object_id: p.object_id, region: p.region } };
  },
});

// Sent by due.ts (no event). `listed` shows the optional ones in the person's settings.
/** Cần xử lý per row (`sendDueByPerson` passes `action`): settled when the task is closed. A grouped notification (over 50 rows) has no object, so only "Xong". */
const CLOSED = ["done", "wont_do", "cancelled"];
defineNotification({ type: NOTIFICATION_TYPES.workspaceDue, category: CAT, action: { perSend: true, resolveOn: [{ event: "ws.task.status_changed", objects: (ev) => { const p = ev.payload as Status; return CLOSED.includes(p.to) ? [{ type: "ws_task", id: p.task_id }] : []; } }] }, label: "Việc đến hạn hoặc quá hạn", description: "Nhắc theo quy tắc hạn của cây: trước hạn, đúng hạn, quá hạn (giờ nhắc 08:30; việc có giờ thì nhắc trước 1 giờ).", mandatory: true, priority: "important", render: () => null });
defineNotification({ type: NOTIFICATION_TYPES.workspaceMeetingSoon, category: CAT, label: "Họp sắp bắt đầu", description: "Nhắc trước giờ bắt đầu của buổi họp 15 phút.", listed: true, priority: "important", render: () => null });
defineNotification({ type: NOTIFICATION_TYPES.workspaceWorkloadWarn, category: CAT, label: "Ngày vượt giờ làm", description: "Trong 7 ngày tới có ngày việc và họp đã xếp vượt giờ làm của ngày (tính ở Workload).", listed: true, render: () => null });
defineNotification({ type: NOTIFICATION_TYPES.workspaceGoogleTimeRefused, category: CAT, label: "Không đổi được giờ việc từ Google Calendar", description: "Bạn kéo giờ việc trên Google nhưng không có quyền sửa giờ việc nên lịch Google được đặt lại.", listed: true, priority: "normal", render: () => null });
defineNotification({ type: NOTIFICATION_TYPES.workspaceGoogleRevoked, category: CAT, label: "Google Calendar cần nối lại", description: "Google đã thu hồi quyền nên các việc đã ghi vào lịch không cập nhật được nữa.", listed: true, priority: "important", render: () => null });
defineNotification({ type: NOTIFICATION_TYPES.workspacePlanSoon, category: CAT, label: "Sắp đến giờ làm việc đã lên lịch", description: "Nhắc trước giờ bắt đầu Lịch làm của một việc 10 phút.", listed: true, render: () => null });
