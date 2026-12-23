"use client";

/**
 * Hook data rawat inap: bed board, bed tersedia, admisi, pindah bed, status bed.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, errorMessage } from "@/lib/api";
import { useSocketEvent } from "@/hooks/use-socket";
import type { Kunjungan } from "@/lib/types";

export type BedStatus = "KOSONG" | "TERISI" | "DIBERSIHKAN" | "DIPESAN" | "RUSAK";

/** Tahanan bed aktif (bed sedang dipilih petugas di dialog admisi/pindah/alokasi). */
export type TahanBed = { pengguna_id: number; nama: string | null; sisa_detik: number };

export type Bed = {
  id: number;
  kode: string;
  status: BedStatus;
  kunjungan_id: number | null;
  /** Status kebersihan saat DIBERSIHKAN: MENUNGGU (kotor) | PROSES (sedang dibersihkan). */
  kebersihan?: "MENUNGGU" | "PROSES" | null;
  alokasi_jkn?: number | boolean;
  estimasi_pulang?: string | null;
  order_pulang_at?: string | null;
  tahan?: TahanBed | null;
  pasien: { id: number; no_rm: string; nama: string; jenis_kelamin: "L" | "P"; tanggal_lahir: string; alergi: string | null } | null;
  no_registrasi: string | null;
  dokter_nama: string | null;
  penjamin_nama: string | null;
  waktu_masuk: string | null;
  los_hari: number | null;
};
export type KamarBoard = {
  id: number;
  kode: string;
  nama: string;
  kelas_id: number;
  kelas_nama: string;
  tarif_harian: number;
  is_isolasi: number;
  peruntukan_jk?: "L" | "P" | "CAMPUR" | null;
  jenis_isolasi?: string | null;
  beds: Bed[];
};
export type UnitBoard = { id: number; nama: string; jenis: string; kamar: KamarBoard[] };
export type BedBoard = { units: UnitBoard[]; ringkasan: Record<BedStatus | "total", number>; bor: number };

export type BedTersedia = {
  value: number;
  label: string;
  status: BedStatus;
  unit_id: number;
  unit_nama: string;
  kelas_id: number;
  kelas_nama: string;
  tarif_harian: number;
  ditahan_pengguna_id?: number | null;
  ditahan_oleh?: string | null;
};

/** Kategori tampilan ketersediaan (server): siap | terisi | kotor | dibersihkan | dipesan | rusak. */
export type KategoriBed = "siap" | "terisi" | "kotor" | "dibersihkan" | "dipesan" | "rusak";
export type HitungBed = Record<KategoriBed | "total" | "ditahan", number>;
export type BedKetersediaan = {
  id: number;
  kode: string;
  status: BedStatus;
  kategori: KategoriBed;
  alokasi_jkn: boolean;
  kebersihan: "MENUNGGU" | "PROSES" | null;
  dipesan_pasien_id: number | null;
  dipesan_no: string | null;
  tahan: TahanBed | null;
};
export type KamarKetersediaan = {
  id: number;
  kode: string;
  nama: string;
  kelas_id: number;
  kelas_nama: string;
  tarif_harian: number;
  is_isolasi: boolean;
  jenis_isolasi: string | null;
  peruntukan_jk: "L" | "P" | "CAMPUR" | null;
  peruntukan_usia: string | null;
  terisi_l: number;
  terisi_p: number;
  ringkasan: HitungBed;
  beds: BedKetersediaan[];
};
export type UnitKetersediaan = { id: number; nama: string; jenis: string; ringkasan: HitungBed; kamar: KamarKetersediaan[] };
export type Ketersediaan = { units: UnitKetersediaan[]; ringkasan: HitungBed; tahan_menit: number };

