/**
 * LAYANAN SATUSEHAT — antrean kirim, worker, siklus Encounter, sinkron master
 * (IHS pasien & nakes, Organization sub-unit, Location).
 *
 * Alur kirim per kunjungan (lihat docs/SATUSEHAT.md):
 *   kunjungan.dibuat / dimulai / batal → fase ENCOUNTER: POST Encounter "arrived"
 *       (RI: "in-progress"), lalu PUT saat status berubah (in-progress / cancelled).
 *       Prasyarat kurang (IHS pasien/DPJP, Location) → DILEWATI tanpa error; data
 *       tetap terkirim lengkap saat pulang.
 *   kunjungan.selesai → fase INTI..RESUME:
 *       INTI = bundle Condition + Observation TTV + Procedure, lalu PUT Encounter
 *       "finished" + diagnosis. Bila Encounter belum pernah terkirim, Encounter
 *       "finished" ikut di dalam bundle (pola bundle resmi).
 *   Worker (tiap 2 menit) memproses baris PENDING yang jatuh tempo.
 *   Gagal jaringan/5xx/429 → dicoba lagi (backoff 2,4,8,... menit, maks 8x).
 *   Gagal DATA (4xx / prasyarat kurang) → GAGAL; petugas melengkapi lalu "Kirim ulang".
 * Idempotensi: data yang tercatat di satusehat_resource tidak dikirim lagi;
 * Encounter dicari dulu berdasarkan identifier no. registrasi sebelum dibuat.
 */
import { query, queryOne } from '../../db/pool.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { env } from '../../config/env.js';
import { getIntegrasi, requireIntegrasi } from '../../core/integrasi.js';
import { JENIS_UNIT_RAWAT, SQL_JENIS_RAWAT } from '../rawat-inap/jenis-unit.js';
import { CS, SAFE_ID_RE, SYS, fhirDate, parseResponseRef } from './fhir.util.js';
import {
  ALL_PHASES, PHASES, PHASE_ORDER, buildEncounter, buildLocation, buildNewbornPatient, buildOrganizationUnit,
  diagnosisRefsFromSent, encounterPrereq, statusEncounter,
} from './bundle.builder.js';
import { loadKunjunganData, loadSentMap } from './satusehat.data.js';
import { fhirRequest, SatusehatError } from './satusehat.client.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';

export const MAX_ATTEMPTS = 8;

/** Buat baris antrean fase klinis (yang sudah ada tidak diubah). */
export async function enqueue(kunjunganId, fases = PHASE_ORDER) {
  for (const fase of fases) {
    await query('INSERT IGNORE INTO satusehat_antrian (kunjungan_id, resource) VALUES (?, ?)', [kunjunganId, fase]);
  }
}

/** Antrekan sinkron status Encounter (dipanggil saat daftar / mulai / batal). */
export async function enqueueEncounter(kunjunganId) {
  await query('INSERT IGNORE INTO satusehat_antrian (kunjungan_id, resource) VALUES (?, ?)', [kunjunganId, 'ENCOUNTER']);
  await query(
    "UPDATE satusehat_antrian SET status = 'PENDING', attempts = 0, next_attempt_at = NOW(), last_error = NULL, prasyarat = NULL WHERE kunjungan_id = ? AND resource = 'ENCOUNTER' AND status <> 'PROSES'",
    [kunjunganId],
  );
}

/**
 * Data SUSULAN setelah pasien pulang — mis. obat RJ diserahkan setelah dokter menutup kunjungan,
 * hasil lab/radiologi menyusul, surat kontrol/SPRI terbit belakangan, diagnosis ditambah koder.
 * Fase klinis dibangun sekali saat pulang, sehingga tanpa ini data tersebut tidak pernah terkirim.
 * Hanya untuk kunjungan SELESAI (sebelum pulang semuanya ikut terkirim saat kunjungan.selesai).
 * Aman diulang: resource yang sudah punya ID tidak dikirim lagi (satusehat_resource).
 * @returns {Promise<boolean>} true bila ada fase yang diantrekan ulang
 */
export async function antrekanSusulan(kunjunganId, fases) {
  const k = await queryOne('SELECT status FROM kunjungan WHERE id = ?', [kunjunganId]);
  if (k?.status !== 'SELESAI' || !fases?.length) return false;
  const r = await query(
    `UPDATE satusehat_antrian SET status = 'PENDING', attempts = 0, next_attempt_at = NOW(), last_error = NULL, prasyarat = NULL
      WHERE kunjungan_id = ? AND resource IN (?) AND status IN ('DILEWATI','TERKIRIM','GAGAL')`,
    [kunjunganId, fases],
  );
  return r.affectedRows > 0;
}

/** Tandai ulang satu baris (atau semua fase kunjungan) agar dikirim lagi. */
export async function resetAntrian({ id, kunjunganId }) {
  if (id) {
    const r = await query("UPDATE satusehat_antrian SET status = 'PENDING', attempts = 0, next_attempt_at = NOW(), last_error = NULL, prasyarat = NULL WHERE id = ? AND status <> 'PROSES'", [id]);
    if (!r.affectedRows) {
      const ada = await queryOne('SELECT status FROM satusehat_antrian WHERE id = ?', [id]);
      if (!ada) throw NotFound('Antrean SATUSEHAT');
      throw Conflict('Baris ini sedang dikirim ke SATUSEHAT — tunggu sebentar lalu muat ulang');
    }
    return;
  }
  await enqueue(kunjunganId);
  // TERKIRIM juga diproses ulang: data yang ditambahkan setelah pengiriman (mis.
  // TTV/diagnosis susulan) ikut terkirim; data lama tidak terduplikasi (idempoten).
  await query("UPDATE satusehat_antrian SET status = 'PENDING', attempts = 0, next_attempt_at = NOW(), last_error = NULL, prasyarat = NULL WHERE kunjungan_id = ? AND status IN ('GAGAL','DILEWATI','PENDING','TERKIRIM')", [kunjunganId]);
}

/** ID resource pertama bertipe tertentu dari searchset (abaikan entry OperationOutcome, mode "outcome"). */
const idPertama = (res, type) => (res?.entry ?? []).find((e) => e?.resource?.id && (!e.resource.resourceType || e.resource.resourceType === type))?.resource?.id ?? null;

const backoffMinutes = (attempts) => Math.min(360, 2 ** attempts);

