import { Modal } from "@/components/ui/form";
import { CopyButton } from "../library/common";

/** "Nhờ Claude soạn lại" on the send page: a sentence to copy into the person's own Claude (the hub does not call a model). */
export function AskClaudeDialog({ name, command, onClose }: { name: string; command: string; onClose: () => void }) {
  return (
    <Modal title="Nhờ Claude soạn lại" open onClose={onClose}>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">Hub không tự gọi model. Chép câu này dán vào Claude của cậu (đã bật Kết nối AI), Claude sẽ soạn lại và lưu vào bản nháp.</p>
        <pre className="rounded-[10px] bg-foreground p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-background [overflow-wrap:anywhere]" data-testid="ask-claude-text">{command}</pre>
        <CopyButton variant="primary" getText={() => command}>Sao chép câu lệnh</CopyButton>
        <p className="text-xs text-muted-foreground">Bản nháp: {name}</p>
      </div>
    </Modal>
  );
}
