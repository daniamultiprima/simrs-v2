/**
 * PDF dokumen yang akan dibubuhi e-Meterai (dirender server — core/pdf-sederhana.js), sehingga isi yang
 * dimeteraikan selalu sama dengan data kuitansi/invoice di SIMRS. Ruang meterai disiapkan di atas nama
 * penandatangan (posisi default adapter: X 420, Y 120 pt; dapat diatur di konfigurasi integrasi).
 */
import { query, queryOne } from '../../db/pool.js';
import { NotFound } from '../../core/errors.js';
import { PdfSederhana } from '../../core/pdf-sederhana.js';
import { getAllSettings } from '../pengaturan/pengaturan.routes.js';

const SATUAN = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas'];

/** Terbilang bahasa Indonesia (bilangan bulat ≥ 0). */
export function terbilang(n) {
  const x = Math.floor(Math.abs(Number(n) || 0));
  if (x < 12) return SATUAN[x] || 'nol';
  if (x < 20) return `${terbilang(x - 10)} belas`;
  if (x < 100) return `${terbilang(Math.floor(x / 10))} puluh${x % 10 ? ` ${terbilang(x % 10)}` : ''}`;
  if (x < 200) return `seratus${x - 100 ? ` ${terbilang(x - 100)}` : ''}`;
  if (x < 1000) return `${terbilang(Math.floor(x / 100))} ratus${x % 100 ? ` ${terbilang(x % 100)}` : ''}`;
  if (x < 2000) return `seribu${x - 1000 ? ` ${terbilang(x - 1000)}` : ''}`;
  const skala = [[1e12, 'triliun'], [1e9, 'miliar'], [1e6, 'juta'], [1e3, 'ribu']];
  for (const [nilai, nama] of skala) {
    if (x >= nilai) {
      const sisa = x % nilai;
      return `${terbilang(Math.floor(x / nilai))} ${nama}${sisa ? ` ${terbilang(sisa)}` : ''}`;
    }
  }
  return String(x);
}

const rupiah = (v) => `Rp ${Math.round(Number(v) || 0).toLocaleString('id-ID')}`;
const tglId = (v) => {
  const s = String(v instanceof Date ? v.toISOString() : v).slice(0, 10);
  const [y, m, d] = s.split('-');
  return `${d}-${m}-${y}`;
};

async function kop() {
  const s = await getAllSettings();
  const rs = s.rumah_sakit ?? {};
  return { rs, kop: { nama: rs.nama || 'Rumah Sakit', alamat: [rs.alamat, rs.kota].filter(Boolean).join(', '), kontak: [rs.telepon && `Telp. ${rs.telepon}`, rs.email].filter(Boolean).join(' · ') } };
}

async function pdfKuitansi(d) {
  const b = await queryOne(
    `SELECT b.*, t.no_tagihan, u.nama AS kasir_nama, COALESCE(p.nama, pr.nama, r.nama_pembeli) AS pasien_nama, COALESCE(p.no_rm, pr.no_rm) AS no_rm
       FROM pembayaran b JOIN tagihan t ON t.id = b.tagihan_id JOIN pengguna u ON u.id = b.kasir_id
       LEFT JOIN kunjungan k ON k.id = t.kunjungan_id LEFT JOIN pasien p ON p.id = k.pasien_id
       LEFT JOIN resep r ON r.id = t.resep_id LEFT JOIN pasien pr ON pr.id = r.pasien_id
      WHERE b.id = ?`,
    [d.ref_id],
  );
  if (!b) throw NotFound('Kuitansi');
  const { rs, kop: k } = await kop();
  const pdf = new PdfSederhana({ kop: k, judul: 'KUITANSI', nomor: b.no_kwitansi, kaki: `Kuitansi ${b.no_kwitansi} — dokumen elektronik SIMRS`, info: { judul: `Kuitansi ${b.no_kwitansi}`, pembuat: rs.nama || 'SIMRS v2' } });
  pdf.kv([
    ['Telah terima dari', `${b.pasien_nama ?? '-'}${b.no_rm ? ` (No. RM ${b.no_rm})` : ''}`],
    ['Uang sejumlah', rupiah(b.jumlah)],
    ['Terbilang', `${terbilang(b.jumlah)} rupiah`.replace(/^./, (c) => c.toUpperCase())],
    ['Untuk pembayaran', `Tagihan pelayanan kesehatan No. ${b.no_tagihan}`],
    ['Cara bayar', `${b.metode}${b.referensi ? ` · ref ${b.referensi}` : ''}`],
    ['Tanggal', tglId(b.waktu)],
  ]);
  pdf.spasi(12);
  pdf.ttd({ kotaTanggal: `${rs.kota || ''}${rs.kota ? ', ' : ''}${tglId(b.waktu)}`, jabatan: 'Kasir,', nama: b.kasir_nama, tinggi: 70 });
  return pdf.selesai();
}

