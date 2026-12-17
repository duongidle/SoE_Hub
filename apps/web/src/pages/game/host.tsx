// /gamification/rooms/:roomId/host: the host screen. 14D fills this in (lobby, countdown, questions, reveal, ranking, podium); for now it shows the PIN.
import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { PageTitle } from "@/components/ui/form";

interface HostState { state: { room_id: string; pin: string; status: string; player_count: number; trial: boolean } }

export function HostPage() {
  const { roomId } = useParams({ strict: false }) as { roomId: string };
  const q = useQuery({ queryKey: ["game-room", roomId], queryFn: () => api<HostState>("GET", `/game/rooms/${roomId}/state`), retry: false });
  if (q.error) return <ErrorState error={q.error} title="Không mở được phòng" onRetry={() => void q.refetch()} />;
  if (!q.data) return <Skeleton className="h-64" />;
  const s = q.data.state;
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-2 py-12 text-center" data-testid="host-frame">
      <PageTitle>Phòng {s.pin}</PageTitle>
      <p className="num text-5xl font-extrabold tracking-widest" data-testid="host-pin">{s.pin.slice(0, 3)} {s.pin.slice(3)}</p>
      <p className="text-sm text-muted-foreground">{s.trial ? "Chơi thử · " : ""}{s.player_count} người chơi</p>
    </div>
  );
}
