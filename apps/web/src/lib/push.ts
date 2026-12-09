import { api } from "@/lib/api";

/** Web Push của thiết bị này (Module 10 mục 7). Service worker chỉ nhận đẩy và mở link, không cache. */
export const pushSupported = (): boolean => typeof navigator !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function keyBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function registration(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register("/sw.js");
  return navigator.serviceWorker.ready;
}

/** The browser's current subscription on this device, or null. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration("/");
  return reg ? reg.pushManager.getSubscription() : null;
}

/** Asks permission, subscribes this browser and registers it with the server. Throws a Vietnamese message the page shows. */
export async function enablePush(publicKey: string): Promise<void> {
  if (!pushSupported()) throw new Error("Trình duyệt này không hỗ trợ thông báo đẩy. Trên iPhone, hãy thêm SoE Hub vào màn hình chính trước.");
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error("Trình duyệt chưa cho phép thông báo. Bật quyền thông báo cho trang này rồi thử lại.");
  const reg = await registration();
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
  const j = sub.toJSON();
  await api("POST", "/notifications/push/subscriptions", { endpoint: sub.endpoint, keys: { p256dh: j.keys?.p256dh, auth: j.keys?.auth } });
}

/** Turns push off on this device: removes it from the server, then from the browser. */
export async function disablePush(): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  await api("POST", "/notifications/push/unsubscribe", { endpoint: sub.endpoint });
  await sub.unsubscribe();
}
