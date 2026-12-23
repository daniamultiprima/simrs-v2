/**
 * DATA KELAHIRAN → AKTA KELAHIRAN DIGITAL (N2-11) — form pelengkap per bayi, dipasang di router /kia.
 *
 *   GET    /kia/kelahiran-akta?status=&q=&dari=&sampai=&page=   daftar kelahiran hidup + status akta & kiriman
 *   GET    /kia/kelahiran/:lid/akta                             form (prafill dari data ibu & kelahiran) + status
 *   PUT    /kia/kelahiran/:lid/akta                             simpan DRAF / SIAP (SIAP = lengkap → diantrekan)
 *   POST   /kia/kelahiran/:lid/akta/dokumen/:jenis              unggah SKL / BUKU_NIKAH / SURAT_KUASA (PDF/gambar ≤ 3 MB)
 *   GET    /kia/kelahiran/:lid/akta/dokumen/:jenis              lihat dokumen
 *   DELETE /kia/kelahiran/:lid/akta/dokumen/:jenis              hapus (selama belum terkirim)
 *   POST   /kia/kelahiran/:lid/akta/kirim                       antrekan & kirim fase KELAHIRAN sekarang
 *   POST   /kia/kelahiran/:lid/akta/sinkron                     GET Task akta → status & Nomor Transaksi (TRX-…)
 *
 * Playbook Data Kelahiran v1.0 masih SANDBOX → use case KELAHIRAN nonaktif bawaan (SATUSEHAT → Use Case
 * Program). Form tetap bisa diisi & dicetak; kiriman berjalan setelah use case diaktifkan.
 * Izin: baca rme.lihat / pelaporan.lihat; tulis rme.tulis; kirim/sinkron satusehat.kirim. Data pihak
 * (NIK ibu/ayah/pelapor/saksi) disamarkan pada daftar untuk pengguna tanpa rme.tulis.
 */
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { zs } from '../../core/standar/skema.js';
import { BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { makeUploader, storeFile, streamFile } from '../../core/files.js';
import { requireIntegrasi } from '../../core/integrasi.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { parseRange } from '../billing/billing.service.js';
import { fhirRequest } from '../satusehat/satusehat.client.js';
import { SAFE_ID_RE } from '../satusehat/fhir.util.js';
import { AGAMA_BAYI, HUBUNGAN_KELUARGA, LOKASI_PERSALINAN } from '../satusehat/builders/kelahiran.js';
import { antrekan, statusFase } from '../satusehat-usecase/usecase.service.js';

const DOKUMEN = { SKL: 'skl_lampiran_id', BUKU_NIKAH: 'buku_nikah_lampiran_id', SURAT_KUASA: 'surat_kuasa_lampiran_id' };
// Standar data: NIK struktur Dukcapil (pemisah dibuang), HP → E.164 (prafill pasien sudah E.164), KK 16 digit.
const NIK = zs.nik();
const pihakSchema = z
  .object({
    nik: NIK,
    nama: zx.optStr(150),
    tanggal_lahir: zx.optDate(),
    no_hp: zs.telepon(),
    email: z.preprocess((v) => (v === '' ? null : v), z.string().email('Email tidak valid').max(120).nullable().optional()),
  })
  .nullable()
  .optional();

const aktaSchema = z.object({
  status: z.enum(['DRAF', 'SIAP']),
  pihak: z.object({ ibu: pihakSchema, ayah: pihakSchema, pelapor: pihakSchema, saksi: z.array(pihakSchema).max(2).default([]) }),
  tanggal_lapor: z.preprocess((v) => (v === '' ? null : v), zx.datetimeLalu().nullable().optional()),
  no_kk: zs.noKk(),
  nama_kepala_keluarga: zx.optStr(150),
  hubungan_keluarga: z.preprocess((v) => (v === '' ? null : v), z.enum(Object.keys(HUBUNGAN_KELUARGA)).nullable().optional()),
  agama_bayi: z.preprocess((v) => (v === '' ? null : v), z.enum(Object.keys(AGAMA_BAYI)).nullable().optional()),
  lokasi_persalinan: z.enum(Object.keys(LOKASI_PERSALINAN)).default('RUMAH_SAKIT'),
  anak_ke: zx.optNum(z.number().int('Bilangan bulat').min(1, 'Minimal 1').max(20, 'Maksimal 20')),
  golongan_darah: z.preprocess((v) => (v === '' ? null : v), z.enum(['A', 'B', 'O', 'AB']).nullable().optional()),
  rhesus: z.preprocess((v) => (v === '' ? null : v), z.enum(['POS', 'NEG']).nullable().optional()),
  tanggal_perkawinan: zx.optDate(),
});

/** Kelengkapan & konsistensi (fungsi murni) — { field: pesan }. */
export function cekAkta(a, lahir) {
  const e = {};
  const isiPihak = (p) => p && (p.nik || p.nama || p.tanggal_lahir || p.no_hp || p.email);
  const pihakLengkap = (peran, label, wajib) => {
    const p = a.pihak?.[peran];
    if (!isiPihak(p)) {
      if (wajib) e[`pihak.${peran}.nik`] = `NIK ${label} wajib diisi`;
      return;
    }
    if (!p.nik) e[`pihak.${peran}.nik`] = `NIK ${label} wajib diisi`;
    if (!p.nama) e[`pihak.${peran}.nama`] = `Nama ${label} wajib diisi`;
  };
  if (a.rhesus && !a.golongan_darah) e.golongan_darah = 'Pilih golongan darah sebelum rhesus';
  if (a.tanggal_lapor && lahir?.waktu_lahir && a.tanggal_lapor < String(lahir.waktu_lahir).slice(0, 19)) e.tanggal_lapor = 'Tanggal lapor sebelum waktu lahir';
  if (a.tanggal_perkawinan && lahir?.waktu_lahir && a.tanggal_perkawinan > String(lahir.waktu_lahir).slice(0, 10)) e.tanggal_perkawinan = 'Tanggal perkawinan setelah kelahiran';
  (a.pihak?.saksi ?? []).forEach((s, i) => {
    if (isiPihak(s) && (!s.nik || !s.nama)) e[`pihak.saksi.${i}.nik`] = 'NIK & nama saksi wajib diisi';
  });
  if (a.status !== 'SIAP') return e;
  pihakLengkap('ibu', 'ibu', true);
  pihakLengkap('ayah', 'ayah', false);
  pihakLengkap('pelapor', 'pelapor', true);
  if (!(a.pihak?.saksi ?? []).some((s) => s?.nik && s?.nama)) e['pihak.saksi.0.nik'] = 'Minimal satu saksi ber-NIK';
  if (!a.tanggal_lapor) e.tanggal_lapor = 'Tanggal lapor kelahiran wajib diisi';
  const nikList = ['ibu', 'ayah', 'pelapor'].map((k) => a.pihak?.[k]?.nik).filter(Boolean);
  const nikSaksi = (a.pihak?.saksi ?? []).map((s) => s?.nik).filter(Boolean);
  if (a.pihak?.ibu?.nik && a.pihak?.ayah?.nik && a.pihak.ibu.nik === a.pihak.ayah.nik) e['pihak.ayah.nik'] = 'NIK ayah sama dengan NIK ibu';
  if (nikSaksi.some((n) => nikList.includes(n) && n !== a.pihak?.pelapor?.nik)) e['pihak.saksi.0.nik'] = 'Saksi tidak boleh ibu/ayah bayi';
  if (new Set(nikSaksi).size !== nikSaksi.length) e['pihak.saksi.1.nik'] = 'NIK kedua saksi sama';
  return e;
}

const SELECT = `
  SELECT kl.id, kl.kunjungan_id, kl.urutan, kl.jumlah_bayi, kl.waktu_lahir, kl.jenis_kelamin, kl.status_lahir, kl.berat_lahir_gram, kl.bayi_pasien_id,
         kl.ibu_pasien_id, pi.nama AS ibu_nama, pi.no_rm AS ibu_no_rm, pb.nama AS bayi_nama, pb.no_rm AS bayi_no_rm, pb.ihs_number AS bayi_ihs,
         k.no_registrasi, a.status AS akta_status, a.task_id, a.task_status, a.task_nomor_transaksi, a.updated_at AS akta_diubah,
         sa.status AS satusehat_status,
         (SELECT sr.resource_id FROM satusehat_resource sr WHERE sr.entitas = 'kelahiran_task' AND sr.entitas_id = kl.id LIMIT 1) AS task_resource_id, DATEDIFF(CURDATE(), DATE(kl.waktu_lahir)) AS umur_hari
    FROM kia_kelahiran kl
    JOIN pasien pi ON pi.id = kl.ibu_pasien_id
    JOIN kunjungan k ON k.id = kl.kunjungan_id
    LEFT JOIN pasien pb ON pb.id = kl.bayi_pasien_id
    LEFT JOIN kia_kelahiran_akta a ON a.kia_kelahiran_id = kl.id
    LEFT JOIN satusehat_antrian sa ON sa.kunjungan_id = kl.kunjungan_id AND sa.resource = 'KELAHIRAN'`;

/** Kelahiran + cek akses pasien ibu. */
async function ambilLahir(req, aksi = 'BACA') {
  const id = paramId(req, 'lid');
  const l = await queryOne('SELECT * FROM kia_kelahiran WHERE id = ?', [id]);
  if (!l) throw NotFound('Catatan kelahiran');
  await kunjunganAkses(req, l.kunjungan_id, 'BACA');
  if (aksi === 'TULIS') await assertAksesPasien(req.user, l.ibu_pasien_id, { req, aksi: 'TULIS', sumber: 'Data akta kelahiran' });
  return l;
}
const taskTerkirim = (lid) => queryOne("SELECT resource_id FROM satusehat_resource WHERE entitas = 'kelahiran_task' AND entitas_id = ? AND resource_type = 'Task'", [lid]);

export function pasangRuteAkta(router, { LIHAT, TULIS }) {
  const KIRIM = requirePermission('satusehat.kirim');

  router.get('/kelahiran-akta', LIHAT, async (req, res) => {
    const paging = parsePaging(req.query, { sortable: { waktu: 'kl.waktu_lahir' }, defaultSort: 'kl.waktu_lahir', defaultDir: 'DESC' });
    const where = ["kl.status_lahir = 'HIDUP'"];
    const params = [];
    const { dari, sampai } = parseRange(req.query.dari, req.query.sampai, { defaultDays: 60 });
    where.push('kl.waktu_lahir >= ? AND kl.waktu_lahir < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(dari, sampai);
    const st = String(req.query.status ?? '');
    if (st === 'BELUM') where.push('a.kia_kelahiran_id IS NULL');
    else if (['DRAF', 'SIAP'].includes(st)) {
      where.push('a.status = ?');
      params.push(st);
    } else if (st === 'TERKIRIM') where.push("EXISTS (SELECT 1 FROM satusehat_resource sr WHERE sr.entitas = 'kelahiran_task' AND sr.entitas_id = kl.id)");
    if (paging.search) {
      where.push('(pi.nama LIKE ? OR pi.no_rm LIKE ? OR pb.nama LIKE ? OR pb.no_rm LIKE ?)');
      params.push(likeParam(paging.search.toUpperCase()), likeParam(paging.search), likeParam(paging.search.toUpperCase()), likeParam(paging.search));
    }
    const w = `WHERE ${where.join(' AND ')}`;
    const [rows, count] = await Promise.all([
      query(`${SELECT} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
      queryOne(`SELECT COUNT(*) AS total FROM (${SELECT} ${w}) x`, params),
    ]);
    ok(res, rows, pageMeta(paging, count.total));
  });

  router.get('/kelahiran/:lid/akta', LIHAT, async (req, res) => {
    const l = await ambilLahir(req);
    const [row, a, ibu, ayah, kirim] = await Promise.all([
      queryOne(`${SELECT} WHERE kl.id = ?`, [l.id]),
      queryOne('SELECT * FROM kia_kelahiran_akta WHERE kia_kelahiran_id = ?', [l.id]),
      queryOne('SELECT nik, nama, tanggal_lahir, no_hp, email FROM pasien WHERE id = ?', [l.ibu_pasien_id]),
      queryOne("SELECT nik, nama, no_hp FROM pasien_kontak WHERE pasien_id = ? AND hubungan IN ('SUAMI','AYAH') ORDER BY hubungan = 'SUAMI' DESC, id LIMIT 1", [l.ibu_pasien_id]),
      taskTerkirim(l.id),
    ]);
    const dok = {};
    for (const [jenis, kol] of Object.entries(DOKUMEN)) {
      dok[jenis] = a?.[kol] ? await queryOne('SELECT id, nama_asli, mime, ukuran, created_at FROM lampiran WHERE id = ? AND deleted_at IS NULL', [a[kol]]) : null;
    }
    const prafill = {
      pihak: {
        ibu: ibu ? { nik: ibu.nik ?? null, nama: ibu.nama, tanggal_lahir: ibu.tanggal_lahir ? String(ibu.tanggal_lahir).slice(0, 10) : null, no_hp: ibu.no_hp ?? null, email: ibu.email ?? null } : null,
        ayah: ayah ? { nik: ayah.nik ?? null, nama: ayah.nama, tanggal_lahir: null, no_hp: ayah.no_hp ?? null, email: null } : null,
        pelapor: null,
        saksi: [],
      },
      lokasi_persalinan: 'RUMAH_SAKIT',
      anak_ke: null,
    };
    ok(res, {
      kelahiran: row,
      akta: a ? { ...a, pihak: typeof a.pihak === 'string' ? JSON.parse(a.pihak) : a.pihak } : null,
      prafill,
      dokumen: dok,
      terkunci: Boolean(kirim),
      satusehat: await statusFase(l.kunjungan_id, 'KELAHIRAN'),
      opsi: {
        agama: AGAMA_BAYI,
        hubungan_keluarga: HUBUNGAN_KELUARGA,
        lokasi_persalinan: Object.fromEntries(Object.entries(LOKASI_PERSALINAN).map(([k, v]) => [k, v[0]])),
      },
    });
  });

  router.put('/kelahiran/:lid/akta', TULIS, validate({ body: aktaSchema }), async (req, res) => {
    const l = await ambilLahir(req, 'TULIS');
    const b = req.body;
    if (l.status_lahir !== 'HIDUP') throw Conflict('Data akta hanya untuk bayi lahir hidup');
    if (b.status === 'SIAP' && !l.bayi_pasien_id) throw ValidationError({ status: 'Daftarkan bayi sebagai pasien terlebih dahulu' });
    const errors = cekAkta(b, l);
    const a0 = await queryOne('SELECT skl_lampiran_id FROM kia_kelahiran_akta WHERE kia_kelahiran_id = ?', [l.id]);
    if (b.status === 'SIAP' && !a0?.skl_lampiran_id) errors.skl = 'Unggah Surat Keterangan Lahir (SKL) sebelum menandai siap kirim';
    if (Object.keys(errors).length) throw ValidationError(errors);
    await transaction(async (conn) => {
      if (await queryOne("SELECT resource_id FROM satusehat_resource WHERE entitas = 'kelahiran_task' AND entitas_id = ? FOR UPDATE", [l.id], conn)) {
        throw Conflict('Permintaan akta sudah terkirim ke SATUSEHAT — data terkunci');
      }
      const proses = await queryOne("SELECT status FROM satusehat_antrian WHERE kunjungan_id = ? AND resource = 'KELAHIRAN' FOR UPDATE", [l.kunjungan_id], conn);
      if (proses?.status === 'PROSES') throw Conflict('Data kelahiran sedang dikirim ke SATUSEHAT — tunggu sebentar');
      const pihak = JSON.stringify({ ibu: b.pihak.ibu ?? null, ayah: b.pihak.ayah ?? null, pelapor: b.pihak.pelapor ?? null, saksi: (b.pihak.saksi ?? []).filter((s) => s && (s.nik || s.nama)) });
      const kol = ['status', 'pihak', 'tanggal_lapor', 'no_kk', 'nama_kepala_keluarga', 'hubungan_keluarga', 'agama_bayi', 'lokasi_persalinan', 'anak_ke', 'golongan_darah', 'rhesus', 'tanggal_perkawinan'];
      const nilai = kol.map((c) => (c === 'pihak' ? pihak : b[c] ?? null));
      await query(
        `INSERT INTO kia_kelahiran_akta (kia_kelahiran_id, ${kol.join(', ')}, created_by, updated_by) VALUES (?, ${kol.map(() => '?').join(', ')}, ?, ?)
         ON DUPLICATE KEY UPDATE ${kol.map((c) => `${c} = VALUES(${c})`).join(', ')}, updated_by = VALUES(updated_by)`,
        [l.id, ...nilai, req.user.id, req.user.id],
        conn,
      );
    });
    // Audit tanpa NIK lengkap (data pribadi).
    await audit(req, { aksi: 'UPDATE', entitas: 'kia_kelahiran_akta', entitasId: l.id, data: { status: b.status, saksi: (b.pihak.saksi ?? []).length, tanggal_lapor: b.tanggal_lapor ?? null } });
    if (b.status === 'SIAP') await antrekan(l.kunjungan_id, ['KELAHIRAN']);
    ok(res, { id: l.id, status: b.status });
  });

  const jenisDok = (req) => {
    const j = String(req.params.jenis ?? '').toUpperCase();
    if (!DOKUMEN[j]) throw NotFound('Jenis dokumen');
    return j;
  };

  router.post('/kelahiran/:lid/akta/dokumen/:jenis', TULIS, makeUploader(['image', 'pdf'], 3), async (req, res) => {
    const jenis = jenisDok(req);
    const l = await ambilLahir(req, 'TULIS');
    if (await taskTerkirim(l.id)) throw Conflict('Permintaan akta sudah terkirim — dokumen terkunci');
    const lamp = await storeFile({ file: req.file, entitas: 'kelahiran_akta', entitasId: l.id, keterangan: jenis, userId: req.user.id });
    await query(
      `INSERT INTO kia_kelahiran_akta (kia_kelahiran_id, pihak, ${DOKUMEN[jenis]}, created_by, updated_by) VALUES (?, '{}', ?, ?, ?)
       ON DUPLICATE KEY UPDATE ${DOKUMEN[jenis]} = VALUES(${DOKUMEN[jenis]}), updated_by = VALUES(updated_by)`,
      [l.id, lamp.id, req.user.id, req.user.id],
    );
    await audit(req, { aksi: 'UPLOAD', entitas: 'kia_kelahiran_akta', entitasId: l.id, data: { jenis, lampiran_id: lamp.id } });
    ok(res, lamp);
  });

  router.get('/kelahiran/:lid/akta/dokumen/:jenis', LIHAT, async (req, res) => {
    const jenis = jenisDok(req);
    const l = await ambilLahir(req);
    const a = await queryOne('SELECT * FROM kia_kelahiran_akta WHERE kia_kelahiran_id = ?', [l.id]);
    const row = a?.[DOKUMEN[jenis]] ? await queryOne('SELECT * FROM lampiran WHERE id = ? AND deleted_at IS NULL', [a[DOKUMEN[jenis]]]) : null;
    if (!row) throw NotFound('Dokumen');
    streamFile(res, row);
  });

  router.delete('/kelahiran/:lid/akta/dokumen/:jenis', TULIS, async (req, res) => {
    const jenis = jenisDok(req);
    const l = await ambilLahir(req, 'TULIS');
    if (await taskTerkirim(l.id)) throw Conflict('Permintaan akta sudah terkirim — dokumen terkunci');
    const a = await queryOne('SELECT * FROM kia_kelahiran_akta WHERE kia_kelahiran_id = ?', [l.id]);
    if (!a?.[DOKUMEN[jenis]]) throw NotFound('Dokumen');
    if (jenis === 'SKL' && a.status === 'SIAP') throw Conflict('SKL wajib untuk status siap kirim — ubah status ke draf dulu');
    await transaction(async (conn) => {
      await query(`UPDATE kia_kelahiran_akta SET ${DOKUMEN[jenis]} = NULL, updated_by = ? WHERE kia_kelahiran_id = ?`, [req.user.id, l.id], conn);
      await query('UPDATE lampiran SET deleted_at = NOW() WHERE id = ?', [a[DOKUMEN[jenis]]], conn);
    });
    await audit(req, { aksi: 'DELETE', entitas: 'kia_kelahiran_akta', entitasId: l.id, data: { jenis, lampiran_id: a[DOKUMEN[jenis]] } });
    ok(res, { ok: true });
  });

  router.post('/kelahiran/:lid/akta/kirim', KIRIM, async (req, res) => {
    const l = await ambilLahir(req);
    await requireIntegrasi('SATUSEHAT');
    const a = await queryOne('SELECT status FROM kia_kelahiran_akta WHERE kia_kelahiran_id = ?', [l.id]);
    if (a?.status !== 'SIAP') throw BadRequest('Lengkapi data akta & tandai SIAP terlebih dahulu');
    await antrekan(l.kunjungan_id, ['KELAHIRAN']);
    await audit(req, { aksi: 'SEND', entitas: 'kia_kelahiran_akta', entitasId: l.id });
    ok(res, { pesan: 'Data kelahiran diantrekan ke SATUSEHAT' });
  });

  router.post('/kelahiran/:lid/akta/sinkron', KIRIM, async (req, res) => {
    const l = await ambilLahir(req);
    const cfg = await requireIntegrasi('SATUSEHAT');
    const t = await taskTerkirim(l.id);
    if (!t) throw BadRequest('Permintaan akta (Task) belum terkirim ke SATUSEHAT');
    if (!SAFE_ID_RE.test(String(t.resource_id))) throw BadRequest('ID Task tidak valid');
    const task = await fhirRequest('GET', `/Task/${t.resource_id}`, undefined, { cfg, penggunaId: req.user.id });
    const nomor = (task?.identifier ?? []).find((x) => x?.system === 'http://sys-ids.kemkes.go.id/task/transaction-number')?.value ?? null;
    const ringkas = {
      status: task?.status ?? null,
      businessStatus: task?.businessStatus?.text ?? task?.businessStatus?.coding?.[0]?.display ?? null,
      statusReason: task?.statusReason?.text ?? task?.statusReason?.coding?.[0]?.display ?? null,
      lastModified: task?.lastModified ?? null,
      output: (task?.output ?? []).slice(0, 10).map((o) => ({ type: o?.type?.text ?? o?.type?.coding?.[0]?.display ?? null, value: o?.valueString ?? o?.valueReference?.reference ?? o?.valueCodeableConcept?.text ?? null })),
    };
    await query(
      'UPDATE kia_kelahiran_akta SET task_id = ?, task_status = ?, task_business_status = ?, task_nomor_transaksi = ?, task_respons = ?, task_sinkron_at = NOW() WHERE kia_kelahiran_id = ?',
      [String(t.resource_id), ringkas.status ? String(ringkas.status).slice(0, 30) : null, ringkas.businessStatus ? String(ringkas.businessStatus).slice(0, 255) : null, nomor ? String(nomor).slice(0, 80) : null, JSON.stringify(ringkas), l.id],
    );
    await audit(req, { aksi: 'SYNC', entitas: 'kia_kelahiran_akta', entitasId: l.id, data: { task_status: ringkas.status, nomor_transaksi: nomor } });
    ok(res, { task_id: String(t.resource_id), nomor_transaksi: nomor, ...ringkas });
  });
}
