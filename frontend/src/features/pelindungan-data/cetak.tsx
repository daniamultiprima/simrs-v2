"use client";

/**
 * DOKUMEN CETAK PELINDUNGAN DATA:
 *  - Register ROPA (UU 27/2022 Ps. 31)                         /cetak/ropa
 *  - Laporan DPIA (Ps. 34)                                       /cetak/dpia/[id]
 *  - Draf surat notifikasi kegagalan pelindungan data (Ps. 46)   /cetak/notifikasi-insiden/[id]?tujuan=SUBJEK|LEMBAGA
 *  - Tanda terima pelepasan informasi / salinan RM               /cetak/pelepasan-informasi/[id]
 */
import type { ReactNode } from "react";
import { errorMessage } from "@/lib/api";
import { angka, rupiah, tanggal, tanggalJam } from "@/lib/format";
import { PatientBox, PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { formatTelepon } from "@/lib/standar";
import {
  LABEL_DASAR,
  LABEL_DOKUMEN_RM,
  LABEL_HUBUNGAN,
  LABEL_JENIS,
  LABEL_JENIS_INSIDEN,
  LABEL_METODE_SERAH,
  LABEL_OTORISASI,
  STATUS_DPIA,
  STATUS_ROPA,
  TINGKAT,
  useDpia,
  useInsiden,
  useOpsiPdp,
  usePengaturanPdp,
  usePermintaan,
  useRopaList,
} from "./api";

const tingkatDari = (skor: number) => (skor >= 16 ? "SANGAT_TINGGI" : skor >= 10 ? "TINGGI" : skor >= 5 ? "SEDANG" : "RENDAH");

function Baris({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <tr className="align-top">
      <td className="w-48 py-0.5 pr-2">{label}</td>
      <td className="w-3 py-0.5">:</td>
      <td className="py-0.5 whitespace-pre-wrap">{children || "-"}</td>
    </tr>
  );
}

const th = "border border-black/50 px-1.5 py-1 text-left align-top font-semibold";
const td = "border border-black/50 px-1.5 py-1 align-top";

// =============================================================================
// ROPA
// =============================================================================
export function CetakRopa() {
  const { data, isLoading, error } = useRopaList();
  const { data: cfg } = usePengaturanPdp();
  const settings = useAllSettings();
  const aktif = (data ?? []).filter((r) => r.status !== "DIHENTIKAN");
  return (
    <PrintDocument title="REGISTER KEGIATAN PEMROSESAN DATA PRIBADI (ROPA)" subtitle={`UU 27/2022 Ps. 31 · per ${tanggal(new Date())}`} loading={isLoading} error={error ? errorMessage(error) : null}>
      <p className="mb-3 text-[9.5pt]">
        Pengendali: <b>{settings.data?.rumah_sakit.nama ?? "-"}</b>
        {cfg?.dpo_nama ? <> · Pejabat Pelindungan Data: <b>{cfg.dpo_nama}</b>{cfg.dpo_email ? ` (${cfg.dpo_email})` : ""}</> : null}
      </p>
      <table className="w-full border-collapse text-[7.5pt]">
        <thead>
          <tr>
            {["Kode", "Kegiatan / unit", "Tujuan", "Dasar pemrosesan", "Subjek & data", "Penerima / prosesor", "Retensi", "Keamanan", "Status / tinjau"].map((h) => <th key={h} className={th}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {aktif.map((r) => (
            <tr key={r.id} className="avoid-break">
              <td className={td}>{r.kode}</td>
              <td className={td}><b>{r.nama}</b><br />{r.unit_pemilik ?? "-"}{r.sistem ? <><br />Sistem: {r.sistem}</> : null}</td>
              <td className={td}>{r.tujuan}</td>
              <td className={td}>{LABEL_DASAR[r.dasar_pemrosesan]}{r.dasar_hukum ? <><br />{r.dasar_hukum}</> : null}{r.consent_template_kode ? <><br />Consent: {r.consent_template_kode}</> : null}</td>
              <td className={td}>
                {(r.kategori_subjek ?? []).join(", ") || "-"}
                <br />
                {(r.kategori_data ?? []).join(", ") || "-"}
                {r.data_spesifik ? <><br /><b>Data spesifik</b></> : null}
                {r.data_anak ? <><br /><b>Data anak</b></> : null}
              </td>
              <td className={td}>{r.penerima ?? "-"}{r.prosesor_nama ? <><br />Prosesor: {r.prosesor_nama}</> : null}{r.transfer_luar_negeri ? <><br />Transfer LN: {r.negara_tujuan}</> : null}</td>
              <td className={td}>{r.retensi ?? "-"}</td>
              <td className={td}>{r.langkah_keamanan ?? "-"}{r.perlu_dpia ? <><br />DPIA: {r.dpia_status ? STATUS_DPIA[r.dpia_status]?.label ?? r.dpia_status : "belum ada"}</> : null}</td>
              <td className={td}>{STATUS_ROPA[r.status]?.label}<br />Tinjau: {tanggal(r.tinjau_berikut)}</td>
            </tr>
          ))}
          {!aktif.length && (
            <tr><td className={td} colSpan={9}>Belum ada kegiatan pemrosesan tercatat.</td></tr>
          )}
        </tbody>
      </table>
      <Signature role="Pejabat Pelindungan Data Pribadi" name={cfg?.dpo_nama || null} city={settings.data?.dokumen.kota_ttd} />
    </PrintDocument>
  );
}

// =============================================================================
// DPIA
// =============================================================================
export function CetakDpia({ id }: { id: number }) {
  const { data: d, isLoading, error } = useDpia(id);
  const { data: opsi } = useOpsiPdp();
  const settings = useAllSettings();
  const kota = settings.data?.dokumen.kota_ttd;
  return (
    <PrintDocument title="PENILAIAN DAMPAK PELINDUNGAN DATA PRIBADI (DPIA)" subtitle={d ? `Versi ${d.versi} · ${STATUS_DPIA[d.status]?.label ?? d.status}` : undefined} nomor={d?.no_dpia} loading={isLoading} error={error ? errorMessage(error) : null}>
      {d && (
        <>
          {d.status !== "DISETUJUI" && <p className="mb-3 border-2 border-black p-1.5 text-center font-bold">{d.status === "DIGANTI" ? "VERSI LAMA — TELAH DIGANTI" : "BELUM DISETUJUI DPO"}</p>}
          <table className="mb-4 w-full text-[10pt]">
            <tbody>
              <Baris label="Judul">{d.judul}</Baris>
              <Baris label="Kegiatan pemrosesan (ROPA)">{d.ropa_kode ? `${d.ropa_kode} — ${d.ropa_nama}` : null}</Baris>
              <Baris label="Pemicu DPIA">{(d.pemicu ?? []).map((p) => opsi?.pemicu_dpia[p] ?? p).join("; ")}</Baris>
              <Baris label="Disusun oleh">{`${d.dibuat_nama ?? "-"}, ${tanggal(d.created_at)}`}</Baris>
              <Baris label="Tinjau berikutnya">{tanggal(d.tinjau_berikut)}</Baris>
              <Baris label="Risiko residu tertinggi">{d.tingkat ? `${TINGKAT[d.tingkat]?.label} (skor ${d.skor_tertinggi})` : null}</Baris>
            </tbody>
          </table>
          <p className="font-bold">1. Deskripsi pemrosesan</p>
          <p className="mb-3 whitespace-pre-wrap">{d.deskripsi}</p>
          <p className="font-bold">2. Kebutuhan & proporsionalitas</p>
          <p className="mb-3 whitespace-pre-wrap">{d.kebutuhan || "-"}</p>
          <p className="font-bold">3. Risiko & mitigasi (skala 1–5; skor = kemungkinan × dampak)</p>
          <table className="mb-4 w-full border-collapse text-[9pt]">
            <thead>
              <tr>{["No", "Risiko", "K", "D", "Skor", "Mitigasi", "K res.", "D res.", "Skor residu"].map((h) => <th key={h} className={th}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {(d.risiko ?? []).map((r, i) => {
                const kr = r.kemungkinan_residu ?? r.kemungkinan;
                const dr = r.dampak_residu ?? r.dampak;
                return (
                  <tr key={i} className="avoid-break">
                    <td className={td}>{i + 1}</td>
                    <td className={td}>{r.risiko}</td>
                    <td className={td}>{r.kemungkinan}</td>
                    <td className={td}>{r.dampak}</td>
                    <td className={td}>{r.kemungkinan * r.dampak} ({TINGKAT[tingkatDari(r.kemungkinan * r.dampak)].label})</td>
                    <td className={td}>{r.mitigasi || "-"}</td>
                    <td className={td}>{kr}</td>
                    <td className={td}>{dr}</td>
                    <td className={td}>{kr * dr} ({TINGKAT[tingkatDari(kr * dr)].label})</td>
                  </tr>
                );
              })}
              {!(d.risiko ?? []).length && <tr><td className={td} colSpan={9}>Belum ada risiko dinilai.</td></tr>}
            </tbody>
          </table>
          <div className="avoid-break">
            <p className="font-bold">4. Pendapat Pejabat Pelindungan Data (DPO)</p>
            <p className="mb-2 whitespace-pre-wrap">{d.saran_dpo || "-"}</p>
            <p className="text-[10pt]">Keputusan: <b>{d.status === "DISETUJUI" || d.status === "DIGANTI" ? "Disetujui" : d.status === "PERLU_REVISI" ? "Perlu revisi" : "Belum diputus"}</b>{d.diputus_at ? ` — ${tanggalJam(d.diputus_at)}` : ""}</p>
            <div className="grid grid-cols-2 gap-6">
              <Signature role="Penyusun" name={d.dibuat_nama} date={d.created_at} city={kota} />
              <Signature role="Pejabat Pelindungan Data Pribadi" name={d.diputus_nama} date={d.diputus_at} city={kota} />
            </div>
          </div>
        </>
      )}
    </PrintDocument>
  );
}

// =============================================================================
// Notifikasi insiden
// =============================================================================
export function CetakNotifikasiInsiden({ id, tujuan }: { id: number; tujuan: "SUBJEK" | "LEMBAGA" }) {
  const { data: i, isLoading, error } = useInsiden(id);
  const { data: cfg } = usePengaturanPdp();
  const settings = useAllSettings();
  const rs = settings.data?.rumah_sakit.nama ?? "Rumah Sakit";
  const subjek = tujuan === "SUBJEK";
  return (
    <PrintDocument
      title={subjek ? "PEMBERITAHUAN KEGAGALAN PELINDUNGAN DATA PRIBADI" : "LAPORAN KEGAGALAN PELINDUNGAN DATA PRIBADI"}
      subtitle="UU 27/2022 tentang Pelindungan Data Pribadi Pasal 46"
      nomor={i?.no_insiden}
      loading={isLoading}
      error={error ? errorMessage(error) : null}
    >
      {i && (
        <div className="space-y-3 text-[10.5pt]">
          {i.status === "INVESTIGASI" && <p className="border-2 border-black p-1.5 text-center font-bold">DRAF — INSIDEN BELUM DIPASTIKAN</p>}
          <p>Kepada Yth.<br /><b>{subjek ? "Bapak/Ibu Pasien / Subjek Data Pribadi" : (cfg?.lembaga_nama ?? "Lembaga Pelindungan Data Pribadi")}</b>{!subjek && cfg?.lembaga_kontak ? <><br />{cfg.lembaga_kontak}</> : null}</p>
          <p>
            Dengan hormat, sebagai pengendali data pribadi, <b>{rs}</b> {subjek ? "memberitahukan kepada Bapak/Ibu" : "melaporkan"} bahwa telah terjadi kegagalan pelindungan
            data pribadi dengan keterangan sebagai berikut:
          </p>
          <table className="w-full">
            <tbody>
              <Baris label="a. Data pribadi yang terungkap">{(i.kategori_data ?? []).join(", ") || "-"}{i.data_spesifik ? " (termasuk data pribadi spesifik)" : ""}</Baris>
              <Baris label="b. Kapan terungkap">{i.waktu_kejadian ? `${tanggalJam(i.waktu_kejadian)}; ` : ""}diketahui {tanggalJam(i.waktu_diketahui)}; dipastikan {tanggalJam(i.waktu_dipastikan)}</Baris>
              <Baris label="   Bagaimana terungkap">{`${LABEL_JENIS_INSIDEN[i.jenis] ?? i.jenis}. ${i.kronologi}`}</Baris>
              {!subjek && <Baris label="Perkiraan jumlah subjek">{i.jumlah_subjek === null ? "-" : angka(i.jumlah_subjek)}</Baris>}
              {!subjek && <Baris label="Tingkat">{TINGKAT[i.tingkat]?.label}</Baris>}
              {i.dampak && <Baris label="Dampak yang mungkin timbul">{i.dampak}</Baris>}
              <Baris label="c. Upaya penanganan">{i.penahanan}</Baris>
              <Baris label="   Upaya pemulihan">{i.pemulihan}</Baris>
            </tbody>
          </table>
          {subjek && (
            <p>
              Sebagai langkah kehati-hatian, kami menyarankan Bapak/Ibu mewaspadai pesan atau panggilan yang mengatasnamakan rumah sakit dan meminta data pribadi,
              kode OTP, atau pembayaran. Bapak/Ibu dapat menghubungi Pejabat Pelindungan Data Pribadi kami untuk informasi lebih lanjut.
            </p>
          )}
          <table className="w-full">
            <tbody>
              <Baris label="Narahubung (DPO)">{cfg?.dpo_nama ? `${cfg.dpo_nama} — ${cfg.dpo_jabatan}` : null}</Baris>
              <Baris label="Email / telepon">{[cfg?.dpo_email, cfg?.dpo_telepon ? formatTelepon(cfg.dpo_telepon) || cfg.dpo_telepon : null].filter(Boolean).join(" / ")}</Baris>
              {cfg?.dpo_alamat && <Baris label="Alamat">{cfg.dpo_alamat}</Baris>}
            </tbody>
          </table>
          <p>Demikian {subjek ? "pemberitahuan" : "laporan"} ini kami sampaikan. Atas perhatian Bapak/Ibu, kami ucapkan terima kasih.</p>
          <Signature role="Pejabat Pelindungan Data Pribadi" name={cfg?.dpo_nama || null} city={settings.data?.dokumen.kota_ttd} />
        </div>
      )}
    </PrintDocument>
  );
}

// =============================================================================
// Tanda terima pelepasan informasi
// =============================================================================
export function CetakPelepasan({ id }: { id: number }) {
  const { data: q, isLoading, error } = usePermintaan(id);
  const settings = useAllSettings();
  const kota = settings.data?.dokumen.kota_ttd;
  const rl = q?.rilis;
  const serah = rl?.serah?.[rl.serah.length - 1];
  return (
    <PrintDocument title="TANDA TERIMA PELEPASAN INFORMASI REKAM MEDIS" subtitle={q ? LABEL_JENIS[q.jenis] : undefined} nomor={q?.no_tiket} loading={isLoading} error={error ? errorMessage(error) : null}>
      {q && (
        <>
          {(!rl || rl.status === "DISIAPKAN") && <p className="mb-3 border-2 border-black p-1.5 text-center font-bold">DRAF — PELEPASAN BELUM DISETUJUI</p>}
          <PatientBox
            rows={[
              ["Nama pasien", q.pasien_nama],
              ["No. RM", q.no_rm],
              ["Tanggal lahir", tanggal(q.pasien_tanggal_lahir)],
              ["Pemohon", q.pemohon_nama],
              ["Hubungan", LABEL_HUBUNGAN[q.pemohon_hubungan] ?? q.pemohon_hubungan],
              ["Dasar otorisasi", q.otorisasi ? LABEL_OTORISASI[q.otorisasi] ?? q.otorisasi : "-"],
            ]}
          />
          {rl && (
            <>
              <p className="mb-1 font-bold">Dokumen yang dilepaskan</p>
              <table className="mb-3 w-full border-collapse text-[9.5pt]">
                <thead><tr>{["No", "Dokumen", "Keterangan"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
                <tbody>
                  {rl.dokumen.map((dk, i) => (
                    <tr key={i}><td className={td}>{i + 1}</td><td className={td}>{LABEL_DOKUMEN_RM[dk.jenis] ?? dk.jenis}</td><td className={td}>{dk.keterangan || "-"}</td></tr>
                  ))}
                </tbody>
              </table>
              <table className="mb-3 w-full text-[10pt]">
                <tbody>
                  <Baris label="Periode pelayanan">{rl.periode_dari || rl.periode_sampai ? `${tanggal(rl.periode_dari)} s.d. ${tanggal(rl.periode_sampai)}` : null}</Baris>
                  <Baris label="Jumlah halaman">{rl.jumlah_halaman ? angka(rl.jumlah_halaman) : null}</Baris>
                  <Baris label="Tanda air (watermark)">{rl.watermark}</Baris>
                  <Baris label="Bagian yang disamarkan">{rl.redaksi}</Baris>
                  <Baris label="Biaya">{Number(rl.biaya) > 0 ? `${rupiah(rl.biaya)} — ${rl.biaya_lunas ? `lunas${rl.no_kuitansi ? ` (kuitansi ${rl.no_kuitansi})` : ""}` : "belum lunas"}` : "Tanpa biaya"}</Baris>
                  <Baris label="Disetujui oleh">{rl.disetujui_nama ? `${rl.disetujui_nama}, ${tanggalJam(rl.disetujui_at)}` : null}</Baris>
                  {serah && <Baris label="Cara penyerahan">{`${LABEL_METODE_SERAH[serah.metode] ?? serah.metode}${serah.no_resi ? ` · resi ${serah.no_resi}` : ""}`}</Baris>}
                  {serah?.hash_berkas && <Baris label="SHA-256 berkas">{<span className="font-mono text-[8pt] [overflow-wrap:anywhere]">{serah.hash_berkas}</span>}</Baris>}
                </tbody>
              </table>
            </>
          )}
          <p className="mb-2 text-[9.5pt]">
            Penerima menyatakan telah menerima dokumen di atas dalam keadaan lengkap dan bertanggung jawab menjaga kerahasiaannya. Isi rekam medis merupakan data
            pribadi spesifik (UU 27/2022 Ps. 4) dan tidak boleh disebarluaskan tanpa persetujuan pasien.
          </p>
          <div className="grid grid-cols-2 gap-6">
            <Signature role="Petugas Rekam Medis" name={serah?.petugas_nama ?? null} date={serah?.diserahkan_at} city={kota} />
            <Signature role="Penerima" name={serah?.penerima_nama ?? q.pemohon_nama} date={serah?.diserahkan_at} city={kota} />
          </div>
        </>
      )}
    </PrintDocument>
  );
}
