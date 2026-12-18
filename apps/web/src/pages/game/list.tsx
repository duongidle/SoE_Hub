// Menu Gamification (design module14 4, 8a): join a room by PIN, my games (mine and shared with me), create, open a room, try, history of the rooms of a game.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { formatRelative } from "@soe/shared";
import { ArrowRight, FlaskConical, Gamepad2, History, MoreHorizontal, Pencil, Play, Plus, Share2 } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { FilterCard, FilterSpacer } from "@/components/ui/filter-bar";
import { Segmented } from "@/components/ui/segmented";
import { Button, errorMessage, ErrorText, Field, Input, Modal, PageTitle } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, NoAccessState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { api, ApiError, apiList, fmtTime } from "@/lib/api";
import { storageAddress } from "@/lib/datahub/api";
import { useMe } from "@/lib/session";
import { CoEditorsDialog } from "@/pages/form/co-editors";
import "./list.css";
import { type GameBrief, gameKeys, listGames } from "./model";
import { themeVars } from "./theme";

const ROOM_STATUS: Record<string, string> = { lobby: "Đang chờ người chơi", intro: "Đang chơi", question: "Đang chơi", reveal: "Đang chơi", leaderboard: "Đang chơi", ended: "Đã kết thúc", cancelled: "Đã huỷ" };
const isLive = (s: string) => !["ended", "cancelled"].includes(s);

interface RoomBrief { room_id: string; pin: string; status: string; host_id: string; host_name: string; players: number; created_at: string; ended_at: string | null; exported_at: string | null; is_mine: boolean }
interface Results {
  room: { id: string; pin: string; status: string; host_name: string; created_at: string; ended_at: string | null; exported_at: string | null; question_total: number };
  fields: { key: string; label: string; required: boolean }[];
  players: { player_id: string; user_id: string | null; info: Record<string, string>; nickname: string; full_name: string; score: number; rank: number; correct_count: number; answered_count: number; kicked: boolean }[];
  questions: { index: number; id: string; label: string; kind: string; skipped: boolean; answered: number; right: number; wrong: number }[];
}

const pinText = (pin: string) => (pin.length === 6 ? `${pin.slice(0, 3)} ${pin.slice(3)}` : pin);

