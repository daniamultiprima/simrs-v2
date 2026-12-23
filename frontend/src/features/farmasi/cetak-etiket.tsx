"use client";

/**
 * ETIKET OBAT — label obat pasien (nama, aturan pakai, tanggal, kedaluwarsa).
 * Satu label per obat / per racikan, lebar ±80 mm (printer label / thermal).
 * Etiket putih = obat dalam (oral), etiket biru = obat luar — mengikuti kebiasaan apotek.
 */
import { errorMessage } from "@/lib/api";
import { angka, tanggalSingkat } from "@/lib/format";
import { PrintDocument, useAllSettings } from "@/components/print/print-layout";
import { groupItems, namaObat, useResep } from "./api";

const OBAT_LUAR = ["Topikal", "Tetes mata", "Tetes telinga", "Rektal", "Inhalasi"];

/** Ambil keterangan waktu minum dari signa (mis. "sesudah makan"). */
function waktuMinum(signa: string) {
  const s = signa.toLowerCase();
  if (s.includes("sebelum makan") || s.includes("a.c")) return "SEBELUM MAKAN";
  if (s.includes("sesudah makan") || s.includes("setelah makan") || s.includes("p.c")) return "SESUDAH MAKAN";
  if (s.includes("bersama makan")) return "BERSAMA MAKAN";
  if (s.includes("k/p") || s.includes("bila perlu") || s.includes("prn")) return "BILA PERLU";
  return "";
}

export function CetakEtiket({ id }: { id: number }) {
  const { data: r, isLoading, error } = useResep(id);
  const { data: settings } = useAllSettings();

  return (
    <PrintDocument title="ETIKET OBAT" nomor={r?.no_resep} width="80mm" loading={isLoading} error={error ? errorMessage(error) : null}>
      {r &&
        // Obat yang tidak diberikan (qty diberikan 0 / sudah diretur habis) tidak perlu etiket.
        groupItems((r.items ?? []).filter((i) => i.qty_diberikan == null || Number(i.qty_diberikan) > 0)).map((g, idx, all) => {
          const first = g.items[0];
          const luar = first.rute ? OBAT_LUAR.includes(first.rute) : false;
          const qty = g.racikan ? `${g.jumlah ?? "-"} bungkus` : `${angka(first.qty_diberikan ?? first.qty, 2)} ${first.satuan}`;
          const signaUtama = first.signa.replace(/\s*(sebelum|sesudah|setelah|bersama) makan/i, "").trim();
          return (
            <div
              key={g.key}
              className="avoid-break rounded-md border-2 p-2 text-[9pt] leading-tight"
              style={{ borderColor: luar ? "#1d4ed8" : "#000", breakAfter: idx < all.length - 1 ? "page" : "auto", marginBottom: "4mm" }}
            >
              {/* Etiket BIRU = obat luar: pita judul biru ikut tercetak (bukan hanya garis tepi). */}
              <div
                className={`-mx-2 -mt-2 mb-0 flex justify-between rounded-t px-2 pb-1 pt-1.5 text-[7.5pt] ${luar ? "bg-blue-700 text-white" : "border-b border-black/40"}`}
                style={luar ? { printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" } : undefined}
              >
                <span className="font-bold">{settings?.rumah_sakit.nama_singkat || settings?.rumah_sakit.nama}</span>
                <span>{r.no_resep}</span>
              </div>
              <div className="mt-1 flex justify-between gap-2">
                <span className="font-bold">{r.pasien_nama}</span>
                {/* Tanggal satu baris (dulu terlipat 3 baris "06 / Nov / 2026" di samping nama panjang). */}
                <span className="shrink-0 whitespace-nowrap">{tanggalSingkat(r.waktu_serah ?? r.waktu_siap ?? r.waktu_resep)}</span>
              </div>
              {r.no_rm && <p className="text-[7.5pt]">RM {r.no_rm}</p>}
              <p className="mt-1.5 font-semibold">{g.racikan ? `${g.nama || "Racikan"} (${g.items.map((i) => i.barang_nama).join(", ")})` : namaObat(first)}</p>
              {/* Aturan pakai sebesar mungkin, tetapi signa panjang mengecil agar etiket tetap ringkas. */}
              <p className={`my-1.5 text-center font-extrabold leading-snug ${(signaUtama || first.signa).length > 60 ? "text-[10pt]" : (signaUtama || first.signa).length > 24 ? "text-[12pt]" : "text-[16pt]"}`}>{signaUtama || first.signa}</p>
              {waktuMinum(first.signa) && <p className="text-center text-[10pt] font-bold">{waktuMinum(first.signa)}</p>}
              <div className="mt-1.5 flex justify-between border-t border-black/40 pt-1 text-[7.5pt]">
                <span>Jumlah: {qty}</span>
                <span className="font-bold">{luar ? "OBAT LUAR — tidak untuk diminum" : "OBAT DALAM"}</span>
              </div>
            </div>
          );
        })}
    </PrintDocument>
  );
}
