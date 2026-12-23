/**
 * CONSENT API SATUSEHAT — meneruskan persetujuan pasien (riwayat lintas fasyankes) ke SATUSEHAT.
 *
 *   POST {origin}/consent/v1/Consent  { patient_id: <IHS>, action: 'OPTIN' | 'OPTOUT', agent: <nama petugas> }
 *   GET  {origin}/consent/v1/Consent?patient_id=<IHS>
 *
 * Diuji ke sandbox SATUSEHAT (26-11-2026): OPTIN & OPTOUT diterima (resource Consent "active"),
 * batas 1 perubahan per pasien per menit (429 "Can only update consent information once per 1m0s").
 * Catatan: OPTIN TIDAK otomatis membuka data fasyankes lain — sandbox tetap menyembunyikan entri milik
 * organisasi lain ("suppressed … consent or privacy rules") sampai kredensial RS diberi hak akses oleh Kemenkes.
 *
 * Best-effort: kegagalan TIDAK membatalkan pencatatan persetujuan di SIMRS; status disimpan di baris persetujuan.
 */
import { query, queryOne } from '../../db/pool.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { fhirRequest } from '../satusehat/satusehat.client.js';

const SAFE_ID = /^[A-Za-z0-9\-.]{1,64}$/;

/** Base URL Consent API dari FHIR Base URL integrasi SATUSEHAT (host yang sama). */
export function consentBase(cfg) {
  return `${new URL(String(cfg?.konfigurasi?.base_url ?? '')).origin}/consent/v1`;
}

/**
 * Kirim OPTIN/OPTOUT. @returns {{ status: 'TERKIRIM'|'GAGAL'|'DILEWATI', id?: string|null, pesan: string }}
 */
export async function kirimConsent({ pasienId, action, agent, penggunaId = null }) {
  const cfg = await getIntegrasi('SATUSEHAT');
  if (!cfg?.aktif) return { status: 'DILEWATI', pesan: 'Integrasi SATUSEHAT belum aktif' };
  const p = await queryOne('SELECT ihs_number FROM pasien WHERE id = ?', [pasienId]);
  if (!p?.ihs_number) return { status: 'DILEWATI', pesan: 'Pasien belum memiliki IHS Number — cari IHS dulu' };
  try {
    const r = await fhirRequest('POST', '/Consent', { patient_id: p.ihs_number, action, agent: String(agent ?? 'Petugas RS').slice(0, 100) }, { cfg, baseOverride: consentBase(cfg), penggunaId });
    const id = SAFE_ID.test(String(r?.id ?? '')) ? String(r.id) : null;
    return { status: 'TERKIRIM', id, pesan: `${action} tercatat di SATUSEHAT${id ? ` (Consent/${id})` : ''}` };
  } catch (err) {
    return { status: 'GAGAL', pesan: String(err?.message ?? err).slice(0, 250) };
  }
}

/** OPTIN untuk satu baris persetujuan & simpan hasilnya. */
export async function optinPersetujuan(persetujuanId, { pasienId, agent, penggunaId }) {
  const h = await kirimConsent({ pasienId, action: 'OPTIN', agent, penggunaId });
  await query(
    'UPDATE satusehat_riwayat_persetujuan SET ss_consent_status = ?, ss_consent_id = ?, ss_consent_pesan = ?, ss_consent_at = NOW() WHERE id = ?',
    [h.status, h.id ?? null, h.pesan.slice(0, 255), persetujuanId],
  );
  return h;
}

/** OPTOUT saat persetujuan dicabut (hanya bila tidak ada persetujuan lain yang masih aktif). */
export async function optoutPersetujuan(persetujuanId, { pasienId, agent, penggunaId }) {
  const lain = await queryOne("SELECT id FROM satusehat_riwayat_persetujuan WHERE pasien_id = ? AND status = 'AKTIF' AND id <> ? LIMIT 1", [pasienId, persetujuanId]);
  const h = lain ? { status: 'DILEWATI', pesan: 'Masih ada persetujuan aktif lain' } : await kirimConsent({ pasienId, action: 'OPTOUT', agent, penggunaId });
  await query('UPDATE satusehat_riwayat_persetujuan SET ss_optout_status = ?, ss_optout_pesan = ? WHERE id = ?', [h.status, h.pesan.slice(0, 255), persetujuanId]);
  return h;
}
