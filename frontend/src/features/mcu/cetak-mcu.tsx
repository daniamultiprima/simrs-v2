"use client";

/**
 * DOKUMEN CETAK MCU:
 *  - "hasil"      : laporan hasil lengkap per pos + daftar pemeriksaan penunjang + kesimpulan
 *  - "sertifikat" : surat keterangan kelaikan kerja (untuk perusahaan)
 * Hanya dapat dicetak setelah kesimpulan dibuat. QR verifikasi memakai jenis
 * MCU — ringkasan dibangun LIVE di server dari data MCU (nama disamarkan); pembuat QR
 * wajib berhak melihat data MCU tersebut (modules/verifikasi/akses.js).
 */
import { errorMessage } from "@/lib/api";
import { angka, jenisKelamin, tanggal, umur } from "@/lib/format";
import { PatientBox, PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { JENIS_PENUNJANG } from "@/features/penunjang/jenis";
import { KESIMPULAN, LABEL_POS, POS_KEYS, kategoriImt, usePeserta, type PesertaMcu, type PosKey } from "./api";

/** "BUDI SANTOSO" → "B*** S***" (sama dengan penyamaran di server verifikasi). */
const samarkan = (nama: string) =>
  nama
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => `${p[0].toUpperCase()}***`)
    .join(" ");

const LABEL_ISIAN: Record<string, string> = {
  keluhan: "Keluhan",
  riwayat_penyakit: "Riwayat penyakit",
  riwayat_penyakit_lain: "Riwayat penyakit lain",
  riwayat_keluarga: "Riwayat keluarga",
  riwayat_operasi: "Riwayat operasi",
  obat_rutin: "Obat rutin",
  alergi: "Alergi",
  merokok: "Merokok",
  alkohol: "Alkohol",
  olahraga: "Olahraga",
  pajanan_kerja: "Pajanan kerja",
  tinggi_cm: "Tinggi badan (cm)",
  berat_kg: "Berat badan (kg)",
  imt: "IMT (kg/m²)",
  lingkar_perut_cm: "Lingkar perut (cm)",
  td: "Tekanan darah (mmHg)",
  nadi: "Nadi (x/menit)",
  respirasi: "Respirasi (x/menit)",
  suhu: "Suhu (°C)",
  kepala_leher: "Kepala / leher",
  mata: "Mata",
  tht: "THT",
  gigi_mulut: "Gigi / mulut",
  jantung: "Jantung",
  paru: "Paru",
  abdomen: "Abdomen",
  ekstremitas: "Ekstremitas",
  kulit: "Kulit",
  neurologis: "Neurologis",
  od: "Visus OD",
  os: "Visus OS",
  kacamata: "Kacamata",
  od_koreksi: "OD dengan koreksi",
  os_koreksi: "OS dengan koreksi",
  buta_warna: "Buta warna",
  ad_db: "AD (dB)",
  as_db: "AS (dB)",
  fvc: "FVC (%)",
  fev1: "FEV1 (%)",
  fev1_fvc: "FEV1/FVC (%)",
  kesimpulan: "Kesimpulan",
  catatan: "Catatan",
};

