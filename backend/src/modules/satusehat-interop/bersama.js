/**
 * Pembantu bersama paket B3 (rujukan, kefarmasian, TTE, klaim) — akses peta resource terkirim,
 * waktu DB, jadwal coba ulang, dan PATCH Encounter yang tahan terhadap PUT fase INTI.
 */
import { query, queryOne } from '../../db/pool.js';
import { SAFE_ID_RE, parseResponseRef } from '../satusehat/fhir.util.js';
import { fhirRequest, SatusehatError } from '../satusehat/satusehat.client.js';
import { fmt } from '../satusehat/satusehat.service.js';

export const sqlNow = () => fmt(new Date());
export const sqlAfter = (menit) => fmt(new Date(Date.now() + menit * 60_000));
export const backoffMenit = (n) => Math.min(360, 2 ** Math.max(1, n));
export const MAKS_PERCOBAAN = 8;

export const parseJson = (v) => {
  if (v == null) return null;
  if (typeof v === 'object') return v;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};
export const potong = (o, n = 60_000) => (o == null ? null : JSON.stringify(o).slice(0, n));

/** ID resource dari balikan POST/PUT (resource langsung atau entry bundle). */
export function idBalikan(res, type) {
  if (res?.resourceType === type && res.id && SAFE_ID_RE.test(res.id)) return res.id;
  const r = parseResponseRef(res);
  return r && r.type === type && SAFE_ID_RE.test(r.id) ? r.id : null;
}
/** Pastikan ID aman disisipkan ke path URL. */
export function idAman(id, label = 'ID resource') {
  if (!id || !SAFE_ID_RE.test(String(id))) throw new SatusehatError(422, `${label} dari SATUSEHAT tidak valid`);
  return String(id);
}

/** Catat resource terkirim di peta idempotensi bersama (satusehat_resource). */
export async function ingatResource({ entitas, entitasId, type, id, kunjunganId = null, status = null }) {
  await query(
    `INSERT INTO satusehat_resource (entitas, entitas_id, resource_type, resource_id, status_terkirim, kunjungan_id) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE resource_id = VALUES(resource_id), status_terkirim = COALESCE(VALUES(status_terkirim), status_terkirim)`,
    [entitas, entitasId, type, id, status, kunjunganId],
  );
}
export async function idTerkirim(entitas, entitasId, type) {
  const r = await queryOne('SELECT resource_id FROM satusehat_resource WHERE entitas = ? AND entitas_id = ? AND resource_type = ?', [entitas, entitasId, type]);
  return r?.resource_id ?? null;
}
export async function encounterKunjungan(kunjunganId) {
  return idTerkirim('kunjungan', kunjunganId, 'Encounter');
}

/** Waktu terakhir fase ENCOUNTER/INTI diproses (PUT Encounter dapat menghapus elemen hasil PATCH). */
export async function encounterDiubahAt(kunjunganId) {
  const r = await queryOne("SELECT MAX(updated_at) AS t FROM satusehat_antrian WHERE kunjungan_id = ? AND resource IN ('ENCOUNTER','INTI')", [kunjunganId]);
  return r?.t ?? null;
}

/**
 * Pastikan Encounter memuat referensi `reference` pada elemen `path` (account / basedOn). Fase INTI
 * mengirim Encounter dengan PUT (resource utuh) sehingga elemen hasil PATCH bisa hilang → dicek ulang
 * (GET) setiap kali fase ENCOUNTER/INTI diproses setelah verifikasi terakhir, lalu di-PATCH (op replace,
 * satu-satunya operasi PATCH SATUSEHAT) dengan nilai lama dipertahankan.
 * @returns {Promise<'ADA'|'DIPATCH'>}
 */
export async function pastikanElemenEncounter({ cfg, encounterId, path, reference, penggunaId }) {
  const id = idAman(encounterId, 'ID Encounter');
  const enc = await fhirRequest('GET', `/Encounter/${id}`, undefined, { cfg, penggunaId });
  const lama = Array.isArray(enc?.[path]) ? enc[path] : [];
  if (lama.some((r) => r?.reference === reference)) return 'ADA';
  const value = [...lama.filter((r) => r?.reference), { reference }];
  await fhirRequest('PATCH', `/Encounter/${id}`, [{ op: 'replace', path: `/${path}`, value }], { cfg, penggunaId });
  return 'DIPATCH';
}

/** Apakah elemen Encounter perlu diverifikasi ulang (belum pernah, atau fase ENCOUNTER/INTI diproses sesudahnya). */
export async function perluCekEncounter(kunjunganId, okAt) {
  if (!okAt) return true;
  const t = await encounterDiubahAt(kunjunganId);
  // DATETIME dikembalikan sebagai string "YYYY-MM-DD HH:mm:ss" (format sama) → bandingkan leksikal.
  return Boolean(t && String(t) > String(okAt));
}

/** Error SATUSEHAT boleh dicoba ulang otomatis? */
export const bolehUlang = (err) => (err instanceof SatusehatError ? err.retryable : !(err?.status >= 400 && err?.status < 500));
