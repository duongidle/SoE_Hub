import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Button, ErrorText, Field, Input, Modal, Select } from "@/components/ui/form";
import { PeopleField } from "@/components/ui/people-field";
import { notify } from "@/components/ui/toast";
import { api, apiList } from "@/lib/api";
import { disambiguate } from "@/lib/people";
import { useMe } from "@/lib/session";
import { addDays, usePlans, type PlanFull } from "./common";

interface Member { id: string; full_name: string; roles: string[]; leader_id: string | null }

const nextMonday = () => {
  const d = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });
  const wd = new Date(`${d}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(d, wd === 1 ? 0 : (8 - wd) % 7);
};
const isMonday = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T00:00:00Z`).getUTCDay() === 1;

/** Assign a plan to a person. With `plan` the plan is fixed (from the plan list); without it the dialog also asks which template (from the Overview). */
export function AssignDialog({ plan, onClose }: { plan?: PlanFull; onClose: () => void }) {
  const me = useMe().data;
  const nav = useNavigate();
  const qc = useQueryClient();
  const members = useQuery({ queryKey: ["onb", "members"], queryFn: () => apiList<Member>("/org/members?limit=200") });
  const people = (members.data?.data ?? []).filter((m) => m.id !== me?.user.id && m.roles.includes("user"));
  const templates = usePlans("template", !plan);
  const [planId, setPlanId] = useState(plan?.id ?? "");
  const [staff, setStaff] = useState("");
  const [start, setStart] = useState(nextMonday());
  const [followers, setFollowers] = useState<string[]>([]);
  const staffNames = disambiguate(people);
  const [err, setErr] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: () => api<PlanFull>("POST", `/onboarding/plans/${planId}/assign`, { staff_id: staff, start_date: start, ...(followers.length ? { followers } : {}) }),
    onSuccess: async (p) => { await qc.invalidateQueries({ queryKey: ["onb"] }); notify.ok("Đã gắn lộ trình."); onClose(); await nav({ to: "/onboarding/nhan-su/$planId", params: { planId: p.id } }); },
  });
  const go = () => {
    if (!planId) { setErr("Chọn lộ trình."); return; }
    if (!staff) { setErr("Chọn nhân sự."); return; }
    if (!isMonday(start)) { setErr("Ngày bắt đầu phải là thứ Hai."); return; }
    setErr(null); m.mutate();
  };
  return (
    <Modal title={plan ? `Gắn lộ trình: ${plan.name}` : "Gắn lộ trình Onboarding"} open onClose={onClose}>
      <div className="flex flex-col gap-3">
        {!plan && <Field label="Lộ trình mẫu" required><Select value={planId} onChange={(e) => setPlanId(e.target.value)} data-testid="assign-plan"><option value="">Chọn lộ trình mẫu</option>{(templates.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}{t.weeks ? ` (${t.weeks} tuần)` : ""}</option>)}</Select></Field>}
        <Field label="Nhân sự" required><Select value={staff} onChange={(e) => setStaff(e.target.value)} data-testid="assign-staff"><option value="">Chọn người trong team</option>{people.map((p) => <option key={p.id} value={p.id}>{staffNames.get(p.id)}</option>)}</Select></Field>
        <Field label="Ngày bắt đầu (thứ Hai)" required><Input type="date" value={start} onChange={(e) => setStart(e.target.value)} data-testid="assign-start" /></Field>
        <Field label="Người theo dõi (tuỳ chọn)"><PeopleField label="Người theo dõi" value={followers} onChange={setFollowers} teams={false} excludeIds={me ? [me.user.id, staff].filter(Boolean) : staff ? [staff] : []} accept={(p) => !p.roles || p.roles.some((r) => r === "leader" || r === "manager")} testid="assign-followers" /></Field>
        {err && <p className="text-sm text-bad" role="alert">{err}</p>}
        <ErrorText error={m.error} />
        <div className="flex justify-between gap-2"><Button variant="secondary" onClick={onClose}>Huỷ</Button><Button loading={m.isPending} onClick={go} data-testid="assign-ok">Gắn</Button></div>
      </div>
    </Modal>
  );
}
