/**
 * KEFARMASIAN SATUSEHAT (N2-15) — dokumen resep (DocumentReference) + Nomor Resep Nasional.
 *
 * Satu baris satusehat_resep_dokumen per resep yang MedicationRequest-nya sudah terkirim (fase OBAT).
 * Prasyarat playbook: Encounter, Observation BB & TB (fase INTI), MedicationRequest, IHS pasien &
 * dokter, tautan kop resep. Prasyarat yang belum lengkap DITUNGGU (cek ulang tiap 30 menit selama
 * 48 jam — mis. BB/TB rawat jalan baru terkirim saat pasien pulang), sesudahnya GAGAL dengan daftar
 * kekurangan dan dapat dikirim ulang petugas. Resep dibatalkan setelah terkirim → DocumentReference
 * di-PUT "entered-in-error".
 */
import { query, queryOne } from '../../db/pool.js';
import { Conflict, NotFound } from '../../core/errors.js';
import { getAllSettings } from '../pengaturan/pengaturan.routes.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { fhirRequest } from '../satusehat/satusehat.client.js';
import { bacaNomorResepNasional, buildDocumentReferenceResep, prasyaratResep, OBS_PENDUKUNG } from '../satusehat/builders/kefarmasian.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { KODE_LANJUT, faseAktif, requireFase } from './konfigurasi.js';
import { MAKS_PERCOBAAN, backoffMenit, bolehUlang, encounterKunjungan, idAman, idBalikan, ingatResource, potong, sqlAfter, sqlNow } from './bersama.js';

const TUNGGU_PRASYARAT_JAM = 48;

/** Antrekan resep (yang punya kunjungan) — aman diulang. */
export async function antrekanResep(resepId) {
  const r = await queryOne("SELECT id, kunjungan_id FROM resep WHERE id = ? AND kunjungan_id IS NOT NULL AND status <> 'BATAL'", [resepId]);
  if (!r) throw NotFound('Resep (dengan kunjungan)');
  await query('INSERT IGNORE INTO satusehat_resep_dokumen (resep_id, kunjungan_id) VALUES (?, ?)', [r.id, r.kunjungan_id]);
  return queryOne('SELECT * FROM satusehat_resep_dokumen WHERE resep_id = ?', [r.id]);
}

/** Pindai resep yang MedicationRequest-nya sudah terkirim tetapi belum diantrekan (worker otomatis). */
export async function pindaiResepBaru(limit = 200) {
  const r = await query(
    `INSERT IGNORE INTO satusehat_resep_dokumen (resep_id, kunjungan_id)
     SELECT DISTINCT re.id, re.kunjungan_id
       FROM satusehat_resource sr
       JOIN resep_item ri ON ri.id = sr.entitas_id
       JOIN resep re ON re.id = ri.resep_id
       LEFT JOIN satusehat_resep_dokumen d ON d.resep_id = re.id
      WHERE sr.entitas = 'resep_item' AND sr.resource_type = 'MedicationRequest'
        AND re.kunjungan_id IS NOT NULL AND re.status <> 'BATAL' AND d.id IS NULL
        AND sr.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
      LIMIT ?`,
    [limit],
  );
  return r.affectedRows;
}

/** Data resep untuk builder. */
export async function muatDataResep(resepId) {
  const r = await queryOne(
    `SELECT re.id, re.no_resep, re.kunjungan_id, re.status, re.waktu_resep, re.jenis,
            k.no_sep, k.status AS kunjungan_status, pj.jenis AS penjamin_jenis,
            p.id AS pasien_id, p.ihs_number AS pasien_ihs, p.nama AS pasien_nama,
            COALESCE(nd.ihs_id, nk.ihs_id) AS dokter_ihs, COALESCE(${NAMA_NAKES_SQL('nd')}, ${NAMA_NAKES_SQL('nk')}) AS dokter_nama
       FROM resep re
       JOIN kunjungan k ON k.id = re.kunjungan_id
       JOIN pasien p ON p.id = k.pasien_id
       JOIN penjamin pj ON pj.id = k.penjamin_id
       LEFT JOIN nakes nd ON nd.id = re.dokter_id
       LEFT JOIN nakes nk ON nk.id = k.dokter_id
      WHERE re.id = ?`,
    [resepId],
  );
  if (!r) throw NotFound('Resep');
  const [mr, obs, encounterId] = await Promise.all([
    query(
      `SELECT sr.resource_id FROM satusehat_resource sr JOIN resep_item ri ON ri.id = sr.entitas_id
        WHERE sr.entitas = 'resep_item' AND sr.resource_type = 'MedicationRequest' AND ri.resep_id = ? ORDER BY ri.id`,
      [resepId],
    ),
    query(`SELECT DISTINCT entitas FROM satusehat_resource WHERE kunjungan_id = ? AND resource_type = 'Observation' AND entitas IN (?)`, [r.kunjungan_id, OBS_PENDUKUNG.map((o) => o.kunci)]),
    encounterKunjungan(r.kunjungan_id),
  ]);
  return {
    resep: r,
    pasien: { id: r.pasien_id, ihs: r.pasien_ihs, nama: r.pasien_nama },
    dokter: { ihs: r.dokter_ihs, nama: r.dokter_nama },
    encounterId,
    mrIds: mr.map((x) => x.resource_id),
    obsTerkirim: new Set(obs.map((o) => o.entitas)),
  };
}

