/**
 * API MODE DOWNTIME — /api/v1/downtime (STARKES KMK 1596/2024 MRMIK 13.1)
 * Log kejadian gangguan + checklist pemulihan, snapshot baca-saja terenkripsi, penanda input susulan.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, perbaruiSesi } from "@/lib/api";
import { saveBlob } from "@/lib/download";
import type { Tone } from "@/components/ui/badge";

export type StatusKejadian = "BERLANGSUNG" | "PULIH" | "DITUTUP";
export type ChecklistItem = { kode: number; label: string; selesai: boolean; oleh: string | null; waktu: string | null; catatan: string | null };
export type Kejadian = {
  id: number; no_kejadian: string; jenis: "TERENCANA" | "TIDAK_TERENCANA"; cakupan: string; sistem_terdampak: string | null; unit_terdampak: string | null;
  mulai_at: string; selesai_at: string | null; rencana_selesai_at: string | null; sebab: string | null; dampak: string | null; tindakan: string | null; tiket_provider: string | null;
  status: StatusKejadian; checklist: ChecklistItem[] | null; dilaporkan_by: number | null; ditutup_by: number | null; ditutup_at: string | null; catatan_tutup: string | null;
  created_at: string; pelapor_nama: string | null; penutup_nama: string | null; durasi_menit: number; jumlah_susulan: number; jumlah_bukti: number;
};
export type KejadianRingkas = Pick<Kejadian, "id" | "no_kejadian" | "jenis" | "cakupan" | "sistem_terdampak" | "mulai_at" | "selesai_at" | "status" | "ditutup_at">;
export type PengaturanDowntime = {
  snapshot_aktif: boolean; interval_menit: number; simpan_jam: number; sertakan_rawat_jalan: boolean; maks_baris: number; kontak_darurat_ti: string; checklist_pemulihan: string[];
};
export type RingkasanSnapshot = { rawat_inap: number; rawat_jalan: number; obat: number; operasi: number; jadwal_dokter: number };
export type RingkasanDowntime = {
  aktif: Pick<Kejadian, "id" | "no_kejadian" | "jenis" | "cakupan" | "mulai_at" | "status">[];
  snapshot_terakhir: { id: number; sumber: "TERJADWAL" | "MANUAL"; ringkasan: RingkasanSnapshot; created_at: string } | null;
  kejadian_30: number; menit_30: number; susulan_30: number; pengaturan: PengaturanDowntime;
};
export type Snapshot = {
  id: number; sumber: "TERJADWAL" | "MANUAL"; ukuran: number; sha256: string; ringkasan: RingkasanSnapshot; durasi_ms: number | null; created_at: string; dihapus_at: string | null;
  dibuat_nama: string | null; jumlah_unduh: number;
};
export type UnduhanSnapshot = { id: number; snapshot_id: number; alasan: string; ip: string | null; created_at: string; pengguna_nama: string };
export type Susulan = {
  id: number; kejadian_id: number; entitas: string; entitas_id: string | null; aksi: string; waktu_asli: string | null; alasan: string; di_luar_periode: number;
  request_id: string | null; dicatat_by: number | null; created_at: string; no_kejadian: string; petugas_nama: string | null;
};

export const LABEL_JENIS_DT: Record<string, string> = { TERENCANA: "Terencana (pemeliharaan)", TIDAK_TERENCANA: "Tidak terencana (gangguan)" };
export const LABEL_CAKUPAN: Record<string, string> = {
  SIMRS_TOTAL: "SIMRS total", SEBAGIAN_MODUL: "Sebagian modul", JARINGAN: "Jaringan", LISTRIK: "Listrik", SERVER_DATABASE: "Server / database",
  INTEGRASI_EKSTERNAL: "Integrasi eksternal (BPJS, SATUSEHAT, …)", PERANGKAT: "Perangkat (PC, printer, …)",
};
export const STATUS_KEJADIAN: Record<StatusKejadian, { label: string; tone: Tone }> = {
  BERLANGSUNG: { label: "Berlangsung", tone: "danger" }, PULIH: { label: "Pulih — pemulihan data", tone: "warning" }, DITUTUP: { label: "Ditutup", tone: "success" },
};
/** Kejadian yang sudah DITUTUP masih menerima input susulan selama N hari (backend MASA_SUSULAN_HARI). */
export const MASA_SUSULAN_HARI = 7;

