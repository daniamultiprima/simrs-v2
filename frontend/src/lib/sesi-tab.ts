/**
 * SINKRON SESI ANTAR-TAB.
 *
 * Semua tab memakai cookie sesi yang sama. Tanpa sinkronisasi, tab lain tetap
 * menampilkan identitas, izin, & data (rekam medis) pengguna LAMA setelah logout
 * — bahkan setelah pengguna lain login di tab sebelah (permintaan berikutnya
 * berjalan atas nama pengguna baru sementara layar masih atas nama pengguna lama).
 *
 * Event dikirim lewat localStorage: event `storage` hanya diterima tab LAIN.
 */
const KUNCI = "simrs-sesi-event";

export type EventSesi = { jenis: "masuk" | "keluar"; userId: number | null; t: number };

/** Beri tahu tab lain bahwa sesi berakhir ("keluar") atau pengguna login ("masuk"). */
export function siarkanSesi(jenis: EventSesi["jenis"], userId?: number | null) {
  try {
    localStorage.setItem(KUNCI, JSON.stringify({ jenis, userId: userId ?? null, t: Date.now() } satisfies EventSesi));
  } catch {
    /* localStorage diblokir — tab lain menyusul saat request berikutnya */
  }
}

/** Dengarkan event sesi dari tab lain. Mengembalikan fungsi pelepas. */
export function dengarSesi(cb: (e: EventSesi) => void) {
  const h = (ev: StorageEvent) => {
    if (ev.key !== KUNCI || !ev.newValue) return;
    try {
      cb(JSON.parse(ev.newValue) as EventSesi);
    } catch {
      /* nilai rusak — abaikan */
    }
  };
  window.addEventListener("storage", h);
  return () => window.removeEventListener("storage", h);
}
