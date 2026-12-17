// "Nhạc và giao diện" of a game (design module14, 18/12/2026): the theme (six ready-made looks) and the music of three moments, each an uploaded
// file, a link to an audio file or a YouTube link. The choice lives in the config of the game (`cfg.game`), so it is saved with the draft and published with it.
import { useMutation } from "@tanstack/react-query";
import { Check, Link2, Music2, Pause, Play, Trash2, Upload, CirclePlay } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, errorMessage, Input, Modal } from "@/components/ui/form";
import { api } from "@/lib/api";
import { storageAddress, uploadFile } from "@/lib/datahub/api";
import { cn } from "@/lib/utils";
import type { FormConfig } from "@/pages/form/model";
import { audioProblem, audioTypeOf, type GameSettings, MUSIC_SLOTS, type Music, musicLabel, parseMusicLink, SLOT_LABEL, type MusicSlot, trackKey } from "./music";
import { MusicPlayer, type Source } from "./music-player";
import { ThemeDecor } from "./decor";
import { THEME_IDS, THEMES, themeGradient, themeOf } from "./theme";

export const settingsOf = (cfg: FormConfig): GameSettings => (cfg.game ?? {}) as GameSettings;
const withSettings = (cfg: FormConfig, g: GameSettings): FormConfig => ({ ...cfg, game: { ...cfg.game, ...g } as FormConfig["game"] });

/** How many of the three slots hold a sound (the button of the editor shows it). */
export const musicCount = (cfg: FormConfig): number => MUSIC_SLOTS.filter((s) => settingsOf(cfg).music?.[s]).length;

function SourceIcon({ m }: { m: Music }) {
  const I = m.kind === "youtube" ? CirclePlay : m.kind === "file" ? Music2 : Link2;
  return <I size={16} aria-hidden />;
}

function SlotRow({ slot, value, playing, problem, busy, onSet, onClear, onPlay, onProblem, onPick }: {
  slot: MusicSlot; value: Music | null; playing: boolean; problem: string | null; busy: boolean;
  onSet: (m: Music) => void; onClear: () => void; onPlay: () => void; onProblem: (m: string | null) => void; onPick: (f: File) => void;
}) {
  const [text, setText] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const commit = (raw: string) => {
    if (!raw.trim()) return;
    const r = parseMusicLink(raw);
    if (r.ok) { onProblem(null); setText(""); onSet(r.music); } else onProblem(r.message);
  };
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-border-soft p-3" data-testid={`music-${slot}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">{SLOT_LABEL[slot]}</span>
        {value && (
          <span className="flex items-center gap-1">
            <Button variant="secondary" onClick={onPlay} data-testid={`music-play-${slot}`} aria-label={`${playing ? "Dừng nghe thử" : "Nghe thử"} ${SLOT_LABEL[slot]}`}>
              {playing ? <Pause size={14} aria-hidden /> : <Play size={14} aria-hidden />}{playing ? "Dừng" : "Nghe thử"}
            </Button>
            <Button variant="ghost" onClick={onClear} data-testid={`music-clear-${slot}`} aria-label={`Xoá nhạc ${SLOT_LABEL[slot]}`}><Trash2 size={14} aria-hidden /></Button>
          </span>
        )}
      </div>
      {value ? (
        <p className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground" data-testid={`music-value-${slot}`}><SourceIcon m={value} /><span className="truncate">{musicLabel(value)}</span></p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Input value={text} placeholder="Dán link YouTube hoặc link tệp nhạc" aria-label={`Link nhạc ${SLOT_LABEL[slot]}`} data-testid={`music-link-${slot}`} className="min-w-0 flex-1 basis-56"
            onChange={(e) => setText(e.target.value)} onPaste={(e) => { const t = e.clipboardData.getData("text"); if (t.trim()) { e.preventDefault(); commit(t); } }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(text); } }} onBlur={() => commit(text)} />
          <Button variant="secondary" onClick={() => file.current?.click()} loading={busy} data-testid={`music-upload-${slot}`}><Upload size={14} aria-hidden /> Tải tệp</Button>
          <input ref={file} type="file" accept=".mp3,.m4a,.ogg,.oga,audio/mpeg,audio/mp4,audio/x-m4a,audio/ogg" className="sr-only" tabIndex={-1} data-testid={`music-file-${slot}`}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPick(f); }} />
        </div>
      )}
      {problem && <p role="alert" className="text-xs text-bad" data-testid={`music-problem-${slot}`}>{problem}</p>}
    </div>
  );
}

