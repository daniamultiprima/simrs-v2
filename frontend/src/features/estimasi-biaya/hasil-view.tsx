"use client";

/**
 * Tampilan hasil hitung estimasi (pratinjau form & detail): ringkasan rentang min–maks,
 * dasar jaminan, peringatan, dan rincian item dengan status jaminan per item.
 */
import { rupiah, angka } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/feedback";
import { LABEL_MODE, LABEL_SUMBER, STATUS_JAMINAN, type ItemHasil, type KontrakInfo, type ModeJaminan, type Ringkas } from "./api";

export const rentang = (a: number, b: number) => (a === b ? rupiah(a) : `${rupiah(a)} – ${rupiah(b)}`);
const rentangQty = (a: number, b: number) => (a === b ? angka(a, 2) : `${angka(a, 2)}–${angka(b, 2)}`);

export function RingkasEstimasi({ r, mode }: { r: Ringkas; mode: ModeJaminan }) {
  const kotak = "rounded-xl border border-border bg-surface p-3";
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className={kotak}>
        <p className="text-xs text-muted">Perkiraan total biaya</p>
        <p className="tabular text-lg font-bold">{rentang(r.total_min, r.total_maks)}</p>
      </div>
      <div className={kotak}>
        <p className="text-xs text-muted">Diskon penjamin</p>
        <p className="tabular text-lg font-bold">{rentang(r.diskon_min, r.diskon_maks)}</p>
      </div>
      <div className={kotak}>
        <p className="text-xs text-muted">{mode === "JKN" ? "Dijamin JKN (tarif RS)" : "Ditanggung penjamin"}</p>
        <p className="tabular text-lg font-bold text-success">{rentang(r.ditanggung_min, r.ditanggung_maks)}</p>
      </div>
      <div className="rounded-xl border-2 border-primary-300 bg-primary-soft p-3">
        <p className="text-xs font-semibold text-primary-700 dark:text-primary-300">Perkiraan dibayar pasien</p>
        <p className="tabular text-lg font-extrabold">{rentang(r.pasien_min, r.pasien_maks)}</p>
      </div>
    </div>
  );
}

export function DasarJaminan({ mode, kontrak, peringatan }: { mode: ModeJaminan; kontrak: KontrakInfo; peringatan: string[] }) {
  return (
    <div className="space-y-2">
      <p className="text-sm">
        <span className="font-semibold">Dasar jaminan:</span> {LABEL_MODE[mode]}
        {kontrak && (
          <span className="text-muted">
            {" "}
            — kontrak {kontrak.no_kontrak} ({kontrak.nama})
            {kontrak.plafon_kunjungan != null && <>, plafon/kunjungan {rupiah(kontrak.plafon_kunjungan)}</>}
            {kontrak.sisa_plafon_tahunan != null && <>, sisa plafon tahunan {rupiah(kontrak.sisa_plafon_tahunan)}</>}
          </span>
        )}
      </p>
      {peringatan.length > 0 && (
        <Alert tone="warning" title="Perhatian">
          <ul className="list-disc space-y-0.5 pl-5">
            {peringatan.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </Alert>
      )}
    </div>
  );
}

export function TabelItemEstimasi({ items }: { items: ItemHasil[] }) {
  if (!items.length) return <p className="text-sm text-muted">Belum ada item.</p>;
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full min-w-[640px] text-sm">
        <thead className="bg-surface-2 text-left text-xs text-muted">
          <tr>
            <th className="px-3 py-2">Uraian</th>
            <th className="px-3 py-2">Kategori</th>
            <th className="px-3 py-2 text-right">Jumlah</th>
            <th className="px-3 py-2 text-right">Harga</th>
            <th className="px-3 py-2 text-right">Subtotal</th>
            <th className="px-3 py-2">Jaminan</th>
          </tr>
        </thead>
        <tbody>
          {items.map((it, i) => (
            <tr key={it.id ?? i} className="border-t border-border align-top">
              <td className="px-3 py-2">
                <p className="font-medium">{it.deskripsi}</p>
                {it.jenis === "MANUAL" && <p className="text-xs text-muted">Perkiraan petugas</p>}
              </td>
              <td className="px-3 py-2 text-muted">{LABEL_SUMBER[it.sumber] ?? it.sumber}</td>
              <td className="tabular px-3 py-2 text-right">{rentangQty(it.qty_min, it.qty_maks)}</td>
              <td className="tabular px-3 py-2 text-right">{rentang(it.harga_min, it.harga_maks)}</td>
              <td className="tabular px-3 py-2 text-right font-semibold">{rentang(it.subtotal_min, it.subtotal_maks)}</td>
              <td className="px-3 py-2">
                <Badge tone={STATUS_JAMINAN[it.status_jaminan]?.tone ?? "neutral"}>{STATUS_JAMINAN[it.status_jaminan]?.label ?? it.status_jaminan}</Badge>
                {it.keterangan_jaminan && <p className="mt-0.5 text-xs text-muted">{it.keterangan_jaminan}</p>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
