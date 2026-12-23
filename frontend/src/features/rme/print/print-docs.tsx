"use client";

/**
 * DOKUMEN CETAK RME — resume medis pasien pulang, catatan keperawatan, CPPT
 *   bertanda tangan DPJP, lembar triase, asuhan gizi, EWS, dll.
 *
 * Kop, logo, warna, font, & kota tanda tangan mengikuti Pengaturan → Dokumen.
 * Data diambil langsung dari API sehingga selalu sama dengan layar.
 */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { angka, jam, jenisKelamin, tanggal, tanggalJam, tanggalSingkat } from "@/lib/format";
import { DynamicFormSummary, type FormData } from "@/components/forms/dynamic-form";
import { PatientBox, PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { useBagianFn } from "@/components/print/format-dokumen";
import { TRIASE_LEVEL } from "@/components/ui/badge";
import { useReferensi } from "@/components/shared/ref-select";
import { useAsesmen, useCppt, useFormTemplates, useResume, useTriase } from "../api";
import type { KunjunganDetail, ResumeData } from "../types";
import { labelCaraDatang, labelMobilisasi } from "../cara-datang";

const JENIS = { RJ: "Rawat Jalan", IGD: "Gawat Darurat", RI: "Rawat Inap" } as const;

/** Baris identitas pasien standar. */
function patientRows(k: Partial<ResumeData["kunjungan"]> & KunjunganDetail): [string, React.ReactNode][] {
  return [
    ["Nama pasien", k.pasien_nama],
    ["No. RM", k.no_rm],
    ["Tgl. lahir / umur", `${tanggal(k.tanggal_lahir)} / ${k.umur?.teks ?? "-"}`],
    ["Jenis kelamin", jenisKelamin(k.jenis_kelamin)],
    ["No. registrasi", k.no_registrasi],
    ["Pelayanan", `${JENIS[k.jenis]} — ${k.unit_nama ?? "-"}`],
    ["Penjamin", `${k.penjamin_nama ?? "-"}${k.no_sep ? ` (SEP ${k.no_sep})` : ""}`],
    ["DPJP", k.dokter_nama],
  ];
}

/** Judul bagian dokumen. */
function H({ children }: { children: React.ReactNode }) {
  return <h2 className="mb-1 mt-4 border-b border-black/40 pb-0.5 text-[10.5pt] font-bold uppercase">{children}</h2>;
}

function useKunjunganPrint(id: number) {
  return useQuery({ queryKey: ["kunjungan", "detail", id], queryFn: () => api.get<KunjunganDetail>(`/kunjungan/${id}`) });
}

// =============================================================================
// RESUME MEDIS / RINGKASAN PULANG
// =============================================================================
export function ResumePrint({ id }: { id: number }) {
  const { data, isLoading, error } = useResume(id);
  const bagian = useBagianFn(); // Format Dokumen → bagian opsional resume
  const templates = useFormTemplates();
  const settings = useAllSettings();
  const resumeTpl = templates.data?.find((t) => t.kode === "RESUME_MEDIS");
  const awalTpl = templates.data?.find((t) => t.kode === "ASESMEN_AWAL_MEDIS");

  const k = data?.kunjungan;
  const primer = data?.diagnosa.filter((d) => d.tipe === "PRIMER") ?? [];
  const lain = data?.diagnosa.filter((d) => d.tipe !== "PRIMER") ?? [];
  const lab = data?.penunjang.filter((p) => p.jenis === "LAB") ?? [];
  const rad = data?.penunjang.filter((p) => p.jenis === "RADIOLOGI") ?? [];

  const obatTable = (rows: ResumeData["obat_pulang"]) => (
    <table className="w-full border-collapse text-[9.5pt]">
      <thead>
        <tr className="bg-black/5">
          <th className="border border-black/40 px-1.5 py-0.5 text-left">Nama obat</th>
          <th className="w-24 border border-black/40 px-1.5 py-0.5">Jumlah</th>
          <th className="border border-black/40 px-1.5 py-0.5 text-left">Aturan pakai</th>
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
              {o.signa}
              {/* Rute tidak diulang bila sudah tertulis di signa (mis. "10 IU malam (SC)"). */}
              {o.rute && !(o.signa ?? "").toLowerCase().includes(o.rute.toLowerCase()) ? ` (${o.rute})` : ""}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <PrintDocument title={k?.jenis === "RI" ? "RINGKASAN PASIEN PULANG" : "RESUME MEDIS"} verifikasi={{ jenis: "RESUME_MEDIS", refId: id }} nomor={k?.no_registrasi} loading={isLoading || templates.isLoading} error={error ? errorMessage(error) : null}>
      {data && k && (
        <>
          <PatientBox
            rows={[
              ...patientRows(k),
              ["Tanggal masuk", tanggalJam(k.waktu_mulai ?? k.waktu_daftar)],
              ["Tanggal keluar", tanggalJam(k.waktu_selesai)],
              ...(k.jenis === "RI" ? ([["Ruang / kelas", `${k.bed_nama ?? "-"} / ${k.kelas_nama ?? "-"}`], ["Lama rawat", data.lama_rawat ? `${data.lama_rawat} hari` : "-"]] as [string, React.ReactNode][]) : []),
            ]}
          />

          {data.resume && resumeTpl ? (
            <>
              <H>Ringkasan perawatan</H>
              <DynamicFormSummary schema={resumeTpl.skema} value={data.resume.data as FormData} />
            </>
          ) : data.asesmen_awal && awalTpl ? (
            <>
              <H>Anamnesis & pemeriksaan</H>
              <DynamicFormSummary schema={awalTpl.skema} value={data.asesmen_awal.data as FormData} />
            </>
          ) : (
            <>
              <H>Keluhan utama</H>
              <p>{k.keluhan_utama ?? data.triase?.keluhan ?? "-"}</p>
            </>
          )}

          {bagian("tanda_vital") && data.ttv_awal && (
            <>
              <H>Tanda vital</H>
              <p>
                TD {data.ttv_awal.sistolik ?? "-"}/{data.ttv_awal.diastolik ?? "-"} mmHg · Nadi {data.ttv_awal.nadi ?? "-"} x/menit · RR {data.ttv_awal.respirasi ?? "-"} x/menit · Suhu {data.ttv_awal.suhu == null ? "-" : angka(data.ttv_awal.suhu, 1)} °C · SpO₂ {data.ttv_awal.spo2 ?? "-"}%
                {data.ttv_awal.skor_ews !== null ? ` · NEWS2 ${data.ttv_awal.skor_ews}` : ""}
              </p>
            </>
          )}

          <H>Diagnosis</H>
          {/* Format resume medis: setiap diagnosis/prosedur satu baris, kode ICD di kolom sendiri
              (dulu digabung "; " dalam satu sel → sulit dibaca koder & verifikator klaim). */}
          <table className="w-full border-collapse text-[10pt]">
            <thead>
              <tr className="bg-black/5">
                <th className="w-40 border border-black/40 px-1.5 py-0.5 text-left">Jenis</th>
                <th className="border border-black/40 px-1.5 py-0.5 text-left">Diagnosis / tindakan</th>
                <th className="w-24 border border-black/40 px-1.5 py-0.5 text-left">Kode ICD</th>
              </tr>
            </thead>
            <tbody>
              {[
                ...(primer.length ? primer.map((d, i) => [i === 0 ? "Diagnosis utama" : "", d.icd10_nama, d.icd10_kode, true] as const) : [["Diagnosis utama", "-", "", true] as const]),
                ...lain.map((d, i) => [i === 0 ? "Diagnosis sekunder" : "", d.icd10_nama, d.icd10_kode, false] as const),
                ...data.prosedur.map((p, i) => [i === 0 ? "Prosedur (ICD-9-CM)" : "", p.icd9_nama, p.icd9_kode, false] as const),
                ...[...new Set(data.tindakan.map((t) => t.layanan_nama))].map((n, i) => [i === 0 ? "Tindakan lain" : "", n, "", false] as const),
              ].map(([jenis, nama, kode, utama], i) => (
                <tr key={i} className="break-inside-avoid align-top">
                  <td className="border border-black/40 px-1.5 py-0.5">{jenis}</td>
                  <td className={`border border-black/40 px-1.5 py-0.5 ${utama ? "font-semibold" : ""}`}>{nama}</td>
                  <td className="border border-black/40 px-1.5 py-0.5 font-mono text-[9pt]">{kode}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {bagian("penunjang") && (lab.length > 0 || rad.length > 0) && (
            <>
              <H>Pemeriksaan penunjang</H>
              {lab.map((o) => (
                <div key={o.item_id} className="avoid-break mb-1">
                  <p className="font-semibold">
                    {o.layanan_nama} <span className="font-normal">({tanggalJam(o.waktu_order)})</span>
                  </p>
                  {o.hasil_lab.length ? (
                    <p className="text-[9.5pt]">
                      {o.hasil_lab.map((h) => `${h.parameter} ${h.nilai}${h.satuan ? ` ${h.satuan}` : ""}${h.flag !== "N" ? ` (${h.flag})` : ""}`).join(" · ")}
                    </p>
                  ) : (
                    <p className="text-[9.5pt] italic">Hasil belum tersedia</p>
                  )}
                </div>
              ))}
              {rad.map((o) => (
                <div key={o.item_id} className="avoid-break mb-1">
                  <p className="font-semibold">{o.layanan_nama}</p>
                  <p className="whitespace-pre-wrap text-[9.5pt]">{o.kesan ?? o.hasil_teks ?? "Hasil belum tersedia"}</p>
                </div>
              ))}
            </>
          )}

          {bagian("obat_dirawat") && data.obat_selama_dirawat.length > 0 && (
            <>
              <H>Obat selama {k.jenis === "RI" ? "dirawat" : "pelayanan"}</H>
              {obatTable(data.obat_selama_dirawat)}
            </>
          )}
          {bagian("obat_pulang") && data.obat_pulang.length > 0 && (
            <>
              <H>Obat pulang</H>
              {obatTable(data.obat_pulang)}
            </>
          )}

          {/* Bagian terakhir + tanda tangan satu blok → tanda tangan DPJP tidak yatim di halaman baru. */}
          <div className="avoid-break">
            {bagian("keadaan_pulang") && (
              <>
                <H>Keadaan saat pulang</H>
                <p>
                  Cara pulang: <b>{k.cara_pulang_nama ?? k.cara_pulang ?? "-"}</b> · Keadaan: <b>{k.keadaan_pulang_nama ?? k.keadaan_pulang ?? "-"}</b>
                </p>
              </>
            )}

            <Signature role="Dokter Penanggung Jawab Pelayanan" name={k.dokter_nama} date={k.waktu_selesai ?? undefined} city={settings.data?.dokumen.kota_ttd} imageUrl={k.dokter_ttd ? (k.dokter_ttd.startsWith("/") ? k.dokter_ttd : `/files/${k.dokter_ttd}`) : null} />
          </div>
        </>
      )}
    </PrintDocument>
  );
}

// =============================================================================
// CPPT
// =============================================================================
export function CpptPrint({ id }: { id: number }) {
  const k = useKunjunganPrint(id);
  const cppt = useCppt(id);
  const rows = [...(cppt.data ?? [])].sort((a, b) => a.waktu.localeCompare(b.waktu));
  return (
    <PrintDocument title="CATATAN PERKEMBANGAN PASIEN TERINTEGRASI" nomor={k.data?.no_registrasi} loading={k.isLoading || cppt.isLoading} error={k.error ? errorMessage(k.error) : null}>
      {k.data && (
        <>
          <PatientBox rows={patientRows(k.data)} />
          {/* Format CPPT (SNARS/STARKES): Tgl-jam · PPA · Hasil asesmen (SOAP) · Instruksi PPA · Review & verifikasi DPJP. */}
          <table className="w-full border-collapse text-[9pt] leading-snug">
            <thead>
              <tr className="bg-black/5">
                <th className="w-[19mm] border border-black/40 px-1 py-1">Tanggal / jam</th>
                <th className="w-[24mm] border border-black/40 px-1 py-1">PPA</th>
                <th className="border border-black/40 px-1.5 py-1 text-left">Hasil asesmen (S-O-A-P)</th>
                <th className="w-[38mm] border border-black/40 px-1.5 py-1 text-left">Instruksi PPA</th>
                <th className="w-[24mm] border border-black/40 px-1 py-1">Review & verifikasi DPJP</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                // Catatan pendek tidak boleh terbelah; catatan sangat panjang (> ±½ halaman) boleh
                // berlanjut ke halaman berikutnya — dulu SEMUA baris "avoid-break" → 1 catatan per
                // halaman dengan ruang kosong besar (33 catatan = 27 halaman).
                const panjang = [c.subjective, c.objective, c.assessment, c.plan, c.instruksi].reduce((n, t) => n + (t?.length ?? 0), 0);
                return (
                  <tr key={c.id} className={`${panjang < 900 ? "break-inside-avoid " : ""}align-top`}>
                    <td className="border border-black/40 px-1 py-1 text-center">
                      {tanggalSingkat(c.waktu)}
                      <br />
                      {jam(c.waktu)}
                    </td>
                    <td className="border border-black/40 px-1 py-1">
                      <b>{c.profesi}</b>
                      <br />
                      {c.penulis_nama}
                    </td>
                    <td className="border border-black/40 px-1.5 py-1">
                      {(["subjective", "objective", "assessment", "plan"] as const).map((key) =>
                        c[key] ? (
                          <p key={key} className="whitespace-pre-wrap">
                            <b>{key[0].toUpperCase()}:</b> {c[key]}
                          </p>
                        ) : null,
                      )}
                    </td>
                    <td className="whitespace-pre-wrap border border-black/40 px-1.5 py-1">
                      {c.instruksi || "-"}
                      {c.tbak ? <span className="mt-1 block text-[8pt] italic">TBaK{c.tbak_pemberi_nama ? ` — dari ${c.tbak_pemberi_nama}` : ""}</span> : null}
                    </td>
                    <td className="border border-black/40 px-1 py-1 text-center text-[8.5pt]">
                      {c.is_verified ? (
                        <>
                          <span className="font-bold">✓ Diverifikasi</span>
                          <br />
                          {c.verifikator_nama ?? ""}
                          <br />
                          {tanggalJam(c.verified_at)}
                        </>
                      ) : (
                        "-"
                      )}
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="border border-black/40 px-1.5 py-3 text-center italic">
                    Belum ada CPPT
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </>
      )}
    </PrintDocument>
  );
}

// =============================================================================
// ASESMEN (formulir dinamis)
// =============================================================================
export function AsesmenPrint({ id }: { id: number }) {
  const a = useAsesmen(id);
  const settings = useAllSettings();
  const k = useQuery({
    queryKey: ["kunjungan", "detail", a.data?.kunjungan_id],
    queryFn: () => api.get<KunjunganDetail>(`/kunjungan/${a.data!.kunjungan_id}`),
    enabled: Boolean(a.data?.kunjungan_id),
  });
  return (
    <PrintDocument title={a.data?.template_nama?.toUpperCase() ?? "ASESMEN"} nomor={k.data?.no_registrasi} loading={a.isLoading || k.isLoading} error={a.error ? errorMessage(a.error) : null}>
      {a.data?.skema && k.data && (
        <>
          <PatientBox rows={[...patientRows(k.data), ["Waktu asesmen", tanggalJam(a.data.waktu)]]} />
          <DynamicFormSummary schema={a.data.skema} value={a.data.data as FormData} />
          <Signature role="Petugas" name={a.data.petugas_nama} date={a.data.waktu} city={settings.data?.dokumen.kota_ttd} />
        </>
      )}
    </PrintDocument>
  );
}

// =============================================================================
// TRIASE IGD
// =============================================================================
export function TriasePrint({ id }: { id: number }) {
  const k = useKunjunganPrint(id);
  const t = useTriase(id);
  const settings = useAllSettings();
  const last = t.data?.[0];
  const caraDatang = useReferensi("CARA_DATANG_IGD");
  const TRANSPORTASI: Record<string, string> = { AMBULANS: "Ambulans", MOBIL: "Mobil", MOTOR: "Sepeda motor", LAINNYA: "Lainnya" };
  // Nilai bebas dari JSON triase: larik/objek/boolean diubah ke teks yang terbaca (bukan "[object Object]").
  const teks = (v: unknown): string =>
    v == null || v === "" ? "-" : typeof v === "boolean" ? (v ? "Ya" : "Tidak") : Array.isArray(v) ? v.map(teks).join(", ") : typeof v === "object" ? Object.entries(v as Record<string, unknown>).map(([k2, x]) => `${k2.replace(/_/g, " ")}: ${teks(x)}`).join("; ") : String(v);
  const nilai = (key: string, v: unknown) => (key === "transportasi" ? TRANSPORTASI[String(v)] ?? teks(v) : key === "mobilisasi" ? labelMobilisasi(v) || teks(v) : key === "doa" ? (v ? "Ya — meninggal saat tiba" : "Tidak") : teks(v));
  return (
    <PrintDocument title="LEMBAR TRIASE GAWAT DARURAT" nomor={k.data?.no_registrasi} loading={k.isLoading || t.isLoading} error={k.error ? errorMessage(k.error) : null}>
      {k.data && (
        <>
          <PatientBox rows={patientRows(k.data)} />
          {!last ? (
            <p className="italic">Belum ada data triase.</p>
          ) : (
            <>
              <div className="mb-3 flex items-center gap-3">
                {/* Warna kategori triase wajib ikut tercetak (browser membuang latar secara bawaan). */}
                <span className={`rounded border border-black/40 px-3 py-1 text-[12pt] font-extrabold ${TRIASE_LEVEL[last.level]?.cls ?? ""}`} style={{ printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" }}>P{last.level}</span>
                <span className="text-[11pt] font-bold">{TRIASE_LEVEL[last.level]?.label}</span>
                <span className="ml-auto">{tanggalJam(last.waktu)}</span>
              </div>
              <table className="w-full text-[10pt]">
                <tbody>
                  <tr className="align-top">
                    <td className="w-40 py-0.5">Keluhan utama</td>
                    <td className="py-0.5 font-semibold">{last.keluhan}</td>
                  </tr>
                  <tr>
                    <td className="py-0.5">Cara datang</td>
                    <td className="py-0.5">{labelCaraDatang(last, caraDatang.data)}</td>
                  </tr>
                  {last.data &&
                    Object.entries(last.data)
                      .filter(([key]) => key !== "cara_datang_lainnya") // sudah tergabung di baris "Cara datang"
                      .map(([key, v]) => (
                      <tr key={key} className="align-top">
                        <td className="py-0.5 capitalize">{key === "doa" ? "DOA" : key.replace(/_/g, " ")}</td>
                        <td className="py-0.5">{nilai(key, v)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
              {t.data && t.data.length > 1 && (
                <>
                  <H>Riwayat triase ulang</H>
                  <ul className="text-[9.5pt]">
                    {t.data.slice(1).map((x) => (
                      <li key={x.id}>
                        {tanggalJam(x.waktu)} — P{x.level} ({TRIASE_LEVEL[x.level]?.label}) · {x.petugas_nama ?? "-"}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <Signature role="Petugas Triase" name={last.petugas_nama} date={last.waktu} city={settings.data?.dokumen.kota_ttd} />
            </>
          )}
        </>
      )}
    </PrintDocument>
  );
}
