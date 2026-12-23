/**
 * SATUSEHAT RUJUKAN (N1-10) — alur Playbook Rujukan Pasien v6.1 untuk rujukan yang sudah dicatat di
 * modul rujukan (tidak ada form rujukan kedua: data klinis, faskes, diagnosis tetap dari tabel `rujukan`).
 *
 * KELUAR (RS sebagai fasyankes perujuk):
 *   mulai()          POST Task referral-pre-request → respon kriteria (Questionnaire kriteria & jejaring wilayah)
 *   cariKandidat()   POST Task request-referral-candidate (+QuestionnaireResponse, tipe perawatan, kelompok
 *                    layanan) → rekomendasi kandidat (Organization, jarak, strata, kode BPJS, tempat tidur)
 *   kirim()          RJ: Bundle referral-request (CarePlan + ServiceRequest) → Nomor Rujukan Nasional
 *                    RI/IGD/maternal/neonatal: Bundle referral-approval (Task per kandidat + CarePlan + Task
 *                    rekomendasi) → menunggu persetujuan
 *   cekPersetujuan() GET Task tugas per kandidat → accepted/rejected
 *   finalisasi()     ServiceRequest ke kandidat yang menerima → Nomor Rujukan Nasional
 *   rujukBalik()     ServiceRequest kategori rujuk balik (SR000007) → Nomor Rujuk Balik
 * MASUK (RS sebagai fasyankes rujukan): kotak masuk Task (owner = RS) & pencarian ServiceRequest dengan
 * Nomor Rujukan Nasional → terima / tolak beralasan / tunda (stabilisasi) → daftarkan kunjungan →
 * Encounter.basedOn = ServiceRequest (diverifikasi ulang setelah PUT fase INTI).
 * ServiceRequest rujukan dicatat di satusehat_resource (entitas 'rujukan') sehingga fase TINDAK_LANJUT
 * tidak mengirim ServiceRequest ganda.
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { formatDateTime } from '../../utils/date.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { fhirRequest } from '../satusehat/satusehat.client.js';
import { parseResponseRef, SAFE_ID_RE } from '../satusehat/fhir.util.js';
import * as B from '../satusehat/builders/rujukan.js';
import { faseAktif, requireFase } from '../satusehat-interop/konfigurasi.js';
import { simpanFaskes } from '../satusehat-interop/faskes.service.js';
import { encounterKunjungan, idAman, idBalikan, ingatResource, parseJson, pastikanElemenEncounter, perluCekEncounter, potong, sqlNow } from '../satusehat-interop/bersama.js';
import { daftar as daftarKunjungan } from '../kunjungan/kunjungan.service.js';

// ---- Data ----------------------------------------------------------------------------------------
async function muatRujukan(id) {
  const r = await queryOne(
    `SELECT r.*, p.ihs_number AS pasien_ihs, p.nama AS pasien_nama, p.no_bpjs, k.no_kartu, k.jenis AS kunjungan_jenis, pj.jenis AS penjamin_jenis,
            COALESCE(n.ihs_id, nk.ihs_id) AS dokter_ihs, COALESCE(${NAMA_NAKES_SQL('n')}, ${NAMA_NAKES_SQL('nk')}) AS dokter_nama, i.nama AS diagnosa_nama
       FROM rujukan r JOIN pasien p ON p.id = r.pasien_id
       LEFT JOIN kunjungan k ON k.id = r.kunjungan_id LEFT JOIN penjamin pj ON pj.id = k.penjamin_id
       LEFT JOIN nakes n ON n.id = r.dokter_id LEFT JOIN nakes nk ON nk.id = k.dokter_id
       LEFT JOIN icd10 i ON i.kode = r.diagnosa_kode
      WHERE r.id = ? AND r.deleted_at IS NULL`,
    [id],
  );
  if (!r) throw NotFound('Rujukan');
  const ss = await queryOne('SELECT * FROM rujukan_satusehat WHERE rujukan_id = ?', [id]);
  return { r, ss: ss ? { ...ss, kriteria: parseJson(ss.kriteria), jawaban: parseJson(ss.jawaban), rekomendasi: parseJson(ss.rekomendasi) } : null };
}

/** Condition diagnosis kunjungan yang SUDAH terkirim (primer dulu). */
async function kondisiTerkirim(kunjunganId) {
  if (!kunjunganId) return [];
  const rows = await query(
    `SELECT sr.resource_id, d.icd10_kode, d.tipe, i.nama FROM satusehat_resource sr JOIN diagnosa d ON d.id = sr.entitas_id LEFT JOIN icd10 i ON i.kode = d.icd10_kode
      WHERE sr.entitas = 'diagnosa' AND sr.resource_type = 'Condition' AND d.kunjungan_id = ? ORDER BY d.tipe = 'PRIMER' DESC, d.id`,
    [kunjunganId],
  );
  return rows.map((x) => ({ reference: `Condition/${x.resource_id}`, display: `${x.icd10_kode} ${x.nama ?? ''}`.trim() }));
}
async function diagnosisSekunder(kunjunganId, primer) {
  if (!kunjunganId) return [];
  const rows = await query(
    "SELECT DISTINCT d.icd10_kode AS kode, i.nama FROM diagnosa d LEFT JOIN icd10 i ON i.kode = d.icd10_kode WHERE d.kunjungan_id = ? AND d.icd10_kode <> ? ORDER BY d.icd10_kode LIMIT 10",
    [kunjunganId, primer ?? ''],
  );
  return rows.map((x) => ({ kode: x.kode, nama: x.nama ?? x.kode }));
}

async function simpanSs(rujukanId, patch) {
  const cols = Object.keys(patch);
  if (!cols.length) return;
  await query(`UPDATE rujukan_satusehat SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE rujukan_id = ?`, [
    ...cols.map((c) => (patch[c] !== null && typeof patch[c] === 'object' ? JSON.stringify(patch[c]) : patch[c])),
    rujukanId,
  ]);
}

/** Status lengkap untuk UI. */
export async function status(rujukanId) {
  const { r, ss } = await muatRujukan(rujukanId);
  const kandidat = await query(`SELECT * FROM rujukan_satusehat_kandidat WHERE rujukan_id = ? ORDER BY status = 'DIPILIH' DESC, jarak IS NULL, jarak, id`, [rujukanId]);
  const kompetensi = r.kompetensi_kelompok ? await queryOne('SELECT kode_satusehat FROM kompetensi_layanan WHERE kelompok = ?', [r.kompetensi_kelompok]) : null;
  return {
    rujukan: { id: r.id, no_rujukan: r.no_rujukan, arah: r.arah, jenis: r.jenis, status: r.status, faskes_nama: r.faskes_nama, faskes_tipe: r.faskes_tipe, diagnosa_kode: r.diagnosa_kode, kunjungan_id: r.kunjungan_id, satusehat_id: r.satusehat_id },
    satusehat: ss ? { ...ss, last_payload: undefined, last_response: undefined } : null,
    kandidat,
    saran: { tipe_perawatan: { RI: 'RAWAT_INAP', IGD: 'RAWAT_DARURAT' }[r.kunjungan_jenis] ?? 'RAWAT_JALAN', kelompok_layanan: kompetensi?.kode_satusehat ?? null },
    prasyarat: await prasyaratKeluar(r),
  };
}

