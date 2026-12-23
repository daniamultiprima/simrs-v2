/**
 * Penyusun baris tampilan laporan basis SAP (layar & cetak memakai struktur yang sama).
 * Fungsi murni: data laporan → { kolom, baris } lalu dirender TabelSap.
 */
import { cn } from "@/lib/cn";
import { angka } from "@/lib/format";
import type { DataLaporan, JenisLaporan, Lak, Lo, Lpe, Lra, Neraca, Sal, Seksi } from "./api";

export type BarisTabel = { uraian: string; kode?: string | null; depth?: number; nilai: (number | null)[]; tebal?: boolean; utama?: boolean; persen?: number | null };
export type Tabel = { kolom: string[]; persen?: boolean; baris: BarisTabel[]; cocok: { label: string; ok: boolean }[] };

const rincianSeksi = (s: Seksi, nilai: (b: Seksi["baris"][number]) => (number | null)[], persen?: (b: Seksi["baris"][number]) => number | null): BarisTabel[] =>
  s.baris.map((b) => ({ uraian: b.nama, kode: b.kode_resmi, depth: 1, nilai: nilai(b), persen: persen?.(b) ?? null }));

export function susunTabel(jenis: JenisLaporan, d: DataLaporan): Tabel {
  if (jenis === "lra") {
    const x = d as Lra;
    const sec = (k: string) => x.sections.find((s) => s.kelompok === k);
    const out: BarisTabel[] = [];
    const tambahSeksi = (k: string, judul: string) => {
      const s = sec(k);
      out.push({ uraian: judul, tebal: true, nilai: [null, null] });
      if (s) out.push(...rincianSeksi(s, (b) => [b.anggaran ?? 0, b.realisasi ?? 0], (b) => b.persen ?? null));
      out.push({ uraian: `Jumlah ${judul}`, tebal: true, nilai: [s?.total_anggaran ?? 0, s?.total_realisasi ?? 0], persen: s?.persen ?? null });
    };
    tambahSeksi("PENDAPATAN", "Pendapatan");
    tambahSeksi("BELANJA_OPERASI", "Belanja Operasi");
    tambahSeksi("BELANJA_MODAL", "Belanja Modal");
    out.push({ uraian: "Jumlah Belanja", tebal: true, nilai: [x.total_belanja.anggaran, x.total_belanja.realisasi], persen: x.total_belanja.persen });
    out.push({ uraian: "SURPLUS / (DEFISIT)", utama: true, tebal: true, nilai: [x.surplus_defisit.anggaran, x.surplus_defisit.realisasi] });
    out.push({ uraian: "Pembiayaan", tebal: true, nilai: [null, null] });
    out.push({ uraian: "Penerimaan pembiayaan", depth: 1, nilai: [null, x.pembiayaan.penerimaan] });
    out.push({ uraian: "Pengeluaran pembiayaan", depth: 1, nilai: [null, -x.pembiayaan.pengeluaran] });
    out.push({ uraian: "Pembiayaan neto", tebal: true, nilai: [null, x.pembiayaan.neto] });
    out.push({ uraian: x.silpa >= 0 ? "SISA LEBIH PEMBIAYAAN ANGGARAN (SiLPA)" : "SISA KURANG PEMBIAYAAN ANGGARAN (SiKPA)", utama: true, tebal: true, nilai: [null, x.silpa] });
    if (x.non_anggaran.masuk || x.non_anggaran.keluar) {
      out.push({ uraian: "Non-anggaran (transitoris/PFK) — penerimaan", depth: 1, nilai: [null, x.non_anggaran.masuk] });
      out.push({ uraian: "Non-anggaran (transitoris/PFK) — pengeluaran", depth: 1, nilai: [null, -x.non_anggaran.keluar] });
    }
    out.push({ uraian: "Kas awal", nilai: [null, x.kas_awal] }, { uraian: "Kas akhir", tebal: true, nilai: [null, x.kas_akhir] });
    return { kolom: ["Anggaran", "Realisasi"], persen: true, baris: out, cocok: [{ label: "SiLPA + non-anggaran = Δkas buku besar", ok: x.cocok }] };
  }
  if (jenis === "lo") {
    const x = d as Lo;
    const out: BarisTabel[] = [];
    for (const s of x.sections) {
      if (!s.baris.length && s.kelompok !== "PENDAPATAN_LO" && s.kelompok !== "BEBAN") continue;
      out.push({ uraian: s.judul, tebal: true, nilai: [null] });
      out.push(...rincianSeksi(s, (b) => [b.nilai ?? 0]));
      out.push({ uraian: `Jumlah ${s.judul}`, tebal: true, nilai: [s.total ?? 0] });
      if (s.kelompok === "BEBAN") out.push({ uraian: "SURPLUS/(DEFISIT) DARI KEGIATAN OPERASIONAL", utama: true, tebal: true, nilai: [x.surplus_operasional] });
      if (s.kelompok === "NONOP") out.push({ uraian: "SURPLUS/(DEFISIT) SEBELUM POS LUAR BIASA", tebal: true, nilai: [x.surplus_sebelum_luar_biasa] });
    }
    out.push({ uraian: "SURPLUS/(DEFISIT)-LO", utama: true, tebal: true, nilai: [x.surplus_lo] });
    return { kolom: ["Jumlah"], baris: out, cocok: [{ label: "Surplus-LO = laba bersih SAK", ok: x.cocok }] };
  }
  if (jenis === "neraca") {
    const x = d as Neraca;
    const out: BarisTabel[] = [];
    const asetK = ["ASET_LANCAR", "INVESTASI", "ASET_TETAP", "ASET_LAINNYA"];
    out.push({ uraian: "ASET", tebal: true, nilai: [null] });
    for (const s of x.sections.filter((s) => asetK.includes(s.kelompok) && s.baris.length)) {
      out.push({ uraian: s.judul, tebal: true, depth: 1, nilai: [null] });
      out.push(...rincianSeksi(s, (b) => [b.nilai ?? 0]).map((b) => ({ ...b, depth: 2 })));
      out.push({ uraian: `Jumlah ${s.judul}`, depth: 1, tebal: true, nilai: [s.total ?? 0] });
    }
    out.push({ uraian: "JUMLAH ASET", utama: true, tebal: true, nilai: [x.total_aset] });
    out.push({ uraian: "KEWAJIBAN DAN EKUITAS", tebal: true, nilai: [null] });
    for (const s of x.sections.filter((s) => !asetK.includes(s.kelompok) && (s.baris.length || s.kelompok === "EKUITAS"))) {
      out.push({ uraian: s.judul, tebal: true, depth: 1, nilai: [null] });
      out.push(...rincianSeksi(s, (b) => [b.nilai ?? 0]).map((b) => ({ ...b, depth: 2 })));
      out.push({ uraian: `Jumlah ${s.judul}`, depth: 1, tebal: true, nilai: [s.total ?? 0] });
    }
    out.push({ uraian: "JUMLAH KEWAJIBAN DAN EKUITAS", utama: true, tebal: true, nilai: [x.total_kewajiban_ekuitas] });
    return { kolom: ["Jumlah"], baris: out, cocok: [{ label: "Seimbang", ok: x.seimbang }, { label: "= Posisi keuangan SAK", ok: x.cocok_sak }] };
  }
  if (jenis === "lak") {
    const x = d as Lak;
    const label = { OPERASI: "Arus Kas dari Aktivitas Operasi", INVESTASI: "Arus Kas dari Aktivitas Investasi", PENDANAAN: "Arus Kas dari Aktivitas Pendanaan", TRANSITORIS: "Arus Kas dari Aktivitas Transitoris" } as const;
    const out: BarisTabel[] = [];
    for (const k of ["OPERASI", "INVESTASI", "PENDANAAN", "TRANSITORIS"] as const) {
      const a = x.aktivitas[k];
      out.push({ uraian: label[k], tebal: true, nilai: [null] });
      out.push(...a.baris.map((b) => ({ uraian: b.uraian, kode: b.kode_resmi, depth: 1, nilai: [b.nilai] })));
      out.push({ uraian: `Arus kas bersih ${label[k].replace("Arus Kas dari ", "").toLowerCase()}`, tebal: true, nilai: [a.total] });
    }
    out.push({ uraian: "Kenaikan/(penurunan) kas", utama: true, tebal: true, nilai: [x.kenaikan_kas] });
    out.push({ uraian: "Saldo awal kas", nilai: [x.kas_awal] }, { uraian: "Saldo akhir kas", utama: true, tebal: true, nilai: [x.kas_akhir] });
    return { kolom: ["Jumlah"], baris: out, cocok: [{ label: "Kas awal + arus = kas akhir", ok: x.cocok }] };
  }
  const x = d as Lpe | Sal;
  return {
    kolom: ["Jumlah"],
    baris: x.baris.map((b) => ({ uraian: b.uraian, nilai: [b.nilai], tebal: b.akhir || b.subtotal, utama: b.akhir })),
    cocok: [{ label: jenis === "lpe" ? "Ekuitas akhir = Neraca" : "SAL akhir = kas akhir", ok: x.cocok }],
  };
}

