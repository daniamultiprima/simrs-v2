"use client";

/**
 * TAMPILAN HASIL PENUNJANG LANJUT (baca saja) — dipakai di drawer, RME, & halaman cetak.
 * HTML dari server sudah disanitasi (allowlist tag) sebelum disimpan; RichTextView
 * merender ulang dengan sanitasi sisi klien.
 */
import { cn } from "@/lib/cn";
import { RichTextView } from "@/components/media/rich-text";
import { LABEL_KULTUR, type HasilEndoskopi, type HasilMikro, type HasilPA } from "./api";

const SIR_CLS = { S: "text-success", I: "text-warning", R: "text-danger font-bold" } as const;

function Baris({ label, children }: { label: string; children: React.ReactNode }) {
  if (children === null || children === undefined || children === "") return null;
  return (
    <div className="grid gap-1 sm:grid-cols-[180px_1fr]">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <div className="text-sm">{children}</div>
    </div>
  );
}

export function HasilPAView({ h }: { h: HasilPA }) {
  const icdo = [h.icdo_topografi, h.icdo_morfologi].filter(Boolean).join(" · ");
  return (
    <div className="space-y-3 rounded-xl border border-border p-4">
      <div className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        {h.no_sediaan && <p><span className="text-muted">No. sediaan:</span> <b>{h.no_sediaan}</b></p>}
        {h.jenis_spesimen && <p><span className="text-muted">Spesimen:</span> {h.jenis_spesimen}</p>}
        {h.lokasi_jaringan && <p><span className="text-muted">Lokasi:</span> {h.lokasi_jaringan}</p>}
        {h.fiksasi && <p><span className="text-muted">Fiksasi:</span> {h.fiksasi}</p>}
      </div>
      <Baris label="Makroskopis">{h.makroskopis ? <RichTextView html={h.makroskopis} /> : null}</Baris>
      <Baris label="Mikroskopis">{h.mikroskopis ? <RichTextView html={h.mikroskopis} /> : null}</Baris>
      <Baris label="Kesimpulan">{h.kesimpulan ? <p className="whitespace-pre-wrap font-semibold">{h.kesimpulan}</p> : null}</Baris>
      <Baris label="ICD-O">{icdo || null}</Baris>
      <Baris label="Catatan">{h.catatan}</Baris>
    </div>
  );
}

export function HasilMikroView({ h }: { h: HasilMikro }) {
  return (
    <div className="space-y-3 rounded-xl border border-border p-4">
      <div className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        {h.spesimen && <p><span className="text-muted">Spesimen:</span> {h.spesimen}</p>}
        {h.hasil_kultur && (
          <p>
            <span className="text-muted">Kultur:</span> <b>{LABEL_KULTUR[h.hasil_kultur] ?? h.hasil_kultur}</b>
          </p>
        )}
      </div>
      <Baris label="Pewarnaan Gram">{h.pewarnaan_gram ? <p className="whitespace-pre-wrap">{h.pewarnaan_gram}</p> : null}</Baris>
      {h.isolat.map((iso, idx) => (
        <div key={iso.id ?? idx} className="space-y-2">
          <p className="text-sm">
            <b>Isolat {idx + 1}:</b> <i>{iso.organisme}</i>
            {iso.jumlah_koloni && <span className="text-muted"> · {iso.jumlah_koloni}</span>}
            {Boolean(iso.is_esbl) && <span className="ml-2 rounded bg-danger-soft px-1.5 text-xs font-bold text-danger">ESBL</span>}
            {Boolean(iso.is_mdro) && <span className="ml-2 rounded bg-danger-soft px-1.5 text-xs font-bold text-danger">MDRO</span>}
          </p>
          {iso.sensitivitas.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-sm">
                <thead className="bg-surface-2 text-xs text-muted">
                  <tr>
                    <th className="px-3 py-1.5 text-left">Antibiotik</th>
                    <th className="px-3 py-1.5 text-left">Golongan</th>
                    <th className="px-3 py-1.5 text-center">MIC</th>
                    <th className="px-3 py-1.5 text-center">Interpretasi</th>
                  </tr>
                </thead>
                <tbody>
                  {iso.sensitivitas.map((s) => (
                    <tr key={s.antibiotik_id} className="border-t border-border">
                      <td className="px-3 py-1">{s.antibiotik_nama ?? s.antibiotik_kode ?? s.antibiotik_id}</td>
                      <td className="px-3 py-1 text-muted">{s.golongan ?? ""}</td>
                      <td className="tabular px-3 py-1 text-center">{s.mic ?? ""}</td>
                      <td className={cn("px-3 py-1 text-center font-semibold", SIR_CLS[s.interpretasi])}>{s.interpretasi}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ))}
      <Baris label="Kesimpulan">{h.kesimpulan ? <p className="whitespace-pre-wrap font-semibold">{h.kesimpulan}</p> : null}</Baris>
      <Baris label="Catatan">{h.catatan}</Baris>
      {h.isolat.length > 0 && <p className="text-[11px] text-subtle">S = sensitif · I = intermediet · R = resisten</p>}
    </div>
  );
}

export function HasilEndoskopiView({ h }: { h: HasilEndoskopi }) {
  return (
    <div className="space-y-3 rounded-xl border border-border p-4">
      <div className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
        {h.prosedur && <p><span className="text-muted">Prosedur:</span> <b>{h.prosedur}</b></p>}
        {h.indikasi && <p><span className="text-muted">Indikasi:</span> {h.indikasi}</p>}
        {h.sedasi && <p><span className="text-muted">Sedasi:</span> {h.sedasi}</p>}
      </div>
      {(h.temuan ?? []).length > 0 && (
        <div className="divide-y divide-border rounded-lg border border-border">
          {(h.temuan ?? []).map((t, i) => (
            <div key={i} className="grid gap-1 p-3 sm:grid-cols-[180px_1fr]">
              <p className="text-sm font-semibold">{t.lokasi}</p>
              <RichTextView html={t.temuan} />
            </div>
          ))}
        </div>
      )}
      <Baris label="Kesimpulan">{h.kesimpulan ? <p className="whitespace-pre-wrap font-semibold">{h.kesimpulan}</p> : null}</Baris>
      <Baris label="Saran">{h.saran ? <p className="whitespace-pre-wrap">{h.saran}</p> : null}</Baris>
      {h.biopsi_order_id && <p className="text-xs text-muted">Biopsi dikirim ke Patologi Anatomi.</p>}
    </div>
  );
}
