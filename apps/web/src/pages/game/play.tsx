// /play: the phone of a player (design module14 3, 6, 7, 14; mockup soe-play-mockup-v4.html). PIN, the door (nickname and the boxes of a public game), then the screen
// of the moment. The state is the server's (`game.room.state` and the room stream); this file picks the screen. `?pin=` opens the door at once.
// The page stands alone (no frame of the app) and is open to people who are not signed in: it calls nothing that needs a login.
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useMe } from "@/lib/session";
import "./play.css";
import { prefersReducedMotion, useNow } from "./host-live";
import { type PublicState, phaseOf, serverTime } from "./host-model";
import { usePlayerRoom } from "./play-live";
import { ThemeDecor } from "./decor";
import { themeVars } from "./theme";
import { isKicked, isPin, type JoinOut, joinProblem, type JoinProblem, type LookupOut, lookupErrorText, readMemory, resultOf, roomMemoryKey, type SeatOut, storedAnswer } from "./play-model";
import { DoorForm, LoginScreen, PinStep } from "./play-join";
import { BoardScreen, FinalScreen, IntroScreen, KickedIcon, LobbyScreen, NoticeScreen, PBtn, QuestionScreen, ResultScreen, WaitingScreen } from "./play-screens";
import { Ban } from "lucide-react";

type Joined = { roomId: string; nickname: string; playerId: string; csrf: string | null; state: PublicState; t0: number; t1: number };

const remember = (pin: string, roomId: string) => { try { sessionStorage.setItem(roomMemoryKey(pin), JSON.stringify({ room_id: roomId })); } catch { /* private mode: no memory */ } };
const forget = (pin: string) => { try { sessionStorage.removeItem(roomMemoryKey(pin)); } catch { /* nothing to forget */ } };

/** `game.room.join`; the result is data, so the caller sets the state when the answer comes. */
async function callJoin(pin: string, nickname: string, info?: Record<string, string>): Promise<{ joined: Joined } | { problem: JoinProblem }> {
  try {
    const t0 = Date.now();
    const r = await api<JoinOut>("POST", "/game/rooms/join", { pin, nickname, ...(info && Object.keys(info).length ? { info } : {}) });
    const t1 = Date.now();
    remember(pin, r.room_id);
    return { joined: { roomId: r.room_id, nickname: r.nickname, playerId: r.player_id, csrf: r.csrf, state: r.state, t0, t1 } };
  } catch (e) {
    return { problem: joinProblem(e) };
  }
}

/** A reload brings the person back through the state of the room they were in (it does not pass the PIN guard, which only counts wrong PINs). */
async function callResume(roomId: string): Promise<{ joined: Joined } | { kicked: true } | null> {
  try {
    const t0 = Date.now();
    const r = await api<SeatOut>("GET", `/game/rooms/${roomId}/state`);
    if (!r.you) return null;
    return { joined: { roomId, nickname: r.you.nickname, playerId: r.you.player_id, csrf: r.you.csrf, state: r.state, t0, t1: Date.now() } };
  } catch (e) {
    return isKicked(e) ? { kicked: true } : null;
  }
}

type Door = { look: LookupOut } | { error: string } | { kicked: true } | null;

export function PlayPage() {
  const nav = useNavigate();
  const me = useMe().data ?? null;
  // The router reads `?pin=123456` as a number (JSON), so the value is made a string again before it is judged.
  const search = useSearch({ strict: false }) as { pin?: string | number };
  const raw = search.pin === undefined ? "" : String(search.pin);
  const pin = isPin(raw) ? raw : "";
  const [pinText, setPinText] = useState(pin);
  const [door, setDoor] = useState<Door>(null);
  const [tries, setTries] = useState(0);
  const [problem, setProblem] = useState<JoinProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const [joined, setJoined] = useState<Joined | null>(null);
  const [tone, setTone] = useState("");
  const [theme, setTheme] = useState<string | null>(null);

  // The PIN of the address: first the room this tab was in (a reload), then the door of the PIN.
  useEffect(() => {
    if (!pin) return;
    let dead = false;
    void (async () => {
      const mem = readMemory(sessionStorage, pin);
      if (mem) {
        const r = await callResume(mem.roomId);
        if (dead) return;
        if (r && "joined" in r) { setJoined(r.joined); return; }
        if (r && "kicked" in r) { setDoor({ kicked: true }); return; }
        forget(pin);
      }
      try {
        const look = await api<LookupOut>("GET", `/game/rooms/lookup?pin=${pin}`);
        if (dead) return;
        if (look.room_id && look.nickname) {
          const j = await callJoin(pin, look.nickname);
          if (dead) return;
          if ("joined" in j) { setJoined(j.joined); return; }
        }
        setDoor({ look });
      } catch (e) {
        if (!dead) setDoor({ error: lookupErrorText(e) });
      }
    })();
    return () => {
      dead = true;
      setDoor(null);
      setProblem(null);
    };
  }, [pin, tries]);

  const leave = () => {
    if (pin) forget(pin);
    setJoined(null);
    setDoor(null);
    setProblem(null);
    setPinText("");
    void nav({ to: "/play", search: {} as never, replace: true });
  };
  const toPin = () => {
    if (!isPin(pinText)) return;
    if (pinText === pin) setTries((n) => n + 1);
    else void nav({ to: "/play", search: { pin: pinText } as never, replace: true });
  };
  const join = (nickname: string, info: Record<string, string>) => {
    setBusy(true);
    setProblem(null);
    void callJoin(pin, nickname, info).then((r) => {
      setBusy(false);
      if ("joined" in r) setJoined(r.joined);
      else setProblem(r.problem);
    });
  };

  let body: React.ReactNode;
  if (joined) body = <Room key={joined.roomId} joined={joined} onLeave={leave} onTone={setTone} onTheme={setTheme} />;
  else if (!pin || (door && "error" in door)) body = <PinStep value={pinText} error={door && "error" in door ? door.error : null} busy={false} onChange={setPinText} onSubmit={toPin} />;
  else if (!door) body = <WaitingScreen text="Đang mở phòng" />;
  else if ("kicked" in door) body = <NoticeScreen icon={<KickedIcon aria-hidden />} title="Đã được mời ra khỏi phòng" testid="play-kicked" action={<PBtn primary onClick={leave}>Vào phòng khác</PBtn>} />;
  else if (door.look.login_required) body = <LoginScreen pin={pin} onBack={leave} />;
  else body = <DoorForm key={pin} pin={pin} fields={door.look.fields} account={me ? { full_name: me.user.full_name, email: me.user.email } : null} busy={busy} problem={problem} onBack={leave} onJoin={join} />;
  return <div className={`gp-root ${joined ? tone : ""}`} style={themeVars(joined ? (theme ?? joined.state.theme) : null)} data-theme-id={joined ? (theme ?? joined.state.theme) : undefined} data-testid="play-frame" data-reduced={prefersReducedMotion() ? "1" : undefined}>{joined && <ThemeDecor theme={theme ?? joined.state.theme} />}<div className="gp-col">{body}</div></div>;
}

