/**
 * API ANJUNGAN SEP MANDIRI (N2-29) — /api/v1/apm/publik/*.
 * Tidak memakai sesi login: setiap permintaan membawa token PERANGKAT (header X-APM-Token) yang
 * dipasang sekali oleh petugas di perangkat anjungan (disimpan di localStorage perangkat itu).
 */
import { ApiError } from "@/lib/api";

const KUNCI = "simrs_apm_token";

export function bacaTokenApm(): string | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(KUNCI);
  } catch {
    return null;
  }
}
export function simpanTokenApm(token: string | null) {
  try {
    if (token) window.localStorage.setItem(KUNCI, token);
    else window.localStorage.removeItem(KUNCI);
  } catch {
    /* penyimpanan perangkat tidak tersedia */
  }
}

export async function apmFetch<T>(path: string, body?: unknown, token = bacaTokenApm()): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1/apm/publik${path}`, {
      method: body === undefined ? "GET" : "POST",
      cache: "no-store",
      headers: {
        "X-Requested-With": "simrs",
        Accept: "application/json",
        ...(token ? { "X-APM-Token": token } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "NETWORK_ERROR", "Server tidak dapat dihubungi. Silakan ke loket pendaftaran.");
  }
  const json = (await res.json().catch(() => null)) as { success?: boolean; data?: T; error?: { code: string; message: string; details?: unknown } } | null;
  if (!res.ok || !json?.success) {
    throw new ApiError(res.status, json?.error?.code ?? "ERROR", json?.error?.message ?? `Permintaan gagal (${res.status})`, json?.error?.details);
  }
  return json.data as T;
}

export type StatusApm = { perangkat: { kode: string; nama: string; lokasi: string | null }; sep_mandiri: { aktif: boolean; alasan: string | null } };
export type DokterApm = { unit_id: number; unit_nama: string; nakes_id: number; nama: string; jam: string; sisa: number; sesuai_surat: boolean };
export type HasilCek =
  | { pilihan_rujukan: { nomor: string; poli: string; perujuk: string; tanggal: string }[]; sesi?: undefined }
  | {
      pilihan_rujukan?: undefined;
      sesi: string;
      kedaluwarsa_menit: number;
      peserta: { nama: string; no_kartu: string; hak_kelas: string | null };
      referensi: { jenis: "RUJUKAN" | "KONTROL"; nomor: string; perujuk: string | null; tanggal: string; poli: string };
      dokter: DokterApm[];
      biometrik: { status: string; valid: boolean };
    };
export type HasilSep = {
  no_registrasi: string;
  antrean: { kode: string; tujuan: string; dokter_nama: string | null; created_at: string; menunggu_sebelum: number; is_prioritas: boolean };
  sep: {
    noSep: string;
    tglSep: string;
    jnsPelayanan: string;
    poli: string;
    diagnosa: string;
    kelasRawat: string | null;
    catatan: string | null;
    dpjp: string | null;
    noRujukan: string | null;
    perujuk: string | null;
    peserta: { noKartu: string; nama: string | null; noMr: string | null; tglLahir: string | null; kelamin: string | null; jnsPeserta: string | null; hakKelas: string | null };
  };
  peringatan: string | null;
};
