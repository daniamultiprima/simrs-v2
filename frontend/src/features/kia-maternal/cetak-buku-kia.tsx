"use client";

/**
 * CETAK BUKU KIA (lembar ibu hamil & nifas) — /cetak/buku-kia/<kehamilanId>.
 * Permenkes 21/2021 Ps. 13 & 21: hasil ANC & nifas dicatat di Buku KIA, kohort ibu & rekam medis.
 * Isi: identitas ibu, G-P-A, HPHT/HPL, KSPR, tabel pemeriksaan ANC (10T) per kunjungan, cakupan per
 * trimester & dokter/USG, kelengkapan 10T, dan kunjungan nifas KF1–KF4.
 * Data: GET /kia-maternal/kehamilan/:id (akses pasien rahasia & log akses RM di backend).
 */
import { errorMessage } from "@/lib/api";
import { tanggal, tanggalJam, umur } from "@/lib/format";
import { PatientBox, PrintDocument } from "@/components/print/print-layout";
import { Bagian } from "@/components/print/format-dokumen";
import { TtdKolom } from "@/features/dokumen/ttd";
import { labelDari, useDetailKehamilan, useMaternalDefinisi } from "./api";
import { teksUk } from "./rules";

const th = "border border-black/60 px-1 py-0.5 text-left font-semibold";
const td = "border border-black/60 px-1 py-0.5 align-top";

