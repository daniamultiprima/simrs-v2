/**
 * KYC (VERIFIKASI PROFIL) SATUSEHAT MOBILE — N3-17.
 *
 * Sumber: Juknis Implementasi KYC di Fasyankes v6.4 (Mei 2025) & https://satusehat.kemkes.go.id/platform/docs/id/kyc/
 *  1. Generate URL Validasi: POST {kyc_base_url}/generate-url, Bearer token SATUSEHAT (OAuth2 client_credentials
 *     yang sama), body { agent_name, agent_nik, public_key } — application/json (tak terenkripsi) atau
 *     text/plain ber-armor (terenkripsi, lihat kyc.crypto.js). Respons { metadata:{code,message},
 *     data:{ agent_name, agent_nik, token, url } } — `url` dibuka petugas (juknis: disematkan sebagai iframe)
 *     agar pasien menjalankan verifikasi profil (memasukkan kode akses 6 digit dari SATUSEHAT Mobile).
 *     Respons terenkripsi dibuka dengan private key sekali pakai yang dibuat per permintaan.
 *  2. Generate Kode Verifikasi: POST {kyc_base_url}/challenge-code, application/json,
 *     { metadata:{ method:'request_per_nik' }, data:{ nik, name } } → data.challenge_code (muncul di
 *     SATUSEHAT Mobile pasien), ihs_number, created_timestamp, expired_timestamp.
 *
 * Agen (petugas) = pengguna yang login; NIK agen diambil dari data Nakes/SDM yang tertaut (tidak diketik
 * bebas) agar identitas verifikator tidak bisa dipalsukan. URL/token & kode verifikasi TIDAK disimpan;
 * satusehat_kyc_log hanya mencatat kejadian (NIK disamarkan). integrasi_log tanpa NIK/nama/kode.
 */
import { query, queryOne } from '../../db/pool.js';
import { AppError } from '../../core/errors.js';
import { getIntegrasi, logIntegrasi, requireIntegrasi } from '../../core/integrasi.js';
import { assertUrlAman } from '../../core/url-guard.js';
import { getToken } from '../satusehat/satusehat.client.js';
import { KODE, bacaKonfigurasi } from './konfigurasi.js';
import { buatPasanganKunci, dekripsi, enkripsi, normalPem, tampakTerenkripsi } from './kyc.crypto.js';

const samarNik = (nik) => (nik ? `${String(nik).slice(0, 4)}********${String(nik).slice(-4)}` : null);
const nonaktif = (pesan) => new AppError(503, 'INTEGRASI_NONAKTIF', pesan);

/** Konfigurasi KYC aktif + kredensial SATUSEHAT; lempar 503 rapi bila belum siap. */
export async function siapKyc() {
  const cfg = await getIntegrasi(KODE);
  const k = bacaKonfigurasi(cfg);
  if (!k.kyc_aktif) throw nonaktif('KYC SATUSEHAT Mobile belum diaktifkan. Super Admin dapat mengaktifkannya di Konsol Sistem → Integrasi → SATUSEHAT RME.');
  if (!k.kyc_base_url) throw nonaktif('Base URL KYC belum diisi (Konsol Sistem → Integrasi → SATUSEHAT RME).');
  const ss = await requireIntegrasi('SATUSEHAT');
  await assertUrlAman(k.kyc_base_url, { label: 'Base URL KYC', mode: cfg.mode });
  return { k, ss, rahasia: cfg.rahasia ?? {} };
}

/** Identitas agen (petugas) dari data Nakes / SDM yang tertaut ke akun. */
export async function identitasAgen(user) {
  const row = await queryOne(
    `SELECT u.nama, COALESCE(n.nik, sp.nik) AS nik, COALESCE(NULLIF(n.nama, ''), sp.nama, u.nama) AS nama_resmi
       FROM pengguna u LEFT JOIN nakes n ON n.id = u.nakes_id LEFT JOIN sdm_pegawai sp ON sp.pengguna_id = u.id
      WHERE u.id = ?`,
    [user.id],
  );
  if (!row?.nik || !/^\d{16}$/.test(String(row.nik))) {
    throw new AppError(422, 'NIK_AGEN_KOSONG', 'NIK Anda sebagai petugas verifikator belum tercatat. Tautkan akun ke data Tenaga Kesehatan / Pegawai (SDM) yang memiliki NIK.');
  }
  return { nama: String(row.nama_resmi ?? row.nama).slice(0, 120), nik: String(row.nik) };
}

