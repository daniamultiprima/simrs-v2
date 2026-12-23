/**
 * TTE RESUME MEDIS / RINGKASAN PULANG TERINTEGRASI ALUR PULANG (P1-02).
 *
 * Sebelumnya: cetak resume → simpan PDF → unggah di menu TTE → DPJP menandatangani.
 * Sekarang  : PDF resume dirender SERVER dari RME (berkas.generator.js#renderResume) →
 *             dokumen TTE dibuat otomatis untuk akun DPJP (pengguna.nakes_id = kunjungan.dokter_id)
 *             → DPJP menandatangani satu klik (passphrase) dari ruang kerja RME / halaman klaim /
 *             menu TTE → PDF bertanda tangan otomatis menjadi berkas klaim `resume_medis`.
 *
 * Penandatanganan memakai modules/tte (adapter BSrE / PSrE; passphrase tidak disimpan/dicatat).
 * Gerbang claim_final atas resume ber-TTE diatur di kelengkapan.js (gerbang_tte_resume).
 */
import { query, queryOne } from '../../db/pool.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import * as tte from '../tte/tte.service.js';
import { renderResume } from './berkas.generator.js';
import { resumeTte } from './kelengkapan.js';

const REF = 'klaim_resume';

/** Kunjungan + akun pengguna DPJP. */
async function konteks(kunjunganId) {
  const k = await queryOne(
    `SELECT k.id, k.jenis, k.status, k.no_registrasi, k.pasien_id, k.dokter_id, n.nama AS dokter_nama,
            (SELECT u.id FROM pengguna u WHERE u.nakes_id = k.dokter_id AND u.aktif = 1 ORDER BY u.id LIMIT 1) AS dpjp_pengguna_id
       FROM kunjungan k LEFT JOIN nakes n ON n.id = k.dokter_id WHERE k.id = ?`,
    [kunjunganId],
  );
  if (!k) throw NotFound('Kunjungan');
  return k;
}

export async function status(kunjunganId, user) {
  const k = await konteks(kunjunganId);
  const [doc, signer] = await Promise.all([
    resumeTte(kunjunganId),
    k.dpjp_pengguna_id ? queryOne('SELECT nik, aktif, status_psre FROM tte_penanda_tangan WHERE pengguna_id = ?', [k.dpjp_pengguna_id]) : null,
  ]);
  const resume = await queryOne(
    "SELECT a.id, a.waktu, a.updated_at FROM asesmen a JOIN form_template t ON t.id = a.template_id WHERE a.kunjungan_id = ? AND t.kode = 'RESUME_MEDIS' AND a.deleted_at IS NULL ORDER BY a.id DESC LIMIT 1",
    [kunjunganId],
  );
  return {
    kunjungan: { id: k.id, jenis: k.jenis, status: k.status, dokter_nama: k.dokter_nama },
    resume_ada: Boolean(resume),
    dpjp: { pengguna_id: k.dpjp_pengguna_id ?? null, terdaftar_tte: Boolean(signer?.nik && signer?.aktif), status_psre: signer?.status_psre ?? null },
    saya_dpjp: Boolean(user && k.dpjp_pengguna_id && Number(k.dpjp_pengguna_id) === Number(user.id)),
    dokumen: doc ? { id: doc.id, judul: doc.judul, status: doc.status, ditandatangani_at: doc.ditandatangani_at, provider: doc.provider } : null,
  };
}

/**
 * Render PDF resume terbaru & buat dokumen TTE untuk DPJP.
 * Dokumen lama yang belum ditandatangani dibatalkan (isi resume bisa sudah berubah);
 * dokumen yang sudah ditandatangani hanya bisa diganti dengan `ulang: true` (versi baru).
 */