async function prasyaratKeluar(r) {
  const missing = [];
  if (r.arah !== 'KELUAR') missing.push('Hanya rujukan KELUAR yang dikirim ke SATUSEHAT Rujukan');
  if (['BATAL', 'DITOLAK', 'SELESAI'].includes(r.status)) missing.push(`Rujukan berstatus ${r.status}`);
  if (!r.kunjungan_id) missing.push('Rujukan belum ditautkan ke kunjungan (Encounter wajib)');
  else if (!(await encounterKunjungan(r.kunjungan_id))) missing.push('Encounter kunjungan belum terkirim ke SATUSEHAT');
  if (!r.pasien_ihs) missing.push('Pasien belum memiliki IHS Number');
  if (!r.diagnosa_kode) missing.push('Diagnosis rujukan (ICD-10) wajib diisi');
  return missing;
}

// ---- Keluar: pra permintaan & kriteria ------------------------------------------------------------
/** Ambil Task balikan SATUSEHAT Rujukan: dari balikan POST bila sudah memuat output, atau GET Task?based-on. */
async function taskBalasan(cfg, res, taskId, penggunaId) {
  if (res?.resourceType === 'Task' && Array.isArray(res.output) && res.output.length) return res;
  const cari = await fhirRequest('GET', `/Task?based-on=${encodeURIComponent(`Task/${idAman(taskId, 'ID Task')}`)}`, undefined, { cfg, penggunaId });
  return (cari?.entry ?? []).map((e) => e?.resource).filter((t) => t?.resourceType === 'Task' && t.output?.length).sort((a, b) => String(b.lastModified ?? '').localeCompare(String(a.lastModified ?? '')))[0] ?? null;
}

const ATRIBUT = ['tipe_perawatan', 'kelompok_layanan', 'jenis_nakes', 'transportasi', 'no_ambulans'];

/** Langkah 1: pra permintaan → kriteria rujukan. */
export async function mulai(rujukanId, b, user) {
  const { ss: cfg, orgId } = await requireFase('rujukan');
  const { r, ss } = await muatRujukan(rujukanId);
  const missing = await prasyaratKeluar(r);
  if (missing.length) throw BadRequest(missing.join('; '));
  if (r.jenis === 'RUJUK_BALIK') throw BadRequest('Rujuk balik tidak memakai pencarian kandidat — gunakan "Kirim rujuk balik"');
  if (ss && ['MENUNGGU_PERSETUJUAN', 'DISETUJUI', 'TERKIRIM'].includes(ss.status)) throw Conflict(`Rujukan sudah pada tahap ${ss.status}`);
  if (b.kelompok_layanan && !B.kelompokLayanan(b.kelompok_layanan)) throw BadRequest('Kelompok layanan tidak dikenal');
  const vals = ATRIBUT.map((k) => b[k] ?? null);
  await query(
    `INSERT INTO rujukan_satusehat (rujukan_id, ${ATRIBUT.join(', ')}, created_by) VALUES (?, ${ATRIBUT.map(() => '?').join(', ')}, ?)
     ON DUPLICATE KEY UPDATE ${ATRIBUT.map((k) => `${k} = VALUES(${k})`).join(', ')}, status = 'DRAFT', pesan = NULL`,
    [rujukanId, ...vals, user.id],
  );
  const encounterId = await encounterKunjungan(r.kunjungan_id);
  const task = B.buildTaskPraPermintaan({ orgId, encounterId, diagnosis: { kode: r.diagnosa_kode, nama: r.diagnosa_nama } });
  await simpanSs(rujukanId, { last_payload: potong(task) });
  const res = await fhirRequest('POST', '/Task', task, { cfg, penggunaId: user.id });
  const praId = idBalikan(res, 'Task');
  if (!praId) throw BadRequest('SATUSEHAT tidak mengembalikan ID Task pra permintaan');
  await simpanSs(rujukanId, { task_pra_id: praId, last_response: potong(res) });
  await muatKriteria(rujukanId, user.id, { cfg, res });
  return status(rujukanId);
}

/** Muat ulang kriteria (bila balikan SATUSEHAT Rujukan belum tersedia saat langkah 1). */
export async function muatKriteria(rujukanId, penggunaId, ctx = null) {
  const cfg = ctx?.cfg ?? (await requireFase('rujukan')).ss;
  const { ss } = await muatRujukan(rujukanId);
  if (!ss?.task_pra_id) throw BadRequest('Pra permintaan belum dikirim');
  const t = await taskBalasan(cfg, ctx?.res, ss.task_pra_id, penggunaId);
  if (!t) {
    await simpanSs(rujukanId, { pesan: 'Respon kriteria SATUSEHAT Rujukan belum tersedia — muat ulang beberapa saat lagi' });
    return null;
  }
  const baca = B.bacaTaskSatusehat(t);
  await simpanSs(rujukanId, { task_kriteria_id: baca.taskId && SAFE_ID_RE.test(baca.taskId) ? baca.taskId : null, kriteria: { kriteria: baca.kriteria, area: baca.area }, status: 'KRITERIA', pesan: null });
  return baca;
}

