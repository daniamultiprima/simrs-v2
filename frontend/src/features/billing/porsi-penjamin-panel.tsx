"use client";

/**
 * PORSI PER PENJAMIN (multi-penjamin / COB berjenjang) di drawer kasir.
 * Tagihan FINAL/LUNAS → porsi tersimpan (dasar jurnal & piutang per penjamin, invoice per penjamin);
 * TERBUKA → simulasi pembagian (akan diterapkan saat Finalkan). "Hitung ulang porsi" untuk TERBUKA/FINAL
 * (ditolak bila porsi sudah masuk invoice / ada pembayaran online menunggu).
 */
import { toast } from "sonner";
import { useQuery } from "@tanstack/react-query";
import { Layers, RefreshCw } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { useBillingAction, type TagihanDetail } from "./api";

type Simulasi = {
  multi_penjamin: boolean;
  simulasi: {
    total: number;
    diskon: number;
    ditanggung: number;
    bagian_pasien: number;
    risk_sharing: number;
    blokir: string | null;
    peringatan: string[];
    porsi: { penjamin_id: number; nama: string | null; urutan: number; batas: number | null; nominal: number; risk_sharing: number; keterangan: string; no_jaminan: string | null; kasus: string | null }[];
  } | null;
};

export function PorsiPenjaminPanel({ tagihan: t }: { tagihan: TagihanDetail }) {
  const { can } = useAuth();
  const action = useBillingAction();
  const terbuka = t.status === "TERBUKA";
  const sim = useQuery({
    queryKey: ["billing", "porsi", t.id, t.total, t.diskon, t.status],
    queryFn: ({ signal }) => api.get<Simulasi>(`/billing/tagihan/${t.id}/porsi-penjamin`, undefined, signal),
    enabled: Boolean(t.multi_penjamin),
  });
  if (!t.multi_penjamin && !(t.porsi_penjamin?.length)) return null;

  const hitungUlang = async () => {
    try {
      await action.mutateAsync({ method: "post", path: `/billing/tagihan/${t.id}/porsi-penjamin/hitung-ulang` });
      toast.success("Porsi penjamin dihitung ulang");
      sim.refetch();
    } catch (e) {
      toastGagal(e);
    }
  };

  const s = sim.data?.simulasi;
  // FINAL/LUNAS: tampilkan porsi tersimpan (yang dijurnal); TERBUKA: simulasi.
  const baris: { key: string; nama: string; nominal: number; risk: number; ket: string; invoice?: string | null }[] = terbuka || !t.porsi_penjamin?.length
    ? (s?.porsi ?? []).map((p) => ({ key: String(p.penjamin_id), nama: p.nama ?? `#${p.penjamin_id}`, nominal: p.nominal, risk: p.risk_sharing, ket: [p.keterangan, p.no_jaminan ? `No. jaminan ${p.no_jaminan}` : null, p.kasus ? `Kasus ${p.kasus}` : null].filter(Boolean).join(" · ") }))
    : t.porsi_penjamin.map((p) => ({ key: String(p.penjamin_id), nama: p.penjamin_nama, nominal: p.nominal, risk: p.risk_sharing, ket: p.rincian?.keterangan ?? "", invoice: p.no_invoice }));
  const pasien = terbuka ? s?.bagian_pasien ?? null : t.total - t.diskon - t.ditanggung;

  return (
    <div className="rounded-xl border border-border p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-bold">
          <Layers className="size-4 text-primary-600" /> Multi-penjamin
        </p>
        <Badge tone={terbuka ? "warning" : "success"}>{terbuka ? "Simulasi — diterapkan saat finalisasi" : "Porsi tersimpan"}</Badge>
      </div>
      {sim.error && <Alert tone="danger" className="mb-3">{errorMessage(sim.error)}</Alert>}
      {s?.blokir && <Alert tone="warning" className="mb-3">{s.blokir}</Alert>}
      {s?.peringatan?.map((p) => <Alert key={p} tone="info" className="mb-2">{p}</Alert>)}
      <ol className="divide-y divide-border rounded-lg border border-border text-sm">
        {baris.map((b, i) => (
          <li key={b.key} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2">
            <div className="min-w-0">
              <p className="font-semibold">{["I", "II", "III", "IV"][i] ?? i + 1}. {b.nama}</p>
              {b.ket && <p className="text-xs text-muted">{b.ket}</p>}
              {b.risk > 0 && <p className="text-xs text-warning">Risk sharing peserta {rupiah(b.risk)} → bagian pasien</p>}
              {b.invoice && <p className="text-xs text-muted">Invoice {b.invoice}</p>}
            </div>
            <span className="tabular font-bold">{rupiah(b.nominal)}</span>
          </li>
        ))}
        <li className="flex justify-between gap-2 bg-surface-2 px-3 py-2">
          <span className="font-semibold">Bagian pasien</span>
          <span className="tabular font-bold">{pasien == null ? "-" : rupiah(pasien)}</span>
        </li>
      </ol>
      {can("kasir.final") && ["TERBUKA", "FINAL"].includes(t.status) && t.multi_penjamin && (
        <Button size="sm" variant="outline" className="mt-3" icon={<RefreshCw />} loading={action.isPending} onClick={hitungUlang}>
          Hitung ulang porsi
        </Button>
      )}
    </div>
  );
}

