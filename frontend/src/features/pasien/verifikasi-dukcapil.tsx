"use client";

/**
 * VERIFIKASI NIK DUKCAPIL — tombol kecil di bawah isian NIK (form ubah pasien).
 *
 * POST /dukcapil/verifikasi { pasien_id } mencocokkan NIK + nama + tanggal lahir (+ jenis kelamin)
 * yang TERSIMPAN dengan data kependudukan; GET /dukcapil/riwayat/:id menampilkan hasil terakhir.
 * Data balikan Dukcapil tidak disimpan (UU 27/2022 PDP) — hanya hasil cocok/tidak per atribut.
 * Adapter menunggu PKS Dukcapil: bila integrasi belum aktif server menjawab 503 dan pesannya
 * ditampilkan apa adanya (mengarahkan ke Konsol Sistem → Integrasi).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BadgeCheck } from "lucide-react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

type HasilDukcapil = "SESUAI" | "TIDAK_SESUAI" | "TIDAK_DITEMUKAN" | "GAGAL";
type Rincian = Partial<Record<"nik" | "nama" | "tanggal_lahir" | "jenis_kelamin", boolean>>;
type Verifikasi = { hasil: HasilDukcapil; rincian: Rincian; pesan?: string };
type RiwayatDukcapil = { id: number; hasil: HasilDukcapil; rincian: Rincian | string | null; created_at: string; pengguna_nama: string | null };

const LABEL: Record<HasilDukcapil, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  SESUAI: { label: "Sesuai Dukcapil", tone: "success" },
  TIDAK_SESUAI: { label: "Tidak sesuai Dukcapil", tone: "danger" },
  TIDAK_DITEMUKAN: { label: "NIK tidak ditemukan", tone: "warning" },
  GAGAL: { label: "Verifikasi gagal", tone: "neutral" },
};
const ATRIBUT: Record<string, string> = { nik: "NIK", nama: "nama", tanggal_lahir: "tanggal lahir", jenis_kelamin: "jenis kelamin" };

/** Atribut yang tidak cocok, mis. "nama, tanggal lahir". */
function tidakCocok(r: Rincian | string | null | undefined) {
  let o: Rincian = {};
  try {
    o = typeof r === "string" ? (JSON.parse(r) as Rincian) : (r ?? {});
  } catch {
    // rincian bukan JSON → tidak ada atribut yang bisa ditampilkan
  }
  return Object.entries(o)
    .filter(([, v]) => v === false)
    .map(([k]) => ATRIBUT[k] ?? k)
    .join(", ");
}

export function VerifikasiDukcapil({ pasienId, nikTersimpan, nikForm }: { pasienId: number; nikTersimpan: string | null | undefined; nikForm: string | null | undefined }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const bolehLihat = can("pasien.lihat");
  const bolehVerif = can("pasien.ubah", "pendaftaran.tambah");
  const riwayat = useQuery({
    queryKey: ["pasien", "dukcapil", pasienId],
    queryFn: ({ signal }) => api.get<RiwayatDukcapil[]>(`/dukcapil/riwayat/${pasienId}`, undefined, signal),
    enabled: bolehLihat,
    retry: false,
    staleTime: 60_000,
  });
  const verif = useMutation({
    mutationFn: () => api.post<Verifikasi>("/dukcapil/verifikasi", { pasien_id: pasienId }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["pasien", "dukcapil", pasienId] }),
  });

  const nikValid = /^\d{16}$/.test(String(nikTersimpan ?? ""));
  if (!nikValid || (!bolehVerif && !riwayat.data?.length)) return null;
  const berubah = String(nikForm ?? "").trim() !== String(nikTersimpan ?? "");
  const terakhir = riwayat.data?.[0];

  const jalankan = async () => {
    try {
      const r = await verif.mutateAsync();
      if (r.hasil === "SESUAI") toast.success("NIK, nama, dan tanggal lahir sesuai data Dukcapil");
      else if (r.hasil === "TIDAK_SESUAI") toast.warning(`Data pasien tidak sesuai Dukcapil: ${tidakCocok(r.rincian) || "periksa kembali identitas"}`, { duration: 10_000 });
      else if (r.hasil === "TIDAK_DITEMUKAN") toast.warning(`NIK tidak ditemukan di Dukcapil${r.pesan ? ` (${r.pesan})` : ""}`, { duration: 10_000 });
      else toast.error(`Verifikasi Dukcapil gagal${r.pesan ? `: ${r.pesan}` : ""}`);
    } catch (e) {
      // 503 INTEGRASI_NONAKTIF / INTEGRASI_BELUM_LENGKAP: adapter menunggu PKS Dukcapil.
      toast.error(errorMessage(e), { duration: e instanceof ApiError && e.status === 503 ? 10_000 : 6_000 });
    }
  };

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
      {bolehVerif && (
        <Button type="button" size="xs" variant="outline" icon={<BadgeCheck />} loading={verif.isPending} disabled={berubah} onClick={jalankan} title={berubah ? "Simpan perubahan NIK terlebih dulu — verifikasi memakai data tersimpan" : undefined}>
          Verifikasi NIK (Dukcapil)
        </Button>
      )}
      {berubah && bolehVerif && <span className="text-subtle">Simpan perubahan NIK dulu untuk memverifikasi.</span>}
      {terakhir && !berubah && (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <Badge tone={LABEL[terakhir.hasil].tone}>{LABEL[terakhir.hasil].label}</Badge>
          <span className="text-subtle">
            {terakhir.hasil === "TIDAK_SESUAI" && tidakCocok(terakhir.rincian) ? `${tidakCocok(terakhir.rincian)} berbeda · ` : ""}
            {tanggalJam(terakhir.created_at)}
            {terakhir.pengguna_nama ? ` · ${terakhir.pengguna_nama}` : ""}
          </span>
        </span>
      )}
    </div>
  );
}
