"use client";

/**
 * CETAK LAPORAN BASIS SAP & SP3B — /cetak/blu/<jenis>?dari&sampai · /cetak/blu/calk?tahun · /cetak/sp3b/[id]
 * Format dokumen: kode `blu-laporan-sap` & `sp3b` (backend/src/config/dokumen/48-keuangan-blu.js).
 */
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { tanggal } from "@/lib/format";
import { PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { rupiahAkt } from "@/features/akuntansi/components";
import { JUDUL_LAPORAN, type Calk, type DataLaporan, type JenisLaporan, type PengaturanBlu, type Seksi, type Sp3b } from "./api";
import { susunTabel, TabelSap } from "./tampilan-sap";

const JENIS: JenisLaporan[] = ["lra", "lo", "neraca", "lpe", "lak", "sal"];
const fmt = (n: number) => (n < 0 ? `(${rupiahAkt(-n)})` : rupiahAkt(n));

function Ttd({ b }: { b?: PengaturanBlu }) {
  const s = useAllSettings();
  return (
    <div className="mt-6 grid grid-cols-2 gap-6">
      <Signature role="Pejabat Keuangan" name={b?.pejabat_keuangan_nama || undefined} nip={b?.pejabat_keuangan_nip || undefined} />
      <Signature role={`Pemimpin ${b?.bentuk ?? "BLU/BLUD"}`} name={b?.pemimpin_nama || undefined} nip={b?.pemimpin_nip || undefined} city={s.data?.dokumen.kota_ttd} />
    </div>
  );
}

function SeksiCalk({ judul, sec }: { judul: string; sec: Seksi[] }) {
  return (
    <div className="mb-3">
      <p className="font-semibold">{judul}</p>
      <table className="w-full text-[9pt]"><tbody>
        {sec.flatMap((s) => [
          <tr key={s.kelompok} className="font-semibold"><td className="pt-1">{s.judul}</td><td className="text-right tabular">{fmt(s.total ?? s.total_realisasi ?? 0)}</td></tr>,
          ...s.baris.map((b) => <tr key={`${s.kelompok}-${b.kode}`}><td className="pl-4">{b.kode_resmi ? `${b.kode_resmi} ` : ""}{b.nama}</td><td className="text-right tabular">{fmt(b.nilai ?? b.realisasi ?? 0)}</td></tr>),
        ])}
      </tbody></table>
    </div>
  );
}

function CetakCalk() {
  const sp = useSearchParams();
  const tahun = Number(sp.get("tahun")) || new Date().getFullYear();
  const { data, isLoading, error } = useQuery({ queryKey: ["cetak-calk", tahun], queryFn: () => api.get<Calk>(`/blu/calk/${tahun}`) });
  return (
    <PrintDocument title={`CATATAN ATAS LAPORAN KEUANGAN TAHUN ${tahun}`} subtitle={data?.bentuk.nama_satker || data?.rs.nama} loading={isLoading} error={error ? errorMessage(error) : null} kode="blu-laporan-sap">
      {data && (
        <div className="space-y-3 text-[9.5pt] leading-relaxed">
          {([["informasi_umum", "BAB I — INFORMASI UMUM"], ["kebijakan_keuangan", "BAB II — IKHTISAR KEBIJAKAN DAN PENCAPAIAN KINERJA KEUANGAN"]] as const).map(([k, j]) => <section key={k}><p className="font-bold">{j}</p><p className="whitespace-pre-line">{data.isi[k]}</p></section>)}
          <table className="w-full text-[9pt]"><tbody>
            <tr><td>Pendapatan-LRA</td><td className="text-right tabular">{fmt(data.angka.pendapatan.realisasi)}</td><td className="text-right">{data.angka.pendapatan.persen == null ? "" : `${data.angka.pendapatan.persen}% dari anggaran ${fmt(data.angka.pendapatan.anggaran)}`}</td></tr>
            <tr><td>Belanja</td><td className="text-right tabular">{fmt(data.angka.belanja.realisasi)}</td><td className="text-right">{data.angka.belanja.persen == null ? "" : `${data.angka.belanja.persen}% dari anggaran ${fmt(data.angka.belanja.anggaran)}`}</td></tr>
            <tr><td>SiLPA/SiKPA</td><td className="text-right tabular">{fmt(data.angka.silpa)}</td><td /></tr>
            <tr><td>Surplus/defisit-LO</td><td className="text-right tabular">{fmt(data.angka.surplus_lo)}</td><td /></tr>
            <tr><td>Total aset · kewajiban · ekuitas</td><td className="text-right tabular" colSpan={2}>{fmt(data.angka.total_aset)} · {fmt(data.angka.total_kewajiban)} · {fmt(data.angka.total_ekuitas)}</td></tr>
          </tbody></table>
          <section><p className="font-bold">BAB III — KEBIJAKAN AKUNTANSI</p><p className="whitespace-pre-line">{data.isi.kebijakan_akuntansi}</p></section>
          <section><p className="font-bold">BAB IV — PENJELASAN POS-POS LAPORAN KEUANGAN</p><p className="mb-2 whitespace-pre-line">{data.isi.penjelasan_pos}</p>
            <SeksiCalk judul="A. Laporan Realisasi Anggaran" sec={data.lra.filter((s) => s.kelompok !== "NON_ANGGARAN")} />
            <SeksiCalk judul="B. Laporan Operasional" sec={data.lo} />
            <SeksiCalk judul="C. Neraca" sec={data.neraca} />
          </section>
          {data.isi.pengungkapan_lain && <section><p className="font-bold">BAB V — PENGUNGKAPAN LAIN-LAIN</p><p className="whitespace-pre-line">{data.isi.pengungkapan_lain}</p></section>}
          <Ttd b={data.bentuk} />
        </div>
      )}
    </PrintDocument>
  );
}

export function CetakLaporanSap({ jenis }: { jenis: string }) {
  const sp = useSearchParams();
  const sah = JENIS.includes(jenis as JenisLaporan);
  const dari = sp.get("dari") ?? `${new Date().getFullYear()}-01-01`;
  const sampai = sp.get("sampai") ?? new Date().toISOString().slice(0, 10);
  const lap = useQuery({ queryKey: ["cetak-sap", jenis, dari, sampai], queryFn: () => api.get<{ kini: DataLaporan }>(`/blu/laporan/${jenis}`, { dari, sampai }), enabled: sah });
  const peng = useQuery({ queryKey: ["cetak-sap-peng"], queryFn: () => api.get<PengaturanBlu>("/blu/pengaturan"), enabled: sah });
  if (jenis === "calk") return <CetakCalk />;
  const tabel = lap.data ? susunTabel(jenis as JenisLaporan, lap.data.kini) : null;
  const periode = jenis === "neraca" ? `Per ${tanggal(sampai)}` : `Periode ${tanggal(dari)} s.d. ${tanggal(sampai)}`;
  return (
    <PrintDocument title={sah ? JUDUL_LAPORAN[jenis as JenisLaporan].toUpperCase() : "LAPORAN"} subtitle={<>{peng.data?.nama_satker}{peng.data?.nama_satker ? " · " : ""}{periode}</>} loading={lap.isLoading || peng.isLoading} error={!sah ? "Jenis laporan tidak dikenal" : lap.error ? errorMessage(lap.error) : null} kode="blu-laporan-sap">
      {tabel && (
        <>
          <TabelSap tabel={tabel} cetak />
          <p className="mt-2 text-[7.5pt] text-black/60">Disusun dari jurnal akuntansi (SAK) melalui pemetaan akun ke pos SAP · {tabel.cocok.map((c) => `${c.label}: ${c.ok ? "cocok" : "TIDAK cocok"}`).join(" · ")}</p>
          <Ttd b={peng.data} />
        </>
      )}
    </PrintDocument>
  );
}

export function CetakSp3b({ id }: { id: number }) {
  const { data: s, isLoading, error } = useQuery({ queryKey: ["cetak-sp3b", id], queryFn: () => api.get<Sp3b>(`/blu/sp3b/${id}`) });
  const peng = useQuery({ queryKey: ["cetak-sap-peng"], queryFn: () => api.get<PengaturanBlu>("/blu/pengaturan") });
  const rows = s?.ringkasan?.rows ?? [];
  const blok = (judul: string, filter: (k: string) => boolean, total: number) => (
    <>
      <tr className="font-semibold"><td colSpan={2} className="pt-2">{judul}</td><td /></tr>
      {rows.filter((r) => filter(r.kelompok)).map((r) => <tr key={r.kode} className="border-b border-black/10"><td className="py-0.5 pl-3 tabular">{r.kode_resmi ?? "-"}</td><td>{r.nama}</td><td className="text-right tabular">{fmt(r.jumlah)}</td></tr>)}
      <tr className="border-t border-black/50 font-semibold"><td colSpan={2} className="py-0.5">Jumlah {judul.toLowerCase()}</td><td className="text-right tabular">{fmt(total)}</td></tr>
    </>
  );
  return (
    <PrintDocument title="SURAT PERMINTAAN PENGESAHAN PENDAPATAN, BELANJA DAN PEMBIAYAAN" subtitle={s ? `Nomor ${s.nomor}` : undefined} loading={isLoading} error={error ? errorMessage(error) : null} kode="sp3b">
      {s && (
        <div className="text-[9.5pt]">
          <table className="mb-3 w-full"><tbody>
            <tr><td className="w-44">{s.bentuk === "BLU" ? "Satker BLU" : "BLUD"}</td><td className="w-3">:</td><td>{peng.data?.nama_satker || "-"} ({s.bentuk === "BLU" ? peng.data?.kode_satker || "-" : peng.data?.kode_skpd || "-"})</td></tr>
            <tr><td>Periode</td><td>:</td><td>{tanggal(s.dari)} s.d. {tanggal(s.sampai)}</td></tr>
            <tr><td>Status</td><td>:</td><td>{s.status}{s.sp2b_nomor ? ` — SP2B ${s.sp2b_nomor} tanggal ${tanggal(s.sp2b_tanggal)}` : ""}</td></tr>
          </tbody></table>
          <table className="w-full border-collapse">
            <thead><tr className="border-y border-black/60 text-left"><th className="w-32 py-1">Kode rekening</th><th>Uraian</th><th className="text-right">Jumlah</th></tr></thead>
            <tbody>
              <tr><td colSpan={2} className="py-1">Saldo awal kas</td><td className="text-right tabular">{fmt(s.saldo_awal)}</td></tr>
              {blok("Pendapatan", (k) => k === "PENDAPATAN", s.total_pendapatan)}
              {blok("Belanja", (k) => k === "BELANJA_OPERASI" || k === "BELANJA_MODAL", s.total_belanja)}
              {rows.some((r) => r.kelompok === "PEMBIAYAAN") && blok("Pembiayaan neto", (k) => k === "PEMBIAYAAN", s.pembiayaan_neto)}
              {s.non_anggaran_neto !== 0 && <tr><td colSpan={2} className="py-1">Penerimaan/pengeluaran non-anggaran neto</td><td className="text-right tabular">{fmt(s.non_anggaran_neto)}</td></tr>}
              <tr className="border-y border-black/60 font-bold"><td colSpan={2} className="py-1">Saldo akhir kas</td><td className="text-right tabular">{fmt(s.saldo_akhir)}</td></tr>
            </tbody>
          </table>
          <p className="mt-3">Dengan ini kami mengajukan permintaan pengesahan atas pendapatan, belanja dan pembiayaan tersebut di atas. Kebenaran perhitungan dan isi menjadi tanggung jawab kami.</p>
          <div className="mt-4 flex justify-end"><div className="w-72"><Signature role={`Pemimpin ${s.bentuk}`} name={peng.data?.pemimpin_nama || undefined} nip={peng.data?.pemimpin_nip || undefined} /></div></div>
        </div>
      )}
    </PrintDocument>
  );
}
