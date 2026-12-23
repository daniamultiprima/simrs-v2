"use client";

/**
 * Cetak BERITA ACARA PEMUSNAHAN REKAM MEDIS + DAFTAR PERTELAAN.
 * Hash SHA-256 di kaki dokumen = sidik isi berita acara (diperiksa ulang di menu Retensi → Periksa keutuhan).
 */
import { errorMessage } from "@/lib/api";
import { jam, tanggal, tanggalHari, tanggalSingkat } from "@/lib/format";
import { PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { LABEL_METODE, useUsulan } from "./api";

const TH = "border border-black/40 px-1.5 py-1 text-left";
const TD = "border border-black/40 px-1.5 py-1 align-top";

export function CetakBeritaAcaraPemusnahan({ id }: { id: number }) {
  const { data: u, isLoading, error } = useUsulan(id);
  const { data: settings } = useAllSettings();
  const belum = u && u.status !== "DILAKSANAKAN" ? "Usulan belum dilaksanakan — berita acara belum terbit." : null;
  const musnah = (u?.items ?? []).filter((i) => i.status === "DIMUSNAHKAN");
  return (
    <PrintDocument title="BERITA ACARA PEMUSNAHAN REKAM MEDIS" nomor={u?.no_usulan} loading={isLoading} error={error ? errorMessage(error) : belum}>
      {u && (
        <>
          <p className="mb-3">
            Pada hari ini, {tanggalHari(u.dilaksanakan_at)} pukul {jam(u.dilaksanakan_at)}, bertempat di {u.lokasi}, kami yang bertanda tangan di bawah ini selaku Tim Pemusnah
            Rekam Medis {settings?.rumah_sakit.nama ?? ""} telah melaksanakan pemusnahan rekam medis {u.media === "ELEKTRONIK" ? "elektronik" : "kertas"} yang telah melewati masa
            retensi ({u.aturan ? `${u.aturan.masa_aktif_tahun} tahun aktif + ${u.aturan.masa_inaktif_tahun} tahun inaktif; ${u.aturan.dasar_hukum ?? ""}` : "-"}) dengan metode{" "}
            <b>{LABEL_METODE[u.metode ?? ""] ?? u.metode}</b>, sebanyak <b>{musnah.length}</b> rekam medis sebagaimana tercantum dalam daftar pertelaan terlampir.
          </p>
          <p className="mb-3">
            Usulan dibuat oleh {u.dibuat_nama} dan disetujui oleh {u.diputus_nama} pada {tanggal(u.diputus_at)}. Dokumen penting (ringkasan masuk-keluar, resume medis, persetujuan
            tindakan, laporan operasi, identifikasi bayi, keterangan kematian) <b>dilestarikan</b> dan tidak termasuk yang dimusnahkan.
            {u.media === "ELEKTRONIK" && " Data elektronik ditandai DIMUSNAHKAN di SIMRS; penghapusan/anonimisasi permanen di basis data & cadangan dilaksanakan pengelola TI berdasarkan berita acara ini."}
          </p>
          {u.saksi && <p className="mb-3">Disaksikan oleh: {u.saksi.replace(/[.\s]+$/, "")}.</p>}
          <table className="mb-6 w-full border-collapse text-[10pt]">
            <thead>
              <tr className="bg-black/5">
                <th className={TH}>No</th>
                <th className={TH}>Nama</th>
                <th className={TH}>Jabatan</th>
                <th className={TH}>Tanda tangan</th>
              </tr>
            </thead>
            <tbody>
              {(u.tim ?? []).map((t, i) => (
                <tr key={i} className="break-inside-avoid">
                  <td className={TD}>{i + 1}</td>
                  <td className={TD}>{t.nama}</td>
                  <td className={TD}>{t.jabatan}</td>
                  <td className={`${TD} h-10 w-40`} />
                </tr>
              ))}
            </tbody>
          </table>

          {/* Pengesahan pimpinan RS (berita acara pemusnahan wajib diketahui direktur). */}
          <Signature role="Mengetahui, Direktur" date={u.dilaksanakan_at} city={settings?.dokumen.kota_ttd || settings?.rumah_sakit.kota} />

          {/* Daftar pertelaan = LAMPIRAN → selalu mulai di halaman baru dengan rujukan nomor BA. */}
          <div className="break-before-page" />
          <p className="mb-1 text-[9pt]">Lampiran Berita Acara Pemusnahan Rekam Medis Nomor {u.no_usulan}</p>
          <h2 className="mb-2 text-center text-[11pt] font-bold uppercase [break-after:avoid]">Daftar Pertelaan Rekam Medis yang Dimusnahkan</h2>
          <table className="w-full border-collapse text-[9pt]">
            <thead>
              <tr className="bg-black/5">
                {["No", "No. RM", "Nama", ...(u.media === "KERTAS" ? ["Vol."] : []), "Kunjungan terakhir", "Jml kunjungan", "Dokumen dilestarikan"].map((h) => (
                  <th key={h} className={TH}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {musnah.map((i, n) => (
                <tr key={i.id} className="break-inside-avoid align-top">
                  <td className={TD}>{n + 1}</td>
                  <td className={TD}>{i.no_rm}</td>
                  <td className={TD}>{i.nama}</td>
                  {u.media === "KERTAS" && <td className={TD}>{i.volume}</td>}
                  <td className={`${TD} whitespace-nowrap`}>{tanggalSingkat(i.tanggal_terakhir)}</td>
                  <td className={TD}>{i.jumlah_kunjungan}</td>
                  <td className={TD}>{(i.dokumen_dilestarikan ?? []).join("; ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-4 break-all text-[8pt] text-black/70">Sidik berita acara (SHA-256): {u.hash_berita_acara}</p>
        </>
      )}
    </PrintDocument>
  );
}
