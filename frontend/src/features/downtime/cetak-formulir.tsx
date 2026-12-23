"use client";

/**
 * FORMULIR KERTAS MODE DOWNTIME — /cetak/formulir-downtime/<jenis>
 * Format dokumen "formulir-downtime" (registri backend config/dokumen/25-pelindungan-data.js).
 *
 * Formulir kosong yang dicetak SEBELUM/SAAT SIMRS tidak dapat dipakai (STARKES MRMIK 13.1):
 * pendaftaran darurat, CPPT, pemberian obat, permintaan penunjang, sensus harian.
 * Setiap lembar punya kotak "INPUT SUSULAN" agar petugas mencatat kapan & oleh siapa data
 * dimasukkan kembali ke SIMRS (mode input susulan, header X-Input-Susulan).
 */
import type { ReactNode } from "react";
import { PrintDocument } from "@/components/print/print-layout";

export const JENIS_FORMULIR_DOWNTIME = {
  pendaftaran: "Pendaftaran Darurat",
  cppt: "Catatan Perkembangan Pasien Terintegrasi (CPPT)",
  obat: "Catatan Pemberian Obat",
  penunjang: "Permintaan Pemeriksaan Penunjang",
  sensus: "Sensus Harian Rawat Inap",
} as const;
export type JenisFormulirDowntime = keyof typeof JENIS_FORMULIR_DOWNTIME;

const sel = "border border-black/60 px-1.5 py-1 align-top";
const th = `${sel} bg-black/5 text-left font-semibold`;

/** Baris isian berlabel dengan garis kosong. */
function Isian({ label, lebar = "flex-1" }: { label: string; lebar?: string }) {
  return (
    <div className={`flex items-end gap-2 ${lebar}`}>
      <span className="shrink-0 whitespace-nowrap">{label}</span>
      <span className="mb-0.5 min-w-8 flex-1 border-b border-dotted border-black/70">&nbsp;</span>
    </div>
  );
}

function Kotak({ label }: { label: string }) {
  return (
    <span className="mr-3 inline-flex items-center gap-1 whitespace-nowrap">
      <span className="inline-block size-3 border border-black/70" /> {label}
    </span>
  );
}

function IdentitasPasien() {
  return (
    <div className="mb-3 space-y-2 border border-black/60 p-2 text-[10pt]">
      <div className="flex gap-4"><Isian label="Nama pasien" /><Isian label="No. RM" lebar="w-56" /></div>
      <div className="flex gap-4"><Isian label="Tgl. lahir" lebar="w-56" /><span>JK: <Kotak label="L" /><Kotak label="P" /></span><Isian label="Ruang / unit" /></div>
      <div className="flex gap-4"><Isian label="Penjamin" /><Isian label="No. kartu / SEP" /></div>
    </div>
  );
}

function Tabel({ kolom, baris, tinggi = "h-7" }: { kolom: { label: string; lebar?: string }[]; baris: number; tinggi?: string }) {
  return (
    <table className="mb-3 w-full table-fixed border-collapse text-[9.5pt]">
      <thead>
        <tr>{kolom.map((k) => <th key={k.label} className={th} style={k.lebar ? { width: k.lebar } : undefined}>{k.label}</th>)}</tr>
      </thead>
      <tbody>
        {Array.from({ length: baris }, (_, i) => (
          <tr key={i} className={tinggi}>{kolom.map((k) => <td key={k.label} className={sel}>&nbsp;</td>)}</tr>
        ))}
      </tbody>
    </table>
  );
}

/** Kotak penanda input susulan — diisi petugas yang memasukkan data ke SIMRS setelah pulih. */
function KotakSusulan() {
  return (
    <div className="mt-3 break-inside-avoid border-2 border-black p-2 text-[9.5pt]">
      <p className="mb-1.5 font-bold">INPUT SUSULAN KE SIMRS (diisi setelah sistem pulih)</p>
      <div className="flex gap-4"><Isian label="No. kejadian downtime" /><Isian label="Tgl/jam input" /></div>
      <div className="mt-2 flex gap-4"><Isian label="Diinput oleh" /><Isian label="Paraf" lebar="w-40" /></div>
    </div>
  );
}

