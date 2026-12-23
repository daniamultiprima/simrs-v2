/**
 * TTE VIA SATUSEHAT (N2-16a) — Playbook TTE v1.1 (SANDBOX). Dokumen yang SUDAH final di SIMRS
 * (tte_dokumen DITANDATANGANI oleh PSrE, atau consent DITANDATANGANI) dikirim sesuai alur playbook:
 *   [Composition (+Consent)] / resource terkirim → Provenance (agen penanda tangan) → Task electronic-sign-doc
 *   → penanda tangan memindai QR "Task/{id}" di SATUSEHAT Mobile (SSM) → SSM PATCH Provenance & Task
 *   → SIMRS memantau GET Task/{id} (signed / rejected / exception).
 * Pemetaan jenis v2 → 23 jenis playbook ada di builders/tte.js (jenisBawaan / jenisBoleh).
 */
import { query, queryOne } from '../../db/pool.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { likeParam } from '../../core/http.js';
import { fhirRequest } from '../satusehat/satusehat.client.js';
import {
  JENIS_TTE, agenProvenance, bacaHasilTte, buildCompositionTte, buildConsentTte, buildProvenanceTte, buildTaskTte, jenisBawaan, jenisBoleh,
} from '../satusehat/builders/tte.js';
import { faseAktif, requireFase } from '../satusehat-interop/konfigurasi.js';
import { encounterKunjungan, idAman, idBalikan, parseJson, potong, sqlNow } from '../satusehat-interop/bersama.js';
import { isDiriSendiri } from '../consent/kecakapan.js';

export const SUMBER = ['TTE', 'CONSENT'];

/** Dokumen sumber (final) + penanda tangan yang dapat dirujuk. */
export async function muatSumber(sumber, id) {
  if (sumber === 'TTE') {
    const d = await queryOne(
      `SELECT d.id, d.jenis, d.judul, d.pasien_id, d.kunjungan_id, d.ref_tabel, d.ref_id, d.status, d.provider, d.hash_ttd, d.ditandatangani_at,
              n.ihs_id AS nakes_ihs, ${NAMA_NAKES_SQL('n')} AS nakes_nama, p.ihs_number AS pasien_ihs, p.nama AS pasien_nama
         FROM tte_dokumen d LEFT JOIN pengguna u ON u.id = d.penandatangan_id LEFT JOIN nakes n ON n.id = u.nakes_id
         LEFT JOIN pasien p ON p.id = d.pasien_id WHERE d.id = ?`,
      [id],
    );
    if (!d) throw NotFound('Dokumen TTE');
    if (d.status !== 'DITANDATANGANI') throw Conflict('Hanya dokumen yang sudah ditandatangani (final) yang dapat dikirim ke SATUSEHAT');
    return {
      sumber,
      id: d.id,
      jenis_v2: d.jenis,
      judul: d.judul,
      teks: `${d.judul}. Dokumen elektronik ditandatangani${d.provider ? ` melalui PSrE ${d.provider}` : ''}${d.ditandatangani_at ? ` pada ${d.ditandatangani_at}` : ''}${d.hash_ttd ? ` (SHA-256 ${d.hash_ttd})` : ''}.`,
      pasien: d.pasien_id ? { id: d.pasien_id, ihs: d.pasien_ihs, nama: d.pasien_nama } : null,
      kunjungan_id: d.kunjungan_id,
      waktu: d.ditandatangani_at,
      keputusan: 'SETUJU',
      nakes: d.nakes_ihs ? [{ ihs: d.nakes_ihs, nama: d.nakes_nama }] : [],
      pasienDefault: true,
      ref: { tabel: d.ref_tabel, id: d.ref_id },
    };
  }
  if (sumber === 'CONSENT') {
    const c = await queryOne(
      `SELECT c.id, c.jenis, c.judul, c.isi_snapshot, c.keputusan, c.penanda_tangan_hubungan, c.pasien_id, c.kunjungan_id, c.status, c.ditandatangani_at,
              n.ihs_id AS nakes_ihs, ${NAMA_NAKES_SQL('n')} AS nakes_nama, p.ihs_number AS pasien_ihs, p.nama AS pasien_nama
         FROM consent c JOIN pasien p ON p.id = c.pasien_id LEFT JOIN nakes n ON n.id = c.dokter_id WHERE c.id = ?`,
      [id],
    );
    if (!c) throw NotFound('Persetujuan (consent)');
    if (c.status !== 'DITANDATANGANI') throw Conflict('Hanya persetujuan yang sudah ditandatangani yang dapat dikirim ke SATUSEHAT');
    return {
      sumber,
      id: c.id,
      jenis_v2: c.jenis,
      judul: c.judul,
      teks: String(c.isi_snapshot ?? c.judul).slice(0, 20_000),
      pasien: { id: c.pasien_id, ihs: c.pasien_ihs, nama: c.pasien_nama },
      kunjungan_id: c.kunjungan_id,
      waktu: c.ditandatangani_at,
      keputusan: c.keputusan,
      nakes: c.nakes_ihs ? [{ ihs: c.nakes_ihs, nama: c.nakes_nama }] : [],
      pasienDefault: isDiriSendiri(c.penanda_tangan_hubungan),
      ref: { tabel: 'consent', id: c.id },
    };
  }
  throw BadRequest('Sumber dokumen tidak dikenal');
}

