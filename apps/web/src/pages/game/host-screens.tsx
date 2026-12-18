// The screens of the host (design module14 3, 6, 7; mockup soe-play-mockup-v4.html). All text and sizes follow the mockup; the state comes from host-model.
import { ArrowRight, Building2, ChartColumn, Check, CircleCheck, CircleDot, Cloud, Database, Eye, Flame, Flower, Globe, Hexagon, Keyboard, List, ListChecks, Loader, Lock, LockOpen, Maximize, Medal, Moon, Play, SkipForward, Sparkles, Square, Star, ToggleLeft, Trophy, Type, Users, Volume2, VolumeX, X, Zap, Ellipsis, Trash2 } from "lucide-react";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import qrcode from "qrcode-generator";
import { type CSSProperties, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { SoundContext } from "./host-audio";
import { prefersReducedMotion, useCountUp } from "./host-live";
import {
  acceptedAnswers, answerSize, barHeights, introCount, introProgress, isRightOption, KIND_TEXT, type GameKind, type HostPlayer, type PublicQuestion, type PublicState,
  pinText, podiumSteps, pointsText, questionSize, type RankEntry, remainingMs, slideFrom, tileAria, tileLook, type TileShape,
} from "./host-model";

const SHAPES = { star: Star, hexagon: Hexagon, moon: Moon, zap: Zap, cloud: Cloud, flower: Flower, check: Check, x: X } as const;
export function Shape({ shape }: { shape: TileShape }) {
  const I = SHAPES[shape];
  return <I aria-hidden className={shape === "check" || shape === "x" ? "line" : undefined} />;
}
const KIND_ICON: Record<GameKind, typeof Type> = { quiz: CircleDot, multi: ListChecks, true_false: ToggleLeft, poll: ChartColumn, type_answer: Type };

export const Brand = () => (
  <div className="gh-brand"><Sparkles aria-hidden />SoE Play</div>
);

/** The sound switch of the host screen (mute, and "Bật tiếng" while the browser keeps the music closed). */
function SoundPills() {
  const sound = useContext(SoundContext);
  if (!sound) return null;
  return (
    <>
      {sound.blocked && <button type="button" className="gh-pill warn" onClick={sound.resume} data-testid="host-sound-on"><Volume2 aria-hidden />Bật tiếng</button>}
      <button type="button" className="gh-pill icon" aria-label={sound.muted ? "Bật tiếng" : "Tắt tiếng"} aria-pressed={sound.muted} onClick={sound.toggle} data-testid="host-sound">{sound.muted ? <VolumeX aria-hidden /> : <Volume2 aria-hidden />}</button>
    </>
  );
}

function Top({ s, brand, extra, onCancel, busy }: { s: PublicState; brand?: boolean; extra?: ReactNode; onCancel?: () => void; busy?: boolean }) {
  const full = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  };
  return (
    <div className="gh-top">
      {brand ? <Brand /> : <span className="gh-pill" data-testid="host-count">{s.question_index + 1}/{s.question_total}</span>}
      <span className="gh-sp" />
      {s.trial && <span className="gh-pill warn" data-testid="host-trial">Chơi thử</span>}
      {extra}
      {!brand && <span className="gh-pill" data-testid="host-pin-pill">PIN {pinText(s.pin)}</span>}
      <SoundPills />
      <button type="button" className="gh-pill icon" aria-label="Toàn màn hình" onClick={full}><Maximize aria-hidden /></button>
      {onCancel && (
        <Menu trigger={<button type="button" className="gh-pill icon" aria-label="Thêm tuỳ chọn phòng" data-testid="host-menu"><Ellipsis aria-hidden /></button>}>
          <MenuItem danger className="text-[15px] font-semibold" disabled={busy} onSelect={onCancel} data-testid="host-cancel"><Trash2 size={16} aria-hidden />Huỷ phòng</MenuItem>
        </Menu>
      )}
    </div>
  );
}

