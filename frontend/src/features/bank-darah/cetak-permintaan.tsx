"use client";

/**
 * DOKUMEN CETAK BANK DARAH:
 *   - Formulir permintaan darah (identitas pasien, indikasi, komponen, golongan hasil BDRS)
 *   - Hasil uji silang serasi & daftar kantong yang diserahkan (label serah terima,
 *     ditempel/dilampirkan pada kantong — dicocokkan dua petugas di samping pasien)
 */
import { errorMessage } from "@/lib/api";
import { angka, jenisKelamin, tanggal, tanggalJam, tanggalSingkat, umur } from "@/lib/format";
import { PatientBox, PrintDocument, useAllSettings } from "@/components/print/print-layout";
import { TtdKolom } from "@/features/dokumen/ttd";
import { HASIL_XM, LABEL_URGENSI, golRh, usePermintaan } from "./api";

const tanda = (v: string) => (v === "POSITIF" ? "+" : "−");

export function CetakPermintaanDarah({ id }: { id: number }) {
  const { data: p, isLoading, error } = usePermintaan(id);
  const { data: settings } = useAllSettings();
  const kota = settings?.dokumen.kota_ttd || settings?.rumah_sakit.kota;
  const serah = (p?.transfusi ?? []).filter((t) => t.status !== "DIKEMBALIKAN");

  return (
    <PrintDocument title="FORMULIR PERMINTAAN DARAH" nomor={p?.no_permintaan} loading={isLoading} error={error ? errorMessage(error) : null}>
      {p && (
        <>
          <PatientBox
            rows={[
              ["Nama pasien", p.pasien_nama],
              ["No. RM", p.no_rm],
              ["Jenis kelamin", jenisKelamin(p.jenis_kelamin)],
              ["Tgl. lahir / umur", `${tanggal(p.tanggal_lahir)} (${umur(p.tanggal_lahir)})`],
              ["Ruang / unit", p.unit_nama],
              ["No. registrasi", p.no_registrasi],
              ["Penjamin", p.penjamin_nama],
              ["Golongan darah", golRh(p.golongan_pasien, p.rhesus_pasien)],
            ]}
          />
          <table className="mb-4 w-full text-[10pt]">
            <tbody>
              {[
                ["Komponen diminta", `${p.komponen_nama} — ${p.jumlah_kantong} kantong`],
                ["Urgensi", LABEL_URGENSI[p.urgensi]],
                ["Diperlukan", p.diperlukan_at ? tanggalJam(p.diperlukan_at) : "Segera"],
                ["Indikasi", p.indikasi],
                ["Diagnosis", p.diagnosa ?? "-"],
                ["Hb / trombosit", [p.hb != null && `Hb ${angka(p.hb, 1)} g/dL`, p.trombosit != null && `Trombosit ${angka(p.trombosit)} rb/µL`].filter(Boolean).join(" · ") || "-"],
                ["Riwayat", [p.riwayat_transfusi && "pernah transfusi", p.riwayat_reaksi && "pernah reaksi transfusi", p.riwayat_hamil && "pernah hamil/abortus"].filter(Boolean).join(", ") || "Tidak ada"],
                ["Waktu permintaan", tanggalJam(p.created_at)],
              ].map(([k, v]) => (
                <tr key={k} className="align-top">
                  <td className="w-40 py-0.5">{k}</td>
                  <td className="w-3 py-0.5">:</td>
                  <td className="py-0.5 font-semibold">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {Boolean(p.crossmatch?.length) && (
            <>
              <p className="mb-1 font-bold [break-after:avoid]">Hasil Uji Silang Serasi</p>
              <table className="mb-4 w-full border-collapse text-[9.5pt]">
                <thead>
                  <tr className="bg-black/5">
                    {["No. kantong", "Gol.", "Kedaluwarsa", "Metode", "Mayor", "Minor", "AK", "Hasil", "Waktu"].map((h) => (
                      <th key={h} className="border border-black/40 px-1.5 py-1 text-left">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {p.crossmatch!.map((x) => (
                    <tr key={x.id} className="break-inside-avoid">
                      <td className="whitespace-nowrap border border-black/40 px-1.5 py-0.5 font-mono text-[8.5pt]">{x.no_kantong}</td>
                      <td className="border border-black/40 px-1.5">{`${x.golongan}${x.rhesus}`}</td>
                      <td className="whitespace-nowrap border border-black/40 px-1.5">{tanggalSingkat(x.tgl_kedaluwarsa)}</td>
                      <td className="border border-black/40 px-1.5">{x.metode}</td>
                      <td className="border border-black/40 px-1.5 text-center">{tanda(x.mayor)}</td>
                      <td className="border border-black/40 px-1.5 text-center">{tanda(x.minor)}</td>
                      <td className="border border-black/40 px-1.5 text-center">{tanda(x.autokontrol)}</td>
                      <td className="border border-black/40 px-1.5 font-semibold">{HASIL_XM[x.hasil].label}</td>
                      <td className="border border-black/40 px-1.5">{tanggalJam(x.diperiksa_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}

          {serah.length > 0 && (
            <>
              <p className="mb-1 font-bold [break-after:avoid]">Label Serah Terima Kantong</p>
              <div className="mb-4 grid grid-cols-2 gap-3">
                {serah.map((t) => (
                  <div key={t.id} className="avoid-break rounded border-2 border-black p-2 text-[9.5pt]">
                    <p className="text-[12pt] font-extrabold">
                      {p.pasien_nama} · RM {p.no_rm}
                    </p>
                    <p>Tgl. lahir {tanggal(p.tanggal_lahir)} · {p.unit_nama}</p>
                    <p className="mt-1">
                      Kantong <b className="font-mono">{t.no_kantong}</b> · {p.komponen_kode} · <b>{`${t.golongan}${t.rhesus}`}</b>
                      {t.volume_ml ? ` · ${t.volume_ml} mL` : ""}
                    </p>
                    <p>Golongan pasien: <b>{golRh(p.golongan_pasien, p.rhesus_pasien)}</b> · ED {tanggal(t.tgl_kedaluwarsa)}</p>
                    <p>
                      Diserahkan {tanggalJam(t.diserahkan_at)} oleh {t.penyerah_nama ?? "-"} kepada {t.penerima}
                      {t.persetujuan_dpjp ? " · persetujuan DPJP (crossmatch bersyarat)" : ""}
                    </p>
                    <p className="mt-2">Dicocokkan di samping pasien: ............................ & ............................</p>
                  </div>
                ))}
              </div>
            </>
          )}

          {/* Perhatian + tanda tangan satu blok (tidak yatim di halaman baru). */}
          <div className="avoid-break">
          <p className="text-[8.5pt]">
            Perhatian: cocokkan identitas pasien (nama, tanggal lahir, No. RM) dengan label kantong oleh dua petugas sebelum transfusi. Pantau tanda vital pra-transfusi, 15 menit pertama, dan pasca-transfusi;
            hentikan segera bila timbul reaksi.
          </p>
          <div className="mt-4 grid grid-cols-2 gap-8">
            <TtdKolom role="Dokter Peminta" name={p.dokter_nama} date={p.created_at} city={kota} />
            <TtdKolom role="Petugas Bank Darah" date={p.golongan_diperiksa_at ?? p.created_at} city={kota} />
          </div>
          </div>
        </>
      )}
    </PrintDocument>
  );
}
