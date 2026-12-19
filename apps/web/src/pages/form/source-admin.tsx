// Admin, Cài đặt hệ thống: which data sources a Dynamic Form may use. One switch for "API bên ngoài" and one for each internal API (design module7 7S-4, Admin).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button, ErrorText } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";

interface SourceSettings { external_enabled: boolean; internal_apis: { operation: string; label: string; enabled: boolean }[] }
/** The settings that this card shows (the generic list of settings leaves them out). */
export const FORM_SOURCE_SETTING_KEYS = ["form.external_enabled", "form.internal_apis"];

export function FormSourceSettings() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["form-admin", "source-settings"], queryFn: () => api<SourceSettings>("GET", "/form-admin/source-settings") });
  const set = useMutation({
    mutationFn: (body: { external_enabled?: boolean; internal_apis?: Record<string, boolean> }) => api<SourceSettings>("PUT", "/form-admin/source-settings", body),
    onSuccess: (d) => qc.setQueryData(["form-admin", "source-settings"], d),
  });
  const d = q.data;
  return (
    <Card data-testid="form-source-settings">
      <CardHeader><CardTitle>Nguồn dữ liệu của Dynamic Form</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <ErrorText error={q.error ?? set.error} />
        {q.isError && <div><Button variant="secondary" onClick={() => void q.refetch()}>Thử lại</Button></div>}
        {q.isPending && <div className="flex flex-col gap-3" aria-busy="true" aria-label="Đang tải" data-testid="form-source-loading"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>}
        {d && (
          <>
            <Switch checked={d.external_enabled} disabled={set.isPending} onChange={(v) => set.mutate({ external_enabled: v })} label="API bên ngoài trong Dynamic Form" hint="Tắt thì form không gọi được API ngoài; các nguồn đã tạo báo lỗi." testid="form-external-switch" />
            <div className="flex flex-col gap-2 border-t border-border-soft pt-3">
              <span className="font-medium">API nội bộ</span>
              {d.internal_apis.map((a) => (
                <Switch key={a.operation} checked={a.enabled} disabled={set.isPending} onChange={(v) => set.mutate({ internal_apis: { [a.operation]: v } })} label={a.label} hint={a.operation} testid={"form-internal-" + a.operation} />
              ))}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