/** Resource SATUSEHAT yang SUDAH terkirim dan dapat menjadi target (jenis kelompok TARGET). */
export async function kandidatTarget(src, jenis) {
  const j = JENIS_TTE[jenis];
  if (j?.kelompok !== 'TARGET' || !src.kunjungan_id) return [];
  const kid = src.kunjungan_id;
  switch (jenis) {
    case 'RESUME':
      return query("SELECT resource_id AS id, 'Composition' AS type, 'Resume medis' AS label FROM satusehat_resource WHERE kunjungan_id = ? AND entitas = 'asesmen' AND resource_type = 'Composition'", [kid]);
    case 'LAB':
    case 'RAD':
      return query(
        `SELECT sr.resource_id AS id, 'DiagnosticReport' AS type, CONCAT(o.no_order, ' — ', l.nama) AS label, oi.id AS order_item_id
           FROM satusehat_resource sr JOIN order_penunjang_item oi ON oi.id = sr.entitas_id JOIN order_penunjang o ON o.id = oi.order_id JOIN layanan l ON l.id = oi.layanan_id
          WHERE sr.entitas = 'order_item' AND sr.resource_type = 'DiagnosticReport' AND o.kunjungan_id = ? AND o.jenis ${jenis === 'RAD' ? "= 'RADIOLOGI'" : "<> 'RADIOLOGI'"}
          ORDER BY o.id, oi.id`,
        [kid],
      );
    case 'RESEP':
      return query(
        `SELECT d.document_reference_id AS id, 'DocumentReference' AS type, CONCAT('Resep ', r.no_resep, COALESCE(CONCAT(' (NRN ', d.nomor_resep_nasional, ')'), '')) AS label, r.id AS resep_id
           FROM satusehat_resep_dokumen d JOIN resep r ON r.id = d.resep_id WHERE d.kunjungan_id = ? AND d.document_reference_id IS NOT NULL ORDER BY r.id`,
        [kid],
      );
    case 'SPRI':
      return query(
        `SELECT sr.resource_id AS id, 'ServiceRequest' AS type, CONCAT('SPRI ', b.nomor) AS label FROM satusehat_resource sr JOIN bpjs_dokumen b ON b.id = sr.entitas_id
          WHERE sr.entitas = 'bpjs_spri' AND sr.resource_type = 'ServiceRequest' AND (sr.kunjungan_id = ? OR b.kunjungan_id = ?)`,
        [kid, kid],
      );
    default:
      return [];
  }
}

