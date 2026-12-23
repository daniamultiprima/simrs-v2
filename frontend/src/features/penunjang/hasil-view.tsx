"use client";

/**
 * Tampilan hasil penunjang (baca saja) — dipakai di RME & worklist.
 *  - Lab: tabel parameter dengan flag berwarna (H/L, KRITIS)
 *  - Radiologi: teks expertise + kesan
 */
import { cn } from "@/lib/cn";
import { FLAG_STYLE, type OrderPenunjang } from "./api";
import { HasilEndoskopiView, HasilMikroView, HasilPAView } from "./hasil-lanjut-view";
import { LampiranGallery } from "@/components/media/lampiran-gallery";
import { UsgOrderSection } from "@/features/usg/usg-order-section";

export function HasilView({ order }: { order: OrderPenunjang }) {
  if (!order.items?.length) return null;
  return (
    <div className="space-y-4">
      {order.items
        .filter((i) => i.status !== "BATAL")
        .map((it) => (
          <div key={it.id}>
            <p className="mb-1.5 text-sm font-bold">{it.layanan_nama}</p>
            {it.parameter.length > 0 && (
              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full text-sm">
                  <thead className="bg-surface-2 text-xs text-muted">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold">Pemeriksaan</th>
                      <th className="px-3 py-2 text-right font-semibold">Hasil</th>
                      <th className="px-3 py-2 text-left font-semibold">Satuan</th>
                      <th className="px-3 py-2 text-left font-semibold">Nilai rujukan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {it.parameter.map((p) => {
                      const f = p.hasil?.flag ?? "N";
                      const kritis = f === "HH" || f === "LL";
                      return (
                        <tr key={p.id} className={cn("border-t border-border", kritis && "bg-danger-soft")}>
                          <td className="px-3 py-1.5">{p.nama}</td>
                          <td className={cn("tabular px-3 py-1.5 text-right", FLAG_STYLE[f].cls)}>
                            {p.hasil?.nilai ?? <span className="text-subtle">—</span>}
                            {FLAG_STYLE[f].label && <span className="ml-1.5 text-[11px]">{FLAG_STYLE[f].label}</span>}
                          </td>
                          <td className="px-3 py-1.5 text-muted">{p.satuan ?? ""}</td>
                          <td className="px-3 py-1.5 text-muted">{p.nilai_rujukan ?? ""}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {it.hasil_pa && <HasilPAView h={it.hasil_pa} />}
            {it.hasil_mikro && <HasilMikroView h={it.hasil_mikro} />}
            {it.hasil_endoskopi && <HasilEndoskopiView h={it.hasil_endoskopi} />}
            {(it.hasil_teks || it.kesan) && !it.hasil_pa && !it.hasil_mikro && !it.hasil_endoskopi && (
              <div className="rounded-xl border border-border bg-surface-2/40 p-3 text-sm">
                {it.hasil_teks && <p className="whitespace-pre-wrap">{it.hasil_teks}</p>}
                {it.kesan && (
                  <p className="mt-2">
                    <b>Kesan:</b> <span className="whitespace-pre-wrap">{it.kesan}</span>
                  </p>
                )}
              </div>
            )}
          </div>
        ))}
      {/* Layanan USG radiologi: tautan laporan USG terstruktur (biometri, gambar, cetak). */}
      <UsgOrderSection order={order} />
      {/* Lampiran: gambar/PDF/DICOM dibuka langsung di web (zoom, putar, window/level). */}
      {order.lampiran && order.lampiran.length > 0 && (
        <LampiranGallery items={order.lampiran.map((l) => ({ id: l.id, url: `/api/v1/lampiran/${l.id}`, name: l.nama_asli, mime: l.mime }))} />
      )}
    </div>
  );
}