export function MusicDialog({ formId, cfg, onChange, onClose }: { formId: string; cfg: FormConfig; onChange: (c: FormConfig) => void; onClose: () => void }) {
  const g = settingsOf(cfg);
  const theme = themeOf(g.theme).id;
  const [playing, setPlaying] = useState<MusicSlot | null>(null);
  const [problems, setProblems] = useState<Partial<Record<MusicSlot, string | null>>>({});
  const [busy, setBusy] = useState<MusicSlot | null>(null);
  const local = useRef<Record<string, string>>({});
  const player = useRef<MusicPlayer | null>(null);
  const playingRef = useRef<MusicSlot | null>(null);
  useEffect(() => { playingRef.current = playing; });
  useEffect(() => {
    const p = new MusicPlayer({
      onError: (m) => { const s = playingRef.current; if (s) setProblems((x) => ({ ...x, [s]: m })); setPlaying(null); player.current?.stop(); },
    });
    player.current = p;
    const urls = local.current;
    return () => { p.destroy(); player.current = null; for (const u of Object.values(urls)) URL.revokeObjectURL(u); };
  }, []);

  const music = (s: MusicSlot): Music | null => (g.music?.[s] as Music | null | undefined) ?? null;
  const setMusic = (s: MusicSlot, m: Music | null) => {
    if (playing === s) { player.current?.stop(); setPlaying(null); }
    onChange(withSettings(cfg, { music: { ...g.music, [s]: m } }));
  };
  const problem = (s: MusicSlot, m: string | null) => setProblems((x) => ({ ...x, [s]: m }));

  const upload = useMutation({
    mutationFn: async ({ slot, f }: { slot: MusicSlot; f: File }) => {
      const bad = audioProblem(f);
      if (bad) throw new Error(bad);
      return { slot, f, file: await uploadFile(f, audioTypeOf(f) ?? undefined) };
    },
    onMutate: ({ slot }) => { setBusy(slot); problem(slot, null); },
    onSuccess: ({ slot, f, file }) => { local.current[file.id] = URL.createObjectURL(f); setMusic(slot, { kind: "file", file_id: file.id, name: f.name }); },
    onError: (e, { slot }) => problem(slot, errorMessage(e)),
    onSettled: () => setBusy(null),
  });

  const play = async (s: MusicSlot) => {
    if (playing === s) { player.current?.stop(); setPlaying(null); return; }
    const m = music(s);
    if (!m) return;
    problem(s, null);
    let src: Source;
    try {
      if (m.kind === "youtube") src = { key: trackKey(m), kind: "youtube", video_id: m.video_id, start: m.start };
      else if (m.kind === "url") src = { key: trackKey(m), kind: "audio", url: m.url };
      else {
        const url = local.current[m.file_id] ?? storageAddress((await api<{ url: string }>("GET", `/game/games/${formId}/files/${m.file_id}/download-url`)).url);
        src = { key: trackKey(m), kind: "audio", url };
      }
    } catch {
      problem(s, "Không mở được tệp này.");
      return;
    }
    player.current?.stop();
    setPlaying(s);
    player.current?.setSource(src);
  };

  return (
    <Modal title="Nhạc và giao diện" open onClose={onClose} maxWidth="max-w-xl">
      <div className="flex flex-col gap-5" data-testid="music-dialog">
        <section aria-label="Giao diện" className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Giao diện</h3>
          <div role="radiogroup" aria-label="Giao diện" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {THEME_IDS.map((id) => (
              <button key={id} type="button" role="radio" aria-checked={theme === id} data-testid={`theme-${id}`} data-selected={theme === id ? "1" : undefined}
                onClick={() => onChange(withSettings(cfg, { theme: id }))}
                className={cn("flex cursor-pointer flex-col gap-1.5 rounded-xl border p-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary", theme === id ? "border-primary bg-primary-soft/50" : "border-border-soft hover:border-primary-border")}>
                <span className="relative block h-12 w-full rounded-lg" style={{ background: themeGradient(id), ["--u" as string]: "2.6px" }}>
                  <span className="absolute inset-0 overflow-hidden rounded-lg"><ThemeDecor theme={id} mini /></span>
                  <span className="absolute bottom-1.5 left-1.5 flex gap-1" aria-hidden>
                    {["#e21b3c", "#1368ce", "#d89e00", "#26890c"].map((c) => <i key={c} className="block size-3 rounded-sm" style={{ background: c }} />)}
                  </span>
                  {theme === id && <span className="absolute right-1.5 top-1.5 grid size-5 place-items-center rounded-full bg-white text-primary" aria-hidden><Check size={13} /></span>}
                </span>
                <span className="px-1 text-xs font-medium">{THEMES[id].label}</span>
              </button>
            ))}
          </div>
        </section>
        <section aria-label="Nhạc nền" className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Nhạc nền</h3>
          {MUSIC_SLOTS.map((s) => (
            <SlotRow key={s} slot={s} value={music(s)} playing={playing === s} problem={problems[s] ?? null} busy={busy === s}
              onSet={(m) => setMusic(s, m)} onClear={() => setMusic(s, null)} onPlay={() => void play(s)} onProblem={(m) => problem(s, m)} onPick={(f) => upload.mutate({ slot: s, f })} />
          ))}
        </section>
      </div>
    </Modal>
  );
}
