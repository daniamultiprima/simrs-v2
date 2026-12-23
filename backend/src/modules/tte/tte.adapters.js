/**
 * ADAPTER PENYELENGGARA SERTIFIKASI ELEKTRONIK (PSrE) — dapat diganti (pluggable).
 *
 * Antarmuka setiap adapter:
 *   sign({ pdf: Buffer, nik, passphrase, alasan, lokasi, cfg }) → { pdf: Buffer, idDokumen }
 *   verify({ pdf: Buffer, cfg })                                → { valid, jumlah, penandatangan[], ringkasan, mentah }
 *   status({ nik, cfg })                                        → { aktif, pesan }
 *
 * BSRE  — BSrE–BSSN "API Esign Client Service" (juknis BSrE 2020; dipakai luas oleh
 *         instansi pemerintah):
 *           POST {base}/api/sign/pdf      multipart: file, nik, passphrase, tampilan
 *                                         (invisible | visible + image=false, linkQR, page,
 *                                         xAxis, yAxis, width, height), reason, location
 *                                         → 200 application/pdf (header id_dokumen) | JSON galat
 *           POST {base}/api/sign/verify   multipart: signed_file → JSON ringkasan tanda tangan
 *           GET  {base}/api/user/status/{nik} → JSON { status_code, message }
 *         Autentikasi HTTP Basic (username/password client Esign).
 * PERURI / PRIVY / VIDA / LAINNYA — ADAPTER GENERIK, MENUNGGU SPESIFIKASI & PKS penyedia.
 *         API komersial ini memerlukan kontrak (PKS) dan umumnya alur OTP/registrasi
 *         pengguna; adapter generik memakai JSON sederhana (base64) dan HARUS disesuaikan
 *         dengan dokumentasi resmi yang diterima RS sebelum dipakai di produksi.
 *
 * Passphrase hanya diteruskan ke PSrE — tidak pernah disimpan, dicatat di log, atau di audit.
 */
import { AppError } from '../../core/errors.js';
import { logIntegrasi } from '../../core/integrasi.js';

const KODE = 'TTE';
const TIMEOUT = 60_000;

const basic = (cfg) => `Basic ${Buffer.from(`${cfg.konfigurasi.username ?? ''}:${cfg.rahasia.password ?? ''}`).toString('base64')}`;
const base = (cfg) => {
  const b = String(cfg.konfigurasi.base_url ?? '').replace(/\/+$/, '');
  if (!b) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'Base URL penyedia TTE belum diisi');
  return b;
};
const isPdf = (buf) => buf.length > 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-';

/** Pesan galat dari respons JSON BSrE ({ error, status_code } / { message }). */
export function pesanGalatBsre(json, status) {
  const m = json?.error ?? json?.message ?? json?.pesan;
  const kode = json?.status_code ?? json?.code;
  return `${m ?? `HTTP ${status}`}${kode ? ` (kode ${kode})` : ''}`;
}

/** Normalisasi respons verifikasi BSrE (fungsi murni, diuji di test). */
export function normalVerifikasiBsre(json) {
  const details = Array.isArray(json?.details) ? json.details : [];
  const penandatangan = details.map((d) => ({
    nama: d?.info_signer?.signer_name ?? d?.info_signer?.signer_dn ?? null,
    penerbit: d?.info_signer?.issuer_dn ?? null,
    waktu: d?.signature_document?.signed_in ?? null,
    alasan: d?.signature_document?.reason ?? null,
    utuh: d?.signature_document?.document_integrity ?? null,
    sertifikat_valid: d?.info_signer?.cert_user_certified ?? null,
  }));
  const jumlah = Number(json?.jumlah_signature ?? penandatangan.length ?? 0);
  const ringkasan = json?.summary ?? json?.notes ?? (jumlah ? null : 'Dokumen belum ditandatangani secara elektronik');
  const valid = jumlah > 0 && (String(json?.summary ?? '').toUpperCase() === 'VALID' || (penandatangan.length > 0 && penandatangan.every((p) => p.utuh === true || p.utuh === 'true')));
  return { valid, jumlah, penandatangan, ringkasan };
}

