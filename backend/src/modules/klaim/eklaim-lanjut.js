/**
 * E-KLAIM LANJUTAN per klaim — ANALISIS-GAP-2026-NOV N1-06, N1-07, N1-08 (migrasi 670).
 *
 *  N1-06 SITB      : nomor register SITB untuk diagnosis TB A15–A19 → sitb_validate / sitb_invalidate.
 *  N1-07 Stage 2   : pilih special CMG (special_cmg_option stage 1) → grouper stage 2 → tarif top-up.
 *  N1-08 Data 5.10.6: data klinis otomatis (data-klinis.js) + koreksi koder; payor non-JKN dengan
 *                    nomor klaim dari generate_claim_number.
 *
 * Rujukan field: Manual WS E-Klaim 5.10 (salinan https://eklaim-manual-ws.netlify.app/ — §4 set_claim_data,
 * §17 grouping INA-CBG stage 2, §32 generate_claim_number, §33 sitb_validate, §34 sitb_invalidate).
 * ASUMSI (cocokkan dengan E-Klaim yang terpasang di RS): pada mode iDRG, stage 2 INA-CBG memakai
 * metadata { stage: "2", grouper: "inacbg" } seperti stage 1; pada mode INA-CBG murni { stage: "2" }.
 * Top-up iDRG (`topup_codes`, grouper idrg stage 2) BELUM didukung karena alur iDRG di klaim.service
 * langsung memfinalkan iDRG setelah stage 1.
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { BadRequest, Conflict } from '../../core/errors.js';
import { eklaimCall } from '../bpjs/eklaim.js';
import { hasilGrouperInacbg, validasiSpecialCmg } from '../bpjs/bpjs.payload.js';
import { kodingEfektif } from './klaim.audit.js';
import { adaDiagnosisTb, ensureKlaim, kirimDataEklaim, lockKlaim, validasiSitbEklaim } from './klaim.service.js';
import { dataKlinisOtomatis, efektifkan, peringatanDataKlinis } from './data-klinis.js';
import { getPengaturanLanjut, payorKlaim } from './pengaturan-lanjut.js';

const BOLEH_UBAH_DATA = ['DRAFT', 'KODING', 'SIAP', 'GROUPED', 'PENDING'];
const benar = (v) => v === true || v === 1 || v === '1' || v === 'true';
const json = (v) => (typeof v === 'string' ? JSON.parse(v) : v ?? null);

async function riwayat(conn, kk, catatan, userId) {
  await query('INSERT INTO klaim_riwayat (klaim_id, dari_status, ke_status, catatan, pengguna_id) VALUES (?, ?, ?, ?, ?)', [kk.id, kk.status, kk.status, String(catatan).slice(0, 500), userId], conn);
}

/** Ringkasan seluruh data E-Klaim lanjutan untuk panel di halaman detail klaim. */
export async function info(kunjunganId) {
  const klaim = await ensureKlaim(kunjunganId);
  const [pg, koding, otomatis, cfg, k] = await Promise.all([
    getPengaturanLanjut(),
    kodingEfektif(kunjunganId, klaim),
    dataKlinisOtomatis(kunjunganId),
    getIntegrasi('EKLAIM'),
    queryOne('SELECT id, jenis FROM kunjungan WHERE id = ?', [kunjunganId]),
  ]);
  const koreksi = json(klaim.data_eklaim) ?? {};
  const efektif = efektifkan(otomatis, koreksi);
  const payor = payorKlaim(pg, klaim.payor_kode);
  const g = klaim.hasil_grouper ? hasilGrouperInacbg(json(klaim.hasil_grouper)) : null;
  const tbKode = koding.diagnosa.filter((d) => /^A1[5-9]/i.test(String(d.kode ?? ''))).map((d) => d.kode);
  return {
    status_klaim: klaim.status,
    eklaim_aktif: Boolean(cfg.aktif),
    mode_idrg: benar(cfg.konfigurasi?.idrg),
    bisa_ubah: BOLEH_UBAH_DATA.includes(klaim.status),
    sitb: {
      wajib: tbKode.length > 0,
      wajib_final: pg.sitb_wajib,
      diagnosis_tb: tbKode,
      nomor_register: klaim.sitb_no_register,
      status: klaim.sitb_status,
      detail: klaim.sitb_detail,
      divalidasi_at: klaim.sitb_at,
    },
    special_cmg: {
      stage: klaim.grouping_stage,
      kode_grup: klaim.kode_grup,
      grouper_error: Boolean(g?.error),
      opsi: g?.specialCmgOption ?? [],
      dipilih: klaim.special_cmg ? String(klaim.special_cmg).split('#') : [],
      hasil: json(klaim.special_cmg_hasil) ?? [],
      tarif_dasar: klaim.tarif_dasar,
      tarif_special_cmg: klaim.tarif_special_cmg,
      tarif_klaim: klaim.tarif_klaim,
      manual: Boolean(json(klaim.hasil_grouper)?.manual),
    },
    data_klinis: { otomatis, koreksi, efektif, peringatan: peringatanDataKlinis(efektif, { ri: k?.jenis === 'RI', payor }) },
    payor: {
      opsi: pg.payor.map((p) => ({ kode: p.kode, label: p.label, payor_id: p.payor_id, payor_cd: p.payor_cd, nomor_klaim: Boolean(p.nomor_klaim), bayi: Boolean(p.bayi), lengkap: Boolean(p.payor_id && p.payor_cd) })),
      dipilih: payor?.kode ?? klaim.payor_kode ?? 'JKN',
      nomor_klaim: klaim.nomor_klaim,
      nomor_klaim_at: klaim.nomor_klaim_at,
    },
  };
}