async function pdfInvoice(d) {
  const inv = await queryOne(
    `SELECT i.*, pj.nama AS penjamin_nama FROM invoice_penjamin i JOIN penjamin pj ON pj.id = i.penjamin_id WHERE i.id = ?`,
    [d.ref_id],
  );
  if (!inv) throw NotFound('Invoice');
  const items = await query(
    `SELECT t.no_tagihan, it.nominal, p.nama AS pasien_nama, p.no_rm FROM invoice_penjamin_item it JOIN tagihan t ON t.id = it.tagihan_id
       LEFT JOIN kunjungan k ON k.id = t.kunjungan_id LEFT JOIN alat_bantu_klaim ab ON ab.tagihan_id = t.id
       LEFT JOIN pasien p ON p.id = COALESCE(k.pasien_id, ab.pasien_id)
      WHERE it.invoice_id = ? ORDER BY it.id`,
    [d.ref_id],
  );
  const { rs, kop: k } = await kop();
  const pdf = new PdfSederhana({ kop: k, judul: 'INVOICE', nomor: inv.no_invoice, kaki: `Invoice ${inv.no_invoice} — dokumen elektronik SIMRS`, info: { judul: `Invoice ${inv.no_invoice}`, pembuat: rs.nama || 'SIMRS v2' } });
  pdf.kv([
    ['Kepada', inv.penjamin_nama],
    ['Periode', `${tglId(inv.periode_dari)} s.d. ${tglId(inv.periode_sampai)}`],
    ['Jatuh tempo', inv.jatuh_tempo ? tglId(inv.jatuh_tempo) : '-'],
    ['Jumlah tagihan', rupiah(inv.total)],
    ['Terbilang', `${terbilang(inv.total)} rupiah`.replace(/^./, (c) => c.toUpperCase())],
  ]);
  pdf.tabel({
    kolom: [{ judul: 'No', lebar: 0.5, rata: 'kanan' }, { judul: 'No. Tagihan', lebar: 2 }, { judul: 'Pasien', lebar: 3 }, { judul: 'Nominal', lebar: 1.6, rata: 'kanan' }],
    baris: [...items.map((it, i) => [i + 1, it.no_tagihan, `${it.pasien_nama ?? '-'}${it.no_rm ? ` (${it.no_rm})` : ''}`, rupiah(it.nominal)]), { tebal: true, sel: ['', 'TOTAL', '', rupiah(inv.total)] }],
  });
  pdf.ttd({ kotaTanggal: `${rs.kota || ''}${rs.kota ? ', ' : ''}${tglId(inv.dikirim_at ?? inv.created_at)}`, jabatan: 'Bagian Keuangan,', nama: null, tinggi: 70 });
  return pdf.selesai();
}

/** @param {{ jenis_dokumen:'KUITANSI'|'INVOICE_PENJAMIN', ref_id:number }} d */
export async function pdfDokumen(d) {
  return d.jenis_dokumen === 'INVOICE_PENJAMIN' ? pdfInvoice(d) : pdfKuitansi(d);
}