export type PasienDirawat = {
  id: number;
  no_registrasi: string;
  status: string;
  waktu_mulai: string | null;
  unit_id: number;
  unit_nama: string;
  pasien_id: number;
  no_rm: string;
  pasien_nama: string;
  jenis_kelamin: "L" | "P";
  tanggal_lahir: string;
  alergi: string | null;
  kelas_nama: string | null;
  bed_nama: string | null;
  dokter_nama: string | null;
  penjamin_nama: string;
  penjamin_jenis: string;
  los_hari: number;
  /** Sisa tagihan berjalan (total − diskon − ditanggung − dibayar). */
  tagihan_sisa?: number | null;
  /** Saldo deposit / uang muka pasien. */
  deposit_saldo?: number | null;
};

export const riKeys = { all: ["rawat-inap"] as const };

export function useBedBoard() {
  return useQuery({ queryKey: ["rawat-inap", "bed-board"], queryFn: () => api.get<BedBoard>("/rawat-inap/bed-board"), refetchInterval: 60_000 });
}

export function useBedTersedia(enabled: boolean) {
  return useQuery({ queryKey: ["rawat-inap", "bed-tersedia"], queryFn: () => api.get<BedTersedia[]>("/rawat-inap/bed-tersedia"), enabled });
}

/**
 * Ketersediaan bed REAL-TIME untuk dialog admisi / pindah / alokasi: dimuat saat dialog dibuka
 * (selalu segar, staleTime 0) dan dimuat ulang setiap ada perubahan bed (`bed:update`) atau tahanan
 * (`bed:tahan`) dari petugas lain lewat socket; polling 30 dtk sebagai cadangan bila socket putus.
 */
export function useKetersediaanBed(enabled: boolean) {
  const q = useQuery({
    queryKey: ["rawat-inap", "ketersediaan"],
    queryFn: ({ signal }) => api.get<Ketersediaan>("/rawat-inap/ketersediaan", undefined, signal),
    enabled,
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: enabled ? 30_000 : false,
  });
  const segarkan = () => {
    if (enabled) void q.refetch();
  };
  useSocketEvent(enabled ? "unit:RI" : null, "bed:update", segarkan);
  useSocketEvent(enabled ? "unit:RI" : null, "bed:tahan", segarkan);
  return q;
}

/** Token acak per dialog — satu dialog hanya menahan satu bed. */
function buatToken() {
  try {
    return crypto.randomUUID().replace(/-/g, "");
  } catch {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  }
}

/**
 * TAHANAN BED: saat petugas memilih bed di dialog, bed ditahan di server (± 5 menit, diperpanjang
 * otomatis tiap 2 menit selama dialog terbuka) agar petugas lain melihat "sedang dipilih oleh …" dan
 * tidak bisa memakai bed yang sama. Dilepas saat ganti bed / dialog ditutup; bila browser tertutup
 * paksa, tahanan kedaluwarsa sendiri. Penegakan akhir tetap di server saat simpan (409).
 *
 * @returns `pilih(id)` → true bila berhasil ditahan (false + pesan galat bila diambil petugas lain).
 */