const tautanDari = (k) => ({ homepage: k.homepage_url, emergensi: k.kontak_emergensi_url, konfirmasi: k.konfirmasi_resep_url });

/** Pratinjau payload tanpa mengirim. */
export async function pratinjau(resepId) {
  const fase = await faseAktif('kefarmasian');
  const ss = fase?.ss ?? (await getIntegrasi('SATUSEHAT'));
  const k = fase?.k ?? (await getIntegrasi(KODE_LANJUT)).konfigurasi ?? {};
  const orgId = ss.konfigurasi?.organization_id ?? null;
  const d = await muatDataResep(resepId);
  const rs = (await getAllSettings()).rumah_sakit;
  const { missing, warnings } = prasyaratResep({ orgId, pasien: d.pasien, dokter: d.dokter, encounterId: d.encounterId, mrIds: d.mrIds, obsTerkirim: d.obsTerkirim, tautan: tautanDari(k), jenisPenjamin: d.resep.penjamin_jenis, noSep: d.resep.no_sep });
  const resource = missing.length
    ? null
    : buildDocumentReferenceResep({ orgId, resep: d.resep, pasien: d.pasien, dokter: d.dokter, encounterId: d.encounterId, mrIds: d.mrIds, jenisPenjamin: d.resep.penjamin_jenis, noSep: d.resep.no_sep, tautan: tautanDari(k), rsNama: rs?.nama });
  return { missing, warnings, resource };
}

