/**
 * KLIEN PWA & WEB PUSH APLIKASI PETUGAS (N2-30) — modul biasa (tanpa hook React).
 *
 * - Service worker `/sw-petugas.mjs` (lingkup "/"): hanya meng-cache aset statis, tidak pernah data pasien.
 * - Langganan push per PERANGKAT & per AKUN: penanda opt-in disimpan di localStorage per id pengguna,
 *   sehingga perangkat bersama tidak meneruskan notifikasi akun lain. Server mengikat langganan ke sesi
 *   login; saat logout `cabutPushPerangkat()` mencabut langganan di server & peramban.
 */
import { api } from "@/lib/api";

const SW_URL = "/sw-petugas.mjs";
const kunciOptIn = (userId: number) => `simrs-push:${userId}`;

export type StatusPushLokal = {
  didukung: boolean;
  izinPeramban: NotificationPermission | "tidak-didukung";
  berlangganan: boolean;
  optIn: boolean;
};

export function dukunganPush(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && window.isSecureContext;
}

function bacaOptIn(userId: number): boolean {
  try {
    return localStorage.getItem(kunciOptIn(userId)) === "1";
  } catch {
    return false;
  }
}
function tulisOptIn(userId: number, aktif: boolean) {
  try {
    if (aktif) localStorage.setItem(kunciOptIn(userId), "1");
    else localStorage.removeItem(kunciOptIn(userId));
  } catch {
    /* penyimpanan diblokir (mode privat) — opt-in hanya berlaku sesi ini */
  }
}

/** base64url → Uint8Array (applicationServerKey). */
function keUint8(b64u: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64u.length % 4)) % 4);
  const raw = atob((b64u + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}
function keB64u(buf: ArrayBuffer | null): string {
  if (!buf) return "";
  const bytes = new Uint8Array(buf);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Daftarkan service worker (idempoten). Mode dev: caching aset dimatikan (?cache=0). */
export async function daftarkanSw(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator) || !window.isSecureContext) return null;
  const url = process.env.NODE_ENV === "production" ? SW_URL : `${SW_URL}?cache=0`;
  try {
    return await navigator.serviceWorker.register(url, { scope: "/" });
  } catch {
    return null;
  }
}

async function registrasi(): Promise<ServiceWorkerRegistration | null> {
  if (!dukunganPush()) return null;
  return (await navigator.serviceWorker.getRegistration("/")) ?? (await daftarkanSw());
}

async function kirimKeServer(sub: PushSubscription, kunci: string) {
  const j = sub.toJSON();
  await api.post("/aplikasi-petugas/push/langganan", {
    endpoint: sub.endpoint,
    keys: { p256dh: j.keys?.p256dh ?? keB64u(sub.getKey("p256dh")), auth: j.keys?.auth ?? keB64u(sub.getKey("auth")) },
    vapid_kunci: kunci,
  });
}

/** Status notifikasi di perangkat ini untuk akun `userId`. */
export async function statusPushLokal(userId: number): Promise<StatusPushLokal> {
  if (!dukunganPush()) return { didukung: false, izinPeramban: "tidak-didukung", berlangganan: false, optIn: false };
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = reg ? await reg.pushManager.getSubscription() : null;
  return { didukung: true, izinPeramban: Notification.permission, berlangganan: Boolean(sub) && bacaOptIn(userId), optIn: bacaOptIn(userId) };
}

/** Aktifkan notifikasi di perangkat ini (meminta izin peramban). Melempar galat bila gagal. */
export async function aktifkanPush(userId: number): Promise<void> {
  if (!dukunganPush()) throw new Error("Peramban/perangkat ini tidak mendukung notifikasi push (gunakan HTTPS & peramban terbaru; iOS: pasang aplikasi ke Layar Utama dahulu).");
  const izin = await Notification.requestPermission();
  if (izin !== "granted") throw new Error("Izin notifikasi ditolak di peramban. Ubah di pengaturan situs bila ingin mengaktifkan.");
  const reg = await registrasi();
  if (!reg) throw new Error("Service worker aplikasi gagal didaftarkan.");
  const { public_key: kunci } = await api.get<{ public_key: string }>("/aplikasi-petugas/push/kunci");
  let sub = await reg.pushManager.getSubscription();
  // Langganan lama dengan kunci server berbeda (rotasi VAPID) harus diganti.
  if (sub && keB64u(sub.options.applicationServerKey) !== kunci) {
    await sub.unsubscribe().catch(() => false);
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keUint8(kunci) });
  await kirimKeServer(sub, kunci);
  tulisOptIn(userId, true);
}

/** Matikan notifikasi di perangkat ini untuk akun ini. */
export async function matikanPush(userId: number): Promise<void> {
  tulisOptIn(userId, false);
  await cabutPushPerangkat();
}

/**
 * Cabut langganan perangkat ini di server & peramban — dipanggil SEBELUM logout (butuh sesi).
 * Tidak pernah melempar; dibatasi 3 detik agar logout tidak tertahan.
 */
export async function cabutPushPerangkat(): Promise<void> {
  if (!dukunganPush()) return;
  const kerja = (async () => {
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (!sub) return;
    await api.post("/aplikasi-petugas/push/langganan/cabut", { endpoint: sub.endpoint }).catch(() => undefined);
    await sub.unsubscribe().catch(() => false);
  })().catch(() => undefined);
  await Promise.race([kerja, new Promise((r) => setTimeout(r, 3000))]);
}

/**
 * Sinkronkan langganan saat aplikasi dibuka (mengikat ulang ke sesi login saat ini):
 *  - akun ini opt-in & izin diberikan → pastikan berlangganan dengan kunci server terbaru;
 *  - langganan peramban ada tetapi akun ini tidak opt-in (perangkat bersama) → dicabut.
 * Diam bila integrasi nonaktif (503) atau perangkat tidak mendukung.
 */
export async function sinkronPush(userId: number): Promise<void> {
  if (!dukunganPush()) return;
  const reg = await registrasi();
  if (!reg) return;
  const sub = await reg.pushManager.getSubscription();
  const optIn = bacaOptIn(userId);
  if (!optIn) {
    if (sub) await sub.unsubscribe().catch(() => false);
    return;
  }
  if (Notification.permission !== "granted") return;
  try {
    const { public_key: kunci } = await api.get<{ public_key: string }>("/aplikasi-petugas/push/kunci");
    let s = sub;
    if (s && keB64u(s.options.applicationServerKey) !== kunci) {
      await s.unsubscribe().catch(() => false);
      s = null;
    }
    s ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keUint8(kunci) });
    await kirimKeServer(s, kunci);
  } catch {
    /* integrasi nonaktif / jaringan — dicoba lagi saat aplikasi dibuka berikutnya */
  }
}