function PosSection({ m, pos }: { m: PesertaMcu; pos: PosKey }) {
  const d = m.data?.[pos];
  if (!d) return null;
  // Urutan klinis mengikuti LABEL_ISIAN (keluhan → riwayat → ... → kesimpulan/catatan), bukan urutan
  // kunci JSON (dulu tercetak alfabetis: "Alergi, Alkohol, Catatan, Keluhan, ...").
  const urutan = Object.keys(LABEL_ISIAN);
  const posisi = (k: string) => (urutan.includes(k) ? urutan.indexOf(k) : urutan.length);
  const isi = Object.entries(d)
    .filter(([, v]) => v !== null && v !== "" && !(Array.isArray(v) && !v.length))
    .sort(([a], [b]) => posisi(a) - posisi(b));
  if (!isi.length) return null;
  const imt = pos === "fisik" ? kategoriImt(Number(d.imt)) : null;
  return (
    // Pos panjang boleh berlanjut ke halaman berikutnya (dulu "avoid-break" → ruang kosong besar);
    // judul pos tidak yatim & baris tidak terbelah.
    <section className="mb-3">
      <p className="mb-1 border-b border-black font-bold uppercase [break-after:avoid]">{LABEL_POS[pos].label}</p>
      <table className="w-full text-[9.5pt]">
        <tbody>
          {isi.map(([k, v]) => (
            <tr key={k} className="break-inside-avoid align-top">
              <td className="w-48 py-0.5 pr-2">{LABEL_ISIAN[k] ?? k.replace(/_/g, " ")}</td>
              <td className="w-3 py-0.5">:</td>
              <td className="py-0.5">
                {/* Angka (suhu 37.5, IMT 22.86) tampil format Indonesia "37,5". */}
                {Array.isArray(v) ? v.join(", ") : typeof v === "number" ? angka(v, 2) : String(v)}
                {k === "imt" && imt && ` (${imt.label})`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function CetakMcu({ id, mode }: { id: number; mode: "hasil" | "sertifikat" }) {
  const { data: m, isLoading, error } = usePeserta(id);
  const { data: settings } = useAllSettings();
  const belum = m && (m.status !== "SELESAI" || !m.kesimpulan) ? "Kesimpulan MCU belum dibuat — dokumen belum bisa dicetak" : null;
  const k = m?.kesimpulan ? KESIMPULAN[m.kesimpulan] : null;

  const ringkasan: Record<string, string> | undefined = m && k
    ? {
        "No. MCU": m.no_mcu,
        Peserta: samarkan(m.pasien_nama),
        Perusahaan: m.penjamin_nama,
        "Tanggal MCU": String(m.tanggal).slice(0, 10),
        ...(mode === "sertifikat" ? { Kesimpulan: k.label } : {}),
      }
    : undefined;

  return (
    <PrintDocument
      title={mode === "sertifikat" ? "SURAT KETERANGAN HASIL MEDICAL CHECK UP" : "LAPORAN HASIL MEDICAL CHECK UP"}
      nomor={m?.no_mcu}
      verifikasi={m && !belum ? { jenis: "MCU", refId: id, ringkasan } : undefined}
      loading={isLoading}
      error={error ? errorMessage(error) : belum}
    >
      {m && !belum && k && (
        <>
          <PatientBox
            rows={[
              ["Nama", m.pasien_nama],
              ["No. RM", m.no_rm],
              ["Jenis kelamin / umur", `${jenisKelamin(m.jenis_kelamin)} / ${umur(m.tanggal_lahir)}`],
              ["Tanggal lahir", tanggal(m.tanggal_lahir)],
              ["Perusahaan", m.penjamin_nama],
              ["NIP / bagian", [m.nip_karyawan, m.bagian, m.jabatan].filter(Boolean).join(" / ") || "-"],
              ["Paket MCU", m.paket_nama],
              ["Tgl. pemeriksaan", tanggal(m.tanggal)],
            ]}
          />

          {mode === "hasil" ? (
            <>
              {POS_KEYS.map((p) => (
                <PosSection key={p} m={m} pos={p} />
              ))}
              {(m.orders ?? []).length > 0 && (
                <section className="avoid-break mb-3">
                  <p className="mb-1 border-b border-black font-bold uppercase">Pemeriksaan penunjang</p>
                  <table className="w-full text-[9.5pt]">
                    <tbody>
                      {m.orders!.map((o) => (
                        <tr key={o.id} className="align-top">
                          <td className="w-48 py-0.5 pr-2">{JENIS_PENUNJANG[o.jenis]?.label ?? o.jenis}</td>
                          <td className="py-0.5">
                            : {o.ringkasan ?? "-"} <i>({o.no_order}{o.status === "BATAL" ? ", dibatalkan" : ""})</i>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="mt-1 text-[8.5pt] italic">Rincian hasil penunjang terlampir pada lembar hasil masing-masing unit.</p>
                </section>
              )}
              <section className="avoid-break mb-3 border border-black p-2">
                <p>
                  <b>KESIMPULAN:</b> {k.cetak}
                </p>
                {m.catatan_kesimpulan && <p className="mt-1 whitespace-pre-wrap"><b>Catatan:</b> {m.catatan_kesimpulan}</p>}
                {m.saran && <p className="mt-1 whitespace-pre-wrap"><b>Saran:</b> {m.saran}</p>}
              </section>
            </>
          ) : (
            <section className="my-6 space-y-4 text-[11pt] leading-relaxed">
              <p>
                Yang bertanda tangan di bawah ini menerangkan bahwa nama tersebut di atas telah menjalani pemeriksaan kesehatan (<i>Medical Check Up</i>) paket <b>{m.paket_nama}</b> pada tanggal{" "}
                <b>{tanggal(m.tanggal)}</b>, dan berdasarkan hasil pemeriksaan dinyatakan:
              </p>
              <p className="border-2 border-black py-3 text-center text-[15pt] font-extrabold tracking-wide">{k.cetak}</p>
              {m.catatan_kesimpulan && <p className="whitespace-pre-wrap"><b>Catatan:</b> {m.catatan_kesimpulan}</p>}
              {m.saran && <p className="whitespace-pre-wrap"><b>Saran:</b> {m.saran}</p>}
            </section>
          )}

          {/* Kalimat penutup + tanda tangan satu blok → tanda tangan tidak yatim di halaman baru. */}
          <div className="avoid-break">
            {mode === "sertifikat" && <p className="text-[11pt] leading-relaxed">Surat keterangan ini dibuat untuk dipergunakan sebagaimana mestinya dan berlaku sesuai ketentuan perusahaan.</p>}
            <Signature role="Dokter Pemeriksa" name={m.dokter_nama} date={m.disimpulkan_at} city={settings?.dokumen.kota_ttd || settings?.rumah_sakit.kota} />
          </div>
        </>
      )}
    </PrintDocument>
  );
}
