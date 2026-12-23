"use client";

/** Cetak FORMULIR ODONTOGRAM (PMK 269/2008) untuk berkas rekam medis gigi. */
import { errorMessage } from "@/lib/api";
import { jenisKelamin, tanggal, tanggalJam, umur } from "@/lib/format";
import { PatientBox, PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { usePemeriksaan } from "./api";
import { LegendaOdonto, OdontogramChart } from "./odontogram-chart";
import { KONDISI, labelDari, OKLUSI, PALATUM, TORUS_MANDIBULARIS, TORUS_PALATINUS } from "./kode";

export function CetakOdontogram({ id }: { id: number }) {
  const { data: p, isLoading, error } = usePemeriksaan(id);
  const settings = useAllSettings();
  const baris = (label: string, nilai: string | number | null | undefined) => (
    <tr className="align-top">
      <td className="w-44 py-0.5">{label}</td>
      <td className="w-3 py-0.5">:</td>
      <td className="py-0.5 font-semibold">{nilai === null || nilai === undefined || nilai === "" ? "-" : nilai}</td>
    </tr>
  );
  return (
    <PrintDocument title="ODONTOGRAM" nomor={p?.no_registrasi} subtitle={p ? `Tanggal pemeriksaan ${tanggalJam(p.tanggal)}${p.status === "DRAFT" ? " — DRAF" : ""}` : undefined} loading={isLoading} error={error ? errorMessage(error) : null}>
      {p && (
        <>
          <PatientBox
            rows={[
              ["Nama pasien", p.pasien_nama],
              ["No. RM", p.no_rm],
              ["NIK", p.nik],
              ["Tgl lahir / umur", `${tanggal(p.tanggal_lahir)} / ${umur(p.tanggal_lahir)}`],
              ["Jenis kelamin", jenisKelamin(p.jenis_kelamin)],
              ["Poli", p.unit_nama],
            ]}
          />
          <div className="avoid-break mb-2 text-black">
            <OdontogramChart data={p.gigi} readOnly className="w-full" />
          </div>
          <div className="mb-3 text-[8pt]">
            <LegendaOdonto />
          </div>
          {p.gigi.length > 0 && (
            <table className="mb-3 w-full border-collapse text-[9pt]">
              <thead>
                <tr className="bg-black/5">
                  <th className="w-12 border border-black/40 px-1.5 py-1 text-left">Gigi</th>
                  <th className="w-[40%] border border-black/40 px-1.5 py-1 text-left">Keadaan</th>
                  <th className="border border-black/40 px-1.5 py-1 text-left">Catatan</th>
                </tr>
              </thead>
              <tbody>
                {p.gigi.map((g) => (
                  <tr key={g.gigi} className="break-inside-avoid">
                    <td className="border border-black/40 px-1.5 py-0.5 font-semibold">{g.gigi}</td>
                    <td className="border border-black/40 px-1.5 py-0.5">
                      {[g.kondisi && `${g.kondisi} (${KONDISI[g.kondisi]?.label ?? ""})`, ...Object.entries(g.permukaan ?? {}).map(([pm, k]) => `${pm}: ${k}`)].filter(Boolean).join(" · ")}
                    </td>
                    <td className="border border-black/40 px-1.5 py-0.5">{g.catatan ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {/* items-start: tanpa ini tabel kiri meregang setinggi kolom kanan → baris berjarak lebar.
              "Lain-lain" (teks bebas panjang) dicetak selebar halaman di bawah tabel. */}
          <div className="avoid-break grid grid-cols-2 items-start gap-6 text-[9.5pt]">
            <table>
              <tbody>
                {baris("Occlusi", labelDari(OKLUSI, p.oklusi))}
                {baris("Torus palatinus", labelDari(TORUS_PALATINUS, p.torus_palatinus))}
                {baris("Torus mandibularis", labelDari(TORUS_MANDIBULARIS, p.torus_mandibularis))}
                {baris("Palatum", labelDari(PALATUM, p.palatum))}
                {baris("Diastema", p.diastema || "Tidak ada")}
                {baris("Gigi anomali", p.gigi_anomali || "Tidak ada")}
              </tbody>
            </table>
            <table>
              <tbody>
                {baris("D (decayed)", p.d_tetap)}
                {baris("M (missing)", p.m_tetap)}
                {baris("F (filled)", p.f_tetap)}
                {baris("DMF-T / def-t", `${p.d_tetap + p.m_tetap + p.f_tetap} / ${p.d_sulung + p.e_sulung + p.f_sulung}`)}
                {baris("Jumlah foto", p.foto_jumlah ? `${p.foto_jumlah} ${p.foto_jenis ?? ""}` : null)}
                {baris("Jumlah rontgen", p.rontgen_jumlah ? `${p.rontgen_jumlah} ${p.rontgen_jenis ?? ""}` : null)}
              </tbody>
            </table>
          </div>
          {p.lain_lain && (
            <div className="mt-2 text-[9.5pt]">
              <p className="font-semibold [break-after:avoid]">Lain-lain</p>
              <p className="whitespace-pre-wrap text-justify">{p.lain_lain}</p>
            </div>
          )}
          {p.tindakan.some((t) => !t.dibatalkan_at) && (
            <>
              <p className="mb-1 mt-3 text-[10pt] font-bold">Tindakan</p>
              <table className="w-full border-collapse text-[9pt]">
                <thead>
                  <tr className="bg-black/5">
                    {["Gigi", "Diagnosis (ICD-10)", "Tindakan (ICD-9-CM)", "Keterangan"].map((h) => (
                      <th key={h} className="border border-black/40 px-1.5 py-1 text-left">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {p.tindakan.filter((t) => !t.dibatalkan_at).map((t) => (
                    <tr key={t.id} className="break-inside-avoid">
                      <td className="border border-black/40 px-1.5 py-0.5">{t.gigi ?? "-"}{t.permukaan ? ` ${t.permukaan}` : ""}</td>
                      <td className="border border-black/40 px-1.5 py-0.5">{t.icd10_kode ? `${t.icd10_kode} ${t.icd10_nama ?? ""}` : "-"}</td>
                      <td className="border border-black/40 px-1.5 py-0.5">{t.tindakan}{t.icd9_kode ? ` (${t.icd9_kode})` : ""}</td>
                      <td className="border border-black/40 px-1.5 py-0.5">{t.keterangan ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          <Signature role="Dokter Gigi Pemeriksa" name={p.dokter_nama} date={p.tanggal} city={settings.data?.dokumen.kota_ttd} />
        </>
      )}
    </PrintDocument>
  );
}