/** Entry seksi Composition dari resource yang sudah terkirim (jenis kelompok COMPOSITION). */
async function entrySeksi(src) {
  if (!src.kunjungan_id) return {};
  const kid = src.kunjungan_id;
  const ref = (rows, type) => rows.map((r) => ({ reference: `${type}/${r.resource_id}` }));
  const [ttv, keluhan, alergi, diagnosis, penunjang] = await Promise.all([
    query("SELECT resource_id FROM satusehat_resource WHERE kunjungan_id = ? AND entitas LIKE 'tanda\\_vital:%' AND resource_type = 'Observation' ORDER BY id LIMIT 50", [kid]),
    query(
      `SELECT sr.resource_id FROM satusehat_resource sr JOIN kunjungan_terkode t ON t.id = sr.entitas_id
        WHERE sr.entitas = 'kunjungan_terkode' AND sr.resource_type = 'Condition' AND t.kunjungan_id = ? AND t.jenis = 'KELUHAN_UTAMA' LIMIT 10`,
      [kid],
    ),
    src.pasien?.id
      ? query("SELECT resource_id FROM satusehat_resource WHERE resource_type = 'AllergyIntolerance' AND kunjungan_id IN (SELECT id FROM kunjungan WHERE pasien_id = ?) LIMIT 50", [src.pasien.id])
      : [],
    query("SELECT resource_id FROM satusehat_resource WHERE kunjungan_id = ? AND entitas = 'diagnosa' AND resource_type = 'Condition' LIMIT 50", [kid]),
    query("SELECT resource_id FROM satusehat_resource WHERE kunjungan_id = ? AND entitas = 'hasil_lab' AND resource_type = 'Observation' LIMIT 50", [kid]),
  ]);
  return { TTV: ref(ttv, 'Observation'), KELUHAN: ref(keluhan, 'Condition'), ALERGI: ref(alergi, 'AllergyIntolerance'), DIAGNOSIS: ref(diagnosis, 'Condition'), PENUNJANG: ref(penunjang, 'Observation') };
}

const ringkasRow = (r) => r && { ...r, penanda_tangan: parseJson(r.penanda_tangan), prasyarat: parseJson(r.prasyarat), last_payload: undefined, last_response: undefined };

/** Detail untuk dialog kirim: jenis bawaan/pilihan, target, penanda tangan, status terakhir. */
export async function detail(sumber, id) {
  const src = await muatSumber(sumber, id);
  const row = await queryOne('SELECT * FROM satusehat_tte WHERE sumber = ? AND sumber_id = ?', [sumber, id]);
  const jenis = row?.jenis ?? jenisBawaan(sumber, src.jenis_v2);
  return {
    sumber: { sumber, id, jenis_v2: src.jenis_v2, judul: src.judul, kunjungan_id: src.kunjungan_id, pasien_ihs: src.pasien?.ihs ?? null, nakes: src.nakes, pasien_default: src.pasienDefault },
    jenis_bawaan: jenis,
    jenis_boleh: jenisBoleh(sumber, src.jenis_v2).map((k) => ({ kode: k, no: JENIS_TTE[k].no, nama: JENIS_TTE[k].nama, kelompok: JENIS_TTE[k].kelompok })),
    target: jenis ? await kandidatTarget(src, jenis) : [],
    satusehat: ringkasRow(row),
  };
}