const Btn = ({ primary, children, ...p }: { primary?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button type="button" className={`gh-btn${primary ? " p" : ""}`} {...p}>{children}</button>
);

// ---- lobby -------------------------------------------------------------------------------------------------------------

const CHIPS_MAX = 48;

/** The QR of the link that joins the room, drawn in the browser (the PIN never goes to an image service). */
function JoinQr({ pin }: { pin: string }) {
  const link = `${location.origin}/play?pin=${pin}`;
  const { path, size } = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(link);
    qr.make();
    const n = qr.getModuleCount();
    let d = "";
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + 2} ${y + 2}h1v1h-1z`;
    return { path: d, size: n + 4 };
  }, [link]);
  return (
    <svg className="gh-qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Mã QR vào phòng" shapeRendering="crispEdges" data-testid="host-qr" data-link={link}>
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#1e1b3a" />
    </svg>
  );
}

export function LobbyScreen({ s, players, busy, onLock, onStart, onCancel, onKick }: { s: PublicState; players: HostPlayer[]; busy: boolean; onLock: () => void; onStart: () => void; onCancel: () => void; onKick: (p: HostPlayer) => void }) {
  const here = players.filter((p) => !p.kicked);
  const shown = here.slice(0, CHIPS_MAX);
  return (
    <>
      <Top s={s} brand onCancel={onCancel} busy={busy} extra={<><span className="gh-pill" data-testid="host-access">{s.access === "public" ? <Globe aria-hidden /> : <Building2 aria-hidden />}{s.access === "public" ? "Công khai" : "Nội bộ"}</span><span className="gh-pill" data-testid="host-lock-state">{s.lock_join ? <Lock aria-hidden /> : <LockOpen aria-hidden />}{s.lock_join ? "Đã khoá" : "Đang mở cửa"}</span></>} />
      <div className="gh-pinc">
        <JoinQr pin={s.pin} />
        <div className="big" data-testid="host-pin">{pinText(s.pin)}</div>
      </div>
      <p className="gh-url" data-testid="host-url">{location.host}/play</p>
      <div className="gh-count"><Users aria-hidden /><span data-testid="host-joined">{s.player_count}</span> người đã vào</div>
      <div className="gh-chips" data-testid="host-chips">
        {shown.map((p) => (
          <button key={p.player_id} type="button" className="gh-chip" aria-label={`Mời ${p.nickname} ra`} onClick={() => onKick(p)}><span>{p.nickname}</span><X aria-hidden /></button>
        ))}
        {here.length > shown.length && <span className="gh-chip">+{here.length - shown.length}</span>}
      </div>
      <div className="gh-bar">
        <Btn onClick={onLock} disabled={busy} data-testid="host-lock">{s.lock_join ? <LockOpen aria-hidden /> : <Lock aria-hidden />}{s.lock_join ? "Mở cửa" : "Khoá phòng"}</Btn>
        <Btn primary onClick={onStart} disabled={busy || s.player_count === 0} data-testid="host-start"><Play aria-hidden />Bắt đầu</Btn>
      </div>
    </>
  );
}

// ---- a question: intro and open ------------------------------------------------------------------------------------------

/** A picture that did not load leaves no hole (the parent gives `key={url}` so a new link is tried again). */
function Picture({ url, label }: { url: string | null | undefined; label?: string }) {
  const [bad, setBad] = useState(false);
  if (!url || bad) return null;
  return <div className="gh-pic"><img src={url} alt={label ?? ""} onError={() => setBad(true)} data-testid="host-image" /></div>;
}

const TypeChip = ({ q }: { q: PublicQuestion }) => {
  const I = KIND_ICON[q.kind];
  return <p className="ty"><I aria-hidden />{KIND_TEXT[q.kind]} · {pointsText(q.points_mode)}</p>;
};

export function IntroScreen({ s, q, now, imageUrl, busy, onSkip }: { s: PublicState; q: PublicQuestion; now: number; imageUrl: string | null | undefined; busy: boolean; onSkip: () => void }) {
  const n = introCount(s, now);
  const qs = Math.min(4.2, questionSize(q.label) + 1);
  return (
    <>
      <Top s={s} />
      <div className="gh-go">
        <TypeChip q={q} />
        <div className="gh-qbox" style={{ fontSize: `${qs}cqw` }} data-testid="host-question">{q.label}</div>
        <div className="gh-introrow">
          <div className="gh-num" data-testid="host-intro-count" aria-label={`Còn ${n} giây`}>{n || ""}</div>
          <Picture key={imageUrl ?? ""} url={imageUrl} />
        </div>
        <div className="gh-prog"><i style={{ width: `${introProgress(s, now) * 100}%` }} /></div>
      </div>
      <div className="gh-bar"><Btn onClick={onSkip} disabled={busy} data-testid="host-skip"><SkipForward aria-hidden />Bỏ câu</Btn></div>
    </>
  );
}

const RING = 2 * Math.PI * 44;

export function QuestionScreen({ s, q, now, answered, imageUrl, busy, onSkip, onReveal }: { s: PublicState; q: PublicQuestion; now: number; answered: number; imageUrl: string | null | undefined; busy: boolean; onSkip: () => void; onReveal: () => void }) {
  const left = remainingMs(s, now);
  const total = q.time_limit * 1000;
  const typed = q.kind === "type_answer";
  const count = useCountUp(answered, 400);
  const dense = q.options.length > 4;
  return (
    <div className={dense ? "gh-dense" : undefined} style={{ display: "contents" }}>
      <Top s={s} />
      <div className="gh-qbox" style={{ fontSize: `${dense ? Math.min(2.8, questionSize(q.label)) : questionSize(q.label)}cqw`, ...(dense ? { padding: "1cqw 2cqw" } : {}) }} data-testid="host-question">{q.label}</div>
      <div className="gh-mid">
        <div className={`gh-ring${left <= 5000 ? " hurry" : ""}`} role="timer" aria-label={`Còn ${Math.ceil(left / 1000)} giây`}>
          <svg viewBox="0 0 100 100" aria-hidden>
            <circle cx="50" cy="50" r="44" stroke="rgba(255,255,255,.2)" />
            <circle className="run" cx="50" cy="50" r="44" stroke="#fff" strokeDasharray={RING} strokeDashoffset={RING * (1 - Math.min(1, left / total))} strokeLinecap="round" />
          </svg>
          <b data-testid="host-time">{Math.ceil(left / 1000)}</b>
        </div>
        {imageUrl ? <Picture key={imageUrl} url={imageUrl} /> : <div className="gh-pic empty" />}
        <div className="gh-cnt"><b data-testid="host-answered">{count}</b>câu trả lời</div>
      </div>
      {typed ? (
        <div className="gh-typed"><Keyboard aria-hidden />Gõ đáp án trên điện thoại</div>
      ) : (
        <div className="gh-grid" data-testid="host-tiles">
          {q.options.map((o, i) => <Tile key={o.id} q={q} i={i} size={dense ? Math.min(2.2, answerSize(q.options)) : answerSize(q.options)} delay={i * 0.06} />)}
        </div>
      )}
      <div className="gh-bar">
        <Btn onClick={onSkip} disabled={busy} data-testid="host-skip"><SkipForward aria-hidden />Bỏ câu</Btn>
        <Btn primary onClick={onReveal} disabled={busy} data-testid="host-reveal"><Eye aria-hidden />Công bố ngay</Btn>
      </div>
    </div>
  );
}

function Tile({ q, i, size, delay = 0, cls = "", extra }: { q: PublicQuestion; i: number; size: number; delay?: number; cls?: string; extra?: ReactNode }) {
  const look = tileLook(q, i);
  return (
    <div className={`gh-tile ${cls}`} style={{ background: look.color, animationDelay: `${delay}s`, fontSize: `${size}cqw` }} data-testid="host-tile">
      <span className="sh" role="img" aria-label={tileAria(q, i)}><Shape shape={look.shape} /></span>
      <span>{q.options[i]!.label}</span>
      {extra}
    </div>
  );
}

// ---- reveal ---------------------------------------------------------------------------------------------------------

function Cols({ items }: { items: { key: string; value: number; color: string; shape: TileShape; label?: string; right?: boolean; dim?: boolean; wide?: boolean }[] }) {
  const [grown, setGrown] = useState(false);
  useEffect(() => {
    const t = requestAnimationFrame(() => requestAnimationFrame(() => setGrown(true)));
    return () => cancelAnimationFrame(t);
  }, []);
  const heights = barHeights(items.map((x) => x.value));
  return (
    <div className="gh-cols" data-testid="host-cols">
      {items.map((x, i) => (
        <div key={x.key} className={`gh-col${x.dim ? " dim" : ""}${x.wide ? " wide" : ""}`} data-testid="host-col">
          <span className="v">{x.right && <Check aria-hidden />}{x.value}</span>
          <div className="bar" style={{ background: x.color, height: grown ? `${heights[i]}%` : 0 }} />
          <div className="ft" style={{ background: x.color }}><Shape shape={x.shape} /></div>
          {x.label && <span className="lb">{x.label}</span>}
        </div>
      ))}
    </div>
  );
}

export function RevealScreen({ s, q, busy, onNext }: { s: PublicState; q: PublicQuestion; busy: boolean; onNext: () => void }) {
  const r = s.reveal;
  const typed = q.kind === "type_answer";
  const poll = q.kind === "poll";
  const hasRight = !!r && r.correct !== null && !poll;
  return (
    <>
      <Top s={s} />
      <div className="gh-qbox" style={{ fontSize: "2.4cqw", padding: "1.2cqw" }} data-testid="host-question">{q.label}</div>
      {typed ? (
        <>
          <Cols items={[
            { key: "right", value: r?.right ?? 0, color: "#15803d", shape: "check", label: "Đúng", wide: true },
            { key: "wrong", value: r?.wrong ?? 0, color: "#e11d48", shape: "x", label: "Sai", wide: true },
            { key: "none", value: r?.none ?? 0, color: "#64748b", shape: "x", label: "Không trả lời", wide: true },
          ]} />
          <p className="gh-qbox gh-accept" data-testid="host-accepted">Đáp án chấp nhận: {acceptedAnswers(r).join(" · ")}</p>
        </>
      ) : (
        <>
          <Cols items={q.options.map((o, i) => {
            const look = tileLook(q, i);
            const right = hasRight && isRightOption(r, o.id);
            return { key: o.id, value: r?.counts[o.id] ?? 0, color: look.color, shape: look.shape, right, dim: hasRight && !right };
          })} />
          <div className="gh-grid cp">
            {q.options.map((o, i) => {
              const right = hasRight && isRightOption(r, o.id);
              return <Tile key={o.id} q={q} i={i} size={2} cls={hasRight ? (right ? "win" : "dim") : ""} extra={right ? <span className="ck"><CircleCheck aria-hidden /></span> : undefined} />;
            })}
          </div>
        </>
      )}
      {poll && <p className="gh-note">Bình chọn, không có đáp án đúng</p>}
      <div className="gh-bar"><Btn primary onClick={onNext} disabled={busy} data-testid="host-next"><Trophy aria-hidden />Xem xếp hạng</Btn></div>
    </>
  );
}

// ---- ranking -------------------------------------------------------------------------------------------------------------

const ROW_H = 6.4;

function Row({ e, top, from }: { e: RankEntry; top: number; from: number }) {
  const score = useCountUp(e.score, 900, from);
  return (
    <div className={`gh-row${e.rank === 1 ? " first" : ""}`} style={{ top: `${top}cqw` }} data-testid="host-row">
      <span className="r">{e.rank}</span>
      <span className="n">{e.nickname}</span>
      {e.streak >= 2 && <span className="st"><Flame aria-hidden />{e.streak}</span>}
      <span className="s">{score.toLocaleString("vi-VN")}</span>
    </div>
  );
}

/** The ranking between questions: the top 5, rows slide from the place they had before and the scores climb. Equal scores share a rank (design module14 6.7). */
export function BoardScreen({ s, prev, busy, last, onNext, onEnd }: { s: PublicState; prev: RankEntry[] | null; busy: boolean; last: boolean; onNext: () => void; onEnd: () => void }) {
  const rows = useMemo(() => s.leaderboard ?? [], [s.leaderboard]);
  const start = useMemo(() => slideFrom(prev?.map((e) => e.nickname) ?? null, rows), [prev, rows]);
  const [settled, setSettled] = useState(prefersReducedMotion());
  useEffect(() => {
    const t = requestAnimationFrame(() => requestAnimationFrame(() => setSettled(true)));
    return () => cancelAnimationFrame(t);
  }, []);
  const before = new Map((prev ?? []).map((e) => [e.nickname, e.score]));
  const others = Math.max(0, s.player_count - rows.length);
  return (
    <>
      <Top s={s} />
      <p className="gh-title">Bảng xếp hạng</p>
      <div className="gh-lb" data-testid="host-board">
        {rows.map((e, i) => <Row key={e.nickname} e={e} top={(settled ? i : start[i]!) * ROW_H} from={before.get(e.nickname) ?? 0} />)}
        {others > 0 && <p className="gh-more" style={{ top: `${rows.length * ROW_H + 0.4}cqw` }}>và {others} người khác</p>}
      </div>
      <div className="gh-bar">
        <Btn onClick={onEnd} disabled={busy} data-testid="host-end"><Square aria-hidden />Kết thúc sớm</Btn>
        <Btn primary onClick={onNext} disabled={busy} data-testid="host-next"><ArrowRight aria-hidden />{last ? "Xem bục vinh danh" : "Câu tiếp"}</Btn>
      </div>
    </>
  );
}

// ---- podium and the end --------------------------------------------------------------------------------------------------

const BLOCK_H: Record<number, string> = { 1: "27cqw", 2: "20cqw", 3: "14cqw" };
const MEDAL: Record<number, string> = { 1: "#fbbf24", 2: "#cbd5e1", 3: "#f59e0b" };
const CONF = ["#fbbf24", "#e11d48", "#2563eb", "#15803d", "#fff", "#a78bfa"];

function Confetti() {
  const [bits] = useState(() => Array.from({ length: 70 }, (_, i) => ({ left: Math.random() * 100, delay: Math.random() * 1.6, dur: 2.6 + Math.random() * 2, color: CONF[i % CONF.length]! })));
  return (
    <div className="gh-conf" aria-hidden>
      {bits.map((b, i) => <span key={i} style={{ left: `${b.left}%`, background: b.color, animationDelay: `${3 + b.delay}s`, animationDuration: `${b.dur}s` } as CSSProperties} />)}
    </div>
  );
}

export function PodiumScreen({ s, busy, onExport, onResults, onClose }: { s: PublicState; busy: boolean; onExport: () => void; onResults: () => void; onClose: () => void }) {
  const steps = podiumSteps(s.podium);
  const [up, setUp] = useState<number[]>(prefersReducedMotion() ? [1, 2, 3] : []);
  useEffect(() => {
    if (prefersReducedMotion()) return;
    const timers = [3, 2, 1].map((rank, k) => setTimeout(() => setUp((u) => [...u, rank]), 400 + k * 1100));
    return () => timers.forEach(clearTimeout);
  }, []);
  return (
    <>
      <div className="gh-top">
        <Brand />
        <span className="gh-sp" />
        {s.trial && <span className="gh-pill warn" data-testid="host-trial">Chơi thử</span>}
        <span className="gh-pill">Kết thúc · {s.player_count} người chơi</span>
        <SoundPills />
      </div>
      <p className="gh-title">Bục vinh danh</p>
      <div className="gh-pod" data-testid="host-podium">
        {steps.map((st) => <PodiumStepView key={st.rank} step={st} up={up.includes(st.rank)} />)}
      </div>
      {up.length > 0 && up.includes(1) && !prefersReducedMotion() && <Confetti />}
      <div className="gh-bar">
        <Btn onClick={onClose} data-testid="host-close">Đóng</Btn>
        {!s.trial && <Btn onClick={onResults} disabled={busy} data-testid="host-results"><List aria-hidden />Xem kết quả</Btn>}
        {!s.trial && <Btn primary onClick={onExport} disabled={busy} data-testid="host-export"><Database aria-hidden />Ghi ra bảng Datahub</Btn>}
      </div>
    </>
  );
}

function PodiumStepView({ step, up }: { step: { rank: 1 | 2 | 3; entries: RankEntry[] }; up: boolean }) {
  const score = step.entries[0]?.score ?? 0;
  return (
    <div className={`gh-step${up ? " up" : ""}`} data-testid={`host-step-${step.rank}`}>
      <div className="names">{step.entries.map((e) => <div key={e.nickname} className="nm">{e.nickname}</div>)}</div>
      <div className="sc">{score.toLocaleString("vi-VN")} điểm</div>
      <div className="blk" style={{ height: up ? BLOCK_H[step.rank] : 0 }}>
        <span className="md" style={{ background: MEDAL[step.rank] }}>{step.rank}</span>
      </div>
    </div>
  );
}

// ---- dialogs and notices ----------------------------------------------------------------------------------------------------

export function StageDialog({ title, children, narrow, label }: { title: string; children: ReactNode; narrow?: boolean; label?: string }) {
  return (
    <div className="gh-modal" role="dialog" aria-modal aria-label={label ?? title} data-testid="host-dialog">
      <div className={`gh-dlg${narrow ? " narrow" : ""}`}>
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  );
}

export function ConfirmDialog({ title, text, confirm, busy, onYes, onNo }: { title: string; text?: string; confirm: string; busy?: boolean; onYes: () => void; onNo: () => void }) {
  return (
    <StageDialog title={title} narrow>
      {text && <p>{text}</p>}
      <div className="acts">
        <button type="button" className="gh-btn" onClick={onNo} data-testid="host-confirm-no">Quay lại</button>
        <button type="button" className="gh-btn p" onClick={onYes} disabled={busy} data-testid="host-confirm-yes">{confirm}</button>
      </div>
    </StageDialog>
  );
}

export const OfflineBanner = () => <div className="gh-offline" role="status" data-testid="host-offline"><Loader aria-hidden />Mất kết nối, đang nối lại</div>;

export const Closed = ({ title, onClose }: { title: string; onClose: () => void }) => (
  <div className="gh-screen">
    <div className="gh-top"><Brand /></div>
    <div className="gh-center"><Medal aria-hidden style={{ width: "6cqw", height: "6cqw" }} /><p>{title}</p></div>
    <div className="gh-bar"><Btn primary onClick={onClose} data-testid="host-close">Về Gamification</Btn></div>
  </div>
);
