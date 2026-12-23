"use client";

/**
 * FORMULIR A (evaluasi awal MPP) & FORMULIR B (catatan implementasi MPP) — STARKES
 * (KMK HK.01.07/MENKES/1596/2024). Satu dokumen per kunjungan rawat inap; bagian A/B dapat
 * disembunyikan lewat Pengaturan → Format Dokumen.
 */
import { errorMessage } from "@/lib/api";
import { jenisKelamin, tanggal, tanggalJam } from "@/lib/format";
import { PatientBox, PrintDocument } from "@/components/print/print-layout";
import { Bagian } from "@/components/print/format-dokumen";
import { TtdKolom } from "@/features/dokumen/ttd";
import { LABEL_KEPUASAN, STATUS_MPP, useDetailMpp, useKonstantaMpp, type Butir } from "./api";

const sel = "border border-black/50 px-2 py-1 align-top";

function Centang({ butir, terpilih }: { butir: Butir[]; terpilih: string[] }) {
  const set = new Set(terpilih);
  return (
    <ul className="grid grid-cols-2 gap-x-4 text-[9.5pt]">
      {butir.map((b) => (
        <li key={b.kode} className="flex gap-1.5">
          <span className="w-4 shrink-0 font-bold">{set.has(b.kode) ? "☑" : "☐"}</span>
          <span>{b.label}</span>
        </li>
      ))}
    </ul>
  );
}

function Judul({ children }: { children: string }) {
  return <p className="mb-1 mt-3 bg-black/5 px-2 py-0.5 text-[10pt] font-bold">{children}</p>;
}

