/**
 * PORSI PENJAMIN TAGIHAN MULTI-PENJAMIN (COB BERJENJANG) — N2-03.
 *
 * Kunjungan dengan urutan penjamin (kunjungan_penjamin_cob, diatur di kunjungan/kunjungan.cob.js)
 * dibagi tagihannya per penjamin saat FINALISASI (billing.finalkan) atau "Hitung ulang porsi" kasir:
 *   - batas tiap penjamin = plafon baris COB ∩ batas kontrak (eksklusi/hak kelas/plafon kontrak) ∩
 *     (dasar − selisih naik kelas JKN bila `kecuali_selisih_kelas`);
 *   - risk sharing asuransi (POJK 36/2025) dari kontrak penjamin → bagian pasien;
 *   - hasil disimpan di tagihan_porsi_penjamin dan tagihan.ditanggung = Σ porsi (invarian yang
 *     diperiksa modul akuntansi saat menyusun jurnal: satu baris Dr piutang & satu kartu piutang
 *     PENJAMIN per penjamin).
 * Kunjungan TANPA baris COB tidak tersentuh modul ini (perilaku satu penjamin tetap).
 *
 * SEMUA fungsi tulis WAJIB dipanggil di dalam transaksi dengan baris tagihan terkunci.
 */
import { query, queryOne } from '../../db/pool.js';
import { Conflict, NotFound } from '../../core/errors.js';
import { formatDate } from '../../utils/date.js';
import { bagiPorsi } from './cob.calc.js';
import { batasKontrakCob, itemsUntukKontrak } from '../kontrak/kontrak.service.js';

const rp = (n) => Math.round(Number(n ?? 0));

/** Urutan penjamin (COB) sebuah kunjungan — kosong = satu penjamin. */
export async function daftarCob(conn, kunjunganId) {
  if (!kunjunganId) return [];
  return query(
    `SELECT c.*, pj.nama AS penjamin_nama, pj.jenis AS penjamin_jenis, ks.no_kasus, ks.jenis AS kasus_jenis
       FROM kunjungan_penjamin_cob c JOIN penjamin pj ON pj.id = c.penjamin_id
       LEFT JOIN penjaminan_kasus ks ON ks.id = c.kasus_id
      WHERE c.kunjungan_id = ? ORDER BY c.urutan`,
    [kunjunganId],
    conn,
  );
}

/** Tagihan memakai multi-penjamin? (kunjungan punya baris COB). */
export async function tagihanMultiPenjamin(conn, tagihanId) {
  const r = await queryOne(
    'SELECT COUNT(*) AS n FROM tagihan t JOIN kunjungan_penjamin_cob c ON c.kunjungan_id = t.kunjungan_id WHERE t.id = ?',
    [tagihanId],
    conn,
  );
  return Number(r.n) > 0;
}

/**
 * Hitung pembagian porsi (tanpa menyimpan).
 * @returns {Promise<null | { hasil:object, blokir:string|null, peringatan:string[], kontrak:Map<number,object> }>}
 *   null = tagihan bukan multi-penjamin. `blokir` = alasan pembagian belum bisa diterapkan.
 */
export async function hitungPorsi(conn, tagihanId) {
  const t = await queryOne(
    `SELECT t.id, t.total, t.diskon, t.dibayar, t.kunjungan_id, k.pasien_id, k.waktu_daftar, k.jenis AS kunjungan_jenis
       FROM tagihan t JOIN kunjungan k ON k.id = t.kunjungan_id WHERE t.id = ?`,
    [tagihanId],
    conn,
  );
  if (!t) return null;
  const cob = await daftarCob(conn, t.kunjungan_id);
  if (!cob.length) return null;

  const peringatan = [];
  let blokir = null;
  const tanggal = String(t.waktu_daftar ?? formatDate()).slice(0, 10);

  // Selisih naik kelas JKN (disimpan modul klaim — menu Klaim → Naik kelas).
  let selisihKelas = null;
  if (cob.some((c) => c.kecuali_selisih_kelas)) {
    const kl = await queryOne('SELECT selisih_naik_kelas FROM klaim WHERE kunjungan_id = ?', [t.kunjungan_id], conn);
    selisihKelas = kl?.selisih_naik_kelas == null ? null : rp(kl.selisih_naik_kelas);
    if (selisihKelas == null) {
      blokir = 'Selisih naik kelas JKN belum dihitung/disimpan (menu Klaim → Naik kelas). Hitung selisih dahulu atau hapus tanda "tidak menanggung selisih naik kelas" pada urutan penjamin.';
    }
  }

  const items = await itemsUntukKontrak(conn, tagihanId);
  const kontrak = new Map();
  const penjamin = [];
  for (const c of cob) {
    const kb = await batasKontrakCob(conn, {
      penjaminId: c.penjamin_id,
      penjaminJenis: c.penjamin_jenis,
      pasienId: t.pasien_id,
      tanggal,
      jenisKunjungan: t.kunjungan_jenis,
      items,
      tagihanId,
    });
    if (kb) kontrak.set(Number(c.penjamin_id), kb);
    if (kb?.alasanNol) peringatan.push(`${c.penjamin_nama}: ${kb.alasanNol}`);
    penjamin.push({
      penjamin_id: c.penjamin_id,
      nama: c.penjamin_nama,
      jenis: c.penjamin_jenis,
      urutan: c.urutan,
      plafon: c.plafon == null ? null : Number(c.plafon),
      batasKontrak: kb && !kb.alasanNol ? kb.batas : null,
      alasanNol: kb?.alasanNol ?? null,
      kecualiSelisih: c.kecuali_selisih_kelas ? selisihKelas ?? 0 : null,
      riskSharing: kb?.riskSharing ?? null,
    });
  }
  const hasil = bagiPorsi({ total: rp(t.total), diskon: rp(t.diskon), penjamin });
  for (const p of hasil.porsi) {
    const c = cob.find((x) => Number(x.penjamin_id) === p.penjamin_id);
    p.cob_id = c.id;
    p.no_jaminan = c.no_jaminan ?? null;
    p.kasus = c.no_kasus ?? null;
    const kb = kontrak.get(p.penjamin_id);
    p.kontrak = kb ? { id: kb.kontrak.id, no_kontrak: kb.kontrak.no_kontrak, nama: kb.kontrak.nama, risk_sharing: kb.riskSharing } : null;
  }
  if (hasil.sisa_tak_dijamin > 0) peringatan.push(`Sisa Rp ${hasil.sisa_tak_dijamin.toLocaleString('id-ID')} melebihi batas semua penjamin → menjadi bagian pasien.`);
  return { hasil, blokir, peringatan, kontrak, dibayar: rp(t.dibayar) };
}