/** "2 j 15 m" dari menit. */
export function durasi(menit: number | null | undefined) {
  const m = Math.max(0, Number(menit ?? 0));
  const h = Math.floor(m / 1440);
  const j = Math.floor((m % 1440) / 60);
  const mm = m % 60;
  return h ? `${h} h ${j} j` : j ? `${j} j ${mm} m` : `${mm} m`;
}
export const ukuranBerkas = (b: number) => (b >= 1_048_576 ? `${(b / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

// ---- Hook --------------------------------------------------------------------------
export const dtKeys = { all: ["downtime"] as const };
export const useRingkasanDowntime = () => useQuery({ queryKey: [...dtKeys.all, "ringkasan"], queryFn: () => api.get<RingkasanDowntime>("/downtime/ringkasan"), refetchInterval: 60_000 });
export const useStatusDowntime = () => useQuery({ queryKey: [...dtKeys.all, "status"], queryFn: () => api.get<{ berlangsung: KejadianRingkas[]; susulan: KejadianRingkas[] }>("/downtime/status"), refetchInterval: 60_000 });
export const usePengaturanDowntime = () => useQuery({ queryKey: [...dtKeys.all, "pengaturan"], queryFn: () => api.get<PengaturanDowntime>("/downtime/pengaturan") });
export const useKejadianList = (p: { status?: string; tahun?: string }) =>
  useQuery({ queryKey: [...dtKeys.all, "kejadian", p], queryFn: ({ signal }) => api.get<Kejadian[]>("/downtime/kejadian", { status: p.status || undefined, tahun: p.tahun || undefined }, signal) });
export const useKejadian = (id: number | null) => useQuery({ queryKey: [...dtKeys.all, "kejadian-detail", id], queryFn: () => api.get<Kejadian>(`/downtime/kejadian/${id}`), enabled: Boolean(id) });
export const useSnapshotList = (enabled = true) =>
  useQuery({ queryKey: [...dtKeys.all, "snapshot"], queryFn: () => api.get<{ snapshot: Snapshot[]; unduhan: UnduhanSnapshot[] }>("/downtime/snapshot"), enabled });
export const useSusulanList = (p: { kejadian_id?: string | number; entitas?: string }) =>
  useQuery({
    queryKey: [...dtKeys.all, "susulan", p],
    queryFn: ({ signal }) => api.get<Susulan[]>("/downtime/susulan", { kejadian_id: p.kejadian_id || undefined, entitas: p.entitas || undefined }, signal),
  });

/** Mutasi generik — menyegarkan seluruh cache modul. */
export function useDowntimeAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "put" | "patch"; path: string; body?: unknown }) => api[method]<unknown>(path, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: dtKeys.all }),
  });
}

/** Galat unduhan dengan rincian per kolom (frasa/alasan) agar form bisa menandai kolomnya. */
export class GalatUnduh extends Error {
  fields?: Record<string, string>;
  constructor(message: string, fields?: Record<string, string>) {
    super(message);
    this.fields = fields;
  }
}

/**
 * Unduh snapshot (POST → berkas HTML terenkripsi frasa sandi). Tidak memakai `api` karena
 * responsnya berkas, bukan JSON. 401 → perbarui sesi sekali lalu ulangi.
 */
export async function unduhSnapshot(id: number, body: { frasa: string; alasan: string }): Promise<string> {
  const go = () =>
    fetch(`/api/v1/downtime/snapshot/${id}/unduh`, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: { "X-Requested-With": "simrs", "Content-Type": "application/json", Accept: "text/html, application/json" },
      body: JSON.stringify(body),
    });
  let res = await go();
  if (res.status === 401 && (await perbaruiSesi())) res = await go();
  if (!res.ok) {
    let pesan = `Unduhan gagal (${res.status})`;
    let fields: Record<string, string> | undefined;
    try {
      const j = await res.json();
      pesan = j?.error?.message ?? pesan;
      const d = j?.error?.details;
      if (d && typeof d === "object" && !Array.isArray(d)) fields = d as Record<string, string>;
    } catch {
      // bukan JSON
    }
    throw new GalatUnduh(pesan, fields);
  }
  const cd = res.headers.get("Content-Disposition") ?? "";
  const nama = cd.match(/filename="?([^";]+)"?/i)?.[1] ?? `snapshot-downtime-${id}.html`;
  saveBlob(await res.blob(), nama);
  return nama;
}