// ---- Keluar: pencarian kandidat ------------------------------------------------------------------------
/** Langkah 2: jawaban kriteria + jejaring wilayah → kandidat rekomendasi. */
export async function cariKandidat(rujukanId, b, user) {
  const { ss: cfg, orgId } = await requireFase('rujukan');
  const { r, ss } = await muatRujukan(rujukanId);
  if (!ss || !['KRITERIA', 'KANDIDAT'].includes(ss.status)) throw Conflict('Kirim pra permintaan dan muat kriteria rujukan terlebih dahulu');
  const encounterId = await encounterKunjungan(r.kunjungan_id);
  const { task, errors } = B.buildTaskPencarian({
    orgId,
    encounterId,
    pasienIhs: r.pasien_ihs,
    primer: { kode: r.diagnosa_kode, nama: r.diagnosa_nama },
    sekunder: await diagnosisSekunder(r.kunjungan_id, r.diagnosa_kode),
    kriteria: ss.kriteria?.kriteria ? { questionnaire: ss.kriteria.kriteria, jawaban: b.jawaban?.kriteria ?? {} } : null,
    area: ss.kriteria?.area ? { questionnaire: ss.kriteria.area, jawaban: b.jawaban?.area ?? {} } : null,
    tipePerawatan: ss.tipe_perawatan,
    kelompokLayanan: ss.kelompok_layanan,
  });
  if (errors.length) throw BadRequest(errors.join('; '));
  await simpanSs(rujukanId, { jawaban: b.jawaban ?? {}, last_payload: potong(task) });
  const res = await fhirRequest('POST', '/Task', task, { cfg, penggunaId: user.id });
  const cariId = idBalikan(res, 'Task');
  if (!cariId) throw BadRequest('SATUSEHAT tidak mengembalikan ID Task pencarian kandidat');
  await simpanSs(rujukanId, { task_cari_id: cariId, last_response: potong(res) });
  await muatKandidat(rujukanId, user.id, { cfg, res });
  return status(rujukanId);
}

/** Muat ulang rekomendasi kandidat. */
export async function muatKandidat(rujukanId, penggunaId, ctx = null) {
  const cfg = ctx?.cfg ?? (await requireFase('rujukan')).ss;
  const { ss } = await muatRujukan(rujukanId);
  if (!ss?.task_cari_id) throw BadRequest('Pencarian kandidat belum dikirim');
  const t = await taskBalasan(cfg, ctx?.res, ss.task_cari_id, penggunaId);
  if (!t) {
    await simpanSs(rujukanId, { pesan: 'Rekomendasi SATUSEHAT Rujukan belum tersedia — muat ulang beberapa saat lagi' });
    return [];
  }
  const baca = B.bacaTaskSatusehat(t);
  await transaction(async (conn) => {
    for (const kd of baca.kandidat) {
      await query(
        `INSERT INTO rujukan_satusehat_kandidat (rujukan_id, org_id, nama, jarak, jarak_satuan, strata, kode_bpjs, tempat_tidur) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE nama = VALUES(nama), jarak = VALUES(jarak), jarak_satuan = VALUES(jarak_satuan), strata = VALUES(strata), kode_bpjs = VALUES(kode_bpjs), tempat_tidur = VALUES(tempat_tidur)`,
        [rujukanId, kd.org_id, kd.nama, kd.jarak, kd.jarak_satuan, kd.strata ? String(kd.strata).slice(0, 20) : null, kd.kode_bpjs ? String(kd.kode_bpjs).slice(0, 20) : null, kd.tempat_tidur ? JSON.stringify(kd.tempat_tidur) : null],
        conn,
      );
      if (kd.nama) await simpanFaskes({ org_id: kd.org_id, nama: kd.nama, kode_bpjs: kd.kode_bpjs, strata: kd.strata }, 'REKOMENDASI', conn);
    }
  });
  await simpanSs(rujukanId, {
    task_rekomendasi_id: baca.taskId && SAFE_ID_RE.test(baca.taskId) ? baca.taskId : null,
    rekomendasi: t,
    status: 'KANDIDAT',
    pesan: baca.kandidat.length ? null : 'SATUSEHAT Rujukan tidak merekomendasikan kandidat untuk kriteria ini',
  });
  return baca.kandidat;
}

// ---- Keluar: kirim permintaan / tugas rujukan -----------------------------------------------------------
async function dataKirim(r, ss, orgId) {
  const kondisi = await kondisiTerkirim(r.kunjungan_id);
  if (!kondisi.length) throw BadRequest('Condition diagnosis kunjungan belum terkirim ke SATUSEHAT (fase INTI)');
  if (!r.dokter_ihs) throw BadRequest('Dokter perujuk belum memiliki IHS Number');
  const encounterId = await encounterKunjungan(r.kunjungan_id);
  const pasien = { ihs: r.pasien_ihs, nama: r.pasien_nama };
  const careplan = B.buildCarePlanRujukan({
    orgId,
    tipePerawatan: ss.tipe_perawatan,
    pasien,
    encounterId,
    kondisi,
    penulis: { ihs: r.dokter_ihs, nama: r.dokter_nama },
    waktu: r.tanggal_rujukan,
    judul: `Rencana rujukan ${r.no_rujukan}`,
    deskripsi: [r.ringkasan_klinis, r.kondisi_saat_dirujuk && `Kondisi saat dirujuk: ${r.kondisi_saat_dirujuk}`].filter(Boolean).join('\n').slice(0, 2000) || undefined,
  });
  return { kondisi, encounterId, pasien, careplan };
}

const noKartuBpjs = (r) => (r.penjamin_jenis === 'BPJS' ? r.no_kartu || r.no_bpjs || null : null);

async function serviceRequestDari(r, ss, { orgId, orgBpjs, kondisi, encounterId, pasien, careplanRef, tujuan, rujukBalik = false }) {
  const { resource, errors } = B.buildServiceRequestRujukan({
    orgId,
    tipePerawatan: ss.tipe_perawatan,
    pasien,
    encounterId,
    orgTujuan: tujuan.org_id,
    namaTujuan: tujuan.nama,
    faskesTipe: r.faskes_tipe,
    transportasi: ss.transportasi,
    noAmbulans: ss.no_ambulans,
    jenisNakes: ss.jenis_nakes,
    kondisi,
    careplanRef,
    noKartu: noKartuBpjs(r),
    orgAsuransi: orgBpjs,
    noRujukan: r.no_rujukan,
    waktu: r.tanggal_rujukan,
    rujukBalik,
    teks: `${rujukBalik ? 'Rujuk balik' : 'Rujukan'} ${r.no_rujukan} ke ${tujuan.nama ?? tujuan.org_id}`,
    catatan: r.kondisi_saat_dirujuk ? `Kondisi saat dirujuk: ${r.kondisi_saat_dirujuk}` : null,
  });
  if (errors.length) throw BadRequest(errors.join('; '));
  return resource;
}

