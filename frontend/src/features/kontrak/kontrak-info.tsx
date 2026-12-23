"use client";

/**
 * Rincian kontrak penjamin di drawer kasir: berapa didiskon, ditanggung penjamin,
 * dan dibayar pasien (eksklusi, selisih kelas, kelebihan plafon) — transparan.
 */
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { FileSignature, RefreshCw } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { rupiah } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { useSimulasiKontrak } from "./api";

const SUMBER: Record<string, string> = { ADMINISTRASI: "Administrasi", TINDAKAN: "Tindakan", LAB: "Laboratorium", RADIOLOGI: "Radiologi", OBAT: "Obat & BMHP", KAMAR: "Kamar", LAINNYA: "Lainnya" };

export function KontrakInfo({ tagihanId, status }: { tagihanId: number; status: string }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { data } = useSimulasiKontrak(tagihanId);
  if (!data) return null;
  const h = data.hasil;
  const r = h.rincian;

  const terapkan = async () => {
    try {
      await api.post(`/kontrak/terapkan/${tagihanId}`);
      toast.success("Kontrak diterapkan ulang");
      qc.invalidateQueries();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <div className="rounded-xl border border-border p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-bold">
          <FileSignature className="size-4 text-primary-600" /> Kontrak {data.kontrak.nama}
          <span className="font-normal text-muted">· {data.kontrak.no_kontrak}</span>
        </p>
        <div className="flex items-center gap-2">
          {data.tingkat && <Badge tone="info">{data.tingkat.nama}</Badge>}
          {data.peserta?.no_peserta && <Badge>Peserta {data.peserta.no_peserta}</Badge>}
          {data.sudah_diterapkan ? <Badge tone="success">Diterapkan</Badge> : <Badge tone="warning">Belum diterapkan</Badge>}
        </div>
      </div>
      {data.alasan && <Alert tone="warning" className="mb-3">{data.alasan} — seluruh biaya menjadi tanggungan pasien.</Alert>}
      {data.kontrak.wajib_jaminan && <Alert tone="info" className="mb-3">Kontrak mewajibkan surat jaminan (GL). Pastikan dokumen sudah diterima.</Alert>}

      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        {[
          ["Total", h.total],
          ["Diskon kontrak", h.diskon],
          ["Ditanggung penjamin", h.ditanggung],
          ["Bagian pasien", h.bagian_pasien],
        ].map(([l, v]) => (
          <div key={l as string} className="rounded-lg bg-surface-2 px-3 py-2">
            <dt className="text-xs text-muted">{l}</dt>
            <dd className="tabular font-bold">{rupiah(v as number)}</dd>
          </div>
        ))}
      </dl>

      {(r.per_sumber?.length ?? 0) > 0 && (
        <table className="mt-3 w-full text-xs">
          <thead>
            <tr className="text-left text-muted">
              <th className="py-1 font-semibold">Kategori</th>
              <th className="py-1 text-right font-semibold">Dijamin</th>
              <th className="py-1 text-right font-semibold">Diskon</th>
            </tr>
          </thead>
          <tbody>
            {r.per_sumber!.map((g) => (
              <tr key={g.sumber} className="border-t border-border">
                <td className="py-1">{SUMBER[g.sumber] ?? g.sumber} {g.aturan && <span className="text-subtle">({g.aturan})</span>}</td>
                <td className="tabular py-1 text-right">{rupiah(g.dijamin)}</td>
                <td className="tabular py-1 text-right">{rupiah(g.diskon)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <ul className="mt-3 space-y-1 text-xs text-muted">
        {(r.pasien_eksklusi ?? 0) > 0 && <li>• Tidak dijamin (eksklusi): <b className="text-fg">{rupiah(r.pasien_eksklusi)}</b> — {r.eksklusi?.map((e) => e.deskripsi).filter(Boolean).join(", ")}</li>}
        {(r.selisih_kelas ?? 0) > 0 && <li>• Selisih naik kelas kamar: <b className="text-fg">{rupiah(r.selisih_kelas)}</b></li>}
        {(r.kelebihan_plafon ?? 0) > 0 && <li>• Melebihi plafon ({rupiah(r.plafon?.berlaku)}): <b className="text-fg">{rupiah(r.kelebihan_plafon)}</b></li>}
        {(r.risk_sharing?.nominal ?? 0) > 0 && (
          <li>
            • Risk sharing peserta (POJK 36/2025) {r.risk_sharing!.persen}% {r.risk_sharing!.maks != null ? `maks ${rupiah(r.risk_sharing!.maks)} ` : ""}
            ({r.risk_sharing!.jenis === "RI" ? "rawat inap" : "rawat jalan"}): <b className="text-fg">{rupiah(r.risk_sharing!.nominal)}</b>
          </li>
        )}
      </ul>

      {can("kasir.final") && ["TERBUKA", "FINAL"].includes(status) && (
        <Button size="sm" variant="outline" className="mt-3" icon={<RefreshCw />} onClick={terapkan}>
          Terapkan ulang kontrak
        </Button>
      )}
    </div>
  );
}
