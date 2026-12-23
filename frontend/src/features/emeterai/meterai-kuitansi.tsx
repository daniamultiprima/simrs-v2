"use client";

/**
 * Penanda bea meterai pada cetak kuitansi / invoice (N3-08, UU 10/2020).
 * PERLU → kotak tempat meterai + catatan wajib bea meterai (layar: peringatan tambahan, tidak dicetak).
 * TERBUBUH → nomor seri meterai elektronik (dokumen sah = PDF bermeterai di menu e-Meterai).
 */
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { rupiah } from "@/lib/format";

type Status = { ambang: number; integrasi_aktif: boolean; dokumen: { status: string; nomor_seri: string | null } | null };

export function MeteraiDokumen({ jenis, refId }: { jenis: "KUITANSI" | "INVOICE_PENJAMIN"; refId: number }) {
  const { data } = useQuery({
    queryKey: ["emeterai", "status", jenis, refId],
    queryFn: () => api.get<Status>("/emeterai/status", { jenis, ref_id: refId }),
    retry: false,
    staleTime: 30_000,
  });
  const d = data?.dokumen;
  if (!d || d.status === "DIBATALKAN") return null;
  if (d.status === "TERBUBUH") {
    return <p className="text-[8pt]">Bermeterai elektronik No. seri {d.nomor_seri}. Dokumen sah adalah salinan PDF bermeterai.</p>;
  }
  return (
    <div className="flex items-center gap-3">
      <div className="grid h-16 w-24 shrink-0 place-items-center border border-dashed border-black/70 text-[7pt] text-black/60">METERAI</div>
      <div className="text-[8pt]">
        <p className="font-semibold">Wajib bea meterai (UU 10/2020) — nominal di atas {rupiah(data!.ambang)}.</p>
        <p className="print:hidden text-red-600">Perlu meterai: bubuhkan lewat menu Keuangan → e-Meterai{data!.integrasi_aktif ? "" : " (integrasi distributor belum aktif — catat meterai manual)"}.</p>
      </div>
    </div>
  );
}
