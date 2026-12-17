// Menu Gamification (design module14 4, 8a): join a room by PIN, my games (mine and shared with me), create, open a room, try, history of the rooms of a game.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { formatRelative } from "@soe/shared";
import { DoorOpen, Gamepad2, History, Pencil, Play, Plus, Share2, FlaskConical } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClass, errorMessage, ErrorText, Field, Input, Modal, PageTitle } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, NoAccessState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api, ApiError, apiList, fmtTime } from "@/lib/api";
import { useMe } from "@/lib/session";
import { CoEditorsDialog } from "@/pages/form/co-editors";
import { type GameBrief, gameKeys, listGames } from "./model";

const ROOM_STATUS: Record<string, string> = { lobby: "Đang chờ người chơi", intro: "Đang chơi", question: "Đang chơi", reveal: "Đang chơi", leaderboard: "Đang chơi", ended: "Đã kết thúc", cancelled: "Đã huỷ" };
const isLive = (s: string) => !["ended", "cancelled"].includes(s);

interface RoomBrief { room_id: string; pin: string; status: string; host_id: string; host_name: string; players: number; created_at: string; ended_at: string | null; exported_at: string | null; is_mine: boolean }
interface Results {
  room: { id: string; pin: string; status: string; host_name: string; created_at: string; ended_at: string | null; exported_at: string | null; question_total: number };
  players: { user_id: string; nickname: string; full_name: string; score: number; rank: number; correct_count: number; answered_count: number; kicked: boolean }[];
  questions: { index: number; id: string; label: string; kind: string; skipped: boolean; answered: number; right: number; wrong: number }[];
}

const pinText = (pin: string) => (pin.length === 6 ? `${pin.slice(0, 3)} ${pin.slice(3)}` : pin);

function JoinDialog({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const [pin, setPin] = useState("");
  const ok = /^\d{6}$/.test(pin);
  return (
    <Modal title="Vào phòng" open onClose={onClose} maxWidth="max-w-sm">
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (ok) { onClose(); void nav({ to: "/play", search: { pin } as never }); } }}>
        <Field label="Mã PIN">
          <Input value={pin} inputMode="numeric" autoComplete="off" maxLength={6} placeholder="000000" onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} data-testid="join-pin" autoFocus />
        </Field>
        <div><Button type="submit" disabled={!ok} data-testid="join-submit">Vào phòng</Button></div>
      </form>
    </Modal>
  );
}

function CreateDialog({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const m = useMutation({
    mutationFn: () => api<{ id: string }>("POST", "/game/games", { name: name.trim() }),
    onSuccess: (g) => { void qc.invalidateQueries({ queryKey: gameKeys.list }); onClose(); void nav({ to: "/gamification/$id", params: { id: g.id } }); },
  });
  return (
    <Modal title="Tạo game" open onClose={onClose} maxWidth="max-w-sm">
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (name.trim()) m.mutate(); }}>
        <Field label="Tên game" required><Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} data-testid="game-name" autoFocus /></Field>
        <ErrorText error={m.error} />
        <div><Button type="submit" loading={m.isPending} disabled={!name.trim()} data-testid="game-create-submit">Tạo game</Button></div>
      </form>
    </Modal>
  );
}

