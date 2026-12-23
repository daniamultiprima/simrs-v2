/**
 * KELAHIRAN & REGISTRASI OTOMATIS BAYI BARU LAHIR (backlog P2-17) — dipasang di router /kia.
 *
 *   GET    /kia/kunjungan/:kid/kelahiran            daftar bayi yang lahir pada kunjungan persalinan ibu
 *   POST   /kia/kunjungan/:kid/kelahiran            catat kelahiran (+ daftarkan bayi, + kunjungan rawat gabung)
 *   PUT    /kia/kelahiran/:lid                      koreksi data kelahiran (sinkron ke pasien bayi & RL 3.7)
 *   DELETE /kia/kelahiran/:lid                      hanya bila bayi belum didaftarkan sebagai pasien
 *   POST   /kia/kelahiran/:lid/daftarkan-bayi       daftarkan bayi yang belum terdaftar
 *
 * ATURAN MPI BAYI (docs/STANDAR-DATA.md §2.3; SATUSEHAT Patient bayi):
 *   - Nama sementara "BY NY <NAMA IBU>"; kembar → "BY NY <NAMA IBU> (1)", "(2)", ... (angka & kurung
 *     diizinkan untuk nama sementara). Nama resmi diganti setelah akta lahir terbit (ubah data pasien).
 *   - Tanpa NIK sendiri; identifikasi lewat NIK ibu (kontak hubungan IBU) — dipakai SATUSEHAT
 *     (identifier nik-ibu, multipleBirthInteger = kelahiran_ke).
 *   - tanggal_lahir + jam_lahir dari waktu lahir; tempat lahir = kota RS; alamat, agama,
 *     kewarganegaraan & penjamin mengikuti ibu; pasien.ibu_pasien_id → ibu.
 * Kelahiran hidup/mati juga dicatat ke kia_neonatal (RL 3.7) agar tidak perlu input ganda.
 * Izin: rme.tulis pada kunjungan ibu (bidan/dokter yang menolong persalinan).
 */
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { emitEvent, onCommit } from '../../core/events.js';
import { nextNoRegistrasi } from '../../core/numbering.js';
import { formatDateTime } from '../../utils/date.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';
import { create as buatPasien } from '../pasien/pasien.service.js';
import { KEGIATAN_RL37 } from '../pelaporan/rl3-kegiatan.js';

export const CARA_LAHIR = { SPONTAN: 'Spontan (normal)', SPONTAN_PENYULIT: 'Spontan dengan penyulit', VAKUM: 'Ekstraksi vakum', FORSEP: 'Ekstraksi forsep', SC: 'Sectio caesarea' };
export const STATUS_LAHIR = { HIDUP: 'Lahir hidup', MATI_ANTEPARTUM: 'Lahir mati (antepartum)', MATI_INTRAPARTUM: 'Lahir mati (intrapartum)' };

/**
 * Nama sementara bayi baru lahir (fungsi murni — diuji).
 * "Ny. Siti Aminah" / "SITI AMINAH" → "BY NY SITI AMINAH"; kembar → "... (2)".
 */