/** The PIN box on top of the menu: the first thing a player does. */
function JoinBand() {
  const nav = useNavigate();
  const [pin, setPin] = useState("");
  const ok = /^\d{6}$/.test(pin);
  return (
    <form className="gl-join" onSubmit={(e) => { e.preventDefault(); if (ok) void nav({ to: "/play", search: { pin } as never }); }} data-testid="join-band">
      <span className="gl-join-t"><Gamepad2 aria-hidden />SoE Play</span>
      <input value={pin} inputMode="numeric" autoComplete="off" maxLength={6} placeholder="Mã PIN" aria-label="Mã PIN" onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} data-testid="join-pin" />
      <button type="submit" disabled={!ok} data-testid="join-submit">Vào phòng <ArrowRight size={18} aria-hidden /></button>
    </form>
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
    <Modal title="Tạo game" open onClose={onClose} maxWidth="max-w-sm" dirty={!!name.trim()}
      footer={<div className="-mx-6 -my-3.5 flex justify-end gap-2 bg-sidebar px-6 py-3.5"><Button type="button" variant="ghost" onClick={onClose}>Huỷ</Button><Button type="submit" form="create-game-form" loading={m.isPending} disabled={!name.trim()} data-testid="game-create-submit">Tạo game</Button></div>}>
      <form id="create-game-form" className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (name.trim()) m.mutate(); }}>
        <Field label="Tên game" required><Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} data-testid="game-name" autoFocus /></Field>
        <ErrorText error={m.error} />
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
                <table className="w-full min-w-max text-sm" data-testid="game-results-players">
                  <thead><tr className="border-b border-border-soft text-left text-xs text-muted-foreground"><th className="px-3 py-2">Hạng</th><th className="px-3 py-2">Biệt danh</th>{!d.fields.some((f) => f.key === "full_name") && <th className="px-3 py-2">Họ tên</th>}{d.fields.map((f) => <th key={f.key} className="px-3 py-2">{f.label}</th>)}<th className="px-3 py-2 text-right">Điểm</th><th className="px-3 py-2 text-right">Câu đúng</th></tr></thead>
                  <tbody>
                    {d.players.map((p) => (
                      <tr key={p.player_id} className="border-b border-border-soft last:border-b-0">
                        <td className="num px-3 py-1.5">{p.kicked ? "—" : p.rank}</td>
                        <td className="px-3 py-1.5 font-medium">{p.nickname}</td>
                        {!d.fields.some((f) => f.key === "full_name") && <td className="px-3 py-1.5">{p.full_name}</td>}
                        {d.fields.map((f) => <td key={f.key} className="px-3 py-1.5" data-testid={`result-info-${f.key}`}>{p.info[f.key] ?? ""}</td>)}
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

/** The cover of a card: the picture of the first question that has one, else the SoE Play gradient. */
function Cover({ g }: { g: GameBrief }) {
  const link = useQuery({ queryKey: ["game-image", g.id, g.cover_image], enabled: !!g.cover_image, staleTime: 4 * 60_000, retry: false, queryFn: () => api<{ url: string }>("GET", `/game/games/${g.id}/files/${g.cover_image}/download-url`) });
  const src = link.data ? storageAddress(link.data.url) : null;
  return (
    <Link to="/gamification/$id" params={{ id: g.id }} className="gl-cover" style={themeVars(g.theme)} data-theme-id={g.theme} tabIndex={-1} aria-hidden>
      {src ? <img src={src} alt="" loading="lazy" /> : <Gamepad2 aria-hidden />}
      <span className="gl-count">{g.question_count} câu</span>
    </Link>
  );
}

function GameCard({ g, onHistory, onShare }: { g: GameBrief; onHistory: () => void; onShare: () => void }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const published = g.published_version > 0;
  const open = useMutation({
    mutationFn: (trial: boolean) => api<{ state: { room_id: string } }>("POST", "/game/rooms", { form_id: g.id, trial }),
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: gameKeys.list }); void nav({ to: "/gamification/rooms/$roomId/host", params: { roomId: r.state.room_id } }); },
    onError: (e) => notify.error(errorMessage(e)),
  });
  const edit = () => void nav({ to: "/gamification/$id", params: { id: g.id } });
  return (
    <li className="gl-card" data-testid="game-row">
      <Cover g={g} />
      <div className="flex min-w-0 flex-1 flex-col gap-2 p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={published ? "ok" : "muted"}>{published ? "Đã phát hành" : "Bản nháp"}</Badge>
          {g.role === "editor" ? <Badge tone="info">Được chia sẻ</Badge> : <Badge tone="primary">Của tôi</Badge>}
          {published && g.has_unpublished && <Badge tone="warn">Có thay đổi chưa phát hành</Badge>}
        </div>
        <Link to="/gamification/$id" params={{ id: g.id }} className="block truncate rounded text-base font-semibold hover:text-primary" aria-label={`Sửa game ${g.name}`}>{g.name}</Link>
        <p className="truncate text-xs text-muted-foreground">
          {g.role === "editor" ? `Chủ: ${g.owner_name} · ` : ""}{g.last_played_at ? `Chơi gần nhất ${formatRelative(g.last_played_at)}` : "Chưa chơi"}
        </p>
        <div className="mt-auto flex items-center gap-1.5 pt-1 [&_button]:whitespace-nowrap">
          {published && g.live_room_id ? (
            <Button onClick={() => void nav({ to: "/gamification/rooms/$roomId/host", params: { roomId: g.live_room_id! } })} data-testid="game-live"><Play size={14} aria-hidden /> Vào phòng đang mở</Button>
          ) : published ? (
            <Button onClick={() => open.mutate(false)} loading={open.isPending && open.variables === false} disabled={open.isPending} data-testid="game-open"><Play size={14} aria-hidden /> Mở phòng</Button>
          ) : (
            <Button onClick={edit} data-testid="game-edit"><Pencil size={14} aria-hidden /> Sửa</Button>
          )}
          {published && <Button variant="secondary" onClick={() => open.mutate(true)} loading={open.isPending && open.variables === true} disabled={open.isPending} data-testid="game-trial"><FlaskConical size={14} aria-hidden /> Chơi thử</Button>}
          <span className="flex-1" />
          <Menu trigger={<Button variant="ghost" className="!px-2" aria-label={`Thao tác với ${g.name}`} data-testid="game-menu"><MoreHorizontal size={18} aria-hidden /></Button>}>
            {published && <MenuItem onSelect={edit} data-testid="game-edit"><Pencil size={14} aria-hidden /> Sửa</MenuItem>}
            <MenuItem onSelect={onHistory} data-testid="game-history"><History size={14} aria-hidden /> Lịch sử phòng</MenuItem>
            <MenuItem onSelect={onShare} data-testid="game-share"><Share2 size={14} aria-hidden /> Chia sẻ</MenuItem>
          </Menu>
        </div>
      </div>
    </li>
  );
}

