/**
 * GERBANG TATA KELOLA AI — setiap panggilan penyedia AI dari fitur WAJIB lewat sini.
 *
 * Urutan pemeriksaan (gagal → tidak ada data yang keluar, panggilan DITOLAK tercatat):
 *  1. Fitur aktif (ai_fitur) — diaktifkan admin (ai.kelola) dan hanya bisa aktif bila DPIA disetujui.
 *  2. DPIA (pdp_dpia, modul PDP) berstatus DISETUJUI dengan pemicu TEKNOLOGI_BARU (AI) — diperiksa ulang
 *     pada SETIAP panggilan (DPIA ditarik/diganti versi baru → fitur berhenti sampai versi baru disetujui).
 *  3. Integrasi penyedia (AI_LLM / AI_STT) aktif di Konsol.
 *  4. Lokasi penyedia: EKSTERNAL ditolak bila "hanya on-premise" atau admin belum memberi izin eksternal
 *     secara sadar (dasar/PKS tercatat).
 *  5. Batas laju per pengguna per jam, kuota token harian, anggaran biaya bulanan.
 *  6. Pseudonimisasi diperiksa (cekBocor) — identitas tersisa → batal.
 * Setiap panggilan (OK/GAGAL/DITOLAK) dicatat di ai_panggilan: siapa, fitur, kunjungan, token, biaya,
 * durasi, hash prompt; isi prompt (sudah tersamar) hanya bila `simpan_prompt` diaktifkan.
 */
import crypto from 'node:crypto';
import { query, queryOne } from '../../db/pool.js';
import { AppError } from '../../core/errors.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { formatDate } from '../../utils/date.js';
import { KODE_LLM, KODE_STT, panggilLlmMentah, transkripsiMentah, lokasiPenyedia, normalLlm, normalStt } from './penyedia.js';
import { cekBocor, samarkanTeks } from './pseudonim.js';

export const PENANDA_AI = 'Saran AI — verifikasi sebelum digunakan';

export const FITUR = {
  KODING: { label: 'Saran koding ICD-10 / ICD-9-CM', jenis: ['LLM'] },
  SCRIBE: { label: 'AI scribe — transkripsi konsultasi & draf SOAP', jenis: ['STT', 'LLM'] },
  RINGKASAN_PULANG: { label: 'Draf ringkasan pulang / resume medis', jenis: ['LLM'] },
};
export const KODE_FITUR = Object.keys(FITUR);

export async function getPengaturanAi(conn) {
  const r = await queryOne('SELECT * FROM ai_pengaturan WHERE id = 1', [], conn);
  if (r) return r;
  await query('INSERT IGNORE INTO ai_pengaturan (id) VALUES (1)', [], conn);
  return queryOne('SELECT * FROM ai_pengaturan WHERE id = 1', [], conn);
}

const pemicuArray = (v) => {
  if (Array.isArray(v)) return v;
  try {
    return JSON.parse(v ?? '[]') ?? [];
  } catch {
    return [];
  }
};

/**
 * Status DPIA dasar pemrosesan AI. DPIA yang sudah diganti versi baru DISETUJUI tetap sah lewat versi
 * terbarunya (satu grup).
 * @returns {Promise<{ ok:boolean, alasan:string|null, dpia:object|null }>}
 */
