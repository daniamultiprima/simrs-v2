/**
 * N3-01 — SARAN KODING AI ICD-10 / ICD-9-CM (+ penanda ICD-IM untuk iDRG).
 *
 * Alur: konteks klinis kunjungan (tersamar) → LLM → JSON {diagnosa[], prosedur[]} → VALIDASI KETAT terhadap
 * master ICD lokal (tabel icd10 / icd9cm, aktif): kode tak dikenal / format salah / kode kategori
 * (validcode = 0) DITOLAK SISTEM (tercatat sebagai TIDAK_VALID untuk evaluasi halusinasi, tidak ditawarkan);
 * nama kode diambil dari master (bukan dari AI); aturan koding (accpdx, asterisk, umur, jenis kelamin,
 * penyebab luar) dari master/icd.rules.js menjadi peringatan. Koder MENERIMA/MENOLAK per kode; kode yang
 * diterima dimasukkan ke form koding di layar & BARU tersimpan saat koder menekan Simpan (PUT /klaim/:id/koding).
 * Akurasi (diterima vs ditolak, kesesuaian dengan koding final klaim, kalibrasi keyakinan) → evaluasi().
 *
 * iDRG: E-Klaim 5.10 memakai ICD-10-IM & ICD-9-CM-IM 2023. Bila integrasi EKLAIM berflag `idrg`, prompt
 * meminta kode IM dan kolom `im` dari master ditampilkan. Validasi tetap terhadap master lokal yang sama
 * (impor berkas E-Klaim/iDRG di menu Master ICD agar kode IM tersedia).
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { AppError, NotFound, ValidationError } from '../../core/errors.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { cekKoding, flagEfektif, normalisasiKode10, normalisasiKode9 } from '../master/icd.rules.js';
import { konteksKunjungan } from './konteks.js';
import { panggilLlm } from './gerbang.js';
import { parseJsonLonggar } from './pseudonim.js';

const TIPE_DX = ['PRIMER', 'SEKUNDER', 'KOMPLIKASI', 'PENYEBAB_LUAR'];
const MAKS_SARAN = 25;

export function promptKoding({ idrg }) {
  return [
    'Anda adalah asisten koder klinis rumah sakit di Indonesia. Tugas: menyarankan kode diagnosis ICD-10 dan kode prosedur ICD-9-CM',
    `untuk klaim${idrg ? ' (iDRG — gunakan ICD-10-IM dan ICD-9-CM-IM 2023 bila ada padanannya)' : ' INA-CBG'} berdasarkan ringkasan klinis.`,
    'Aturan: pilih tepat SATU diagnosis PRIMER (kondisi utama yang paling banyak menyerap sumber daya, WHO ICD-10 Vol. 2 §4.4);',
    'kode penyebab luar (V01–Y98) hanya tipe PENYEBAB_LUAR; gunakan kode paling rinci (subkategori 4–5 karakter);',
    'jangan mengarang kode; bila bukti lemah beri keyakinan rendah; jangan menyalin identitas apa pun.',
    'Keluarkan HANYA JSON valid dengan bentuk:',
    '{"diagnosa":[{"kode":"J18.9","tipe":"PRIMER|SEKUNDER|KOMPLIKASI|PENYEBAB_LUAR","alasan":"bukti singkat dari teks","keyakinan":0.0}],',
    '"prosedur":[{"kode":"87.44","alasan":"bukti singkat","keyakinan":0.0}],"catatan":"kekurangan dokumentasi bila ada"}',
    'keyakinan bernilai 0 sampai 1.',
  ].join('\n');
}

const klemKeyakinan = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n > 1 && n <= 100 ? n / 100 : n)) : null;
};
const potong = (v, n) => (v == null ? null : String(v).trim().slice(0, n) || null);

/**
 * Validasi saran mentah dari model terhadap master (fungsi tanpa efek samping DB selain SELECT).
 * @param {{ diagnosa?:any[], prosedur?:any[] }} mentah
 * @param {{ jenis_kelamin?:string|null, tanggal_lahir?:string|null }} pasien
 * @param {(sql:string, p:any[]) => Promise<any[]>} [q]
 */
