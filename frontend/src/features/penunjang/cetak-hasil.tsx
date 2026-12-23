"use client";

/**
 * DOKUMEN CETAK HASIL PENUNJANG (pengganti php/print/pelayanan/laboratorium & radiologi).
 * Kop, logo, font, & kota tanda tangan mengikuti Pengaturan → Dokumen.
 */
import { errorMessage } from "@/lib/api";
import { jenisKelamin, tanggal, tanggalJam, umur } from "@/lib/format";
import { PatientBox, PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { useBagianFn } from "@/components/print/format-dokumen";
import { useOrder, type Flag } from "./api";

/** Hasil numerik ditulis dengan koma desimal (kaidah Indonesia, sama dengan nilai rujukan): "6.8" → "6,8". */
const desimalId = (v?: string | null) => (v == null || v === "" ? "-" : /^-?\d+\.\d+$/.test(v.trim()) ? v.trim().replace(".", ",") : v);

const FLAG_CETAK: Record<Flag, string> = { N: "", L: "L", H: "H", LL: "LL*", HH: "HH*", A: "*" };

export function CetakHasil({ id, jenis }: { id: number; jenis: "LAB" | "RADIOLOGI" }) {
  const { data: o, isLoading, error } = useOrder(id);
  const { data: settings } = useAllSettings();
  const bagian = useBagianFn();
  const salahJenis = o && o.jenis !== jenis ? "Dokumen tidak sesuai jenis order" : null;
  const belum = o && o.status !== "SELESAI" ? "Hasil belum divalidasi — dokumen belum bisa dicetak" : null;

  return (
    <PrintDocument
      title={jenis === "LAB" ? "HASIL PEMERIKSAAN LABORATORIUM" : "HASIL PEMERIKSAAN RADIOLOGI"}
      nomor={o?.no_order}
      verifikasi={o?.status === "SELESAI" ? { jenis: jenis === "LAB" ? "HASIL_LAB" : "HASIL_RADIOLOGI", refId: id } : undefined}
      loading={isLoading}
      error={error ? errorMessage(error) : (salahJenis ?? belum)}
    >
      {o && (
        <>
          <PatientBox
            rows={[
              ["Nama pasien", o.pasien_nama],
              ["No. RM", o.no_rm],
              ["Jenis kelamin / umur", `${jenisKelamin(o.jenis_kelamin)} / ${umur(o.tanggal_lahir)}`],
              ["Tanggal lahir", tanggal(o.tanggal_lahir)],
              ["Asal / ruang", `${o.unit_asal_nama} (${o.kunjungan_jenis})`],
              ["Dokter pengirim", o.dokter_pengirim_nama],
              ["Penjamin", o.penjamin_nama],
              ["Waktu order", tanggalJam(o.waktu_order)],
              // Radiologi tidak punya tahap sampel — tampilkan waktu hasil divalidasi (dulu selalu "-").
              o.jenis === "RADIOLOGI" ? ["Waktu hasil", o.waktu_selesai ? tanggalJam(o.waktu_selesai) : "-"] : ["Sampel diambil", o.waktu_sampel ? tanggalJam(o.waktu_sampel) : "-"],
              ["Diagnosis klinis", o.diagnosa_klinis],
            ]}
          />

          {(o.items ?? [])
            .filter((i) => i.status !== "BATAL")
            .map((it) => (
              // Panel pendek tidak terbelah; ekspertise radiologi yang panjang boleh berlanjut ke
              // halaman berikutnya (dulu seluruh bagian loncat halaman → ruang kosong besar).
              <section key={it.id} className={`mb-4 ${(it.hasil_teks?.length ?? 0) + (it.kesan?.length ?? 0) < 800 ? "avoid-break" : ""}`}>
                {/* Tanpa "uppercase": nama analit harus tetap "HbA1c", "Na, K, Cl" (bukan "HBA1C"). */}
                <p className="mb-1 font-bold [break-after:avoid]">{it.layanan_nama}</p>
                {it.parameter.length > 0 && (
                  // Lebar kolom tetap → semua panel sejajar (dulu tiap tabel lebarnya berbeda).
                  <table className="w-full table-fixed border-collapse text-[10pt]">
                    <colgroup>
                      <col className="w-[36%]" />
                      <col className="w-[17%]" />
                      <col className="w-[8%]" />
                      <col className="w-[13%]" />
                      <col />
                    </colgroup>
                    <thead>
                      <tr className="border-y border-black">
                        <th className="py-1 text-left">Pemeriksaan</th>
                        <th className="py-1 pr-2 text-right">Hasil</th>
                        <th className="py-1 text-center">Flag</th>
                        <th className="py-1 text-left">Satuan</th>
                        <th className="py-1 text-left">Nilai rujukan</th>
                      </tr>
                    </thead>
                    <tbody>
                      {it.parameter.map((p) => {
                        const f = p.hasil?.flag ?? "N";
                        return (
                          <tr key={p.id} className="break-inside-avoid border-b border-black/20 align-top">
                            <td className="py-0.5">{p.nama}</td>
                            <td className={`py-0.5 pr-2 text-right ${f !== "N" ? "font-bold" : ""}`}>{desimalId(p.hasil?.nilai)}</td>
                            <td className="py-0.5 text-center font-bold">{FLAG_CETAK[f]}</td>
                            <td className="py-0.5">{p.satuan}</td>
                            <td className="py-0.5">{p.nilai_rujukan}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
                {it.hasil_teks && <p className="whitespace-pre-wrap">{it.hasil_teks}</p>}
                {it.kesan && (
                  <p className="mt-2">
                    <b>Kesan:</b> <span className="whitespace-pre-wrap">{it.kesan}</span>
                  </p>
                )}
              </section>
            ))}

          {/* Keterangan + tanda tangan satu blok → tanda tangan tidak yatim di halaman baru. */}
          <div className="avoid-break">
          {jenis === "LAB" && bagian("keterangan_flag") && <p className="text-[8.5pt] italic">Keterangan: L = rendah, H = tinggi, * = abnormal / nilai kritis (segera dilaporkan ke dokter).</p>}

          <Signature
            role={jenis === "LAB" ? (o.validator_profesi?.startsWith("DOKTER") ? "Dokter Penanggung Jawab Laboratorium" : "Validator Hasil Laboratorium") : "Dokter Spesialis Radiologi"}
            name={o.validator_nama}
            date={o.waktu_selesai}
            city={settings?.dokumen.kota_ttd || settings?.rumah_sakit.kota}
          />
          </div>
        </>
      )}
    </PrintDocument>
  );
}
