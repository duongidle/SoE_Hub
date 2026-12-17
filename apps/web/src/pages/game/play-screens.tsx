// The screens of the player's phone (design module14 1a, 3; mockup soe-play-mockup-v4.html, "phoneHTML"). Texts are short noun phrases, no address.
import { ChartColumn, Check, Flame, LogOut, Medal, PartyPopper, Send, Sparkles, Timer, TimerOff, Trophy, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useCountUp } from "./host-live";
import { introCount, KIND_TEXT, type PublicQuestion, type PublicState, pointsText, remainingMs, tileAria, tileLook } from "./host-model";
import { Shape } from "./host-screens";
import { gapText, type MeView, type ResultView, TYPED_MAX, toggleSelection, answerPayload } from "./play-model";

export const Bar = ({ left, right }: { left: ReactNode; right: ReactNode }) => (
  <div className="gp-bar"><span className="gp-chip">{left}</span><span className="gp-nick" data-testid="play-nick">{right}</span></div>
);
const Center = ({ children, gap }: { children: ReactNode; gap?: number }) => <div className="gp-center" style={gap ? { gap } : undefined}>{children}</div>;
const Stat = ({ value, label }: { value: ReactNode; label: string }) => <div><b>{value}</b>{label}</div>;
export const Pill = ({ children, warn }: { children: ReactNode; warn?: boolean }) => <span className={`gp-pill${warn ? " warn" : ""}`}>{children}</span>;
export const PBtn = ({ primary, children, ...p }: { primary?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button type="button" className={`gp-btn${primary ? " p" : ""}`} {...p}>{children}</button>
);

export function WaitingScreen({ text }: { text: string }) {
  return <Center><div className="gp-spin" aria-hidden /><p className="gp-big" data-testid="play-wait">{text}</p></Center>;
}

export function LobbyScreen({ s, nickname }: { s: PublicState; nickname: string }) {
  return (
    <>
      <Bar left="SoE Play" right={s.trial ? "Chơi thử" : `PIN ${s.pin.slice(0, 3)} ${s.pin.slice(3)}`} />
      <Center>
        <div className="gp-bub white"><PartyPopper aria-hidden /></div>
        <p className="gp-big" data-testid="play-lobby">Đã vào phòng</p>
        <p className="gp-sub">Chờ bắt đầu</p>
        <Pill>{nickname}</Pill>
      </Center>
    </>
  );
}

export function IntroScreen({ s, q, now, nickname }: { s: PublicState; q: PublicQuestion; now: number; nickname: string }) {
  const n = introCount(s, now);
  return (
    <>
      <Bar left={`Câu ${s.question_index + 1}/${s.question_total}`} right={nickname} />
      <Center gap={16}>
        <p className="gp-big">Câu {s.question_index + 1}</p>
        <div className="gp-num" data-testid="play-intro-count" aria-live="off">{n || ""}</div>
        <p className="gp-sub">{KIND_TEXT[q.kind]} · {pointsText(q.points_mode)}</p>
      </Center>
    </>
  );
}

interface QuestionProps {
  s: PublicState; q: PublicQuestion; now: number; nickname: string;
  /** What this person already sent for this question (kept by the server over a reload). */
  sent: string | string[] | null;
  sending: boolean; problem: string | null; closed: boolean;
  onSubmit: (answer: string | string[]) => void;
}

export function QuestionScreen(p: QuestionProps) {
  const { s, q, now, nickname, sent, sending, problem, closed } = p;
  const left = remainingMs(s, now);
  const over = left <= 0 || closed;
  const [sel, setSel] = useState<string[]>([]);
  const [text, setText] = useState("");
  const bar = <Bar left={`Câu ${s.question_index + 1}/${s.question_total} · ${Math.ceil(left / 1000)} giây`} right={nickname} />;
  const meter = <div className="gp-time" aria-hidden><i style={{ width: `${Math.min(100, (left / (q.time_limit * 1000)) * 100)}%` }} /></div>;

  if (sent !== null) {
    const ids = Array.isArray(sent) ? sent : [sent]; // a single-choice answer is one id
    return (
      <>
        {bar}
        <Center>
          <div className="gp-spin" aria-hidden />
          <p className="gp-big" data-testid="play-sent">Đã gửi</p>
        </Center>
        <p className="gp-sub gp-mid">Đã chọn</p>
        {q.kind === "type_answer" ? (
          <p className="gp-qt gp-mid" data-testid="play-sent-answer">{typeof sent === "string" ? sent : ""}</p>
        ) : (
          <div className="gp-mine" data-testid="play-sent-answer">
            {q.options.map((o, i) => (ids.includes(o.id) ? <span key={o.id} style={{ background: tileLook(q, i).color }}><Shape shape={tileLook(q, i).shape} />{o.label}</span> : null))}
          </div>
        )}
      </>
    );
  }
  if (over && !sending) {
    // Time is up and nothing was sent: the answer is no longer taken; the reveal follows from the host's screen.
    return <>{bar}{meter}<Center><div className="gp-bub"><TimerOff aria-hidden /></div><p className="gp-big" data-testid="play-timeup">Hết giờ</p></Center></>;
  }
  if (q.kind === "type_answer") {
    const payload = answerPayload(q, [], text);
    return (
      <>
        {bar}{meter}
        <p className="gp-qt">{q.label}</p>
        <form className="gp-form" onSubmit={(e) => { e.preventDefault(); if (payload && !sending) p.onSubmit(payload); }}>
          <input className="gp-input" value={text} maxLength={TYPED_MAX} placeholder="Gõ đáp án" aria-label="Đáp án" autoComplete="off" autoCapitalize="none" enterKeyHint="send" onChange={(e) => setText(e.target.value)} data-testid="play-text" />
          <PBtn primary type="submit" disabled={!payload || sending} data-testid="play-send"><Send aria-hidden />Gửi</PBtn>
        </form>
        {problem && <p className="gp-err" role="alert">{problem}</p>}
      </>
    );
  }
  const rows = q.options.length === 2 ? "1fr 1fr" : `repeat(${Math.ceil(q.options.length / 2)}, 1fr)`;
  const cols = q.options.length === 2 ? "1fr" : "1fr 1fr";
  const payload = answerPayload(q, sel, "");
  return (
    <>
      {bar}{meter}
      {q.multi && <p className="gp-sub">Chọn nhiều đáp án</p>}
      <div className="gp-tiles" style={{ gridTemplateColumns: cols, gridTemplateRows: rows }} data-testid="play-tiles">
        {q.options.map((o, i) => {
          const look = tileLook(q, i);
          const on = sel.includes(o.id);
          return (
            <button key={o.id} type="button" className={`gp-tile${on ? " sel" : ""}`} style={{ background: look.color, animationDelay: `${i * 0.05}s` }} disabled={sending}
              aria-label={`${tileAria(q, i)}: ${o.label}`} aria-pressed={q.multi ? on : undefined} data-testid="play-option"
              onClick={() => { if (q.multi) setSel(toggleSelection(q, sel, o.id)); else p.onSubmit(o.id); }}>
              <Shape shape={look.shape} /><span>{o.label}</span>
            </button>
          );
        })}
      </div>
      {q.multi && <PBtn primary onClick={() => payload && p.onSubmit(payload)} disabled={!payload || sending} data-testid="play-send"><Send aria-hidden />Gửi{sel.length ? ` ${sel.length} đáp án` : ""}</PBtn>}
      {problem && <p className="gp-err" role="alert">{problem}</p>}
    </>
  );
}

export function ResultScreen({ s, r, me, nickname }: { s: PublicState; r: ResultView; me: MeView | null; nickname: string }) {
  const pts = useCountUp(r.points, 700, 0);
  const bar = <Bar left={`Câu ${s.question_index + 1}/${s.question_total}`} right={nickname} />;
  if (r.kind === "loading") return <>{bar}<WaitingScreen text="Đang tính" /></>;
  const stats = me && r.kind !== "skipped" && r.kind !== "voted" && r.kind !== "no_vote" && (
    <div className="gp-stat" data-testid="play-stat"><Stat value={me.score.toLocaleString("vi-VN")} label="Tổng điểm" /><Stat value={`Hạng ${me.rank}`} label={`/ ${me.players}`} /></div>
  );
  const gap = gapText(me);
  const head = (icon: ReactNode, title: string, sub?: string) => (
    <Center>
      <div className="gp-bub">{icon}</div>
      <p className="gp-big" data-testid="play-result-title">{title}</p>
      {r.kind === "right" && <p className="gp-pts" data-testid="play-points">+{pts.toLocaleString("vi-VN")}</p>}
      {(r.kind === "wrong" || r.kind === "timeout") && <p className="gp-pts" data-testid="play-points">+0</p>}
      {r.kind === "right" && r.streak > 1 && <Pill warn><Flame aria-hidden />Chuỗi đúng {r.streak} câu</Pill>}
      {sub && <p className="gp-sub">{sub}</p>}
    </Center>
  );
  const shell = (_tone: string, body: ReactNode) => <div className="gp-result" data-testid="play-result" data-kind={r.kind}>{bar}{body}{stats}{r.kind !== "skipped" && gap && <p className="gp-sub gp-mid" data-testid="play-gap">{gap}</p>}</div>;
  switch (r.kind) {
    case "right": return shell("ok", head(<Check aria-hidden />, "Chính xác"));
    case "wrong": return shell("bad", head(<X aria-hidden />, "Chưa đúng", "Đáp án đúng đang hiện trên màn chiếu"));
    case "timeout": return shell("bad", head(<Timer aria-hidden />, "Hết giờ", "Chuỗi đúng về 0"));
    case "voted": return shell("", head(<ChartColumn aria-hidden />, "Đã ghi nhận bình chọn", "Câu này không tính điểm"));
    case "no_vote": return shell("", head(<ChartColumn aria-hidden />, "Chưa bình chọn", "Câu này không tính điểm"));
    default: return shell("", head(<ChartColumn aria-hidden />, "Câu bỏ qua", "Không tính điểm"));
  }
}

export function BoardScreen({ s, me, nickname }: { s: PublicState; me: MeView | null; nickname: string }) {
  const gap = gapText(me);
  return (
    <>
      <Bar left={`Sau câu ${s.question_index + 1}`} right={nickname} />
      {me ? (
        <Center>
          <p className="gp-sub">Đang ở</p>
          <p className="gp-pts" data-testid="play-rank">Hạng {me.rank}</p>
          <p className="gp-big small" data-testid="play-score">{me.score.toLocaleString("vi-VN")} điểm</p>
          <p className="gp-sub" data-testid="play-gap">{gap ?? (me.rank === 1 ? "Đang dẫn đầu" : "")}</p>
        </Center>
      ) : <WaitingScreen text="Đang tính" />}
    </>
  );
}

const MEDAL = ["#fbbf24", "#cbd5e1", "#f59e0b"];
export function FinalScreen({ me, nickname }: { me: MeView | null; nickname: string }) {
  if (!me) return <><Bar left="Kết thúc" right={nickname} /><WaitingScreen text="Đang tính" /></>;
  const top = me.rank <= 3;
  return (
    <>
      <Bar left="Kết thúc" right={nickname} />
      <Center>
        <div className="gp-bub" style={top ? { background: MEDAL[me.rank - 1], color: "#1e1b3a" } : undefined}>{top ? <Medal aria-hidden /> : <Trophy aria-hidden />}</div>
        <p className="gp-sub">Hạng cuối</p>
        <p className="gp-pts" data-testid="play-final-rank">{me.rank}</p>
        <p className="gp-sub">trên {me.players} người chơi</p>
      </Center>
      <div className="gp-stat" data-testid="play-final"><Stat value={me.score.toLocaleString("vi-VN")} label="Tổng điểm" /><Stat value={me.correct_count} label="Câu đúng" /></div>
    </>
  );
}

export function NoticeScreen({ icon, title, testid, action }: { icon: ReactNode; title: string; testid: string; action?: ReactNode }) {
  return (
    <>
      <Bar left={<><Sparkles aria-hidden />SoE Play</>} right="" />
      <Center><div className="gp-bub">{icon}</div><p className="gp-big" data-testid={testid}>{title}</p>{action}</Center>
    </>
  );
}
export const KickedIcon = LogOut;