async function panggil(method, url, init, { endpoint, ringkas, penggunaId }) {
  const started = Date.now();
  let res;
  try {
    // redirect 'error': anti SSRF — jangan ikuti pengalihan ke host lain.
    res = await fetch(url, { method, ...init, signal: AbortSignal.timeout(TIMEOUT), redirect: 'error' });
  } catch (err) {
    await logIntegrasi({ kode: KODE, method, endpoint, statusHttp: 0, pesan: err.message, durasiMs: Date.now() - started, request: ringkas, penggunaId });
    throw new AppError(502, 'TTE_GAGAL', `Tidak bisa terhubung ke penyedia TTE: ${err.message}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  let json = null;
  if (!isPdf(buf)) {
    try {
      json = buf.length ? JSON.parse(buf.toString('utf8')) : null;
    } catch {
      json = { message: buf.toString('utf8').slice(0, 300), _bukanJson: true };
    }
  }
  await logIntegrasi({
    kode: KODE,
    method,
    endpoint,
    statusHttp: res.status,
    kodeRespon: json?.status_code ?? res.status,
    pesan: json ? pesanGalatBsre(json, res.status) : `PDF ${buf.length} byte`,
    durasiMs: Date.now() - started,
    request: ringkas,
    response: json ? { status_code: json.status_code, message: json.message ?? json.error, jumlah_signature: json.jumlah_signature, summary: json.summary } : { pdf: buf.length },
    penggunaId,
  });
  return { res, buf, json };
}

export const BSRE = {
  async sign({ pdf, nik, passphrase, alasan, lokasi, cfg, penggunaId }) {
    const fd = new FormData();
    fd.append('file', new Blob([pdf], { type: 'application/pdf' }), 'dokumen.pdf');
    fd.append('nik', String(nik));
    fd.append('passphrase', String(passphrase));
    const qr = String(cfg.konfigurasi.tampilan ?? 'invisible').toLowerCase() === 'qr' && cfg.konfigurasi.url_verifikasi;
    if (qr) {
      fd.append('tampilan', 'visible');
      fd.append('image', 'false');
      fd.append('linkQR', String(cfg.konfigurasi.url_verifikasi));
      fd.append('page', String(cfg.konfigurasi.halaman || 1));
      fd.append('xAxis', String(cfg.konfigurasi.x || 420));
      fd.append('yAxis', String(cfg.konfigurasi.y || 60));
      fd.append('width', String(cfg.konfigurasi.lebar || 80));
      fd.append('height', String(cfg.konfigurasi.lebar || 80));
    } else {
      fd.append('tampilan', 'invisible');
    }
    if (alasan) fd.append('reason', String(alasan).slice(0, 120));
    if (lokasi) fd.append('location', String(lokasi).slice(0, 80));
    const { res, buf, json } = await panggil('POST', `${base(cfg)}/api/sign/pdf`, { headers: { Authorization: basic(cfg) }, body: fd }, { endpoint: '/api/sign/pdf', ringkas: { ukuran: pdf.length, tampilan: qr ? 'qr' : 'invisible' }, penggunaId });
    if (res.status !== 200 || !isPdf(buf)) throw new AppError(502, 'TTE_DITOLAK', `BSrE menolak penandatanganan: ${pesanGalatBsre(json, res.status)}`);
    return { pdf: buf, idDokumen: res.headers.get('id_dokumen') ?? res.headers.get('id-dokumen') ?? null };
  },
  async verify({ pdf, cfg, penggunaId }) {
    const fd = new FormData();
    fd.append('signed_file', new Blob([pdf], { type: 'application/pdf' }), 'dokumen.pdf');
    const { res, json } = await panggil('POST', `${base(cfg)}/api/sign/verify`, { headers: { Authorization: basic(cfg) }, body: fd }, { endpoint: '/api/sign/verify', ringkas: { ukuran: pdf.length }, penggunaId });
    if (res.status >= 500 || !json) throw new AppError(502, 'TTE_GAGAL', `Verifikasi BSrE gagal: ${pesanGalatBsre(json, res.status)}`);
    return { ...normalVerifikasiBsre(json), mentah: { summary: json.summary, notes: json.notes } };
  },
  async status({ nik, cfg, penggunaId }) {
    const { res, json } = await panggil('GET', `${base(cfg)}/api/user/status/${encodeURIComponent(String(nik))}`, { headers: { Authorization: basic(cfg) } }, { endpoint: '/api/user/status/{nik}', penggunaId });
    if (res.status === 401) throw new AppError(502, 'TTE_DITOLAK', 'Kredensial client Esign ditolak (401)');
    if (res.status >= 500 || !json || json._bukanJson) throw new AppError(502, 'TTE_GAGAL', `Cek status sertifikat gagal (HTTP ${res.status}) — periksa Base URL Esign Client`);
    const pesan = json?.message ?? json?.status ?? pesanGalatBsre(json, res.status);
    // Implementasi umum: status_code 1111 / message "ISSUE" = sertifikat terbit & aktif.
    // Cocokkan dengan juknis versi Esign Client yang dipasang; pesan selalu ditampilkan apa adanya.
    return { aktif: String(json?.status_code) === '1111' || /issue|aktif/i.test(String(pesan)), pesan: String(pesan).slice(0, 120) };
  },
};

/** Adapter generik JSON (PERURI / PRIVY / VIDA / LAINNYA) — MENUNGGU SPESIFIKASI/PKS. */
export const GENERIK = {
  async sign({ pdf, nik, passphrase, alasan, lokasi, cfg, penggunaId }) {
    const { res, json } = await panggil(
      'POST',
      `${base(cfg)}/sign`,
      { headers: { Authorization: basic(cfg), 'Content-Type': 'application/json' }, body: JSON.stringify({ file: pdf.toString('base64'), nik, passphrase, reason: alasan, location: lokasi }) },
      { endpoint: '/sign', ringkas: { ukuran: pdf.length }, penggunaId },
    );
    const out = json?.file ? Buffer.from(String(json.file), 'base64') : null;
    if (res.status >= 300 || !out || !isPdf(out)) throw new AppError(502, 'TTE_DITOLAK', `Penyedia TTE menolak: ${pesanGalatBsre(json, res.status)}`);
    return { pdf: out, idDokumen: json.id_dokumen ?? json.document_id ?? null };
  },
  async verify({ pdf, cfg, penggunaId }) {
    const { res, json } = await panggil(
      'POST',
      `${base(cfg)}/verify`,
      { headers: { Authorization: basic(cfg), 'Content-Type': 'application/json' }, body: JSON.stringify({ file: pdf.toString('base64') }) },
      { endpoint: '/verify', ringkas: { ukuran: pdf.length }, penggunaId },
    );
    if (res.status >= 300 || !json) throw new AppError(502, 'TTE_GAGAL', `Verifikasi gagal: ${pesanGalatBsre(json, res.status)}`);
    return { ...normalVerifikasiBsre(json), mentah: { summary: json.summary } };
  },
  async status() {
    return { aktif: false, pesan: 'Cek status tidak tersedia pada adapter generik (menunggu spesifikasi penyedia)' };
  },
};

export const PROVIDER = ['BSRE', 'PERURI', 'PRIVY', 'VIDA', 'LAINNYA'];
export function getAdapter(provider) {
  return String(provider ?? 'BSRE').toUpperCase() === 'BSRE' ? BSRE : GENERIK;
}
