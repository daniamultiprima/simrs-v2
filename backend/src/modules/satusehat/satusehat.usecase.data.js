/**
 * Pengumpul data use case program SATUSEHAT (paket B2) untuk satu kunjungan — hasilnya `data.useCase`
 * yang dibaca builder di builders/{smpk,kelahiran,gigi,mcu,program,registri}.js:
 *   aktif        sakelar use case (satusehat_usecase)
 *   rs           nama RS (Location tempat meninggal)
 *   smpk         SMPK kunjungan ini (+ baris penyebab, ibu bila bayi)
 *   kelahiran[]  peran IBU: catatan kelahiran pada kunjungan persalinan (+ form akta, dokumen base64)
 *   lahirBayi    peran BAYI: catatan kelahiran yang menautkan kunjungan bayi ini
 *   shk[]        kia_neonatal pasien bayi ini dengan kegiatan "shk"
 *   kebidanan    Catatan Kebidanan terakhir (G/P/A)
 *   odontogram   pemeriksaan odontogram FINAL
 *   mcu          peserta MCU SELESAI
 *   program      kasus SITB/SIHA terverifikasi + EpisodeOfCare TB pasien yang sudah ada
 *   registri[]   kasus registri KJSU TERVERIFIKASI dengan kunjungan indeks ini
 *   kiaLanjut    ANC/nifas/BBL (satusehat.kia-lanjut.data.js) untuk fase KIA_LANJUT
 *   sentLintas   resource kelahiran yang terkirim lewat kunjungan lain (anti-ganda ibu ↔ bayi)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { query, queryOne } from '../../db/pool.js';
import { env } from '../../config/env.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';
import { kunci } from './builders/fhir-dasar.js';
import { loadKiaLanjut } from './satusehat.kia-lanjut.data.js';

const json = (v) => {
  if (v == null) return null;
  if (typeof v === 'object') return v;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};
const orang = (ihs, nama, extra = {}) => ({ ihs: ihs ?? null, nama: nama ?? null, ...extra });
/** Batas ukuran lampiran akta yang ditanam base64 ke DocumentReference. */
export const MAKS_DOKUMEN_BYTE = 3 * 1024 * 1024;
const PRIVATE_DIR = path.resolve(env.UPLOAD_DIR, 'private');

