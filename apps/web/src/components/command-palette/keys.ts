import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { KeyOverrides } from "./shortcuts";

/** Phím tắt đã đổi của người đang đăng nhập (lưu ở máy chủ theo người: `/me/prefs/workhub.keys`). Chưa tải xong thì dùng phím mặc định. */
export const KEYS_QK = ["prefs", "workhub.keys"] as const;
const asOverrides = (v: unknown): KeyOverrides => (v && typeof v === "object" && !Array.isArray(v) ? (v as KeyOverrides) : {});

export function useKeyOverrides(enabled = true) {
  return useQuery({ queryKey: KEYS_QK, enabled, staleTime: Infinity, queryFn: async () => asOverrides((await api<{ value: unknown }>("GET", "/me/prefs/workhub.keys")).value) });
}

export function useSaveKeys() {
  const qc = useQueryClient();
  return async (next: KeyOverrides) => {
    qc.setQueryData(KEYS_QK, next);
    try {
      await api("PUT", "/me/prefs/workhub.keys", { value: next });
    } catch (e) {
      await qc.invalidateQueries({ queryKey: KEYS_QK });
      throw e;
    }
  };
}