export async function statusDpia(dpiaId, conn) {
  if (!dpiaId) return { ok: false, alasan: 'DPIA untuk pemrosesan AI belum dipilih (menu Pelindungan Data → DPIA).', dpia: null };
  const d = await queryOne('SELECT id, no_dpia, grup_id, versi, judul, status, pemicu, tinjau_berikut FROM pdp_dpia WHERE id = ?', [dpiaId], conn);
  if (!d) return { ok: false, alasan: 'DPIA tidak ditemukan', dpia: null };
  const berlaku = d.status === 'DISETUJUI' ? d : await queryOne("SELECT id, no_dpia, grup_id, versi, judul, status, pemicu, tinjau_berikut FROM pdp_dpia WHERE grup_id = ? AND status = 'DISETUJUI' ORDER BY versi DESC LIMIT 1", [d.grup_id ?? d.id], conn);
  const ringkas = (x) => ({ id: x.id, no_dpia: x.no_dpia, versi: x.versi, judul: x.judul, status: x.status, tinjau_berikut: x.tinjau_berikut ? String(x.tinjau_berikut).slice(0, 10) : null });
  if (!berlaku) return { ok: false, alasan: `DPIA ${d.no_dpia} berstatus ${d.status} — wajib DISETUJUI DPO sebelum fitur AI digunakan.`, dpia: ringkas(d) };
  if (!pemicuArray(berlaku.pemicu).includes('TEKNOLOGI_BARU')) {
    return { ok: false, alasan: `DPIA ${berlaku.no_dpia} tidak mencantumkan pemicu "Teknologi baru (AI/machine learning)".`, dpia: ringkas(berlaku) };
  }
  const tinjau = berlaku.tinjau_berikut ? String(berlaku.tinjau_berikut).slice(0, 10) : null;
  return { ok: true, alasan: tinjau && tinjau < formatDate() ? `Peringatan: jadwal tinjau ulang DPIA (${tinjau}) sudah lewat.` : null, dpia: ringkas(berlaku) };
}

/** Status penyedia (tanpa rahasia) untuk UI & gerbang. */
async function statusPenyedia(kode) {
  const cfg = await getIntegrasi(kode);
  const c = kode === KODE_LLM ? normalLlm(cfg) : normalStt(cfg);
  const out = { aktif: cfg.aktif, penyedia: c.penyedia, model: c.model || null, lokasi: null, galat: null };
  if (cfg.aktif && c.baseUrl) {
    try {
      out.lokasi = await lokasiPenyedia(c.baseUrl);
    } catch (e) {
      out.galat = e.message;
    }
  }
  return out;
}

/** Ringkasan kesiapan semua fitur (dipakai UI untuk menampilkan/menyembunyikan tombol). */
export async function statusAi() {
  const [peng, fitur, llm, stt] = await Promise.all([getPengaturanAi(), query('SELECT * FROM ai_fitur'), statusPenyedia(KODE_LLM), statusPenyedia(KODE_STT)]);
  const dpia = await statusDpia(peng.dpia_id);
  const byKode = Object.fromEntries(fitur.map((f) => [f.kode, f]));
  const penyediaOk = (p) => {
    if (!p.aktif) return 'Integrasi belum diaktifkan di Konsol Sistem → Integrasi';
    if (p.galat) return p.galat;
    if (p.lokasi === 'EKSTERNAL' && peng.hanya_on_premise) return 'Penyedia berada di luar jaringan RS, sedangkan pengaturan "hanya on-premise" aktif';
    if (p.lokasi === 'EKSTERNAL' && !peng.izinkan_eksternal) return 'Penyedia eksternal belum diizinkan admin (dasar/PKS belum dicatat)';
    return null;
  };
  const hasil = {};
  for (const [kode, def] of Object.entries(FITUR)) {
    const f = byKode[kode];
    let alasan = null;
    if (!f?.aktif) alasan = 'Fitur belum diaktifkan admin (menu Layanan AI)';
    else if (!dpia.ok) alasan = dpia.alasan;
    else for (const j of def.jenis) alasan ??= penyediaOk(j === 'LLM' ? llm : stt);
    hasil[kode] = { label: def.label, aktif: Boolean(f?.aktif), siap: !alasan, alasan };
  }
  return {
    fitur: hasil,
    dpia,
    llm,
    stt,
    hanya_on_premise: Boolean(peng.hanya_on_premise),
    izinkan_eksternal: Boolean(peng.izinkan_eksternal),
    penanda: PENANDA_AI,
  };
}

// ---- Pencatatan -------------------------------------------------------------------------------
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

