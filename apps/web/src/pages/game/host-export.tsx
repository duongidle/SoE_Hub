// "Ghi ra bảng Datahub" and "Xem kết quả" of the host screen (design module14 9). The server decides who may write where (`game.room.export`):
// the owner of the game picks the tables, anybody else who runs the room writes to the tables the owner chose.
import { useQuery } from "@tanstack/react-query";
import { CircleCheck, Database } from "lucide-react";
import { useEffect, useState } from "react";
import { notify } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api";
import { getJob, type JobDto, jobFinished, listDatahubs } from "@/lib/datahub/api";
import { gameKeys, listGames } from "./model";
import { StageDialog } from "./host-screens";

export interface RoomResults {
  room: { id: string; form_id: string; pin: string; status: string; trial: boolean; host_name: string; created_at: string; ended_at: string | null; exported_at: string | null; question_total: number };
  /** The boxes the door of the room asked (a public game). */
  fields: { key: string; label: string; required: boolean }[];
  players: { player_id: string; user_id: string | null; info: Record<string, string>; nickname: string; full_name: string; score: number; rank: number; correct_count: number; answered_count: number; kicked: boolean }[];
  questions: { index: number; id: string; label: string; kind: string; skipped: boolean; answered: number; right: number; wrong: number }[];
}
export const roomResults = (roomId: string) => api<RoomResults>("GET", `/game/rooms/${roomId}/results`);