type Scope = "all" | "mine" | "shared";

export function GamesPage() {
  const me = useMe().data;
  const q = useQuery({ queryKey: gameKeys.list, queryFn: listGames, retry: false });
  const [creating, setCreating] = useState(false);
  const [history, setHistory] = useState<GameBrief | null>(null);
  const [sharing, setSharing] = useState<GameBrief | null>(null);
  const [scope, setScope] = useState<Scope>("all");
  const denied = q.error instanceof ApiError && q.error.status === 403;
  const items = q.data ?? [];
  const mine = items.filter((g) => g.role === "owner");
  const shown = scope === "mine" ? mine : scope === "shared" ? items.filter((g) => g.role === "editor") : items;
  return (
    <div className="flex flex-col gap-5">
      <PageTitle actions={denied ? undefined : <Button onClick={() => setCreating(true)} data-testid="new-game"><Plus size={14} aria-hidden /> Tạo game</Button>}>Gamification</PageTitle>
      {!denied && (
        <FilterCard>
          <Segmented label="Lọc game" value={scope} onChange={(v) => setScope(v as Scope)} testid="game-scope"
            items={[{ value: "all", label: "Tất cả", count: items.length }, { value: "mine", label: "Của tôi", count: mine.length }, { value: "shared", label: "Được chia sẻ", count: items.length - mine.length }]} />
          <FilterSpacer />
        </FilterCard>
      )}
      <JoinBand />
      {q.isLoading ? (
        <div className="gl-grid" aria-busy="true" aria-label="Đang tải danh sách game">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-60" />)}</div>
      ) : denied ? (
        <NoAccessState title="Chưa có quyền tạo game" hint="Cần quyền tạo form. Vẫn vào phòng bằng mã PIN được." />
      ) : q.error ? (
        <ErrorState error={q.error} title="Không tải được danh sách game" onRetry={() => void q.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title="Chưa có game nào" icon={Gamepad2} cta={{ label: "Tạo game", onClick: () => setCreating(true), icon: <Plus size={16} aria-hidden /> }} />
      ) : shown.length === 0 ? (
        <EmptyState title="Không có game nào ở mục này" icon={Gamepad2} />
      ) : (
        <ul className="gl-grid" data-testid="game-list">
          {shown.map((g) => <GameCard key={g.id} g={g} onHistory={() => setHistory(g)} onShare={() => setSharing(g)} />)}
        </ul>
      )}
      {creating && <CreateDialog onClose={() => setCreating(false)} />}
      {history && <HistoryDialog game={history} onClose={() => setHistory(null)} />}
      {sharing && me && <CoEditorsDialog formId={sharing.id} me={me.user.id} name={sharing.name} onClose={() => setSharing(null)} onLeft={() => void 0} />}
    </div>
  );
}
