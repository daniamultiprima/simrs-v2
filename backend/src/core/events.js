/**
 * EVENT BUS INTERNAL — peristiwa pelayanan yang bisa "didengar" modul lain.
 *
 * Contoh: modul SATUSEHAT mendengar 'kunjungan.selesai' untuk mengirim data,
 * modul BPJS mendengar 'bed.berubah' untuk memperbarui Aplicares.
 *
 *   // di dalam transaksi (pengirim):
 *   onCommit(conn, () => emitEvent('kunjungan.selesai', { kunjunganId }));
 *   // di modul pendengar (mis. module.js):
 *   onEvent('kunjungan.selesai', async ({ kunjunganId }) => { ... });
 *
 * Event baru dikirim SETELAH transaksi berhasil commit → tidak ada integrasi
 * yang memproses data yang ternyata dibatalkan (rollback).
 * Error di pendengar dicatat dan tidak pernah menggagalkan pelayanan.
 *
 * DAFTAR EVENT STANDAR (payload):
 *   kunjungan.dibuat    { kunjunganId, jenis }
 *   kunjungan.dimulai   { kunjunganId }
 *   kunjungan.selesai   { kunjunganId, jenis }
 *   kunjungan.batal     { kunjunganId }
 *   pasien.dibuat       { pasienId }              (SATUSEHAT: cari IHS Number otomatis)
 *   pasien.diubah       { pasienId }              (NIK / data keluarga berubah)
 *   pasien.digabung     { pasienId, duplikatId, logId }  (data ganda digabung — modules/pasien-gabung)
 *   kunjungan.penjamin  { kunjunganId, tagihanId|null, riwayatId }  (penjamin/kelas/SEP diubah setelah daftar)
 *   stok.mutasi         { mutasiIds: number[] }   (setiap transaksi yang mengubah kartu stok → jurnal persediaan)
 *   bed.berubah         { unitIds: number[] }
 *   tagihan.final       { tagihanId }
 *   tagihan.item        { tagihanId, kunjunganId }   (item tagihan kunjungan berubah — billing.core recalc; monitoring biaya JKN)
 *   pembayaran.dibuat   { pembayaranId, tagihanId }
 *   pembayaran.batal    { pembayaranId, tagihanId }
 *   resep.diserahkan    { resepId, kunjunganId }
 *   penunjang.selesai   { orderId, kunjunganId, jenis }
 *   resep.retur         { resepId }               (retur obat dari pasien → pembalik HPP)
 *   stok.penerimaan     { penerimaanId }          (penerimaan obat/BMHP farmasi)
 *   klaim.status        { klaimId, kunjunganId, status, nominal }   (modul klaim JKN; status DRAFT…DIBAYAR)
 *   diagnosa.dibuat     { diagnosaId, kunjunganId, icd10Kode }      (surveilans: draf SITB/SIHA/W1)
 *   imunisasi.dicatat   { imunisasiId, pasienId }                    (imunisasi → SATUSEHAT Immunization/ASIK)
 *   bpjs.dokumen        { jenis, kunjunganId }   (SEP/surat kontrol/SPRI/rujukan disimpan — SATUSEHAT TINDAK_LANJUT susulan)
 *   — modul baru boleh menambah event sendiri, catat di sini, mis.:
 *   jadwal.berubah      { nakesId, unitId, tanggal, status }  (dokter cuti/tidak praktik — modul visite)
 *   kehadiran.berubah   { nakesId, unitId, tanggal, status }  (SEMUA perubahan kehadiran dokter — layar TV jadwal)
 *   jadwal.master       { id, aksi }                          (master jadwal praktik diubah — layar TV jadwal)
 *   resep.status        { resepId, depoId, status }           (status resep berubah — layar TV farmasi)
 *   display.berubah     { topik }                             (minta layar TV kamar|jadwal|farmasi|info|igd memuat ulang)
 *   logistik.penerimaan { penerimaanId } · gaji.diposting { periodeId } · klaim.status { klaimId, status }
 *   ttv.tersimpan       { ttvId, kunjunganId, skor, userId }  (TTV/observasi ICU disimpan → evaluasi NEWS2 & aktivasi RRT, modules/rrt)
 */
import { EventEmitter } from 'node:events';

const bus = new EventEmitter();
bus.setMaxListeners(50);

export function onEvent(name, handler) {
  bus.on(name, (payload) => {
    Promise.resolve()
      .then(() => handler(payload))
      .catch((err) => console.error(`[event ${name}] pendengar gagal:`, err.message));
  });
}

export function emitEvent(name, payload) {
  bus.emit(name, payload);
}

/**
 * Jalankan fn setelah transaksi `conn` commit. Jika conn bukan transaksi
 * (atau tidak ada), fn dijalankan pada tick berikutnya.
 */
export function onCommit(conn, fn) {
  if (conn && Array.isArray(conn.__afterCommit)) conn.__afterCommit.push(fn);
  else setImmediate(fn);
}
