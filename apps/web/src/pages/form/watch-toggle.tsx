// "Nhận thông báo khi có phản hồi mới": the switch of each person on each form (design module7, v1.2). One component for the settings row of the owner
// and the share step of a co-organiser, the two places a person who sees the responses can reach.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@/components/ui/form";
import { Toggle } from "@/components/ui/settings-rows";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";

export const WATCH_LABEL = "Nhận thông báo khi có phản hồi mới";

export function WatchToggle({ formId }: { formId: string }) {
  const qc = useQueryClient();
  const key = ["form-watch", formId] as const;
  const q = useQuery({ queryKey: key, queryFn: () => api<{ enabled: boolean }>("GET", `/forms/${formId}/watch`) });
  const set = useMutation({
    mutationFn: (enabled: boolean) => api<{ enabled: boolean }>("PUT", `/forms/${formId}/watch`, { enabled }),
    onSuccess: (r) => qc.setQueryData(key, r),
    onError: (e) => notify.error(errorMessage(e)),
  });
  return <Toggle checked={set.isPending ? !!set.variables : !!q.data?.enabled} disabled={!q.data} onChange={(v) => set.mutate(v)} label={WATCH_LABEL} testid="notify-new-response-toggle" />;
}
