"use client";

/**
 * CETAK RESUME MEDIS BERBAHASA INGGRIS (Medical Summary / Discharge Summary) — N3-18.
 * Untuk pasien WNA atas permintaan. Data = data resume Indonesia (GET /rme/kunjungan/:id/resume,
 * dengan aturan akses & log akses RM yang sama); diagnosis/prosedur memakai judul ICD Inggris
 * (icd10.nama_en / icd9cm.nama_en), bila belum ada → judul Indonesia bertanda *.
 * Isian teks bebas dokter (ringkasan, keluhan, signa, kesan radiologi) ditampilkan apa adanya
 * dengan tanda † "free text recorded in Indonesian".
 */
import { errorMessage } from "@/lib/api";
import { angka, parseDate } from "@/lib/format";
import { PatientBox, PrintDocument, useAllSettings } from "@/components/print/print-layout";
import { useBagianFn } from "@/components/print/format-dokumen";
import { useResume } from "@/features/rme/api";
import type { ResumeData } from "@/features/rme/types";
import {
  BAGIAN_RESUME_EN, CARA_PULANG_EN, JENIS_KUNJUNGAN_EN, KEADAAN_PULANG_EN, TIPE_DIAGNOSIS_EN, jenisKelaminEn, tanggalEn, tanggalJamEn, umurEn, useIcdInggris,
} from "./api";
import { CatatanKaki, H, SignatureEn, TandaTeksBebas } from "./komponen";

type Obat = ResumeData["obat_pulang"][number];

const teks = (v: unknown) => (v === null || v === undefined ? "" : Array.isArray(v) ? v.filter(Boolean).join(", ") : String(v).trim());