async function catatLog({ jenis, pasienId = null, nik, ihs = null, status, kedaluwarsa = null, http = null, pesan = null, user, ip }) {
  await query(
    `INSERT INTO satusehat_kyc_log (jenis, pasien_id, nik_samaran, ihs_number, status, kedaluwarsa_at, http_status, pesan, pengguna_id, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [jenis, pasienId, samarNik(nik), ihs, status, kedaluwarsa ? String(kedaluwarsa).slice(0, 40) : null, http, pesan ? String(pesan).slice(0, 500) : null, user.id, ip ?? null],
  ).catch((e) => console.error('[satusehat_kyc_log]', e.message));
}

/** Pesan galat dari respons KYC (fault / metadata / teks). */
function pesanGalat(status, body) {
  if (body?.fault?.faultstring) return `${body.fault.faultstring}${body.fault.detail?.errorcode ? ` (${body.fault.detail.errorcode})` : ''}`;
  if (body?.metadata?.message) return `${body.metadata.code ?? status} ${body.metadata.message}`;
  if (body?.issue) return body.issue.map((i) => i?.details?.text ?? i?.diagnostics).filter(Boolean).join(' | ');
  if (typeof body === 'string' && body.trim()) return body.trim().slice(0, 200);
  return `HTTP ${status}`;
}

async function panggil({ k, ss, path, contentType, body, user }) {
  const token = await getToken(ss);
  const mulai = Date.now();
  let res;
  let teks = '';
  try {
    res = await fetch(`${k.kyc_base_url}${path}`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(k.batas_waktu_ms),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': contentType, Accept: 'application/json, text/plain' },
      body,
    });
    teks = await res.text();
  } catch (err) {
    await logIntegrasi({ kode: KODE, method: 'POST', endpoint: `kyc${path}`, statusHttp: 0, pesan: err.message, durasiMs: Date.now() - mulai, penggunaId: user.id });
    throw new AppError(502, 'KYC_GAGAL', `Tidak dapat terhubung ke layanan KYC SATUSEHAT: ${err.name === 'TimeoutError' ? 'batas waktu habis' : err.message}`);
  }
  let json = null;
  try {
    json = teks && !tampakTerenkripsi(teks) ? JSON.parse(teks) : null;
  } catch {
    json = null;
  }
  const okHttp = res.status >= 200 && res.status < 300;
  await logIntegrasi({
    kode: KODE,
    method: 'POST',
    endpoint: `kyc${path}`,
    statusHttp: res.status,
    kodeRespon: json?.metadata?.code ?? res.status,
    pesan: okHttp ? 'OK' : pesanGalat(res.status, json ?? teks),
    durasiMs: Date.now() - mulai,
    // Ringkas tanpa data pribadi (NIK/nama/kode/URL tidak dicatat).
    response: okHttp ? { terenkripsi: tampakTerenkripsi(teks), metadata: json?.metadata ?? null } : (json ?? { teks: teks.slice(0, 200) }),
    penggunaId: user.id,
  });
  return { status: res.status, okHttp, teks, json };
}

/** Generate URL Validasi (iframe) untuk petugas verifikator yang login. */
export async function generateUrl(user, { ip }) {
  const { k, ss, rahasia } = await siapKyc();
  const agen = await identitasAgen(user);
  const pasangan = buatPasanganKunci();
  const pesan = JSON.stringify({ agent_name: agen.nama, agent_nik: agen.nik, public_key: pasangan.publicKey });
  let body = pesan;
  let contentType = 'application/json';
  if (k.kyc_mode === 'TERENKRIPSI') {
    const pem = normalPem(rahasia.kyc_public_key);
    if (!pem) throw nonaktif('Public key SATUSEHAT untuk KYC belum diisi / tidak valid (wajib untuk mode TERENKRIPSI).');
    body = enkripsi(pesan, pem);
    contentType = 'text/plain';
  }
  const r = await panggil({ k, ss, path: '/generate-url', contentType, body, user });
  if (!r.okHttp) {
    const p = pesanGalat(r.status, r.json ?? r.teks);
    await catatLog({ jenis: 'URL_VALIDASI', nik: agen.nik, status: 'GAGAL', http: r.status, pesan: p, user, ip });
    throw new AppError(502, 'KYC_DITOLAK', `Layanan KYC menolak permintaan: ${p}`);
  }
  let data = r.json;
  if (tampakTerenkripsi(r.teks)) {
    try {
      data = JSON.parse(dekripsi(r.teks, pasangan.privateKey));
    } catch (err) {
      await catatLog({ jenis: 'URL_VALIDASI', nik: agen.nik, status: 'GAGAL', http: r.status, pesan: `Respons terenkripsi tidak dapat dibuka: ${err.message}`, user, ip });
      throw new AppError(502, 'KYC_DEKRIPSI', 'Respons KYC terenkripsi tidak dapat dibuka. Periksa mode & public key KYC (asumsi algoritma library KYC — lihat dokumentasi modul).');
    }
  }
  const url = data?.data?.url;
  if (typeof url !== 'string' || !/^https?:\/\/[^\s"'<>]+$/i.test(url)) {
    await catatLog({ jenis: 'URL_VALIDASI', nik: agen.nik, status: 'GAGAL', http: r.status, pesan: 'Respons tanpa URL validasi', user, ip });
    throw new AppError(502, 'KYC_RESPON', 'Respons layanan KYC tidak memuat URL validasi.');
  }
  await catatLog({ jenis: 'URL_VALIDASI', nik: agen.nik, status: 'BERHASIL', http: r.status, user, ip });
  return { url, token: data?.data?.token ?? null, agen_nama: agen.nama, mode: k.kyc_mode };
}

/** Generate Kode Verifikasi (challenge code) untuk pasien ber-NIK. */
export async function kodeVerifikasi(user, pasien, { ip }) {
  const { k, ss } = await siapKyc();
  if (!pasien.nik || !/^\d{16}$/.test(String(pasien.nik))) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Pasien belum memiliki NIK 16 digit — KYC SATUSEHAT Mobile memerlukan NIK.', { nik: 'NIK pasien wajib 16 digit' });
  }
  const body = JSON.stringify({ metadata: { method: 'request_per_nik' }, data: { nik: String(pasien.nik), name: String(pasien.nama).slice(0, 120) } });
  const r = await panggil({ k, ss, path: '/challenge-code', contentType: 'application/json', body, user });
  if (!r.okHttp) {
    const p = pesanGalat(r.status, r.json ?? r.teks);
    await catatLog({ jenis: 'KODE_VERIFIKASI', pasienId: pasien.id, nik: pasien.nik, status: 'GAGAL', http: r.status, pesan: p, user, ip });
    throw new AppError(502, 'KYC_DITOLAK', `Layanan KYC menolak permintaan: ${p}`);
  }
  const d = r.json?.data ?? {};
  const kode = d.challenge_code == null ? '' : String(d.challenge_code);
  if (!/^\d{4,10}$/.test(kode)) {
    await catatLog({ jenis: 'KODE_VERIFIKASI', pasienId: pasien.id, nik: pasien.nik, status: 'GAGAL', http: r.status, pesan: 'Respons tanpa kode verifikasi', user, ip });
    throw new AppError(502, 'KYC_RESPON', 'Respons layanan KYC tidak memuat kode verifikasi.');
  }
  const ihs = typeof d.ihs_number === 'string' && /^[A-Za-z0-9-]{1,30}$/.test(d.ihs_number) ? d.ihs_number : null;
  await catatLog({ jenis: 'KODE_VERIFIKASI', pasienId: pasien.id, nik: pasien.nik, ihs, status: 'BERHASIL', kedaluwarsa: d.expired_timestamp ?? null, http: r.status, user, ip });
  return {
    challenge_code: kode,
    ihs_number: ihs,
    ihs_sama: ihs && pasien.ihs_number ? ihs === pasien.ihs_number : null,
    dibuat: d.created_timestamp ?? null,
    kedaluwarsa: d.expired_timestamp ?? null,
  };
}