/** Simpan hasil ServiceRequest: Nomor Rujukan Nasional, peta resource, faskes tujuan pada rujukan. */
async function catatServiceRequest(cfg, r, srId, tujuan, { rujukBalik, careplanId, penggunaId }) {
  const sr = await fhirRequest('GET', `/ServiceRequest/${idAman(srId, 'ID ServiceRequest')}`, undefined, { cfg, penggunaId });
  const nomor = B.nilaiIdentifier(sr, rujukBalik ? B.SIS.nomorRujukBalik : B.SIS.nomorRujukan);
  await ingatResource({ entitas: 'rujukan', entitasId: r.id, type: 'ServiceRequest', id: srId, kunjunganId: r.kunjungan_id });
  if (careplanId) await ingatResource({ entitas: 'rujukan_careplan', entitasId: r.id, type: 'CarePlan', id: careplanId, kunjunganId: r.kunjungan_id });
  await simpanSs(r.id, {
    service_request_id: srId,
    careplan_id: careplanId ?? null,
    nomor_rujukan: nomor ? String(nomor).slice(0, 64) : null,
    org_tujuan: tujuan.org_id,
    nama_tujuan: tujuan.nama ? String(tujuan.nama).slice(0, 200) : null,
    status: 'TERKIRIM',
    pesan: nomor ? null : `${rujukBalik ? 'Nomor Rujuk Balik' : 'Nomor Rujukan Nasional'} belum ada pada balikan — muat ulang status`,
  });
  // ServiceRequest terkirim → rujukan yang masih DIBUAT (draf dari layar pemeriksaan) menjadi DIKIRIM.
  await query("UPDATE rujukan SET satusehat_id = ?, faskes_kode = COALESCE(?, faskes_kode), faskes_nama = COALESCE(?, faskes_nama), status = IF(status = 'DIBUAT', 'DIKIRIM', status) WHERE id = ?", [srId, tujuan.kode_bpjs ?? null, tujuan.nama ?? null, r.id]);
  return nomor;
}

/**
 * Langkah 3: kirim. RJ → Bundle referral-request ke 1 faskes; alur persetujuan → Bundle referral-approval
 * ke ≥1 kandidat (Task per kandidat).
 */
export async function kirim(rujukanId, b, user) {
  const { ss: cfg, orgId, k } = await requireFase('rujukan');
  const { r, ss } = await muatRujukan(rujukanId);
  const missing = await prasyaratKeluar(r);
  if (missing.length) throw BadRequest(missing.join('; '));
  if (!ss || !['KANDIDAT', 'KRITERIA', 'DITOLAK_TUJUAN'].includes(ss.status)) throw Conflict('Pilih kandidat dari rekomendasi SATUSEHAT Rujukan terlebih dahulu');
  const orgIds = [...new Set(b.org_ids ?? [])];
  if (!orgIds.length) throw BadRequest('Pilih minimal satu faskes tujuan');
  const alur = B.TIPE_PERAWATAN[ss.tipe_perawatan].alur;
  if (alur === 'RJ' && orgIds.length !== 1) throw BadRequest('Rujukan rawat jalan dikirim ke satu faskes tujuan');
  // Faskes tujuan: kandidat rekomendasi atau master faskes (Master Sarana Index).
  const tujuan = [];
  for (const id of orgIds) {
    const kd = (await queryOne('SELECT org_id, nama, kode_bpjs FROM rujukan_satusehat_kandidat WHERE rujukan_id = ? AND org_id = ?', [rujukanId, id])) ?? (await queryOne('SELECT org_id, nama, kode_bpjs FROM faskes_satusehat WHERE org_id = ? AND aktif = 1', [id]));
    if (!kd) throw BadRequest(`Faskes ${id} tidak ada di kandidat rekomendasi maupun master faskes`);
    tujuan.push(kd);
  }
  const d = await dataKirim(r, ss, orgId);

  if (alur === 'RJ') {
    const srLama = await queryOne("SELECT resource_id FROM satusehat_resource WHERE entitas = 'rujukan' AND entitas_id = ? AND resource_type = 'ServiceRequest'", [rujukanId]);
    const sr = await serviceRequestDari(r, ss, { orgId, orgBpjs: k.org_bpjs, ...d, tujuan: tujuan[0] });
    const bundle = B.buildBundlePermintaanRujukan({ careplan: d.careplan, serviceRequest: sr, careplanId: ss.careplan_id, serviceRequestId: srLama?.resource_id ?? null });
    await simpanSs(rujukanId, { last_payload: potong(bundle) });
    const res = await fhirRequest('POST', '', bundle, { cfg, penggunaId: user.id });
    await simpanSs(rujukanId, { last_response: potong(res) });
    const refs = (res?.entry ?? []).map((e) => parseResponseRef(e)).filter(Boolean);
    const careplanId = ss.careplan_id ?? refs.find((x) => x.type === 'CarePlan')?.id ?? null;
    const srId = srLama?.resource_id ?? refs.find((x) => x.type === 'ServiceRequest')?.id ?? null;
    if (!srId || !SAFE_ID_RE.test(srId)) throw BadRequest('SATUSEHAT tidak mengembalikan ID ServiceRequest');
    await query("UPDATE rujukan_satusehat_kandidat SET status = 'DIPILIH' WHERE rujukan_id = ? AND org_id = ?", [rujukanId, tujuan[0].org_id]);
    await catatServiceRequest(cfg, r, srId, tujuan[0], { careplanId, penggunaId: user.id });
    return status(rujukanId);
  }

  // Alur persetujuan (RI / IGD / maternal / neonatal).
  const bundle = B.buildBundleTugasRujukan({
    orgId,
    encounterId: d.encounterId,
    pasien: d.pasien,
    kandidat: tujuan,
    kondisi: d.kondisi,
    careplan: d.careplan,
    careplanId: ss.careplan_id,
    rekomendasi: ss.rekomendasi,
  });
  await simpanSs(rujukanId, { last_payload: potong(bundle) });
  const res = await fhirRequest('POST', '', bundle, { cfg, penggunaId: user.id });
  await simpanSs(rujukanId, { last_response: potong(res) });
  const refs = (res?.entry ?? []).map((e) => parseResponseRef(e));
  const offset = ss.careplan_id ? 0 : 1; // entry: [CarePlan?] Task tugas... [Task rekomendasi]
  const careplanId = ss.careplan_id ?? (refs[0]?.type === 'CarePlan' ? refs[0].id : null);
  if (!careplanId) throw BadRequest('SATUSEHAT tidak mengembalikan ID CarePlan rencana rujukan');
  await transaction(async (conn) => {
    for (const [i, t] of tujuan.entries()) {
      const ref = refs[offset + i];
      if (!ref || ref.type !== 'Task' || !SAFE_ID_RE.test(ref.id)) throw BadRequest('SATUSEHAT tidak mengembalikan ID Task tugas rujukan');
      await query(
        `INSERT INTO rujukan_satusehat_kandidat (rujukan_id, org_id, nama, kode_bpjs, task_tugas_id, status) VALUES (?, ?, ?, ?, ?, 'MENUNGGU')
         ON DUPLICATE KEY UPDATE task_tugas_id = VALUES(task_tugas_id), status = 'MENUNGGU', catatan = NULL`,
        [rujukanId, t.org_id, t.nama, t.kode_bpjs ?? null, ref.id],
        conn,
      );
    }
  });
  await ingatResource({ entitas: 'rujukan_careplan', entitasId: r.id, type: 'CarePlan', id: careplanId, kunjunganId: r.kunjungan_id });
  await simpanSs(rujukanId, { careplan_id: careplanId, status: 'MENUNGGU_PERSETUJUAN', pesan: null });
  return status(rujukanId);
}

