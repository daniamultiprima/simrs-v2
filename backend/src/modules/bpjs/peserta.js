/**
 * IDENTITAS PESERTA JKN: No. kartu ATAU NIK.
 *
 * Peserta JKN boleh dilayani cukup dengan NIK/KTP (No. kartu tidak wajib dibawa). VClaim menyediakan
 * pencarian peserta dengan No. kartu (`/Peserta/nokartu/{13}`) maupun NIK (`/Peserta/nik/{16}`), sedangkan
 * dokumen JKN (SEP, rujukan, surat kontrol, klaim) tetap memakai No. kartu 13 digit. Maka setiap kolom
 * "No. kartu" yang diisi petugas/pasien menerima keduanya, lalu NIK diubah menjadi No. kartu di sini —
 * nilai yang DISIMPAN (kunjungan.no_kartu, pasien.no_bpjs) selalu No. kartu 13 digit.
 */
import { queryOne } from '../../db/pool.js';
import { ValidationError } from '../../core/errors.js';
import { cekNik, hanyaDigit } from '../../core/standar/index.js';
import { formatDate } from '../../utils/date.js';
import { vclaim, seg } from './bpjs.client.js';

const PESAN_FORMAT = 'Isi No. kartu BPJS (13 digit) atau NIK (16 digit)';
const PESAN_TIDAK_ADA = 'NIK tidak ditemukan sebagai peserta JKN di BPJS';

/** Jenis nomor dari input bebas (pemisah dibuang). */
export function jenisNomorPeserta(input) {
  const d = hanyaDigit(input);
  if (d.length === 13) return { jenis: 'NO_KARTU', nomor: d };
  if (d.length === 16) return { jenis: 'NIK', nomor: d };
  return { jenis: null, nomor: d };
}

/**
 * Input No. kartu / NIK → No. kartu JKN 13 digit.
 *  - kosong → null
 *  - 13 digit (spasi/tanda hubung boleh) → dipakai
 *  - 16 digit NIK → No. BPJS pasien bila NIK sama dengan data pasien, selain itu VClaim Peserta/nik
 * Galat dikembalikan sebagai ValidationError pada field `field` agar tampil di kolom yang benar.
 *
 * Jangan dipanggil di dalam transaksi yang memegang kunci baris (ada panggilan jaringan ke BPJS).
 * @param {unknown} input
 * @param {{ pasienId?: number|null, penggunaId?: number|null, field?: string, tanggal?: string }} [opsi]
 * @returns {Promise<string|null>}
 */
export async function resolveNoKartu(input, { pasienId = null, penggunaId = null, field = 'no_kartu', tanggal = formatDate() } = {}) {
  if (input === null || input === undefined || String(input).trim() === '') return null;
  const { jenis, nomor } = jenisNomorPeserta(input);
  if (jenis === 'NO_KARTU') {
    if (/^0{13}$/.test(nomor)) throw ValidationError({ [field]: 'No. kartu BPJS tidak valid' });
    return nomor;
  }
  if (jenis !== 'NIK') throw ValidationError({ [field]: PESAN_FORMAT });
  const pesanNik = cekNik(nomor);
  if (pesanNik) throw ValidationError({ [field]: pesanNik });

  if (pasienId) {
    const p = await queryOne('SELECT nik, no_bpjs FROM pasien WHERE id = ?', [pasienId]);
    if (p?.nik === nomor && /^\d{13}$/.test(String(p.no_bpjs ?? ''))) return p.no_bpjs;
  }

  let response;
  try {
    ({ response } = await vclaim('GET', `/Peserta/nik/${seg(nomor)}/tglSEP/${seg(tanggal)}`, undefined, penggunaId));
  } catch (err) {
    if (err?.code === 'INTEGRASI_NONAKTIF') {
      throw ValidationError({ [field]: 'Bridging BPJS belum aktif sehingga NIK tidak bisa diubah menjadi No. kartu — isi No. kartu BPJS 13 digit' });
    }
    if (err?.code === 'BPJS_ERROR' && err?.status === 422) throw ValidationError({ [field]: `${PESAN_TIDAK_ADA} (${err.message})` });
    throw err;
  }
  const noKartu = String(response?.peserta?.noKartu ?? '');
  if (!/^\d{13}$/.test(noKartu)) throw ValidationError({ [field]: PESAN_TIDAK_ADA });
  return noKartu;
}