// ---- N1-06 SITB ------------------------------------------------------------------------------
/** Simpan nomor register SITB (tanpa memanggil E-Klaim). */
export async function simpanSitb(kunjunganId, nomor, user) {
  const klaim = await ensureKlaim(kunjunganId);
  if (!adaDiagnosisTb(await kodingEfektif(kunjunganId, klaim))) throw BadRequest('Klaim tidak memiliki diagnosis TB (A15–A19)');
  return transaction(async (conn) => {
    const kk = await lockKlaim(conn, klaim.id);
    if (!BOLEH_UBAH_DATA.includes(kk.status)) throw Conflict(`Klaim berstatus ${kk.status} — buka ulang koding untuk mengubah nomor register SITB`);
    if (kk.sitb_status === 'VALID' && kk.sitb_no_register !== nomor) throw Conflict('Nomor register sudah tervalidasi — batalkan validasi SITB terlebih dahulu');
    if (kk.sitb_no_register === nomor) return { nomor_register: nomor, status: kk.sitb_status };
    await query('UPDATE klaim SET sitb_no_register = ?, sitb_status = NULL, sitb_detail = NULL, sitb_at = NULL, sitb_by = NULL WHERE id = ?', [nomor, kk.id], conn);
    await riwayat(conn, kk, `Nomor register SITB diisi: ${nomor}`, user.id);
    return { nomor_register: nomor, status: null };
  });
}

/** Validasi ke E-Klaim. Klaim dibuat/diperbarui dulu di E-Klaim (new_claim + set_claim_data). */
export async function validasiSitb(kunjunganId, nomor, user) {
  if (nomor) await simpanSitb(kunjunganId, nomor, user);
  const klaim = await ensureKlaim(kunjunganId);
  if (!klaim.sitb_no_register) throw BadRequest('Isi nomor register SITB terlebih dahulu');
  if (!['SIAP', 'GROUPED', 'KODING', 'PENDING'].includes(klaim.status)) throw Conflict(`Klaim berstatus ${klaim.status} — validasi SITB dilakukan sebelum final`);
  if (!adaDiagnosisTb(await kodingEfektif(kunjunganId, klaim))) throw BadRequest('Klaim tidak memiliki diagnosis TB (A15–A19)');
  const { sep } = await kirimDataEklaim(kunjunganId, klaim, user.id);
  return validasiSitbEklaim(klaim.id, sep, klaim.sitb_no_register, user.id);
}

export async function batalSitb(kunjunganId, user) {
  const klaim = await ensureKlaim(kunjunganId);
  if (!BOLEH_UBAH_DATA.includes(klaim.status)) throw Conflict(`Klaim berstatus ${klaim.status} — buka ulang koding untuk membatalkan validasi SITB`);
  if (klaim.sitb_status !== 'VALID') throw Conflict('Nomor register SITB belum tervalidasi');
  const cfg = await getIntegrasi('EKLAIM');
  if (cfg.aktif) await eklaimCall('sitb_invalidate', { nomor_sep: klaim.no_sep }, { penggunaId: user.id });
  await transaction(async (conn) => {
    const kk = await lockKlaim(conn, klaim.id);
    await query("UPDATE klaim SET sitb_status = 'BATAL', sitb_detail = 'Validasi dibatalkan', sitb_at = NOW(), sitb_by = ? WHERE id = ?", [user.id, kk.id], conn);
    await riwayat(conn, kk, `Validasi SITB ${kk.sitb_no_register} dibatalkan`, user.id);
  });
  return { status: 'BATAL' };
}