/** Cek respon faskes tujuan atas Task tugas rujukan (dipanggil tombol & worker). */
export async function cekPersetujuan(rujukanId, penggunaId, cfgArg = null) {
  const cfg = cfgArg ?? (await requireFase('rujukan')).ss;
  const menunggu = await query("SELECT * FROM rujukan_satusehat_kandidat WHERE rujukan_id = ? AND status = 'MENUNGGU' AND task_tugas_id IS NOT NULL", [rujukanId]);
  for (const kd of menunggu) {
    const t = await fhirRequest('GET', `/Task/${idAman(kd.task_tugas_id, 'ID Task')}`, undefined, { cfg, penggunaId });
    const baca = B.bacaTaskSatusehat(t);
    if (!baca.respon) continue;
    const catatan = (t?.note ?? []).map((n) => n?.text).filter(Boolean).join(' ').slice(0, 500) || null;
    await query('UPDATE rujukan_satusehat_kandidat SET status = ?, catatan = ? WHERE id = ?', [baca.respon === 'accepted' ? 'DITERIMA' : 'DITOLAK', catatan, kd.id]);
  }
  const semua = await query('SELECT status FROM rujukan_satusehat_kandidat WHERE rujukan_id = ? AND task_tugas_id IS NOT NULL', [rujukanId]);
  const ss = await queryOne('SELECT status FROM rujukan_satusehat WHERE rujukan_id = ?', [rujukanId]);
  if (ss?.status === 'MENUNGGU_PERSETUJUAN' || ss?.status === 'DISETUJUI' || ss?.status === 'DITOLAK_TUJUAN') {
    const baru = semua.some((x) => x.status === 'DITERIMA') ? 'DISETUJUI' : semua.length && semua.every((x) => x.status === 'DITOLAK') ? 'DITOLAK_TUJUAN' : 'MENUNGGU_PERSETUJUAN';
    await simpanSs(rujukanId, { status: baru, pesan: baru === 'DITOLAK_TUJUAN' ? 'Semua faskes tujuan menolak — pilih kandidat lain lalu kirim ulang tugas rujukan' : null });
    // Faskes tujuan menyetujui → status rujukan lokal ikut DITERIMA (daftar pelacakan rujukan keluar).
    if (baru === 'DISETUJUI') await query("UPDATE rujukan SET status = 'DITERIMA' WHERE id = ? AND status IN ('DIBUAT','DIKIRIM')", [rujukanId]);
  }
  return status(rujukanId);
}

/** Langkah 4 (alur persetujuan): ServiceRequest ke faskes yang MENERIMA. */
export async function finalisasi(rujukanId, b, user) {
  const { ss: cfg, orgId, k } = await requireFase('rujukan');
  const { r, ss } = await muatRujukan(rujukanId);
  if (ss?.status !== 'DISETUJUI') throw Conflict('Belum ada faskes tujuan yang menyetujui tugas rujukan');
  const kd = await queryOne("SELECT org_id, nama, kode_bpjs FROM rujukan_satusehat_kandidat WHERE rujukan_id = ? AND org_id = ? AND status = 'DITERIMA'", [rujukanId, b.org_id]);
  if (!kd) throw BadRequest('Faskes tujuan harus kandidat yang sudah menerima tugas rujukan');
  const d = await dataKirim(r, ss, orgId);
  const sr = await serviceRequestDari(r, ss, { orgId, orgBpjs: k.org_bpjs, ...d, careplanRef: { reference: `CarePlan/${idAman(ss.careplan_id, 'ID CarePlan')}` }, tujuan: kd });
  const srLama = await queryOne("SELECT resource_id FROM satusehat_resource WHERE entitas = 'rujukan' AND entitas_id = ? AND resource_type = 'ServiceRequest'", [rujukanId]);
  await simpanSs(rujukanId, { last_payload: potong(sr) });
  let srId = srLama?.resource_id ?? null;
  if (srId) await fhirRequest('PUT', `/ServiceRequest/${idAman(srId)}`, { ...sr, id: srId }, { cfg, penggunaId: user.id });
  else {
    const res = await fhirRequest('POST', '/ServiceRequest', sr, { cfg, penggunaId: user.id });
    srId = idBalikan(res, 'ServiceRequest');
    if (!srId) throw BadRequest('SATUSEHAT tidak mengembalikan ID ServiceRequest');
  }
  await query("UPDATE rujukan_satusehat_kandidat SET status = 'DIPILIH' WHERE rujukan_id = ? AND org_id = ?", [rujukanId, kd.org_id]);
  await catatServiceRequest(cfg, r, srId, kd, { careplanId: ss.careplan_id, penggunaId: user.id });
  return status(rujukanId);
}

/** Rujuk balik (Bab C.3): ServiceRequest kategori SR000007 → Nomor Rujuk Balik. */
export async function rujukBalik(rujukanId, b, user) {
  const { ss: cfg, orgId, k } = await requireFase('rujukan');
  const { r, ss } = await muatRujukan(rujukanId);
  if (r.jenis !== 'RUJUK_BALIK' || r.arah !== 'KELUAR') throw BadRequest('Hanya untuk rujuk balik KELUAR');
  const missing = await prasyaratKeluar(r);
  if (missing.length) throw BadRequest(missing.join('; '));
  if (ss?.status === 'TERKIRIM') throw Conflict('Rujuk balik sudah terkirim');
  const tujuan = await queryOne('SELECT org_id, nama, kode_bpjs FROM faskes_satusehat WHERE org_id = ? AND aktif = 1', [b.org_id]);
  if (!tujuan) throw BadRequest('Faskes tujuan rujuk balik belum ada di master faskes (cari di Master Sarana Index)');
  if (b.transportasi && !B.TRANSPORTASI[b.transportasi]) throw BadRequest('Kode jenis transportasi tidak dikenal');
  await query(
    `INSERT INTO rujukan_satusehat (rujukan_id, tipe_perawatan, jenis_nakes, created_by) VALUES (?, 'RAWAT_JALAN', ?, ?)
     ON DUPLICATE KEY UPDATE tipe_perawatan = 'RAWAT_JALAN', jenis_nakes = VALUES(jenis_nakes)`,
    [rujukanId, b.jenis_nakes ?? null, user.id],
  );
  const kondisi = await kondisiTerkirim(r.kunjungan_id);
  if (!kondisi.length) throw BadRequest('Condition diagnosis kunjungan belum terkirim ke SATUSEHAT (fase INTI)');
  const encounterId = await encounterKunjungan(r.kunjungan_id);
  const ssBaru = { tipe_perawatan: 'RAWAT_JALAN', jenis_nakes: b.jenis_nakes ?? null, transportasi: null, no_ambulans: null };
  const sr = await serviceRequestDari(r, ssBaru, { orgId, orgBpjs: k.org_bpjs, kondisi, encounterId, pasien: { ihs: r.pasien_ihs, nama: r.pasien_nama }, tujuan, rujukBalik: true });
  await simpanSs(rujukanId, { last_payload: potong(sr) });
  const res = await fhirRequest('POST', '/ServiceRequest', sr, { cfg, penggunaId: user.id });
  const srId = idBalikan(res, 'ServiceRequest');
  if (!srId) throw BadRequest('SATUSEHAT tidak mengembalikan ID ServiceRequest');
  await catatServiceRequest(cfg, r, srId, tujuan, { rujukBalik: true, penggunaId: user.id });
  return status(rujukanId);
}

