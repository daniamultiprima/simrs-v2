"use client";

/**
 * CETAK SURAT KETERANGAN — format surat dinas:
 *   kop → judul & nomor → pembuka → identitas → isi khusus jenis → penutup → tanda tangan dokter.
 * Kop, kota tanda tangan, & font mengikuti Pengaturan → Dokumen.
 */
import { errorMessage } from "@/lib/api";
import { angka, jenisKelamin, tanggal, tanggalHari, umur } from "@/lib/format";
import { PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { DynamicFormSummary } from "@/components/forms/dynamic-form";
import { useSurat, type SuratDetail } from "./api";

const v = (d: Record<string, unknown>, k: string) => (d[k] === undefined || d[k] === null || d[k] === "" ? "-" : String(d[k]));

function Identitas({ rows }: { rows: [string, string | null | undefined][] }) {
  return (
    <table className="my-3 ml-6 text-[11pt]">
      <tbody>
        {rows.map(([k, val]) => (
          <tr key={k} className="align-top">
            <td className="w-44 py-0.5">{k}</td>
            <td className="w-4 py-0.5">:</td>
            <td className="py-0.5 font-semibold">{val || "-"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Isi({ s }: { s: SuratDetail }) {
  const d = s.data;
  const pasienRows: [string, string | null][] = [
    ["Nama", s.pasien_nama],
    ["Jenis kelamin", jenisKelamin(s.jenis_kelamin)],
    ["Tempat, tanggal lahir", `${s.tempat_lahir ?? "-"}, ${tanggal(s.tanggal_lahir)}`],
    ["Umur", s.umur.tahun > 0 ? `${s.umur.tahun} tahun` : umur(s.tanggal_lahir)],
    ["Pekerjaan", s.pekerjaan_nama ?? s.pekerjaan],
    ["Alamat", s.alamat],
    ["No. Rekam Medis", s.no_rm],
  ];

  switch (s.jenis) {
    case "KET_SAKIT":
      return (
        <>
          <p>Yang bertanda tangan di bawah ini menerangkan bahwa:</p>
          <Identitas rows={pasienRows} />
          <p className="text-justify">
            Berdasarkan hasil pemeriksaan, yang bersangkutan dalam keadaan <b>sakit</b>
            {d.diagnosa ? <> ({v(d, "diagnosa")})</> : null} dan memerlukan istirahat selama <b>{v(d, "jumlah_hari")} ({v(d, "jumlah_hari")}) hari</b>, terhitung mulai
            tanggal <b>{tanggal(String(d.tanggal_mulai))}</b> sampai dengan <b>{tanggal(String(d.tanggal_selesai))}</b>.
          </p>
          {d.keperluan ? <p className="mt-2">Surat keterangan ini dibuat {v(d, "keperluan")}.</p> : null}
        </>
      );
    case "KET_SEHAT":
      return (
        <>
          <p>Yang bertanda tangan di bawah ini menerangkan telah melakukan pemeriksaan kesehatan terhadap:</p>
          <Identitas rows={pasienRows} />
          <Identitas
            rows={[
              ["Tinggi / berat badan", `${v(d, "tinggi_badan")} cm / ${v(d, "berat_badan")} kg`],
              ["Tekanan darah", d.tekanan_darah ? `${v(d, "tekanan_darah")} mmHg` : "-"],
              ["Buta warna", v(d, "buta_warna")],
              ["Golongan darah", v(d, "golongan_darah")],
            ]}
          />
          <p className="text-justify">
            Dengan hasil pemeriksaan tersebut, yang bersangkutan dinyatakan <b className="uppercase">{v(d, "kesimpulan")}</b>. Surat keterangan ini dipergunakan untuk keperluan{" "}
            <b>{v(d, "keperluan")}</b>.
          </p>
        </>
      );
    case "KET_LAHIR":
      return (
        <>
          <p className="text-justify">
            Yang bertanda tangan di bawah ini menerangkan bahwa pada hari <b>{tanggalHari(String(d.tanggal_lahir))}</b> pukul <b>{v(d, "jam_lahir")} WIB</b> telah lahir seorang bayi:
          </p>
          <Identitas
            rows={[
              ["Nama bayi", v(d, "nama_bayi")],
              ["Jenis kelamin", v(d, "jenis_kelamin_bayi")],
              ["Kelahiran ke-", v(d, "anak_ke")],
              ["Jenis / cara kelahiran", `${v(d, "jenis_kelahiran")} / ${v(d, "cara_lahir")}`],
              ["Berat badan", d.berat_badan ? `${angka(Number(d.berat_badan))} gram` : "-"],
              ["Panjang badan", `${v(d, "panjang_badan")} cm`],
              ["Lingkar kepala", d.lingkar_kepala ? `${v(d, "lingkar_kepala")} cm` : "-"],
              ["Penolong persalinan", v(d, "penolong")],
            ]}
          />
          <p>Dari seorang ibu:</p>
          <Identitas
            rows={[
              ["Nama ibu", s.pasien_nama],
              ["NIK ibu", s.nik],
              ["Umur ibu", `${s.umur.tahun} tahun`],
              ["Alamat", s.alamat],
              ["Nama ayah", v(d, "nama_ayah")],
              ["NIK ayah", v(d, "nik_ayah")],
            ]}
          />
        </>
      );
    case "KET_KEMATIAN":
      return (
        <>
          <p>Yang bertanda tangan di bawah ini menerangkan bahwa:</p>
          <Identitas rows={pasienRows} />
          <p className="text-justify">
            Telah <b>meninggal dunia</b> pada hari <b>{tanggalHari(String(d.tanggal_meninggal))}</b> pukul <b>{v(d, "jam_meninggal")} WIB</b> di {v(d, "tempat_meninggal")}
            {d.ruangan ? ` (${v(d, "ruangan")})` : ""}.
          </p>
          <Identitas
            rows={[
              ["Sebab langsung", v(d, "sebab_langsung")],
              ["Sebab antara", v(d, "sebab_antara")],
              ["Sebab dasar", v(d, "sebab_dasar")],
              ["Kondisi lain yang berkontribusi", v(d, "kondisi_lain")],
              ["Jenis kematian", v(d, "cara_kematian")],
              ...(d.tanggal_dimakamkan ? ([["Dimakamkan", `${tanggal(String(d.tanggal_dimakamkan))}${d.tempat_dimakamkan ? `, ${v(d, "tempat_dimakamkan")}` : ""}`]] as [string, string][]) : []),
            ]}
          />
        </>
      );
    case "KET_RAWAT_INAP":
      return (
        <>
          <p>Yang bertanda tangan di bawah ini menerangkan bahwa:</p>
          <Identitas rows={pasienRows} />
          <p className="text-justify">
            {d.status_rawat === "Sudah pulang" ? (
              <>
                Telah menjalani <b>rawat inap</b> di {v(d, "ruang")} rumah sakit kami sejak tanggal <b>{tanggal(String(d.tanggal_masuk))}</b> sampai dengan tanggal{" "}
                <b>{tanggal(String(d.tanggal_keluar))}</b>
              </>
            ) : (
              <>
                Saat ini <b>sedang menjalani rawat inap</b> di {v(d, "ruang")} rumah sakit kami sejak tanggal <b>{tanggal(String(d.tanggal_masuk))}</b>
              </>
            )}
            {d.diagnosa ? <> dengan diagnosis {v(d, "diagnosa")}</> : null}.
          </p>
          {d.keperluan ? <p className="mt-2">Surat keterangan ini dibuat untuk {v(d, "keperluan")}.</p> : null}
        </>
      );
    default:
      return (
        <>
          <p>Yang bertanda tangan di bawah ini menerangkan bahwa:</p>
          <Identitas rows={pasienRows} />
          <DynamicFormSummary schema={{ sections: s.sections }} value={d} />
        </>
      );
  }
}

export function CetakSurat({ id }: { id: number }) {
  const { data: s, isLoading, error } = useSurat(id);
  const { data: settings } = useAllSettings();

  return (
    <PrintDocument title={s?.judul ?? "SURAT KETERANGAN"} verifikasi={{ jenis: "SURAT", refId: id }} nomor={s?.no_surat} loading={isLoading} error={error ? errorMessage(error) : null}>
      {s && (
        <div className="text-[11pt] leading-relaxed">
          {/* Visum et Repertum: kata "PRO JUSTITIA" di kiri atas (pengganti meterai, KUHAP ps. 133). */}
          {s.jenis === "VISUM" && <p className="-mt-2 mb-3 font-bold tracking-wide">PRO JUSTITIA</p>}
          <Isi s={s} />
          {/* Penutup + tanda tangan satu blok → tanda tangan tidak pernah yatim di halaman baru. */}
          <div className="avoid-break">
          <p className="mt-4 text-justify">
            {s.jenis === "VISUM"
              ? "Demikian Visum et Repertum ini dibuat dengan sebenar-benarnya berdasarkan keilmuan saya dan dengan mengingat sumpah jabatan sesuai dengan Kitab Undang-Undang Hukum Acara Pidana."
              : "Demikian surat keterangan ini dibuat dengan sebenarnya untuk dapat dipergunakan sebagaimana mestinya."}
          </p>
          <Signature
            role={`Dokter${s.spesialisasi ? ` Spesialis ${s.spesialisasi}` : " Pemeriksa"}`}
            name={s.dokter_nama}
            nip={null}
            sip={s.no_sip}
            date={s.tanggal}
            city={settings?.dokumen.kota_ttd}
            imageUrl={s.ttd_path}
          />
          </div>
        </div>
      )}
    </PrintDocument>
  );
}
