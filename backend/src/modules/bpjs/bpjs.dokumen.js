/**
 * Salinan lokal dokumen BPJS yang diterbitkan dari SIMRS (SEP, rujukan keluar,
 * surat kontrol, SPRI, PRB, LPK, pengajuan SEP). Tujuannya:
 *  - bisa dicetak ulang & dicari tanpa memanggil BPJS,
 *  - bukti apa yang dikirim (payload) & diterima (respons),
 *  - tautan ke kunjungan & pasien.
 */
import { query, queryOne } from '../../db/pool.js';
import { emitEvent, onCommit } from '../../core/events.js';

/**
 * Simpan / perbarui dokumen. Jika nomor sudah ada → status DIUBAH + payload terbaru.
 * @param {{ jenis:string, nomor:string, kunjunganId?:number|null, pasienId?:number|null, noKartu?:string|null,
 *           tanggal?:string|null, payload?:any, respons?:any, userId?:number|null }} d
 */
export async function simpanDokumen(d, conn) {
  await query(
    `INSERT INTO bpjs_dokumen (jenis, nomor, kunjungan_id, pasien_id, no_kartu, tanggal, payload, respons, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE status = 'DIUBAH', payload = VALUES(payload), respons = VALUES(respons),
       kunjungan_id = COALESCE(VALUES(kunjungan_id), kunjungan_id), tanggal = COALESCE(VALUES(tanggal), tanggal)`,
    [d.jenis, String(d.nomor).slice(0, 40), d.kunjunganId ?? null, d.pasienId ?? null, d.noKartu ?? null, d.tanggal ?? null,
      d.payload === undefined ? null : JSON.stringify(d.payload), d.respons === undefined ? null : JSON.stringify(d.respons), d.userId ?? null],
    conn,
  );
  // Dokumen tindak lanjut (surat kontrol / SPRI / rujukan) bisa terbit SETELAH pasien pulang →
  // SATUSEHAT mengantrekan ulang fase TINDAK_LANJUT (lihat satusehat/module.js, event bpjs.dokumen).
  if (d.kunjunganId) onCommit(conn, () => emitEvent('bpjs.dokumen', { jenis: d.jenis, kunjunganId: d.kunjunganId }));
  return queryOne('SELECT * FROM bpjs_dokumen WHERE jenis = ? AND nomor = ?', [d.jenis, String(d.nomor).slice(0, 40)], conn);
}

export async function tandaiDihapus(jenis, nomor, conn) {
  await query("UPDATE bpjs_dokumen SET status = 'DIHAPUS' WHERE jenis = ? AND nomor = ?", [jenis, nomor], conn);
}

/** Cari kunjungan & pasien dari id kunjungan (untuk mengisi payload otomatis). */
export async function kunjunganUntukBpjs(kunjunganId, conn) {
  return queryOne(
    `SELECT k.*, p.no_rm, p.nama AS pasien_nama, p.no_hp, p.no_bpjs, p.nik, p.tanggal_lahir, p.jenis_kelamin, p.alamat,
            u.kode_bpjs AS poli_bpjs, u.nama AS unit_nama, u.jenis AS unit_jenis,
            n.kode_bpjs AS dpjp_bpjs, n.nama AS dokter_nama, kl.kode_bpjs AS kelas_bpjs, kh.kode_bpjs AS kelas_hak_bpjs,
            pj.jenis AS penjamin_jenis
       FROM kunjungan k
       JOIN pasien p ON p.id = k.pasien_id
       JOIN unit u ON u.id = k.unit_id
       JOIN penjamin pj ON pj.id = k.penjamin_id
       LEFT JOIN nakes n ON n.id = k.dokter_id
       LEFT JOIN kelas kl ON kl.id = k.kelas_id
       LEFT JOIN kelas kh ON kh.id = k.kelas_hak_id
      WHERE k.id = ?`,
    [kunjunganId],
    conn,
  );
}
