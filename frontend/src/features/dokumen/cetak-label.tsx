"use client";

/**
 * LABEL / STIKER (printer label thermal 50 × 25 mm atau lembar A4):
 *
 *  - LabelSpesimenPrint : label tabung spesimen laboratorium, SATU label per wadah
 *                         (EDTA ungu, sitrat biru, NaF abu-abu, serum merah/kuning, pot urin, ...)
 *                         dengan barcode Code 128 <no_order>-<kode wadah> untuk LIS/analyzer,
 *                         identitas 2 penanda (nama + tgl lahir + No. RM, SKP 1), CITO, & waktu.
 *  - LabelPasienPrint   : stiker identitas pasien untuk berkas rekam medis, formulir,
 *                         & tabung — roll 50 × 25 mm atau lembar A4 3 × 10.
 */
import { useSearchParams } from "next/navigation";
import { errorMessage } from "@/lib/api";
import { jam, tanggal, tanggalSingkat } from "@/lib/format";
import { useBranding } from "@/components/providers/branding";
import { NarrowPrint } from "@/features/antrean/narrow-print";
import { Barcode } from "@/features/antrean/barcode";
import { usePasien } from "@/features/pasien/api";
import { useLabelSpesimen } from "./api";
import { useLabelJumlah } from "@/components/print/format-dokumen";

const exact = { printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" } as const;

// -----------------------------------------------------------------------------
export function LabelSpesimenPrint({ id }: { id: number }) {
  const { data, isLoading, error } = useLabelSpesimen(id);
  const sp = useSearchParams();
  const salinanBawaan = useLabelJumlah(1); // Format Dokumen → jumlah label per wadah
  const salinan = Math.min(5, Math.max(1, Number(sp.get("salinan")) || salinanBawaan));
  const labels = (data?.tabung ?? []).flatMap((t) => Array.from({ length: salinan }, (_, i) => ({ ...t, k: `${t.kode}-${i}` })));
  return (
    <NarrowPrint title={`Label spesimen ${data?.order.no_order ?? ""}`} pageSize="50mm 25mm" ready={!isLoading && Boolean(data)} error={error ? errorMessage(error) : null}>
      {data && labels.length === 0 && <p className="p-4 text-sm">Order tidak memiliki pemeriksaan aktif.</p>}
      {data &&
        labels.map((t, i) => (
          <div key={t.k} className="flex h-[25mm] w-[50mm] flex-col overflow-hidden px-[1.5mm] py-[1mm] text-black" style={{ breakAfter: i < labels.length - 1 ? "page" : "auto" }}>
            <div className="flex items-center gap-1 leading-none">
              <span className="inline-block size-[3mm] shrink-0 rounded-full border border-black/50" style={{ background: t.warna, ...exact }} />
              {/* Nama panjang: huruf mengecil & boleh 2 baris (identitas tidak boleh terpotong "…"). */}
              <span className={`line-clamp-2 font-extrabold uppercase leading-[1.05] ${data.pasien.nama.length > 24 ? "text-[6pt]" : "text-[7.5pt]"}`}>{data.pasien.nama}</span>
              {data.order.prioritas === "CITO" && <span className="ml-auto shrink-0 bg-black px-0.5 text-[6.5pt] font-black text-white" style={exact}>CITO</span>}
            </div>
            <p className="mt-[0.5mm] text-[6.5pt] leading-tight">
              RM <b>{data.pasien.no_rm}</b> · {tanggalSingkat(data.pasien.tanggal_lahir)} · {data.pasien.jenis_kelamin}
            </p>
            <div className="flex justify-center">
              <Barcode value={t.barcode} height={data.pasien.nama.length > 24 ? 18 : 22} moduleWidth={0.62} showText={false} />
            </div>
            <p className="truncate text-center font-mono text-[6pt] leading-none">{t.barcode}</p>
            <p className="mt-[0.3mm] truncate text-[6pt] leading-tight">
              {t.wadah} · {t.pemeriksaan.join(", ")}
            </p>
            <p className="truncate text-[5.5pt] leading-tight text-black/70">
              {t.urutan}/{data.tabung.length} · {data.order.unit_asal} · {tanggalSingkat(data.order.waktu_sampel ?? data.order.waktu_order)} {jam(data.order.waktu_sampel ?? data.order.waktu_order)}
            </p>
          </div>
        ))}
    </NarrowPrint>
  );
}

// -----------------------------------------------------------------------------
export function LabelPasienPrint({ id }: { id: number }) {
  const { data: p, isLoading, error } = usePasien(id);
  const { rumah_sakit: rs } = useBranding();
  const sp = useSearchParams();
  const a4 = sp.get("ukuran") === "a4";
  const jumlahBawaan = useLabelJumlah(6); // Format Dokumen → jumlah stiker (mode roll)
  const jumlah = Math.min(90, Math.max(1, Number(sp.get("jumlah")) || (a4 ? 30 : jumlahBawaan)));

  const isi = (key: number, a4cell: boolean) =>
    p && (
      <div
        key={key}
        className={`flex flex-col justify-between overflow-hidden text-black ${a4cell ? "h-[29.7mm] w-[70mm] border border-dashed border-black/20 px-[3mm] py-[2mm]" : "h-[25mm] w-[50mm] px-[1.5mm] py-[1mm]"}`}
        style={!a4cell ? { breakAfter: key < jumlah - 1 ? "page" : "auto" } : undefined}
      >
        {/* Nama lengkap tidak dipotong: nama panjang 2 baris dengan huruf lebih kecil. */}
        <p className={`line-clamp-2 font-extrabold uppercase leading-tight ${a4cell ? (p.nama.length > 34 ? "text-[7.5pt]" : "text-[9pt]") : p.nama.length > 26 ? "text-[6pt]" : "text-[7.5pt]"}`}>{p.nama}</p>
        <p className={`leading-tight ${a4cell ? "text-[8pt]" : "text-[6.5pt]"}`}>
          RM <b className="tabular">{p.no_rm}</b> · {p.jenis_kelamin === "L" ? "L" : "P"} · Lahir {tanggal(p.tanggal_lahir)}
        </p>
        <div className="flex items-end justify-between gap-1">
          <Barcode value={p.no_rm} height={a4cell ? 26 : 20} moduleWidth={a4cell ? 1 : 0.8} showText={false} />
          <span className={`truncate text-right font-semibold uppercase leading-tight ${a4cell ? "text-[6.5pt]" : "text-[5.5pt]"}`}>{rs.nama_singkat || rs.nama}</span>
        </div>
      </div>
    );

  return (
    <NarrowPrint title={`Label pasien ${p?.no_rm ?? ""}`} pageSize={a4 ? "A4" : "50mm 25mm"} ready={!isLoading && Boolean(p)} error={error ? errorMessage(error) : null}>
      {p &&
        (a4 ? (
          // Lembar label A4 standar 3×10 (70×29,7 mm) tanpa margin — padding membuat kolom ke-3
          // terpotong & baris ke-10 meluber ke halaman kedua.
          <div className="grid w-[210mm] grid-cols-3 content-start gap-0">{Array.from({ length: jumlah }, (_, i) => isi(i, true))}</div>
        ) : (
          Array.from({ length: jumlah }, (_, i) => isi(i, false))
        ))}
    </NarrowPrint>
  );
}
