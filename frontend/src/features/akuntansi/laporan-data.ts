/**
 * Tipe & pengubah data laporan keuangan → baris tabel (dipakai halaman laporan
 * dan halaman cetak agar tampilannya konsisten).
 */
import type { StatementRow } from "./components";

export type PosRow = { id: number; kode: string; nama: string; depth: number; is_header: boolean; nilai: number };
export type Posisi = { per: string; aset: PosRow[]; liabilitas: PosRow[]; ekuitas: PosRow[]; total_aset: number; total_liabilitas: number; total_ekuitas: number; total_liabilitas_ekuitas: number; laba_tahun_berjalan: number; seimbang: boolean };
export type LRSection = { judul: string; baris?: { kode: string; nama: string; nilai: number }[]; total: number; subtotal?: boolean; utama?: boolean };
export type LabaRugi = { dari: string; sampai: string; format: string; sections: LRSection[]; laba_bersih: number };
export type ArusKas = {
  dari: string; sampai: string; laba_bersih: number;
  penyesuaian_nonkas: { kode: string; uraian: string; nilai: number }[];
  perubahan_modal_kerja: { kode: string; uraian: string; nilai: number }[];
  kas_operasi: number;
  investasi: { kode: string; uraian: string; nilai: number }[];
  kas_investasi: number;
  pendanaan: { kode: string; uraian: string; nilai: number }[];
  kas_pendanaan: number; kenaikan_kas: number; kas_awal: number; kas_akhir: number; cocok: boolean;
};
export type PerubahanEkuitas = { dari: string; sampai: string; baris: { uraian: string; modal: number; saldo_laba: number; pkl: number; total: number; akhir?: boolean }[]; cocok: boolean };
export type NeracaSaldo = {
  dari: string; sampai: string; seimbang: boolean;
  rows: { akun_id: number; kode: string; nama: string; awal_debit: number; awal_kredit: number; mutasi_debit: number; mutasi_kredit: number; akhir_debit: number; akhir_kredit: number }[];
  total: Record<string, number>;
};

/** Baris posisi keuangan + kolom pembanding (dicocokkan per kode akun). */
export function posisiRows(kini: Posisi, banding?: Posisi | null): StatementRow[] {
  const map = (list: PosRow[] | undefined) => new Map((list ?? []).map((r) => [r.kode, r.nilai]));
  const bA = map(banding?.aset);
  const bL = map(banding?.liabilitas);
  const bE = map(banding?.ekuitas);
  const sec = (list: PosRow[], b: Map<string, number>) => list.map((r) => ({ kode: r.kode, nama: r.nama, depth: r.depth, is_header: r.is_header, nilai: r.nilai, banding: b.get(r.kode) ?? 0 }));
  return [
    ...sec(kini.aset, bA),
    { nama: "TOTAL ASET", nilai: kini.total_aset, banding: banding?.total_aset ?? 0, subtotal: true, utama: true },
    ...sec(kini.liabilitas, bL),
    { nama: "TOTAL LIABILITAS", nilai: kini.total_liabilitas, banding: banding?.total_liabilitas ?? 0, subtotal: true },
    ...sec(kini.ekuitas, bE),
    { nama: "TOTAL EKUITAS", nilai: kini.total_ekuitas, banding: banding?.total_ekuitas ?? 0, subtotal: true },
    { nama: "TOTAL LIABILITAS DAN EKUITAS", nilai: kini.total_liabilitas_ekuitas, banding: banding?.total_liabilitas_ekuitas ?? 0, subtotal: true, utama: true },
  ];
}

export function labaRugiRows(kini: LabaRugi, banding?: LabaRugi | null): StatementRow[] {
  const out: StatementRow[] = [];
  kini.sections.forEach((s, i) => {
    const b = banding?.sections[i];
    const bMap = new Map((b?.baris ?? []).map((r) => [r.kode, r.nilai]));
    if (s.baris) {
      out.push({ nama: s.judul, nilai: s.total, banding: b?.total ?? null, is_header: true });
      for (const r of s.baris) out.push({ kode: r.kode, nama: r.nama, depth: 1, nilai: r.nilai, banding: bMap.get(r.kode) ?? 0 });
    } else out.push({ nama: s.judul, nilai: s.total, banding: b?.total ?? null, subtotal: s.subtotal, utama: s.utama });
  });
  return out;
}

export function arusKasRows(a: ArusKas): StatementRow[] {
  const items = (list: { kode: string; uraian: string; nilai: number }[]) => list.map((r) => ({ nama: r.uraian, depth: 1, nilai: r.nilai }));
  return [
    { nama: "ARUS KAS DARI AKTIVITAS OPERASI", nilai: 0, is_header: true },
    { nama: "Laba bersih periode berjalan", depth: 1, nilai: a.laba_bersih },
    { nama: "Penyesuaian pos non-kas", depth: 1, nilai: 0, is_header: true },
    ...items(a.penyesuaian_nonkas).map((r) => ({ ...r, depth: 2 })),
    { nama: "Perubahan modal kerja", depth: 1, nilai: 0, is_header: true },
    ...items(a.perubahan_modal_kerja).map((r) => ({ ...r, depth: 2 })),
    { nama: "Kas bersih dari aktivitas operasi", nilai: a.kas_operasi, subtotal: true },
    { nama: "ARUS KAS DARI AKTIVITAS INVESTASI", nilai: 0, is_header: true },
    ...items(a.investasi),
    { nama: "Kas bersih dari aktivitas investasi", nilai: a.kas_investasi, subtotal: true },
    { nama: "ARUS KAS DARI AKTIVITAS PENDANAAN", nilai: 0, is_header: true },
    ...items(a.pendanaan),
    { nama: "Kas bersih dari aktivitas pendanaan", nilai: a.kas_pendanaan, subtotal: true },
    { nama: "KENAIKAN (PENURUNAN) BERSIH KAS", nilai: a.kenaikan_kas, subtotal: true, utama: true },
    { nama: "Kas dan setara kas awal periode", nilai: a.kas_awal },
    { nama: "KAS DAN SETARA KAS AKHIR PERIODE", nilai: a.kas_akhir, subtotal: true, utama: true },
  ];
}

export const OPINI: Record<string, string> = {
  BELUM_DIAUDIT: "Belum diaudit",
  WTP: "Wajar Tanpa Pengecualian",
  WTP_PARAGRAF: "Wajar Tanpa Pengecualian dengan paragraf penjelasan",
  WDP: "Wajar Dengan Pengecualian",
  TW: "Tidak Wajar",
  TMP: "Tidak Menyatakan Pendapat",
};
