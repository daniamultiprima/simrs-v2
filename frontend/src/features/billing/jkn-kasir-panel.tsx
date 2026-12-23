"use client";

/**
 * PANEL JKN DI LAYAR KASIR (penjamin BPJS Kesehatan).
 *
 * Pasien JKN tidak membayar layanan sesuai haknya (Perpres 82/2018 Ps. 68): bagian JKN dicatat sebagai
 * piutang klaim dan diajukan lewat E-Klaim. Yang boleh dibayar di kasir hanya selisih naik kelas atas
 * permintaan sendiri (Permenkes 3/2023 Ps. 48, satu tagihan) atau layanan di luar manfaat JKN.
 * Status klaim diambil dari modul klaim ("Piutang JKN — klaim: <status>").
 */
import Link from "next/link";
import { toast } from "sonner";
import { ShieldCheck } from "lucide-react";
import { rupiah } from "@/lib/format";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { Alert } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { STATUS_KLAIM_KASIR, useBillingAction, type TagihanDetail } from "./api";

export function labelKlaimJkn(status: string | null | undefined) {
  if (!status) return { label: "klaim belum dibuat", tone: "neutral" as const };
  return STATUS_KLAIM_KASIR[status] ?? { label: status.toLowerCase(), tone: "neutral" as const };
}

/** Badge "Piutang JKN — klaim: <status>" (daftar & detail tagihan). */
export function BadgePiutangJkn({ status }: { status: string | null | undefined }) {
  const s = labelKlaimJkn(status);
  return <Badge tone={s.tone}>Piutang JKN — klaim: {s.label}</Badge>;
}

export function JknKasirPanel({ tagihan: t }: { tagihan: TagihanDetail }) {
  const { can } = useAuth();
  const action = useBillingAction();
  const j = t.jkn;
  if (!j || t.multi_penjamin) return null;
  const payor = j.naik_kelas_payor === "pemberi_kerja" ? "pemberi kerja" : j.naik_kelas_payor === "asuransi_tambahan" ? "asuransi tambahan" : "peserta";
  // Bagian pasien yang sah = selisih naik kelas. Lebih dari itu → kemungkinan tanggungan belum/ salah diisi.
  const bagianPasien = Math.max(0, t.total - t.diskon - t.ditanggung);
  const kurangTanggung = t.status === "FINAL" && bagianPasien > j.selisih_naik_kelas && t.ditanggung < j.ditanggung_otomatis && t.dibayar === 0;

  const terapkan = async () => {
    try {
      await action.mutateAsync({ method: "patch", path: `/billing/tagihan/${t.id}/penjamin`, body: { ditanggung: j.ditanggung_otomatis } });
      toast.success("Bagian JKN diterapkan");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-border p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <ShieldCheck className="size-4 text-primary-600" />
        <p className="font-bold">Penjamin JKN (BPJS Kesehatan)</p>
        <BadgePiutangJkn status={j.klaim_status} />
        {j.jenis_kunjungan === "RI" && j.hak_kelas_nama && <Badge tone="neutral">Hak {j.hak_kelas_nama}</Badge>}
        {j.jenis_kunjungan === "RI" && j.kelas_rawat_nama && <Badge tone="neutral">Dirawat di {j.kelas_rawat_nama}</Badge>}
      </div>
      <p className="text-muted">
        Pasien tidak membayar layanan sesuai haknya. Bagian JKN ditutup sebagai <b>piutang klaim JKN</b> dan diajukan lewat E-Klaim (maks. 6 bulan setelah
        pelayanan). Biaya di atas tarif INA-CBG adalah beban RS, bukan tagihan pasien.
        {j.jenis_kunjungan && j.jenis_kunjungan !== "RI" && " Rawat jalan/IGD: tarif INA-CBG tidak berkelas — tidak ada selisih kelas."}
      </p>

      {t.status === "TERBUKA" && (
        <p>
          Saat difinalkan, bagian JKN dihitung otomatis: <b className="tabular">{rupiah(j.ditanggung_otomatis)}</b>
          {j.selisih_naik_kelas > 0 ? ` (total − diskon − selisih naik kelas ${rupiah(j.selisih_naik_kelas)})` : " (total − diskon)"}.
        </p>
      )}

      {j.naik_kelas && j.selisih_status === "TERHITUNG" && (
        <Alert tone="info" title={`Naik kelas ke ${j.naik_kelas_label} (atas permintaan, sudah disetujui)`}>
          Selisih dibayar {payor}: <b className="tabular">{rupiah(j.selisih_naik_kelas)}</b> — satu-satunya bagian yang dibayar di kasir (Permenkes 3/2023 Ps. 48).
        </Alert>
      )}
      {j.naik_kelas && j.selisih_status === "MENUNGGU" && (
        <Alert tone="warning" title={`Naik kelas ke ${j.naik_kelas_label} — selisih belum dihitung`}>
          Selisih menunggu grouping E-Klaim. Jangan tutup tagihan sebelum selisih dihitung dan diterapkan.{" "}
          {t.kunjungan_id && (
            <Link href={`/klaim/${t.kunjungan_id}`} className="font-semibold underline">
              Buka klaim → Naik kelas
            </Link>
          )}
        </Alert>
      )}

      {kurangTanggung && (
        <Alert tone="warning" title="Bagian pasien melebihi selisih naik kelas">
          Sisa {rupiah(bagianPasien)} akan dibayar pasien, padahal bagian pasien JKN yang sah {j.selisih_naik_kelas > 0 ? `hanya ${rupiah(j.selisih_naik_kelas)} (selisih naik kelas)` : "Rp0"}.
          Pungut hanya untuk layanan di luar manfaat JKN.
          {can("kasir.final") && (
            <div className="mt-2">
              <Button size="sm" variant="outline" loading={action.isPending} onClick={terapkan}>
                Terapkan bagian JKN ({rupiah(j.ditanggung_otomatis)})
              </Button>
            </div>
          )}
        </Alert>
      )}

      {j.klaim_status === "DIBAYAR" && j.nominal_dibayar != null && (
        <p className="text-muted">
          Klaim dibayar BPJS {rupiah(j.nominal_dibayar)}
          {j.tarif_klaim != null ? ` (tarif klaim ${rupiah(j.tarif_klaim)})` : ""}.
        </p>
      )}
    </div>
  );
}