// ---- N1-07 Grouping stage 2 (special CMG) ----------------------------------------------------
export async function groupingStage2(kunjunganId, kodeDipilih, user) {
  const klaim = await ensureKlaim(kunjunganId);
  if (klaim.status !== 'GROUPED') throw Conflict('Grouping stage 2 hanya untuk klaim yang sudah di-grouping (stage 1) dan belum final');
  const lama = json(klaim.hasil_grouper);
  if (!lama || lama.manual) throw Conflict('Stage 2 memerlukan hasil grouping stage 1 dari E-Klaim (bukan input manual)');
  const h1 = hasilGrouperInacbg(lama);
  if (h1.error) throw Conflict(`Hasil grouping stage 1 error (${h1.kode}) — perbaiki koding, stage 2 tidak dapat dijalankan`);
  if (!h1.specialCmgOption.length) throw Conflict('Hasil grouping stage 1 tidak memiliki opsi special CMG');
  const v = validasiSpecialCmg(kodeDipilih, h1.specialCmgOption);
  if (!v.ok) throw BadRequest(v.pesan);
  const cfg = await getIntegrasi('EKLAIM');
  const meta = { stage: '2', ...(benar(cfg.konfigurasi?.idrg) ? { grouper: 'inacbg' } : {}) };
  const g = await eklaimCall('grouper', { nomor_sep: klaim.no_sep, special_cmg: v.nilai }, { meta, penggunaId: user.id, full: true });
  const h2 = hasilGrouperInacbg(g);
  if (h2.error) throw Conflict(`Grouping stage 2 menghasilkan error (${h2.kode})`);
  // Pertahankan opsi stage 1 & tarif per kelas (naik kelas — tarif_alt) bila tidak diulang di respons stage 2.
  const gabung = {
    ...lama,
    ...g,
    special_cmg_option: g.special_cmg_option ?? lama.special_cmg_option ?? h1.specialCmgOption,
    ...(g.tarif_alt || lama.tarif_alt ? { tarif_alt: g.tarif_alt ?? lama.tarif_alt } : {}),
  };
  return transaction(async (conn) => {
    const kk = await lockKlaim(conn, klaim.id);
    if (kk.status !== 'GROUPED') throw Conflict(`Status klaim berubah menjadi ${kk.status} — muat ulang halaman`);
    await query(
      `UPDATE klaim SET tarif_klaim = ?, tarif_dasar = ?, special_cmg = ?, special_cmg_hasil = ?, tarif_special_cmg = ?, grouping_stage = 2, hasil_grouper = ?,
              kode_grup = COALESCE(?, kode_grup), deskripsi_grup = COALESCE(?, deskripsi_grup) WHERE id = ?`,
      [h2.tarif || null, h2.tarifDasar || null, v.nilai, JSON.stringify(h2.specialCmg), h2.tarifSpecialCmg, JSON.stringify(gabung), h2.kode, h2.deskripsi, kk.id],
      conn,
    );
    await riwayat(conn, kk, `Grouping stage 2 special CMG ${v.nilai}: ${h2.specialCmg.map((x) => `${x.code} ${x.tariff}`).join(', ') || '-'} → tarif ${h2.tarif}`, user.id);
    return { kode: h2.kode, tarif: h2.tarif, tarif_dasar: h2.tarifDasar, tarif_special_cmg: h2.tarifSpecialCmg, special_cmg: h2.specialCmg };
  });
}

// ---- N1-08 Data klinis & payor ---------------------------------------------------------------
/**
 * Simpan koreksi koder (menggantikan seluruh koreksi sebelumnya). Klaim GROUPED → perlu grouping ulang
 * agar data terkirim ke E-Klaim (set_claim_data dikirim saat grouping).
 */
export async function simpanDataKlinis(kunjunganId, koreksi, user) {
  const klaim = await ensureKlaim(kunjunganId);
  return transaction(async (conn) => {
    const kk = await lockKlaim(conn, klaim.id);
    if (!BOLEH_UBAH_DATA.includes(kk.status)) throw Conflict(`Klaim berstatus ${kk.status} — buka ulang koding untuk mengubah data klinis E-Klaim`);
    const kosong = !koreksi || Object.keys(koreksi).length === 0;
    await query('UPDATE klaim SET data_eklaim = ? WHERE id = ?', [kosong ? null : JSON.stringify(koreksi), kk.id], conn);
    await riwayat(conn, kk, kosong ? 'Koreksi data klinis E-Klaim dihapus (kembali ke data otomatis)' : `Data klinis E-Klaim dikoreksi: ${Object.keys(koreksi).join(', ')}${kk.status === 'GROUPED' ? ' — grouping ulang agar terkirim ke E-Klaim' : ''}`, user.id);
    return { perlu_grouping_ulang: kk.status === 'GROUPED' };
  });
}