export async function validasiSaran(mentah, pasien, q = query) {
  const dxMentah = (Array.isArray(mentah?.diagnosa) ? mentah.diagnosa : []).slice(0, MAKS_SARAN);
  const pxMentah = (Array.isArray(mentah?.prosedur) ? mentah.prosedur : []).slice(0, MAKS_SARAN);
  const dx = dxMentah.filter((x) => x && typeof x === 'object').map((x) => ({
    kode_mentah: potong(x.kode, 40) ?? '',
    kode: normalisasiKode10(x.kode),
    tipe: TIPE_DX.includes(String(x.tipe ?? '').toUpperCase()) ? String(x.tipe).toUpperCase() : 'SEKUNDER',
    alasan: potong(x.alasan, 1000),
    keyakinan: klemKeyakinan(x.keyakinan),
  }));
  const px = pxMentah.filter((x) => x && typeof x === 'object').map((x) => ({
    kode_mentah: potong(x.kode, 40) ?? '',
    kode: normalisasiKode9(x.kode),
    alasan: potong(x.alasan, 1000),
    keyakinan: klemKeyakinan(x.keyakinan),
  }));
  const kode10 = [...new Set(dx.map((x) => x.kode).filter(Boolean))];
  const kode9 = [...new Set(px.map((x) => x.kode).filter(Boolean))];
  const [m10, m9] = await Promise.all([
    kode10.length ? q('SELECT * FROM icd10 WHERE kode IN (?) AND aktif = 1', [kode10]) : [],
    kode9.length ? q('SELECT * FROM icd9cm WHERE kode IN (?) AND aktif = 1', [kode9]) : [],
  ]);
  const map10 = new Map(m10.map((r) => [r.kode, r]));
  const map9 = new Map(m9.map((r) => [r.kode, r]));
  const items = [];
  const sudah = new Set();

  // Tepat satu PRIMER: bila model memberi > 1, yang keyakinannya tertinggi (dan valid) dipertahankan.
  const primerValid = dx.filter((x) => x.tipe === 'PRIMER' && x.kode && map10.has(x.kode) && (map10.get(x.kode).validcode === null || Number(map10.get(x.kode).validcode) !== 0));
  const primerTerpilih = primerValid.sort((a, b) => (b.keyakinan ?? 0) - (a.keyakinan ?? 0))[0] ?? null;

  for (const x of dx) {
    let galat = null;
    const row = x.kode ? map10.get(x.kode) : null;
    if (!x.kode) galat = 'Format bukan kode ICD-10';
    else if (!row) galat = 'Kode tidak ada di master ICD-10 lokal (aktif)';
    else if (row.validcode !== null && Number(row.validcode) === 0) galat = 'Kode kategori — bukan kode valid untuk koding (perlu subkode)';
    const kunci = `10:${x.kode ?? x.kode_mentah}`;
    if (sudah.has(kunci)) continue; // duplikat dari model
    sudah.add(kunci);
    let tipe = x.tipe;
    if (tipe === 'PRIMER' && x !== primerTerpilih) tipe = 'SEKUNDER';
    if (!galat && row && Number(flagEfektif(row).penyebab_luar)) tipe = 'PENYEBAB_LUAR';
    items.push({ jenis: 'ICD10', kode: (x.kode ?? x.kode_mentah).slice(0, 10), kode_mentah: x.kode_mentah, nama: row?.nama ?? null, tipe, alasan: x.alasan, keyakinan: x.keyakinan, valid: !galat, galat_validasi: galat, im: row ? (row.im ?? null) : null, flag: row ? flagEfektif(row) : null });
  }
  for (const x of px) {
    let galat = null;
    const row = x.kode ? map9.get(x.kode) : null;
    if (!x.kode) galat = 'Format bukan kode ICD-9-CM';
    else if (!row) galat = 'Kode tidak ada di master ICD-9-CM lokal (aktif)';
    else if (row.validcode !== null && Number(row.validcode) === 0) galat = 'Kode kategori — bukan kode valid untuk koding (perlu subkode)';
    const kunci = `9:${x.kode ?? x.kode_mentah}`;
    if (sudah.has(kunci)) continue;
    sudah.add(kunci);
    items.push({ jenis: 'ICD9CM', kode: (x.kode ?? x.kode_mentah).slice(0, 10), kode_mentah: x.kode_mentah, nama: row?.nama ?? null, tipe: null, alasan: x.alasan, keyakinan: x.keyakinan, valid: !galat, galat_validasi: galat, im: row ? (row.im ?? null) : null, flag: null });
  }
  // Aturan koding atas diagnosis valid (peringatan per kode).
  const temuan = cekKoding({ diagnosa: items.filter((i) => i.jenis === 'ICD10' && i.valid).map((i) => ({ kode: i.kode, tipe: i.tipe, flag: i.flag })), pasien });
  for (const i of items) {
    i.peringatan = temuan.filter((t) => t.kode === i.kode).map((t) => t.pesan);
    delete i.flag;
  }
  return items;
}

