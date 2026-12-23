"use client";

/**
 * STATUS SUARA LAYAR TV (pengumuman nomor antrean).
 *
 * Browser mewajibkan satu interaksi (klik/sentuh/tombol remote) sebelum audio
 * boleh diputar. Untuk TV tanpa mouse jalankan Chrome dengan
 *   --autoplay-policy=no-user-gesture-required --kiosk
 * maka suara aktif otomatis (dideteksi dari AudioContext yang langsung "running").
 */
import { useEffect, useSyncExternalStore } from "react";
import { aktifkanSuara } from "@/features/antrean/announcer";

let aktif = false;
const pendengar = new Set<() => void>();
const ubah = (v: boolean) => {
  aktif = v;
  pendengar.forEach((f) => f());
};

export function nyalakanSuara() {
  aktifkanSuara();
  ubah(true);
}

/** Status suara + pasang deteksi otomatis & aktivasi saat interaksi pertama. */
export function useSuara(dipakai: boolean) {
  const nyala = useSyncExternalStore(
    (cb) => {
      pendengar.add(cb);
      return () => pendengar.delete(cb);
    },
    () => aktif,
    () => false,
  );

  useEffect(() => {
    if (!dipakai || aktif) return;
    // Kebijakan autoplay mengizinkan? (mode kiosk)
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        const probe = new Ctx();
        if (probe.state === "running") nyalakanSuara();
        void probe.close().catch(() => {});
      }
    } catch {
      /* abaikan */
    }
    const sekali = () => nyalakanSuara();
    window.addEventListener("pointerdown", sekali, { once: true });
    window.addEventListener("keydown", sekali, { once: true });
    return () => {
      window.removeEventListener("pointerdown", sekali);
      window.removeEventListener("keydown", sekali);
    };
  }, [dipakai]);

  return nyala;
}