/** Muat ulang Nomor Rujukan Nasional / Rujuk Balik dari ServiceRequest. */
export async function muatNomor(rujukanId, penggunaId) {
  const { ss: cfg } = await requireFase('rujukan');
  const { r, ss } = await muatRujukan(rujukanId);
  if (!ss?.service_request_id) throw BadRequest('ServiceRequest rujukan belum terkirim');
  await catatServiceRequest(cfg, r, ss.service_request_id, { org_id: ss.org_tujuan, nama: ss.nama_tujuan }, { rujukBalik: r.jenis === 'RUJUK_BALIK', careplanId: ss.careplan_id, penggunaId });
  return status(rujukanId);
}

// =============================================================================
// MASUK — kotak masuk rujukan (RS sebagai fasyankes rujukan)
// =============================================================================
async function pasienDariIhs(ihs) {
  if (!ihs) return null;
  const p = await queryOne('SELECT id FROM pasien WHERE ihs_number = ? AND deleted_at IS NULL AND digabung_ke_id IS NULL ORDER BY id LIMIT 1', [ihs]);
  return p?.id ?? null;
}

/** Tarik Task tugas rujukan yang ditujukan ke RS ini (worker & tombol "Muat rujukan masuk"). */
export async function tarikMasuk(penggunaId, fase = null) {
  const f = fase ?? (await requireFase('rujukan'));
  const kode = `${B.TASK_KODE.TUGAS.system}|${B.TASK_KODE.TUGAS.code}`;
  const res = await fhirRequest('GET', `/Task?owner=${encodeURIComponent(`Organization/${f.orgId}`)}&code=${encodeURIComponent(kode)}&status=requested`, undefined, { cfg: f.ss, penggunaId });
  let baru = 0;
  for (const t of (res?.entry ?? []).map((e) => e?.resource).filter((x) => x?.resourceType === 'Task' && x.id && SAFE_ID_RE.test(x.id))) {
    const m = B.bacaTaskMasuk(t);
    const pasienId = await pasienDariIhs(m.pasien_ihs);
    const r = await query(
      `INSERT IGNORE INTO rujukan_satusehat_masuk (sumber, task_id, careplan_id, org_perujuk, nama_perujuk, pasien_ihs, pasien_id, diagnosis, raw)
       VALUES ('TASK', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [m.task_id, m.careplan_id && SAFE_ID_RE.test(m.careplan_id) ? m.careplan_id : null, m.org_perujuk, m.nama_perujuk ? String(m.nama_perujuk).slice(0, 200) : null, m.pasien_ihs, pasienId, JSON.stringify(m.diagnosis), potong(t, 200_000)],
    );
    baru += r.affectedRows;
  }
  // Lengkapi ringkasan CarePlan untuk baris baru.
  for (const row of await query("SELECT id, careplan_id FROM rujukan_satusehat_masuk WHERE ringkasan IS NULL AND careplan_id IS NOT NULL AND status = 'BARU' LIMIT 20")) {
    try {
      const cp = await fhirRequest('GET', `/CarePlan/${idAman(row.careplan_id)}`, undefined, { cfg: f.ss, penggunaId });
      const kategori = (cp?.category ?? []).flatMap((c) => c?.coding ?? []).map((c) => c.display ?? c.code);
      const tipe = Object.entries(B.TIPE_PERAWATAN).find(([, t]) => (cp?.category ?? []).some((c) => (c?.coding ?? []).some((x) => x.code === t.careplan.code)))?.[0] ?? null;
      await query('UPDATE rujukan_satusehat_masuk SET ringkasan = ?, tipe_perawatan = ? WHERE id = ?', [JSON.stringify({ judul: cp?.title ?? null, deskripsi: cp?.description ?? null, kategori }), tipe, row.id]);
    } catch {
      /* ringkasan opsional */
    }
  }
  return baru;
}

/** Cari rujukan masuk dengan Nomor Rujukan Nasional / Nomor Rujuk Balik (rujukan rawat jalan). */
export async function cariMasukNomor(nomor, penggunaId) {
  const f = await requireFase('rujukan');
  for (const sys of [B.SIS.nomorRujukan, B.SIS.nomorRujukBalik]) {
    const res = await fhirRequest('GET', `/ServiceRequest?identifier=${encodeURIComponent(`${sys}|${nomor}`)}`, undefined, { cfg: f.ss, penggunaId });
    const sr = (res?.entry ?? []).map((e) => e?.resource).find((x) => x?.resourceType === 'ServiceRequest' && x.id && SAFE_ID_RE.test(x.id));
    if (!sr) continue;
    const m = B.bacaServiceRequestMasuk(sr);
    if (!m.performer.includes(`Organization/${f.orgId}`)) throw BadRequest('Rujukan dengan nomor tersebut tidak ditujukan ke rumah sakit ini');
    const pasienId = await pasienDariIhs(m.pasien_ihs);
    await query(
      `INSERT INTO rujukan_satusehat_masuk (sumber, service_request_id, careplan_id, nomor_rujukan, org_perujuk, nama_perujuk, pasien_ihs, pasien_id, tipe_perawatan, diagnosis, ringkasan, raw)
       VALUES ('SERVICE_REQUEST', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE nomor_rujukan = VALUES(nomor_rujukan), pasien_id = COALESCE(pasien_id, VALUES(pasien_id))`,
      [m.service_request_id, m.careplan_id && SAFE_ID_RE.test(m.careplan_id) ? m.careplan_id : null, m.nomor_rujukan ?? nomor, m.org_perujuk, m.nama_perujuk ? String(m.nama_perujuk).slice(0, 200) : null, m.pasien_ihs, pasienId, m.tipe_perawatan, JSON.stringify(m.diagnosis), JSON.stringify({ catatan: m.catatan, rujuk_balik: m.rujuk_balik }), potong(sr, 200_000)],
    );
    return queryOne('SELECT * FROM rujukan_satusehat_masuk WHERE service_request_id = ?', [m.service_request_id]);
  }
  throw NotFound('Rujukan dengan nomor tersebut di SATUSEHAT');
}

const STATUS_RUJUKAN_LOKAL = { TERIMA: 'DITERIMA', TOLAK: 'DITOLAK', TUNDA: 'DITUNDA' };

/**
 * Keputusan faskes rujukan: TERIMA / TOLAK (alasan wajib) / TUNDA (alasan + instruksi stabilisasi wajib).
 * Sumber TASK → PATCH Task (accepted/rejected; tunda = catatan saja, Task tetap requested).
 */
export async function putuskan(id, b, user) {
  const f = await requireFase('rujukan');
  const m = await queryOne('SELECT * FROM rujukan_satusehat_masuk WHERE id = ?', [id]);
  if (!m) throw NotFound('Rujukan masuk');
  if (!['BARU', 'DITUNDA'].includes(m.status)) throw Conflict(`Rujukan masuk sudah ${m.status}`);
  if (b.keputusan !== 'TERIMA' && (!b.alasan || b.alasan.trim().length < 3)) throw BadRequest('Alasan wajib diisi');
  if (b.keputusan === 'TUNDA' && (!b.stabilisasi || b.stabilisasi.trim().length < 3)) throw BadRequest('Instruksi/kondisi stabilisasi wajib diisi saat menunda');
  const pasienId = b.pasien_id ?? m.pasien_id;
  if (b.keputusan === 'TERIMA' && !pasienId) throw BadRequest('Pilih pasien lokal (cari/daftarkan pasien dengan IHS yang sama) sebelum menerima');
  if (b.pasien_id) {
    const p = await queryOne('SELECT id, ihs_number FROM pasien WHERE id = ? AND deleted_at IS NULL', [b.pasien_id]);
    if (!p) throw BadRequest('Pasien tidak ditemukan');
    if (m.pasien_ihs && p.ihs_number && p.ihs_number !== m.pasien_ihs) throw BadRequest('IHS Number pasien lokal berbeda dengan pasien rujukan');
  }

  let respon = { terkirim: m.respon_terkirim, error: null };
  if (m.sumber === 'TASK') {
    const ops =
      b.keputusan === 'TUNDA'
        ? [{ op: 'replace', path: '/note', value: [{ text: `Ditunda: ${b.alasan}. Stabilisasi: ${b.stabilisasi}`.slice(0, 1000) }] }]
        : B.buildPatchResponTugas(b.keputusan === 'TERIMA' ? 'accepted' : 'rejected', b.keputusan === 'TOLAK' ? b.alasan : null);
    try {
      await fhirRequest('PATCH', `/Task/${idAman(m.task_id, 'ID Task')}`, ops, { cfg: f.ss, penggunaId: user.id });
      respon = { terkirim: b.keputusan === 'TUNDA' ? 0 : 1, error: null };
    } catch (err) {
      // Keputusan tidak dicatat bila respon ke faskes perujuk gagal (perujuk harus tahu keputusan RS).
      await query('UPDATE rujukan_satusehat_masuk SET respon_error = ? WHERE id = ?', [String(err.message).slice(0, 500), id]);
      throw err;
    }
  }

  const statusLokal = STATUS_RUJUKAN_LOKAL[b.keputusan];
  await transaction(async (conn) => {
    let rujukanId = m.rujukan_id;
    if (pasienId) {
      if (!rujukanId) {
        const no = await nextDailyNo(conn, 'RJM');
        const r = await query(
          `INSERT INTO rujukan (no_rujukan, arah, jenis, pasien_id, faskes_kode, faskes_nama, faskes_tipe, alasan, diagnosa_teks, tanggal_rujukan, status, alasan_status, stabilisasi, satusehat_id, created_by)
           VALUES (?, 'MASUK', ?, ?, ?, ?, 'LAINNYA', 'LAINNYA', ?, ?, ?, ?, ?, ?, ?)`,
          [
            no,
            parseJson(m.ringkasan)?.rujuk_balik ? 'RUJUK_BALIK' : 'RUJUKAN',
            pasienId,
            m.org_perujuk ? String(m.org_perujuk).slice(0, 30) : null,
            (m.nama_perujuk ?? m.org_perujuk ?? 'Fasyankes perujuk (SATUSEHAT)').slice(0, 150),
            (parseJson(m.diagnosis) ?? []).map((d) => d.display).filter(Boolean).join('; ').slice(0, 255) || null,
            formatDateTime(),
            statusLokal,
            b.keputusan === 'TERIMA' ? null : b.alasan.slice(0, 255),
            b.keputusan === 'TUNDA' ? b.stabilisasi : null,
            m.service_request_id,
            user.id,
          ],
          conn,
        );
        rujukanId = r.insertId;
      } else {
        await query('UPDATE rujukan SET status = ?, alasan_status = ?, stabilisasi = ? WHERE id = ?', [statusLokal, b.keputusan === 'TERIMA' ? null : b.alasan.slice(0, 255), b.keputusan === 'TUNDA' ? b.stabilisasi : null, rujukanId], conn);
      }
    }
    await query(
      `UPDATE rujukan_satusehat_masuk SET status = ?, alasan = ?, stabilisasi = ?, pasien_id = COALESCE(?, pasien_id), rujukan_id = ?, respon_terkirim = ?, respon_error = NULL,
              diputuskan_by = ?, diputuskan_at = NOW() WHERE id = ?`,
      [statusLokal, b.keputusan === 'TERIMA' ? null : b.alasan, b.keputusan === 'TUNDA' ? b.stabilisasi : null, pasienId ?? null, rujukanId ?? null, respon.terkirim ? 1 : 0, user.id, id],
      conn,
    );
  });
  return queryOne('SELECT * FROM rujukan_satusehat_masuk WHERE id = ?', [id]);
}

/** Bentuk kunjungan RJ/IGD dari rujukan masuk yang DITERIMA (RI: admisi lewat menu Rawat Inap lalu tautkan). */
export async function daftarDariMasuk(id, b, user) {
  await requireFase('rujukan');
  const m = await queryOne('SELECT * FROM rujukan_satusehat_masuk WHERE id = ?', [id]);
  if (!m) throw NotFound('Rujukan masuk');
  if (m.status !== 'DITERIMA') throw Conflict('Rujukan masuk harus DITERIMA sebelum didaftarkan');
  if (m.kunjungan_id) throw Conflict('Rujukan masuk sudah didaftarkan');
  if (!m.pasien_id) throw BadRequest('Rujukan masuk belum ditautkan ke pasien lokal');
  const asal = await queryOne('SELECT jenis_sarana FROM faskes_satusehat WHERE org_id = ?', [m.org_perujuk ?? '']);
  const k = await daftarKunjungan(
    {
      pasien_id: m.pasien_id,
      jenis: b.jenis,
      unit_id: b.unit_id,
      dokter_id: b.dokter_id ?? null,
      penjamin_id: b.penjamin_id,
      no_kartu: b.no_kartu ?? null,
      cara_masuk: ['101', '102', '103'].includes(String(asal?.jenis_sarana ?? '')) ? 'RUJUKAN_FKTP' : 'RUJUKAN_FKRTL',
      perujuk: (m.nama_perujuk ?? m.org_perujuk ?? 'SATUSEHAT Rujukan').slice(0, 150),
      no_rujukan: m.nomor_rujukan ? String(m.nomor_rujukan).slice(0, 40) : null,
      keluhan_utama: b.keluhan_utama ?? null,
      catatan: 'Rujukan masuk SATUSEHAT',
      is_prioritas: false,
      abaikan_kuota: false,
    },
    user,
  );
  await tautkan(id, k.id);
  return { kunjungan_id: k.id, no_registrasi: k.no_registrasi };
}

/** Tautkan rujukan masuk ke kunjungan yang sudah ada (mis. admisi rawat inap). */
export async function tautkan(id, kunjunganId) {
  const m = await queryOne('SELECT * FROM rujukan_satusehat_masuk WHERE id = ?', [id]);
  if (!m) throw NotFound('Rujukan masuk');
  if (m.status !== 'DITERIMA' && m.status !== 'DIDAFTARKAN') throw Conflict('Rujukan masuk harus DITERIMA');
  const k = await queryOne("SELECT id, pasien_id FROM kunjungan WHERE id = ? AND status <> 'BATAL'", [kunjunganId]);
  if (!k) throw NotFound('Kunjungan');
  if (Number(k.pasien_id) !== Number(m.pasien_id)) throw BadRequest('Kunjungan bukan milik pasien rujukan');
  await transaction(async (conn) => {
    await query("UPDATE rujukan_satusehat_masuk SET kunjungan_id = ?, status = 'DIDAFTARKAN', encounter_ok_at = NULL WHERE id = ?", [kunjunganId, id], conn);
    if (m.rujukan_id) await query('UPDATE rujukan SET kunjungan_id = ? WHERE id = ?', [kunjunganId, m.rujukan_id], conn);
  });
  return queryOne('SELECT * FROM rujukan_satusehat_masuk WHERE id = ?', [id]);
}

/**
 * Worker rujukan masuk: cari ServiceRequest (alur persetujuan) & pastikan Encounter.basedOn.
 * @returns {Promise<number>} jumlah baris diproses
 */
export async function workerMasuk(f) {
  let n = 0;
  // Alur RI/IGD: setelah menerima Task, perujuk mengirim ServiceRequest → cari untuk Encounter.basedOn.
  for (const m of await query("SELECT * FROM rujukan_satusehat_masuk WHERE sumber = 'TASK' AND service_request_id IS NULL AND status IN ('DITERIMA','DIDAFTARKAN') AND pasien_ihs IS NOT NULL AND updated_at >= DATE_SUB(NOW(), INTERVAL 14 DAY) LIMIT 20")) {
    const res = await fhirRequest('GET', `/ServiceRequest?subject=${encodeURIComponent(`Patient/${m.pasien_ihs}`)}&performer=${encodeURIComponent(`Organization/${f.orgId}`)}`, undefined, { cfg: f.ss });
    const sr = (res?.entry ?? [])
      .map((e) => e?.resource)
      .filter((x) => x?.resourceType === 'ServiceRequest' && x.id && SAFE_ID_RE.test(x.id) && (!m.careplan_id || (x.basedOn ?? []).some((bo) => bo?.reference === `CarePlan/${m.careplan_id}`)))
      .sort((a, b) => String(b.authoredOn ?? '').localeCompare(String(a.authoredOn ?? '')))[0];
    if (sr) {
      const baca = B.bacaServiceRequestMasuk(sr);
      await query('UPDATE rujukan_satusehat_masuk SET service_request_id = ?, nomor_rujukan = COALESCE(?, nomor_rujukan) WHERE id = ?', [sr.id, baca.nomor_rujukan, m.id]);
      if (m.rujukan_id) await query('UPDATE rujukan SET satusehat_id = ? WHERE id = ?', [sr.id, m.rujukan_id]);
      n++;
    }
  }
  // Encounter.basedOn = ServiceRequest permintaan rujukan.
  for (const m of await query("SELECT * FROM rujukan_satusehat_masuk WHERE status = 'DIDAFTARKAN' AND kunjungan_id IS NOT NULL AND service_request_id IS NOT NULL LIMIT 50")) {
    if (!(await perluCekEncounter(m.kunjungan_id, m.encounter_ok_at))) continue;
    const enc = await encounterKunjungan(m.kunjungan_id);
    if (!enc) continue;
    await pastikanElemenEncounter({ cfg: f.ss, encounterId: enc, path: 'basedOn', reference: `ServiceRequest/${m.service_request_id}` });
    await query('UPDATE rujukan_satusehat_masuk SET encounter_ok_at = ? WHERE id = ?', [sqlNow(), m.id]);
    n++;
  }
  return n;
}

/** Worker rujukan keluar & masuk (dipanggil worker paket B3). */
export async function workerRujukan() {
  const f = await faseAktif('rujukan');
  if (!f) return 0;
  let n = 0;
  for (const r of await query("SELECT rujukan_id FROM rujukan_satusehat WHERE status IN ('MENUNGGU_PERSETUJUAN','DISETUJUI') AND updated_at >= DATE_SUB(NOW(), INTERVAL 3 DAY) LIMIT 20")) {
    try {
      await cekPersetujuan(r.rujukan_id, null, f.ss);
      n++;
    } catch (err) {
      await simpanSs(r.rujukan_id, { pesan: `Cek persetujuan gagal: ${String(err.message).slice(0, 400)}` });
    }
  }
  try {
    n += await tarikMasuk(null, f);
    n += await workerMasuk(f);
  } catch (err) {
    console.error('[satusehat rujukan masuk]', err.message);
  }
  return n;
}
