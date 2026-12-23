"use client";

/**
 * Hook khusus layar TV: jam, wake lock, status koneksi, siaran realtime,
 * pencegah burn-in, pembagian halaman otomatis, dan opsi layar (URL + profil).
 */
import { useCallback, useEffect, useMemo, useState, type RefObject } from "react";
import { useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { getSocket, useSocketEvent } from "@/hooks/use-socket";
import { hariWib, sekarang } from "./clock";
import { useProfilLayar, type JenisLayar, type OpsiLayar, type Panel, type Tema } from "./api";

// ---------------------------------------------------------------------------
// Jam berjalan (null saat render server → tidak ada hydration mismatch)
// ---------------------------------------------------------------------------
export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const tick = () => setNow(sekarang());
    tick();
    const t = setInterval(tick, intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

/** Muat ulang halaman saat berganti hari (data "hari ini" & memori browser segar kembali). */
export function useMuatUlangHarian() {
  useEffect(() => {
    const awal = hariWib(sekarang());
    const t = setInterval(() => {
      if (hariWib(sekarang()) !== awal) window.location.reload();
    }, 60_000);
    return () => clearInterval(t);
  }, []);
}

// ---------------------------------------------------------------------------
// Wake lock — layar tidak meredup/tidur selama halaman tampil
// ---------------------------------------------------------------------------
type WakeLockLike = { release: () => Promise<void>; addEventListener?: (e: string, f: () => void) => void };

export function useWakeLock() {
  useEffect(() => {
    let lock: WakeLockLike | null = null;
    let alive = true;
    const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<WakeLockLike> } };
    const minta = async () => {
      if (!nav.wakeLock || document.visibilityState !== "visible") return;
      try {
        lock = await nav.wakeLock.request("screen");
        if (!alive) void lock.release();
      } catch {
        /* tidak didukung / ditolak — abaikan */
      }
    };
    const onVis = () => {
      if (document.visibilityState === "visible") void minta();
    };
    void minta();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVis);
      void lock?.release().catch(() => {});
    };
  }, []);
}

// ---------------------------------------------------------------------------
// Status koneksi (socket + jaringan). Banner "offline" muncul setelah 5 detik putus.
// ---------------------------------------------------------------------------
export function useKoneksi() {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const s = getSocket();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const cek = () => {
      const putus = !s.connected || !navigator.onLine;
      if (timer) clearTimeout(timer);
      timer = null;
      if (!putus) setOffline(false);
      else timer = setTimeout(() => setOffline(true), 5_000);
    };
    s.on("connect", cek);
    s.on("disconnect", cek);
    s.on("connect_error", cek);
    window.addEventListener("online", cek);
    window.addEventListener("offline", cek);
    cek();
    return () => {
      if (timer) clearTimeout(timer);
      s.off("connect", cek);
      s.off("disconnect", cek);
      s.off("connect_error", cek);
      window.removeEventListener("online", cek);
      window.removeEventListener("offline", cek);
    };
  }, []);
  return offline;
}

// ---------------------------------------------------------------------------
// Realtime: room display:<topik> → muat ulang query ["display", topik]
// ---------------------------------------------------------------------------
export function useDisplayRefresh(topik: "kamar" | "jadwal" | "farmasi" | "info" | "igd", aktif = true) {
  const qc = useQueryClient();
  useSocketEvent(aktif ? `display:${topik}` : null, "display:refresh", () => {
    void qc.invalidateQueries({ queryKey: ["display", topik] });
  });
  // Setelah tersambung kembali: segarkan (bisa saja ada perubahan selama putus).
  useEffect(() => {
    if (!aktif) return;
    const s = getSocket();
    let pernahPutus = false;
    const onDisc = () => (pernahPutus = true);
    const onConn = () => {
      if (pernahPutus) void qc.invalidateQueries({ queryKey: ["display", topik] });
    };
    s.on("disconnect", onDisc);
    s.on("connect", onConn);
    return () => {
      s.off("disconnect", onDisc);
      s.off("connect", onConn);
    };
  }, [qc, topik, aktif]);
}

