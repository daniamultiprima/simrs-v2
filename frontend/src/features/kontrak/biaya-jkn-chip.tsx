"use client";

/**
 * Chip biaya berjalan pasien JKN di header RME (v1 "limit price"):
 * hijau < 75% estimasi tarif klaim, kuning ≥ 75% (ambang 75/90%), merah ≥ 100%.
 * Estimasi = hasil grouper klaim bila sudah ada, selain itu plafon yang diatur RS — untuk rawat inap
 * sesuai HAK kelas peserta; rawat jalan/IGD tidak berkelas.
 * Diperbarui seketika saat item tagihan berubah (socket `tagihan:item` di room kunjungan: tindakan,
 * obat/BMHP, lab/radiologi, kamar). Ambang baru → toast + notifikasi lonceng DPJP/MPP/kepala ruang.
 * Persentase ini INFORMASI KENDALI BIAYA RS — bukan batas layanan & bukan tagihan pasien.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Gauge } from "lucide-react";
import { api } from "@/lib/api";
import { angka, rupiah } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useSocketEvent } from "@/hooks/use-socket";
import { Modal } from "@/components/ui/modal";
import { Alert } from "@/components/ui/feedback";
import { DescList } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { MonitorRow } from "./api";

export const LEVEL_TONE: Record<MonitorRow["level"], string> = {
  AMAN: "bg-success-soft text-success ring-success/25",
  WASPADA: "bg-warning-soft text-warning ring-warning/25",
  MELEWATI: "bg-danger-soft text-danger ring-danger/25",
  TIDAK_ADA_ESTIMASI: "bg-surface-2 text-muted ring-border",
};

const BAR_TONE: Record<MonitorRow["level"], string> = {
  AMAN: "bg-success",
  WASPADA: "bg-warning",
  MELEWATI: "bg-danger",
  TIDAK_ADA_ESTIMASI: "bg-border",
};

const SUMBER_SELISIH: Record<string, string> = {
  EKLAIM: "resmi E-Klaim (add_payment_amt)",
  HITUNG: "hitung tarif per kelas",
  MANUAL: "manual",
  GROUPER: "tarif per kelas hasil grouper",
  PERKIRAAN_PLAFON: "perkiraan dari plafon RS (maksimum, belum grouping)",
};

export const PENJELASAN_JKN =
  "Persentase ini informasi kendali biaya RS (case-mix), bukan batas layanan. Layanan yang dibutuhkan secara medis tetap diberikan, dan kelebihan biaya di atas tarif INA-CBG TIDAK boleh ditagihkan ke pasien JKN (Perpres 82/2018 Ps. 68). Yang boleh dibayar pasien hanya selisih naik kelas atas permintaan sendiri yang sudah disetujui tertulis.";

const kunciMonitor = (kunjunganId: number) => ["kontrak", "monitoring", kunjunganId] as const;

export function BiayaJknChip({ kunjunganId }: { kunjunganId: number }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const { data } = useQuery({
    queryKey: kunciMonitor(kunjunganId),
    queryFn: ({ signal }) => api.get<MonitorRow | null>(`/kontrak/monitoring-jkn/${kunjunganId}`, undefined, signal),
    // Kamar rawat inap bertambah seiring waktu → tetap disegarkan berkala; item lain lewat socket.
    refetchInterval: 60_000,
  });
  const segarkan = () => qc.invalidateQueries({ queryKey: kunciMonitor(kunjunganId) });
  useSocketEvent(`kunjungan:${kunjunganId}`, "tagihan:item", segarkan);
  useSocketEvent<{ ambang: number; persen: number }>(`kunjungan:${kunjunganId}`, "jkn:ambang", (p) => {
    segarkan();
    const teks = p.ambang >= 100 ? `Biaya JKN melewati estimasi INA-CBG (${angka(p.persen, 1)}%)` : `Biaya JKN mencapai ${p.ambang}% estimasi INA-CBG`;
    toast.warning(teks, { description: "Info kendali biaya RS — layanan medis tetap diberikan dan tidak ditagihkan ke pasien.", duration: 12_000 });
  });
  if (!data) return null;
  const title = `Biaya berjalan ${rupiah(data.biaya)} dari estimasi ${data.estimasi ? rupiah(data.estimasi) : "-"} (${data.sumber_estimasi === "GROUPER" ? "hasil grouper" : "plafon RS"}) — klik untuk rincian`;
  return (
    <>
      <button
        type="button"
        title={title}
        onClick={() => setOpen(true)}
        className={cn("inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-bold ring-1 ring-inset", LEVEL_TONE[data.level])}
      >
        <Gauge className="size-3.5" />
        {data.persen != null ? `${angka(data.persen, 1)}%` : "—"} <span className="hidden font-semibold sm:inline">biaya JKN</span>
      </button>
      <Modal open={open} onOpenChange={setOpen} title="Biaya JKN berjalan" description={`${data.no_registrasi} · ${data.jenis === "RI" ? "Rawat inap" : data.jenis === "IGD" ? "IGD" : "Rawat jalan"}`} dismissable>
        <RincianBiayaJkn data={data} />
      </Modal>
    </>
  );
}

/** Rincian monitoring biaya JKN (dipakai chip RME; bisa dipakai layar MPP/kasir). */
export function RincianBiayaJkn({ data }: { data: MonitorRow }) {
  const persen = data.persen ?? 0;
  const lebar = Math.min(100, (persen / 120) * 100);
  const nk = data.naik_kelas;
  return (
    <div className="space-y-4 text-sm">
      <div>
        <div className="mb-1 flex items-baseline justify-between gap-2">
          <span className="font-semibold">{data.persen != null ? `${angka(data.persen, 1)}% dari estimasi` : "Belum ada estimasi tarif"}</span>
          {data.ambang != null && <Badge tone={data.ambang >= 100 ? "danger" : "warning"}>Ambang {data.ambang}%</Badge>}
        </div>
        {/* Skala 0–120%: penanda ambang 75 / 90 / 100%. */}
        <div className="relative h-2.5 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuemin={0} aria-valuemax={120} aria-valuenow={Math.round(persen)} aria-label="Persentase biaya terhadap estimasi INA-CBG">
          <div className={cn("h-full rounded-full", BAR_TONE[data.level])} style={{ width: `${lebar}%` }} />
          {[75, 90, 100].map((a) => (
            <span key={a} className="absolute inset-y-0 w-px bg-fg/40" style={{ left: `${(a / 120) * 100}%` }} aria-hidden />
          ))}
        </div>
        <div className="mt-1 flex justify-between text-[11px] text-muted">
          <span>0%</span>
          <span>75% · 90% · 100%</span>
        </div>
      </div>

      <DescList
        cols={2}
        items={[
          { label: "Biaya tagihan", value: rupiah(data.tagihan_total ?? data.biaya) },
          ...(data.jenis === "RI" ? [{ label: "Kamar berjalan (belum ditagihkan)", value: rupiah(data.kamar_berjalan ?? 0) }] : []),
          { label: "Total biaya berjalan", value: <span className="font-bold">{rupiah(data.biaya)}</span> },
          {
            label: "Estimasi tarif INA-CBG",
            value: data.estimasi != null ? `${rupiah(data.estimasi)} (${data.sumber_estimasi === "GROUPER" ? "hasil grouper" : "plafon RS"})` : "Belum diatur — isi plafon JKN",
          },
          {
            label: "Kelas tarif",
            value:
              data.jenis === "RI"
                ? data.hak_kelas
                  ? `Hak kelas ${data.hak_kelas}${data.hak_sumber === "SEP" ? " (dari SEP)" : ""}`
                  : "Hak kelas belum diketahui"
                : "Tidak berkelas (tarif rawat jalan/IGD)",
          },
          ...(data.klaim_status ? [{ label: "Status klaim", value: data.klaim_status }] : []),
        ]}
      />

      {nk && (
        <div className="rounded-xl border border-border p-3">
          <p className="font-semibold">
            Naik kelas: {nk.label} {nk.tercatat ? <Badge tone="primary">Tercatat (persetujuan)</Badge> : <Badge tone="warning">Belum dicatat</Badge>}
          </p>
          {nk.boleh ? (
            <p className="mt-1 text-muted">
              Estimasi selisih dibayar {nk.payor ? nk.payor.replace("_", " ") : "peserta"}:{" "}
              <span className="font-semibold text-fg">{nk.selisih != null ? rupiah(nk.selisih) : "menunggu tarif per kelas"}</span>
              {nk.sumber ? ` — ${SUMBER_SELISIH[nk.sumber] ?? nk.sumber}` : ""}. Dasar: Permenkes 3/2023 Ps. 48 (kelas 2→1 = selisih tarif INA-CBG; di atas kelas 1 maks. 75% tarif kelas 1).
            </p>
          ) : (
            <p className="mt-1 text-danger">{nk.alasan ?? "Peserta tidak berhak naik kelas"} — selisih tidak boleh ditagihkan.</p>
          )}
        </div>
      )}

      {(data.catatan ?? []).length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-muted">
          {(data.catatan ?? []).map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      )}

      <Alert tone="info" title="Bukan tagihan pasien">
        {PENJELASAN_JKN}
      </Alert>
    </div>
  );
}