/** Buat saran koding baru untuk kunjungan. */
export async function buatSaran(req, kunjunganId) {
  const ctx = await konteksKunjungan(kunjunganId, { sertakanKode: true, sertakanCppt: true });
  const eklaim = await getIntegrasi('EKLAIM');
  const idrg = Boolean(eklaim.aktif && eklaim.konfigurasi?.idrg);
  const r = await panggilLlm(req, { fitur: 'KODING', kunjunganId, system: promptKoding({ idrg }), pesan: `Ringkasan klinis:\n${ctx.teks}`, identitas: ctx.identitas, json: true });
  const mentah = parseJsonLonggar(r.teks);
  if (!mentah) throw new AppError(502, 'AI_KELUARAN_TIDAK_VALID', 'Keluaran AI tidak dapat dibaca (bukan JSON). Coba lagi atau lakukan koding manual.');
  const items = await validasiSaran(mentah, ctx.pasien);
  const id = await transaction(async (conn) => {
    const s = await query(
      'INSERT INTO ai_saran_koding (kunjungan_id, panggilan_id, model, idrg, jumlah_valid, jumlah_ditolak_sistem, catatan_ai, dibuat_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [kunjunganId, r.panggilanId, r.model, idrg ? 1 : 0, items.filter((i) => i.valid).length, items.filter((i) => !i.valid).length, potong(mentah.catatan, 1000), req.user.id],
      conn,
    );
    for (const i of items) {
      await query(
        `INSERT INTO ai_saran_koding_item (saran_id, jenis, kode, kode_mentah, nama, tipe, alasan, keyakinan, valid, galat_validasi, peringatan, im, keputusan)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [s.insertId, i.jenis, i.kode, i.kode_mentah, i.nama, i.tipe, i.alasan, i.keyakinan, i.valid ? 1 : 0, i.galat_validasi, JSON.stringify(i.peringatan ?? []), i.im, i.valid ? 'MENUNGGU' : 'TIDAK_VALID'],
        conn,
      );
    }
    return s.insertId;
  });
  return getSaran(id);
}

export async function getSaran(id) {
  const s = await queryOne('SELECT s.*, u.nama AS dibuat_nama FROM ai_saran_koding s LEFT JOIN pengguna u ON u.id = s.dibuat_by WHERE s.id = ?', [id]);
  if (!s) throw NotFound('Saran koding');
  s.items = await query(
    `SELECT i.*, u.nama AS diputus_nama FROM ai_saran_koding_item i LEFT JOIN pengguna u ON u.id = i.diputus_by
      WHERE i.saran_id = ? ORDER BY i.valid DESC, i.jenis, FIELD(i.tipe, 'PRIMER','SEKUNDER','KOMPLIKASI','PENYEBAB_LUAR'), i.keyakinan DESC, i.id`,
    [id],
  );
  return s;
}

/** Saran terakhir untuk kunjungan (atau null). */
export async function saranTerakhir(kunjunganId) {
  const s = await queryOne('SELECT id FROM ai_saran_koding WHERE kunjungan_id = ? ORDER BY id DESC LIMIT 1', [kunjunganId]);
  return s ? getSaran(s.id) : null;
}

/** Keputusan koder per kode (tidak mengubah klaim). */
export async function putuskanItem(itemId, { keputusan, alasan }, userId) {
  const it = await queryOne('SELECT i.*, s.kunjungan_id FROM ai_saran_koding_item i JOIN ai_saran_koding s ON s.id = i.saran_id WHERE i.id = ?', [itemId]);
  if (!it) throw NotFound('Kode saran');
  if (!it.valid) throw new AppError(409, 'CONFLICT', 'Kode ini ditolak sistem (tidak ada di master ICD) dan tidak dapat diterima');
  if (keputusan === 'DITOLAK' && !String(alasan ?? '').trim()) throw ValidationError({ alasan: 'Alasan penolakan wajib diisi (dasar evaluasi akurasi)' });
  await query('UPDATE ai_saran_koding_item SET keputusan = ?, alasan_koder = ?, diputus_by = ?, diputus_at = NOW() WHERE id = ?', [keputusan, potong(alasan, 500), userId, itemId]);
  return { ...(await queryOne('SELECT * FROM ai_saran_koding_item WHERE id = ?', [itemId])), kunjungan_id: it.kunjungan_id };
}

/**
 * Evaluasi kinerja saran koding (SaMD — pemantauan pascapemakaian, KMK 951/2026).
 * @param {{ dari:string, sampai:string }} p
 */
export async function evaluasi({ dari, sampai }) {
  const rentang = [dari, sampai];
  const [ringkas, perBand, ditolakTeratas, saran] = await Promise.all([
    query(
      `SELECT i.jenis, COUNT(*) AS total, SUM(i.valid = 0) AS tidak_valid, SUM(i.keputusan = 'DITERIMA') AS diterima,
              SUM(i.keputusan = 'DITOLAK') AS ditolak, SUM(i.keputusan = 'MENUNGGU') AS menunggu
         FROM ai_saran_koding_item i JOIN ai_saran_koding s ON s.id = i.saran_id
        WHERE s.created_at >= ? AND s.created_at < DATE_ADD(?, INTERVAL 1 DAY) GROUP BY i.jenis`,
      rentang,
    ),
    query(
      `SELECT CASE WHEN i.keyakinan IS NULL THEN 'TANPA' WHEN i.keyakinan < 0.5 THEN 'RENDAH' WHEN i.keyakinan < 0.8 THEN 'SEDANG' ELSE 'TINGGI' END AS band,
              SUM(i.keputusan = 'DITERIMA') AS diterima, SUM(i.keputusan = 'DITOLAK') AS ditolak
         FROM ai_saran_koding_item i JOIN ai_saran_koding s ON s.id = i.saran_id
        WHERE i.valid = 1 AND s.created_at >= ? AND s.created_at < DATE_ADD(?, INTERVAL 1 DAY) GROUP BY band`,
      rentang,
    ),
    query(
      `SELECT i.jenis, i.kode, MAX(i.nama) AS nama, COUNT(*) AS n FROM ai_saran_koding_item i JOIN ai_saran_koding s ON s.id = i.saran_id
        WHERE i.keputusan = 'DITOLAK' AND s.created_at >= ? AND s.created_at < DATE_ADD(?, INTERVAL 1 DAY)
        GROUP BY i.jenis, i.kode ORDER BY n DESC LIMIT 10`,
      rentang,
    ),
    // Saran terakhir per kunjungan dalam periode → bandingkan dengan koding final klaim.
    query(
      `SELECT s.id, s.kunjungan_id, kl.koding FROM ai_saran_koding s
         JOIN (SELECT MAX(id) AS id FROM ai_saran_koding WHERE created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY) GROUP BY kunjungan_id) t ON t.id = s.id
         LEFT JOIN klaim kl ON kl.kunjungan_id = s.kunjungan_id`,
      rentang,
    ),
  ]);
  const n = (v) => Number(v ?? 0);
  // Kesesuaian dengan koding final (hanya klaim yang sudah dikoding koder).
  let kodeFinal = 0;
  let finalDisarankan = 0;
  let diterimaTotal = 0;
  let diterimaDipakai = 0;
  const denganKoding = saran.filter((s) => {
    const k = typeof s.koding === 'string' ? JSON.parse(s.koding) : s.koding;
    return k?.diagnosa?.length;
  });
  if (denganKoding.length) {
    const items = await query("SELECT saran_id, jenis, kode, keputusan FROM ai_saran_koding_item WHERE valid = 1 AND saran_id IN (?)", [denganKoding.map((s) => s.id)]);
    for (const s of denganKoding) {
      const k = typeof s.koding === 'string' ? JSON.parse(s.koding) : s.koding;
      const final = new Set([...(k.diagnosa ?? []).map((d) => `ICD10:${d.kode}`), ...(k.prosedur ?? []).map((p) => `ICD9CM:${p.kode}`)]);
      const milik = items.filter((i) => i.saran_id === s.id);
      const disarankan = new Set(milik.map((i) => `${i.jenis}:${i.kode}`));
      kodeFinal += final.size;
      finalDisarankan += [...final].filter((x) => disarankan.has(x)).length;
      for (const i of milik.filter((x) => x.keputusan === 'DITERIMA')) {
        diterimaTotal += 1;
        if (final.has(`${i.jenis}:${i.kode}`)) diterimaDipakai += 1;
      }
    }
  }
  const rasio = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
  const perJenis = ringkas.map((r) => ({
    jenis: r.jenis,
    total: n(r.total),
    tidak_valid: n(r.tidak_valid),
    diterima: n(r.diterima),
    ditolak: n(r.ditolak),
    menunggu: n(r.menunggu),
    persen_diterima: rasio(n(r.diterima), n(r.diterima) + n(r.ditolak)),
    persen_tidak_valid: rasio(n(r.tidak_valid), n(r.total)),
  }));
  return {
    periode: { dari, sampai },
    jumlah_kunjungan: saran.length,
    per_jenis: perJenis,
    kalibrasi: ['TINGGI', 'SEDANG', 'RENDAH', 'TANPA'].map((b) => {
      const r = perBand.find((x) => x.band === b) ?? {};
      return { band: b, diterima: n(r.diterima), ditolak: n(r.ditolak), persen_diterima: rasio(n(r.diterima), n(r.diterima) + n(r.ditolak)) };
    }),
    kesesuaian_final: {
      klaim_dikoding: denganKoding.length,
      cakupan_persen: rasio(finalDisarankan, kodeFinal),
      diterima_dipakai_persen: rasio(diterimaDipakai, diterimaTotal),
    },
    ditolak_teratas: ditolakTeratas.map((r) => ({ ...r, n: n(r.n) })),
  };
}