export async function setPayor(kunjunganId, payorKode, user) {
  const pg = await getPengaturanLanjut();
  const p = payorKlaim(pg, payorKode);
  if (!p) throw BadRequest(`Payor ${payorKode} tidak ada di pengaturan klaim`);
  const klaim = await ensureKlaim(kunjunganId);
  return transaction(async (conn) => {
    const kk = await lockKlaim(conn, klaim.id);
    if (!['DRAFT', 'KODING', 'SIAP'].includes(kk.status)) throw Conflict('Payor hanya bisa diubah sebelum grouping (status Draft/Koding/Siap)');
    const baru = p.kode === 'JKN' ? null : p.kode;
    if ((kk.payor_kode ?? null) === baru) return { payor_kode: p.kode };
    if (kk.nomor_klaim) throw Conflict(`Nomor klaim ${kk.nomor_klaim} sudah dibuat untuk payor ${kk.payor_kode} — payor tidak bisa diubah`);
    await query('UPDATE klaim SET payor_kode = ? WHERE id = ?', [baru, kk.id], conn);
    await riwayat(conn, kk, `Payor E-Klaim: ${p.label}`, user.id);
    return { payor_kode: p.kode };
  });
}

/**
 * Nomor klaim payor non-JKN. E-Klaim aktif → generate_claim_number (manual 5.10 §32, dipanggil sebelum
 * new_claim). E-Klaim nonaktif → nomor dari aplikasi E-Klaim RS diinput manual.
 */
export async function buatNomorKlaim(kunjunganId, { manual } = {}, user) {
  const pg = await getPengaturanLanjut();
  const klaim = await ensureKlaim(kunjunganId);
  const p = payorKlaim(pg, klaim.payor_kode);
  if (!p?.nomor_klaim) throw Conflict('Payor klaim ini memakai nomor SEP — nomor klaim tidak diperlukan');
  // Payor yang belum dikonfigurasi sama sekali (payor_id kosong, mis. Jampersal bawaan) tidak boleh
  // menghabiskan nomor E-Klaim. payor_cd sengaja tidak dicek di sini: Bayi Baru Lahir (73) boleh membuat
  // nomor lebih dulu; payor_cd baru diwajibkan saat kirim (klaim.service) — lihat tes N1-08.
  if (!String(p.payor_id ?? '').trim()) throw Conflict(`Payor ${p.label}: payor_id belum diisi di Pengaturan klaim (lihat menu E-Klaim → Setup → Jaminan)`);
  // E-Klaim nonaktif & tanpa nomor manual → eklaimCall menjawab 503 INTEGRASI_NONAKTIF.
  return transaction(async (conn) => {
    const kk = await lockKlaim(conn, klaim.id);
    if (kk.nomor_klaim) throw Conflict(`Nomor klaim sudah ada: ${kk.nomor_klaim}`);
    if (!['DRAFT', 'KODING', 'SIAP'].includes(kk.status)) throw Conflict('Nomor klaim dibuat sebelum grouping');
    let nomor = manual;
    if (!nomor) {
      // Baris klaim dikunci selama panggilan → klik ganda tidak menghasilkan dua nomor.
      const r = await eklaimCall('generate_claim_number', {}, { penggunaId: user.id });
      nomor = String(r?.claim_number ?? '').trim();
      if (!nomor) throw Conflict('E-Klaim tidak mengembalikan claim_number');
    }
    const dobel = await queryOne('SELECT kunjungan_id FROM klaim WHERE (nomor_klaim = ? OR no_sep = ?) AND id <> ? LIMIT 1', [nomor, nomor, kk.id], conn);
    if (dobel) throw Conflict(`Nomor ${nomor} sudah dipakai klaim kunjungan ${dobel.kunjungan_id}`);
    await query('UPDATE klaim SET nomor_klaim = ?, nomor_klaim_at = NOW(), no_sep = ? WHERE id = ?', [nomor, nomor, kk.id], conn);
    await riwayat(conn, kk, `Nomor klaim ${p.label}: ${nomor}${manual ? ' (input manual)' : ' (generate_claim_number)'}`, user.id);
    return { nomor_klaim: nomor };
  });
}