export function useTahanBed(konteks: "ADMISI" | "PINDAH" | "ALOKASI") {
  const tokenRef = useRef<string>("");
  const bedRef = useRef<number | null>(null);
  const [galat, setGalat] = useState<string | null>(null);
  const [menahan, setMenahan] = useState(false);

  const kirim = useCallback(
    (bedId: number | null) => {
      if (!tokenRef.current) tokenRef.current = buatToken();
      return api.post<{ tempat_tidur_id: number | null; sisa_detik?: number }>("/rawat-inap/bed-tahan", { tempat_tidur_id: bedId, token: tokenRef.current, konteks });
    },
    [konteks],
  );

  const pilih = useCallback(
    async (bedId: number | null) => {
      bedRef.current = bedId;
      setGalat(null);
      if (bedId == null) {
        setMenahan(false);
        await kirim(null).catch(() => undefined);
        return true;
      }
      setMenahan(true);
      try {
        await kirim(bedId);
        return true;
      } catch (e) {
        // Hanya 409 (bed diambil / ditahan petugas lain / sudah tidak tersedia) yang menghalangi pilihan.
        // Galat lain (jaringan, izin) tidak memblokir — server tetap menegakkan aturan saat simpan.
        if (!(e instanceof ApiError) || e.status !== 409) return true;
        if (bedRef.current === bedId) bedRef.current = null;
        setGalat(errorMessage(e));
        return false;
      } finally {
        setMenahan(false);
      }
    },
    [kirim],
  );

  // Perpanjang tahanan selama dialog terbuka; lepas saat dialog ditutup (unmount).
  useEffect(() => {
    const t = setInterval(() => {
      if (bedRef.current != null) void kirim(bedRef.current).catch(() => undefined);
    }, 120_000);
    return () => {
      clearInterval(t);
      if (bedRef.current != null && tokenRef.current) {
        bedRef.current = null;
        void api.post("/rawat-inap/bed-tahan", { tempat_tidur_id: null, token: tokenRef.current, konteks }).catch(() => undefined);
      }
    };
  }, [kirim, konteks]);

  /** Setelah admisi/pindah berhasil: server sudah menghapus tahanan — jangan kirim pelepasan lagi. */
  const selesai = useCallback(() => {
    bedRef.current = null;
  }, []);

  return { pilih, selesai, galat, menahan };
}

export function usePasienDirawat(q: string) {
  return useQuery({ queryKey: ["rawat-inap", "pasien", q], queryFn: () => api.get<PasienDirawat[]>("/rawat-inap/pasien", { q }) });
}

export type AdmitInput = {
  pasien_id?: number | null;
  kunjungan_asal_id?: number | null;
  tempat_tidur_id: number;
  dokter_id: number;
  penjamin_id?: number | null;
  kelas_hak_id?: number | null;
  keluhan_utama?: string | null;
  no_sep?: string | null;
  /** No. kartu BPJS (13) atau NIK (16) — server mengubah NIK menjadi No. kartu. */
  no_kartu?: string;
  catatan?: string | null;
  /** Permintaan bed / daftar tunggu yang dipenuhi admisi ini (modul bed). */
  permintaan_bed_id?: number | null;
};

export function useRawatInapMutations() {
  const qc = useQueryClient();
  const done = () => {
    qc.invalidateQueries({ queryKey: riKeys.all });
    qc.invalidateQueries({ queryKey: ["kunjungan"] });
    // Admisi / pindah bed menghitung ulang biaya kamar → tab Tagihan tidak boleh menampilkan cache lama.
    qc.invalidateQueries({ queryKey: ["billing"] });
    // Admisi / pindah bed mengubah daftar tunggu & okupansi di halaman Manajemen Bed.
    qc.invalidateQueries({ queryKey: ["bed"] });
  };
  const segarkanKetersediaan = () => qc.invalidateQueries({ queryKey: ["rawat-inap", "ketersediaan"] });
  return {
    // Gagal (mis. 409 bed diambil petugas lain) → ketersediaan di dialog langsung dimuat ulang.
    admit: useMutation({ mutationFn: (d: AdmitInput) => api.post<Kunjungan>("/rawat-inap/admit", d), onSuccess: done, onError: segarkanKetersediaan }),
    pindah: useMutation({
      mutationFn: ({ kid, ...d }: { kid: number; tempat_tidur_id: number; alasan: string }) => api.post<Kunjungan>(`/rawat-inap/${kid}/pindah-bed`, d),
      onSuccess: done,
      onError: segarkanKetersediaan,
    }),
    status: useMutation({ mutationFn: ({ id, status }: { id: number; status: BedStatus }) => api.patch(`/rawat-inap/bed/${id}/status`, { status }), onSuccess: done }),
    hitungKamar: useMutation({
      mutationFn: (kid: number) => api.post<{ total_hari: number; total_biaya: number }>(`/rawat-inap/${kid}/hitung-kamar`),
      onSuccess: () => qc.invalidateQueries({ queryKey: ["billing"] }),
    }),
  };
}
