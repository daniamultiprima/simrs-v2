"use client";

/**
 * KARTU / SERTIFIKAT IMUNISASI ANAK — /cetak/imunisasi/<pasienId>
 * Daftar dosis yang tercatat (diberikan di RS + riwayat luar RS yang diverifikasi dari buku KIA), tanggal,
 * nomor batch, tempat & petugas; status Imunisasi Dasar Lengkap (IDL) & Baduta Lengkap; jadwal berikutnya.
 * Dosis yang tidak sah (terlalu dini / interval terlalu pendek) ditandai. Jadwal: KMK HK.01.07/MENKES/1098/2024.
 * Catatan: QR verifikasi belum dipasang — modul verifikasi belum memiliki jenis dokumen IMUNISASI.
 */
import { errorMessage } from "@/lib/api";
import { jenisKelamin, tanggal, umur } from "@/lib/format";
import { PatientBox, PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { STATUS_KELENGKAPAN, STATUS_SLOT, useKartuImunisasi, type Kelengkapan } from "./jadwal-api";

const kelengkapanTeks = (k: Kelengkapan | null) => (k && k.status !== "TIDAK_ADA" ? `${STATUS_KELENGKAPAN[k.status].label}${k.tanggal_lengkap ? ` (${tanggal(k.tanggal_lengkap)})` : ""} — ${k.selesai}/${k.jumlah} dosis` : "-");

export function KartuImunisasiPrint({ pasienId }: { pasienId: number }) {
  const { data: k, isLoading, error } = useKartuImunisasi(pasienId);
  const { data: settings } = useAllSettings();
  return (
    <PrintDocument title="KARTU IMUNISASI ANAK" subtitle="Riwayat imunisasi sesuai jadwal nasional (KMK HK.01.07/MENKES/1098/2024)" loading={isLoading} error={error ? errorMessage(error) : null}>
      {k && (
        <>
          <PatientBox
            rows={[
              ["Nama", k.pasien.nama],
              ["No. RM", k.pasien.no_rm],
              ["Tanggal lahir / umur", k.pasien.tanggal_lahir ? `${tanggal(k.pasien.tanggal_lahir)} / ${umur(k.pasien.tanggal_lahir)}` : "-"],
              ["Jenis kelamin", jenisKelamin(k.pasien.jenis_kelamin)],
              ["Nama ibu", k.pasien.nama_ibu ?? "-"],
              ["Imunisasi dasar lengkap", kelengkapanTeks(k.idl)],
              ["Baduta lengkap", kelengkapanTeks(k.baduta)],
            ]}
          />
          <section className="mb-3">
            <p className="mb-1 border-b border-black font-bold uppercase">Imunisasi yang telah diberikan</p>
            {k.dosis.length === 0 ? (
              <p className="italic">Belum ada imunisasi tercatat.</p>
            ) : (
              <table className="w-full border-collapse text-[9.5pt]">
                <thead>
                  <tr className="border-b border-black text-left">
                    <th className="py-1 pr-2">No</th>
                    <th className="py-1 pr-2">Tanggal</th>
                    <th className="py-1 pr-2">Vaksin</th>
                    <th className="py-1 pr-2">Dosis</th>
                    <th className="py-1 pr-2">No. batch</th>
                    <th className="py-1 pr-2">Tempat</th>
                    <th className="py-1">Petugas</th>
                  </tr>
                </thead>
                <tbody>
                  {k.dosis.map((d, i) => (
                    <tr key={`${d.sumber}-${d.id}`} className="break-inside-avoid border-b border-black/30 align-top">
                      <td className="py-0.5 pr-2">{i + 1}</td>
                      <td className="py-0.5 pr-2 whitespace-nowrap">{tanggal(d.tanggal)}</td>
                      <td className="py-0.5 pr-2">
                        {d.vaksin_nama}
                        {!d.sah && <b> (tidak sah — perlu diulang)</b>}
                      </td>
                      <td className="py-0.5 pr-2">{d.dosis_ke}</td>
                      <td className="py-0.5 pr-2">{d.no_batch ?? "-"}</td>
                      <td className="py-0.5 pr-2">
                        {d.tempat ?? "-"}
                        {d.sumber === "LUAR" && <i> (catatan luar RS)</i>}
                      </td>
                      <td className="py-0.5">{d.petugas ?? "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          {k.berikutnya.length > 0 && (
            <section className="avoid-break mb-3">
              <p className="mb-1 border-b border-black font-bold uppercase">Jadwal berikutnya</p>
              <ul className="columns-2 text-[9.5pt]">
                {k.berikutnya.map((b) => (
                  <li key={b.label}>
                    {b.label}: {b.tgl_jatuh_tempo ? tanggal(b.tgl_jatuh_tempo) : "-"}
                    {b.status === "TERLAMBAT" ? ` (${STATUS_SLOT.TERLAMBAT.label.toLowerCase()})` : ""}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <p className="mb-4 text-[8.5pt] italic">
            Dosis bertanda &quot;catatan luar RS&quot; disalin dari buku KIA / sumber lain dan tidak diberikan di {k.rs ?? "rumah sakit ini"}. Bawa buku KIA setiap kunjungan imunisasi.
          </p>
          <div className="avoid-break">
            <Signature role="Petugas" date={k.dicetak} city={settings?.dokumen.kota_ttd || settings?.rumah_sakit.kota} />
          </div>
        </>
      )}
    </PrintDocument>
  );
}
