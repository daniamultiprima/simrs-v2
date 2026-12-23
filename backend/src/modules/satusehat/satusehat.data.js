/**
 * Pengumpul data satu kunjungan untuk dikirim ke SATUSEHAT.
 * Hasilnya objek polos yang dikonsumsi bundle.builder.js.
 */
import { query, queryOne } from '../../db/pool.js';
import { NotFound } from '../../core/errors.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';
import { loadKlinisData } from './satusehat.klinis.data.js';
import { alergiSatusehat } from '../alergi/alergi.service.js';
import { klasifikasiIdentitas } from './builders/identitas.js';
import { loadKlinisLanjut } from './satusehat.klinis-lanjut.data.js';
import { loadUseCaseData } from './satusehat.usecase.data.js';

const nakes = (alias) => `${NAMA_NAKES_SQL(alias)}`;


export async function loadKunjunganData(kunjunganId) {
  const k = await queryOne(
    `SELECT k.id, k.no_registrasi, k.jenis, k.status, k.waktu_daftar, k.waktu_mulai, k.waktu_selesai, k.cara_masuk, k.cara_pulang, k.keadaan_pulang, k.catatan,
            k.unit_id, k.tempat_tidur_id, k.pasien_id,
            p.ihs_number AS pasien_ihs, p.nama AS pasien_nama, p.alergi, p.nik AS pasien_nik,
            p.kewarganegaraan, p.jenis_identitas_lain, TIMESTAMPDIFF(DAY, p.tanggal_lahir, CURDATE()) AS umur_hari,
            EXISTS (SELECT 1 FROM pasien_kontak pk WHERE pk.pasien_id = p.id AND pk.hubungan = 'IBU' AND pk.nik REGEXP '^[0-9]{16}$') AS ada_nik_ibu,
            n.id AS dokter_id, n.ihs_id AS dokter_ihs, ${nakes('n')} AS dokter_nama,
            u.nama AS unit_nama,
            (SELECT MIN(t.waktu) FROM triase t WHERE t.kunjungan_id = k.id) AS waktu_triase
       FROM kunjungan k
       JOIN pasien p ON p.id = k.pasien_id
       JOIN unit u ON u.id = k.unit_id
       LEFT JOIN nakes n ON n.id = k.dokter_id
      WHERE k.id = ?`,
    [kunjunganId],
  );
  if (!k) throw NotFound('Kunjungan');
  // Telekonsultasi: kelas Encounter mengikuti pengaturan telekonsultasi (bawaan AMB — lihat bundle.builder kelasEncounter).
  if (k.cara_masuk === 'TELEKONSULTASI') k.kelas_encounter_tele = (await getSetting('telekonsultasi'))?.kelas_encounter_satusehat ?? 'AMB';

  // Lokasi: rawat inap → riwayat kamar (per segmen bed, beserta kelas); lainnya → unit.
  let locations = [];
  if (k.jenis === 'RI') {
    const segs = await query(
      `SELECT COALESCE(slk.location_id, slu.location_id) AS id, km.nama, kb.masuk_at, kb.keluar_at,
              kl.kode AS kelas_kode, kl.nama AS kelas_nama, kl.kode_bpjs AS kelas_bpjs
         FROM kunjungan_bed kb
         JOIN tempat_tidur tt ON tt.id = kb.tempat_tidur_id JOIN kamar km ON km.id = tt.kamar_id
         JOIN kelas kl ON kl.id = kb.kelas_id
         LEFT JOIN satusehat_location slk ON slk.kamar_id = km.id
         LEFT JOIN satusehat_location slu ON slu.unit_id = km.unit_id
        WHERE kb.kunjungan_id = ? ORDER BY kb.masuk_at, kb.id`,
      [k.id],
    );
    locations = segs.map((s) => ({ id: s.id, nama: s.nama, masuk_at: s.masuk_at, keluar_at: s.keluar_at, kelas: { kode: s.kelas_kode, nama: s.kelas_nama, kode_bpjs: s.kelas_bpjs } }));
  }
  const unitLoc = await queryOne('SELECT location_id AS id, nama FROM satusehat_location WHERE unit_id = ?', [k.unit_id]);
  const location = locations.filter((l) => l.id).at(-1) ?? unitLoc ?? null;

  const [diagnosa, ttv, prosedur, orderRows, itemRows, hasilRows, resepRows, resepItems, resume] = await Promise.all([
    query(
      `SELECT d.id, d.icd10_kode AS kode, i.nama, d.tipe, d.created_at FROM diagnosa d JOIN icd10 i ON i.kode = d.icd10_kode WHERE d.kunjungan_id = ? ORDER BY d.id`,
      [k.id],
    ),
    query(
      `SELECT t.id, t.waktu, t.sistolik, t.diastolik, t.nadi, t.respirasi, t.suhu, t.spo2, t.berat_badan, t.tinggi_badan,
              n.ihs_id AS petugas_ihs, ${nakes('n')} AS petugas_nama
         FROM tanda_vital t LEFT JOIN nakes n ON n.id = t.petugas_id WHERE t.kunjungan_id = ? AND t.deleted_at IS NULL ORDER BY t.waktu`,
      [k.id],
    ),
    query(
      `SELECT pr.id, pr.icd9_kode AS kode, i.nama, pr.waktu, n.ihs_id AS dokter_ihs, ${nakes('n')} AS dokter_nama
         FROM prosedur pr JOIN icd9cm i ON i.kode = pr.icd9_kode LEFT JOIN nakes n ON n.id = pr.dokter_id WHERE pr.kunjungan_id = ? ORDER BY pr.id`,
      [k.id],
    ),
    query(
      `SELECT o.id, o.no_order, o.jenis, o.prioritas, o.diagnosa_klinis, o.waktu_order, o.waktu_sampel, o.waktu_selesai,
              d.ihs_id AS dokter_ihs, ${nakes('d')} AS dokter_nama, v.ihs_id AS validator_ihs, ${nakes('v')} AS validator_nama
         FROM order_penunjang o LEFT JOIN nakes d ON d.id = o.dokter_pengirim_id LEFT JOIN nakes v ON v.id = o.validator_id
        WHERE o.kunjungan_id = ? AND o.status = 'SELESAI' ORDER BY o.id`,
      [k.id],
    ),
    query(
      `SELECT it.id, it.order_id, it.hasil_teks, it.kesan, it.acsn, l.nama AS layanan_nama, l.loinc,
              (SELECT ip.imagingstudy_id FROM imaging_pantau ip WHERE ip.order_item_id = it.id AND ip.is_status = 'DITERIMA') AS imagingstudy_id
         FROM order_penunjang_item it JOIN order_penunjang o ON o.id = it.order_id JOIN layanan l ON l.id = it.layanan_id
        WHERE o.kunjungan_id = ? AND o.status = 'SELESAI' AND it.status <> 'BATAL' ORDER BY it.id`,
      [k.id],
    ),
    query(
      `SELECT h.id, h.order_item_id, h.nilai, h.satuan, h.nilai_rujukan, h.flag, lp.nama AS parameter_nama, lp.loinc, lp.tipe_hasil,
              lp.rujukan_min, lp.rujukan_max, lp.kritis_min, lp.kritis_max
         FROM hasil_lab h JOIN lab_parameter lp ON lp.id = h.parameter_id
         JOIN order_penunjang_item it ON it.id = h.order_item_id JOIN order_penunjang o ON o.id = it.order_id
        WHERE o.kunjungan_id = ? AND o.status = 'SELESAI' ORDER BY lp.urutan, h.id`,
      [k.id],
    ),
    query(
      `SELECT r.id, r.no_resep, r.jenis, r.waktu_resep, r.waktu_siap, r.waktu_serah,
              d.ihs_id AS dokter_ihs, ${nakes('d')} AS dokter_nama, a.ihs_id AS apoteker_ihs, ${nakes('a')} AS apoteker_nama,
              sl.location_id AS depo_location_id, sl.nama AS depo_location_nama
         FROM resep r LEFT JOIN nakes d ON d.id = r.dokter_id LEFT JOIN nakes a ON a.id = r.apoteker_id
         LEFT JOIN satusehat_location sl ON sl.unit_id = r.depo_id
        WHERE r.kunjungan_id = ? AND r.status = 'DISERAHKAN' ORDER BY r.id`,
      [k.id],
    ),
    query(
      `SELECT ri.id, ri.resep_id, ri.qty, ri.qty_diberikan, ri.signa, ri.rute, ri.racikan_grup, ri.racikan_nama, ri.racikan_jumlah,
              b.nama AS barang_nama, b.kfa_kode AS kfa, b.satuan, b.bentuk
         FROM resep_item ri JOIN resep r ON r.id = ri.resep_id JOIN barang b ON b.id = ri.barang_id
        WHERE r.kunjungan_id = ? AND r.status = 'DISERAHKAN' ORDER BY ri.id`,
      [k.id],
    ),
    queryOne(
      `SELECT a.id, a.waktu, a.data FROM asesmen a JOIN form_template ft ON ft.id = a.template_id
        WHERE a.kunjungan_id = ? AND ft.kode = 'RESUME_MEDIS' AND a.deleted_at IS NULL ORDER BY a.waktu DESC LIMIT 1`,
      [k.id],
    ),
  ]);

  const orders = orderRows.map((o) => ({
    ...o,
    dokter: { ihs: o.dokter_ihs, nama: o.dokter_nama },
    validator: { ihs: o.validator_ihs, nama: o.validator_nama },
    items: itemRows.filter((it) => it.order_id === o.id).map((it) => ({ ...it, hasil: hasilRows.filter((h) => h.order_item_id === it.id) })),
  }));
  const reseps = resepRows.map((r) => ({
    ...r,
    dokter: { ihs: r.dokter_ihs, nama: r.dokter_nama },
    apoteker: { ihs: r.apoteker_ihs, nama: r.apoteker_nama },
    depo_location: r.depo_location_id ? { id: r.depo_location_id, nama: r.depo_location_nama } : null,
    items: resepItems.filter((it) => it.resep_id === r.id),
  }));

  return {
    kunjungan: {
      id: k.id, no_registrasi: k.no_registrasi, jenis: k.jenis, status: k.status, waktu_daftar: k.waktu_daftar, waktu_mulai: k.waktu_mulai,
      waktu_selesai: k.waktu_selesai, waktu_triase: k.waktu_triase, cara_pulang: k.cara_pulang, keadaan_pulang: k.keadaan_pulang, unit_nama: k.unit_nama,
      // Dipakai kelasEncounter(): telekonsultasi → class VR bila diatur (sebelumnya terbuang di sini → selalu AMB).
      cara_masuk: k.cara_masuk, kelas_encounter_tele: k.kelas_encounter_tele,
    },
    pasien: {
      id: k.pasien_id, ihs: k.pasien_ihs, nama: k.pasien_nama, alergi: k.alergi, nik: k.pasien_nik,
      // Alasan spesifik bila IHS kosong (WNA / tanpa identitas / bayi) — N2-13, builders/identitas.js.
      alasan_tanpa_ihs: k.pasien_ihs
        ? null
        : klasifikasiIdentitas({ ihs_number: k.pasien_ihs, nik: k.pasien_nik, kewarganegaraan: k.kewarganegaraan, jenis_identitas_lain: k.jenis_identitas_lain, umur_hari: k.umur_hari, ada_nik_ibu: k.ada_nik_ibu }).alasan,
    },
    // Alergi terstruktur (migrasi 650) → fase ALERGI (satu AllergyIntolerance berkode per baris).
    alergi: await alergiSatusehat(k.pasien_id),
    dokter: k.dokter_id ? { id: k.dokter_id, ihs: k.dokter_ihs, nama: k.dokter_nama } : null,
    location,
    locations,
    diagnosa,
    ttv: ttv.map((t) => ({ ...t, petugas: { ihs: t.petugas_ihs, nama: t.petugas_nama } })),
    prosedur: prosedur.map((p) => ({ ...p, dokter: { ihs: p.dokter_ihs, nama: p.dokter_nama } })),
    orders,
    reseps,
    resume: resume ? { id: resume.id, waktu: resume.waktu, data: resume.data } : null,
    // Fase KLINIS & TINDAK_LANJUT (terminologi berkode, migrasi 230).
    ...(await loadKlinisData(k)),
    // Langkah Playbook Rawat Inap v6.0 lanjutan (fase KLINIS_LANJUT, N2-09).
    klinisLanjut: await loadKlinisLanjut(k),
    // Use case program paket B2 (SMPK, kelahiran, KIA, gigi, MCU, TB/HIV, registri KJSU).
    useCase: await loadUseCaseData(k),
  };
}