export async function ajukan(kunjunganId, user, { ulang = false } = {}) {
  const k = await konteks(kunjunganId);
  if (k.status !== 'SELESAI') throw Conflict('Resume ditandatangani saat/sesudah pasien dipulangkan (kunjungan belum selesai)');
  if (!k.dokter_id) throw BadRequest('DPJP kunjungan belum diisi');
  if (!k.dpjp_pengguna_id) throw BadRequest(`DPJP (${k.dokter_nama ?? '-'}) belum memiliki akun pengguna yang ditautkan ke data nakes`);
  const resume = await queryOne(
    "SELECT a.id FROM asesmen a JOIN form_template t ON t.id = a.template_id WHERE a.kunjungan_id = ? AND t.kode = 'RESUME_MEDIS' AND a.deleted_at IS NULL LIMIT 1",
    [kunjunganId],
  );
  if (!resume) throw BadRequest('Resume medis / ringkasan pulang belum diisi di RME');
  const ada = await query(`SELECT id, status FROM tte_dokumen WHERE kunjungan_id = ? AND ref_tabel = ? AND status <> 'DIBATALKAN' ORDER BY id DESC`, [kunjunganId, REF]);
  if (ada.some((d) => d.status === 'DITANDATANGANI') && !ulang) throw Conflict('Resume sudah ditandatangani. Gunakan "Tanda tangani ulang" bila isi resume berubah.');
  if (ada.some((d) => d.status === 'PROSES')) throw Conflict('Resume sedang diproses penandatanganan');
  for (const d of ada.filter((x) => ['MENUNGGU', 'GAGAL'].includes(x.status))) await tte.batalkan(d.id, 'Diganti versi resume terbaru');
  const nama = (await queryOne('SELECT nama FROM pengguna WHERE id = ?', [k.dpjp_pengguna_id]))?.nama ?? k.dokter_nama;
  const r = await renderResume(kunjunganId, { ttd: { nama: k.dokter_nama ?? nama, keterangan: 'Ditandatangani secara elektronik menggunakan sertifikat elektronik (PSrE). Keaslian dapat diverifikasi di menu Tanda Tangan Elektronik.' } });
  return tte.unggah(
    {
      file: { buffer: r.pdf, mimetype: 'application/pdf', size: r.pdf.length, originalname: `resume_${k.no_registrasi}.pdf` },
      jenis: k.jenis === 'RI' ? 'RINGKASAN_PULANG' : 'RESUME_MEDIS',
      judul: r.judul,
      kunjungan_id: kunjunganId,
      penandatangan_id: k.dpjp_pengguna_id,
      ref_tabel: REF,
      ref_id: kunjunganId,
    },
    user,
  );
}

/**
 * Satu klik oleh DPJP: siapkan dokumen (bila belum ada) lalu tandatangani dengan passphrase.
 * @returns {Promise<object>} dokumen TTE
 */
export async function tandatangani(kunjunganId, passphrase, user, { ulang = false } = {}) {
  const k = await konteks(kunjunganId);
  if (!k.dpjp_pengguna_id || Number(k.dpjp_pengguna_id) !== Number(user.id)) throw Forbidden('Resume hanya dapat ditandatangani oleh DPJP kunjungan ini');
  // Yang ditandatangani adalah isi resume TERKINI: dokumen menunggu yang baru saja dirender (≤ 10 menit,
  // mis. passphrase salah lalu diulang) dipakai lagi; yang lebih lama dirender ulang (yang lama dibatalkan).
  const baru = ulang
    ? null
    : await queryOne(
        `SELECT id FROM tte_dokumen WHERE kunjungan_id = ? AND ref_tabel = ? AND status IN ('MENUNGGU','GAGAL') AND penandatangan_id = ? AND created_at > NOW() - INTERVAL 10 MINUTE ORDER BY id DESC LIMIT 1`,
        [kunjunganId, REF, user.id],
      );
  const doc = baru ?? (await ajukan(kunjunganId, user, { ulang }));
  return tte.tandaTangani(doc.id, passphrase, user);
}