async function simpan(id, patch) {
  const cols = Object.keys(patch);
  await query(`UPDATE satusehat_tte SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [
    ...cols.map((c) => (patch[c] !== null && typeof patch[c] === 'object' ? JSON.stringify(patch[c]) : patch[c])),
    id,
  ]);
}

/**
 * Kirim dokumen ke alur TTE SATUSEHAT. Langkah yang sudah berhasil (Composition/Consent/Provenance)
 * tidak diulang saat kirim ulang; setelah DITOLAK/GAGAL penandatanganan dibuat Provenance & Task baru.
 */
export async function kirim(sumber, id, b, user) {
  const { ss: cfg, orgId } = await requireFase('tte');
  const src = await muatSumber(sumber, id);
  const jenis = b.jenis ?? jenisBawaan(sumber, src.jenis_v2);
  if (!jenis || !JENIS_TTE[jenis]) throw BadRequest('Pilih jenis dokumen playbook TTE');
  if (!jenisBoleh(sumber, src.jenis_v2).includes(jenis)) throw BadRequest(`Jenis ${JENIS_TTE[jenis].nama} tidak sesuai dengan dokumen ${src.jenis_v2}`);
  const j = JENIS_TTE[jenis];
  if (!src.pasien?.ihs) throw BadRequest('Pasien belum memiliki IHS Number');
  const encounterId = src.kunjungan_id ? await encounterKunjungan(src.kunjungan_id) : null;
  if (src.kunjungan_id && !encounterId) throw BadRequest('Encounter kunjungan belum terkirim ke SATUSEHAT');

  await query('INSERT IGNORE INTO satusehat_tte (sumber, sumber_id, jenis, pasien_id, kunjungan_id, created_by) VALUES (?, ?, ?, ?, ?, ?)', [sumber, id, jenis, src.pasien.id, src.kunjungan_id, user.id]);
  let row = await queryOne('SELECT * FROM satusehat_tte WHERE sumber = ? AND sumber_id = ?', [sumber, id]);
  if (['PROSES', 'MENUNGGU_TTD', 'DITANDATANGANI'].includes(row.status)) throw Conflict(`Dokumen sudah ${row.status === 'DITANDATANGANI' ? 'ditandatangani di SATUSEHAT' : 'dalam proses penandatanganan SATUSEHAT'}`);
  if (row.jenis !== jenis && (row.composition_id || row.target_id)) throw Conflict('Jenis dokumen tidak bisa diganti setelah dokumen terkirim ke SATUSEHAT');
  const klaim = await query("UPDATE satusehat_tte SET status = 'PROSES', jenis = ? WHERE id = ? AND status NOT IN ('PROSES','MENUNGGU_TTD','DITANDATANGANI')", [jenis, row.id]);
  if (!klaim.affectedRows) throw Conflict('Dokumen sedang diproses — muat ulang');
  // Penandatanganan ulang setelah ditolak/gagal → Provenance & Task baru.
  if (['DITOLAK', 'GAGAL_TTD'].includes(row.status)) {
    await simpan(row.id, { provenance_id: null, task_id: null, hasil_kode: null });
    row = { ...row, provenance_id: null, task_id: null };
  }

  try {
    const { agent, penanda, warnings } = agenProvenance(jenis, { nakes: src.nakes, pasien: src.pasien, pasienMenandatangani: b.pasien_menandatangani ?? src.pasienDefault });
    if (!agent.length) throw BadRequest(`Tidak ada penanda tangan yang dapat dirujuk: ${warnings.join('; ')}`);
    await simpan(row.id, { penanda_tangan: penanda, prasyarat: warnings.length ? warnings : null });
    const targets = [];
    if (j.kelompok === 'TARGET') {
      const pilihan = await kandidatTarget(src, jenis);
      const t = row.target_id ? pilihan.find((x) => x.id === row.target_id) : b.target_id ? pilihan.find((x) => x.id === b.target_id) : pilihan.length === 1 ? pilihan[0] : null;
      if (!t) throw BadRequest(pilihan.length ? 'Pilih resource SATUSEHAT yang ditandatangani' : `${j.nama} kunjungan ini belum terkirim ke SATUSEHAT (${j.target}) — kirim fase terkait dulu`);
      targets.push({ reference: `${t.type}/${idAman(t.id)}` });
      await simpan(row.id, { target_type: t.type, target_id: t.id });
    } else {
      let compId = row.composition_id;
      if (!compId) {
        const komposisi = buildCompositionTte({
          orgId, jenis, pasien: src.pasien, encounterId, penulis: src.nakes[0], judul: src.judul, teks: src.teks, waktu: src.waktu,
          seksiEntry: j.kelompok === 'COMPOSITION' ? await entrySeksi(src) : {}, identifierValue: `TTE-${sumber}-${id}`,
        });
        await simpan(row.id, { last_payload: potong(komposisi) });
        const res = await fhirRequest('POST', '/Composition', komposisi, { cfg, penggunaId: user.id });
        compId = idBalikan(res, 'Composition');
        if (!compId) throw BadRequest('SATUSEHAT tidak mengembalikan ID Composition');
        await simpan(row.id, { composition_id: compId, target_type: 'Composition', target_id: compId });
      }
      targets.push({ reference: `Composition/${compId}` });
      if (j.kelompok === 'CONSENT') {
        let consentId = row.consent_id;
        if (!consentId) {
          const consent = buildConsentTte({ orgId, jenis, pasien: src.pasien, compositionRef: { reference: `Composition/${compId}` }, waktu: src.waktu, keputusan: src.keputusan, identifierValue: `TTE-${sumber}-${id}` });
          await simpan(row.id, { last_payload: potong(consent) });
          const res = await fhirRequest('POST', '/Consent', consent, { cfg, penggunaId: user.id });
          consentId = idBalikan(res, 'Consent');
          if (!consentId) throw BadRequest('SATUSEHAT tidak mengembalikan ID Consent');
          await simpan(row.id, { consent_id: consentId });
        }
        targets.push({ reference: `Consent/${consentId}` });
      }
    }
    let provId = row.provenance_id;
    if (!provId) {
      const prov = buildProvenanceTte({ targets, agent });
      await simpan(row.id, { last_payload: potong(prov) });
      const res = await fhirRequest('POST', '/Provenance', prov, { cfg, penggunaId: user.id });
      provId = idBalikan(res, 'Provenance');
      if (!provId) throw BadRequest('SATUSEHAT tidak mengembalikan ID Provenance');
      await simpan(row.id, { provenance_id: provId });
    }
    const ownerNakes = agent.find((a) => a.who.reference.startsWith('Practitioner/'))?.who;
    const task = buildTaskTte({ orgId, provenanceId: provId, pasien: src.pasien, encounterId, namaDokumen: `${j.nama}: ${src.judul}`, owner: ownerNakes });
    await simpan(row.id, { last_payload: potong(task) });
    const res = await fhirRequest('POST', '/Task', task, { cfg, penggunaId: user.id });
    const taskId = idBalikan(res, 'Task');
    if (!taskId) throw BadRequest('SATUSEHAT tidak mengembalikan ID Task');
    await simpan(row.id, { task_id: taskId, status: 'MENUNGGU_TTD', pesan: 'Pindai QR dengan aplikasi SATUSEHAT Mobile untuk menandatangani', last_response: potong(res), dicek_at: null, selesai_at: null });
  } catch (err) {
    await simpan(row.id, { status: 'GAGAL', pesan: String(err.message).slice(0, 1000), last_response: err.body ? potong(err.body) : null });
    throw err;
  }
  return detail(sumber, id);
}

/** Cek status penandatanganan (GET Task). */
export async function cekStatus(rowId, penggunaId, cfgArg = null) {
  const row = await queryOne('SELECT * FROM satusehat_tte WHERE id = ?', [rowId]);
  if (!row) throw NotFound('TTE SATUSEHAT');
  if (!row.task_id) throw BadRequest('Task penandatanganan belum dibuat');
  const cfg = cfgArg ?? (await requireFase('tte')).ss;
  const t = await fhirRequest('GET', `/Task/${idAman(row.task_id, 'ID Task')}`, undefined, { cfg, penggunaId });
  const h = bacaHasilTte(t);
  const selesai = h.status !== 'MENUNGGU_TTD';
  await simpan(row.id, {
    status: h.status,
    hasil_kode: h.kode,
    dicek_at: sqlNow(),
    ...(selesai ? { selesai_at: sqlNow(), pesan: { DITANDATANGANI: 'Berhasil ditandatangani di SATUSEHAT', DITOLAK: 'Ditolak oleh penanda tangan', GAGAL_TTD: 'Penandatanganan gagal (exception) — kirim ulang' }[h.status] } : {}),
  });
  return ringkasRow(await queryOne('SELECT * FROM satusehat_tte WHERE id = ?', [row.id]));
}

/** Daftar dokumen final (TTE & consent) beserta status TTE SATUSEHAT. */
export async function daftar({ status, sumber, q, paging }) {
  const where = ['1=1'];
  const params = [];
  if (status === 'BELUM') where.push('s.id IS NULL');
  else if (status) {
    where.push('s.status = ?');
    params.push(status);
  }
  if (SUMBER.includes(sumber)) {
    where.push('x.sumber = ?');
    params.push(sumber);
  }
  if (q) {
    where.push('(x.judul LIKE ? OR p.nama LIKE ? OR p.no_rm LIKE ?)');
    params.push(likeParam(q), likeParam(q.toUpperCase()), likeParam(q));
  }
  const sub = `(SELECT 'TTE' COLLATE utf8mb4_unicode_ci AS sumber, d.id AS sumber_id, d.jenis COLLATE utf8mb4_unicode_ci AS jenis_v2, d.judul, d.pasien_id, d.kunjungan_id, d.ditandatangani_at AS waktu
                  FROM tte_dokumen d WHERE d.status = 'DITANDATANGANI' AND d.pasien_id IS NOT NULL
                UNION ALL
                SELECT 'CONSENT', c.id, c.jenis, c.judul, c.pasien_id, c.kunjungan_id, c.ditandatangani_at FROM consent c WHERE c.status = 'DITANDATANGANI') x`;
  const from = `FROM ${sub} JOIN pasien p ON p.id = x.pasien_id LEFT JOIN kunjungan k ON k.id = x.kunjungan_id
                LEFT JOIN satusehat_tte s ON s.sumber = x.sumber AND s.sumber_id = x.sumber_id`;
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(
      `SELECT x.*, p.nama AS pasien_nama, p.no_rm, k.no_registrasi, s.id AS ss_id, s.jenis, s.status AS ss_status, s.task_id, s.pesan, s.hasil_kode, s.updated_at AS ss_updated_at
         ${from} ${w} ORDER BY x.waktu DESC, x.sumber_id DESC LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total ${from} ${w}`, params),
  ]);
  return { rows: rows.map((r) => ({ ...r, jenis: r.jenis ?? jenisBawaan(r.sumber, r.jenis_v2) })), total: count.total };
}

/** Worker: pantau Task yang menunggu tanda tangan (tiap 5 menit, 30 hari). */
export async function workerTte(limit = 30) {
  const f = await faseAktif('tte');
  if (!f) return 0;
  await query("UPDATE satusehat_tte SET status = 'GAGAL', pesan = 'Proses terhenti (server dimulai ulang) — kirim ulang' WHERE status = 'PROSES' AND updated_at < DATE_SUB(NOW(), INTERVAL 15 MINUTE)");
  const rows = await query(
    `SELECT id FROM satusehat_tte WHERE status = 'MENUNGGU_TTD' AND task_id IS NOT NULL AND created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
        AND (dicek_at IS NULL OR dicek_at < DATE_SUB(NOW(), INTERVAL 5 MINUTE)) ORDER BY dicek_at IS NOT NULL, dicek_at LIMIT ?`,
    [limit],
  );
  for (const r of rows) {
    try {
      await cekStatus(r.id, null, f.ss);
    } catch (err) {
      await query('UPDATE satusehat_tte SET pesan = ?, dicek_at = NOW() WHERE id = ?', [`Cek status gagal: ${String(err.message).slice(0, 500)}`, r.id]);
    }
  }
  return rows.length;
}