function ResultsDialog({ roomId, onClose }: { roomId: string; onClose: () => void }) {
  const q = useQuery({ queryKey: gameKeys.results(roomId), queryFn: () => api<Results>("GET", `/game/rooms/${roomId}/results`) });
  const d = q.data;
  return (
    <Modal title={d ? `Kết quả phòng ${pinText(d.room.pin)}` : "Kết quả phòng"} open onClose={onClose} maxWidth="max-w-3xl">
      {q.isLoading ? <Skeleton className="h-40" /> : q.error || !d ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : (
        <div className="flex flex-col gap-5" data-testid="game-results">
          <p className="text-sm text-muted-foreground">{d.room.host_name} · {fmtTime(d.room.created_at)} · {d.players.length} người chơi · {d.room.question_total} câu</p>
          <section aria-label="Người chơi">
            <h3 className="mb-1 text-sm font-semibold">Người chơi</h3>
            {d.players.length === 0 ? <p className="text-sm text-muted-foreground">Chưa có người chơi.</p> : (
              <div className="overflow-x-auto rounded-xl border border-border-soft">
                <table className="w-full text-sm">
                  <thead><tr className="border-b border-border-soft text-left text-xs text-muted-foreground"><th className="px-3 py-2">Hạng</th><th className="px-3 py-2">Biệt danh</th><th className="px-3 py-2">Họ tên</th><th className="px-3 py-2 text-right">Điểm</th><th className="px-3 py-2 text-right">Câu đúng</th></tr></thead>
                  <tbody>
                    {d.players.map((p) => (
                      <tr key={p.user_id} className="border-b border-border-soft last:border-b-0">
                        <td className="num px-3 py-1.5">{p.kicked ? "—" : p.rank}</td>
                        <td className="px-3 py-1.5 font-medium">{p.nickname}</td>
                        <td className="px-3 py-1.5">{p.full_name}</td>
                        <td className="num px-3 py-1.5 text-right">{p.score.toLocaleString("vi-VN")}</td>
                        <td className="num px-3 py-1.5 text-right">{p.correct_count}/{p.answered_count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <section aria-label="Từng câu">
            <h3 className="mb-1 text-sm font-semibold">Từng câu</h3>
            <ol className="flex flex-col divide-y divide-border-soft rounded-xl border border-border-soft">
              {d.questions.map((x) => (
                <li key={x.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <span className="num w-6 shrink-0 text-muted-foreground">{x.index + 1}</span>
                  <span className="min-w-0 flex-1 truncate">{x.label || "Chưa có nội dung"}</span>
                  {x.skipped ? <Badge tone="muted">Bỏ qua</Badge> : <span className="num shrink-0 text-xs text-muted-foreground">{x.answered} trả lời · {x.right} đúng · {x.wrong} sai</span>}
                </li>
              ))}
            </ol>
          </section>
        </div>
      )}
    </Modal>
  );
}

function HistoryDialog({ game, onClose }: { game: GameBrief; onClose: () => void }) {
  const [result, setResult] = useState<string | null>(null);
  const nav = useNavigate();
  const q = useQuery({ queryKey: gameKeys.rooms(game.id), queryFn: async () => (await apiList<RoomBrief>(`/game/games/${game.id}/rooms`)).data });
  return (
    <Modal title={`Lịch sử: ${game.name}`} open onClose={onClose} maxWidth="max-w-2xl">
      {q.isLoading ? <Skeleton className="h-32" /> : q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : q.data!.length === 0 ? <EmptyState title="Chưa có phòng nào" icon={History} /> : (
        <ul className="flex flex-col divide-y divide-border-soft" data-testid="room-history">
          {q.data!.map((r) => (
            <li key={r.room_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm" data-testid="room-row">
              <span className="num w-20 shrink-0 font-semibold">{pinText(r.pin)}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{r.host_name} · {r.players} người chơi</span>
                <span className="block text-xs text-muted-foreground" title={fmtTime(r.created_at)}>{formatRelative(r.created_at)} · {ROOM_STATUS[r.status] ?? r.status}{r.exported_at ? " · Đã ghi vào Datahub" : ""}</span>
              </span>
              {isLive(r.status) && r.is_mine ? <Button variant="secondary" onClick={() => { onClose(); void nav({ to: "/gamification/rooms/$roomId/host", params: { roomId: r.room_id } }); }}>Vào phòng</Button> : null}
              <Button variant="secondary" onClick={() => setResult(r.room_id)} data-testid="room-results">Kết quả</Button>
            </li>
          ))}
        </ul>
      )}
      {result && <ResultsDialog roomId={result} onClose={() => setResult(null)} />}
    </Modal>
  );
}

function GameRow({ g, onHistory, onShare }: { g: GameBrief; onHistory: () => void; onShare: () => void }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const published = g.published_version > 0;
  const open = useMutation({
    mutationFn: (trial: boolean) => api<{ state: { room_id: string } }>("POST", "/game/rooms", { form_id: g.id, trial }),
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: gameKeys.list }); void nav({ to: "/gamification/rooms/$roomId/host", params: { roomId: r.state.room_id } }); },
    onError: (e) => notify.error(errorMessage(e)),
  });
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card bg-card p-4 shadow-surface" data-testid="game-row">
      <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary"><Gamepad2 size={18} /></span>
      <Link to="/gamification/$id" params={{ id: g.id }} className="min-w-0 flex-1 basis-48 rounded-lg" aria-label={`Sửa game ${g.name}`}>
        <span className="block truncate text-base font-semibold">{g.name}</span>
        <span className="block truncate text-xs text-muted-foreground">{g.question_count} câu · {g.role === "owner" ? "Cập nhật" : `Chủ: ${g.owner_name} · Cập nhật`} {formatRelative(g.updated_at)}</span>
      </Link>
      <span className="flex flex-wrap items-center gap-1.5">
        {g.role === "editor" && <Badge tone="info">Đồng tổ chức</Badge>}
        <Badge tone={published ? "ok" : "muted"}>{published ? "Đã phát hành" : "Bản nháp"}</Badge>
        {published && g.has_unpublished && <Badge tone="warn">Có thay đổi chưa phát hành</Badge>}
      </span>
      <span className="flex flex-wrap items-center gap-1.5">
        <Button variant="ghost" onClick={onShare} aria-label={`Chia sẻ ${g.name}`} className="!px-2" data-testid="game-share"><Share2 size={16} aria-hidden /></Button>
        <Button variant="ghost" onClick={onHistory} aria-label={`Lịch sử ${g.name}`} className="!px-2" data-testid="game-history"><History size={16} aria-hidden /></Button>
        <Link to="/gamification/$id" params={{ id: g.id }} className={buttonClass({ variant: "secondary" })} data-testid="game-edit"><Pencil size={14} aria-hidden /> Sửa</Link>
        {published && <Button variant="secondary" onClick={() => open.mutate(true)} loading={open.isPending && open.variables === true} disabled={open.isPending} data-testid="game-trial"><FlaskConical size={14} aria-hidden /> Chơi thử</Button>}
        {published && g.live_room_id ? (
          <Button onClick={() => void nav({ to: "/gamification/rooms/$roomId/host", params: { roomId: g.live_room_id! } })} data-testid="game-live"><Play size={14} aria-hidden /> Vào phòng đang mở</Button>
        ) : published ? (
          <Button onClick={() => open.mutate(false)} loading={open.isPending && open.variables === false} disabled={open.isPending} data-testid="game-open"><Play size={14} aria-hidden /> Mở phòng</Button>
        ) : null}
      </span>
    </li>
  );
}

export function GamesPage() {
  const me = useMe().data;
  const q = useQuery({ queryKey: gameKeys.list, queryFn: listGames, retry: false });
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);
  const [history, setHistory] = useState<GameBrief | null>(null);
  const [sharing, setSharing] = useState<GameBrief | null>(null);
  const denied = q.error instanceof ApiError && q.error.status === 403;
  const items = q.data ?? [];
  return (
    <div className="flex flex-col gap-4">
      <PageTitle actions={<>
        <Button variant="secondary" onClick={() => setJoining(true)} data-testid="join-room"><DoorOpen size={14} aria-hidden /> Vào phòng</Button>
        {!denied && <Button onClick={() => setCreating(true)} data-testid="new-game"><Plus size={14} aria-hidden /> Tạo game</Button>}
      </>}>Gamification</PageTitle>
      {q.isLoading ? (
        <div className="flex flex-col gap-3" aria-busy="true" aria-label="Đang tải danh sách game">{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-[74px]" />)}</div>
      ) : denied ? (
        <NoAccessState title="Chưa có quyền tạo game" hint="Cần quyền tạo form. Vẫn vào phòng bằng mã PIN được." />
      ) : q.error ? (
        <ErrorState error={q.error} title="Không tải được danh sách game" onRetry={() => void q.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title="Chưa có game nào" hint="Tạo game đầu tiên để mở phòng." icon={Gamepad2} cta={{ label: "Tạo game", onClick: () => setCreating(true), icon: <Plus size={16} aria-hidden /> }} />
      ) : (
        <ul className="flex flex-col gap-3" data-testid="game-list">
          {items.map((g) => <GameRow key={g.id} g={g} onHistory={() => setHistory(g)} onShare={() => setSharing(g)} />)}
        </ul>
      )}
      {creating && <CreateDialog onClose={() => setCreating(false)} />}
      {joining && <JoinDialog onClose={() => setJoining(false)} />}
      {history && <HistoryDialog game={history} onClose={() => setHistory(null)} />}
      {sharing && me && <CoEditorsDialog formId={sharing.id} me={me.user.id} name={sharing.name} onClose={() => setSharing(null)} onLeft={() => void 0} />}
    </div>
  );
}