function Ttd({ peran }: { peran: string[] }) {
  return (
    <div className="mt-4 flex justify-end gap-16 text-center text-[10pt]">
      {peran.map((p) => (
        <div key={p} className="w-48">
          <p>{p}</p>
          <div className="h-14" />
          <p className="border-t border-black/70 pt-0.5">Nama & paraf</p>
        </div>
      ))}
    </div>
  );
}

function Pendaftaran() {
  return (
    <div className="text-[10pt]">
      <div className="mb-3 flex gap-4"><Isian label="Tanggal/jam datang" /><Isian label="No. registrasi darurat" /></div>
      <div className="mb-3 space-y-2 border border-black/60 p-2">
        <p className="font-semibold">Identitas pasien</p>
        <div className="flex gap-4"><Isian label="Nama lengkap" /><Isian label="NIK" lebar="w-72" /></div>
        <div className="flex gap-4"><Isian label="Tempat/tgl lahir" /><span>JK: <Kotak label="L" /><Kotak label="P" /></span></div>
        <div className="flex gap-4"><Isian label="Alamat" /></div>
        <div className="flex gap-4"><Isian label="No. HP" /><Isian label="No. RM lama (bila ada)" /></div>
        <div><span className="mr-2">Pasien:</span><Kotak label="Baru" /><Kotak label="Lama" /><Kotak label="Tanpa identitas (Mr./Mrs. X)" /></div>
      </div>
      <div className="mb-3 space-y-2 border border-black/60 p-2">
        <p className="font-semibold">Penanggung jawab & penjamin</p>
        <div className="flex gap-4"><Isian label="Nama penanggung jawab" /><Isian label="Hubungan" lebar="w-56" /></div>
        <div className="flex gap-4"><Isian label="No. HP" /></div>
        <div><span className="mr-2">Penjamin:</span><Kotak label="Umum" /><Kotak label="BPJS" /><Kotak label="Asuransi" /><Kotak label="Perusahaan" /></div>
        <div className="flex gap-4"><Isian label="No. kartu" /><Isian label="Nama asuransi/perusahaan" /></div>
      </div>
      <div className="mb-3 space-y-2 border border-black/60 p-2">
        <p className="font-semibold">Tujuan pelayanan</p>
        <div><Kotak label="IGD" /><Kotak label="Rawat jalan" /><Kotak label="Rawat inap" /><Kotak label="Penunjang" /></div>
        <div className="flex gap-4"><Isian label="Poli / ruang" /><Isian label="Dokter" /></div>
        <div className="flex gap-4"><Isian label="Keluhan utama" /></div>
        <div className="flex gap-4"><Isian label="Riwayat alergi" /></div>
      </div>
      <Ttd peran={["Pasien / penanggung jawab", "Petugas pendaftaran"]} />
    </div>
  );
}

function Cppt() {
  return (
    <>
      <IdentitasPasien />
      <Tabel
        tinggi="h-24"
        baris={7}
        kolom={[
          { label: "Tgl / jam", lebar: "13%" },
          { label: "Profesi / PPA", lebar: "12%" },
          { label: "Hasil asesmen (S-O-A-P) & instruksi PPA, termasuk pasca-bedah" },
          { label: "Nama & paraf", lebar: "13%" },
          { label: "Verifikasi DPJP", lebar: "12%" },
        ]}
      />
    </>
  );
}

function Obat() {
  return (
    <>
      <IdentitasPasien />
      <p className="mb-2 text-[10pt]">Berat badan: ........ kg &nbsp;&nbsp; Alergi obat: ............................................................ &nbsp;&nbsp; Verifikasi 6 benar (pasien, obat, dosis, rute, waktu, dokumentasi).</p>
      <Tabel
        baris={16}
        kolom={[
          { label: "Tgl", lebar: "8%" },
          { label: "Nama obat & kekuatan" },
          { label: "Dosis", lebar: "9%" },
          { label: "Rute", lebar: "8%" },
          { label: "Jadwal", lebar: "9%" },
          { label: "Jam diberikan", lebar: "10%" },
          { label: "Pemberi (paraf)", lebar: "11%" },
          { label: "Double-check (HA)", lebar: "11%" },
          { label: "Ket.", lebar: "10%" },
        ]}
      />
    </>
  );
}

