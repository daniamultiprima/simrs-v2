"use client";

/**
 * STORE GLOBAL PANGGILAN VIDEO — satu panggilan aktif per tab, hidup di tingkat modul sehingga
 * TETAP BERJALAN saat pengguna berpindah halaman (Next.js App Router hanya mengganti isi halaman;
 * kerangka aplikasi/portal yang memasang <FloatingCall> tidak dibongkar). Bahkan bila kerangka sempat
 * dibongkar-pasang (mis. memuat ulang sesi), mesin panggilan tidak ikut berhenti.
 *
 * Muat ulang penuh / tutup tab mengakhiri panggilan (WebRTC milik halaman); sesi terakhir disimpan di
 * sessionStorage agar kerangka dapat menawarkan "Sambung lagi".
 */
import { useSyncExternalStore } from "react";
import { MesinPanggilan, type AksesPanggilan, type KeadaanPanggilan, type PeranTele } from "./call-engine";

export type MetaPanggilan = {
  /** Kunci unik panggilan (mis. id sesi telekonsultasi). */
  sesiId: number;
  peran: PeranTele;
  /** Judul jendela (dokter: nama pasien; pasien: nama dokter). */
  judul: string;
  subjudul?: string;
  kunjunganId?: number | null;
  namaLawan?: string;
  statusSesi?: string | null;
};
export type Tampilan = "penuh" | "kecil";
export type PanggilanAktif = { id: number; mesin: MesinPanggilan; meta: MetaPanggilan; tampilan: Tampilan };

const KUNCI_SIMPAN = "simrs-panggilan-video";
let aktif: PanggilanAktif | null = null;
let urut = 0;
const pendengar = new Set<() => void>();
const umumkan = () => {
  for (const fn of pendengar) fn();
};
const langganan = (fn: () => void) => {
  pendengar.add(fn);
  return () => {
    pendengar.delete(fn);
  };
};

function simpan(meta: MetaPanggilan | null) {
  try {
    if (meta) sessionStorage.setItem(KUNCI_SIMPAN, JSON.stringify({ ...meta, ts: Date.now() }));
    else sessionStorage.removeItem(KUNCI_SIMPAN);
  } catch {
    /* penyimpanan tidak tersedia */
  }
}

/** JSON mentah panggilan terakhir yang terputus karena halaman dimuat ulang (stabil untuk useSyncExternalStore). */
export function panggilanTersimpanMentah(): string | null {
  try {
    const mentah = sessionStorage.getItem(KUNCI_SIMPAN);
    const ts = mentah ? Number((JSON.parse(mentah) as { ts?: number }).ts) : 0;
    return mentah && Date.now() - ts <= 3 * 3600_000 ? mentah : null; // ≤ 3 jam
  } catch {
    return null;
  }
}
export const lupakanPanggilanTersimpan = () => simpan(null);

/**
 * Mulai panggilan (atau tampilkan lagi bila sesi yang sama sudah berjalan).
 * @param ambilAksesBaru dipanggil bila token kedaluwarsa / ditolak (memanggil endpoint gabung lagi)
 */
export function mulaiPanggilan(meta: MetaPanggilan, akses: AksesPanggilan, ambilAksesBaru?: () => Promise<AksesPanggilan>) {
  if (aktif && aktif.meta.sesiId === meta.sesiId && !aktif.mesin.berakhir) {
    aktif = { ...aktif, meta: { ...aktif.meta, ...meta }, tampilan: "penuh" };
    umumkan();
    return aktif.mesin;
  }
  if (aktif && !aktif.mesin.berakhir) void aktif.mesin.akhiri("Beralih ke sesi lain");
  const mesin = new MesinPanggilan({ peran: meta.peran, akses, ambilAksesBaru, namaLawan: meta.namaLawan, statusSesi: meta.statusSesi });
  aktif = { id: ++urut, mesin, meta, tampilan: "penuh" };
  simpan(meta);
  // Panggilan berakhir (sesi selesai/batal, ditutup) → jangan tawarkan "Sambung lagi" setelah muat ulang.
  const lepas = mesin.subscribe(() => {
    if (mesin.getState().status === "berakhir") {
      lepas();
      if (aktif?.mesin === mesin) simpan(null);
    }
  });
  umumkan();
  void mesin.mulai();
  return mesin;
}

/** Tutup jendela (mengakhiri panggilan bila masih berjalan). */
export function tutupPanggilan(alasan?: string) {
  const a = aktif;
  if (!a) return;
  if (!a.mesin.berakhir) void a.mesin.akhiri(alasan);
  aktif = null;
  simpan(null);
  umumkan();
}

export function setTampilan(tampilan: Tampilan) {
  if (!aktif || aktif.tampilan === tampilan) return;
  aktif = { ...aktif, tampilan };
  umumkan();
}

export function perbaruiMeta(p: Partial<MetaPanggilan>) {
  if (!aktif) return;
  aktif = { ...aktif, meta: { ...aktif.meta, ...p } };
  umumkan();
}

export function getPanggilanAktif() {
  return aktif;
}

export function usePanggilanAktif(): PanggilanAktif | null {
  return useSyncExternalStore(langganan, () => aktif, () => null);
}

const KEADAAN_KOSONG = null;
export function useKeadaanPanggilan(mesin: MesinPanggilan | null | undefined): KeadaanPanggilan | null {
  return useSyncExternalStore(
    mesin ? mesin.subscribe : langganan,
    mesin ? mesin.getState : () => KEADAAN_KOSONG,
    () => KEADAAN_KOSONG,
  );
}
