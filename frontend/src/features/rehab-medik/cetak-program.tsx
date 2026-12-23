"use client";

/**
 * LEMBAR PROGRAM TERAPI KFR — asesmen, tujuan, program, dan catatan tiap sesi
 * (tanggal, tindakan, nyeri, respon, terapis, paraf pasien) + evaluasi ulang.
 */
import { errorMessage } from "@/lib/api";
import { jenisKelamin, tanggal, tanggalJam, umur } from "@/lib/format";
import { PatientBox, PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { KEPUTUSAN, labelJenis, STATUS_PROGRAM, STATUS_SESI, useProgram } from "./api";

function Kotak({ judul, children }: { judul: string; children?: string | null }) {
  return (
    // Kotak pendek tidak terbelah; teks panjang boleh berlanjut (dulu seluruh kotak loncat halaman).
    <div className={`mb-2 ${(children?.length ?? 0) < 600 ? "avoid-break" : ""}`}>
      <p className="text-[10pt] font-bold [break-after:avoid]">{judul}</p>
      <p className="min-h-6 whitespace-pre-wrap rounded border border-black/40 px-2 py-1 text-[10pt]">{children || "-"}</p>
    </div>
  );
}

const th = "border border-black/50 px-1.5 py-1 text-left";
const td = "border border-black/50 px-1.5 py-0.5 align-top";

export function CetakProgramKfr({ id }: { id: number }) {
  const { data: p, isLoading, error } = useProgram(id);
  const settings = useAllSettings();
  const sesi = (p?.sesi ?? []).filter((s) => s.status !== "BATAL");
  return (
    <PrintDocument title="LEMBAR PROGRAM TERAPI REHABILITASI MEDIK" nomor={p?.no_program} subtitle={p ? `Status: ${STATUS_PROGRAM[p.status].label}` : undefined} loading={isLoading} error={error ? errorMessage(error) : null}>
      {p && (
        <>
          <PatientBox
            rows={[
              ["Nama pasien", p.pasien_nama],
              ["No. RM", p.no_rm],
              ["Tgl lahir / umur", `${tanggal(p.tanggal_lahir)} / ${umur(p.tanggal_lahir)}`],
              ["Jenis kelamin", jenisKelamin(p.jenis_kelamin)],
              ["Penjamin", p.penjamin_nama],
              ["Tgl asesmen", tanggalJam(p.tanggal_asesmen)],
            ]}
          />
          <Kotak judul="Diagnosis medis">{[p.icd10_kode, p.icd10_nama ?? p.diagnosis_medis].filter(Boolean).join(" — ")}</Kotak>
          <Kotak judul="Diagnosis fungsi (ICF)">
            {[p.diagnosis_fungsi, p.keterbatasan_aktivitas && `Keterbatasan aktivitas: ${p.keterbatasan_aktivitas}`, p.hambatan_partisipasi && `Hambatan partisipasi: ${p.hambatan_partisipasi}`, p.faktor_lingkungan && `Faktor lingkungan: ${p.faktor_lingkungan}`].filter(Boolean).join("\n")}
          </Kotak>
          <div className="grid grid-cols-2 gap-3">
            <Kotak judul="Tujuan jangka pendek">{p.tujuan_jangka_pendek}</Kotak>
            <Kotak judul="Tujuan jangka panjang">{p.tujuan_jangka_panjang}</Kotak>
          </div>
          <Kotak judul={`Program terapi — ${p.frekuensi_per_minggu}×/minggu, rencana ${p.jumlah_sesi_rencana} sesi, evaluasi ulang tiap ${p.evaluasi_tiap_sesi || "-"} sesi`}>
            {p.program_terapi.map((t, i) => `${i + 1}. ${labelJenis(t.jenis)}: ${t.modalitas}${t.dosis ? ` — ${t.dosis}` : ""}`).join("\n")}
          </Kotak>
          {p.perhatian && <Kotak judul="Kewaspadaan / kontraindikasi">{p.perhatian}</Kotak>}

          <p className="mb-1 mt-3 text-[10pt] font-bold">Catatan sesi terapi</p>
          <table className="w-full border-collapse text-[9pt]">
            <thead>
              <tr className="bg-black/5">
                {["Ke", "Tanggal", "Tindakan / modalitas", "Nyeri", "Respon / catatan", "Terapis", "Paraf pasien"].map((h) => (
                  <th key={h} className={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sesi.map((s) => (
                <tr key={s.id}>
                  <td className={td}>{s.sesi_ke ?? ""}</td>
                  <td className={`${td} whitespace-nowrap`}>{tanggal(s.tanggal)}</td>
                  <td className={td}>{s.status === "SELESAI" ? s.tindakan.map((t) => `${t.modalitas}${t.durasi_menit ? ` ${t.durasi_menit}'` : ""}`).join(", ") : STATUS_SESI[s.status].label}</td>
                  <td className={`${td} whitespace-nowrap`}>{s.nyeri_sebelum != null ? `${s.nyeri_sebelum}→${s.nyeri_sesudah ?? "-"}` : ""}</td>
                  <td className={td}>{[s.respon?.toLowerCase(), s.catatan, s.alasan].filter(Boolean).join(" · ")}</td>
                  <td className={td}>{s.terapis_nama ?? ""}</td>
                  <td className={`${td} w-20`} />
                </tr>
              ))}
              {/* Baris kosong agar lembar bisa diisi manual untuk sesi berikutnya */}
              {Array.from({ length: Math.max(0, p.jumlah_sesi_rencana - sesi.length) }).map((_, i) => (
                <tr key={`k${i}`}>
                  {Array.from({ length: 7 }).map((__, j) => (
                    <td key={j} className={`${td} h-6`} />
                  ))}
                </tr>
              ))}
            </tbody>
          </table>

          {Boolean(p.evaluasi?.length) && (
            <>
              <p className="mb-1 mt-3 text-[10pt] font-bold">Evaluasi ulang</p>
              <table className="w-full border-collapse text-[9pt]">
                <thead>
                  <tr className="bg-black/5">
                    {["Tanggal", "Setelah sesi", "Hasil", "Keputusan", "Dokter"].map((h) => (
                      <th key={h} className={th}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {p.evaluasi!.map((e) => (
                    <tr key={e.id}>
                      <td className={td}>{tanggal(e.tanggal)}</td>
                      <td className={td}>{e.sesi_ke}</td>
                      <td className={`${td} whitespace-pre-wrap`}>{e.hasil}</td>
                      <td className={td}>{KEPUTUSAN.find((k) => k.value === e.keputusan)?.label}{e.tambahan_sesi ? ` (+${e.tambahan_sesi})` : ""}</td>
                      <td className={td}>{e.dokter_nama ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {p.edukasi && <div className="mt-3"><Kotak judul="Edukasi & program di rumah">{p.edukasi}</Kotak></div>}
          <Signature role="Dokter Spesialis KFR" name={p.dokter_nama} date={p.tanggal_asesmen} city={settings.data?.dokumen.kota_ttd} />
        </>
      )}
    </PrintDocument>
  );
}
