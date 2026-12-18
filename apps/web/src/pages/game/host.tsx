// /gamification/rooms/:roomId/host: the screen the host projects (design module14 3, 6, 7, 8a, 9; mockup soe-play-mockup-v4.html).
// The state is the server's (`game.room.state` and the room stream); this file chooses the screen of the moment and sends the host's commands.
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { jobFinished } from "@/lib/datahub/api";
import "./host.css";
import { ExportDialog, ResultsDialog, useExportJob } from "./host-export";
import { useNow, prefersReducedMotion } from "./host-live";
import { useHostRoom } from "./host-live";
import { SoundContext, useHostSound } from "./host-audio";
import { type HostPlayer, phaseOf, remainingMs, REVEAL_DELAY_MS } from "./host-model";
import { ThemeDecor } from "./decor";
import { themeVars } from "./theme";
import { BoardScreen, Closed, ConfirmDialog, IntroScreen, LobbyScreen, OfflineBanner, PodiumScreen, QuestionScreen, RevealScreen } from "./host-screens";

type Confirm = { kind: "kick"; player: HostPlayer } | { kind: "cancel" } | { kind: "end" };

export function HostPage() {
  const { roomId } = useParams({ strict: false }) as { roomId: string };
  const nav = useNavigate();
  const { model, fatal, pending, run, serverNow } = useHostRoom(roomId);
  const s = model.state;
  const raw = s?.status;
  const now = useNow(raw === "intro" || raw === "question", 100);
  const sNow = serverNow(now);
  const phase = s ? phaseOf(s, sNow) : null;
  const q = s?.question ?? null;

  const sound = useHostSound({ roomId, phase, secLeft: s && phase === "question" ? Math.ceil(remainingMs(s, sNow) / 1000) : null, joined: s?.player_count ?? 0 });

  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [dialog, setDialog] = useState<"export" | "results" | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const job = useExportJob(jobId);
  const writing = !!jobId && !(job && jobFinished(job));

  const close = () => void nav({ to: "/gamification" });

  // The picture of the question: a link that expires, asked for when the question comes (design module14 4).
  const wantsImage = !!q?.has_image && (phase === "intro" || phase === "question");
  const media = useQuery({
    queryKey: ["game-media", roomId, q?.index],
    queryFn: () => api<{ url: string | null }>("GET", `/game/rooms/${roomId}/media?question_index=${q!.index}`),
    enabled: wantsImage,
    staleTime: 240_000,
    retry: false,
  });
  const imageUrl = media.data?.url ?? null;

  // Time is up: the host's screen calls "reveal" (design module14 6.6), once per state. A host who clicked first, or the room that revealed because everybody answered, wins; the command then fails quietly.
  const revealedSeq = useRef(-1);
  useEffect(() => {
    if (!s || s.status === "lobby" || phaseOf(s, serverNow(Date.now())) !== "question" || !s.deadline) return;
    const seq = s.seq;
    const wait = Math.max(0, Date.parse(s.deadline) + REVEAL_DELAY_MS - serverNow(Date.now()));
    const t = setTimeout(() => {
      if (revealedSeq.current === seq) return;
      revealedSeq.current = seq;
      void run("reveal", { seq });
    }, wait);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s?.seq, s?.status, model.clock]);

  if (fatal && !s) return <div className="gh-root"><div className="gh-stage"><Closed title={(fatal as { status?: number }).status === 404 ? "Phòng không còn" : "Không mở được phòng"} onClose={close} /></div></div>;
  if (!s || !phase) return <div className="gh-root" data-testid="host-frame"><div className="gh-stage"><div className="gh-screen"><div className="gh-center">Đang mở phòng…</div></div></div></div>;
  if (fatal && phase !== "ended") return <ErrorState error={fatal} title="Không mở được phòng" onRetry={close} />;

  const seq = s.seq;
  const act = (c: Parameters<typeof run>[0], b: Record<string, unknown> = {}) => void run(c, { seq, ...b });
  const last = s.question_index + 1 >= s.question_total;

  let screen: React.ReactNode;
  if (phase === "lobby") screen = <LobbyScreen s={s} players={model.players} busy={pending} onLock={() => void run("lock", { locked: !s.lock_join })} onStart={() => act("start")} onCancel={() => setConfirm({ kind: "cancel" })} onKick={(p) => setConfirm({ kind: "kick", player: p })} />;
  else if (phase === "intro" && q) screen = <IntroScreen s={s} q={q} now={sNow} imageUrl={imageUrl} busy={pending} onSkip={() => act("skip")} />;
  else if (phase === "question" && q) screen = <QuestionScreen s={s} q={q} now={sNow} answered={model.answered} imageUrl={imageUrl} busy={pending} onSkip={() => act("skip")} onReveal={() => act("reveal")} />;
  else if (phase === "reveal" && q) screen = <RevealScreen s={s} q={q} busy={pending} onNext={() => act("next")} />;
  else if (phase === "leaderboard") screen = <BoardScreen s={s} prev={model.prevBoard} busy={pending} last={last} onNext={() => act("next")} onEnd={() => setConfirm({ kind: "end" })} />;
  else if (phase === "ended") screen = <PodiumScreen s={s} busy={pending} onExport={() => setDialog("export")} onResults={() => setDialog("results")} onClose={close} />;
  else screen = <Closed title="Phòng đã huỷ" onClose={close} />;

  return (
    <div className="gh-root" data-testid="host-frame" data-phase={phase} data-theme-id={s.theme} style={themeVars(s.theme)} data-reduced={prefersReducedMotion() ? "1" : undefined}>
      <SoundContext.Provider value={sound}>
      <div className="gh-stage">
        <ThemeDecor theme={s.theme} />
        <div className="gh-screen" key={`${phase}-${s.question_index}`}>{screen}</div>
        {!model.online && <OfflineBanner />}
        {writing && !dialog && <div className="gh-toast" data-testid="host-writing">Đang ghi…</div>}
        {confirm?.kind === "kick" && <ConfirmDialog title={`Mời ${confirm.player.nickname} ra khỏi phòng?`} confirm="Mời ra" busy={pending} onNo={() => setConfirm(null)} onYes={() => void run("kick", { player_id: confirm.player.player_id }).then(() => setConfirm(null))} />}
        {confirm?.kind === "cancel" && <ConfirmDialog title="Huỷ phòng?" confirm="Huỷ phòng" busy={pending} onNo={() => setConfirm(null)} onYes={() => void run("end", { seq, cancel: true }).then((v) => { setConfirm(null); if (v) close(); })} />}
        {confirm?.kind === "end" && <ConfirmDialog title="Kết thúc sớm?" text="Các câu còn lại không tính điểm." confirm="Kết thúc" busy={pending} onNo={() => setConfirm(null)} onYes={() => void run("end", { seq }).then(() => setConfirm(null))} />}
        {dialog === "results" && <ResultsDialog roomId={roomId} onClose={() => setDialog(null)} />}
        {dialog === "export" && <ExportDialog roomId={roomId} jobId={jobId} job={job} onStart={setJobId} onClose={() => setDialog(null)} />}
      </div>
      </SoundContext.Provider>
    </div>
  );
}
