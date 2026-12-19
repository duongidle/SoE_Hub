import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { ApiError, api } from "./api";
import { liveThrottle } from "./live-sync";
import { refreshWs } from "./ws-scopes";

export interface UserView {
  id: string;
  kind: string;
  email: string | null;
  full_name: string;
  title: string | null;
  phone: string | null;
  roles: string[];
  guest_preset: "sale" | "data" | null;
  status: "inactive" | "active" | "locked";
  manager_id: string | null;
  leader_id: string | null;
  last_login_at: string | null;
  version: number;
}

export interface Me {
  user: UserView;
  permissions: string[];
  must_set_password: boolean;
  has_password: boolean;
  via: string;
}

/** The signed-in person, or null. */
export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      try {
        return await api<Me>("GET", "/auth/me");
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 60_000,
    retry: false,
  });
}

export function can(me: Me | null | undefined, permission: string): boolean {
  return !!me?.permissions.includes(permission);
}

/** A signal from the live stream: the event name and the id of the object it is about (a table id for datahub events). Never data. */
export interface LiveSignal {
  event: string;
  aggregate_id: string | null;
}

/** Screens that need the raw signals (an open table) listen here instead of opening a second stream. */
export const liveBus = new EventTarget();

const WS_TASK_SIGNALS = ["ws.task.created", "ws.task.updated", "ws.task.status_changed", "ws.task.due_request"];
const WS_STRUCTURE_SIGNALS = ["ws.list.changed", "ws.folder.changed"];

const DATAHUB_SIGNALS = ["datahub.row.created", "datahub.row.updated", "datahub.row.deleted", "datahub.row.restored", "datahub.formula.recalculated", "datahub.structure.changed", "datahub.share.changed", "datahub.merge.synced", "metrics.data.changed"];

/** Listens to the SSE stream and refreshes the matching queries (signals only, never data). */
export function useLiveUpdates(enabled: boolean) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    const es = new EventSource("/api/v1/events");
    // Tín hiệu dồn nhau được gộp theo khoá (lần đầu chạy ngay, phần dồn trong 1 giây thành một lần cuối): thay đổi của người khác vẫn tới trong khoảng 1 đến 2 giây.
    const throttle = liveThrottle(qc);
    const on = (name: string, keys: string[][]) =>
      es.addEventListener(name, () => {
        for (const k of keys) throttle.trigger(JSON.stringify(k), () => void qc.invalidateQueries({ queryKey: k }));
      });
    on("notification.notification.created", [["notifications"], ["unread"]]);
    on("notification.action.changed", [["notifications"], ["unread"]]);
    on("org.member.changed", [["org"], ["me"]]);
    on("auth.token.requested", [["admin-tokens"], ["tokens"]]);
    on("auth.token.decided", [["admin-tokens"], ["tokens"]]);
    on("guest.grant.changed", [["grants"]]);
    on("system.setting.changed", [["settings"]]);
    // Tín hiệu về việc: chỉ tải lại nhóm việc; chi tiết/lịch sử của việc khác chỉ bị đánh dấu cũ. Mã việc lấy từ tín hiệu, gom lại giữa các lần chạy.
    const touched = new Set<string>();
    let touchedAll = false;
    const flushWork = () => {
      const ids = [...touched];
      const all = touchedAll || ids.length === 0;
      touched.clear();
      touchedAll = false;
      void refreshWs(qc, { tasks: all ? "all" : ids });
    };
    for (const name of WS_TASK_SIGNALS) {
      es.addEventListener(name, (ev) => {
        try {
          const id = (JSON.parse((ev as MessageEvent<string>).data) as LiveSignal).aggregate_id;
          if (id) touched.add(id);
          else touchedAll = true;
        } catch {
          touchedAll = true;
        }
        throttle.trigger("ws:work", flushWork);
      });
    }
    // Bình luận: mã trong tín hiệu là của bình luận, không phải của việc, nên không biết việc nào: tải lại nhóm việc.
    es.addEventListener("ws.comment.changed", () => {
      touchedAll = true;
      throttle.trigger("ws:work", flushWork);
    });
    // List, thư mục: có thể đổi quyền xem, tên, số việc: tải lại cả cấu trúc.
    for (const name of WS_STRUCTURE_SIGNALS) es.addEventListener(name, () => throttle.trigger("ws:structure", () => void refreshWs(qc, { structure: true, tasks: "all" })));
    // The Lịch (module 10 8.3): a change of my Google calendar reloads the menu Lịch, the Google events of Workhub and the workload.
    on("ws.calendar.changed", [["calendar"], ["google", "events"]]);
    es.addEventListener("ws.calendar.changed", () => throttle.trigger("ws:structure", () => void refreshWs(qc, { structure: true, tasks: "all" })));
    on("datahub.structure.changed", [["datahubs"], ["datahub"], ["dh-table"], ["dh-limits"]]);
    on("datahub.share.changed", [["datahubs"], ["datahub"], ["dh-table"]]);
    on("datahub.merge.synced", [["dh-merge"], ["datahubs"], ["datahub"], ["dh-table"]]);
    for (const name of DATAHUB_SIGNALS) {
      es.addEventListener(name, (ev) => {
        try {
          const d = JSON.parse((ev as MessageEvent<string>).data) as LiveSignal;
          liveBus.dispatchEvent(new CustomEvent<LiveSignal>("signal", { detail: { event: name, aggregate_id: d.aggregate_id } }));
        } catch {
          /* a signal we cannot read is ignored */
        }
      });
    }
    return () => es.close();
  }, [enabled, qc]);
}
