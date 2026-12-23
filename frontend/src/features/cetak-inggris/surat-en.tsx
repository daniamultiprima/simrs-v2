"use client";

/**
 * CETAK SURAT KETERANGAN SEHAT BERBAHASA INGGRIS (Medical Certificate of Fitness) — N3-18.
 * Hanya untuk surat jenis KET_SEHAT; jenis lain ditolak dengan pesan jelas (cetak versi Indonesia).
 * Data = GET /surat/:id (aturan akses sama dengan cetak Indonesia). Pilihan terstruktur (kesimpulan,
 * buta warna, golongan darah) diterjemahkan; isian teks bebas (keperluan, pekerjaan, alamat) apa adanya.
 */
import { errorMessage } from "@/lib/api";
import { PrintDocument, useAllSettings } from "@/components/print/print-layout";
import { useSurat, type SuratDetail } from "@/features/surat/api";
import { BUTA_WARNA_EN, GOLONGAN_DARAH_EN, KESIMPULAN_SEHAT_EN, jenisKelaminEn, tanggalEn, umurEn } from "./api";
import { CatatanKaki, SignatureEn, TandaTeksBebas } from "./komponen";

const nilai = (d: Record<string, unknown>, k: string) => (d[k] === undefined || d[k] === null || d[k] === "" ? null : String(d[k]));

function Baris({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <table className="my-3 ml-6 text-[11pt]">
      <tbody>
        {rows.map(([k, v]) => (
          <tr key={k} className="align-top">
            <td className="w-48 py-0.5">{k}</td>
            <td className="w-4 py-0.5">:</td>
            <td className="py-0.5 font-semibold">{v || "-"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Isi({ s }: { s: SuratDetail }) {
  const d = s.data ?? {};
  const kesimpulan = nilai(d, "kesimpulan");
  const buta = nilai(d, "buta_warna");
  const gol = nilai(d, "golongan_darah");
  const td = nilai(d, "tekanan_darah");
  const keperluan = nilai(d, "keperluan");
  const pekerjaan = s.pekerjaan_nama ?? s.pekerjaan;
  return (
    <>
      <p>The undersigned physician hereby certifies having examined:</p>
      <Baris
        rows={[
          ["Name", s.pasien_nama],
          ["Sex", jenisKelaminEn(s.jenis_kelamin)],
          ["Place, date of birth", `${s.tempat_lahir ?? "-"}, ${tanggalEn(s.tanggal_lahir)}`],
          ["Age", umurEn(s.tanggal_lahir, new Date(`${String(s.tanggal).slice(0, 10)}T00:00:00`))],
          ["Occupation", pekerjaan ? <>{pekerjaan}<TandaTeksBebas /></> : "-"],
          ["Address", s.alamat ? <>{s.alamat}<TandaTeksBebas /></> : "-"],
          ["Medical record no.", s.no_rm],
        ]}
      />
      <p>with the following examination results:</p>
      <Baris
        rows={[
          ["Height / weight", `${nilai(d, "tinggi_badan") ?? "-"} cm / ${nilai(d, "berat_badan") ?? "-"} kg`],
          ["Blood pressure", td ? `${td} mmHg` : "-"],
          ["Colour vision", buta ? BUTA_WARNA_EN[buta] ?? buta : "-"],
          ["Blood group", gol ? GOLONGAN_DARAH_EN[gol] ?? gol : "-"],
        ]}
      />
      <p className="text-justify">
        Based on these results, the person named above is declared <b className="uppercase">{kesimpulan ? KESIMPULAN_SEHAT_EN[kesimpulan] ?? kesimpulan : "-"}</b>. This certificate is issued for the purpose of{" "}
        <b>{keperluan ?? "-"}</b>
        {keperluan && <TandaTeksBebas />}.
      </p>
    </>
  );
}

export function SuratEnPrint({ id }: { id: number }) {
  const { data: s, isLoading, error } = useSurat(id);
  const { data: settings } = useAllSettings();
  const bukanSehat = s && s.jenis !== "KET_SEHAT" ? `The English version is only available for health certificates (Surat Keterangan Sehat). This letter (${s.jenis_nama ?? s.jenis}) must be printed in Indonesian.` : null;

  return (
    <PrintDocument
      title="MEDICAL CERTIFICATE OF FITNESS"
      subtitle={s && !bukanSehat ? `No.: ${s.no_surat}` : undefined}
      verifikasi={s && !bukanSehat ? { jenis: "SURAT", refId: id } : undefined}
      loading={isLoading}
      error={error ? errorMessage(error) : bukanSehat}
    >
      {s && !bukanSehat && (
        <div className="text-[11pt] leading-relaxed">
          <Isi s={s} />
          <div className="avoid-break">
            <p className="mt-4 text-justify">This certificate is issued truthfully to be used as appropriate.</p>
            <SignatureEn
              role="Examining Physician"
              name={s.dokter_nama}
              sip={s.no_sip}
              date={s.tanggal}
              city={settings?.dokumen.kota_ttd}
              imageUrl={s.ttd_path}
            />
          </div>
          <CatatanKaki teksBebas={Boolean(nilai(s.data ?? {}, "keperluan") || s.pekerjaan_nama || s.pekerjaan || s.alamat)} icdIndonesia={false} />
          <p className="mt-2 text-[8pt] italic">English rendering of the hospital&apos;s certificate {s.no_surat}; the Indonesian original prevails.</p>
        </div>
      )}
    </PrintDocument>
  );
}
