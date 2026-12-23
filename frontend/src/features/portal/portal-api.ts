"use client";

/**
 * KLIEN API PORTAL PASIEN — sengaja TERPISAH dari lib/api.ts (klien petugas):
 *  - tidak memanggil /auth/refresh petugas & tidak mengarahkan ke /login petugas
 *  - sesi portal = cookie httpOnly `portal_session` (path /api/v1/portal), tidak
 *    pernah disimpan di localStorage/JS
 *  - 401 → kembali ke halaman masuk portal (sesi habis / idle 30 menit)
 */
import { useQuery } from "@tanstack/react-query";
import { ApiError } from "@/lib/api";

const BASE = "/api/v1/portal";
export const PORTAL_EXPIRED_EVENT = "portal:sesi-habis";
/** Akses keluarga yang sedang dipakai dicabut/kedaluwarsa → kembali ke akun sendiri (N3-07). */
export const PORTAL_KONTEKS_EVENT = "portal:konteks-berakhir";

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      credentials: "include",
      cache: "no-store",
      signal,
      headers: { "X-Requested-With": "simrs", Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    if ((e as Error)?.name === "AbortError") throw e;
    throw new ApiError(0, "NETWORK_ERROR", "Tidak dapat terhubung. Periksa koneksi internet Anda.");
  }
  let json: { success?: boolean; data?: T; error?: { code: string; message: string; details?: unknown } } | null = null;
  try {
    json = await res.json();
  } catch {
    // bukan JSON
  }
  if (res.status === 401 && !path.startsWith("/otp/") && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(PORTAL_EXPIRED_EVENT));
  }
  if (res.status === 403 && json?.error?.code === "AKSES_KELUARGA_BERAKHIR" && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(PORTAL_KONTEKS_EVENT));
  }
  if (!res.ok || !json?.success) {
    const err = json?.error;
    throw new ApiError(res.status, err?.code ?? "ERROR", err?.message ?? (res.status >= 500 ? "Layanan sedang sibuk. Coba beberapa saat lagi." : "Permintaan gagal"), err?.details);
  }
  return json.data as T;
}

export const portalApi = {
  get: <T>(path: string, signal?: AbortSignal) => request<T>("GET", path, undefined, signal),
  post: <T>(path: string, body: unknown = {}) => request<T>("POST", path, body),
  put: <T>(path: string, body: unknown = {}) => request<T>("PUT", path, body),
  patch: <T>(path: string, body: unknown = {}) => request<T>("PATCH", path, body),
  delete: <T>(path: string) => request<T>("DELETE", path),
};

/** Query portal: tidak diulang saat 4xx, kunci selalu diawali "portal". */
export function usePortalQuery<T>(key: (string | number)[], path: string, opts: { refetchInterval?: number; enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ["portal", ...key],
    queryFn: ({ signal }) => portalApi.get<T>(path, signal),
    staleTime: 15_000,
    ...opts,
  });
}

// ---- Tipe ---------------------------------------------------------------------
export type Profil = {
  no_rm: string;
  nama: string;
  jenis_kelamin: "L" | "P";
  tanggal_lahir: string;
  nik: string | null;
  no_bpjs: string | null;
  peserta_jkn: boolean;
  no_hp: string | null;
  email: string | null;
  alergi: string | null;
  /** null saat membuka data pasien lain lewat akses keluarga (pengaturan hanya oleh pasien sendiri). */
  notifikasi: { izin_wa: boolean; izin_email: boolean } | null;
  /** Akses keluarga yang sedang dipakai (null = data sendiri). */
  konteks: { akses_id: number; hak: HakKeluarga[]; hubungan: string; pemilik_nama: string | null; pemilik_no_rm: string | null } | null;
};
export type HakKeluarga = "ANTREAN" | "BOOKING" | "HASIL" | "TAGIHAN" | "SURAT" | "RIWAYAT" | "RESEP_ULANG" | "PENGINGAT" | "KOMPLAIN";
/** Boleh membuka fitur ini? (data sendiri = semua; akses keluarga = sesuai hak). */
export const bolehFitur = (me: Profil | undefined, hak: HakKeluarga) => !me?.konteks || me.konteks.hak.includes(hak);
export type Slot = { jadwal_id: number; tanggal: string; unit_id: number; unit_nama: string; dokter_nama: string; spesialisasi: string | null; jam_mulai: string; jam_selesai: string; kuota: number; sisa: number };
export type BookingSaya = { id: number; kode_booking: string; tanggal: string; nomor_urut: number; status: "DIPESAN" | "CHECKIN" | "BATAL" | "TIDAK_DATANG"; keluhan: string | null; checkin_at: string | null; unit_nama: string; dokter_nama: string; jam_mulai: string; jam_selesai: string; penjamin_nama: string; jenis?: "TATAP_MUKA" | "TELEKONSULTASI" };
export type AntreanSaya = {
  jenis: string;
  kode: string;
  status: "MENUNGGU" | "DIPANGGIL" | "DILAYANI";
  unit_nama: string | null;
  di_depan: number;
  sedang_dipanggil: string | null;
  /** [N2-24] Perkiraan menit tunggu dari rata-rata layanan aktual (null = belum dapat diperkirakan). */
  estimasi_menit: number | null;
  /** Antrean farmasi: status penyiapan obat. */
  obat: { status: "DISIAPKAN" | "SIAP_DIAMBIL"; racikan: boolean } | null;
};
export type Riwayat = { id: number; no_registrasi: string; jenis: "RJ" | "IGD" | "RI"; status: string; waktu_daftar: string; waktu_selesai: string | null; unit_nama: string; dokter_nama: string | null; penjamin_nama: string };
export type HasilRingkas = { id: number; no_order: string; jenis: string; waktu_order: string; waktu_selesai: string; unit_nama: string; pemeriksaan: string | null };
export type HasilDetail = HasilRingkas & {
  waktu_sampel: string | null;
  validator_nama: string | null;
  dokter_pengirim: string | null;
  items: { id: number; pemeriksaan: string; hasil_teks: string | null; kesan: string | null; hasil: { parameter: string; nilai: string; satuan: string | null; nilai_rujukan: string | null; flag: string | null }[] }[];
};
export type TagihanRingkas = { id: number; no_tagihan: string; status: "FINAL" | "LUNAS"; total: number; diskon: number; ditanggung: number; dibayar: number; difinalkan_at: string | null; no_registrasi: string | null; jenis: string | null };
export type TagihanDetail = { id: number; no_tagihan: string; status: string; no_registrasi: string | null; jenis: string | null; waktu_daftar: string | null; total: number; diskon: number; ditanggung: number; dibayar: number; sisa: number; items: { sumber: string; deskripsi: string; qty: number; harga: number; subtotal: number }[]; pembayaran: { no_kwitansi: string; metode: string; jumlah: number; waktu: string }[] };
export type SuratRingkas = { id: number; no_surat: string; jenis: string; tanggal: string };
export type SuratDetail = SuratRingkas & { data: Record<string, unknown> | string | null; dokter_nama: string; no_sip: string | null; pasien: { nama: string; no_rm: string; tanggal_lahir: string; jenis_kelamin: string } };

export const JENIS_KUNJUNGAN: Record<string, string> = { RJ: "Rawat jalan", IGD: "IGD", RI: "Rawat inap" };