const fmt = (n: number | null) => (n == null ? "" : n < 0 ? `(${angka(-n, 2)})` : angka(n, 2));

/** Tabel laporan; `cetak` = gaya kertas (hitam-putih, huruf kecil). */
export function TabelSap({ tabel, cetak }: { tabel: Tabel; cetak?: boolean }) {
  return (
    <div className={cn(!cetak && "scrollbar-thin overflow-x-auto")}>
      <table className={cn("w-full border-collapse", cetak ? "text-[9pt]" : "min-w-[560px] text-sm")}>
        <thead>
          <tr className={cn(cetak ? "border-y border-black/60" : "border-b border-border text-xs font-semibold uppercase tracking-wide text-muted")}>
            <th className="py-1.5 text-left">Uraian</th>
            {tabel.kolom.map((k) => <th key={k} className="w-40 py-1.5 text-right">{k}</th>)}
            {tabel.persen && <th className="w-16 py-1.5 text-right">%</th>}
          </tr>
        </thead>
        <tbody>
          {tabel.baris.map((b, i) => (
            <tr key={i} className={cn(cetak ? "border-b border-black/10" : "border-b border-border/60", b.utama && (cetak ? "border-t border-black/60" : "bg-primary-soft"))}>
              <td className={cn("py-1 pr-3", b.tebal && "font-semibold", b.utama && "font-bold")} style={{ paddingLeft: `${(b.depth ?? 0) * 14}px` }}>
                {b.kode && <span className={cn("tabular mr-2 text-xs", cetak ? "text-black/60" : "text-subtle")}>{b.kode}</span>}
                {b.uraian}
              </td>
              {b.nilai.map((n, j) => <td key={j} className={cn("tabular py-1 text-right whitespace-nowrap", b.tebal && "font-semibold", n != null && n < 0 && !cetak && "text-danger")}>{fmt(n)}</td>)}
              {tabel.persen && <td className="tabular py-1 text-right">{b.persen == null ? "" : angka(b.persen, 2)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