export function ResultsDialog({ roomId, onClose }: { roomId: string; onClose: () => void }) {
  const q = useQuery({ queryKey: gameKeys.results(roomId), queryFn: () => roomResults(roomId), retry: false });
  return (
    <StageDialog title="Kết quả phòng">
      {q.error ? <p className="err">{q.error instanceof Error ? q.error.message : "Không tải được kết quả."}</p> : !q.data ? <p className="sub">Đang tải…</p> : (
        <>
          <div className="gh-scroll">
            <table className="gh-tab nowrap" data-testid="host-results-table">
              <thead><tr><th className="num">Hạng</th><th>Biệt danh</th>{!q.data.fields.some((f) => f.key === "full_name") && <th>Họ tên</th>}{q.data.fields.map((f) => <th key={f.key}>{f.label}</th>)}<th className="num">Điểm</th><th className="num">Câu đúng</th></tr></thead>
              <tbody>
                {q.data.players.filter((p) => !p.kicked).map((p) => (
                  <tr key={p.player_id}><td className="num">{p.rank}</td><td>{p.nickname}</td>{!q.data.fields.some((f) => f.key === "full_name") && <td>{p.full_name}</td>}{q.data.fields.map((f) => <td key={f.key} data-testid={`host-info-${f.key}`}>{p.info[f.key] ?? ""}</td>)}<td className="num">{p.score.toLocaleString("vi-VN")}</td><td className="num">{p.correct_count}/{q.data.room.question_total}</td></tr>
                ))}
              </tbody>
            </table>
            <table className="gh-tab">
              <thead><tr><th>Câu</th><th className="num">Trả lời</th><th className="num">Đúng</th><th className="num">Sai</th></tr></thead>
              <tbody>
                {q.data.questions.map((x) => (
                  <tr key={x.id}><td>{x.index + 1}. {x.label}{x.skipped ? " (bỏ qua)" : ""}</td><td className="num">{x.answered}</td><td className="num">{x.right}</td><td className="num">{x.wrong}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <div className="acts"><button type="button" className="gh-btn" onClick={onClose} data-testid="host-results-close">Đóng</button></div>
    </StageDialog>
  );
}

type Mode = "game" | "pick";

/** Follows one export job until it ends ("Đang ghi…", then the result as a toast). */
export function useExportJob(jobId: string | null) {
  const q = useQuery({ queryKey: ["game-export-job", jobId], queryFn: () => getJob(jobId!), enabled: !!jobId, refetchInterval: (s) => (s.state.data && jobFinished(s.state.data) ? false : 1000), retry: false });
  const job = q.data;
  const done = !!job && jobFinished(job);
  useEffect(() => {
    if (!done || !job) return;
    if (job.status === "done") notify.ok("Đã ghi kết quả ra Datahub.");
    else if (job.status === "failed") notify.error(job.error ?? "Không ghi được kết quả.");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);
  return job;
}

export function ExportDialog({ roomId, onClose, jobId, job, onStart }: { roomId: string; onClose: () => void; jobId: string | null; job: JobDto | undefined; onStart: (jobId: string) => void }) {
  const results = useQuery({ queryKey: gameKeys.results(roomId), queryFn: () => roomResults(roomId), retry: false });
  const games = useQuery({ queryKey: gameKeys.list, queryFn: listGames });
  const hubs = useQuery({ queryKey: ["datahubs", "mine"], queryFn: () => listDatahubs("mine") });
  const isOwner = !!results.data && games.data?.find((g) => g.id === results.data!.room.form_id)?.role === "owner";
  const [mode, setMode] = useState<Mode>("game");
  const [needTarget, setNeedTarget] = useState(false);
  const [hubId, setHubId] = useState("");
  const [sumId, setSumId] = useState("");
  const [detId, setDetId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const tables = (hubs.data ?? []).flatMap((h) => h.tables.filter((t) => t.kind !== "merged").map((t) => ({ id: t.id, label: `${h.name} / ${t.name}` })));
  const writing = !!jobId && !(job && jobFinished(job));
  const finished = !!job && jobFinished(job);

  const body = (): Record<string, string> | null => {
    if (!isOwner || (mode === "game" && !needTarget)) return {};
    if (mode === "game") return hubId ? { datahub_id: hubId } : null;
    return sumId && detId && sumId !== detId ? { summary_table_id: sumId, detail_table_id: detId } : null;
  };
  const ready = body() !== null;

  const send = async () => {
    const b = body();
    if (!b) return;
    setSending(true);
    setError(null);
    try {
      const j = await api<{ id: string }>("POST", `/game/rooms/${roomId}/export`, b);
      onStart(j.id);
    } catch (e) {
      if (e instanceof ApiError && e.details?.reason === "export_running" && typeof e.details.job_id === "string") {
        onStart(e.details.job_id);
      } else if (e instanceof ApiError && e.details?.reason === "no_target" && isOwner) {
        setNeedTarget(true);
        setError(null);
      } else setError(e instanceof Error ? e.message : "Không ghi được.");
    } finally {
      setSending(false);
    }
  };

  const loading = results.isLoading || games.isLoading;
  return (
    <StageDialog title="Ghi kết quả ra bảng Datahub" label="Ghi kết quả ra Datahub">
      {results.error ? <p className="err">{results.error instanceof Error ? results.error.message : "Không tải được phòng."}</p> : loading ? <p className="sub">Đang tải…</p> : (
        <>
          {isOwner ? (
            <>
              <button type="button" className={`gh-opt${mode === "game" ? " on" : ""}`} onClick={() => setMode("game")} disabled={writing} data-testid="host-export-game">
                <span className="rd" />
                <span>
                  <b>Bảng của game này</b>
                  <span className="sub">{needTarget ? "Chưa có bảng kết quả. Chọn datahub để tạo hai bảng mới." : "Ghi tiếp vào hai bảng Tổng kết và Chi tiết của game."}</span>
                  {mode === "game" && needTarget && (
                    <select className="gh-sel" value={hubId} onChange={(e) => setHubId(e.target.value)} aria-label="Datahub" data-testid="host-export-hub">
                      <option value="">Chọn datahub</option>
                      {(hubs.data ?? []).map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
                    </select>
                  )}
                </span>
              </button>
              <button type="button" className={`gh-opt${mode === "pick" ? " on" : ""}`} onClick={() => setMode("pick")} disabled={writing} data-testid="host-export-pick">
                <span className="rd" />
                <span>
                  <b>Bảng có sẵn</b>
                  <span className="sub">Hệ thống thêm cột còn thiếu.</span>
                  {mode === "pick" && (
                    <>
                      <select className="gh-sel" value={sumId} onChange={(e) => setSumId(e.target.value)} aria-label="Bảng Tổng kết" data-testid="host-export-sum"><option value="">Bảng Tổng kết</option>{tables.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select>
                      <select className="gh-sel" value={detId} onChange={(e) => setDetId(e.target.value)} aria-label="Bảng Chi tiết" data-testid="host-export-det"><option value="">Bảng Chi tiết</option>{tables.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select>
                    </>
                  )}
                </span>
              </button>
            </>
          ) : (
            <p>Ghi vào hai bảng kết quả mà chủ game đã chọn.</p>
          )}
          {error && <p className="err" role="alert" data-testid="host-export-error">{error}</p>}
          {writing && <p className="gh-line" data-testid="host-export-writing"><Database aria-hidden />Đang ghi… {job ? `${job.progress.done}/${job.progress.total}` : ""}</p>}
          {finished && job!.status === "done" && <p className="gh-line" data-testid="host-export-done"><CircleCheck aria-hidden style={{ color: "#15803d" }} />Đã ghi xong.</p>}
          {finished && job!.status !== "done" && <p className="err">{job!.error ?? "Không ghi được kết quả."}</p>}
        </>
      )}
      <div className="acts">
        <button type="button" className="gh-btn" onClick={onClose} data-testid="host-export-close">{finished ? "Đóng" : "Huỷ"}</button>
        {!finished && <button type="button" className="gh-btn p" onClick={() => void send()} disabled={loading || !!results.error || writing || sending || !ready} data-testid="host-export-go">{writing || sending ? "Đang ghi…" : "Ghi kết quả"}</button>}
      </div>
    </StageDialog>
  );
}