/** Resource yang sudah terkirim untuk kunjungan ini (untuk idempotensi). */
export async function loadSentMap(kunjunganId, pasienId) {
  // Alergi tersimpan per PASIEN (bukan per kunjungan) agar tidak dikirim ulang di kunjungan berikutnya:
  // 'pasien_alergi' = kiriman teks lama (per pasien), 'alergi' = per baris pasien_alergi (migrasi 650).
  const rows = await query(
    `SELECT entitas, entitas_id, resource_type, resource_id, status_terkirim FROM satusehat_resource
      WHERE kunjungan_id = ? OR (entitas = 'pasien_alergi' AND entitas_id = ?)
         OR (entitas = 'alergi' AND entitas_id IN (SELECT id FROM pasien_alergi WHERE pasien_id = ?))`,
    [kunjunganId, pasienId ?? 0, pasienId ?? 0],
  );
  const sent = new Set();
  const sentIds = new Map();
  let encounterId = null;
  let encounterStatus = null;
  for (const r of rows) {
    const k = `${r.entitas}:${r.entitas_id}:${r.resource_type}`;
    sent.add(k);
    sentIds.set(k, r.resource_id);
    if (r.resource_type === 'Encounter') {
      encounterId = r.resource_id;
      encounterStatus = r.status_terkirim ?? null;
    }
  }
  return { sent, sentIds, encounterId, encounterStatus };
}
