"use client";

/**
 * Cetak ETIKET MAKANAN sesuai filter (tanggal, waktu makan, ruangan).
 * Satu etiket per porsi; ukuran kecil (±80 mm) untuk label nampan/plato.
 */
import { useSearchParams } from "next/navigation";
import { errorMessage } from "@/lib/api";
import { angka, tanggal } from "@/lib/format";
import { PrintDocument, useAllSettings } from "@/components/print/print-layout";
import { labelWaktu, useDistribusi } from "./api";

export function CetakEtiketGizi() {
  const sp = useSearchParams();
  const params = { tanggal: sp.get("tanggal") ?? "", waktu_makan: sp.get("waktu_makan") ?? undefined, unit_id: sp.get("unit_id") ?? undefined };
  const { data, isLoading, error } = useDistribusi(params);
  const settings = useAllSettings();

  return (
    <PrintDocument title="ETIKET MAKANAN PASIEN" width="80mm" loading={isLoading} error={error ? errorMessage(error) : !params.tanggal ? "Tanggal wajib diisi" : null}>
      {!data?.length ? (
        <p className="text-center text-[9pt]">Tidak ada porsi sesuai filter.</p>
      ) : (
        data.map((d, i) => (
          // Tanggal sengaja tidak ditampilkan pada etiket (sesuai kebutuhan instalasi gizi) — cukup waktu makan.
          // Pemisah halaman hanya ANTAR etiket (bukan setelah yang terakhir → halaman kosong).
          <div key={d.id} className="avoid-break mb-2 border border-black p-2 text-[9pt] leading-tight" style={{ breakAfter: i < data.length - 1 ? "page" : "auto" }}>
            <p className="text-[7pt] font-semibold uppercase">{settings.data?.rumah_sakit.nama_singkat || settings.data?.rumah_sakit.nama}</p>
            <p className="text-[11pt] font-extrabold uppercase">{d.pasien_nama}</p>
            <p>RM {d.no_rm} · {d.bed_label ?? d.unit_nama}</p>
            <p className="mt-1 text-[10pt] font-bold">{d.jenis_diet_nama} — {d.bentuk_makanan}</p>
            <p>{labelWaktu(d.waktu_makan)}{d.kalori ? ` · ${angka(d.kalori)} kkal` : ""}</p>
            {(d.alergi || d.alergi_pasien) && <p className="font-extrabold">⚠ ALERGI: {d.alergi ?? d.alergi_pasien}</p>}
            {d.pantangan && <p>Pantangan: {d.pantangan}</p>}
            {d.catatan_diet && <p className="italic">{d.catatan_diet}</p>}
          </div>
        ))
      )}
      <p className="no-print mt-2 text-center text-[8pt]">Filter: {tanggal(params.tanggal)} · {params.waktu_makan ? labelWaktu(params.waktu_makan) : "semua waktu"} · {data?.length ?? 0} etiket</p>
    </PrintDocument>
  );
}