export function ResumeEnPrint({ id }: { id: number }) {
  const { data, isLoading, error } = useResume(id);
  const settings = useAllSettings();
  const bagian = useBagianFn();
  const k = data?.kunjungan;
  const icd = useIcdInggris(
    (data?.diagnosa ?? []).map((d) => d.icd10_kode),
    (data?.prosedur ?? []).map((p) => p.icd9_kode),
  );

  const icd10En = (kode: string) => icd.data?.icd10[kode.toUpperCase()] ?? null;
  const icd9En = (kode: string) => icd.data?.icd9[kode.toUpperCase()] ?? null;
  const icd10 = (kode: string, nama: string) => icd10En(kode) ?? `${nama} *`;
  const icd9 = (kode: string, nama: string) => icd9En(kode) ?? `${nama} *`;
  /** Teks bebas dokter (Bahasa Indonesia) ditampilkan apa adanya + tanda †. */
  const bebas = (v: unknown) => {
    const s = teks(v);
    if (!s) return null;
    return (
      <>
        <span className="whitespace-pre-wrap">{s}</span>
        <TandaTeksBebas />
      </>
    );
  };

  const urutDiagnosis = [...(data?.diagnosa ?? [])].sort((a, b) => (a.tipe === "PRIMER" ? 0 : 1) - (b.tipe === "PRIMER" ? 0 : 1));
  const lab = data?.penunjang.filter((p) => p.jenis === "LAB") ?? [];
  const rad = data?.penunjang.filter((p) => p.jenis === "RADIOLOGI") ?? [];
  const ringkasan = data?.resume?.data ?? null;
  const awal = data?.asesmen_awal?.data ?? null;
  const pakaiRingkasan = Boolean(ringkasan && BAGIAN_RESUME_EN.some(([kunci]) => teks(ringkasan[kunci])));
  const pakaiAwal = !pakaiRingkasan && Boolean(awal && (teks(awal.keluhan_utama) || teks(awal.rps)));

  // Penanda catatan kaki — dihitung dari data yang benar-benar tampil (bukan efek samping saat render).
  const adaIcdIndonesia = Boolean(icd.data) && ((data?.diagnosa ?? []).some((d) => !icd10En(d.icd10_kode)) || (data?.prosedur ?? []).some((p) => !icd9En(p.icd9_kode)));
  const adaTeksBebas = Boolean(
    data &&
      (pakaiRingkasan
        ? BAGIAN_RESUME_EN.some(([kunci]) => kunci !== "tanggal_kontrol" && teks(ringkasan![kunci]))
        : pakaiAwal || teks(data.kunjungan.keluhan_utama ?? data.triase?.keluhan)) ||
      (data && bagian("penunjang") && rad.some((o) => teks(o.kesan ?? o.hasil_teks))) ||
      (data && bagian("obat_dirawat") && data.obat_selama_dirawat.some((o) => teks(o.signa))) ||
      (data && bagian("obat_pulang") && data.obat_pulang.some((o) => teks(o.signa))),
  );

  const obatTable = (rows: Obat[]) => (
    <table className="w-full border-collapse text-[9.5pt]">
      <thead>
        <tr className="bg-black/5">
          <th className="border border-black/40 px-1.5 py-0.5 text-left">Medication</th>
          <th className="w-24 border border-black/40 px-1.5 py-0.5">Quantity</th>
          <th className="border border-black/40 px-1.5 py-0.5 text-left">Directions</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((o, i) => (
          <tr key={i} className="break-inside-avoid">
            <td className="border border-black/40 px-1.5 py-0.5">
              {o.racikan_nama ? `${o.racikan_nama}: ` : ""}
              {o.obat} {o.kekuatan ?? ""}
            </td>
            <td className="whitespace-nowrap border border-black/40 px-1.5 py-0.5 text-center">
              {angka(o.qty_diberikan ?? o.qty, 2)} {o.satuan}
            </td>
            <td className="border border-black/40 px-1.5 py-0.5">
              {bebas(`${o.signa ?? ""}${o.rute && !(o.signa ?? "").toLowerCase().includes(o.rute.toLowerCase()) ? ` (${o.rute})` : ""}`) ?? "-"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  const isi =
    data && k ? (
      <>
        <PatientBox
          rows={[
            ["Patient name", k.pasien_nama],
            ["Medical record no.", k.no_rm],
            ["Date of birth / age", `${tanggalEn(k.tanggal_lahir)} / ${umurEn(k.tanggal_lahir, parseDate(k.waktu_mulai ?? k.waktu_daftar) ?? new Date())}`],
            ["Sex", jenisKelaminEn(k.jenis_kelamin)],
            ["Registration no.", k.no_registrasi],
            ["Service", `${JENIS_KUNJUNGAN_EN[k.jenis] ?? k.jenis} — ${k.unit_nama ?? "-"}`],
            ["Attending physician", k.dokter_nama],
            ["Admission / visit", tanggalJamEn(k.waktu_mulai ?? k.waktu_daftar)],
            ["Discharge", tanggalJamEn(k.waktu_selesai)],
            ...(k.jenis === "RI" ? ([["Length of stay", data.lama_rawat ? `${data.lama_rawat} day${data.lama_rawat === 1 ? "" : "s"}` : "-"]] as [string, string][]) : []),
          ]}
        />

        {ringkasan && pakaiRingkasan ? (
          <>
            <H>Summary of care</H>
            {BAGIAN_RESUME_EN.filter(([kunci]) => teks(ringkasan[kunci])).map(([kunci, judul]) => (
              <div key={kunci} className="avoid-break mb-1.5">
                <p className="font-semibold">{judul}</p>
                <p>{kunci === "tanggal_kontrol" ? tanggalEn(teks(ringkasan[kunci])) : bebas(ringkasan[kunci])}</p>
              </div>
            ))}
          </>
        ) : awal && pakaiAwal ? (
          <>
            <H>History</H>
            {teks(awal.keluhan_utama) && (
              <div className="mb-1.5">
                <p className="font-semibold">Chief complaint</p>
                <p>{bebas(awal.keluhan_utama)}</p>
              </div>
            )}
            {teks(awal.rps) && (
              <div className="mb-1.5">
                <p className="font-semibold">History of present illness</p>
                <p>{bebas(awal.rps)}</p>
              </div>
            )}
          </>
        ) : (
          <>
            <H>Chief complaint</H>
            <p>{bebas(k.keluhan_utama ?? data.triase?.keluhan) ?? "-"}</p>
          </>
        )}

        {bagian("tanda_vital") && data.ttv_awal && (
          <>
            <H>Vital signs</H>
            <p>
              BP {data.ttv_awal.sistolik ?? "-"}/{data.ttv_awal.diastolik ?? "-"} mmHg · Pulse {data.ttv_awal.nadi ?? "-"} /min · RR {data.ttv_awal.respirasi ?? "-"} /min · Temp{" "}
              {data.ttv_awal.suhu == null ? "-" : Number(data.ttv_awal.suhu).toFixed(1)} °C · SpO₂ {data.ttv_awal.spo2 ?? "-"}%
            </p>
          </>
        )}

        <H>Diagnoses & procedures</H>
        <table className="w-full border-collapse text-[10pt]">
          <thead>
            <tr className="bg-black/5">
              <th className="w-40 border border-black/40 px-1.5 py-0.5 text-left">Type</th>
              <th className="border border-black/40 px-1.5 py-0.5 text-left">Diagnosis / procedure</th>
              <th className="w-24 border border-black/40 px-1.5 py-0.5 text-left">Code</th>
            </tr>
          </thead>
          <tbody>
            {urutDiagnosis.length === 0 && (
              <tr>
                <td className="border border-black/40 px-1.5 py-0.5">Principal diagnosis</td>
                <td className="border border-black/40 px-1.5 py-0.5">-</td>
                <td className="border border-black/40 px-1.5 py-0.5" />
              </tr>
            )}
            {urutDiagnosis.map((d, i) => (
              <tr key={`d${i}`} className="break-inside-avoid align-top">
                <td className="border border-black/40 px-1.5 py-0.5">{TIPE_DIAGNOSIS_EN[d.tipe] ?? d.tipe}</td>
                <td className={`border border-black/40 px-1.5 py-0.5 ${d.tipe === "PRIMER" ? "font-semibold" : ""}`}>{icd10(d.icd10_kode, d.icd10_nama)}</td>
                <td className="border border-black/40 px-1.5 py-0.5 font-mono text-[9pt]">{d.icd10_kode} (ICD-10)</td>
              </tr>
            ))}
            {data.prosedur.map((p, i) => (
              <tr key={`p${i}`} className="break-inside-avoid align-top">
                <td className="border border-black/40 px-1.5 py-0.5">{i === 0 ? "Procedure" : ""}</td>
                <td className="border border-black/40 px-1.5 py-0.5">{icd9(p.icd9_kode, p.icd9_nama)}</td>
                <td className="border border-black/40 px-1.5 py-0.5 font-mono text-[9pt]">{p.icd9_kode} (ICD-9-CM)</td>
              </tr>
            ))}
          </tbody>
        </table>

        {bagian("penunjang") && (lab.length > 0 || rad.length > 0) && (
          <>
            <H>Investigations</H>
            {lab.map((o) => (
              <div key={o.item_id} className="avoid-break mb-1">
                <p className="font-semibold">
                  {o.layanan_nama} <span className="font-normal">({tanggalJamEn(o.waktu_order)})</span>
                </p>
                {o.hasil_lab.length ? (
                  <p className="text-[9.5pt]">{o.hasil_lab.map((h) => `${h.parameter} ${h.nilai}${h.satuan ? ` ${h.satuan}` : ""}${h.flag !== "N" ? ` (${h.flag})` : ""}`).join(" · ")}</p>
                ) : (
                  <p className="text-[9.5pt] italic">Result not yet available</p>
                )}
              </div>
            ))}
            {rad.map((o) => (
              <div key={o.item_id} className="avoid-break mb-1">
                <p className="font-semibold">{o.layanan_nama}</p>
                <p className="text-[9.5pt]">{bebas(o.kesan ?? o.hasil_teks) ?? <i>Result not yet available</i>}</p>
              </div>
            ))}
            <p className="text-[8.5pt] italic">Laboratory flags: H = high, L = low, K/* = critical.</p>
          </>
        )}

        {bagian("obat_dirawat") && data.obat_selama_dirawat.length > 0 && (
          <>
            <H>Medication during {k.jenis === "RI" ? "hospital stay" : "the visit"}</H>
            {obatTable(data.obat_selama_dirawat)}
          </>
        )}
        {bagian("obat_pulang") && data.obat_pulang.length > 0 && (
          <>
            <H>Discharge medication</H>
            {obatTable(data.obat_pulang)}
          </>
        )}

        <div className="avoid-break">
          {bagian("keadaan_pulang") && (
            <>
              <H>Condition at discharge</H>
              <p>
                Discharge disposition: <b>{(k.cara_pulang && CARA_PULANG_EN[k.cara_pulang]) || k.cara_pulang_nama || k.cara_pulang || "-"}</b> · Condition:{" "}
                <b>{(k.keadaan_pulang && KEADAAN_PULANG_EN[k.keadaan_pulang]) || k.keadaan_pulang_nama || k.keadaan_pulang || "-"}</b>
              </p>
            </>
          )}
          <SignatureEn
            role="Attending Physician"
            name={k.dokter_nama}
            sip={k.dokter_sip}
            date={k.waktu_selesai ?? undefined}
            city={settings.data?.dokumen.kota_ttd}
            imageUrl={k.dokter_ttd ? (k.dokter_ttd.startsWith("/") ? k.dokter_ttd : `/files/${k.dokter_ttd}`) : null}
          />
        </div>
        <p className="mt-3 text-[8pt] italic">This document is an English rendering of the medical summary held in the hospital&apos;s electronic medical record (Indonesian original prevails).</p>
      </>
    ) : null;

  return (
    <PrintDocument
      title={k?.jenis === "RI" ? "DISCHARGE SUMMARY" : "MEDICAL SUMMARY"}
      subtitle={k ? `No.: ${k.no_registrasi}` : undefined}
      verifikasi={{ jenis: "RESUME_MEDIS", refId: id }}
      loading={isLoading || icd.isLoading}
      error={error ? errorMessage(error) : null}
    >
      {isi}
      {isi && <CatatanKaki teksBebas={adaTeksBebas} icdIndonesia={adaIcdIndonesia} />}
    </PrintDocument>
  );
}