async function simpan(id, patch) {
  const cols = Object.keys(patch);
  await query(`UPDATE satusehat_resep_dokumen SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [
    ...cols.map((c) => (patch[c] !== null && typeof patch[c] === 'object' ? JSON.stringify(patch[c]) : patch[c])),
    id,
  ]);
}

/**
 * Proses satu baris (diklaim atomik PENDING → PROSES).
 * @returns {Promise<string|null>} status akhir, null bila baris sedang diproses pihak lain
 */
export async function prosesResep(rowId, { penggunaId } = {}) {
  const klaim = await query("UPDATE satusehat_resep_dokumen SET status = 'PROSES' WHERE id = ? AND status = 'PENDING'", [rowId]);
  if (!klaim.affectedRows) return null;
  const row = await queryOne('SELECT * FROM satusehat_resep_dokumen WHERE id = ?', [rowId]);
  const fase = await faseAktif('kefarmasian');
  if (!fase) {
    await simpan(row.id, { status: 'PENDING', next_attempt_at: sqlAfter(30), last_error: 'Fase Kefarmasian SATUSEHAT belum aktif' });
    return 'PENDING';
  }
  const { ss: cfg, orgId, k } = fase;
  try {
    const d = await muatDataResep(row.resep_id);
    const rs = (await getAllSettings()).rumah_sakit;
    const input = { orgId, resep: d.resep, pasien: d.pasien, dokter: d.dokter, encounterId: d.encounterId, mrIds: d.mrIds, jenisPenjamin: d.resep.penjamin_jenis, noSep: d.resep.no_sep, tautan: tautanDari(k), rsNama: rs?.nama };

    // Resep dibatalkan setelah dokumen terkirim → tandai entered-in-error.
    if (d.resep.status === 'BATAL') {
      if (row.document_reference_id && d.mrIds.length) {
        const docId = idAman(row.document_reference_id, 'ID DocumentReference');
        const resource = { ...buildDocumentReferenceResep(input), id: docId, status: 'entered-in-error' };
        await fhirRequest('PUT', `/DocumentReference/${docId}`, resource, { cfg, penggunaId });
      }
      await simpan(row.id, { status: 'DILEWATI', catatan: ['Resep dibatalkan'], prasyarat: null, last_error: null });
      return 'DILEWATI';
    }

    const { missing, warnings } = prasyaratResep({ ...input, obsTerkirim: d.obsTerkirim });
    if (missing.length) {
      const umurJam = (Date.now() - new Date(String(row.created_at).replace(' ', 'T')).getTime()) / 3_600_000;
      const tunggu = umurJam < TUNGGU_PRASYARAT_JAM;
      await simpan(row.id, { status: tunggu ? 'PENDING' : 'GAGAL', next_attempt_at: sqlAfter(30), prasyarat: missing, catatan: warnings, last_error: 'Prasyarat data belum lengkap' });
      return tunggu ? 'PENDING' : 'GAGAL';
    }

    let docId = row.document_reference_id;
    if (!docId) {
      const resource = buildDocumentReferenceResep(input);
      await simpan(row.id, { last_payload: potong(resource) });
      const res = await fhirRequest('POST', '/DocumentReference', resource, { cfg, penggunaId });
      docId = idBalikan(res, 'DocumentReference');
      if (!docId) throw Object.assign(new Error('SATUSEHAT tidak mengembalikan ID DocumentReference'), { status: 502 });
      await ingatResource({ entitas: 'resep', entitasId: d.resep.id, type: 'DocumentReference', id: docId, kunjunganId: d.resep.kunjungan_id });
      await simpan(row.id, { document_reference_id: docId, last_response: potong(res) });
    }
    // Nomor Resep Nasional: GET DocumentReference by ID (playbook Gambar 3).
    const doc = await fhirRequest('GET', `/DocumentReference/${idAman(docId, 'ID DocumentReference')}`, undefined, { cfg, penggunaId });
    const nrn = bacaNomorResepNasional(doc, orgId);
    const catatan = [...warnings];
    if (!nrn) catatan.push('Nomor Resep Nasional belum tersedia pada balikan SATUSEHAT — akan dicek ulang');
    await simpan(row.id, {
      status: nrn ? 'TERKIRIM' : 'PENDING',
      next_attempt_at: sqlAfter(nrn ? 0 : 15),
      nomor_resep_nasional: nrn?.value ?? null,
      nrn_system: nrn?.system ?? null,
      terkirim_at: sqlNow(),
      attempts: row.attempts + 1,
      prasyarat: null,
      catatan,
      last_error: null,
      last_response: potong(doc),
    });
    return nrn ? 'TERKIRIM' : 'PENDING';
  } catch (err) {
    const attempts = row.attempts + 1;
    const final = !bolehUlang(err) || attempts >= MAKS_PERCOBAAN;
    await simpan(row.id, {
      status: final ? 'GAGAL' : 'PENDING',
      attempts,
      next_attempt_at: sqlAfter(backoffMenit(attempts)),
      last_error: String(err.message).slice(0, 2000),
      last_response: err.body ? potong(err.body) : row.last_response,
    });
    return final ? 'GAGAL' : 'PENDING';
  }
}

/** Kirim sekarang (tombol petugas): antrekan/reset lalu proses. */
export async function kirimSekarang(resepId, penggunaId) {
  await requireFase('kefarmasian');
  const row = await antrekanResep(resepId);
  if (row.status === 'PROSES') throw Conflict('Dokumen resep sedang dikirim — tunggu sebentar lalu muat ulang');
  if (row.status === 'TERKIRIM' && row.nomor_resep_nasional) return { ...row, status: 'TERKIRIM' };
  await query("UPDATE satusehat_resep_dokumen SET status = 'PENDING', attempts = 0, next_attempt_at = NOW(), last_error = NULL WHERE id = ? AND status <> 'PROSES'", [row.id]);
  const status = await prosesResep(row.id, { penggunaId });
  return { ...(await queryOne('SELECT * FROM satusehat_resep_dokumen WHERE id = ?', [row.id])), status_proses: status };
}

/** Worker: antrekan otomatis (bila diizinkan) & proses baris jatuh tempo. Resep BATAL yang sudah terkirim juga diproses. */
export async function workerKefarmasian(limit = 30) {
  const fase = await faseAktif('kefarmasian');
  if (!fase) return 0;
  await query("UPDATE satusehat_resep_dokumen SET status = 'PENDING' WHERE status = 'PROSES' AND updated_at < DATE_SUB(NOW(), INTERVAL 15 MINUTE)");
  if (fase.k.kefarmasian_otomatis) await pindaiResepBaru();
  await query(
    `UPDATE satusehat_resep_dokumen d JOIN resep r ON r.id = d.resep_id SET d.status = 'PENDING', d.next_attempt_at = NOW()
      WHERE r.status = 'BATAL' AND d.status = 'TERKIRIM'`,
  );
  const rows = await query("SELECT id FROM satusehat_resep_dokumen WHERE status = 'PENDING' AND next_attempt_at <= NOW() ORDER BY next_attempt_at LIMIT ?", [limit]);
  for (const r of rows) await prosesResep(r.id);
  return rows.length;
}
