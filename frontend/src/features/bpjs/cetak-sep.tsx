"use client";

/**
 * CETAK SEP — tata letak mengikuti lembar SEP VClaim (data dari salinan lokal
 * respons BPJS saat SEP diterbitkan, sehingga bisa dicetak ulang tanpa memanggil BPJS).
 */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { tanggal, tanggalJam } from "@/lib/format";
import { PrintDocument } from "@/components/print/print-layout";
import type { DokumenBpjs } from "./api";

type Sep = {
  noSep?: string;
  tglSep?: string;
  jnsPelayanan?: string;
  kelasRawat?: string;
  diagnosa?: string;
  poli?: string;
  poliEksekutif?: string;
  catatan?: string;
  penjamin?: string | null;
  peserta?: { noKartu?: string; nama?: string; tglLahir?: string; kelamin?: string; jnsPeserta?: string; hakKelas?: string; noMr?: string; asuransi?: string | null };
  informasi?: { dinsos?: string | null; prolanisPRB?: string | null; noSKTM?: string | null };
};

export function CetakSep({ id }: { id: number }) {
  const { data, isLoading, error } = useQuery({ queryKey: ["bpjs", "dokumen", id], queryFn: () => api.get<DokumenBpjs>(`/bpjs/dokumen/${id}`) });
  const sep: Sep = ((data?.respons as { sep?: Sep } | null)?.sep ?? {}) as Sep;
  const p = (data?.payload ?? {}) as Record<string, unknown> & {
    rujukan?: { noRujukan?: string; ppkRujukan?: string };
    noTelp?: string;
    tujuanKunj?: string;
    flagProcedure?: string;
    kdPenunjang?: string;
    dpjpLayan?: string;
    skdp?: { noSurat?: string; kodeDPJP?: string };
    jaminan?: { lakaLantas?: string };
  };
  const dpjp = (sep as Sep & { dpjp?: { nmDPJP?: string } }).dpjp?.nmDPJP;
  const rows: [string, string | undefined | null][] = [
    ["No. SEP", sep.noSep ?? data?.nomor],
    ["Tgl. SEP", tanggal(sep.tglSep ?? data?.tanggal)],
    ["No. Kartu", `${sep.peserta?.noKartu ?? data?.no_kartu ?? "-"} (MR. ${sep.peserta?.noMr ?? data?.no_rm ?? "-"})`],
    ["Nama Peserta", sep.peserta?.nama ?? data?.pasien_nama],
    ["Tgl. Lahir", `${tanggal(sep.peserta?.tglLahir ?? data?.tanggal_lahir)}  Kelamin: ${sep.peserta?.kelamin ?? data?.jenis_kelamin ?? "-"}`],
    ["No. Telepon", p.noTelp],
    ["Sub/Spesialis", sep.poli ?? data?.unit_nama],
    ["Dokter", dpjp],
    ["Faskes Perujuk", p.rujukan?.ppkRujukan],
    ["No. Rujukan", p.rujukan?.noRujukan],
    ["Diagnosa Awal", sep.diagnosa],
    ["Catatan", sep.catatan],
  ];
  const kanan: [string, string | undefined | null][] = [
    ["Peserta", sep.peserta?.jnsPeserta],
    ["COB", sep.peserta?.asuransi ?? "-"],
    ["Jns. Rawat", sep.jnsPelayanan],
    ["Jns. Kunjungan", { "0": "Normal", "1": "Prosedur", "2": "Konsul dokter" }[String(p.tujuanKunj ?? "0")]],
    ["Prosedur", p.flagProcedure === "0" ? "Prosedur tidak berkelanjutan" : p.flagProcedure === "1" ? "Prosedur dan terapi berkelanjutan" : "-"],
    ["Poli Eksekutif", sep.poliEksekutif === "1" ? "Ya" : "Tidak"],
    ["Kls. Hak", sep.peserta?.hakKelas],
    ["Kls. Rawat", sep.kelasRawat],
    ["Penjamin", sep.penjamin ?? "-"],
  ];
  const tabel = (r: [string, string | undefined | null][]) => (
    <table className="w-full text-[10pt] leading-snug">
      <tbody>
        {r.map(([k, v]) => (
          <tr key={k} className="align-top">
            <td className="w-32 whitespace-nowrap py-0.5 pr-1">{k}</td>
            <td className="w-3 py-0.5">:</td>
            <td className="py-0.5 font-semibold">{v || "-"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <PrintDocument title="SURAT ELIGIBILITAS PESERTA" subtitle="BPJS Kesehatan" nomor={data?.nomor} loading={isLoading} error={error ? errorMessage(error) : data?.jenis !== undefined && data.jenis !== "SEP" ? "Dokumen ini bukan SEP" : null}>
      {/* items-start: tanpa ini tabel kanan meregang setinggi tabel kiri → jarak baris tidak rata. */}
      <div className="grid grid-cols-[1.3fr_1fr] items-start gap-6">
        {tabel(rows)}
        {tabel(kanan)}
      </div>
      {/* Catatan kaki & tanda tangan mengikuti lembar SEP VClaim. */}
      <div className="avoid-break mt-4 flex items-end justify-between gap-6">
        <div className="text-[7.5pt] italic leading-snug">
          <p>*Saya menyetujui BPJS Kesehatan untuk menggunakan informasi medis pasien jika diperlukan.</p>
          <p>*SEP bukan sebagai bukti penjaminan peserta.</p>
          {sep.jnsPelayanan === "Rawat Inap" && (
            <p>**Dengan diterbitkannya SEP ini, peserta rawat inap telah mendapatkan informasi dan menempati kelas rawat sesuai hak kelasnya (terkecuali kelas penuh atau naik kelas sesuai aturan yang berlaku).</p>
          )}
          <p className="mt-1 not-italic">Dicetak {tanggalJam(new Date())}</p>
        </div>
        <div className="w-52 shrink-0 text-center text-[10pt]">
          <p>Pasien / Keluarga Pasien</p>
          <div className="h-14" />
          <p className="border-t border-black pt-1">&nbsp;</p>
        </div>
      </div>
    </PrintDocument>
  );
}