/** Admin menekan "Muat ulang semua layar" / mengubah profil layar ini. */
export function useMuatUlangRemote(kodeProfil: string | null) {
  useSocketEvent<{ kode: string | null }>("display:semua", "display:muat-ulang", (p) => {
    if (!p?.kode || p.kode === kodeProfil) window.location.reload();
  });
}

// ---------------------------------------------------------------------------
// Pencegah burn-in: geser isi beberapa piksel setiap 90 detik
// ---------------------------------------------------------------------------
const POSISI: [number, number][] = [[0, 0], [3, 2], [-2, 3], [2, -3], [-3, -2], [1, 3], [-1, -1]];
export function useGeserAntiBurn(aktif: boolean) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (!aktif) return;
    const t = setInterval(() => setI((x) => (x + 1) % POSISI.length), 90_000);
    return () => clearInterval(t);
  }, [aktif]);
  const [x, y] = aktif ? POSISI[i] : POSISI[0];
  return `translate(${x}px, ${y}px)`;
}

/** Sembunyikan kursor mouse setelah 3 detik diam. */
export function useKursorDiam(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const gerak = () => {
      el.classList.remove("tv-idle");
      if (t) clearTimeout(t);
      t = setTimeout(() => el.classList.add("tv-idle"), 3_000);
    };
    gerak();
    el.addEventListener("mousemove", gerak);
    return () => {
      if (t) clearTimeout(t);
      el.removeEventListener("mousemove", gerak);
    };
  }, [ref]);
}

// ---------------------------------------------------------------------------
// Pembagian halaman otomatis (tanpa scrollbar): ukur wadah & item pertama,
// hitung berapa item muat, lalu ganti halaman setiap `intervalDetik`.
// putar=false → hanya tampilkan item yang muat (tanpa berganti halaman), mis.
// riwayat panggilan: item yang tidak muat disembunyikan, bukan terpotong.
// ---------------------------------------------------------------------------
export function useHalamanOtomatis<T>(items: T[], intervalDetik: number, putar = true) {
  // Callback ref: wadah bisa baru muncul setelah data dimuat → pengamat ukuran dipasang saat itu.
  const [el, ref] = useState<HTMLDivElement | null>(null);
  const [perHalaman, setPerHalaman] = useState(0);
  const [halaman, setHalaman] = useState(0);

  const ukur = useCallback((wadah: HTMLDivElement | null) => {
    const first = wadah?.firstElementChild as HTMLElement | null;
    if (!wadah || !first) return;
    const cs = getComputedStyle(wadah);
    const gapY = parseFloat(cs.rowGap) || 0;
    const gapX = parseFloat(cs.columnGap) || 0;
    // Ukuran pecahan (getBoundingClientRect) + toleransi kecil: offsetWidth dibulatkan
    // sehingga 2 kolom 1fr bisa terhitung 1,99 → 1 kolom.
    const { width: w, height: h } = first.getBoundingClientRect();
    if (!w || !h) return;
    const kolom = Math.max(1, Math.floor((wadah.clientWidth + gapX) / (w + gapX) + 0.02));
    const baris = Math.max(1, Math.floor((wadah.clientHeight + gapY) / (h + gapY) + 0.02));
    setPerHalaman((prev) => (prev === kolom * baris ? prev : kolom * baris));
  }, []);

  // ResizeObserver langsung memanggil callback saat mulai mengamati → ukuran awal ikut terukur.
  useEffect(() => {
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => ukur(el));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ukur, el]);

  const n = perHalaman || Math.min(items.length, 60);
  const jumlahHalaman = Math.max(1, Math.ceil(items.length / Math.max(1, n)));
  const hal = halaman % jumlahHalaman;

  useEffect(() => {
    if (!putar || jumlahHalaman <= 1) return;
    const t = setInterval(() => setHalaman((x) => x + 1), Math.max(5, intervalDetik) * 1000);
    return () => clearInterval(t);
  }, [jumlahHalaman, intervalDetik, putar]);

  const awal = putar ? hal * n : 0;
  const tampil = useMemo(() => items.slice(awal, awal + n), [items, awal, n]);
  return { ref, tampil, halaman: putar ? hal : 0, jumlahHalaman: putar ? jumlahHalaman : 1 };
}

