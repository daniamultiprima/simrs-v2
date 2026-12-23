/**
 * SIDIK (hash) ISI SOAP CPPT — HARUS identik dengan rumus deteksi "CPPT tersalin identik" di
 * modules/klaim/fraud.js:  SHA2(CONCAT_WS('|', c.subjective, c.objective, c.assessment, c.plan), 256)
 *
 * CONCAT_WS melewati NULL (tetapi TIDAK melewati string kosong) → di sini nilai null/undefined
 * dilewati, string (termasuk '') ikut digabung. Instruksi tidak termasuk (sama dengan fraud.js).
 * Diuji terhadap SHA2 MySQL di tests/dokumentasi-cepat.test.js.
 */
import { createHash } from 'node:crypto';

export const KOLOM_SOAP = ['subjective', 'objective', 'assessment', 'plan'];

/** @param {{ subjective?:string|null, objective?:string|null, assessment?:string|null, plan?:string|null }} c */
export function sidikSoap(c) {
  const bagian = KOLOM_SOAP.map((k) => c?.[k]).filter((v) => v !== null && v !== undefined).map(String);
  return createHash('sha256').update(bagian.join('|'), 'utf8').digest('hex');
}
