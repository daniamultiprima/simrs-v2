/**
 * PENDUKUNG IHE MHD (paket G3, N3-18) — hash SHA-1 isi berkas untuk DocumentReference.content.attachment.hash.
 *
 * FHIR R4 `Attachment.hash` = SHA-1 (Base64) dari data; IHE MHD memakainya sebagai `hash` XDS. Hash TTE
 * yang tersimpan di SIMRS adalah SHA-256 sehingga SHA-1 dihitung dari berkas fisik saat dibaca:
 *  - cache di memori per (id lampiran, ukuran) — berkas lampiran tidak pernah diubah di tempat;
 *  - batas total byte per permintaan (`anggaran`) agar pencarian besar tidak membaca puluhan MB;
 *    entri di luar anggaran dikirim tanpa hash (elemen opsional pada profil MHD Minimal).
 */
import crypto from 'node:crypto';
import path from 'node:path';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { env } from '../../config/env.js';

const PRIVATE_DIR = path.resolve(env.UPLOAD_DIR, 'private');
const cache = new Map();
const MAKS_CACHE = 5000;

/** Anggaran byte baca hash per permintaan (bawaan 50 MB). */
export const buatAnggaran = (bytes = 50 * 1024 * 1024) => ({ sisa: bytes });

/**
 * SHA-1 Base64 isi lampiran; null bila berkas hilang / di luar anggaran / path tidak sah.
 * @param {{ id:number, path:string, ukuran?:number }} lampiran
 * @param {{ sisa:number }} [anggaran]
 */
export async function hashLampiranSha1(lampiran, anggaran) {
  if (!lampiran?.path) return null;
  const full = path.resolve(PRIVATE_DIR, String(lampiran.path));
  if (!full.startsWith(PRIVATE_DIR + path.sep)) return null; // cegah path traversal
  let st;
  try {
    st = await stat(full);
  } catch {
    return null;
  }
  if (!st.isFile()) return null;
  const kunci = `${lampiran.id}:${st.size}:${st.mtimeMs}`;
  if (cache.has(kunci)) return cache.get(kunci);
  if (anggaran) {
    if (anggaran.sisa < st.size) return null;
    anggaran.sisa -= st.size;
  }
  const h = crypto.createHash('sha1');
  try {
    await new Promise((resolve, reject) => {
      createReadStream(full).on('data', (d) => h.update(d)).on('end', resolve).on('error', reject);
    });
  } catch {
    return null;
  }
  const hasil = h.digest('base64');
  if (cache.size >= MAKS_CACHE) cache.delete(cache.keys().next().value);
  cache.set(kunci, hasil);
  return hasil;
}
