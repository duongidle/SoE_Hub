import { useMutation, useQuery } from "@tanstack/react-query";
import { Plus, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Button, ErrorText, Field, Input, Modal, Select } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { Tip } from "@/components/ui/tooltip";
import { api } from "@/lib/api";
import { idToPath } from "@soe/shared";
import type { FormBrief } from "../form/model";

const Q = (id: string, input: string, label: string, extra: Record<string, unknown> = {}) => ({ id, type: "question", input, label, ...extra });
/** First draft of a form made from the plan editor: right kind, the hidden "Người điền" (or the grading params). The Form editor finishes and publishes it. */
function seedConfig(kind: "form" | "quiz" | "grading", title: string) {
  const blocks = kind === "grading"
    ? [Q("duoc_cham", "user", "Người được chấm", { hidden: true, param: "nguoi_duoc_cham" }), Q("buoi", "text", "Buổi", { hidden: true, param: "buoi" }), Q("tc1", "scale", "Tiêu chí 1", { scale: { min: 1, max: 5 }, required: true }), Q("tinh", "checkbox", "Tính vào trung bình", { default: true })]
    : [Q("nguoi", "user", "Người điền", { hidden: true, fill_self: true }), ...(kind === "quiz" ? [] : [Q("noi_dung", "long_text", "Nội dung")])];
  return { schema: "soe-form/1", title, description: "", appearance: {}, blocks, ...(kind === "quiz" ? { quiz: { enabled: true, scale: "100", pass: { type: "points", value: 80 }, max_attempts: 2, show: "score" } } : {}) };
}

export function NewFormDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (f: FormBrief) => void }) {
  const [kind, setKind] = useState<"form" | "quiz" | "grading">("form");
  const [name, setName] = useState("");
  const targets = useQuery({ queryKey: ["form-targets"], queryFn: () => api<{ datahub_id: string; datahub_name: string }[]>("GET", "/forms/target-tables") });
  const [dh, setDh] = useState("");
  const dhId = dh || targets.data?.[0]?.datahub_id || "";
  const m = useMutation({
    mutationFn: async () => {
      const f = await api<FormBrief>("POST", "/forms", { name: name.trim(), datahub_id: dhId });
      await api("PUT", `/forms/${f.id}/draft`, { config: seedConfig(kind, name.trim()) });
      return f;
    },
    onSuccess: (f) => { window.open(`/form/${idToPath(f.id)}`, "_blank", "noopener"); notify.ok("Đã tạo form. Soạn và xuất bản ở tab mới."); onCreated(f); },
  });
  return (
    <Modal title="Tạo form mới" open onClose={onClose}>
      <div className="flex flex-col gap-3">
        <Field label="Loại form"><Select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} data-testid="newform-kind"><option value="form">Form thường (Q&A, thu hoạch, báo cáo ngày)</option><option value="quiz">Bài kiểm tra</option><option value="grading">Phiếu chấm</option></Select></Field>
        <Field label="Tên form" required><Input value={name} onChange={(e) => setName(e.target.value)} data-testid="newform-name" /></Field>
        <Field label="Datahub chứa bảng"><Select value={dhId} onChange={(e) => setDh(e.target.value)}>{(targets.data ?? []).map((d) => <option key={d.datahub_id} value={d.datahub_id}>{d.datahub_name}</option>)}</Select></Field>
        <ErrorText error={m.error ?? targets.error} />
        <div className="flex justify-between gap-2"><Button variant="secondary" onClick={onClose}>Huỷ</Button><Button disabled={!name.trim() || !dhId} loading={m.isPending} onClick={() => m.mutate()} data-testid="newform-ok">Tạo và mở trình soạn</Button></div>
      </div>
    </Modal>
  );
}

export function FormPick({ value, onChange, forms, reload, onNew, label }: { value: string | null | undefined; onChange: (v: string | null) => void; forms: FormBrief[]; reload: () => void; onNew: () => void; label?: string }) {
  const [spin, setSpin] = useState(false);
  const refresh = () => {
    setSpin(true);
    reload();
    setTimeout(() => setSpin(false), 700);
  };
  // The two square buttons sit in the same row as the select, inside the field: the label above and an error below stay in line with the select.
  const sq = "!size-11 shrink-0 !p-0 sm:!size-9";
  return (
    <div className="min-w-[min(100%,18rem)] flex-1">
    <Field label={label ?? "Form gắn"}>
      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1"><Select value={value ?? ""} onChange={(e) => onChange(e.target.value || null)} data-testid="form-pick">
          <option value="">Không gắn form</option>
          {forms.map((f) => <option key={f.id} value={f.id}>{f.name}{f.status === "draft" ? " (chưa xuất bản)" : ""}</option>)}
        </Select></div>
        <Tip label="Làm mới danh sách form"><Button variant="secondary" className={sq} onClick={refresh} aria-label="Làm mới danh sách form" data-testid="form-refresh"><RefreshCw size={16} aria-hidden className={spin ? "animate-spin motion-reduce:animate-none" : undefined} /></Button></Tip>
        <Tip label="Tạo form mới"><Button variant="secondary" className={sq} onClick={onNew} aria-label="Tạo form mới" data-testid="form-new"><Plus size={16} aria-hidden /></Button></Tip>
      </div>
    </Field>
    </div>
  );
}
