/**
 * HAK MEMBUAT TOKEN VERIFIKASI (QR keaslian) — sama dengan hak MELIHAT/MENCETAK dokumennya.
 *
 * Token verifikasi bersifat publik (halaman /verifikasi/<token> tanpa login), jadi membuat
 * token = menerbitkan bukti keaslian dokumen. Karena itu pembuat token wajib:
 *   1. memiliki izin yang sama dengan endpoint lihat/cetak dokumen tersebut, dan
 *   2. lolos aturan akses data klinis (pembatasan unit, pasien rahasia/BTG, depo farmasi),
 *      yang juga tercatat di log akses RM (aksi CETAK).
 *
 * Jenis generik (ringkasan dari klien, mis. PERSETUJUAN/LAINNYA) hanya untuk penulis
 * dokumen klinis/administrasi — tidak bisa dipakai sembarang akun untuk "memalsukan" QR.
 */
import { queryOne } from '../../db/pool.js';
import { Forbidden } from '../../core/errors.js';
import { hasPermission } from '../../config/permissions.js';
import { assertAksesKunjungan, assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { assertDepoResep } from '../farmasi/akses-depo.js';

const punya = (user, izin) => izin.some((c) => hasPermission(user?.izin, c));
const PREFIX_PENUNJANG = { LAB: 'lab', RADIOLOGI: 'radiologi', PA: 'pa', MIKRO: 'mikro', ENDOSKOPI: 'endoskopi' };

async function aksesKunjungan(user, kunjunganId, req) {
  if (!kunjunganId) return;
  const k = await queryOne('SELECT id, pasien_id, unit_id FROM kunjungan WHERE id = ?', [kunjunganId]);
  if (k) await assertAksesKunjungan(user, k, { aksi: 'CETAK', req, sumber: 'Verifikasi dokumen' });
}

function wajib(user, izin, jenis) {
  if (!punya(user, izin)) throw Forbidden(`Anda tidak berhak menerbitkan QR verifikasi untuk dokumen ${jenis} ini`);
}

/**
 * Lempar 403 bila `user` tidak boleh melihat dokumen sumber (jenis + refId).
 * Dokumen yang tidak ada dibiarkan (createToken mengembalikan 404).
 */
export async function assertBolehBuatToken(user, jenis, refId, req) {
  switch (jenis) {
    case 'RESUME_MEDIS':
      wajib(user, ['rme.lihat'], 'resume medis');
      return aksesKunjungan(user, refId, req);
    case 'KUNJUNGAN':
      wajib(user, ['rme.lihat', 'pendaftaran.lihat'], 'bukti kunjungan');
      return aksesKunjungan(user, refId, req);
    case 'HASIL_LAB':
    case 'HASIL_RADIOLOGI': {
      const o = await queryOne('SELECT jenis, kunjungan_id FROM order_penunjang WHERE id = ?', [refId]);
      if (!o) return;
      const p = PREFIX_PENUNJANG[o.jenis];
      wajib(user, ['rme.lihat', ...(p ? ['lihat', 'order', 'proses', 'validasi'].map((a) => `${p}.${a}`) : [])], 'hasil penunjang');
      return aksesKunjungan(user, o.kunjungan_id, req);
    }
    case 'SURAT': {
      wajib(user, ['surat.lihat'], 'surat');
      const s = await queryOne('SELECT pasien_id FROM surat WHERE id = ?', [refId]);
      if (s) await assertAksesPasien(user, s.pasien_id, { aksi: 'CETAK', req, sumber: 'Verifikasi surat' });
      return;
    }
    case 'KWITANSI':
      // Sama dengan GET /billing/pembayaran/:id (kuitansi).
      return wajib(user, ['kasir.lihat'], 'kuitansi');
    case 'RINCIAN_TAGIHAN': {
      wajib(user, ['kasir.lihat', 'rme.lihat'], 'rincian tagihan');
      const t = await queryOne('SELECT kunjungan_id FROM tagihan WHERE id = ?', [refId]);
      return aksesKunjungan(user, t?.kunjungan_id, req);
    }
    case 'RESEP': {
      wajib(user, ['farmasi.lihat', 'farmasi.resep', 'farmasi.telaah', 'farmasi.serah', 'rme.lihat'], 'resep');
      await assertDepoResep(user, refId);
      const r = await queryOne('SELECT kunjungan_id FROM resep WHERE id = ?', [refId]);
      return aksesKunjungan(user, r?.kunjungan_id, req);
    }
    case 'MCU': {
      wajib(user, ['mcu.lihat', 'mcu.daftar', 'mcu.periksa', 'mcu.simpulkan', 'mcu.kelola'], 'MCU');
      const m = await queryOne('SELECT kunjungan_id FROM mcu_peserta WHERE id = ?', [refId]);
      return aksesKunjungan(user, m?.kunjungan_id, req);
    }
    default:
      // Jenis generik: ringkasan dari klien → hanya penulis dokumen klinis/administrasi.
      return wajib(user, ['rme.tulis', 'surat.tambah', 'consent.buat', 'pengaturan.ubah'], 'umum');
  }
}