/** Usia (tahun, desimal 2 digit; ≥ 1 tahun = tahun genap terlewati) pada waktu tertentu. */
export function usiaTahun(tanggalLahir, waktu) {
  const a = new Date(`${String(tanggalLahir).slice(0, 10)}T00:00:00Z`);
  const b = new Date(`${String(waktu).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || b < a) return null;
  let th = b.getUTCFullYear() - a.getUTCFullYear();
  if (b.getUTCMonth() < a.getUTCMonth() || (b.getUTCMonth() === a.getUTCMonth() && b.getUTCDate() < a.getUTCDate())) th -= 1;
  if (th >= 1) return th;
  return Math.round(((b - a) / 86_400_000 / 365.25) * 100) / 100;
}

async function bacaDokumen(lampiranId) {
  const l = await queryOne('SELECT id, nama_asli, path, mime, ukuran, created_at FROM lampiran WHERE id = ? AND deleted_at IS NULL', [lampiranId]);
  if (!l) return { galat: 'lampiran dokumen akta tidak ditemukan (unggah ulang)' };
  const full = path.resolve(PRIVATE_DIR, l.path);
  if (!full.startsWith(PRIVATE_DIR + path.sep)) return { galat: 'path lampiran tidak valid' };
  try {
    const buf = await fs.readFile(full);
    if (buf.length > MAKS_DOKUMEN_BYTE) return { galat: `dokumen "${l.nama_asli}" melebihi 3 MB` };
    return { data: buf.toString('base64'), mime: l.mime, nama: l.nama_asli, created_at: l.created_at };
  } catch {
    return { galat: `berkas fisik "${l.nama_asli}" tidak ditemukan (unggah ulang)` };
  }
}

const SELECT_LAHIR = `
  SELECT kl.*, n.ihs_id AS penolong_ihs, ${NAMA_NAKES_SQL('n')} AS penolong_nama, n.profesi AS penolong_profesi, n.spesialisasi AS penolong_spesialisasi,
         pb.ihs_number AS bayi_ihs, pb.nama AS bayi_nama,
         (SELECT sr.resource_id FROM satusehat_resource sr WHERE sr.entitas = 'kunjungan' AND sr.entitas_id = kl.bayi_kunjungan_id AND sr.resource_type = 'Encounter' LIMIT 1) AS bayi_encounter_id
    FROM kia_kelahiran kl
    LEFT JOIN nakes n ON n.id = kl.penolong_id
    LEFT JOIN pasien pb ON pb.id = kl.bayi_pasien_id`;
const bentukLahir = (r) => ({
  ...r,
  penolong: r.penolong_id ? orang(r.penolong_ihs, r.penolong_nama, { profesi: r.penolong_profesi, spesialisasi: r.penolong_spesialisasi }) : null,
  bayi: r.bayi_pasien_id ? { pasien_id: r.bayi_pasien_id, ihs: r.bayi_ihs, nama: r.bayi_nama, kunjungan_id: r.bayi_kunjungan_id, encounter_id: r.bayi_encounter_id } : null,
});

/** @param {{ id:number, pasien_id:number }} k kunjungan */
export async function loadUseCaseData(k) {
  const [aktifRows, smpk, lahirIbu, lahirBayi, shk, kebidanan, odonto, mcu, program, registri] = await Promise.all([
    query('SELECT kode, aktif FROM satusehat_usecase'),
    queryOne(
      `SELECT s.*, su.no_surat, p.tanggal_lahir, p.jenis_kelamin, p.ibu_pasien_id, pi.ihs_number AS ibu_ihs, pi.nama AS ibu_nama,
              d.ihs_id AS dokter_ihs, ${NAMA_NAKES_SQL('d')} AS dokter_nama, pj.ihs_id AS pemeriksa_ihs, ${NAMA_NAKES_SQL('pj')} AS pemeriksa_nama
         FROM smpk s JOIN surat su ON su.id = s.surat_id AND su.deleted_at IS NULL
         JOIN pasien p ON p.id = s.pasien_id LEFT JOIN pasien pi ON pi.id = p.ibu_pasien_id
         JOIN nakes d ON d.id = s.dokter_id LEFT JOIN nakes pj ON pj.id = s.pemeriksa_jenazah_id
        WHERE s.kunjungan_id = ? ORDER BY s.id DESC LIMIT 1`,
      [k.id],
    ),
    query(`${SELECT_LAHIR} WHERE kl.kunjungan_id = ? ORDER BY kl.urutan`, [k.id]),
    queryOne(`${SELECT_LAHIR} WHERE kl.bayi_kunjungan_id = ? LIMIT 1`, [k.id]),
    query(
      `SELECT n.id, n.tanggal FROM kia_neonatal n JOIN pasien p ON p.id = n.pasien_id
        WHERE n.kunjungan_id = ? AND n.pasien_id = ? AND JSON_CONTAINS(n.kegiatan, '"shk"') AND DATEDIFF(n.tanggal, p.tanggal_lahir) BETWEEN 0 AND 365`,
      [k.id, k.pasien_id],
    ),
    queryOne(
      `SELECT a.id, a.waktu, a.data, n.ihs_id AS penulis_ihs, ${NAMA_NAKES_SQL('n')} AS penulis_nama
         FROM asesmen a JOIN form_template ft ON ft.id = a.template_id LEFT JOIN nakes n ON n.id = a.petugas_id
        WHERE a.kunjungan_id = ? AND ft.kode = 'CATATAN_KEBIDANAN' AND a.deleted_at IS NULL ORDER BY a.waktu DESC, a.id DESC LIMIT 1`,
      [k.id],
    ),
    queryOne(
      `SELECT o.*, n.ihs_id AS dokter_ihs, ${NAMA_NAKES_SQL('n')} AS dokter_nama FROM odonto_pemeriksaan o LEFT JOIN nakes n ON n.id = o.dokter_id
        WHERE o.kunjungan_id = ? AND o.status = 'FINAL' ORDER BY o.id DESC LIMIT 1`,
      [k.id],
    ),
    queryOne(
      `SELECT m.id, m.no_mcu, m.data, m.kesimpulan, m.catatan_kesimpulan, m.saran, m.disimpulkan_at, n.ihs_id AS dokter_ihs, ${NAMA_NAKES_SQL('n')} AS dokter_nama
         FROM mcu_peserta m LEFT JOIN nakes n ON n.id = m.dokter_id WHERE m.kunjungan_id = ? AND m.status = 'SELESAI'`,
      [k.id],
    ),
    query(
      `SELECT s.id, s.program, s.icd10_kode, s.data, s.created_at FROM surveilans_kasus s
        WHERE s.kunjungan_id = ? AND s.program IN ('SITB','SIHA') AND s.status IN ('SIAP','PROSES','TERKIRIM','DILAPORKAN_MANUAL','GAGAL') ORDER BY s.id`,
      [k.id],
    ),
    query(
      `SELECT r.id, r.jenis, r.icd10_kode, r.diagnosa_id, r.tanggal_diagnosis, r.data, r.verifikasi_at, n.ihs_id AS verifikator_ihs,
              ${NAMA_NAKES_SQL('n')} AS verifikator_nama
         FROM registri_kjsu_kasus r LEFT JOIN pengguna pg ON pg.id = r.verifikator_id LEFT JOIN nakes n ON n.id = pg.nakes_id
        WHERE r.kunjungan_id = ? AND r.status = 'TERVERIFIKASI' ORDER BY r.id`,
      [k.id],
    ),
  ]);

  const aktif = Object.fromEntries(aktifRows.map((r) => [r.kode, Boolean(Number(r.aktif))]));
  const rs = await getSetting('rumah_sakit').catch(() => null);

  // Resource kelahiran yang sudah terkirim lewat kunjungan lain (kunjungan ibu ↔ kunjungan bayi).
  const idLahir = [...lahirIbu.map((l) => l.id), ...(lahirBayi ? [lahirBayi.id] : [])];
  const sentLintas = new Map();
  if (idLahir.length) {
    const rows = await query(
      `SELECT entitas, entitas_id, resource_type, resource_id FROM satusehat_resource
        WHERE entitas_id IN (?) AND (entitas LIKE 'kia\\_lahir\\_%' OR entitas LIKE 'kelahiran\\_%' OR entitas LIKE 'kia\\_neo\\_%' OR entitas LIKE 'kia\\_inc\\_%')`,
      [idLahir],
    );
    for (const r of rows) sentLintas.set(kunci(r.entitas, r.entitas_id, r.resource_type), r.resource_id);
  }

  // Form akta per kelahiran (+ dokumen base64 HANYA bila siap & DocumentReference belum terkirim).
  const kelahiran = [];
  for (const r of lahirIbu) {
    const l = bentukLahir(r);
    const a = await queryOne('SELECT * FROM kia_kelahiran_akta WHERE kia_kelahiran_id = ?', [l.id]);
    if (a) {
      const dokumen = {};
      if (a.status === 'SIAP') {
        for (const [kd, kol] of [['skl', 'skl_lampiran_id'], ['buku_nikah', 'buku_nikah_lampiran_id'], ['surat_kuasa', 'surat_kuasa_lampiran_id']]) {
          if (!a[kol] || sentLintas.has(kunci(`kelahiran_doc_${kd}`, l.id, 'DocumentReference'))) continue;
          dokumen[kd] = await bacaDokumen(a[kol]);
        }
      }
      l.akta = { ...a, pihak: json(a.pihak) ?? {}, dokumen };
    } else l.akta = null;
    kelahiran.push(l);
  }

  let episodeTb = null;
  if (program.some((p) => p.program === 'SITB')) {
    const e = await queryOne(
      `SELECT sr.resource_id FROM satusehat_resource sr JOIN surveilans_kasus s ON s.id = sr.entitas_id
        WHERE sr.entitas = 'sitb_episode' AND sr.resource_type = 'EpisodeOfCare' AND s.pasien_id = ? ORDER BY sr.id LIMIT 1`,
      [k.pasien_id],
    );
    episodeTb = e?.resource_id ?? null;
  }
  let odontogram = null;
  if (odonto) {
    const gigi = await query('SELECT gigi, kondisi, permukaan FROM odonto_gigi WHERE pemeriksaan_id = ? ORDER BY gigi', [odonto.id]);
    odontogram = { ...odonto, dokter: orang(odonto.dokter_ihs, odonto.dokter_nama), gigi: gigi.map((g) => ({ ...g, permukaan: json(g.permukaan) ?? {} })) };
  }
  let smpkData = null;
  if (smpk) {
    const penyebab = await query("SELECT * FROM smpk_penyebab WHERE smpk_id = ? ORDER BY FIELD(baris,'a','b','c','d','II'), urutan", [smpk.id]);
    smpkData = {
      ...smpk,
      eksternal: json(smpk.eksternal),
      janin: json(smpk.janin),
      perempuan: json(smpk.perempuan),
      lain: json(smpk.lain) ?? {},
      penyebab,
      usia_tahun: usiaTahun(smpk.tanggal_lahir, smpk.waktu_meninggal),
      dokter: orang(smpk.dokter_ihs, smpk.dokter_nama),
      pemeriksa: smpk.pemeriksa_jenazah_id ? orang(smpk.pemeriksa_ihs, smpk.pemeriksa_nama) : null,
      ibu: smpk.ibu_pasien_id ? orang(smpk.ibu_ihs, smpk.ibu_nama) : null,
    };
  }
  const jk = await queryOne('SELECT jenis_kelamin FROM pasien WHERE id = ?', [k.pasien_id]);
  // Fase KIA_LANJUT: ANC/nifas (migrasi 805) & bayi baru lahir (806).
  const kiaLanjut = await loadKiaLanjut(k);
  return {
    aktif,
    kiaLanjut,
    rs: rs ? { nama: rs.nama ?? null } : null,
    jenisKelamin: jk?.jenis_kelamin ?? null,
    smpk: smpkData,
    kelahiran,
    lahirBayi: lahirBayi ? bentukLahir(lahirBayi) : null,
    shk,
    kebidanan: kebidanan ? { id: kebidanan.id, waktu: kebidanan.waktu, data: json(kebidanan.data) ?? {}, penulis: orang(kebidanan.penulis_ihs, kebidanan.penulis_nama) } : null,
    odontogram,
    mcu: mcu ? { ...mcu, data: json(mcu.data) ?? {}, dokter: orang(mcu.dokter_ihs, mcu.dokter_nama) } : null,
    program: {
      tb: program.filter((p) => p.program === 'SITB').map((p) => ({ ...p, data: json(p.data) ?? {} })),
      hiv: program.filter((p) => p.program === 'SIHA').map((p) => ({ ...p, data: json(p.data) ?? {} })),
      episodeTb,
    },
    registri: registri.map((r) => ({ ...r, data: json(r.data) ?? {}, verifikator: orang(r.verifikator_ihs, r.verifikator_nama) })),
    sentLintas,
  };
}