async function saveResult(row, patch) {
  const cols = Object.keys(patch);
  await query(`UPDATE satusehat_antrian SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [
    ...cols.map((c) => (patch[c] !== null && typeof patch[c] === 'object' ? JSON.stringify(patch[c]) : patch[c])),
    row.id,
  ]);
}

/** Cari Encounter yang mungkin sudah pernah terkirim (mis. timeout setelah server menyimpan). */
async function findExistingEncounter(cfg, noRegistrasi) {
  try {
    const sys = SYS.encounter(cfg.konfigurasi.organization_id);
    const res = await fhirRequest('GET', `/Encounter?identifier=${encodeURIComponent(`${sys}|${noRegistrasi}`)}`, undefined, { cfg });
    const id = idPertama(res, 'Encounter') ?? null;
    return id && SAFE_ID_RE.test(id) ? id : null;
  } catch {
    return null; // pencarian gagal bukan alasan menunda pengiriman
  }
}

/** Lengkapi IHS pasien otomatis dari NIK bila belum ada (tidak pernah melempar). */
async function autoIhsPasien(data, penggunaId) {
  if (data.pasien?.ihs) return;
  try {
    const out = await syncPasienIhs(data.pasien.id, penggunaId);
    if (out.ihs_number) data.pasien.ihs = out.ihs_number;
  } catch {
    /* prasyarat akan melaporkan IHS kosong */
  }
}

async function rememberResource(meta, resourceId, kunjunganId, status = null) {
  await query(
    `INSERT INTO satusehat_resource (entitas, entitas_id, resource_type, resource_id, status_terkirim, kunjungan_id) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE resource_id = VALUES(resource_id), status_terkirim = COALESCE(VALUES(status_terkirim), status_terkirim)`,
    [meta.entitas, meta.entitas_id, meta.resourceType, resourceId, status ?? meta.status ?? null, kunjunganId],
  );
}

/** PUT Encounter (resource lengkap + id) & catat status terakhir. */
async function putEncounter(cfg, data, encounterId, resource, penggunaId) {
  if (!SAFE_ID_RE.test(String(encounterId))) throw new SatusehatError(422, 'ID Encounter tidak valid');
  const res = await fhirRequest('PUT', `/Encounter/${encounterId}`, { ...resource, id: encounterId }, { cfg, penggunaId });
  await rememberResource({ entitas: 'kunjungan', entitas_id: data.kunjungan.id, resourceType: 'Encounter' }, encounterId, data.kunjungan.id, resource.status);
  return res;
}

// ---- Fase ENCOUNTER ---------------------------------------------------------
async function processEncounter(row, cfg, penggunaId) {
  const data = await loadKunjunganData(row.kunjungan_id);
  const k = data.kunjungan;
  const status = statusEncounter(k.jenis, k.status);
  const sm = await loadSentMap(k.id, data.pasien.id);

  if (status === 'finished') {
    // Status akhir dikirim oleh fase INTI (bersama diagnosis).
    await saveResult(row, { status: sm.encounterId ? 'TERKIRIM' : 'DILEWATI', catatan: ['Status "finished" & diagnosis dikirim pada fase INTI'], prasyarat: null, last_error: null });
    return sm.encounterId ? 'TERKIRIM' : 'DILEWATI';
  }
  if (status === 'cancelled' && !sm.encounterId) {
    await saveResult(row, { status: 'DILEWATI', catatan: ['Kunjungan batal sebelum Encounter terkirim'], prasyarat: null, last_error: null });
    return 'DILEWATI';
  }
  await autoIhsPasien(data, penggunaId);
  const ctx = { orgId: cfg.konfigurasi.organization_id };
  const missing = encounterPrereq(data, ctx);
  if (missing.length) {
    await saveResult(row, {
      status: 'DILEWATI',
      prasyarat: missing,
      catatan: ['Encounter belum dapat dibuat saat ini — akan dikirim lengkap saat pasien pulang (fase INTI) setelah data dilengkapi'],
      last_error: null,
    });
    return 'DILEWATI';
  }

  let encounterId = sm.encounterId ?? (k.no_registrasi ? await findExistingEncounter(cfg, k.no_registrasi) : null);
  if (encounterId && sm.encounterId && sm.encounterStatus === status) {
    await saveResult(row, { status: 'TERKIRIM', catatan: [`Encounter sudah berstatus ${status}`], prasyarat: null, last_error: null });
    return 'TERKIRIM';
  }
  const { resource, warnings } = buildEncounter(data, ctx, { status });
  await saveResult(row, { last_bundle: JSON.stringify(resource) });
  let res;
  if (!encounterId) {
    res = await fhirRequest('POST', '/Encounter', resource, { cfg, penggunaId });
    encounterId = res?.id;
    if (!encounterId || !SAFE_ID_RE.test(encounterId)) throw new SatusehatError(502, 'SATUSEHAT tidak mengembalikan ID Encounter');
    await rememberResource({ entitas: 'kunjungan', entitas_id: k.id, resourceType: 'Encounter' }, encounterId, k.id, status);
  } else {
    res = await putEncounter(cfg, data, encounterId, resource, penggunaId);
  }
  await saveResult(row, {
    status: 'TERKIRIM',
    terkirim_at: sqlNow(),
    attempts: row.attempts + 1,
    last_error: null,
    prasyarat: null,
    catatan: [`Encounter ${status}`, ...warnings],
    last_response: JSON.stringify(res ?? null).slice(0, 60_000),
    resource_ids: [{ type: 'Encounter', id: encounterId, entitas: 'kunjungan', entitas_id: k.id, status }],
  });
  // Status kunjungan berubah selama pengiriman (mis. "mulai dilayani"/"batal" saat POST
  // berjalan; enqueueEncounter tidak menyentuh baris PROSES) → antrekan lagi agar tidak hilang.
  const kini = await queryOne('SELECT jenis, status FROM kunjungan WHERE id = ?', [k.id]);
  const statusKini = kini ? statusEncounter(kini.jenis, kini.status) : status;
  if (statusKini !== status && statusKini !== 'finished') {
    await saveResult(row, { status: 'PENDING', next_attempt_at: sqlNow(), attempts: 0 });
    return 'PENDING';
  }
  return 'TERKIRIM';
}

/**
 * Proses satu baris antrean. Mengembalikan status akhir.
 * Baris "diklaim" atomik (PENDING → PROSES) agar dua worker tidak memproses baris yang sama.
 */
export async function processRow(rowId, { penggunaId } = {}) {
  const claim = await query("UPDATE satusehat_antrian SET status = 'PROSES' WHERE id = ? AND status = 'PENDING'", [rowId]);
  if (!claim.affectedRows) return null;
  const row = await queryOne('SELECT * FROM satusehat_antrian WHERE id = ?', [rowId]);

  try {
    const cfg = await getIntegrasi('SATUSEHAT');
    if (!cfg.aktif) {
      await saveResult(row, { status: 'PENDING', next_attempt_at: sqlAfter(30), last_error: 'Integrasi SATUSEHAT belum aktif' });
      return 'PENDING';
    }
    if (row.resource === 'ENCOUNTER') return await processEncounter(row, cfg, penggunaId);

    const data = await loadKunjunganData(row.kunjungan_id);
    const sm = await loadSentMap(row.kunjungan_id, data.pasien.id);
    const { sent, sentIds } = sm;
    let encounterId = sm.encounterId;

    // Fase selain INTI menunggu Encounter. Tidak dihitung sebagai percobaan.
    if (row.resource !== 'INTI' && !encounterId) {
      await saveResult(row, { status: 'PENDING', next_attempt_at: sqlAfter(5), last_error: 'Menunggu fase INTI (Encounter) terkirim' });
      return 'PENDING';
    }
    if (row.resource === 'INTI') {
      // Jangan berlomba dengan fase ENCOUNTER yang sedang mengirim (cegah Encounter ganda).
      const enc = await queryOne("SELECT status FROM satusehat_antrian WHERE kunjungan_id = ? AND resource = 'ENCOUNTER'", [row.kunjungan_id]);
      if (enc?.status === 'PROSES') {
        await saveResult(row, { status: 'PENDING', next_attempt_at: sqlAfter(1), last_error: 'Menunggu fase ENCOUNTER selesai' });
        return 'PENDING';
      }
      await autoIhsPasien(data, penggunaId);
      if (!encounterId && data.kunjungan.no_registrasi) {
        encounterId = await findExistingEncounter(cfg, data.kunjungan.no_registrasi);
        if (encounterId) await rememberResource({ entitas: 'kunjungan', entitas_id: data.kunjungan.id, resourceType: 'Encounter' }, encounterId, data.kunjungan.id);
      }
    }

    const ctx = { orgId: cfg.konfigurasi.organization_id, sent, sentIds, encounterId };
    const built = PHASES[row.resource](data, ctx);
    if (built.missing.length) {
      await saveResult(row, { status: 'GAGAL', prasyarat: built.missing, catatan: built.warnings, last_error: 'Prasyarat data belum lengkap' });
      return 'GAGAL';
    }

    // INTI dengan Encounter yang sudah ada → PUT "finished" bila belum / ada diagnosis baru.
    const perluPutFinished = row.resource === 'INTI' && encounterId && (sm.encounterStatus !== 'finished' || built.meta.some((m) => m.resourceType === 'Condition'));

    const patches = built.patches ?? [];
    if (!built.bundle && !perluPutFinished && !patches.length) {
      // Tidak ada data untuk fase ini (mis. tanpa resep) atau semua sudah terkirim.
      const pernah = Array.isArray(row.resource_ids) && row.resource_ids.length > 0;
      const st = pernah || (row.resource === 'INTI' && encounterId) ? 'TERKIRIM' : 'DILEWATI';
      await saveResult(row, { status: st, catatan: built.warnings, prasyarat: null, last_error: null });
      return st;
    }

    const ids = [];
    let res = null;
    if (built.bundle) {
      await saveResult(row, { last_bundle: JSON.stringify(built.bundle) });
      res = await fhirRequest('POST', '', built.bundle, { cfg, penggunaId });
      (res?.entry ?? []).forEach((entry, i) => {
        const r = parseResponseRef(entry);
        const m = built.meta[i];
        if (r && m && SAFE_ID_RE.test(r.id)) ids.push({ ...m, resource_id: r.id });
      });
      for (const it of ids) await rememberResource(it, it.resource_id, data.kunjungan.id, it.status ?? null);
    }
    // Perubahan status resource yang sudah ada (mis. EpisodeOfCare ANC → finished) lewat JSON Patch.
    for (const pt of patches) {
      const r = await fhirRequest('PATCH', pt.path, pt.ops, { cfg, penggunaId, contentType: 'application/json-patch+json' });
      await rememberResource(pt.meta, pt.meta.id, data.kunjungan.id);
      ids.push({ ...pt.meta, resource_id: pt.meta.id });
      res = res ? { bundle: res, patch: r } : { patch: r };
    }
    if (perluPutFinished) {
      const sm2 = await loadSentMap(row.kunjungan_id, data.pasien.id);
      const { resource } = buildEncounter(data, ctx, { status: 'finished', diagnosis: diagnosisRefsFromSent(data, sm2.sentIds) });
      if (!built.bundle) await saveResult(row, { last_bundle: JSON.stringify(resource) });
      const putRes = await putEncounter(cfg, data, encounterId, resource, penggunaId);
      res = res ? { bundle: res, encounter: putRes } : putRes;
      ids.push({ resourceType: 'Encounter', resource_id: encounterId, entitas: 'kunjungan', entitas_id: data.kunjungan.id });
    }
    await saveResult(row, {
      status: 'TERKIRIM',
      terkirim_at: sqlNow(),
      attempts: row.attempts + 1,
      last_error: null,
      prasyarat: null,
      catatan: built.warnings,
      last_response: JSON.stringify(res).slice(0, 60_000),
      resource_ids: [...(Array.isArray(row.resource_ids) ? row.resource_ids : []), ...ids.map((x) => ({ type: x.resourceType, id: x.resource_id, entitas: x.entitas, entitas_id: x.entitas_id }))],
    });
    return 'TERKIRIM';
  } catch (err) {
    const attempts = row.attempts + 1;
    const retryable = err instanceof SatusehatError ? err.retryable : !(err.status >= 400 && err.status < 500);
    const final = !retryable || attempts >= MAX_ATTEMPTS;
    await saveResult(row, {
      status: final ? 'GAGAL' : 'PENDING',
      attempts,
      next_attempt_at: sqlAfter(backoffMinutes(attempts)),
      last_error: String(err.message).slice(0, 2000),
      last_response: err.body ? JSON.stringify(err.body).slice(0, 60_000) : null,
    });
    return final ? 'GAGAL' : 'PENDING';
  }
}

const p2 = (n) => String(n).padStart(2, '0');
/**
 * Format DATETIME dalam zona DB_TIMEZONE — sama dengan NOW() sesi MySQL (pool menyetel
 * time_zone = DB_TIMEZONE). Memakai jam lokal proses Node akan menggeser jadwal coba
 * ulang bila TZ server ≠ DB_TIMEZONE (mis. server UTC → backoff "lewat" 7 jam lebih awal).
 */
export function fmt(d) {
  const off = String(env.DB_TIMEZONE ?? '+00:00').match(/^([+-])(\d{2}):(\d{2})$/);
  const offMin = off ? (off[1] === '-' ? -1 : 1) * (Number(off[2]) * 60 + Number(off[3])) : 0;
  const x = new Date(d.getTime() + offMin * 60_000);
  return `${x.getUTCFullYear()}-${p2(x.getUTCMonth() + 1)}-${p2(x.getUTCDate())} ${p2(x.getUTCHours())}:${p2(x.getUTCMinutes())}:${p2(x.getUTCSeconds())}`;
}
const sqlNow = () => fmt(new Date());
const sqlAfter = (minutes) => fmt(new Date(Date.now() + minutes * 60_000));

const orderFase = () => `FIELD(resource, ${ALL_PHASES.map(() => '?').join(',')})`;

/** Proses semua baris PENDING satu kunjungan secara berurutan (dipanggil dari event). */
export async function prosesKunjungan(kunjunganId, { penggunaId } = {}) {
  const cfg = await getIntegrasi('SATUSEHAT');
  if (!cfg.aktif) return {};
  const rows = await query(`SELECT id, resource FROM satusehat_antrian WHERE kunjungan_id = ? AND status = 'PENDING' ORDER BY ${orderFase()}`, [kunjunganId, ...ALL_PHASES]);
  const hasil = {};
  for (const r of rows) hasil[r.resource] = (await processRow(r.id, { penggunaId })) ?? 'SEDANG_DIPROSES';
  return hasil;
}

/** Kirim semua fase satu kunjungan sekarang (berurutan), dipakai tombol "Kirim sekarang". */
export async function kirimSekarang(kunjunganId, penggunaId) {
  const k = await queryOne('SELECT id, status FROM kunjungan WHERE id = ?', [kunjunganId]);
  if (!k) throw NotFound('Kunjungan');
  await requireIntegrasi('SATUSEHAT'); // pesan jelas bila belum dikonfigurasi Super Admin
  if (k.status !== 'SELESAI') {
    // Kunjungan berjalan: hanya sinkron status Encounter.
    if (k.status === 'BATAL') {
      const enc = await queryOne("SELECT id FROM satusehat_resource WHERE kunjungan_id = ? AND resource_type = 'Encounter'", [kunjunganId]);
      if (!enc) throw BadRequest('Kunjungan batal dan Encounter belum pernah terkirim — tidak ada yang perlu dikirim');
    }
    await enqueueEncounter(kunjunganId);
    return prosesKunjungan(kunjunganId, { penggunaId });
  }
  await resetAntrian({ kunjunganId });
  const rows = await query(`SELECT id, resource FROM satusehat_antrian WHERE kunjungan_id = ? AND resource <> 'ENCOUNTER' ORDER BY ${orderFase()}`, [kunjunganId, ...ALL_PHASES]);
  const hasil = {};
  for (const r of rows) hasil[r.resource] = (await processRow(r.id, { penggunaId })) ?? 'SEDANG_DIPROSES';
  // Baris yang "kosong" karena semuanya sudah terkirim tetap dilaporkan TERKIRIM.
  for (const r of await query('SELECT resource, status FROM satusehat_antrian WHERE kunjungan_id = ?', [kunjunganId])) {
    if (hasil[r.resource] === 'DILEWATI' && r.status === 'TERKIRIM') hasil[r.resource] = 'TERKIRIM';
  }
  return hasil;
}

// ---- Worker -----------------------------------------------------------------
let timer = null;
let running = false;

export async function runWorkerOnce(limit = 20) {
  if (running) return 0;
  running = true;
  try {
    const cfg = await getIntegrasi('SATUSEHAT');
    if (!cfg.aktif) return 0;
    // Pulihkan baris yang "tersangkut" PROSES > 15 menit (mis. server restart).
    await query("UPDATE satusehat_antrian SET status = 'PENDING' WHERE status = 'PROSES' AND updated_at < DATE_SUB(NOW(), INTERVAL 15 MINUTE)");
    const rows = await query(
      `SELECT id FROM satusehat_antrian WHERE status = 'PENDING' AND next_attempt_at <= NOW()
        ORDER BY ${orderFase()}, next_attempt_at LIMIT ?`,
      [...ALL_PHASES, limit],
    );
    for (const r of rows) await processRow(r.id);
    return rows.length;
  } catch (err) {
    console.error('[satusehat worker]', err.message);
    return 0;
  } finally {
    running = false;
  }
}

export function startWorker(intervalMs = 120_000) {
  if (timer) return;
  // Ber-kunci lintas instans (core/pekerja.js, N2-32).
  timer = jadwalkanPekerja('satusehat', intervalMs, () => runWorkerOnce());
}

// =============================================================================
// SINKRON MASTER: IHS pasien (termasuk bayi baru lahir) & nakes
// =============================================================================
const idQuery = (system, value) => `identifier=${encodeURIComponent(`${system}|${value}`)}`;
const NIK_RE = /^\d{16}$/;

/** Ringkas entry Patient untuk ditampilkan (tanpa data sensitif berlebih). */
const kandidat = (e) => ({
  ihs_number: e?.resource?.id ?? null,
  nama: e?.resource?.name?.[0]?.text ?? null,
  tanggal_lahir: e?.resource?.birthDate ?? null,
  jenis_kelamin: e?.resource?.gender ?? null,
  kelahiran_ke: e?.resource?.multipleBirthInteger ?? null,
});

/** NIK ibu kandung pasien (bayi) dari data keluarga. */
async function nikIbu(pasienId) {
  const r = await queryOne("SELECT nik, nama FROM pasien_kontak WHERE pasien_id = ? AND hubungan = 'IBU' AND nik IS NOT NULL AND nik <> '' ORDER BY id LIMIT 1", [pasienId]);
  return r && NIK_RE.test(r.nik) ? r : null;
}

/**
 * Cari IHS Number pasien:
 *   - punya NIK → GET Patient?identifier=nik|{nik}
 *   - tanpa NIK (bayi) & NIK ibu tercatat di Keluarga → GET Patient?identifier=nik-ibu|{nik}&birthdate=
 */
export async function syncPasienIhs(pasienId, penggunaId) {
  const p = await queryOne('SELECT id, nik, nama, tanggal_lahir, jenis_kelamin, ihs_number FROM pasien WHERE id = ? AND deleted_at IS NULL', [pasienId]);
  if (!p) throw NotFound('Pasien');
  if (p.nik) {
    if (!NIK_RE.test(p.nik)) throw BadRequest('NIK pasien tidak valid (harus 16 digit)');
    const res = await fhirRequest('GET', `/Patient?${idQuery(CS.nik, p.nik)}`, undefined, { penggunaId });
    const id = idPertama(res, 'Patient') ?? null;
    if (!id || !SAFE_ID_RE.test(id)) return { id: p.id, ihs_number: null, pesan: 'NIK tidak ditemukan di SATUSEHAT (pastikan NIK & nama sesuai KTP/Dukcapil)' };
    await query('UPDATE pasien SET ihs_number = ? WHERE id = ?', [id, p.id]);
    return { id: p.id, ihs_number: id, pesan: 'IHS Number tersimpan' };
  }
  const ibu = await nikIbu(p.id);
  if (!ibu) throw BadRequest('Pasien belum memiliki NIK. Untuk bayi baru lahir, isi NIK ibu kandung pada data Keluarga (hubungan "Ibu").');
  const res = await fhirRequest('GET', `/Patient?${idQuery(CS.nikIbu, ibu.nik)}&birthdate=${encodeURIComponent(fhirDate(p.tanggal_lahir))}`, undefined, { penggunaId });
  const gender = p.jenis_kelamin === 'P' ? 'female' : 'male';
  const list = (res?.entry ?? []).filter((e) => e?.resource?.id && SAFE_ID_RE.test(e.resource.id) && (!e.resource.gender || e.resource.gender === gender));
  if (list.length === 1) {
    await query('UPDATE pasien SET ihs_number = ? WHERE id = ?', [list[0].resource.id, p.id]);
    return { id: p.id, ihs_number: list[0].resource.id, pesan: 'IHS Number bayi tersimpan (dicari dari NIK ibu)' };
  }
  if (list.length > 1) return { id: p.id, ihs_number: null, kandidat: list.map(kandidat), pesan: `Ditemukan ${list.length} bayi dengan NIK ibu & tanggal lahir yang sama (kembar) — pilih salah satu` };
  return { id: p.id, ihs_number: null, bisa_daftar_bayi: true, pesan: 'Bayi belum terdaftar di SATUSEHAT — daftarkan sebagai bayi baru lahir (NIK ibu)' };
}

/** Simpan IHS Number pilihan petugas (mis. salah satu bayi kembar), diverifikasi ke SATUSEHAT. */
export async function setPasienIhs(pasienId, ihsNumber, penggunaId) {
  if (!SAFE_ID_RE.test(ihsNumber)) throw BadRequest('Format IHS Number tidak valid');
  const p = await queryOne('SELECT id FROM pasien WHERE id = ? AND deleted_at IS NULL', [pasienId]);
  if (!p) throw NotFound('Pasien');
  const res = await fhirRequest('GET', `/Patient/${ihsNumber}`, undefined, { penggunaId }).catch((err) => {
    if (err instanceof SatusehatError && [404, 410].includes(err.httpStatus)) return null;
    throw err;
  });
  if (res?.resourceType !== 'Patient' || res?.id !== ihsNumber) throw BadRequest('IHS Number tidak ditemukan di SATUSEHAT');
  await query('UPDATE pasien SET ihs_number = ? WHERE id = ?', [ihsNumber, pasienId]);
  return { id: pasienId, ihs_number: ihsNumber, pesan: 'IHS Number tersimpan' };
}

/**
 * Daftarkan bayi baru lahir ke SATUSEHAT (POST Patient, identifier NIK ibu).
 * Hanya untuk pasien < 1 tahun tanpa NIK, dengan NIK ibu di data Keluarga.
 */
export async function daftarBayi(pasienId, { kelahiranKe = 0, noKk = null } = {}, penggunaId) {
  const p = await queryOne(
    `SELECT id, nik, nama, jenis_kelamin, tanggal_lahir, tempat_lahir, nama_ibu, no_hp, alamat, rt, rw, kelurahan_kode, kode_pos, ihs_number,
            TIMESTAMPDIFF(DAY, tanggal_lahir, CURDATE()) AS umur_hari
       FROM pasien WHERE id = ? AND deleted_at IS NULL`,
    [pasienId],
  );
  if (!p) throw NotFound('Pasien');
  if (p.ihs_number) throw BadRequest('Pasien sudah memiliki IHS Number');
  if (p.nik) throw BadRequest('Pasien memiliki NIK — gunakan pencarian IHS berdasarkan NIK');
  if (Number(p.umur_hari) > 365) throw BadRequest('Pendaftaran via NIK ibu hanya untuk bayi (< 1 tahun)');
  const ibu = await nikIbu(p.id);
  if (!ibu) throw BadRequest('NIK ibu kandung belum diisi di data Keluarga (hubungan "Ibu")');
  // Cegah Patient bayi ganda (klik ganda / kirim ulang setelah timeout): cari dulu bayi dengan
  // NIK ibu + tanggal lahir + jenis kelamin + urutan kelahiran yang sama.
  const gender = p.jenis_kelamin === 'P' ? 'female' : 'male';
  const cari = await fhirRequest('GET', `/Patient?${idQuery(CS.nikIbu, ibu.nik)}&birthdate=${encodeURIComponent(fhirDate(p.tanggal_lahir))}`, undefined, { penggunaId });
  const sama = (cari?.entry ?? []).filter(
    (e) => e?.resource?.id && SAFE_ID_RE.test(e.resource.id) && (!e.resource.gender || e.resource.gender === gender) && Number(e.resource.multipleBirthInteger ?? 0) === Number(kelahiranKe ?? 0),
  );
  if (sama.length === 1) {
    await query('UPDATE pasien SET ihs_number = ? WHERE id = ?', [sama[0].resource.id, p.id]);
    return { id: p.id, ihs_number: sama[0].resource.id, pesan: 'Bayi sudah terdaftar di SATUSEHAT — IHS Number tersimpan' };
  }
  if (sama.length > 1) throw Conflict('Ditemukan lebih dari satu bayi dengan NIK ibu & tanggal lahir yang sama — pilih IHS Number dari hasil pencarian');
  if (!p.kelurahan_kode) throw BadRequest('Alamat (kelurahan) pasien wajib diisi — SATUSEHAT mewajibkan kode wilayah');
  if (noKk && !NIK_RE.test(noKk)) throw BadRequest('No. KK harus 16 digit');
  const kota = p.kelurahan_kode ? await queryOne('SELECT nama FROM wilayah WHERE kode = (SELECT induk_kode FROM wilayah WHERE kode = (SELECT induk_kode FROM wilayah WHERE kode = ?))', [p.kelurahan_kode]) : null;
  const resource = buildNewbornPatient({
    nik_ibu: ibu.nik, no_kk: noKk, nama: p.nama, jenis_kelamin: p.jenis_kelamin, tanggal_lahir: p.tanggal_lahir, tempat_lahir: p.tempat_lahir,
    nama_ibu: p.nama_ibu ?? ibu.nama, no_hp: p.no_hp, alamat: p.alamat, rt: p.rt, rw: p.rw, kelurahan_kode: p.kelurahan_kode, kode_pos: p.kode_pos,
    kota: kota?.nama ?? null, kelahiran_ke: kelahiranKe,
  });
  let res;
  try {
    res = await fhirRequest('POST', '/Patient', resource, { penggunaId });
  } catch (err) {
    // Terjemahkan penolakan MPI yang umum agar petugas tahu yang harus diperbaiki.
    const m = String(err?.message ?? '');
    if (/nik-ibu is not female/i.test(m)) throw BadRequest(`NIK ibu (${ibu.nik.slice(0, 4)}…${ibu.nik.slice(-4)}) di data Keluarga tercatat di SATUSEHAT/Dukcapil BUKAN sebagai perempuan — periksa NIK ibu kandung (salah ketik atau NIK ayah).`);
    if (/nik-ibu.*not found|not found.*nik-ibu/i.test(m)) throw BadRequest('NIK ibu di data Keluarga tidak ditemukan di SATUSEHAT — periksa NIK ibu kandung.');
    throw err;
  }
  // Respons MPI: { data: { patient_id } } atau resource Patient { id }.
  const id = res?.data?.patient_id ?? res?.id ?? null;
  if (!id || !SAFE_ID_RE.test(String(id))) throw BadRequest('SATUSEHAT tidak mengembalikan IHS Number bayi');
  await query('UPDATE pasien SET ihs_number = ? WHERE id = ?', [String(id), p.id]);
  return { id: p.id, ihs_number: String(id), pesan: 'Bayi terdaftar di SATUSEHAT' };
}

export async function syncNakesIhs(nakesId, penggunaId) {
  const n = await queryOne('SELECT id, nik, nama FROM nakes WHERE id = ? AND deleted_at IS NULL', [nakesId]);
  if (!n) throw NotFound('Tenaga kesehatan');
  if (!n.nik) throw BadRequest('Tenaga kesehatan belum memiliki NIK (isi di Master → Tenaga Kesehatan)');
  if (!NIK_RE.test(n.nik)) throw BadRequest('NIK tenaga kesehatan tidak valid (harus 16 digit)');
  const res = await fhirRequest('GET', `/Practitioner?${idQuery(CS.nik, n.nik)}`, undefined, { penggunaId });
  const id = idPertama(res, 'Practitioner') ?? null;
  if (!id || !SAFE_ID_RE.test(id)) return { id: n.id, ihs_id: null, pesan: 'NIK tidak ditemukan sebagai Practitioner di SATUSEHAT (pastikan terdaftar di SISDMK)' };
  await query('UPDATE nakes SET ihs_id = ? WHERE id = ?', [id, n.id]);
  return { id: n.id, ihs_id: id, pesan: 'IHS Practitioner tersimpan' };
}

/**
 * Sinkron massal (maks 50 per panggilan agar tidak membebani server Kemenkes).
 * @param {'pasien'|'nakes'} jenis
 */
export async function syncMassal(jenis, penggunaId, limit = 50) {
  await requireIntegrasi('SATUSEHAT'); // gagal cepat (503) — jangan catat 50 galat yang sama
  const rows =
    jenis === 'pasien'
      ? await query(
          `SELECT DISTINCT p.id FROM pasien p JOIN kunjungan k ON k.pasien_id = p.id
            WHERE p.ihs_number IS NULL AND p.nik IS NOT NULL AND p.nik <> '' AND p.deleted_at IS NULL
              AND k.waktu_daftar >= DATE_SUB(NOW(), INTERVAL 90 DAY) LIMIT ?`,
          [limit],
        )
      : await query("SELECT id FROM nakes WHERE ihs_id IS NULL AND nik IS NOT NULL AND nik <> '' AND aktif = 1 AND deleted_at IS NULL LIMIT ?", [limit]);
  const hasil = { diproses: rows.length, berhasil: 0, tidak_ditemukan: 0, gagal: 0, galat: [] };
  for (const r of rows) {
    try {
      const out = jenis === 'pasien' ? await syncPasienIhs(r.id, penggunaId) : await syncNakesIhs(r.id, penggunaId);
      if (out.ihs_number || out.ihs_id) hasil.berhasil++;
      else hasil.tidak_ditemukan++;
    } catch (err) {
      hasil.gagal++;
      if (hasil.galat.length < 5) hasil.galat.push(err.message);
    }
  }
  return hasil;
}

// =============================================================================
// SINKRON MASTER: Organization sub-unit & Location
// =============================================================================
const JENIS_WARD = new Set(JENIS_UNIT_RAWAT);

function koordinat(cfg) {
  const lat = Number(cfg.konfigurasi.latitude);
  const lon = Number(cfg.konfigurasi.longitude);
  if (!cfg.konfigurasi.latitude || !cfg.konfigurasi.longitude || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { latitude: lat, longitude: lon };
}

/** Cari Location yang sudah ada berdasarkan identifier (cegah Location ganda saat diulang). */
async function cariLocation(cfg, org, kode, penggunaId) {
  try {
    const res = await fhirRequest('GET', `/Location?${idQuery(SYS.location(org), kode)}`, undefined, { cfg, penggunaId });
    const id = idPertama(res, 'Location') ?? null;
    return id && SAFE_ID_RE.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** Cari Organization sub-unit (partOf RS) dengan identifier kode unit. */
async function cariOrganizationUnit(cfg, org, kode, penggunaId) {
  try {
    const res = await fhirRequest('GET', `/Organization?partof=${encodeURIComponent(org)}`, undefined, { cfg, penggunaId });
    const hit = (res?.entry ?? []).find((e) => (e?.resource?.identifier ?? []).some((i) => i?.system === SYS.organization(org) && i?.value === kode));
    const id = hit?.resource?.id ?? null;
    return id && SAFE_ID_RE.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** Prasyarat pembuatan Location di SATUSEHAT. */
async function cfgLokasi() {
  const cfg = await requireIntegrasi('SATUSEHAT');
  const org = cfg.konfigurasi.organization_id;
  if (!org) throw BadRequest('Organization ID SATUSEHAT belum diisi (Konsol Sistem → Integrasi)');
  const pos = koordinat(cfg);
  if (!pos) throw BadRequest('Koordinat RS (latitude & longitude) belum diisi di Konsol Sistem → Integrasi → SATUSEHAT — wajib untuk Location');
  return { cfg, org, pos };
}

/**
 * Buat Location di SATUSEHAT untuk unit / kamar (atau simpan ID yang sudah ada).
 *   unit  → Organization sub-unit (dept, partOf RS) + Location (wa untuk rawat inap, ro lainnya)
 *   kamar → Location (ro) partOf Location unit + kelas layanan (LocationServiceClass)
 */
export async function ensureLocation({ unitId, kamarId, locationId, penggunaId }) {
  if (!unitId === !kamarId) throw BadRequest('Pilih salah satu: unit atau kamar');
  const target = unitId
    ? await queryOne('SELECT id, kode, nama, jenis, lokasi FROM unit WHERE id = ? AND deleted_at IS NULL', [unitId])
    : await queryOne(
        `SELECT km.id, km.kode, km.nama, km.unit_id, u.nama AS unit_nama, u.jenis AS unit_jenis, kl.kode AS kelas_kode, kl.nama AS kelas_nama, kl.kode_bpjs AS kelas_bpjs
           FROM kamar km JOIN unit u ON u.id = km.unit_id JOIN kelas kl ON kl.id = km.kelas_id WHERE km.id = ?`,
        [kamarId],
      );
  if (!target) throw NotFound(unitId ? 'Unit' : 'Kamar');

  let id = locationId?.trim();
  let orgUnit = null;
  if (id && !SAFE_ID_RE.test(id)) throw BadRequest('Format ID Location tidak valid');
  if (!id) {
    const { cfg, org, pos } = await cfgLokasi();
    if (unitId) {
      const lama = await queryOne('SELECT organization_id FROM satusehat_location WHERE unit_id = ?', [unitId]);
      orgUnit = lama?.organization_id ?? null;
      if (!orgUnit) orgUnit = await cariOrganizationUnit(cfg, org, `U-${target.kode}`, penggunaId);
      if (!orgUnit) {
        const o = await fhirRequest('POST', '/Organization', buildOrganizationUnit({ orgId: org, kode: `U-${target.kode}`, nama: target.nama }), { cfg, penggunaId });
        orgUnit = o?.id && SAFE_ID_RE.test(o.id) ? o.id : null;
        if (!orgUnit) throw BadRequest('SATUSEHAT tidak mengembalikan ID Organization sub-unit');
      }
      const loc = buildLocation({
        orgId: org, kode: `U-${target.kode}`, nama: target.nama, deskripsi: [target.nama, target.lokasi].filter(Boolean).join(', '),
        physicalType: JENIS_WARD.has(target.jenis) ? 'wa' : 'ro', managingOrganization: orgUnit, position: pos,
      });
      id = await cariLocation(cfg, org, `U-${target.kode}`, penggunaId);
      if (!id) id = (await fhirRequest('POST', '/Location', loc, { cfg, penggunaId }))?.id;
    } else {
      // Kamar wajib berinduk Location unit (partOf) — buat unit dulu bila belum.
      let parent = await queryOne('SELECT location_id, organization_id FROM satusehat_location WHERE unit_id = ?', [target.unit_id]);
      if (!parent) {
        await ensureLocation({ unitId: target.unit_id, penggunaId });
        parent = await queryOne('SELECT location_id, organization_id FROM satusehat_location WHERE unit_id = ?', [target.unit_id]);
      }
      const rawatInap = JENIS_WARD.has(target.unit_jenis);
      const loc = buildLocation({
        orgId: org, kode: `K-${target.kode}`, nama: `${target.unit_nama} — ${target.nama}`, deskripsi: `Kamar ${target.nama}, ${target.unit_nama} (${target.kelas_nama})`,
        physicalType: 'ro', managingOrganization: parent?.organization_id ?? org, partOf: parent?.location_id, position: pos,
        rawatInap, kelas: { kode: target.kelas_kode, nama: target.kelas_nama, kode_bpjs: target.kelas_bpjs },
      });
      id = await cariLocation(cfg, org, `K-${target.kode}`, penggunaId);
      if (!id) id = (await fhirRequest('POST', '/Location', loc, { cfg, penggunaId }))?.id;
    }
    if (!id || !SAFE_ID_RE.test(id)) throw BadRequest('SATUSEHAT tidak mengembalikan ID Location');
  }
  await query(
    `INSERT INTO satusehat_location (unit_id, kamar_id, location_id, organization_id, nama, created_by) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE location_id = VALUES(location_id), organization_id = COALESCE(VALUES(organization_id), organization_id), nama = VALUES(nama)`,
    [unitId ?? null, kamarId ?? null, id, orgUnit, target.nama, penggunaId ?? null],
  );
  return { location_id: id, organization_id: orgUnit, nama: target.nama };
}

/** Buat Location untuk semua unit layanan & kamar yang belum terpetakan (maks 30/panggilan). */
export async function syncLocationMassal(penggunaId, limit = 30) {
  await cfgLokasi();
  const units = await query(
    `SELECT u.id FROM unit u LEFT JOIN satusehat_location sl ON sl.unit_id = u.id
      WHERE sl.id IS NULL AND u.aktif = 1 AND u.deleted_at IS NULL AND u.jenis IN ('POLI','IGD',${SQL_JENIS_RAWAT},'OK','LAB','RADIOLOGI','FARMASI') LIMIT ?`,
    [limit],
  );
  const kamar = await query(
    `SELECT km.id FROM kamar km LEFT JOIN satusehat_location sl ON sl.kamar_id = km.id
      WHERE sl.id IS NULL AND km.aktif = 1 AND km.deleted_at IS NULL LIMIT ?`,
    [Math.max(0, limit - units.length)],
  );
  const hasil = { diproses: units.length + kamar.length, berhasil: 0, gagal: 0, galat: [] };
  for (const t of [...units.map((u) => ({ unitId: u.id })), ...kamar.map((k) => ({ kamarId: k.id }))]) {
    try {
      await ensureLocation({ ...t, penggunaId });
      hasil.berhasil++;
    } catch (err) {
      hasil.gagal++;
      if (hasil.galat.length < 5) hasil.galat.push(err.message);
      // Server SATUSEHAT tidak terjangkau / sibuk → hentikan, jangan membanjiri dengan permintaan gagal.
      if (err instanceof SatusehatError && err.retryable) {
        hasil.galat.push('Proses dihentikan: server SATUSEHAT tidak terjangkau, coba lagi nanti');
        break;
      }
    }
  }
  return hasil;
}

// =============================================================================
// DASHBOARD & PRASYARAT
// =============================================================================
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);

export async function prasyarat() {
  const cfg = await getIntegrasi('SATUSEHAT');
  const [units, kamar, dokter, pasien, barang, labp, layanan] = await Promise.all([
    queryOne(
      `SELECT COUNT(*) AS total, SUM(sl.id IS NOT NULL) AS ok FROM unit u LEFT JOIN satusehat_location sl ON sl.unit_id = u.id
        WHERE u.aktif = 1 AND u.deleted_at IS NULL AND u.jenis IN ('POLI','IGD',${SQL_JENIS_RAWAT},'OK','LAB','RADIOLOGI','FARMASI')`,
    ),
    queryOne('SELECT COUNT(*) AS total, SUM(sl.id IS NOT NULL) AS ok FROM kamar km LEFT JOIN satusehat_location sl ON sl.kamar_id = km.id WHERE km.aktif = 1 AND km.deleted_at IS NULL'),
    queryOne("SELECT COUNT(*) AS total, SUM(ihs_id IS NOT NULL) AS ok, SUM(nik IS NULL) AS tanpa_nik FROM nakes WHERE aktif = 1 AND deleted_at IS NULL AND profesi IN ('DOKTER','DOKTER_SPESIALIS','DOKTER_GIGI')"),
    queryOne(
      `SELECT COUNT(DISTINCT p.id) AS total, COUNT(DISTINCT IF(p.ihs_number IS NOT NULL, p.id, NULL)) AS ok
         FROM pasien p JOIN kunjungan k ON k.pasien_id = p.id WHERE k.waktu_daftar >= DATE_SUB(NOW(), INTERVAL 30 DAY)`,
    ),
    queryOne("SELECT COUNT(*) AS total, SUM(kfa_kode IS NOT NULL AND kfa_kode <> '') AS ok FROM barang WHERE aktif = 1 AND deleted_at IS NULL AND jenis = 'OBAT'"),
    queryOne("SELECT COUNT(*) AS total, SUM(loinc IS NOT NULL AND loinc <> '') AS ok FROM lab_parameter WHERE aktif = 1"),
    queryOne("SELECT COUNT(*) AS total, SUM(loinc IS NOT NULL AND loinc <> '') AS ok FROM layanan WHERE aktif = 1 AND deleted_at IS NULL AND kategori IN ('LAB','RADIOLOGI')"),
  ]);
  const item = (kode, label, r, wajib = true) => ({ kode, label, total: Number(r.total ?? 0), ok: Number(r.ok ?? 0), persen: pct(Number(r.ok ?? 0), Number(r.total ?? 0)), wajib });
  return {
    integrasi: {
      aktif: cfg.aktif,
      mode: cfg.mode,
      organization_id: cfg.konfigurasi.organization_id ?? null,
      kredensial_lengkap: Boolean(cfg.konfigurasi.client_id && cfg.rahasia.client_secret),
      koordinat_lengkap: Boolean(koordinat(cfg)),
    },
    items: [
      item('unit', 'Unit layanan terpetakan ke Location', units),
      item('kamar', 'Kamar rawat inap terpetakan ke Location', kamar),
      { ...item('dokter', 'Dokter memiliki IHS Practitioner', dokter), tanpa_nik: Number(dokter.tanpa_nik ?? 0) },
      item('pasien', 'Pasien 30 hari terakhir memiliki IHS Number', pasien),
      item('kfa', 'Obat memiliki kode KFA', barang, false),
      item('loinc_param', 'Parameter lab memiliki kode LOINC', labp, false),
      item('loinc_layanan', 'Layanan lab/radiologi memiliki kode LOINC', layanan, false),
    ],
  };
}

export async function ringkasan({ dari, sampai }) {
  const range = 'k.waktu_selesai >= ? AND k.waktu_selesai < DATE_ADD(?, INTERVAL 1 DAY)';
  const [perHari, perUnit, status] = await Promise.all([
    query(
      `SELECT DATE(k.waktu_selesai) AS tanggal, COUNT(*) AS selesai, SUM(a.status = 'TERKIRIM') AS terkirim, SUM(a.status = 'GAGAL') AS gagal
         FROM kunjungan k LEFT JOIN satusehat_antrian a ON a.kunjungan_id = k.id AND a.resource = 'INTI'
        WHERE k.status = 'SELESAI' AND ${range} GROUP BY DATE(k.waktu_selesai) ORDER BY tanggal`,
      [dari, sampai],
    ),
    query(
      `SELECT u.nama AS unit, COUNT(*) AS selesai, SUM(a.status = 'TERKIRIM') AS terkirim
         FROM kunjungan k JOIN unit u ON u.id = k.unit_id LEFT JOIN satusehat_antrian a ON a.kunjungan_id = k.id AND a.resource = 'INTI'
        WHERE k.status = 'SELESAI' AND ${range} GROUP BY u.id, u.nama ORDER BY selesai DESC`,
      [dari, sampai],
    ),
    query(
      `SELECT a.resource, a.status, COUNT(*) AS n FROM satusehat_antrian a JOIN kunjungan k ON k.id = a.kunjungan_id
        WHERE ${range} GROUP BY a.resource, a.status`,
      [dari, sampai],
    ),
  ]);
  const total = perHari.reduce((s, r) => s + Number(r.selesai), 0);
  const terkirim = perHari.reduce((s, r) => s + Number(r.terkirim ?? 0), 0);
  return {
    total_selesai: total,
    total_terkirim: terkirim,
    persen: pct(terkirim, total),
    per_hari: perHari.map((r) => ({ ...r, selesai: Number(r.selesai), terkirim: Number(r.terkirim ?? 0), gagal: Number(r.gagal ?? 0), persen: pct(Number(r.terkirim ?? 0), Number(r.selesai)) })),
    per_unit: perUnit.map((r) => ({ ...r, selesai: Number(r.selesai), terkirim: Number(r.terkirim ?? 0), persen: pct(Number(r.terkirim ?? 0), Number(r.selesai)) })),
    status,
  };
}
