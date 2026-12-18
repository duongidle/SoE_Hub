// /play: the phone of a player (design module14 3, 6, 7; mockup soe-play-mockup-v4.html). PIN, nickname, then the screen of the moment.
// The state is the server's (`game.room.state` and the room stream); this file picks the screen. `?pin=` opens the nickname step at once.
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { useMe } from "@/lib/session";
import "./play.css";
import { prefersReducedMotion, useNow } from "./host-live";
import { type PublicState, phaseOf, serverTime } from "./host-model";
import { usePlayerRoom } from "./play-live";
import { ThemeDecor } from "./decor";
import { themeVars } from "./theme";
import { cleanNickname, cleanPin, isPin, type JoinOut, joinErrorText, NICKNAME_MAX, readMemory, resultOf, roomMemoryKey, storedAnswer } from "./play-model";
import { Bar, BoardScreen, FinalScreen, IntroScreen, KickedIcon, LobbyScreen, NoticeScreen, PBtn, QuestionScreen, ResultScreen, WaitingScreen } from "./play-screens";
import { ArrowLeft, Ban } from "lucide-react";

/** `game.room.join`; the result is data, so the caller sets the state when the answer comes. */
async function callJoin(pin: string, nickname: string): Promise<{ joined: Joined } | { error: string }> {
  try {
    const t0 = Date.now();
    const r = await api<JoinOut>("POST", "/game/rooms/join", { pin, nickname });
    const t1 = Date.now();
    try { sessionStorage.setItem(roomMemoryKey(pin), JSON.stringify({ nickname: r.nickname })); } catch { /* private mode: no memory */ }
    return { joined: { roomId: r.room_id, nickname: r.nickname, state: r.state, t0, t1 } };
  } catch (e) {
    return { error: joinErrorText(e) };
  }
}

type Joined = { roomId: string; nickname: string; state: PublicState; t0: number; t1: number };

export function PlayPage() {
  const nav = useNavigate();
  // The router reads `?pin=123456` as a number (JSON), so the value is made a string again before it is judged.
  const search = useSearch({ strict: false }) as { pin?: string | number };
  const raw = search.pin === undefined ? "" : String(search.pin);
  const pin = isPin(raw) ? raw : "";
  const [pinText, setPinText] = useState(pin);
  const [nick, setNick] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [joined, setJoined] = useState<Joined | null>(null);
  const auto = useRef("");
  const [tone, setTone] = useState("");
  const [theme, setTheme] = useState<string | null>(null);

  const take = (r: { joined: Joined } | { error: string }) => {
    setBusy(false);
    if ("joined" in r) setJoined(r.joined);
    else setError(r.error);
  };
  const join = (p: string, nickname: string) => {
    setBusy(true);
    setError(null);
    void callJoin(p, nickname).then(take);
  };

  // A reload of the page brings the person back: the server keeps the player and the answers; the nickname is remembered per PIN.
  useEffect(() => {
    if (!pin || joined || auto.current === pin) return;
    const mem = readMemory(sessionStorage, pin);
    if (!mem) return;
    auto.current = pin;
    void callJoin(pin, mem.nickname).then(take);
  }, [pin, joined]);

  const leave = () => {
    setJoined(null);
    setNick("");
    setError(null);
    auto.current = "";
    try { sessionStorage.removeItem(roomMemoryKey(pin)); } catch { /* nothing to forget */ }
    setPinText("");
    void nav({ to: "/play", search: {} as never, replace: true });
  };

  let body: React.ReactNode;
  if (joined) body = <Room key={joined.roomId} joined={joined} onLeave={leave} onTone={setTone} onTheme={setTheme} />;
  else if (!pin) {
    body = (
      <>
        <Bar left={<>SoE Play</>} right="" />
        <form className="gp-form gp-entry" onSubmit={(e) => { e.preventDefault(); if (isPin(pinText)) void nav({ to: "/play", search: { pin: pinText } as never, replace: true }); }}>
          <label className="gp-label" htmlFor="play-pin">Mã PIN</label>
          <input id="play-pin" className="gp-input pin" value={pinText} inputMode="numeric" pattern="[0-9]*" autoComplete="off" maxLength={6} placeholder="000000" autoFocus onChange={(e) => setPinText(cleanPin(e.target.value))} data-testid="play-pin" />
          <PBtn primary type="submit" disabled={!isPin(pinText)} data-testid="play-submit">Tiếp tục</PBtn>
        </form>
      </>
    );
  } else {
    const name = cleanNickname(nick);
    body = (
      <>
        <div className="gp-bar gp-bar-back">
          <button type="button" className="gp-back" onClick={leave} aria-label="Quay lại" data-testid="play-change-pin"><ArrowLeft aria-hidden /></button>
          <span className="gp-chip">{`PIN ${pin.slice(0, 3)} ${pin.slice(3)}`}</span>
        </div>
        <form className="gp-form gp-entry" onSubmit={(e) => { e.preventDefault(); if (name && !busy) join(pin, name); }}>
          <label className="gp-label" htmlFor="play-nick">Biệt danh</label>
          <input id="play-nick" className="gp-input" value={nick} maxLength={NICKNAME_MAX} placeholder="Biệt danh" autoComplete="off" autoFocus onChange={(e) => setNick(e.target.value)} data-testid="play-nickname" />
          {error && <p className="gp-err" role="alert" data-testid="play-error">{error}</p>}
          <PBtn primary type="submit" disabled={!name || busy} data-testid="play-join">Vào phòng</PBtn>        </form>
      </>
    );
  }
  return <div className={`gp-root ${joined ? tone : ""}`} style={themeVars(joined ? (theme ?? joined.state.theme) : null)} data-theme-id={joined ? (theme ?? joined.state.theme) : undefined} data-testid="play-frame" data-reduced={prefersReducedMotion() ? "1" : undefined}>{joined && <ThemeDecor theme={theme ?? joined.state.theme} />}<div className="gp-col">{body}</div></div>;
}

function Room({ joined, onLeave, onTone, onTheme }: { joined: Joined; onLeave: () => void; onTone: (t: string) => void; onTheme: (t: string | null) => void }) {
  const nav = useNavigate();
  const me0 = useMe().data;
  const { model, me, fatal, kicked, sent, sending, problem, closedAt, submit } = usePlayerRoom(joined.roomId, me0?.user.id ?? null, { state: joined.state, t0: joined.t0, t1: joined.t1 });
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
