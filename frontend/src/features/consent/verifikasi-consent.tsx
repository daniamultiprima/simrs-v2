"use client";

/**
 * Halaman PUBLIK verifikasi keaslian dokumen persetujuan (dibuka dari QR).
 * Hanya menampilkan informasi minimal — tanpa No. RM, NIK, atau isi medis.
 */
import { useQuery } from "@tanstack/react-query";
import { BadgeCheck, ShieldX } from "lucide-react";
import { api } from "@/lib/api";
import { tanggalJam } from "@/lib/format";
import { Spinner } from "@/components/ui/feedback";

type Hasil = { valid: boolean; status?: string; jenis?: string; judul?: string; keputusan?: string; ditandatangani_at?: string; pasien_inisial?: string; rumah_sakit?: string };

export function VerifikasiConsent({ token }: { token: string }) {
  const { data, isLoading } = useQuery({ queryKey: ["verif-consent", token], queryFn: () => api.get<Hasil>(`/consent/verifikasi/${encodeURIComponent(token)}`), retry: false });
  return (
    <div className="grid min-h-screen place-items-center bg-bg px-6">
      <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-8 text-center shadow-card">
        {isLoading ? (
          <Spinner />
        ) : data?.valid ? (
          <>
            <BadgeCheck className="mx-auto mb-3 size-14 text-success" />
            <h1 className="text-xl font-extrabold">Dokumen asli & sah</h1>
            <p className="mt-1 text-sm text-muted">{data.rumah_sakit}</p>
            <dl className="mt-6 space-y-2 text-left text-sm">
              <div className="flex justify-between gap-4"><dt className="text-muted">Dokumen</dt><dd className="text-right font-semibold">{data.judul}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-muted">Keputusan</dt><dd className="font-semibold">{data.keputusan === "MENOLAK" ? "Menolak" : "Menyetujui"}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-muted">Pasien</dt><dd className="font-semibold">{data.pasien_inisial}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-muted">Ditandatangani</dt><dd className="font-semibold">{tanggalJam(data.ditandatangani_at)}</dd></div>
            </dl>
          </>
        ) : (
          <>
            <ShieldX className="mx-auto mb-3 size-14 text-danger" />
            <h1 className="text-xl font-extrabold">{data?.status === "DIBATALKAN" ? "Dokumen telah dibatalkan" : "Dokumen tidak ditemukan"}</h1>
            <p className="mt-2 text-sm text-muted">Kode QR tidak cocok dengan dokumen sah di {data?.rumah_sakit ?? "rumah sakit"}. Hubungi bagian rekam medis bila ragu.</p>
          </>
        )}
      </div>
    </div>
  );
}
