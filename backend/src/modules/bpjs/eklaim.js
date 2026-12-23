/**
 * E-KLAIM (Kemenkes) — web service aplikasi E-Klaim INA-CBG / iDRG.
 *
 * Aplikasi E-Klaim dipasang RS di server lokal; SIMRS mengirim data klaim ke
 * <url>/E-Klaim/ws.php. Payload WAJIB terenkripsi:
 *
 *   key        = hex → 32 byte (encryption_key dari menu Integrasi E-Klaim)
 *   ciphertext = AES-256-CBC(JSON, key, iv acak 16 byte)
 *   signature  = 10 byte pertama HMAC-SHA256(ciphertext, key)
 *   kirim      = base64( signature ‖ iv ‖ ciphertext )
 *
 * Respons berbentuk sama, dibungkus "----BEGIN ENCRYPTED DATA----" … "----END ENCRYPTED DATA----".
 * Signature diverifikasi sebelum didekripsi (menolak respons yang dimodifikasi).
 *
 * Metode yang dipakai: new_claim, set_claim_data, grouper (stage 1 & 2),
 * claim_final, send_claim_individual, reedit_claim, search_diagnosis.
 * Alur iDRG (E-Klaim 5.10+): idrg_diagnosa_set, idrg_procedure_set, grouper {grouper:"idrg"},
 * idrg_grouper_final, idrg_to_inacbg_import, grouper {grouper:"inacbg"}, inacbg_grouper_final.
 * Klaim elektronik (modules/klaim-elektronik): file_upload (metadata: nomor_sep, file_class, file_name;
 * data = base64 berkas), file_delete, file_get, get_claim_status, claim_print (PDF base64 di `data`).
 * Konten-type mengikuti contoh resmi: application/x-www-form-urlencoded, body = teks terenkripsi.
 */
import crypto from 'node:crypto';
import { AppError } from '../../core/errors.js';
import { requireIntegrasi, logIntegrasi } from '../../core/integrasi.js';
import { samarkanPii } from './bpjs.client.js';

/** Galat "Duplikasi nomor SEP" (E2007) pada new_claim — klaim sudah pernah dibuat. */
export const isDuplikatSep = (err) => err?.details?.errorNo === 'E2007' || /E2007|duplika|sudah ada|already/i.test(String(err?.message ?? ''));

/** Validasi & ubah kunci hex menjadi Buffer 32 byte. */
export function keyFromHex(hex) {
  const k = Buffer.from(String(hex ?? '').trim(), 'hex');
  if (k.length !== 32) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'Encryption key E-Klaim harus 64 karakter hex (32 byte)');
  return k;
}

export function eklaimEncrypt(data, key) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
  const enc = Buffer.concat([cipher.update(typeof data === 'string' ? data : JSON.stringify(data), 'utf8'), cipher.final()]);
  const sig = crypto.createHmac('sha256', key).update(enc).digest().subarray(0, 10);
  return Buffer.concat([sig, iv, enc]).toString('base64');
}

export function eklaimDecrypt(text, key) {
  const body = String(text)
    .replace(/----BEGIN ENCRYPTED DATA----/g, '')
    .replace(/----END ENCRYPTED DATA----/g, '')
    .replace(/\s+/g, '');
  const raw = Buffer.from(body, 'base64');
  if (raw.length < 27) throw new Error('Respons E-Klaim terlalu pendek');
  const sig = raw.subarray(0, 10);
  const iv = raw.subarray(10, 26);
  const enc = raw.subarray(26);
  const calc = crypto.createHmac('sha256', key).update(enc).digest().subarray(0, 10);
  if (!crypto.timingSafeEqual(sig, calc)) throw new Error('Signature respons E-Klaim tidak cocok');
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
  const plain = Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  return JSON.parse(plain);
}

/**
 * Panggil satu metode E-Klaim.
 * @param {string} method mis. 'new_claim'
 * @param {object} data   isi "data"
 * @param {{ meta?: object, penggunaId?: number|null, cfg?: object }} [opts]  meta = field tambahan metadata (mis. { stage: '1' })
 * @returns {Promise<any>} isi `response`
 */
export async function eklaimCall(method, data = {}, { meta = {}, penggunaId = null, cfg: cfgOverride = null, full = false } = {}) {
  const cfg = cfgOverride ?? (await requireIntegrasi('EKLAIM'));
  const url = String(cfg.konfigurasi.base_url ?? '');
  if (!url) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'URL WS E-Klaim belum diisi');
  const key = keyFromHex(cfg.rahasia.encryption_key);
  const payload = { metadata: { method, ...meta }, data };

  const started = Date.now();
  let text;
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: eklaimEncrypt(payload, key), redirect: 'error', signal: AbortSignal.timeout(30_000) });
    text = await res.text();
  } catch (err) {
    await logIntegrasi({ kode: 'EKLAIM', method, endpoint: 'ws.php', pesan: err.message, durasiMs: Date.now() - started, penggunaId });
    throw new AppError(504, 'EKLAIM_UNREACHABLE', 'Server E-Klaim tidak dapat dihubungi');
  }
  let json;
  try {
    json = eklaimDecrypt(text, key);
  } catch {
    // Beberapa error E-Klaim dikirim tanpa enkripsi (JSON biasa).
    try {
      json = JSON.parse(text);
    } catch {
      await logIntegrasi({ kode: 'EKLAIM', method, endpoint: 'ws.php', pesan: 'Respons tidak dapat dibaca', durasiMs: Date.now() - started, penggunaId });
      throw new AppError(502, 'EKLAIM_BAD_RESPONSE', 'Respons E-Klaim tidak dapat dibaca (periksa encryption key)');
    }
  }
  const code = String(json?.metadata?.code ?? '');
  const message = json?.metadata?.message ?? '';
  await logIntegrasi({ kode: 'EKLAIM', method, endpoint: 'ws.php', kodeRespon: code, pesan: message, durasiMs: Date.now() - started, request: { method, nomor_sep: data?.nomor_sep ?? meta.nomor_sep, ...(meta.file_class ? { file_class: meta.file_class } : {}) }, response: samarkanPii(json?.response), penggunaId });
  if (code !== '200') {
    // file_upload gagal (E2037) tetap mengembalikan file_id di metadata.response + respons asli data center
    // BPJS (upload_dc_bpjs_response) — dipakai modul klaim-elektronik untuk file_delete & pesan ke petugas.
    const dc = json?.metadata?.upload_dc_bpjs_response?.metaData ?? json?.metadata?.delete_dc_bpjs_response?.metaData ?? null;
    throw new AppError(422, 'EKLAIM_ERROR', `E-Klaim: ${message || 'gagal'}${dc?.message ? ` (BPJS: ${dc.message})` : ''}`, {
      eklaimCode: code,
      errorNo: json?.metadata?.error_no,
      ...(json?.metadata?.response?.file_id != null ? { fileId: String(json.metadata.response.file_id) } : {}),
      ...(dc ? { bpjs: { code: dc.code ?? null, message: dc.message ?? null } } : {}),
    });
  }
  // `full`: kembalikan seluruh JSON (grouper iDRG menaruh hasil di response_inacbg / response_idrg
  // & special_cmg_option di tingkat atas, bukan di `response`).
  return full ? json : json.response ?? json;
}