function Room({ joined, onLeave, onTone, onTheme }: { joined: Joined; onLeave: () => void; onTone: (t: string) => void; onTheme: (t: string | null) => void }) {
  const nav = useNavigate();
  const me0 = useMe().data;
  const { model, me, fatal, kicked, sent, sending, problem, closedAt, submit } = usePlayerRoom(joined.roomId, me0?.user.id ?? null, { state: joined.state, t0: joined.t0, t1: joined.t1, csrf: joined.csrf, playerId: joined.playerId });
  const s = model.state;
  const now = useNow(s?.status === "intro" || s?.status === "question", 100);
  const nickname = me?.nickname ?? joined.nickname;
  const phase = s ? phaseOf(s, serverTime(model.clock, now)) : null;
  const q = s?.question ?? null;
  const sNow = serverTime(model.clock, now);

  let cls = "";
  let body: React.ReactNode;
  if (kicked) body = <NoticeScreen icon={<KickedIcon aria-hidden />} title="Đã được mời ra khỏi phòng" testid="play-kicked" action={<PBtn primary onClick={onLeave}>Vào phòng khác</PBtn>} />;
  else if (fatal && !s) body = <NoticeScreen icon={<Ban aria-hidden />} title={fatal.status === 404 ? "Phòng không còn" : "Không vào được phòng"} testid="play-gone" action={<PBtn primary onClick={onLeave}>Vào phòng khác</PBtn>} />;
  else if (!s || !phase) body = <WaitingScreen text="Đang vào phòng" />;
  else if (phase === "cancelled") body = <NoticeScreen icon={<Ban aria-hidden />} title="Phòng đã huỷ" testid="play-cancelled" action={<PBtn primary onClick={() => void nav({ to: "/gamification" })}>Xong</PBtn>} />;
  else if (phase === "lobby") body = <LobbyScreen s={s} nickname={nickname} />;
  else if (phase === "intro" && q) body = <IntroScreen s={s} q={q} now={sNow} nickname={nickname} />;
  else if (phase === "question" && q) {
    const mine = sent && sent.index === q.index ? sent.answer : me?.current && me.current.question_index === q.index && me.current.answered ? storedAnswer(q, me.current.answer) : null;
    // The numbers of this person are needed to know whether the question was answered before a reload.
    body = me ? <QuestionScreen key={q.index} s={s} q={q} now={sNow} nickname={nickname} sent={mine} sending={sending} problem={problem} closed={closedAt === q.index} onSubmit={(a) => void submit(q.index, a)} /> : <WaitingScreen text="Đang vào phòng" />;
  } else if (phase === "reveal") {
    const r = resultOf(s, me);
    cls = r.kind === "right" ? "ok" : r.kind === "wrong" || r.kind === "timeout" ? "bad" : "";
    body = <ResultScreen s={s} r={r} me={me} nickname={nickname} />;
  } else if (phase === "leaderboard") body = <BoardScreen s={s} me={me && me.seq >= s.seq - 1 ? me : null} nickname={nickname} />;
  else body = <FinalScreen me={me && me.seq >= s.seq ? me : null} nickname={nickname} />;

  useEffect(() => {
    onTone(cls);
    return () => onTone("");
  }, [cls, onTone]);
  const theme = s?.theme ?? null;
  useEffect(() => {
    onTheme(theme);
  }, [theme, onTheme]);

  return (
    <div className="gp-room" data-testid="play-room" data-phase={phase ?? "loading"} data-seq={s?.seq}>
      {body}
      {!model.online && !kicked && <div className="gp-offline" role="status" data-testid="play-offline">Mất kết nối, đang nối lại</div>}
    </div>
  );
}