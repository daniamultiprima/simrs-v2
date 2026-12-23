/**
 * EKSPOR LAPORAN WAJIB TANPA API PUBLIK.
 *
 *  ASPAK  — Aplikasi Sarana, Prasarana & Alat Kesehatan (Permenkes 31/2018): data alat
 *           kesehatan per ruangan wajib dimutakhirkan RS. ASPAK tidak menyediakan API untuk
 *           SIMRS; SIMRS menyiapkan daftar alat dengan kolom isian ASPAK (nama alat, merek,
 *           tipe, no. seri, no. izin edar AKL/AKD, tahun perolehan, sumber, kondisi, ruangan,
 *           kalibrasi) untuk diinput/impor ke aspak.kemkes.go.id.
 *  SIPNAP — Sistem Pelaporan Narkotika & Psikotropika (Permenkes 3/2015 Ps. 45): instalasi
 *           farmasi RS wajib melaporkan pemasukan & penggunaan bulanan paling lambat tanggal
 *           10 bulan berikutnya. Kolom: kode, nama sediaan, satuan, stok awal, pemasukan,
 *           penggunaan/penyerahan, pemusnahan/rusak, stok akhir.
 * Kolom disusun mengikuti isian aplikasi; bila template unduhan aplikasi berubah,
 * sesuaikan urutan kolom di frontend (features/surveilans) — data sumbernya tetap sama.
 */
import { query } from '../../db/pool.js';
import { BadRequest } from '../../core/errors.js';

const KONDISI_ASPAK = { BAIK: 'Baik', RUSAK_RINGAN: 'Rusak Ringan', RUSAK_BERAT: 'Rusak Berat', DIPERBAIKI: 'Rusak Ringan' };

/** Daftar alat kesehatan aktif untuk pemutakhiran ASPAK. */
export async function eksporAspak() {
  const rows = await query(
    `SELECT a.kode, a.nama, a.merk, a.tipe, a.no_seri, a.no_izin_edar, a.kelas_risiko, a.tanggal_perolehan, a.sumber_perolehan,
            a.status, a.wajib_kalibrasi, u.nama AS ruangan,
            (SELECT MAX(k.tanggal) FROM alat_kalibrasi k WHERE k.alat_id = a.id) AS kalibrasi_terakhir
       FROM alat a LEFT JOIN unit u ON u.id = a.unit_id
      WHERE a.deleted_at IS NULL AND a.kategori = 'ALKES' AND a.status <> 'DIHAPUS'
      ORDER BY u.nama, a.nama`,
  );
  return rows.map((r) => ({
    ruangan: r.ruangan ?? '-',
    nama_alat: r.nama,
    merek: r.merk ?? '',
    tipe: r.tipe ?? '',
    no_seri: r.no_seri ?? '',
    no_izin_edar: r.no_izin_edar ?? '',
    kelas_risiko: r.kelas_risiko ?? '',
    tahun_perolehan: r.tanggal_perolehan ? String(r.tanggal_perolehan).slice(0, 4) : '',
    sumber: r.sumber_perolehan,
    kondisi: KONDISI_ASPAK[r.status] ?? r.status,
    wajib_kalibrasi: r.wajib_kalibrasi ? 'Ya' : 'Tidak',
    kalibrasi_terakhir: r.kalibrasi_terakhir ? String(r.kalibrasi_terakhir).slice(0, 10) : '',
    kode_inventaris: r.kode,
  }));
}

/**
 * Rekap SIPNAP satu bulan (YYYY-MM), tingkat RS (semua depo/gudang dijumlah — mutasi
 * antar-unit saling meniadakan sehingga TRANSFER tidak dihitung sebagai pemasukan).
 *   stok_awal  = stok sekarang − Σ mutasi sejak awal bulan
 *   stok_akhir = stok sekarang − Σ mutasi setelah akhir bulan
 */
export async function eksporSipnap(bulan) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(bulan))) throw BadRequest('Format bulan YYYY-MM');
  const [y, m] = bulan.split('-').map(Number);
  const awal = `${bulan}-01 00:00:00`;
  const akhirBulan = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const akhir = `${bulan}-${String(akhirBulan).padStart(2, '0')} 23:59:59`;
  const rows = await query(
    `SELECT b.id, b.kode, b.nama, b.satuan, b.golongan,
            COALESCE((SELECT SUM(s.qty) FROM stok s WHERE s.barang_id = b.id), 0) AS stok_kini,
            COALESCE((SELECT SUM(m.qty) FROM stok_mutasi m WHERE m.barang_id = b.id AND m.created_at >= ?), 0) AS mutasi_sejak_awal,
            COALESCE((SELECT SUM(m.qty) FROM stok_mutasi m WHERE m.barang_id = b.id AND m.created_at > ?), 0) AS mutasi_setelah_akhir,
            COALESCE((SELECT SUM(m.qty) FROM stok_mutasi m WHERE m.barang_id = b.id AND m.created_at BETWEEN ? AND ? AND m.jenis IN ('MASUK','RETUR') AND m.qty > 0), 0) AS pemasukan,
            COALESCE((SELECT -SUM(m.qty) FROM stok_mutasi m WHERE m.barang_id = b.id AND m.created_at BETWEEN ? AND ? AND m.jenis IN ('KELUAR','RETUR') AND m.qty < 0), 0) AS penggunaan,
            COALESCE((SELECT -SUM(m.qty) FROM stok_mutasi m WHERE m.barang_id = b.id AND m.created_at BETWEEN ? AND ? AND m.jenis = 'RUSAK_EXPIRED'), 0) AS pemusnahan,
            COALESCE((SELECT SUM(m.qty) FROM stok_mutasi m WHERE m.barang_id = b.id AND m.created_at BETWEEN ? AND ? AND m.jenis = 'PENYESUAIAN'), 0) AS penyesuaian
       FROM barang b
      WHERE b.golongan IN ('NARKOTIKA','PSIKOTROPIKA') AND b.deleted_at IS NULL
      ORDER BY b.golongan, b.nama`,
    [awal, akhir, awal, akhir, awal, akhir, awal, akhir, awal, akhir],
  );
  const n = (v) => Number(v ?? 0);
  return rows.map((r) => ({
    golongan: r.golongan === 'NARKOTIKA' ? 'Narkotika' : 'Psikotropika',
    kode: r.kode,
    nama: r.nama,
    satuan: r.satuan,
    stok_awal: n(r.stok_kini) - n(r.mutasi_sejak_awal),
    pemasukan: n(r.pemasukan),
    penggunaan: n(r.penggunaan),
    pemusnahan: n(r.pemusnahan),
    penyesuaian: n(r.penyesuaian),
    stok_akhir: n(r.stok_kini) - n(r.mutasi_setelah_akhir),
  }));
}
