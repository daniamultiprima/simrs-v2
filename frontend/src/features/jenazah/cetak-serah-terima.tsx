"use client";

/** Cetak BERITA ACARA SERAH TERIMA JENAZAH (lembar RS & lembar keluarga/instansi). */
import { errorMessage } from "@/lib/api";
import { jam, tanggal, tanggalHari, tanggalJam } from "@/lib/format";
import { PatientBox, PrintDocument, useAllSettings } from "@/components/print/print-layout";
import { TtdKolom } from "@/features/dokumen/ttd";
import { LABEL_ASAL, LABEL_FORENSIK, LABEL_JK, LABEL_TRANSPORT, useJenazah } from "./api";
import { formatTelepon } from "@/lib/standar";

export function CetakSerahTerimaJenazah({ id }: { id: number }) {
  const { data: x, isLoading, error } = useJenazah(id);
  const { data: settings } = useAllSettings();
  const belum = x && x.status !== "DISERAHKAN" ? "Jenazah belum diserahkan — berita acara belum dapat dicetak." : null;
  return (
    <PrintDocument title="BERITA ACARA SERAH TERIMA JENAZAH" nomor={x?.no_register} loading={isLoading} error={error ? errorMessage(error) : belum}>
      {x && (
        <>
          <p className="mb-3">
            Pada hari ini, {tanggalHari(x.serah_at)} pukul {jam(x.serah_at)}, bertempat di Instalasi Pemulasaraan Jenazah {settings?.rumah_sakit.nama ?? ""}, telah dilakukan serah terima jenazah dengan keterangan sebagai berikut:
          </p>
          <p className="mb-1 font-semibold">I. Data jenazah</p>
          <PatientBox
            rows={[
              ["Nama", x.identitas_diketahui ? x.nama : `${x.nama} (tanpa identitas)`],
              ["No. RM", x.no_rm ?? "-"],
              ["Jenis kelamin", LABEL_JK[x.jenis_kelamin]],
              ["Tgl lahir / umur", x.tanggal_lahir ? tanggal(x.tanggal_lahir) : x.perkiraan_umur ?? "-"],
              ["Asal", LABEL_ASAL[x.asal]],
              ["Waktu meninggal", x.waktu_meninggal ? tanggalJam(x.waktu_meninggal) : "-"],
              ["Surat kematian", x.surat_kematian_no ?? "-"],
              ["Forensik", x.forensik_jenis === "TIDAK" ? "Tidak ada" : `${LABEL_FORENSIK[x.forensik_jenis]} — ${x.penyidik_instansi ?? ""} (${x.penyidik_no_surat ?? ""})`],
            ]}
          />
          {!x.identitas_diketahui && x.ciri_ciri && <p className="mb-3 text-[10pt]">Ciri-ciri: {x.ciri_ciri}</p>}
          <p className="mb-1 font-semibold">II. Penerima</p>
          <PatientBox
            rows={[
              ["Nama", x.penerima_nama],
              ["Hubungan / instansi", x.penerima_hubungan],
              ["NIK", x.penerima_nik ?? "-"],
              ["No. HP", x.penerima_hp ? formatTelepon(x.penerima_hp) || x.penerima_hp : "-"],
              ["Alamat", x.penerima_alamat ?? "-"],
              ["Tujuan", x.tujuan ?? "-"],
              ["Transportasi", x.transportasi ? `${LABEL_TRANSPORT[x.transportasi]}${x.ambulans_keterangan ? ` (${x.ambulans_keterangan})` : ""}` : "-"],
            ]}
          />
          {x.layanan && x.layanan.length > 0 && (
            <p className="mb-2 text-[10pt]">Layanan pemulasaraan yang diberikan: {x.layanan.map((l) => l.layanan_nama).join(", ")}.</p>
          )}
          <p className="mb-2 text-[10pt]">Barang milik almarhum yang turut diserahkan: {(x.barang_titipan || "tidak ada").replace(/[.\s]+$/, "")}.</p>
          {/* Pernyataan penutup + tanda tangan satu blok → tanda tangan tidak yatim di halaman baru. */}
          <div className="avoid-break">
          <p className="text-[10pt]">
            Penerima menyatakan telah menerima jenazah beserta dokumen dan barang tersebut di atas dalam keadaan baik, dan selanjutnya bertanggung jawab atas pemakaman / penanganan
            jenazah sesuai ketentuan peraturan perundang-undangan.
          </p>
          {/* Kota & tanggal sekali di kolom kanan; dua kolom sejajar. */}
          <div className="mt-4 grid grid-cols-2 gap-8">
            <TtdKolom role="Yang menerima" name={x.penerima_nama} />
            <TtdKolom role="Petugas yang menyerahkan" name={x.petugas_serah_nama} date={x.serah_at} />
          </div>
          </div>
        </>
      )}
    </PrintDocument>
  );
}