export function CetakBukuKia({ id }: { id: number }) {
  const q = useDetailKehamilan(id);
  const def = useMaternalDefinisi();
  const d = q.data;
  const k = d?.kehamilan;
  const s = d?.ringkasan;
  const ksprLabel = (key: string) => def.data?.kspr.item.find((i) => i.key === key);
  return (
    <PrintDocument
      title="CATATAN KESEHATAN IBU HAMIL & NIFAS"
      subtitle="Lembar Buku KIA — pelayanan antenatal terpadu (10T) & kunjungan nifas"
      nomor={d?.pasien.no_rm}
      loading={q.isLoading || def.isLoading}
      error={q.error ? errorMessage(q.error) : null}
    >
      {d && k && s && (
        <div className="space-y-3 text-[9pt]">
          <PatientBox
            rows={[
              ["Nama ibu", d.pasien.nama],
              ["No. RM", d.pasien.no_rm],
              ["NIK", d.pasien.nik ?? "-"],
              ["Tgl lahir / umur", d.pasien.tanggal_lahir ? `${tanggal(d.pasien.tanggal_lahir)} (${umur(d.pasien.tanggal_lahir)})` : "-"],
              ["Nama suami", d.pasien.nama_suami ?? "-"],
              ["Alamat", d.pasien.alamat ?? "-"],
              ["G / P / A / hidup", `G${k.gravida} P${k.partus} A${k.abortus}${k.hidup !== null ? ` / ${k.hidup}` : ""}`],
              ["HPHT / HPL", `${tanggal(k.hpht)} / ${tanggal(k.hpl)}${k.hpl_dasar === "USG" ? " (USG)" : ""}`],
              ["TB / BB pra-hamil", `${k.tb_cm ?? "-"} cm / ${k.bb_sebelum_hamil ?? "-"} kg`],
              ["Gol. darah", `${k.golongan_darah ?? "-"}${k.rhesus ? ` Rh ${k.rhesus === "POSITIF" ? "+" : "−"}` : ""}`],
              ["Status", k.status === "AKTIF" ? `Hamil — UK ${teksUk(s.uk_kini)}` : k.status === "SELESAI" ? `Bersalin ${tanggal(k.tanggal_selesai)}` : `Abortus ${tanggal(k.tanggal_selesai)}`],
              ["Risiko (KSPR)", `${k.kspr_kategori} — skor ${k.kspr_skor}`],
            ]}
          />

          <Bagian kode="kspr">
            <section className="avoid-break">
              <h3 className="font-bold">Skor Poedji Rochjati</h3>
              <p>
                Skor awal 2{k.kspr_item.map((key) => { const i = ksprLabel(key); return i ? ` · ${i.no}. ${i.label} (${i.skor})` : ` · ${key}`; }).join("")} — <b>total {k.kspr_skor} ({s.kspr.label})</b>
              </p>
              {k.riwayat_obstetri.length > 0 && (
                <p>Riwayat: {k.riwayat_obstetri.map((r) => [r.tahun, labelDari(def.data?.hasil_riwayat, r.hasil ?? null), r.cara, r.penolong, r.bb_gram ? `${r.bb_gram} g` : null, r.keterangan].filter(Boolean).join(" ")).join("; ")}</p>
              )}
              {k.riwayat_penyakit && <p>Riwayat penyakit: {k.riwayat_penyakit}</p>}
            </section>
          </Bagian>

          <section>
            <h3 className="font-bold">Pemeriksaan kehamilan (ANC)</h3>
            {d.anc.length === 0 ? (
              <p className="italic">Belum ada pemeriksaan ANC.</p>
            ) : (
              <table className="w-full border-collapse text-[8pt]">
                <thead>
                  <tr>
                    {["K", "Tanggal", "UK", "Keluhan", "BB", "TD", "LiLA", "TFU", "DJJ / Pres.", "Td", "TTD (kum.)", "Lab", "USG", "Tatalaksana / konseling", "Pemeriksa"].map((h) => <th key={h} className={th}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {d.anc.map((a) => (
                    <tr key={a.id} className="avoid-break">
                      <td className={td}>K{a.kunjungan_ke}</td>
                      <td className={td}>{tanggal(a.tanggal)}</td>
                      <td className={td}>{a.usia_kehamilan_minggu}+{a.usia_kehamilan_hari} (TM{a.trimester})</td>
                      <td className={td}>{a.keluhan ?? ""}</td>
                      <td className={td}>{a.bb_kg ?? ""}</td>
                      <td className={td}>{a.td_sistolik !== null ? `${a.td_sistolik}/${a.td_diastolik}` : ""}{a.edema ? " edema" : ""}</td>
                      <td className={td}>{a.lila_cm ?? ""}</td>
                      <td className={td}>{a.tfu_cm ?? ""}</td>
                      <td className={td}>{[a.djj, a.presentasi ? labelDari(def.data?.presentasi, a.presentasi) : null].filter((x) => x !== null && x !== undefined).join(" / ")}</td>
                      <td className={td}>{[a.status_td, a.td_diberikan ? `→${a.td_diberikan}` : null].filter(Boolean).join(" ")}</td>
                      <td className={td}>{a.ttd_diberikan_jumlah} ({a.ttd_kumulatif ?? "-"})</td>
                      <td className={td}>
                        {[
                          a.hb !== null && `Hb ${a.hb}`,
                          a.golongan_darah && `Gol ${a.golongan_darah}`,
                          a.protein_urin && `Prot ${labelDari(def.data?.protein_urin, a.protein_urin)}`,
                          a.gula_darah !== null && `GD ${a.gula_darah}`,
                          a.hiv && `HIV ${a.hiv === "REAKTIF" ? "R" : "NR"}`,
                          a.sifilis && `Sif ${a.sifilis === "REAKTIF" ? "R" : "NR"}`,
                          a.hbsag && `HBsAg ${a.hbsag === "REAKTIF" ? "R" : "NR"}`,
                        ]
                          .filter(Boolean)
                          .join(", ")}
                      </td>
                      <td className={td}>{a.usg ? a.usg_hasil ?? "Ya" : ""}</td>
                      <td className={td}>
                        {[a.tatalaksana, a.konseling.length ? `Konseling: ${a.konseling.map((x) => labelDari(def.data?.konseling, x)).join(", ")}` : null, a.skrining_jiwa_skor !== null ? `Skrining jiwa ${a.skrining_jiwa_instrumen ?? ""} ${a.skrining_jiwa_skor}` : null, a.rujukan ? `Rujuk${a.rujukan_ke ? ` ke ${a.rujukan_ke}` : ""}` : null].filter(Boolean).join(". ")}
                      </td>
                      <td className={td}>{a.pemeriksa_nama ?? ""}{a.is_dokter ? " (dr)" : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="mt-1">
              Cakupan: TM1 {s.cakupan.per_trimester[1]}/1 · TM2 {s.cakupan.per_trimester[2]}/2 · TM3 {s.cakupan.per_trimester[3]}/3 · dokter TM1 {s.cakupan.dokter.tm1}× & TM3 {s.cakupan.dokter.tm3}× · USG TM1 {s.cakupan.usg.tm1}× & TM3 {s.cakupan.usg.tm3}× · TTD {s.ttd_kumulatif}/{s.ttd_target} · status Td {s.status_td ?? "-"}
              {s.kunjungan_berikutnya ? ` · kunjungan berikutnya ${tanggal(s.kunjungan_berikutnya.tanggal)}` : ""}
            </p>
          </section>

          <Bagian kode="sepuluh_t">
            <section className="avoid-break">
              <h3 className="font-bold">Kelengkapan pelayanan 10T</h3>
              <table className="w-full border-collapse text-[8pt]">
                <tbody>
                  {s.sepuluh_t.map((t) => (
                    <tr key={t.kode}>
                      <td className={`${td} w-8`}>{t.kode}</td>
                      <td className={td}>{t.label}</td>
                      <td className={`${td} w-10 text-center`}>{t.lengkap ? "✓" : "—"}</td>
                      <td className={td}>{t.keterangan}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </Bagian>

          <Bagian kode="nifas">
            <section className="avoid-break">
              <h3 className="font-bold">Kunjungan nifas (KF)</h3>
              {s.nifas ? (
                <>
                  <p>Persalinan {tanggalJam(s.nifas.waktu_persalinan)} · {s.nifas.jadwal.map((j) => `KF${j.ke} ${tanggal(j.mulai)}–${tanggal(j.akhir)}: ${j.status === "SELESAI" ? "✓" : j.status === "TERLEWAT" ? "terlewat" : "belum"}`).join(" · ")}</p>
                  {d.nifas.length > 0 && (
                    <table className="mt-1 w-full border-collapse text-[8pt]">
                      <thead>
                        <tr>{["KF", "Waktu (hari ke-)", "TD / N / S", "TFU / involusi", "Lokia", "Perdarahan", "ASI", "Tanda bahaya", "KB / Vit A", "EPDS", "Pemeriksa"].map((h) => <th key={h} className={th}>{h}</th>)}</tr>
                      </thead>
                      <tbody>
                        {d.nifas.map((n) => (
                          <tr key={n.id}>
                            <td className={td}>KF{n.ke}</td>
                            <td className={td}>{tanggalJam(n.waktu)} ({n.hari_pascasalin})</td>
                            <td className={td}>{[n.td_sistolik !== null ? `${n.td_sistolik}/${n.td_diastolik}` : null, n.nadi, n.suhu].map((x) => x ?? "-").join(" / ")}</td>
                            <td className={td}>{[n.tfu, n.involusi === "SUBINVOLUSI" ? "subinvolusi" : n.involusi ? "baik" : null].filter(Boolean).join(", ")}</td>
                            <td className={td}>{n.lokia ? labelDari(def.data?.lokia, n.lokia).split(" (")[0] : ""}{n.lokia_berbau ? " (berbau)" : ""}</td>
                            <td className={td}>{n.perdarahan ? `Ya${n.perdarahan_ml !== null ? ` ${n.perdarahan_ml} mL` : ""}` : "Tidak"}</td>
                            <td className={td}>{n.laktasi ? labelDari(def.data?.laktasi, n.laktasi) : ""}</td>
                            <td className={td}>{n.tanda_bahaya.map((t) => labelDari(def.data?.tanda_bahaya_nifas, t)).join("; ")}</td>
                            <td className={td}>{[n.kb_metode ? labelDari(def.data?.kb_metode, n.kb_metode) : n.kb_konseling ? "Konseling" : null, n.vit_a ? "Vit A" : null].filter(Boolean).join(" · ")}</td>
                            <td className={td}>{n.epds_skor ?? ""}</td>
                            <td className={td}>{n.pemeriksa_nama ?? ""}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </>
              ) : (
                <p className="italic">Belum ada data persalinan.</p>
              )}
            </section>
          </Bagian>

          <div className="flex justify-end pt-4">
            <div className="w-64">
              <TtdKolom role="Bidan / Dokter Pemeriksa" date={null} />
            </div>
          </div>
        </div>
      )}
    </PrintDocument>
  );
}