function Penunjang() {
  return (
    <>
      <IdentitasPasien />
      <div className="mb-3 space-y-2 text-[10pt]">
        <div className="flex gap-4"><Isian label="Tgl/jam permintaan" /><Isian label="Dokter peminta" /></div>
        <div><span className="mr-2">Jenis:</span><Kotak label="Laboratorium" /><Kotak label="Radiologi" /><Kotak label="Lainnya" /><span className="ml-3">Prioritas:</span><Kotak label="Cito" /><Kotak label="Rutin" /></div>
        <div className="flex gap-4"><Isian label="Diagnosis / indikasi klinis" /></div>
        <div className="flex gap-4"><Isian label="Puasa / hamil / catatan khusus" /></div>
      </div>
      <Tabel
        baris={10}
        kolom={[
          { label: "No.", lebar: "6%" },
          { label: "Pemeriksaan yang diminta" },
          { label: "Spesimen / posisi", lebar: "18%" },
          { label: "Jam ambil / periksa", lebar: "14%" },
          { label: "Petugas", lebar: "14%" },
          { label: "Hasil kritis dilaporkan ke", lebar: "18%" },
        ]}
      />
      <Ttd peran={["Dokter peminta"]} />
    </>
  );
}

function Sensus() {
  return (
    <>
      <div className="mb-3 flex gap-4 text-[10pt]"><Isian label="Ruang" /><Isian label="Tanggal" lebar="w-64" /><Isian label="Jumlah TT" lebar="w-40" /></div>
      <Tabel
        baris={18}
        kolom={[
          { label: "Bed", lebar: "7%" },
          { label: "No. RM", lebar: "11%" },
          { label: "Nama pasien" },
          { label: "Kelas", lebar: "7%" },
          { label: "Penjamin", lebar: "10%" },
          { label: "Masuk / pindahan dari", lebar: "13%" },
          { label: "Keluar / pindah ke", lebar: "13%" },
          { label: "Cara keluar", lebar: "11%" },
        ]}
      />
      <div className="mb-2 flex flex-wrap gap-4 text-[10pt]">
        <Isian label="Pasien awal" lebar="w-44" /><Isian label="Masuk" lebar="w-36" /><Isian label="Pindahan" lebar="w-36" />
        <Isian label="Keluar hidup" lebar="w-40" /><Isian label="Meninggal <48 jam" lebar="w-48" /><Isian label="≥48 jam" lebar="w-36" /><Isian label="Pasien akhir" lebar="w-44" />
      </div>
      <Ttd peran={["Kepala ruang"]} />
    </>
  );
}

const ISI: Record<JenisFormulirDowntime, () => ReactNode> = { pendaftaran: Pendaftaran, cppt: Cppt, obat: Obat, penunjang: Penunjang, sensus: Sensus };

export function CetakFormulirDowntime({ jenis }: { jenis: string }) {
  const valid = jenis in JENIS_FORMULIR_DOWNTIME;
  const j = jenis as JenisFormulirDowntime;
  const Isi = valid ? ISI[j] : null;
  return (
    <PrintDocument
      kode="formulir-downtime"
      title={valid ? JENIS_FORMULIR_DOWNTIME[j].toUpperCase() : "FORMULIR DOWNTIME"}
      subtitle="Formulir kertas mode downtime — wajib diinput susulan ke SIMRS setelah sistem pulih"
      error={valid ? null : `Jenis formulir tidak dikenal. Pilih: ${Object.keys(JENIS_FORMULIR_DOWNTIME).join(", ")}`}
    >
      {Isi && (
        <>
          <Isi />
          <KotakSusulan />
        </>
      )}
    </PrintDocument>
  );
}