// ---------------------------------------------------------------------------
// Opsi layar: parameter URL > profil tersimpan (?profil=kode) > pengaturan umum
// ---------------------------------------------------------------------------
const PANEL_VALID: Panel[] = ["antrean", "farmasi", "jadwal", "kamar", "informasi", "igd"];
const TEMA_VALID: Tema[] = ["gelap", "terang", "otomatis"];

export type OpsiEfektif = {
  profil: string | null;
  profilNama: string | null;
  memuatProfil: boolean;
  profilTidakAda: boolean;
  unitIds: number[];
  unitKamar: number[];
  unitFarmasi: number[];
  tema: Tema | null;
  interval: number | null;
  panel: Panel[];
  jenisAntrean: "POLI" | "ADMISI" | "KASIR";
  suara: boolean;
  teks: string;
  skala: number;
  rentang: "hari" | "minggu";
};

const parseIds = (s: string | null | undefined) =>
  [...new Set((s ?? "").split(",").map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))].slice(0, 30);

export function useOpsiLayar(jenis: JenisLayar): OpsiEfektif {
  const sp = useSearchParams();
  const kode = (sp.get("profil") ?? "").toLowerCase().trim() || null;
  const profil = useProfilLayar(kode);
  const spKey = sp.toString();

  return useMemo(() => {
    const o: Partial<OpsiLayar> = profil.data?.opsi ?? {};
    const q = new URLSearchParams(spKey);
    const num = (k: string, min: number, max: number) => {
      const v = Number(q.get(k));
      return q.get(k) && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : null;
    };
    const temaQ = q.get("tema") as Tema | null;
    const panelQ = (q.get("panel") ?? "").split(",").filter((p): p is Panel => PANEL_VALID.includes(p as Panel));
    const jenisQ = (q.get("jenis") ?? "").toUpperCase();
    const unitQ = parseIds(q.get("unit"));
    const unitProfil = o.unit_ids ?? [];
    // Pada layar gabungan, filter unit umum berlaku untuk panel berbasis poli (antrean & jadwal);
    // kamar & farmasi memakai parameter tersendiri agar ID ruang rawat/depo tidak tertukar.
    const unitIds = unitQ.length ? unitQ : unitProfil;
    return {
      profil: kode,
      profilNama: profil.data?.nama ?? null,
      memuatProfil: !!kode && profil.isLoading,
      profilTidakAda: !!kode && profil.isError,
      unitIds,
      unitKamar: parseIds(q.get("unit_kamar")).length ? parseIds(q.get("unit_kamar")) : jenis === "kamar" ? unitIds : [],
      unitFarmasi: parseIds(q.get("unit_farmasi")).length ? parseIds(q.get("unit_farmasi")) : jenis === "farmasi" ? unitIds : [],
      tema: temaQ && TEMA_VALID.includes(temaQ) ? temaQ : o.tema ? o.tema : null,
      interval: num("interval", 5, 120) ?? o.interval_detik ?? null,
      panel: panelQ.length ? panelQ.slice(0, 4) : o.panel?.length ? o.panel : ["antrean", "jadwal", "kamar"],
      jenisAntrean: (["POLI", "ADMISI", "KASIR"].includes(jenisQ) ? jenisQ : (o.jenis_antrean ?? "POLI")) as OpsiEfektif["jenisAntrean"],
      suara: q.get("suara") === "0" ? false : q.get("suara") === "1" ? true : (o.suara ?? true),
      teks: (q.get("teks") ?? "").slice(0, 300) || o.teks || "",
      skala: num("skala", 0.7, 1.6) ?? o.skala ?? 1,
      rentang: q.get("rentang") === "minggu" ? "minggu" : q.get("rentang") === "hari" ? "hari" : (o.rentang ?? "hari"),
    };
  }, [spKey, kode, profil.data, profil.isLoading, profil.isError, jenis]);
}