async function catatPanggilan(row) {
  try {
    const r = await query(
      `INSERT INTO ai_panggilan (fitur, jenis, penyedia, model, lokasi, pengguna_id, kunjungan_id, status, kode_galat, pesan_galat,
                                 token_masuk, token_keluar, detik_audio, biaya, durasi_ms, prompt_hash, prompt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.fitur, row.jenis, row.penyedia ?? null, row.model ?? null, row.lokasi ?? null, row.penggunaId ?? null, row.kunjunganId ?? null,
        row.status, row.kodeGalat ?? null, row.pesanGalat ? String(row.pesanGalat).slice(0, 500) : null,
        row.tokenMasuk ?? 0, row.tokenKeluar ?? 0, row.detikAudio ?? 0, row.biaya ?? 0, row.durasiMs ?? null, row.promptHash ?? null, row.prompt ?? null,
      ],
    );
    return r.insertId;
  } catch (err) {
    console.error('[ai_panggilan] gagal mencatat:', err.message);
    return null;
  }
}

export function hitungBiaya(peng, { tokenMasuk = 0, tokenKeluar = 0, detikAudio = 0 }) {
  const b = (Number(tokenMasuk) / 1000) * Number(peng.biaya_per_1k_masuk) + (Number(tokenKeluar) / 1000) * Number(peng.biaya_per_1k_keluar) + (Number(detikAudio) / 60) * Number(peng.biaya_per_menit_audio);
  return Math.round(b * 10_000) / 10_000;
}

/** Pemeriksaan 1–5. Melempar AppError dengan kode yang jelas. */
async function periksaGerbang({ fitur, jenis, penggunaId }) {
  if (!FITUR[fitur]) throw new AppError(400, 'AI_FITUR', 'Fitur AI tidak dikenal');
  const [peng, f] = await Promise.all([getPengaturanAi(), queryOne('SELECT aktif FROM ai_fitur WHERE kode = ?', [fitur])]);
  if (!f?.aktif) throw new AppError(503, 'AI_NONAKTIF', `${FITUR[fitur].label} belum diaktifkan. Admin dapat mengaktifkannya di menu Layanan AI setelah DPIA disetujui.`);
  const dpia = await statusDpia(peng.dpia_id);
  if (!dpia.ok) throw new AppError(503, 'AI_DPIA_BELUM', dpia.alasan);
  const kode = jenis === 'STT' ? KODE_STT : KODE_LLM;
  const cfg = await getIntegrasi(kode);
  if (!cfg.aktif) throw new AppError(503, 'INTEGRASI_NONAKTIF', `Penyedia AI (${jenis === 'STT' ? 'pengenalan suara' : 'model bahasa'}) belum diaktifkan. Super Admin dapat mengisinya di Konsol Sistem → Integrasi.`);
  const c = jenis === 'STT' ? normalStt(cfg) : normalLlm(cfg);
  const lokasi = await lokasiPenyedia(c.baseUrl);
  if (lokasi === 'EKSTERNAL' && peng.hanya_on_premise) throw new AppError(403, 'AI_EKSTERNAL_DITOLAK', 'Penyedia AI berada di luar jaringan RS, sedangkan pengaturan "hanya on-premise" aktif. Data pasien tidak dikirim.');
  if (lokasi === 'EKSTERNAL' && !peng.izinkan_eksternal) throw new AppError(403, 'AI_EKSTERNAL_DITOLAK', 'Penyedia AI eksternal belum diizinkan admin (dasar pemrosesan/PKS belum dicatat). Data pasien tidak dikirim.');

  // Batas laju & biaya.
  const [perJam, tokenHari, biayaBulan] = await Promise.all([
    queryOne("SELECT COUNT(*) AS n FROM ai_panggilan WHERE pengguna_id = ? AND status <> 'DITOLAK' AND created_at >= NOW() - INTERVAL 1 HOUR", [penggunaId]),
    queryOne("SELECT COALESCE(SUM(token_masuk + token_keluar), 0) AS n FROM ai_panggilan WHERE created_at >= CURDATE()"),
    queryOne("SELECT COALESCE(SUM(biaya), 0) AS n FROM ai_panggilan WHERE created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')"),
  ]);
  if (Number(perJam.n) >= Number(peng.batas_per_jam_pengguna)) throw new AppError(429, 'AI_BATAS_LAJU', `Batas ${peng.batas_per_jam_pengguna} permintaan AI per jam untuk akun Anda tercapai. Coba lagi nanti.`);
  if (jenis === 'LLM' && Number(peng.batas_token_harian) > 0 && Number(tokenHari.n) >= Number(peng.batas_token_harian)) throw new AppError(429, 'AI_KUOTA_TOKEN', 'Kuota token AI harian rumah sakit sudah habis. Hubungi admin.');
  if (Number(peng.anggaran_bulanan) > 0 && Number(biayaBulan.n) >= Number(peng.anggaran_bulanan)) throw new AppError(429, 'AI_ANGGARAN', 'Anggaran biaya AI bulan ini sudah habis. Hubungi admin.');
  return { peng, cfg, lokasi };
}

/**
 * Lapis akhir pseudonimisasi atas SELURUH prompt (fungsi murni, diuji): bagian yang dirakit dari data
 * master/struktur (nama unit/ruang, layanan, obat, signa, ICD) bisa kebetulan memuat token nama pasien —
 * mis. pasien "Melati" dirawat di "Ruang Melati". Tanpa lapis ini gerbang SELALU menolak pasien tersebut;
 * dengan lapis ini token itu disamarkan sehingga tidak ada identitas yang terkirim dan pasien tetap
 * terlayani. cekBocor() sesudahnya tetap menjadi pemeriksa gagal-aman.
 * @returns {{ system: string, pesan: string, bocor: string[] }}
 */
export function siapkanPrompt({ system, pesan, identitas }) {
  const id = identitas ?? {};
  const sys = samarkanTeks(system, id);
  const psn = samarkanTeks(pesan, id);
  return { system: sys, pesan: psn, bocor: cekBocor(`${sys}\n${psn}`, id) };
}

/**
 * Panggilan LLM teraudit.
 * @param {import('express').Request} req
 * @param {{ fitur:string, kunjunganId?:number, system:string, pesan:string, identitas:object, maksToken?:number, json?:boolean }} p
 * @returns {Promise<{ teks:string, panggilanId:number|null, model:string, lokasi:string }>}
 */
export async function panggilLlm(req, { fitur, kunjunganId = null, system: systemAsli, pesan: pesanAsli, identitas, maksToken, json = true }) {
  const penggunaId = req.user?.id ?? null;
  const dasar = { fitur, jenis: 'LLM', penggunaId, kunjunganId };
  let gerbang;
  try {
    gerbang = await periksaGerbang({ fitur, jenis: 'LLM', penggunaId });
  } catch (err) {
    await catatPanggilan({ ...dasar, status: 'DITOLAK', kodeGalat: err.code, pesanGalat: err.message });
    throw err;
  }
  // 6) Penyamaran akhir seluruh prompt + gagal aman: identitas pasien tidak boleh tersisa di prompt.
  const { system, pesan, bocor } = siapkanPrompt({ system: systemAsli, pesan: pesanAsli, identitas });
  if (bocor.length) {
    await catatPanggilan({ ...dasar, status: 'DITOLAK', kodeGalat: 'AI_PSEUDONIM_GAGAL', pesanGalat: `Identitas terdeteksi: ${bocor.join(', ')}` });
    throw new AppError(422, 'AI_PSEUDONIM_GAGAL', `Teks masih memuat identitas pasien (${bocor.join(', ')}) — permintaan dibatalkan, data tidak dikirim.`);
  }
  const prompt = `${system}\n---\n${pesan}`;
  const mulai = Date.now();
  try {
    const r = await panggilLlmMentah({ system, pesan, maksToken, json }, { penggunaId, cfgAktif: gerbang.cfg });
    const biaya = hitungBiaya(gerbang.peng, r);
    const panggilanId = await catatPanggilan({
      ...dasar, status: 'OK', penyedia: r.penyedia, model: r.model, lokasi: r.lokasi, tokenMasuk: r.tokenMasuk, tokenKeluar: r.tokenKeluar, biaya,
      durasiMs: Date.now() - mulai, promptHash: sha256(prompt), prompt: gerbang.peng.simpan_prompt ? prompt : null,
    });
    return { teks: r.teks, panggilanId, model: r.model, lokasi: r.lokasi };
  } catch (err) {
    await catatPanggilan({ ...dasar, status: 'GAGAL', lokasi: gerbang.lokasi, kodeGalat: err.code ?? 'GALAT', pesanGalat: err.message, durasiMs: Date.now() - mulai, promptHash: sha256(prompt) });
    throw err instanceof AppError ? err : new AppError(502, 'AI_PENYEDIA_GALAT', 'Penyedia AI gagal memproses permintaan');
  }
}

/**
 * Transkripsi teraudit (fitur SCRIBE).
 * @returns {Promise<{ teks:string, durasiDetik:number|null, panggilanId:number|null }>}
 */
export async function transkripsi(req, { fitur = 'SCRIBE', kunjunganId, buffer, mime, namaFile }) {
  const penggunaId = req.user?.id ?? null;
  const dasar = { fitur, jenis: 'STT', penggunaId, kunjunganId };
  let gerbang;
  try {
    gerbang = await periksaGerbang({ fitur, jenis: 'STT', penggunaId });
  } catch (err) {
    await catatPanggilan({ ...dasar, status: 'DITOLAK', kodeGalat: err.code, pesanGalat: err.message });
    throw err;
  }
  const mulai = Date.now();
  try {
    const r = await transkripsiMentah({ buffer, mime, namaFile }, { penggunaId, cfgAktif: gerbang.cfg });
    const detikAudio = r.durasiDetik ?? 0;
    const panggilanId = await catatPanggilan({
      ...dasar, status: 'OK', penyedia: r.penyedia, model: r.model, lokasi: r.lokasi, detikAudio, biaya: hitungBiaya(gerbang.peng, { detikAudio }), durasiMs: Date.now() - mulai,
      promptHash: crypto.createHash('sha256').update(buffer).digest('hex'),
    });
    return { teks: r.teks, durasiDetik: r.durasiDetik, panggilanId };
  } catch (err) {
    await catatPanggilan({ ...dasar, status: 'GAGAL', lokasi: gerbang.lokasi, kodeGalat: err.code ?? 'GALAT', pesanGalat: err.message, durasiMs: Date.now() - mulai });
    throw err instanceof AppError ? err : new AppError(502, 'AI_PENYEDIA_GALAT', 'Layanan transkripsi gagal memproses audio');
  }
}

/**
 * Fitur siap? Dipakai rute SEBELUM data dikumpulkan/audio disimpan (menolak lebih awal). Penolakan dicatat
 * di ai_panggilan (status DITOLAK) sebagai jejak upaya pemakaian.
 */
export async function assertFiturSiap(fitur, req = null, kunjunganId = null) {
  const s = await statusAi();
  const f = s.fitur[fitur];
  if (f?.siap) return;
  const alasan = f?.alasan ?? 'Fitur AI belum siap';
  let err;
  if (!f?.aktif) err = new AppError(503, 'AI_NONAKTIF', alasan);
  else if (!s.dpia.ok) err = new AppError(503, 'AI_DPIA_BELUM', alasan);
  else if (/belum diaktifkan di Konsol/i.test(alasan)) err = new AppError(503, 'INTEGRASI_NONAKTIF', 'Penyedia AI belum diaktifkan. Super Admin dapat mengisinya di Konsol Sistem → Integrasi.');
  else if (/luar jaringan|eksternal/i.test(alasan)) err = new AppError(403, 'AI_EKSTERNAL_DITOLAK', `${alasan}. Data pasien tidak dikirim.`);
  else err = new AppError(503, 'AI_PENYEDIA_BELUM_SIAP', alasan);
  await catatPanggilan({ fitur, jenis: 'LLM', penggunaId: req?.user?.id ?? null, kunjunganId, status: 'DITOLAK', kodeGalat: err.code, pesanGalat: err.message });
  throw err;
}