export function CetakMpp({ kunjunganId }: { kunjunganId: number }) {
  const detail = useDetailMpp(kunjunganId);
  const konstanta = useKonstantaMpp();
  const d = detail.data;
  const k = konstanta.data;
  const kasus = d?.kasus ?? null;
  const kj = d?.kunjungan ?? null;
  const err = detail.error ?? konstanta.error;
  const kosong = d && !kasus ? "Kasus MPP belum dibuat untuk kunjungan ini (skrining belum dilakukan)." : null;

  return (
    <PrintDocument
      title="FORMULIR MANAJER PELAYANAN PASIEN (MPP)"
      subtitle="Formulir A — Evaluasi Awal · Formulir B — Catatan Implementasi"
      nomor={kj?.no_registrasi}
      loading={detail.isLoading || konstanta.isLoading}
      error={err ? errorMessage(err) : kosong}
    >
      {d && k && kasus && kj && (
        <>
          <PatientBox
            rows={[
              ["Nama pasien", kj.pasien_nama],
              ["No. RM", kj.no_rm],
              ["JK / umur", `${jenisKelamin(kj.jenis_kelamin)} / ${kj.umur_tahun} th`],
              ["Tanggal lahir", tanggal(kj.tanggal_lahir)],
              ["Ruang / bed", kj.bed_nama ?? kj.unit_nama],
              ["Tanggal masuk", tanggalJam(kj.waktu_mulai ?? kj.waktu_daftar)],
              ["DPJP", kj.dokter_nama || "-"],
              ["Penjamin", kj.penjamin_nama],
              ["Diagnosis", kj.diagnosis || kj.keluhan_utama || "-"],
              ["Status MPP", STATUS_MPP[kasus.status].label],
            ]}
          />

          <Bagian kode="formulir-a">
            <p className="mb-1 text-[11pt] font-bold">FORMULIR A — EVALUASI AWAL MPP</p>
            <Judul>I. Skrining</Judul>
            <Centang butir={k.skrining} terpilih={kasus.skrining} />
            <p className="mt-1 text-[9.5pt]">
              Hasil: <b>{kasus.perlu_mpp ? `Memerlukan MPP (${kasus.skrining_skor} kriteria)` : "Tidak memerlukan MPP"}</b>
              {kasus.skrining_at ? ` · ${tanggalJam(kasus.skrining_at)}` : ""}
              {kasus.skrining_catatan ? ` · ${kasus.skrining_catatan}` : ""}
            </p>

            {kasus.perlu_mpp && (
              <>
                <Judul>II. Asesmen</Judul>
                <table className="w-full border-collapse text-[9.5pt]">
                  <tbody>
                    {k.asesmen.map((a) => (
                      <tr key={a.kode} className="avoid-break">
                        <td className={`${sel} w-56 font-semibold`}>{a.label}</td>
                        <td className={`${sel} whitespace-pre-line`}>{kasus.asesmen[a.kode] || "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {kasus.asesmen_at && <p className="mt-0.5 text-[8.5pt]">Asesmen: {tanggalJam(kasus.asesmen_at)}</p>}

                <Judul>III. Identifikasi masalah – risiko – kesempatan</Judul>
                <Centang butir={k.masalah} terpilih={kasus.masalah} />
                {kasus.masalah_catatan && <p className="mt-1 whitespace-pre-line text-[9.5pt]">{kasus.masalah_catatan}</p>}

                <Judul>IV. Perencanaan manajemen pelayanan pasien</Judul>
                <p className="whitespace-pre-line text-[9.5pt]">{kasus.rencana || "-"}</p>
                {kasus.tujuan && <p className="mt-1 whitespace-pre-line text-[9.5pt]">Tujuan: {kasus.tujuan}</p>}
                <p className="mt-1 text-[9.5pt]">
                  Estimasi lama rawat: <b>{kasus.estimasi_los_hari ? `${kasus.estimasi_los_hari} hari` : "-"}</b> · Estimasi pulang: <b>{kasus.estimasi_pulang ? tanggal(kasus.estimasi_pulang) : "-"}</b>
                </p>
                <p className="mb-1 mt-2 text-[9.5pt] font-semibold">Kebutuhan pasca rawat (discharge planning):</p>
                <Centang butir={k.rencana_pulang} terpilih={kasus.rencana_pulang} />
              </>
            )}
          </Bagian>

          {kasus.perlu_mpp && (
            <Bagian kode="formulir-b">
              <p className="mb-1 mt-5 text-[11pt] font-bold [break-before:auto]">FORMULIR B — CATATAN IMPLEMENTASI MPP</p>
              <table className="w-full border-collapse text-[9.5pt]">
                <thead>
                  <tr className="bg-black/5">
                    <th className={`${sel} w-32 text-left`}>Waktu</th>
                    <th className={`${sel} w-32 text-left`}>Jenis</th>
                    <th className={`${sel} text-left`}>Catatan</th>
                    <th className={`${sel} w-36 text-left`}>Petugas</th>
                  </tr>
                </thead>
                <tbody>
                  {d.catatan.length ? (
                    [...d.catatan].reverse().map((c) => (
                      <tr key={c.id} className="avoid-break">
                        <td className={sel}>{tanggalJam(c.waktu)}</td>
                        <td className={sel}>{k.jenis_catatan[c.jenis] ?? c.jenis}</td>
                        <td className={`${sel} whitespace-pre-line`}>{c.isi}</td>
                        <td className={sel}>{c.petugas_nama ?? "-"}</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td className={`${sel} text-center`} colSpan={4}>
                        Belum ada catatan implementasi.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </Bagian>
          )}

          {kasus.status === "TERMINASI" && (
            <div className="avoid-break">
              <Judul>Terminasi</Judul>
              <p className="text-[9.5pt]">
                {tanggalJam(kasus.terminasi_at)} · Alasan: <b>{k.alasan_terminasi[kasus.terminasi_alasan ?? ""] ?? kasus.terminasi_alasan ?? "-"}</b>
                {kasus.terminasi_kepuasan ? ` · Kepuasan: ${LABEL_KEPUASAN[kasus.terminasi_kepuasan]}` : ""}
              </p>
              {kasus.terminasi_catatan && <p className="whitespace-pre-line text-[9.5pt]">{kasus.terminasi_catatan}</p>}
            </div>
          )}

          <div className="avoid-break mt-6 grid grid-cols-2 [break-before:avoid]">
            <TtdKolom role="Dokter Penanggung Jawab Pelayanan" name={kj.dokter_nama} />
            <TtdKolom role="Manajer Pelayanan Pasien" name={kasus.mpp_nama} date={null} />
          </div>
        </>
      )}
    </PrintDocument>
  );
}