/**
 * Terapkan pembagian porsi ke tagihan: tagihan.ditanggung = Σ porsi; rincian per penjamin disimpan.
 * Dipanggil di DALAM transaksi finalisasi / hitung ulang (baris tagihan sudah dikunci).
 * @returns {Promise<null | object>} hasil bagiPorsi, null bila bukan multi-penjamin
 */
export async function terapkanPorsi(conn, tagihanId, userId) {
  const h = await hitungPorsi(conn, tagihanId);
  if (!h) return null;
  if (h.blokir) throw Conflict(h.blokir);
  const { hasil } = h;
  if (hasil.bagian_pasien < h.dibayar) {
    throw Conflict('Bagian pasien menurut pembagian multi-penjamin lebih kecil dari yang sudah dibayar. Batalkan pembayaran terlebih dahulu.');
  }
  await query('UPDATE tagihan SET ditanggung = ?, penyesuaian_manual = 0, kontrak_dilewati_alasan = NULL WHERE id = ?', [hasil.ditanggung, tagihanId], conn);
  // Pemakaian plafon tahunan kontrak dicatat per porsi (tagihan_porsi_penjamin.kontrak_id) —
  // hasil kontrak satu-penjamin lama (bila ada) dihapus agar tidak terhitung dua kali.
  await query('DELETE FROM tagihan_kontrak WHERE tagihan_id = ?', [tagihanId], conn);
  await query('DELETE FROM tagihan_porsi_penjamin WHERE tagihan_id = ?', [tagihanId], conn);
  for (const p of hasil.porsi) {
    const kb = h.kontrak.get(p.penjamin_id);
    await query(
      `INSERT INTO tagihan_porsi_penjamin (tagihan_id, urutan, penjamin_id, cob_id, kontrak_id, tahun, nominal, risk_sharing, rincian, dihitung_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [tagihanId, p.urutan, p.penjamin_id, p.cob_id, kb?.kontrak.id ?? null, kb?.tahun ?? null, p.nominal, p.risk_sharing,
        JSON.stringify({ batas: p.batas, keterangan: p.keterangan, no_jaminan: p.no_jaminan, kasus: p.kasus, kontrak: p.kontrak, rincian_kontrak: kb?.rincian ?? null }), userId ?? null],
      conn,
    );
  }
  return hasil;
}

/** Hapus pembagian porsi (mis. urutan penjamin diubah / dihapus saat tagihan TERBUKA). */
export async function hapusPorsi(conn, tagihanId) {
  const r = await query('DELETE FROM tagihan_porsi_penjamin WHERE tagihan_id = ?', [tagihanId], conn);
  return r.affectedRows;
}

/** Porsi tersimpan + status invoice per penjamin (untuk detail tagihan / cetak rincian). */
export async function porsiTersimpan(tagihanId, conn) {
  const rows = await query(
    `SELECT tp.id, tp.urutan, tp.penjamin_id, pj.nama AS penjamin_nama, pj.jenis AS penjamin_jenis, tp.nominal, tp.risk_sharing,
            tp.kontrak_id, tp.rincian, tp.dihitung_at,
            (SELECT i.no_invoice FROM invoice_penjamin_item it JOIN invoice_penjamin i ON i.id = it.invoice_id
              WHERE it.tagihan_id = tp.tagihan_id AND it.penjamin_id = tp.penjamin_id LIMIT 1) AS no_invoice
       FROM tagihan_porsi_penjamin tp JOIN penjamin pj ON pj.id = tp.penjamin_id
      WHERE tp.tagihan_id = ? ORDER BY tp.urutan`,
    [tagihanId],
    conn,
  );
  return rows.map((r) => ({ ...r, nominal: rp(r.nominal), risk_sharing: rp(r.risk_sharing), rincian: typeof r.rincian === 'string' ? JSON.parse(r.rincian) : r.rincian }));
}

/** Simulasi untuk layar kasir: urutan penjamin, hasil hitung, porsi tersimpan. */
export async function simulasiUntukKasir(tagihanId) {
  const t = await queryOne('SELECT id, kunjungan_id, status FROM tagihan WHERE id = ?', [tagihanId]);
  if (!t) throw NotFound('Tagihan');
  const cob = await daftarCob(undefined, t.kunjungan_id);
  if (!cob.length) return { multi_penjamin: false, urutan: [], simulasi: null, tersimpan: [] };
  const h = await hitungPorsi(undefined, tagihanId);
  return {
    multi_penjamin: true,
    urutan: cob,
    simulasi: h ? { ...h.hasil, blokir: h.blokir, peringatan: h.peringatan } : null,
    tersimpan: await porsiTersimpan(tagihanId),
  };
}
