"use client";

/**
 * RINGKASAN MASUK DAN KELUAR (RM 1) — lembar pertama berkas rekam medis rawat inap:
 * identitas sosial, penanggung jawab, cara masuk & asal rujukan, riwayat ruang/kelas,
 * tanggal masuk–keluar & lama dirawat, cara & keadaan keluar, diagnosis ICD-10
 * (utama, sekunder, komplikasi, penyebab luar), tindakan/prosedur ICD-9-CM, dan
 * tanda tangan DPJP. Dasar: Permenkes 24/2022 (isi RM rawat inap), pedoman RL & koding.
 */
import { errorMessage } from "@/lib/api";
import { jenisKelamin, tanggal, tanggalJam } from "@/lib/format";
import { PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { useReferensi } from "@/components/shared/ref-select";
import { useRingkasanMasukKeluar } from "./api";

const TIPE: Record<string, string> = { PRIMER: "Diagnosis utama", SEKUNDER: "Diagnosis sekunder", KOMPLIKASI: "Komplikasi", PENYEBAB_LUAR: "Penyebab luar" };

function Baris({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <table className="w-full border-collapse text-[9.5pt]">
      <tbody>
        {items.map(([k, v]) => (
          <tr key={k} className="align-top">
            <td className="w-44 border border-black/40 bg-black/[0.03] px-2 py-1 font-semibold">{k}</td>
            <td className="border border-black/40 px-2 py-1">{v || "-"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const H = ({ children }: { children: React.ReactNode }) => <h2 className="mb-1 mt-3 text-[10pt] font-bold uppercase">{children}</h2>;

export function CetakRingkasanMasukKeluar({ id }: { id: number }) {
  const { data, isLoading, error } = useRingkasanMasukKeluar(id);
  const settings = useAllSettings();
  const k = data?.kunjungan;
  // Kode referensi (KRISTEN_PROTESTAN, SMA_SMK, ISTRI, ...) dicetak sebagai labelnya.
  const refAgama = useReferensi("AGAMA");
  const refPendidikan = useReferensi("PENDIDIKAN");
  const refPekerjaan = useReferensi("PEKERJAAN");
  const refKawin = useReferensi("STATUS_KAWIN");
  const refHubungan = useReferensi("HUBUNGAN");
  const lbl = (ref: { data?: { value: string; label: string }[] }, v?: string | null) => (v ? (ref.data?.find((o) => o.value === v)?.label ?? v.replace(/_/g, " ")) : "-");
  const alamat = k ? [k.alamat, k.rt && `RT ${k.rt}`, k.rw && `RW ${k.rw}`, k.kelurahan, k.kecamatan, k.kabupaten].filter(Boolean).join(", ") : "";

  return (
    <PrintDocument title="RINGKASAN MASUK DAN KELUAR" subtitle="RM 1 — Rawat Inap" nomor={k?.no_registrasi} loading={isLoading} error={error ? errorMessage(error) : null}>
      {k && data && (
        <>
          <div className="mb-2 flex justify-end">
            <div className="rounded border-2 border-black px-3 py-1 text-center">
              <p className="text-[8pt]">No. Rekam Medis</p>
              <p className="tabular text-[16pt] font-black tracking-wider">{k.no_rm}</p>
            </div>
          </div>
          <H>Identitas pasien</H>
          <Baris
            items={[
              ["Nama", k.pasien_nama],
              ["NIK", k.nik],
              ["Jenis kelamin", jenisKelamin(k.jenis_kelamin)],
              ["Tempat, tgl lahir / umur", `${k.tempat_lahir ?? "-"}, ${tanggal(k.tanggal_lahir)} / ${k.umur.teks}`],
              ["Agama / pendidikan", `${lbl(refAgama, k.agama)} / ${lbl(refPendidikan, k.pendidikan)}`],
              ["Pekerjaan / status kawin", `${lbl(refPekerjaan, k.pekerjaan)} / ${lbl(refKawin, k.status_kawin)}`],
              ["Alamat", alamat],
              ["No. telepon", k.no_hp],
              ["Penanggung jawab", data.penanggung ? `${data.penanggung.nama} (${lbl(refHubungan, data.penanggung.hubungan)})${data.penanggung.no_hp ? ` · ${data.penanggung.no_hp}` : ""}` : null],
              ["Cara bayar", `${k.penjamin_nama}${k.no_kartu ? ` · No. kartu ${k.no_kartu}` : ""}${k.no_sep ? ` · SEP ${k.no_sep}` : ""}`],
            ]}
          />
          <H>Data masuk</H>
          <Baris
            items={[
              ["Tanggal & jam masuk", tanggalJam(data.tanggal_masuk)],
              ["Cara masuk", k.cara_masuk_label],
              ["Asal / rujukan", [data.kunjungan_asal && `${data.kunjungan_asal.unit_nama} (${data.kunjungan_asal.no_registrasi})`, k.perujuk, k.no_rujukan && `No. rujukan ${k.no_rujukan}`].filter(Boolean).join(" · ")],
              ["Ruang / kelas", `${k.unit_nama}${k.kelas_nama ? ` / ${k.kelas_nama}` : ""}`],
              ["DPJP", `${k.dokter_nama ?? "-"}${k.dokter_spesialisasi ? ` (${k.dokter_spesialisasi})` : ""}`],
              ["Alergi", k.alergi || "Tidak ada"],
            ]}
          />
          {data.riwayat_ruang.length > 0 && (
            <>
              <H>Riwayat ruang perawatan</H>
              <table className="w-full border-collapse text-[9pt]">
                <thead>
                  <tr className="bg-black/5">
                    {["Ruang", "Kamar / bed", "Kelas", "Masuk", "Keluar", "Hari", "Alasan pindah"].map((h) => (
                      <th key={h} className="border border-black/40 px-2 py-1 text-left">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.riwayat_ruang.map((r, i) => (
                    <tr key={i}>
                      <td className="border border-black/40 px-2 py-0.5">{r.ruang_nama}</td>
                      <td className="border border-black/40 px-2 py-0.5">{r.kamar_nama} / {r.bed_kode}</td>
                      <td className="border border-black/40 px-2 py-0.5">{r.kelas_nama}</td>
                      <td className="border border-black/40 px-2 py-0.5">{tanggalJam(r.masuk_at)}</td>
                      <td className="border border-black/40 px-2 py-0.5">{r.keluar_at ? tanggalJam(r.keluar_at) : "-"}</td>
                      <td className="border border-black/40 px-2 py-0.5 text-right">{r.hari}</td>
                      <td className="border border-black/40 px-2 py-0.5">{r.alasan_pindah ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          <H>Data keluar</H>
          <Baris
            items={[
              ["Tanggal & jam keluar", data.tanggal_keluar ? tanggalJam(data.tanggal_keluar) : "Masih dirawat"],
              ["Lama dirawat", data.lama_dirawat != null ? `${data.lama_dirawat} hari` : "-"],
              ["Cara keluar", k.cara_pulang_label],
              ["Keadaan keluar", k.keadaan_pulang_label],
            ]}
          />
          <H>Diagnosis (ICD-10)</H>
          <table className="w-full border-collapse text-[9pt]">
            <thead>
              <tr className="bg-black/5">
                <th className="w-40 border border-black/40 px-2 py-1 text-left">Jenis</th>
                <th className="border border-black/40 px-2 py-1 text-left">Diagnosis</th>
                <th className="w-24 border border-black/40 px-2 py-1 text-left">Kode ICD-10</th>
                <th className="w-16 border border-black/40 px-2 py-1 text-left">Kasus</th>
              </tr>
            </thead>
            <tbody>
              {data.diagnosa.length ? (
                data.diagnosa.map((d, i) => (
                  <tr key={i}>
                    <td className="border border-black/40 px-2 py-0.5">{TIPE[d.tipe] ?? d.tipe}</td>
                    <td className="border border-black/40 px-2 py-0.5">{d.nama ?? ""}</td>
                    <td className="border border-black/40 px-2 py-0.5 font-mono">{d.icd10_kode}</td>
                    <td className="border border-black/40 px-2 py-0.5">{d.kasus}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={4} className="h-16 border border-black/40 px-2 italic">Belum dikoding</td>
                </tr>
              )}
            </tbody>
          </table>
          <H>Tindakan / prosedur (ICD-9-CM)</H>
          <table className="w-full border-collapse text-[9pt]">
            <tbody>
              {data.prosedur.length ? (
                data.prosedur.map((p, i) => (
                  <tr key={i}>
                    <td className="border border-black/40 px-2 py-0.5">{p.nama ?? ""}</td>
                    <td className="w-24 border border-black/40 px-2 py-0.5 font-mono">{p.icd9_kode}</td>
                    <td className="w-36 border border-black/40 px-2 py-0.5">{tanggalJam(p.waktu)}</td>
                    <td className="w-48 border border-black/40 px-2 py-0.5">{p.dokter_nama ?? ""}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td className="h-10 border border-black/40 px-2 italic">-</td>
                </tr>
              )}
            </tbody>
          </table>
          <Signature role="Dokter Penanggung Jawab Pelayanan" name={k.dokter_nama} sip={k.dokter_sip} date={data.tanggal_keluar} city={settings.data?.dokumen.kota_ttd} />
        </>
      )}
    </PrintDocument>
  );
}