export function namaBayi(namaIbu, urutan = 1, jumlah = 1) {
  const ibu = String(namaIbu ?? '')
    .normalize('NFC')
    .toUpperCase()
    .replace(/^(NY|NYONYA|IBU|BU)\.?\s+/u, '')
    .replace(/[^\p{L}\s.,'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const akhiran = Number(jumlah) > 1 ? ` (${Number(urutan)})` : '';
  return `BY NY ${ibu || 'TANPA NAMA'}`.slice(0, 150 - akhiran.length) + akhiran;
}

/** Pisahkan "YYYY-MM-DD HH:mm:ss" → { tanggal, jam }. */
export const pecahWaktu = (w) => ({ tanggal: String(w).slice(0, 10), jam: String(w).slice(11, 19) || '00:00:00' });

const apgar = () => zx.optNum(z.number().int('Bilangan bulat').min(0, 'Skor APGAR 0–10').max(10, 'Skor APGAR 0–10'));
const dasarSchema = {
  waktu_lahir: zx.datetimeLalu('Waktu lahir wajib diisi'),
  jenis_kelamin: z.enum(['L', 'P'], { error: 'Jenis kelamin bayi wajib dipilih' }),
  status_lahir: z.enum(Object.keys(STATUS_LAHIR)).default('HIDUP'),
  berat_lahir_gram: zx.optNum(z.number().int('Bilangan bulat').min(200, 'Berat lahir minimal 200 gram').max(7000, 'Berat lahir maksimal 7000 gram')),
  panjang_badan_cm: zx.optNum(z.number().min(20, 'Panjang badan 20–70 cm').max(70, 'Panjang badan 20–70 cm')),
  lingkar_kepala_cm: zx.optNum(z.number().min(20, 'Lingkar kepala 20–60 cm').max(60, 'Lingkar kepala 20–60 cm')),
  usia_gestasi_minggu: zx.optNum(z.number().int('Bilangan bulat').min(20, 'Usia gestasi minimal 20 minggu').max(45, 'Usia gestasi maksimal 45 minggu')),
  cara_lahir: z.enum(Object.keys(CARA_LAHIR)).default('SPONTAN'),
  penolong_id: zx.optId(),
  apgar_1: apgar(),
  apgar_5: apgar(),
  apgar_10: apgar(),
  imd: zx.bool().default(false),
  catatan: zx.optStr(500),
};
const cekHidup = (b, ctx) => {
  if (b.status_lahir === 'HIDUP') {
    if (!b.berat_lahir_gram) ctx.addIssue({ code: 'custom', path: ['berat_lahir_gram'], message: 'Berat lahir wajib diisi untuk bayi lahir hidup' });
    if (!b.usia_gestasi_minggu) ctx.addIssue({ code: 'custom', path: ['usia_gestasi_minggu'], message: 'Usia gestasi wajib diisi untuk bayi lahir hidup' });
  }
};
const buatSchema = z
  .object({
    ...dasarSchema,
    urutan: zx.optNum(z.number().int().min(1).max(9)),
    jumlah_bayi: zx.numOr(1, z.number().int().min(1, 'Minimal 1').max(9)),
    daftarkan_bayi: zx.bool().default(true),
    kunjungan_bayi: zx.bool().default(true),
  })
  .superRefine(cekHidup)
  .refine((b) => !b.urutan || b.urutan <= b.jumlah_bayi, { path: ['urutan'], message: 'Urutan melebihi jumlah bayi' });
const ubahSchema = z.object(dasarSchema).superRefine(cekHidup);

const KEGIATAN_IMD = KEGIATAN_RL37.includes('imd') ? ['imd'] : [];

/**
 * Daftarkan pasien bayi (+ kunjungan rawat gabung bila ibu sedang rawat inap) dan catatan RL 3.7.
 * Dipanggil di dalam transaksi. Mengembalikan id yang dibuat.
 */
async function daftarkanBayi(conn, lahir, ibuKunjungan, { kunjunganBayi }, user) {
  const ibu = await queryOne('SELECT * FROM pasien WHERE id = ? FOR UPDATE', [lahir.ibu_pasien_id], conn);
  if (!ibu) throw NotFound('Pasien ibu');
  const rs = await getSetting('rumah_sakit');
  const { tanggal, jam } = pecahWaktu(lahir.waktu_lahir);
  const jumlah = Number(lahir.jumlah_bayi ?? 1);
  const bayi = await buatPasien(
    {
      nama: namaBayi(ibu.nama, lahir.urutan, jumlah),
      jenis_kelamin: lahir.jenis_kelamin,
      tanggal_lahir: tanggal,
      jam_lahir: jam,
      tempat_lahir: rs?.kota || null,
      agama: ibu.agama ?? null,
      kewarganegaraan: ibu.kewarganegaraan ?? 'Indonesia',
      kewarganegaraan_kode: ibu.kewarganegaraan_kode ?? undefined,
      nama_ibu: ibu.nama,
      no_hp: ibu.no_hp ?? null,
      alamat: ibu.alamat ?? null,
      rt: ibu.rt ?? null,
      rw: ibu.rw ?? null,
      kelurahan_kode: ibu.kelurahan_kode ?? null,
      kode_pos: ibu.kode_pos ?? null,
      penjamin_id: ibuKunjungan.penjamin_id ?? ibu.penjamin_id ?? null,
      ibu_pasien_id: ibu.id,
      kelahiran_ke: jumlah > 1 ? Number(lahir.urutan) : null,
      catatan: `Lahir di RS ${formatDateTime(new Date(String(lahir.waktu_lahir).replace(' ', 'T'))).slice(0, 16)} dari ibu No. RM ${ibu.no_rm}`,
      kontak: [{ nama: ibu.nama, hubungan: 'IBU', nik: ibu.nik ?? null, no_hp: ibu.no_hp ?? null, alamat: ibu.alamat ?? null, is_penanggung: true }],
    },
    user.id,
    conn,
    { allowNoNik: true },
  );

  // Kunjungan bayi: rawat gabung di ruang ibu (tanpa TT sendiri) bila ibu sedang rawat inap.
  let kunjunganId = null;
  if (kunjunganBayi && ibuKunjungan.jenis === 'RI' && ['MENUNGGU', 'DILAYANI'].includes(ibuKunjungan.status)) {
    const noReg = await nextNoRegistrasi(conn, 'RI');
    const r = await query(
      `INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, kelas_id, kunjungan_asal_id, status, cara_masuk,
                              keluhan_utama, waktu_daftar, waktu_mulai, catatan, created_by)
       VALUES (?, ?, 'RI', ?, ?, ?, ?, ?, 'DILAYANI', 'LAHIR_DI_RS', ?, ?, ?, ?, ?)`,
      [noReg, bayi.id, ibuKunjungan.unit_id, ibuKunjungan.dokter_id ?? null, ibuKunjungan.penjamin_id, ibuKunjungan.kelas_id ?? null, ibuKunjungan.id,
        `Bayi baru lahir ${lahir.cara_lahir === 'SC' ? '(SC)' : ''}`.trim(), lahir.waktu_lahir, lahir.waktu_lahir, 'Rawat gabung bersama ibu', user.id],
      conn,
    );
    kunjunganId = r.insertId;
    onCommit(conn, () => emitEvent('kunjungan.dibuat', { kunjunganId, jenis: 'RI' }));
  }
  return { pasienId: bayi.id, noRm: bayi.no_rm, kunjunganId };
}

/** Catatan RL 3.7 (kia_neonatal) untuk kelahiran — di kunjungan bayi bila ada, selain itu kunjungan ibu. */
async function simpanNeonatal(conn, lahir, user) {
  const kunjunganId = lahir.bayi_kunjungan_id ?? lahir.kunjungan_id;
  const pasienId = lahir.bayi_kunjungan_id ? lahir.bayi_pasien_id : lahir.ibu_pasien_id;
  const kegiatan = JSON.stringify(lahir.imd ? KEGIATAN_IMD : []);
  const nilai = [String(lahir.waktu_lahir).slice(0, 10), lahir.status_lahir, lahir.usia_gestasi_minggu ?? null, lahir.berat_lahir_gram ?? null, kegiatan];
  if (lahir.kia_neonatal_id) {
    await query('UPDATE kia_neonatal SET tanggal = ?, status_lahir = ?, usia_gestasi_minggu = ?, berat_lahir_gram = ?, kegiatan = ?, updated_by = ? WHERE id = ?', [...nilai, user.id, lahir.kia_neonatal_id], conn);
    return lahir.kia_neonatal_id;
  }
  const r = await query(
    `INSERT INTO kia_neonatal (kunjungan_id, pasien_id, tanggal, status_lahir, usia_gestasi_minggu, berat_lahir_gram, kegiatan, catatan, created_by, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [kunjunganId, pasienId, ...nilai, `Dari catatan kelahiran (urutan ${lahir.urutan})`, user.id, user.id],
    conn,
  );
  return r.insertId;
}

const SELECT_LAHIR = `
  SELECT kl.*, pb.no_rm AS bayi_no_rm, pb.nama AS bayi_nama, kb.no_registrasi AS bayi_no_registrasi,
         TRIM(CONCAT_WS(' ', n.gelar_depan, n.nama, n.gelar_belakang)) AS penolong_nama
    FROM kia_kelahiran kl
    LEFT JOIN pasien pb ON pb.id = kl.bayi_pasien_id
    LEFT JOIN kunjungan kb ON kb.id = kl.bayi_kunjungan_id
    LEFT JOIN nakes n ON n.id = kl.penolong_id`;

/** Pasang rute kelahiran pada router KIA (param :kid sudah dijaga paramKunjungan()). */
export function pasangRuteKelahiran(router, { LIHAT, TULIS }) {
  router.get('/kunjungan/:kid/kelahiran', LIHAT, async (req, res) => {
    const kid = paramId(req, 'kid');
    await kunjunganAkses(req, kid, 'BACA');
    ok(res, { kelahiran: await query(`${SELECT_LAHIR} WHERE kl.kunjungan_id = ? ORDER BY kl.urutan`, [kid]), cara_lahir: CARA_LAHIR, status_lahir: STATUS_LAHIR });
  });

  router.post('/kunjungan/:kid/kelahiran', TULIS, validate({ body: buatSchema }), async (req, res) => {
    const kid = paramId(req, 'kid');
    const b = req.body;
    const out = await transaction(async (conn) => {
      const k = await kunjunganAkses(req, kid, 'TULIS', conn);
      const ibu = await queryOne('SELECT id, jenis_kelamin FROM pasien WHERE id = ?', [k.pasien_id], conn);
      if (ibu.jenis_kelamin !== 'P') throw ValidationError({ kunjungan_id: 'Catatan kelahiran hanya pada kunjungan pasien perempuan (ibu)' });
      if (String(b.waktu_lahir) < String(k.waktu_daftar).slice(0, 10)) throw ValidationError({ waktu_lahir: 'Waktu lahir sebelum tanggal kunjungan' });
      const ada = await query('SELECT urutan FROM kia_kelahiran WHERE kunjungan_id = ? FOR UPDATE', [kid], conn);
      const urutan = b.urutan ?? (ada.length ? Math.max(...ada.map((r) => Number(r.urutan))) + 1 : 1);
      if (ada.some((r) => Number(r.urutan) === urutan)) throw Conflict(`Bayi ke-${urutan} sudah dicatat pada kunjungan ini`);
      const jumlah = Math.max(b.jumlah_bayi, urutan);
      if (b.penolong_id && !(await queryOne('SELECT id FROM nakes WHERE id = ? AND aktif = 1', [b.penolong_id], conn))) throw ValidationError({ penolong_id: 'Penolong tidak ditemukan' });
      const r = await query(
        `INSERT INTO kia_kelahiran (kunjungan_id, ibu_pasien_id, urutan, jumlah_bayi, waktu_lahir, jenis_kelamin, status_lahir, berat_lahir_gram, panjang_badan_cm,
                                    lingkar_kepala_cm, usia_gestasi_minggu, cara_lahir, penolong_id, apgar_1, apgar_5, apgar_10, imd, catatan, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [kid, k.pasien_id, urutan, jumlah, b.waktu_lahir, b.jenis_kelamin, b.status_lahir, b.berat_lahir_gram ?? null, b.panjang_badan_cm ?? null,
          b.lingkar_kepala_cm ?? null, b.usia_gestasi_minggu ?? null, b.cara_lahir, b.penolong_id ?? null, b.apgar_1 ?? null, b.apgar_5 ?? null, b.apgar_10 ?? null,
          b.imd ? 1 : 0, b.catatan ?? null, req.user.id, req.user.id],
        conn,
      );
      // Saudara kembar yang sudah dicatat ikut diperbarui jumlah bayinya.
      if (jumlah > 1) await query('UPDATE kia_kelahiran SET jumlah_bayi = GREATEST(jumlah_bayi, ?) WHERE kunjungan_id = ?', [jumlah, kid], conn);
      const lahir = await queryOne('SELECT * FROM kia_kelahiran WHERE id = ?', [r.insertId], conn);
      let bayi = { pasienId: null, kunjunganId: null };
      if (b.status_lahir === 'HIDUP' && b.daftarkan_bayi) bayi = await daftarkanBayi(conn, lahir, k, { kunjunganBayi: b.kunjungan_bayi }, req.user);
      const neo = await simpanNeonatal(conn, { ...lahir, bayi_pasien_id: bayi.pasienId, bayi_kunjungan_id: bayi.kunjunganId }, req.user);
      await query('UPDATE kia_kelahiran SET bayi_pasien_id = ?, bayi_kunjungan_id = ?, kia_neonatal_id = ? WHERE id = ?', [bayi.pasienId, bayi.kunjunganId, neo, r.insertId], conn);
      return { id: r.insertId, bayi };
    });
    await audit(req, { aksi: 'CREATE', entitas: 'kia_kelahiran', entitasId: out.id, data: { ...b, bayi_pasien_id: out.bayi.pasienId, bayi_kunjungan_id: out.bayi.kunjunganId } });
    created(res, await queryOne(`${SELECT_LAHIR} WHERE kl.id = ?`, [out.id]));
  });

  /** Kelahiran + akses tulis kunjungan ibu. */
  async function kelahiranTulis(req, conn) {
    const id = paramId(req, 'lid');
    const lahir = await queryOne('SELECT * FROM kia_kelahiran WHERE id = ? FOR UPDATE', [id], conn);
    if (!lahir) throw NotFound('Catatan kelahiran');
    const k = await kunjunganAkses(req, lahir.kunjungan_id, 'TULIS', conn);
    return { lahir, k };
  }

  router.put('/kelahiran/:lid', TULIS, validate({ body: ubahSchema }), async (req, res) => {
    const b = req.body;
    const id = await transaction(async (conn) => {
      const { lahir } = await kelahiranTulis(req, conn);
      if (lahir.bayi_pasien_id && b.status_lahir !== 'HIDUP') throw Conflict('Bayi sudah terdaftar sebagai pasien — status lahir tidak dapat diubah menjadi lahir mati');
      const cols = ['waktu_lahir', 'jenis_kelamin', 'status_lahir', 'berat_lahir_gram', 'panjang_badan_cm', 'lingkar_kepala_cm', 'usia_gestasi_minggu', 'cara_lahir', 'penolong_id', 'apgar_1', 'apgar_5', 'apgar_10', 'imd', 'catatan'];
      await query(`UPDATE kia_kelahiran SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_by = ? WHERE id = ?`, [...cols.map((c) => (c === 'imd' ? (b.imd ? 1 : 0) : b[c] ?? null)), req.user.id, lahir.id], conn);
      if (lahir.bayi_pasien_id) {
        const { tanggal, jam } = pecahWaktu(b.waktu_lahir);
        await query('UPDATE pasien SET tanggal_lahir = ?, jam_lahir = ?, jenis_kelamin = ? WHERE id = ?', [tanggal, jam, b.jenis_kelamin, lahir.bayi_pasien_id], conn);
      }
      await simpanNeonatal(conn, { ...lahir, ...b }, req.user);
      return lahir.id;
    });
    await audit(req, { aksi: 'UPDATE', entitas: 'kia_kelahiran', entitasId: id, data: b });
    ok(res, await queryOne(`${SELECT_LAHIR} WHERE kl.id = ?`, [id]));
  });

  router.post('/kelahiran/:lid/daftarkan-bayi', TULIS, validate({ body: z.object({ kunjungan_bayi: zx.bool().default(true) }) }), async (req, res) => {
    const out = await transaction(async (conn) => {
      const { lahir, k } = await kelahiranTulis(req, conn);
      if (lahir.bayi_pasien_id) throw Conflict('Bayi sudah terdaftar sebagai pasien');
      if (lahir.status_lahir !== 'HIDUP') throw Conflict('Hanya bayi lahir hidup yang didaftarkan sebagai pasien');
      const bayi = await daftarkanBayi(conn, lahir, k, { kunjunganBayi: req.body.kunjungan_bayi }, req.user);
      // Catatan RL 3.7 pindah ke kunjungan bayi (bila dibuat) agar status hidup/mati bayi terbaca.
      if (bayi.kunjunganId && lahir.kia_neonatal_id) await query('UPDATE kia_neonatal SET kunjungan_id = ?, pasien_id = ? WHERE id = ?', [bayi.kunjunganId, bayi.pasienId, lahir.kia_neonatal_id], conn);
      await query('UPDATE kia_kelahiran SET bayi_pasien_id = ?, bayi_kunjungan_id = ? WHERE id = ?', [bayi.pasienId, bayi.kunjunganId, lahir.id], conn);
      return { id: lahir.id, bayi };
    });
    await audit(req, { aksi: 'CREATE', entitas: 'pasien_bayi', entitasId: out.bayi.pasienId, data: { kia_kelahiran_id: out.id, kunjungan_id: out.bayi.kunjunganId } });
    ok(res, await queryOne(`${SELECT_LAHIR} WHERE kl.id = ?`, [out.id]));
  });

  router.delete('/kelahiran/:lid', TULIS, async (req, res) => {
    const lama = await transaction(async (conn) => {
      const { lahir } = await kelahiranTulis(req, conn);
      if (lahir.bayi_pasien_id) throw Conflict('Bayi sudah terdaftar sebagai pasien — catatan kelahiran tidak dapat dihapus (koreksi datanya)');
      await query('DELETE FROM kia_kelahiran WHERE id = ?', [lahir.id], conn);
      if (lahir.kia_neonatal_id) await query('DELETE FROM kia_neonatal WHERE id = ?', [lahir.kia_neonatal_id], conn);
      return lahir;
    });
    await audit(req, { aksi: 'DELETE', entitas: 'kia_kelahiran', entitasId: lama.id, data: { data_lama: lama } });
    ok(res, { ok: true });
  });
}
