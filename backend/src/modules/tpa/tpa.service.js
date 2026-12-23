/**
 * LAYANAN BRIDGING TPA / ASURANSI SWASTA (N3-05).
 *
 * Alur:
 *   1. Pendaftaran  : cek eligibilitas peserta (penjamin yang dipetakan ke TPA).
 *   2. Kasus        : satu kasus per (kunjungan, penjamin) — penjamin utama kunjungan atau salah satu
 *                     urutan multi-penjamin (COB).
 *   3. GL awal      : estimasi biaya → nilai diajukan dibatasi plafon kontrak & dikurangi risk sharing
 *                     (cariKontrak/cekJaminan/konfigRiskSharing — modul kontrak).
 *   4. Tambahan     : bila tanggungan berjalan (simulasiKontrak / hitungPorsi atas tagihan TERBUKA)
 *                     mendekati nilai GL (ambang per TPA) → top-up.
 *   5. LOG final    : diminta SEBELUM pasien pulang (fast-track discharge) dari tanggungan tagihan berjalan.
 *   6. Klaim        : setelah tagihan FINAL; nilai = tanggungan tersimpan (tagihan.ditanggung / porsi COB),
 *                     tidak boleh melebihi LOG final (selisih wajib dijadikan bagian pasien di kasir).
 *   Keputusan TPA diterima dari respons langsung, webhook bertanda tangan, polling status, atau dicatat
 *   MANUAL (TPA tanpa koneksi host-to-host: master TPA tanpa slot).
 *
 * Modul ini TIDAK mengubah tagihan, kontrak, porsi, maupun jurnal — hanya membaca angkanya.
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { AppError, BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { audit } from '../../core/audit.js';
import { logIntegrasi } from '../../core/integrasi.js';
import { formatDate } from '../../utils/date.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import { assertAksesPasien, isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import { samarkanRahasia } from '../bed/bed.service.js';
import { cariKontrak, cekJaminan, simulasiKontrak } from '../kontrak/kontrak.service.js';
import { konfigRiskSharing } from '../kontrak/kontrak.calc.js';
import { hitungPorsi, porsiTersimpan, tagihanMultiPenjamin } from '../billing/porsi-penjamin.js';
import * as A from './tpa.adapter.js';
import * as C from './tpa.calc.js';

const rp = (n) => Math.round(Number(n ?? 0));
const STATUS_TERBUKA_TRX = ['MENGIRIM', 'MENUNGGU'];
const STATUS_FINAL_TRX = ['DISETUJUI', 'DISETUJUI_SEBAGIAN', 'DITOLAK', 'GAGAL_KIRIM', 'DIBATALKAN'];
const KODE_JENIS = { GL_AWAL: 'GL', TAMBAHAN: 'TB', FINAL: 'FN', KLAIM: 'KL', BATAL: 'BT' };
const OPERASI_JENIS = { GL_AWAL: 'gl_awal', TAMBAHAN: 'tambahan', FINAL: 'final', KLAIM: 'klaim', BATAL: 'batal' };
export const JENIS_PENJAMIN_TPA = ['ASURANSI', 'PERUSAHAAN', 'JAMINAN_LAIN'];

const parseJson = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

// =============================================================================
// MASTER TPA & PEMETAAN PENJAMIN
// =============================================================================
export async function daftarMitra() {
  return query(
    `SELECT m.*, (SELECT COUNT(*) FROM tpa_penjamin tp WHERE tp.tpa_id = m.id AND tp.aktif = 1) AS jumlah_penjamin,
            i.aktif AS integrasi_aktif, i.mode AS integrasi_mode
       FROM tpa_mitra m LEFT JOIN integrasi i ON i.kode = m.slot_integrasi
      WHERE m.deleted_at IS NULL ORDER BY m.nama`,
  );
}

export async function getMitra(id, conn) {
  const m = await queryOne('SELECT * FROM tpa_mitra WHERE id = ? AND deleted_at IS NULL', [id], conn);
  if (!m) throw NotFound('TPA');
  const penjamin = await query(
    `SELECT tp.*, pj.kode AS penjamin_kode, pj.nama AS penjamin_nama, pj.jenis AS penjamin_jenis
       FROM tpa_penjamin tp JOIN penjamin pj ON pj.id = tp.penjamin_id WHERE tp.tpa_id = ? ORDER BY pj.nama`,
    [id],
    conn,
  );
  return { ...m, penjamin };
}

const KOLOM_MITRA = ['kode', 'nama', 'slot_integrasi', 'metode_status', 'interval_polling_menit', 'ambang_tambahan_persen', 'wajib_gl_ri', 'kontak', 'catatan', 'aktif'];
const keDb = (v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v ?? null);

async function assertSlotBebas(slot, kecualiId, conn) {
  if (!slot) return;
  const r = await queryOne('SELECT id, nama FROM tpa_mitra WHERE slot_integrasi = ? AND id <> ?', [slot, kecualiId ?? 0], conn);
  if (r) throw Conflict(`Slot koneksi ${slot} sudah dipakai TPA "${r.nama}"`);
}

export async function buatMitra(d, userId) {
  return transaction(async (conn) => {
    if (await queryOne('SELECT id FROM tpa_mitra WHERE kode = ?', [d.kode], conn)) throw Conflict(`Kode TPA ${d.kode} sudah dipakai`);
    await assertSlotBebas(d.slot_integrasi, null, conn);
    const r = await query(`INSERT INTO tpa_mitra (${KOLOM_MITRA.join(', ')}, created_by) VALUES (${KOLOM_MITRA.map(() => '?').join(', ')}, ?)`, [...KOLOM_MITRA.map((k) => keDb(d[k])), userId], conn);
    return r.insertId;
  });
}

export async function ubahMitra(id, d, userId) {
  return transaction(async (conn) => {
    const lama = await queryOne('SELECT id FROM tpa_mitra WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [id], conn);
    if (!lama) throw NotFound('TPA');
    if (d.kode && (await queryOne('SELECT id FROM tpa_mitra WHERE kode = ? AND id <> ?', [d.kode, id], conn))) throw Conflict(`Kode TPA ${d.kode} sudah dipakai`);
    if (d.slot_integrasi !== undefined) await assertSlotBebas(d.slot_integrasi, id, conn);
    const entri = Object.entries(d).filter(([k, v]) => v !== undefined && KOLOM_MITRA.includes(k));
    if (entri.length) await query(`UPDATE tpa_mitra SET ${entri.map(([k]) => `${k} = ?`).join(', ')}, updated_by = ? WHERE id = ?`, [...entri.map(([, v]) => keDb(v)), userId, id], conn);
  });
}

export async function hapusMitra(id) {
  return transaction(async (conn) => {
    const m = await queryOne('SELECT id FROM tpa_mitra WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [id], conn);
    if (!m) throw NotFound('TPA');
    const aktif = await queryOne("SELECT COUNT(*) AS n FROM tpa_kasus WHERE tpa_id = ? AND status NOT IN ('KLAIM_DITERIMA','BATAL')", [id], conn);
    if (Number(aktif.n) > 0) throw Conflict(`Masih ada ${aktif.n} kasus GL/klaim berjalan pada TPA ini — nonaktifkan saja`);
    // Slot dilepas agar bisa dipakai TPA lain; pemetaan penjamin dinonaktifkan.
    await query(`UPDATE tpa_mitra SET deleted_at = NOW(), aktif = 0, slot_integrasi = NULL, kode = CONCAT(LEFT(kode, 10), '-DEL', id) WHERE id = ?`, [id], conn);
    await query('DELETE FROM tpa_penjamin WHERE tpa_id = ?', [id], conn);
  });
}

export async function simpanPemetaan(tpaId, d) {
  return transaction(async (conn) => {
    await getMitra(tpaId, conn);
    const pj = await queryOne('SELECT id, nama, jenis FROM penjamin WHERE id = ? AND deleted_at IS NULL', [d.penjamin_id], conn);
    if (!pj) throw NotFound('Penjamin');
    if (!JENIS_PENJAMIN_TPA.includes(pj.jenis)) throw ValidationError({ penjamin_id: 'Hanya penjamin jenis asuransi, perusahaan, atau jaminan lain yang dapat dipetakan ke TPA' });
    const lain = await queryOne('SELECT tp.tpa_id, m.nama FROM tpa_penjamin tp JOIN tpa_mitra m ON m.id = tp.tpa_id WHERE tp.penjamin_id = ? AND tp.tpa_id <> ?', [d.penjamin_id, tpaId], conn);
    if (lain) throw Conflict(`${pj.nama} sudah dipetakan ke TPA "${lain.nama}" — hapus pemetaan itu dahulu`);
    await query(
      `INSERT INTO tpa_penjamin (tpa_id, penjamin_id, kode_payor, kode_provider, aktif) VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE kode_payor = VALUES(kode_payor), kode_provider = VALUES(kode_provider), aktif = VALUES(aktif)`,
      [tpaId, d.penjamin_id, d.kode_payor, d.kode_provider ?? null, d.aktif === false ? 0 : 1],
      conn,
    );
  });
}

export async function hapusPemetaan(tpaId, pemetaanId) {
  const r = await query('DELETE FROM tpa_penjamin WHERE id = ? AND tpa_id = ?', [pemetaanId, tpaId]);
  if (!r.affectedRows) throw NotFound('Pemetaan penjamin');
}

/** TPA aktif yang melayani penjamin (null = penjamin tidak lewat TPA). */
export async function mitraUntukPenjamin(penjaminId, conn) {
  return queryOne(
    `SELECT m.*, tp.id AS pemetaan_id, tp.kode_payor, tp.kode_provider AS kode_provider_payor
       FROM tpa_penjamin tp JOIN tpa_mitra m ON m.id = tp.tpa_id
      WHERE tp.penjamin_id = ? AND tp.aktif = 1 AND m.aktif = 1 AND m.deleted_at IS NULL`,
    [penjaminId],
    conn,
  );
}

/** Info ringkas untuk frontend (pendaftaran/kasir): penjamin lewat TPA? koneksi aktif? */
export async function infoPenjamin(penjaminId) {
  const m = await mitraUntukPenjamin(penjaminId);
  if (!m) return { lewat_tpa: false };
  const integrasi = m.slot_integrasi ? await queryOne('SELECT aktif FROM integrasi WHERE kode = ?', [m.slot_integrasi]) : null;
  return {
    lewat_tpa: true,
    tpa: { id: m.id, kode: m.kode, nama: m.nama },
    mode: m.slot_integrasi ? 'HOST_TO_HOST' : 'MANUAL',
    koneksi_aktif: m.slot_integrasi ? Boolean(integrasi?.aktif) : null,
    wajib_gl_ri: Boolean(m.wajib_gl_ri),
  };
}

// =============================================================================
// ANGKA TAGIHAN BERJALAN (dibaca dari billing/kontrak — tidak diubah)
// =============================================================================
/**
 * Tanggungan penjamin atas tagihan kunjungan.
 * @returns {Promise<{ ada_tagihan:boolean, tagihan_id:number|null, no_tagihan:string|null, status_tagihan:string|null,
 *   total:number, diskon:number, tanggungan:number, bagian_pasien:number, risk_sharing:number, sumber:string,
 *   per_kategori:Array<{sumber:string,nominal:number}>, peringatan:string[] }>}
 */
export async function angkaTagihan(kunjunganId, penjaminId) {
  const t = await queryOne("SELECT id, no_tagihan, status, penjamin_id, total, diskon, ditanggung, dibayar, difinalkan_at, created_at FROM tagihan WHERE kunjungan_id = ? AND status <> 'BATAL'", [kunjunganId]);
  const kosong = { ada_tagihan: false, tagihan_id: null, no_tagihan: null, status_tagihan: null, total: 0, diskon: 0, tanggungan: 0, bagian_pasien: 0, risk_sharing: 0, sumber: 'BELUM_ADA_TAGIHAN', per_kategori: [], peringatan: [] };
  if (!t) return kosong;
  const per = await query("SELECT sumber, SUM(subtotal) AS nominal FROM tagihan_item WHERE tagihan_id = ? AND deleted_at IS NULL GROUP BY sumber ORDER BY sumber", [t.id]);
  const dasar = {
    ada_tagihan: true,
    tagihan_id: t.id,
    no_tagihan: t.no_tagihan,
    status_tagihan: t.status,
    tanggal_tagihan: String(t.difinalkan_at ?? t.created_at ?? '').slice(0, 10) || null,
    total: rp(t.total),
    diskon: rp(t.diskon),
    per_kategori: per.map((r) => ({ sumber: r.sumber, nominal: rp(r.nominal) })),
    peringatan: [],
  };
  const final = ['FINAL', 'LUNAS'].includes(t.status);
  if (await tagihanMultiPenjamin(undefined, t.id)) {
    if (final) {
      const porsi = (await porsiTersimpan(t.id)).find((p) => Number(p.penjamin_id) === Number(penjaminId));
      return { ...dasar, tanggungan: porsi ? porsi.nominal : 0, risk_sharing: porsi ? porsi.risk_sharing : 0, bagian_pasien: rp(t.total) - rp(t.diskon) - rp(t.ditanggung), sumber: 'PORSI_TERSIMPAN' };
    }
    const h = await hitungPorsi(undefined, t.id);
    const p = h?.hasil.porsi.find((x) => Number(x.penjamin_id) === Number(penjaminId));
    return {
      ...dasar,
      tanggungan: p ? rp(p.nominal) : 0,
      risk_sharing: p ? rp(p.risk_sharing) : 0,
      bagian_pasien: rp(h?.hasil.bagian_pasien),
      sumber: 'SIMULASI_COB',
      peringatan: [...(h?.blokir ? [h.blokir] : []), ...(h?.peringatan ?? [])],
    };
  }
  if (Number(t.penjamin_id) !== Number(penjaminId)) {
    return { ...dasar, tanggungan: 0, risk_sharing: 0, bagian_pasien: rp(t.total) - rp(t.diskon), sumber: 'BUKAN_PENJAMIN_TAGIHAN', peringatan: ['Tagihan kunjungan tidak memakai penjamin ini'] };
  }
  if (final) {
    const tk = await queryOne('SELECT rincian FROM tagihan_kontrak WHERE tagihan_id = ?', [t.id]);
    const rs = tk ? rp(parseJson(tk.rincian)?.risk_sharing?.nominal) : 0;
    return { ...dasar, tanggungan: rp(t.ditanggung), risk_sharing: rs, bagian_pasien: rp(t.total) - rp(t.diskon) - rp(t.ditanggung), sumber: 'TAGIHAN_FINAL' };
  }
  const sim = await simulasiKontrak(undefined, t.id);
  if (sim) {
    return {
      ...dasar,
      diskon: rp(sim.hasil.diskon),
      tanggungan: rp(sim.hasil.ditanggung),
      risk_sharing: rp(sim.hasil.rincian?.risk_sharing?.nominal),
      bagian_pasien: rp(sim.hasil.bagian_pasien),
      sumber: 'SIMULASI_KONTRAK',
      peringatan: sim.alasan ? [sim.alasan] : [],
    };
  }
  return {
    ...dasar,
    tanggungan: rp(t.total) - rp(t.diskon),
    risk_sharing: 0,
    bagian_pasien: 0,
    sumber: 'TANPA_KONTRAK',
    peringatan: ['Penjamin tidak memiliki kontrak aktif — seluruh biaya (setelah diskon) diasumsikan ditanggung. Periksa kontrak penjamin.'],
  };
}

// =============================================================================
// ELIGIBILITAS
// =============================================================================
/** No. peserta: isian petugas → data kepesertaan kontrak. */
async function noPesertaBawaan(penjaminId, pasienId, tanggal) {
  const k = await cariKontrak(undefined, { penjaminId, pasienId, tanggal });
  return k?.peserta?.no_peserta ?? null;
}

export async function cekEligibilitas(req, d) {
  await assertAksesPasien(req.user, d.pasien_id, { req, sumber: 'Eligibilitas TPA' });
  const p = await queryOne('SELECT id, nama, tanggal_lahir, jenis_kelamin FROM pasien WHERE id = ? AND deleted_at IS NULL', [d.pasien_id]);
  if (!p) throw NotFound('Pasien');
  const m = await mitraUntukPenjamin(d.penjamin_id);
  if (!m) throw BadRequest('Penjamin ini tidak dilayani TPA (belum dipetakan di master TPA)');
  if (d.kunjungan_id) {
    const k = await kunjunganAkses(req, d.kunjungan_id, 'BACA');
    if (Number(k.pasien_id) !== Number(d.pasien_id)) throw ValidationError({ kunjungan_id: 'Kunjungan bukan milik pasien ini' });
  }
  const tanggal = formatDate();
  const noPeserta = d.no_peserta ?? (await noPesertaBawaan(d.penjamin_id, d.pasien_id, tanggal));
  if (!noPeserta) throw ValidationError({ no_peserta: 'No. peserta/polis wajib diisi (belum tercatat di kepesertaan kontrak)' });
  // Angka kontrak internal (plafon & sisa) ditampilkan berdampingan dengan hasil TPA.
  const kontrak = await cekJaminan({ pasienId: d.pasien_id, penjaminId: d.penjamin_id, tanggal });

  let hasil;
  if (!m.slot_integrasi) {
    if (!d.manual) throw ValidationError({ manual: 'TPA ini tanpa koneksi host-to-host — catat hasil cek dari portal/telepon TPA' });
    hasil = { sumber: 'MANUAL', hasil: d.manual.eligible ? 'ELIGIBLE' : 'TIDAK_ELIGIBLE', ref_tpa: d.manual.ref_tpa ?? null, plan: d.manual.plan ?? null, sisa_limit: d.manual.sisa_limit ?? null, pesan: d.manual.catatan ?? null };
  } else {
    const cfg = await A.slotAktif(m.slot_integrasi);
    const body = {
      kode_provider: m.kode_provider_payor || cfg.konfigurasi?.kode_provider || '',
      kode_payor: m.kode_payor,
      no_peserta: noPeserta,
      nama: p.nama,
      tanggal_lahir: String(p.tanggal_lahir ?? '').slice(0, 10) || null,
      jenis_kelamin: p.jenis_kelamin,
      jenis_layanan: d.jenis_layanan,
      tanggal_layanan: tanggal,
    };
    try {
      const j = await A.kirimOperasi(cfg, 'eligibilitas', body, { kode_payor: m.kode_payor, jenis_layanan: d.jenis_layanan });
      const e = A.bacaEligibilitas(cfg, j);
      hasil = { sumber: 'TPA', hasil: e.eligible ? 'ELIGIBLE' : 'TIDAK_ELIGIBLE', ref_tpa: e.ref_tpa, plan: e.plan, sisa_limit: e.sisa_limit, pesan: e.pesan };
    } catch (err) {
      if (!(err instanceof AppError) || err.status !== 502) throw err;
      hasil = { sumber: 'TPA', hasil: 'GAGAL', ref_tpa: null, plan: null, sisa_limit: null, pesan: err.message.slice(0, 255) };
    }
  }
  const r = await query(
    `INSERT INTO tpa_eligibilitas (tpa_id, penjamin_id, pasien_id, kunjungan_id, no_peserta, jenis_layanan, sumber, hasil, ref_tpa, plan, sisa_limit, pesan, pengguna_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [m.id, d.penjamin_id, d.pasien_id, d.kunjungan_id ?? null, noPeserta, d.jenis_layanan, hasil.sumber, hasil.hasil, hasil.ref_tpa, hasil.plan, hasil.sisa_limit, hasil.pesan, req.user.id],
  );
  await audit(req, { aksi: 'VERIFY', entitas: 'tpa_eligibilitas', entitasId: r.insertId, data: { pasien_id: d.pasien_id, penjamin_id: d.penjamin_id, hasil: hasil.hasil, sumber: hasil.sumber } });
  return { id: r.insertId, tpa: { id: m.id, nama: m.nama }, no_peserta: noPeserta, ...hasil, kontrak };
}

export async function riwayatEligibilitas(req, pasienId) {
  await assertAksesPasien(req.user, pasienId, { req, sumber: 'Riwayat eligibilitas TPA' });
  return query(
    `SELECT e.*, m.nama AS tpa_nama, pj.nama AS penjamin_nama, u.nama AS pengguna_nama
       FROM tpa_eligibilitas e JOIN tpa_mitra m ON m.id = e.tpa_id JOIN penjamin pj ON pj.id = e.penjamin_id
       LEFT JOIN pengguna u ON u.id = e.pengguna_id WHERE e.pasien_id = ? ORDER BY e.id DESC LIMIT 20`,
    [pasienId],
  );
}

// =============================================================================
// KASUS
// =============================================================================
/** Penjamin sah untuk kunjungan: penjamin utama atau salah satu urutan COB. */
async function penjaminKunjungan(kunjungan, conn) {
  const cob = await query('SELECT penjamin_id FROM kunjungan_penjamin_cob WHERE kunjungan_id = ?', [kunjungan.id], conn);
  return new Set([Number(kunjungan.penjamin_id), ...cob.map((c) => Number(c.penjamin_id))]);
}

export async function bukaKasus(req, d) {
  const k = await kunjunganAkses(req, d.kunjungan_id, 'BACA');
  if (k.status === 'BATAL') throw Conflict('Kunjungan sudah dibatalkan');
  const penjaminId = d.penjamin_id ?? Number(k.penjamin_id);
  if (!(await penjaminKunjungan(k)).has(Number(penjaminId))) throw ValidationError({ penjamin_id: 'Penjamin bukan penjamin kunjungan ini (utama / urutan multi-penjamin)' });
  const m = await mitraUntukPenjamin(penjaminId);
  if (!m) throw BadRequest('Penjamin ini tidak dilayani TPA (belum dipetakan di master TPA)');
  const tanggal = String(k.waktu_daftar ?? formatDate()).slice(0, 10);
  const noPeserta = d.no_peserta ?? (await noPesertaBawaan(penjaminId, k.pasien_id, tanggal));
  if (!noPeserta) throw ValidationError({ no_peserta: 'No. peserta/polis wajib diisi (belum tercatat di kepesertaan kontrak)' });
  const id = await transaction(async (conn) => {
    const ada = await queryOne('SELECT id FROM tpa_kasus WHERE kunjungan_id = ? AND penjamin_id = ? FOR UPDATE', [k.id, penjaminId], conn);
    if (ada) throw Conflict('Kasus TPA untuk kunjungan & penjamin ini sudah ada');
    // Eligibilitas terakhir (≤ 3 hari) pasien–penjamin ditautkan sebagai dasar.
    const el = await queryOne(
      "SELECT id FROM tpa_eligibilitas WHERE pasien_id = ? AND penjamin_id = ? AND (kunjungan_id = ? OR kunjungan_id IS NULL) AND created_at >= NOW() - INTERVAL 3 DAY ORDER BY id DESC LIMIT 1",
      [k.pasien_id, penjaminId, k.id],
      conn,
    );
    const no = await nextDailyNo(conn, 'TPA');
    const r = await query(
      `INSERT INTO tpa_kasus (no_kasus, kunjungan_id, penjamin_id, tpa_id, pasien_id, no_peserta, jenis_layanan, eligibilitas_id, catatan, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, k.id, penjaminId, m.id, k.pasien_id, noPeserta, k.jenis, el?.id ?? null, d.catatan ?? null, req.user.id],
      conn,
    );
    if (el) await query('UPDATE tpa_eligibilitas SET kunjungan_id = ? WHERE id = ? AND kunjungan_id IS NULL', [k.id, el.id], conn);
    await audit(req, { aksi: 'CREATE', entitas: 'tpa_kasus', entitasId: r.insertId, data: { no_kasus: no, kunjungan_id: k.id, penjamin_id: penjaminId } }, conn);
    return r.insertId;
  });
  return detailKasus(req, id);
}

const SELECT_KASUS = `
  SELECT ks.*, m.kode AS tpa_kode, m.nama AS tpa_nama, m.slot_integrasi, m.ambang_tambahan_persen, m.wajib_gl_ri,
         pj.nama AS penjamin_nama, p.no_rm, p.nama AS pasien_nama, p.is_rahasia,
         k.no_registrasi, k.jenis AS kunjungan_jenis, k.status AS kunjungan_status, k.unit_id, k.waktu_daftar, k.waktu_selesai,
         u.nama AS unit_nama, rp.estimasi_pulang, rp.order_pulang_at
    FROM tpa_kasus ks
    JOIN tpa_mitra m ON m.id = ks.tpa_id
    JOIN penjamin pj ON pj.id = ks.penjamin_id
    JOIN pasien p ON p.id = ks.pasien_id
    JOIN kunjungan k ON k.id = ks.kunjungan_id
    JOIN unit u ON u.id = k.unit_id
    LEFT JOIN ri_rencana_pulang rp ON rp.kunjungan_id = k.id`;

async function getKasusMentah(id, conn, { kunci = false } = {}) {
  const ks = await queryOne(`SELECT * FROM tpa_kasus WHERE id = ?${kunci ? ' FOR UPDATE' : ''}`, [id], conn);
  if (!ks) throw NotFound('Kasus TPA');
  return ks;
}

/** Ringkasan angka kasus: tagihan berjalan, pemakaian GL, saran tambahan, estimasi biaya terbit. */
async function ringkasanAngka(ks) {
  const angka = await angkaTagihan(ks.kunjungan_id, ks.penjamin_id);
  const pakai = C.pemakaianGl({ tanggungan: angka.tanggungan, nilaiGl: ks.nilai_gl, ambangPersen: ks.ambang_tambahan_persen });
  const est = await queryOne(
    "SELECT id, no_estimasi, total_min, total_maks, ditanggung_maks FROM estimasi_biaya WHERE kunjungan_id = ? AND status IN ('DITERBITKAN','DISETUJUI') ORDER BY id DESC LIMIT 1",
    [ks.kunjungan_id],
  );
  const selisihFinal = ks.nilai_final == null ? null : rp(angka.tanggungan) - rp(ks.nilai_final);
  return {
    tagihan: angka,
    pemakaian_gl: pakai,
    estimasi_biaya: est ? { id: est.id, no_estimasi: est.no_estimasi, total_min: rp(est.total_min), total_maks: rp(est.total_maks), ditanggung_maks: rp(est.ditanggung_maks) } : null,
    // Tanggungan tagihan > LOG final → selisih wajib dijadikan bagian pasien (kasir) sebelum klaim.
    selisih_terhadap_final: selisihFinal,
  };
}

export async function detailKasus(req, id) {
  const ks = await queryOne(`${SELECT_KASUS} WHERE ks.id = ?`, [id]);
  if (!ks) throw NotFound('Kasus TPA');
  await kunjunganAkses(req, ks.kunjungan_id, 'BACA');
  const transaksi = (
    await query(
      `SELECT t.*, u.nama AS diajukan_oleh, u2.nama AS diputus_oleh FROM tpa_transaksi t
         LEFT JOIN pengguna u ON u.id = t.diajukan_by LEFT JOIN pengguna u2 ON u2.id = t.diputus_by
        WHERE t.kasus_id = ? ORDER BY t.id DESC`,
      [id],
    )
  ).map((t) => ({ ...t, rincian: parseJson(t.rincian) }));
  const { is_rahasia: _r, ...rest } = ks;
  return { ...rest, mode: ks.slot_integrasi ? 'HOST_TO_HOST' : 'MANUAL', transaksi, angka: await ringkasanAngka(ks) };
}

/** Kasus TPA sebuah kunjungan (panel kasir / kunjungan). */
export async function kasusKunjungan(req, kunjunganId) {
  const k = await kunjunganAkses(req, kunjunganId, 'BACA');
  const rows = await query(`${SELECT_KASUS} WHERE ks.kunjungan_id = ? ORDER BY ks.id`, [k.id]);
  const out = [];
  for (const ks of rows) {
    const { is_rahasia: _r, ...rest } = ks;
    out.push({ ...rest, mode: ks.slot_integrasi ? 'HOST_TO_HOST' : 'MANUAL', angka: await ringkasanAngka(ks) });
  }
  // Penjamin kunjungan yang lewat TPA tetapi belum punya kasus → petugas diingatkan.
  const belum = [];
  for (const pjId of await penjaminKunjungan(k)) {
    if (rows.some((r) => Number(r.penjamin_id) === pjId)) continue;
    const m = await mitraUntukPenjamin(pjId);
    if (m) belum.push({ penjamin_id: pjId, tpa_id: m.id, tpa_nama: m.nama, penjamin_nama: (await queryOne('SELECT nama FROM penjamin WHERE id = ?', [pjId]))?.nama ?? null });
  }
  return { kasus: out, belum_ada_kasus: belum };
}

function filterUnit(user) {
  if (!isUnitRestricted(user)) return { sql: '', params: [] };
  return { sql: ' AND k.unit_id IN (?)', params: [user.unitIds.map(Number)] };
}

/** Worklist kasus. */
export async function worklist(user, q) {
  const where = ['1=1'];
  const params = [];
  if (q.status) {
    where.push('ks.status = ?');
    params.push(q.status);
  } else if (q.aktif !== false) {
    where.push("ks.status NOT IN ('KLAIM_DITERIMA','BATAL')");
  }
  if (q.tpa_id) {
    where.push('ks.tpa_id = ?');
    params.push(q.tpa_id);
  }
  if (q.jenis_layanan) {
    where.push('ks.jenis_layanan = ?');
    params.push(q.jenis_layanan);
  }
  if (q.q) {
    where.push('(p.nama LIKE ? OR p.no_rm LIKE ? OR ks.no_kasus LIKE ? OR k.no_registrasi LIKE ? OR ks.no_peserta LIKE ?)');
    const s = `%${String(q.q).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    params.push(s, s, s, s, s);
  }
  const f = filterUnit(user);
  const offset = (q.page - 1) * q.limit;
  const w = `WHERE ${where.join(' AND ')}${f.sql}`;
  const [rows, total] = await Promise.all([
    query(
      `${SELECT_KASUS.replace('SELECT ks.*', `SELECT ks.*, (SELECT COUNT(*) FROM tpa_transaksi tt WHERE tt.kasus_id = ks.id AND tt.status IN ('MENGIRIM','MENUNGGU')) AS menunggu`)}
        ${w} ORDER BY ks.updated_at DESC LIMIT ? OFFSET ?`,
      [...params, ...f.params, q.limit, offset],
    ),
    queryOne(`SELECT COUNT(*) AS n FROM tpa_kasus ks JOIN pasien p ON p.id = ks.pasien_id JOIN kunjungan k ON k.id = ks.kunjungan_id ${w}`, [...params, ...f.params]),
  ]);
  return { rows: rows.map((r) => samarkanRahasia({ ...r, mode: r.slot_integrasi ? 'HOST_TO_HOST' : 'MANUAL' }, user)), total: Number(total.n) };
}

/**
 * FAST-TRACK DISCHARGE: pasien rawat inap aktif yang penjaminnya lewat TPA, diurutkan dari yang paling dekat
 * pulang (order pulang DPJP → estimasi pulang). Menampilkan status GL/LOG final & pemakaian GL.
 */
export async function fastTrack(user, q) {
  const f = filterUnit(user);
  const rows = await query(
    `SELECT k.id AS kunjungan_id, k.no_registrasi, k.waktu_daftar, k.unit_id, u.nama AS unit_nama, p.no_rm, p.nama AS pasien_nama, p.is_rahasia,
            pj.id AS penjamin_id, pj.nama AS penjamin_nama, m.id AS tpa_id, m.nama AS tpa_nama, m.ambang_tambahan_persen,
            rp.estimasi_pulang, rp.order_pulang_at,
            ks.id AS kasus_id, ks.no_kasus, ks.status, ks.nilai_gl, ks.nilai_final,
            (SELECT COUNT(*) FROM tpa_transaksi tt WHERE tt.kasus_id = ks.id AND tt.status IN ('MENGIRIM','MENUNGGU')) AS menunggu
       FROM kunjungan k
       JOIN pasien p ON p.id = k.pasien_id
       JOIN unit u ON u.id = k.unit_id
       JOIN tpa_penjamin tp ON tp.aktif = 1 AND (tp.penjamin_id = k.penjamin_id OR tp.penjamin_id IN (SELECT c.penjamin_id FROM kunjungan_penjamin_cob c WHERE c.kunjungan_id = k.id))
       JOIN tpa_mitra m ON m.id = tp.tpa_id AND m.aktif = 1 AND m.deleted_at IS NULL
       JOIN penjamin pj ON pj.id = tp.penjamin_id
       LEFT JOIN ri_rencana_pulang rp ON rp.kunjungan_id = k.id
       LEFT JOIN tpa_kasus ks ON ks.kunjungan_id = k.id AND ks.penjamin_id = tp.penjamin_id
      WHERE k.jenis = 'RI' AND k.status IN ('TERDAFTAR','MENUNGGU','TRIASE','DILAYANI')${f.sql}
        ${q.hanya_rencana_pulang ? 'AND (rp.order_pulang_at IS NOT NULL OR rp.estimasi_pulang <= CURDATE() + INTERVAL 1 DAY)' : ''}
      ORDER BY rp.order_pulang_at IS NULL, rp.order_pulang_at, rp.estimasi_pulang IS NULL, rp.estimasi_pulang, k.waktu_daftar
      LIMIT 300`,
    f.params,
  );
  const out = [];
  for (const r of rows) {
    const angka = await angkaTagihan(r.kunjungan_id, r.penjamin_id);
    const pakai = C.pemakaianGl({ tanggungan: angka.tanggungan, nilaiGl: r.nilai_gl ?? 0, ambangPersen: r.ambang_tambahan_persen });
    // Langkah berikut yang perlu dilakukan petugas.
    let langkah = 'SIAP_PULANG';
    if (!r.kasus_id) langkah = 'BUKA_KASUS';
    else if (r.status === 'BATAL') langkah = 'KASUS_BATAL';
    else if (Number(r.menunggu) > 0) langkah = 'MENUNGGU_TPA';
    else if (['BARU', 'GL_DITOLAK'].includes(r.status)) langkah = 'AJUKAN_GL';
    else if (r.status === 'GL_DISETUJUI') langkah = pakai.level === 'AMAN' && !r.order_pulang_at ? 'PANTAU' : r.order_pulang_at ? 'AJUKAN_FINAL' : 'AJUKAN_TAMBAHAN';
    else if (r.status === 'FINAL_DITOLAK') langkah = 'AJUKAN_FINAL';
    else if (r.status === 'FINAL_DISETUJUI' && angka.tanggungan > rp(r.nilai_final)) langkah = 'AJUKAN_FINAL';
    out.push(samarkanRahasia({ ...r, tagihan_total: angka.total, tanggungan: angka.tanggungan, pemakaian_gl: pakai, langkah }, user));
  }
  return out;
}

// =============================================================================
// PENGAJUAN (GL awal, tambahan, final, klaim)
// =============================================================================
async function diagnosaKunjungan(kunjunganId) {
  const rows = await query(
    "SELECT icd10_kode AS kode, tipe FROM diagnosa WHERE kunjungan_id = ? ORDER BY FIELD(tipe,'PRIMER','SEKUNDER','KOMPLIKASI','PENYEBAB_LUAR'), id LIMIT 20",
    [kunjunganId],
  );
  return rows;
}

/** Hitung nilai & payload pengajuan (tanpa menyimpan). */
async function siapkanPengajuan(jenis, ks, k, m, input) {
  const tanggal = String(k.waktu_daftar ?? formatDate()).slice(0, 10);
  if (jenis === 'GL_AWAL') {
    const found = await cariKontrak(undefined, { penjaminId: ks.penjamin_id, pasienId: ks.pasien_id, tanggal });
    if (found?.alasanTidakDijamin) throw Conflict(`Kontrak penjamin: ${found.alasanTidakDijamin}`);
    const jaminan = found ? await cekJaminan({ pasienId: ks.pasien_id, penjaminId: ks.penjamin_id, tanggal }) : null;
    const est = C.estimasiPengajuan({
      estimasi: input.estimasi_biaya,
      plafonKunjungan: jaminan?.plafon_kunjungan ?? null,
      sisaPlafonTahunan: jaminan?.sisa_plafon_tahunan ?? null,
      riskSharing: found ? konfigRiskSharing(found.kontrak, found.tingkat, { jenisKunjungan: k.jenis, tanggal }) : null,
    });
    if (!(est.nilai_diajukan > 0)) throw Conflict('Nilai yang dapat diajukan Rp 0 (plafon kontrak habis) — biaya menjadi tanggungan pasien');
    const kelas = k.kelas_id ? await queryOne('SELECT nama FROM kelas WHERE id = ?', [k.kelas_id]) : null;
    const dokter = k.dokter_id ? await queryOne('SELECT nama FROM nakes WHERE id = ?', [k.dokter_id]) : null;
    const rincian = { ...est, kontrak: found ? { id: found.kontrak.id, no_kontrak: found.kontrak.no_kontrak } : null, estimasi_id: input.estimasi_id ?? null };
    return {
      nilai: est.nilai_diajukan,
      rincian,
      body: {
        no_registrasi: k.no_registrasi,
        jenis_layanan: ks.jenis_layanan,
        tanggal_masuk: String(k.waktu_daftar ?? '').slice(0, 10),
        kelas_rawat: kelas?.nama ?? null,
        dokter: dokter?.nama ?? null,
        diagnosa: await diagnosaKunjungan(k.id),
        estimasi_biaya: est.estimasi,
        nilai_diajukan: est.nilai_diajukan,
        bagian_pasien_estimasi: est.bagian_pasien,
      },
    };
  }
  const angka = await angkaTagihan(k.id, ks.penjamin_id);
  if (jenis === 'TAMBAHAN') {
    const pakai = C.pemakaianGl({ tanggungan: angka.tanggungan, nilaiGl: ks.nilai_gl, ambangPersen: m.ambang_tambahan_persen });
    return {
      nilai: rp(input.nilai_tambahan),
      rincian: { tanggungan_berjalan: angka.tanggungan, total_berjalan: angka.total, nilai_gl_sebelum: rp(ks.nilai_gl), pemakaian: pakai, sumber_angka: angka.sumber },
      body: { ref_gl: ks.ref_gl_tpa, nilai_tambahan: rp(input.nilai_tambahan), total_biaya_berjalan: angka.total, tanggungan_berjalan: angka.tanggungan, alasan: input.alasan },
    };
  }
  if (jenis === 'FINAL') {
    if (!angka.ada_tagihan || !(angka.tanggungan > 0)) throw Conflict('Belum ada tanggungan penjamin pada tagihan kunjungan — LOG final belum dapat diajukan');
    if (angka.sumber === 'BUKAN_PENJAMIN_TAGIHAN') throw Conflict('Tagihan kunjungan tidak memakai penjamin ini');
    const rpl = await queryOne('SELECT estimasi_pulang, order_pulang_at FROM ri_rencana_pulang WHERE kunjungan_id = ?', [k.id]);
    return {
      nilai: angka.tanggungan,
      rincian: { ...angka, nilai_gl: rp(ks.nilai_gl) },
      body: {
        ref_gl: ks.ref_gl_tpa,
        tanggal_pulang_rencana: input.tanggal_pulang ?? (rpl?.estimasi_pulang ? String(rpl.estimasi_pulang).slice(0, 10) : null),
        total_tagihan: angka.total,
        diskon: angka.diskon,
        nilai_diajukan: angka.tanggungan,
        bagian_pasien: angka.bagian_pasien,
        risk_sharing: angka.risk_sharing,
        rincian_per_kategori: angka.per_kategori,
        diagnosa: await diagnosaKunjungan(k.id),
      },
    };
  }
  if (jenis === 'KLAIM') {
    if (!['FINAL', 'LUNAS'].includes(angka.status_tagihan)) throw Conflict('Klaim hanya bisa dikirim setelah tagihan difinalkan di kasir');
    if (!(angka.tanggungan > 0)) throw Conflict('Tanggungan penjamin pada tagihan final Rp 0 — tidak ada yang diklaim');
    if (ks.nilai_final != null && angka.tanggungan > rp(ks.nilai_final)) {
      throw Conflict(`Tanggungan pada tagihan (${angka.tanggungan.toLocaleString('id-ID')}) melebihi LOG final (${rp(ks.nilai_final).toLocaleString('id-ID')}). Sesuaikan tanggungan penjamin di kasir (selisih menjadi bagian pasien) atau ajukan revisi LOG final sebelum tagihan difinalkan.`);
    }
    const item = await query("SELECT sumber, deskripsi, qty, harga, subtotal FROM tagihan_item WHERE tagihan_id = ? AND deleted_at IS NULL ORDER BY id LIMIT 2000", [angka.tagihan_id]);
    return {
      nilai: angka.tanggungan,
      rincian: { ...angka, nilai_final: ks.nilai_final == null ? null : rp(ks.nilai_final) },
      body: {
        ref_gl: ks.ref_gl_tpa,
        ref_final: ks.ref_final_tpa,
        no_tagihan: angka.no_tagihan,
        tanggal_tagihan: angka.tanggal_tagihan,
        total_tagihan: angka.total,
        diskon: angka.diskon,
        nilai_klaim: angka.tanggungan,
        bagian_pasien: angka.bagian_pasien,
        item: item.map((i) => ({ sumber: i.sumber, deskripsi: i.deskripsi, qty: Number(i.qty), harga: rp(i.harga), subtotal: rp(i.subtotal) })),
      },
    };
  }
  throw BadRequest('Jenis pengajuan tidak dikenal');
}

/**
 * Ajukan GL awal / tambahan / final / klaim.
 * @param {'GL_AWAL'|'TAMBAHAN'|'FINAL'|'KLAIM'} jenis
 */
export async function ajukan(req, kasusId, jenis, input = {}) {
  const ks0 = await getKasusMentah(kasusId);
  const k = await kunjunganAkses(req, ks0.kunjungan_id, 'BACA');
  if (k.status === 'BATAL') throw Conflict('Kunjungan sudah dibatalkan');
  if (['GL_AWAL', 'TAMBAHAN'].includes(jenis) && !['TERDAFTAR', 'MENUNGGU', 'TRIASE', 'DILAYANI'].includes(k.status)) {
    throw Conflict('GL awal / tambahan hanya untuk kunjungan yang masih berjalan');
  }
  const m = await getMitra(ks0.tpa_id);
  const pemetaan = await queryOne('SELECT kode_payor, kode_provider FROM tpa_penjamin WHERE tpa_id = ? AND penjamin_id = ?', [m.id, ks0.penjamin_id]);
  if (!pemetaan) throw Conflict('Pemetaan penjamin ke TPA sudah dihapus — perbarui master TPA');
  // Koneksi diperiksa SEBELUM transaksi dicatat (503 rapi bila nonaktif / path belum diisi).
  const cfg = m.slot_integrasi ? await A.slotAktif(m.slot_integrasi) : null;
  if (cfg) A.urlOperasi(cfg, OPERASI_JENIS[jenis]);
  const siap = await siapkanPengajuan(jenis, ks0, k, m, input);

  const trx = await transaction(async (conn) => {
    const ks = await getKasusMentah(kasusId, conn, { kunci: true });
    const menunggu = await queryOne("SELECT COUNT(*) AS n FROM tpa_transaksi WHERE kasus_id = ? AND status IN ('MENGIRIM','MENUNGGU')", [kasusId], conn);
    const alasan = C.alasanTidakBoleh(jenis, { status: ks.status, jenisLayanan: ks.jenis_layanan, wajibGlRi: Boolean(m.wajib_gl_ri), adaMenunggu: Number(menunggu.n) > 0 });
    if (alasan) throw Conflict(alasan);
    if (jenis === 'TAMBAHAN' && !ks.ref_gl_tpa && cfg) throw Conflict('No. GL awal dari TPA belum ada — tambahan tidak dapat diajukan');
    const seq = await queryOne('SELECT COUNT(*) AS n FROM tpa_transaksi WHERE kasus_id = ?', [kasusId], conn);
    const refRs = `${ks.no_kasus}-${KODE_JENIS[jenis]}${Number(seq.n) + 1}`;
    const r = await query(
      `INSERT INTO tpa_transaksi (kasus_id, jenis, ref_rs, sumber, status, nilai_diajukan, rincian, pesan, diajukan_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [kasusId, jenis, refRs, cfg ? 'TPA' : 'MANUAL', cfg ? 'MENGIRIM' : 'MENUNGGU', siap.nilai, JSON.stringify({ ...siap.rincian, status_kasus_sebelum: ks.status }), input.alasan ?? input.catatan ?? null, req.user.id],
      conn,
    );
    const statusBaru = C.STATUS_SAAT_AJUKAN[jenis];
    if (statusBaru) await query('UPDATE tpa_kasus SET status = ? WHERE id = ?', [statusBaru, kasusId], conn);
    await audit(req, { aksi: 'CREATE', entitas: 'tpa_transaksi', entitasId: r.insertId, data: { kasus_id: kasusId, jenis, ref_rs: refRs, nilai_diajukan: siap.nilai } }, conn);
    return { id: r.insertId, ref_rs: refRs, statusSebelum: ks.status, statusBaru };
  });

  if (!cfg) return { transaksi_id: trx.id, ref_rs: trx.ref_rs, status: 'MENUNGGU', manual: true, pesan: 'Dicatat — isi keputusan TPA (No. GL & nilai) setelah diterima dari portal/email TPA' };

  const body = {
    ref_rs: trx.ref_rs,
    kode_provider: pemetaan.kode_provider || cfg.konfigurasi?.kode_provider || '',
    kode_payor: pemetaan.kode_payor,
    no_peserta: ks0.no_peserta,
    ...siap.body,
  };
  let json;
  try {
    json = await A.kirimOperasi(cfg, OPERASI_JENIS[jenis], body, { ref_rs: trx.ref_rs, jenis, nilai: siap.nilai });
  } catch (err) {
    await transaction(async (conn) => {
      await query("UPDATE tpa_transaksi SET status = 'GAGAL_KIRIM', pesan = ?, diputus_at = NOW(), diputus_sumber = 'RESPON' WHERE id = ? AND status = 'MENGIRIM'", [String(err.message).slice(0, 500), trx.id], conn);
      if (trx.statusBaru) await query('UPDATE tpa_kasus SET status = ? WHERE id = ? AND status = ?', [trx.statusSebelum, kasusId, trx.statusBaru], conn);
    });
    throw err;
  }
  const kep = A.bacaKeputusan(cfg, json);
  const h = await terapkanKeputusan(trx.id, kep, { sumber: 'RESPON', userId: req.user.id, cfg });
  return { transaksi_id: trx.id, ref_rs: trx.ref_rs, status: h.status, ref_tpa: kep.ref_tpa, nilai_disetujui: h.nilai_disetujui ?? null, pesan: kep.pesan };
}

/**
 * Terapkan keputusan TPA pada transaksi (idempoten). Keputusan final tidak bisa ditimpa.
 * @param {{ status:'DISETUJUI'|'DITOLAK'|'MENUNGGU', status_tpa?:string|null, ref_tpa?:string|null, nilai?:number|null, pesan?:string|null }} kep
 * @returns {Promise<{ aksi:'DITERAPKAN'|'MENUNGGU'|'ABAIKAN', status:string, nilai_disetujui?:number|null }>}
 */
export async function terapkanKeputusan(transaksiId, kep, { sumber, userId = null, cfg = null }) {
  return transaction(async (conn) => {
    const t = await queryOne('SELECT * FROM tpa_transaksi WHERE id = ? FOR UPDATE', [transaksiId], conn);
    if (!t) throw NotFound('Transaksi TPA');
    const ks = await getKasusMentah(t.kasus_id, conn, { kunci: true });
    if (STATUS_FINAL_TRX.includes(t.status)) return { aksi: 'ABAIKAN', status: t.status };
    if (kep.status === 'MENUNGGU') {
      await query(
        "UPDATE tpa_transaksi SET status = 'MENUNGGU', status_tpa = COALESCE(?, status_tpa), ref_tpa = COALESCE(?, ref_tpa), pesan = COALESCE(?, pesan) WHERE id = ?",
        [kep.status_tpa ?? null, kep.ref_tpa ?? null, kep.pesan ?? null, transaksiId],
        conn,
      );
      return { aksi: 'MENUNGGU', status: 'MENUNGGU' };
    }
    let status = 'DITOLAK';
    let nilai = null;
    let pesan = kep.pesan ?? null;
    if (kep.status === 'DISETUJUI') {
      if (t.jenis === 'BATAL') nilai = 0;
      else if (kep.nilai == null) {
        nilai = rp(t.nilai_diajukan);
        pesan = [pesan, 'Nilai disetujui tidak dikirim TPA — dianggap sesuai pengajuan'].filter(Boolean).join(' · ');
      } else nilai = rp(kep.nilai);
      status = t.jenis === 'BATAL' ? 'DISETUJUI' : C.kategoriPersetujuan(t.nilai_diajukan, nilai);
    }
    await query(
      `UPDATE tpa_transaksi SET status = ?, status_tpa = ?, ref_tpa = COALESCE(?, ref_tpa), nilai_disetujui = ?, pesan = ?,
              diputus_at = NOW(), diputus_sumber = ?, diputus_by = ? WHERE id = ?`,
      [status, kep.status_tpa ?? null, kep.ref_tpa ?? null, nilai, pesan ? String(pesan).slice(0, 500) : null, sumber, userId, transaksiId],
      conn,
    );
    if (ks.status !== 'BATAL') {
      const setuju = status !== 'DITOLAK';
      const set = { status: C.statusKasusSetelah(t.jenis, status) };
      const ref = kep.ref_tpa ?? t.ref_tpa ?? null;
      if (t.jenis === 'GL_AWAL' && setuju) Object.assign(set, { nilai_gl: nilai, ref_gl_tpa: ref });
      if (t.jenis === 'TAMBAHAN' && setuju) set.nilai_gl = C.nilaiGlSetelahTambahan(ks.nilai_gl, nilai, Boolean(cfg?.konfigurasi?.tambahan_kumulatif));
      if (t.jenis === 'FINAL' && setuju) Object.assign(set, { nilai_final: nilai, ref_final_tpa: ref });
      if (t.jenis === 'KLAIM') Object.assign(set, { ref_klaim_tpa: ref, nilai_klaim: setuju ? nilai : ks.nilai_klaim });
      if (set.status) {
        const e = Object.entries(set);
        await query(`UPDATE tpa_kasus SET ${e.map(([c]) => `${c} = ?`).join(', ')} WHERE id = ?`, [...e.map(([, v]) => v), ks.id], conn);
      }
    }
    await audit(
      { user: userId ? { id: userId } : null },
      { aksi: 'UPDATE', entitas: 'tpa_transaksi', entitasId: transaksiId, data: { keputusan: status, nilai_disetujui: nilai, ref_tpa: kep.ref_tpa ?? null, sumber } },
      conn,
    );
    return { aksi: 'DITERAPKAN', status, nilai_disetujui: nilai };
  });
}

/** Keputusan dicatat manual (TPA tanpa koneksi host-to-host). */
export async function keputusanManual(req, transaksiId, d) {
  const t = await queryOne('SELECT t.*, ks.kunjungan_id FROM tpa_transaksi t JOIN tpa_kasus ks ON ks.id = t.kasus_id WHERE t.id = ?', [transaksiId]);
  if (!t) throw NotFound('Transaksi TPA');
  await kunjunganAkses(req, t.kunjungan_id, 'BACA');
  if (t.sumber !== 'MANUAL') throw Conflict('Transaksi host-to-host diputus oleh TPA (webhook / cek status), bukan dicatat manual');
  if (t.status !== 'MENUNGGU') throw Conflict('Keputusan transaksi ini sudah dicatat');
  if (d.status === 'DISETUJUI' && t.jenis !== 'BATAL' && d.nilai_disetujui == null) throw ValidationError({ nilai_disetujui: 'Nilai disetujui wajib diisi' });
  if (d.status === 'DISETUJUI' && ['GL_AWAL', 'FINAL'].includes(t.jenis) && !d.ref_tpa) throw ValidationError({ ref_tpa: 'No. GL/LOG dari TPA wajib diisi' });
  const h = await terapkanKeputusan(transaksiId, { status: d.status, status_tpa: 'MANUAL', ref_tpa: d.ref_tpa ?? null, nilai: d.nilai_disetujui ?? null, pesan: d.catatan ?? null }, { sumber: 'MANUAL', userId: req.user.id });
  await audit(req, { aksi: 'UPDATE', entitas: 'tpa_transaksi', entitasId: transaksiId, data: { keputusan_manual: d } });
  return h;
}

/**
 * Cek status satu transaksi ke TPA (tombol "Cek status" atau pekerja polling).
 * Transaksi MENGIRIM yang macet > 10 menit dan tidak dikenali TPA → GAGAL_KIRIM (dapat diajukan ulang).
 */
export async function cekStatus(transaksiId, { sumber = 'CEK_MANUAL', userId = null } = {}) {
  const t = await queryOne(
    'SELECT t.*, ks.no_kasus, m.slot_integrasi, TIMESTAMPDIFF(MINUTE, t.diajukan_at, NOW()) AS umur_menit FROM tpa_transaksi t JOIN tpa_kasus ks ON ks.id = t.kasus_id JOIN tpa_mitra m ON m.id = ks.tpa_id WHERE t.id = ?',
    [transaksiId],
  );
  if (!t) throw NotFound('Transaksi TPA');
  if (t.sumber !== 'TPA' || !t.slot_integrasi) throw Conflict('Transaksi manual — catat keputusan TPA secara manual');
  if (!STATUS_TERBUKA_TRX.includes(t.status)) return { aksi: 'ABAIKAN', status: t.status };
  const cfg = await A.slotAktif(t.slot_integrasi);
  await query('UPDATE tpa_transaksi SET cek_terakhir_at = NOW(), jumlah_cek = jumlah_cek + 1 WHERE id = ?', [transaksiId]);
  let json;
  try {
    json = await A.kirimOperasi(cfg, 'status', { ref_rs: t.ref_rs, ref_tpa: t.ref_tpa }, { ref_rs: t.ref_rs, jenis: t.jenis });
  } catch (err) {
    if (t.status === 'MENGIRIM' && Number(t.umur_menit) >= 10 && err.code === 'TPA_GAGAL') {
      await transaction(async (conn) => {
        const r = await query("UPDATE tpa_transaksi SET status = 'GAGAL_KIRIM', pesan = ?, diputus_at = NOW(), diputus_sumber = ? WHERE id = ? AND status = 'MENGIRIM'", [`Tidak dikenali TPA: ${err.message}`.slice(0, 500), sumber, transaksiId], conn);
        const menunggu = C.STATUS_SAAT_AJUKAN[t.jenis];
        const sebelum = parseJson(t.rincian)?.status_kasus_sebelum;
        if (r.affectedRows && menunggu && sebelum) await query('UPDATE tpa_kasus SET status = ? WHERE id = ? AND status = ?', [sebelum, t.kasus_id, menunggu], conn);
      });
      return { aksi: 'GAGAL_KIRIM', status: 'GAGAL_KIRIM' };
    }
    throw err;
  }
  return terapkanKeputusan(transaksiId, A.bacaKeputusan(cfg, json), { sumber, userId, cfg });
}

/** Batalkan kasus (mis. pasien beralih ke pembayaran pribadi). GL disetujui → pembatalan dikirim ke TPA bila path diisi. */
export async function batalKasus(req, kasusId, alasan) {
  const ks0 = await getKasusMentah(kasusId);
  await kunjunganAkses(req, ks0.kunjungan_id, 'BACA');
  if (['KLAIM_MENUNGGU', 'KLAIM_DITERIMA', 'KLAIM_DITOLAK'].includes(ks0.status)) throw Conflict('Klaim sudah dikirim — kasus tidak dapat dibatalkan');
  if (ks0.status === 'BATAL') throw Conflict('Kasus sudah dibatalkan');
  const m = await getMitra(ks0.tpa_id);
  const cfg = m.slot_integrasi && ks0.ref_gl_tpa ? await A.slotAktif(m.slot_integrasi) : null;
  const kirimBatal = cfg && A.urlOperasi(cfg, 'batal', { wajib: false });
  if (kirimBatal) {
    const pj = await queryOne('SELECT kode_payor, kode_provider FROM tpa_penjamin WHERE tpa_id = ? AND penjamin_id = ?', [m.id, ks0.penjamin_id]);
    const refRs = `${ks0.no_kasus}-BT${Date.now().toString(36).slice(-4).toUpperCase()}`;
    await A.kirimOperasi(cfg, 'batal', { ref_rs: refRs, ref_gl: ks0.ref_gl_tpa, kode_payor: pj?.kode_payor ?? null, alasan }, { ref_rs: refRs, jenis: 'BATAL' });
    await query(
      "INSERT INTO tpa_transaksi (kasus_id, jenis, ref_rs, sumber, status, nilai_diajukan, rincian, pesan, diajukan_by, diputus_at, diputus_sumber) VALUES (?, 'BATAL', ?, 'TPA', 'DISETUJUI', 0, ?, ?, ?, NOW(), 'RESPON')",
      [kasusId, refRs, JSON.stringify({ ref_gl: ks0.ref_gl_tpa }), alasan, req.user.id],
    );
  }
  await transaction(async (conn) => {
    const ks = await getKasusMentah(kasusId, conn, { kunci: true });
    if (ks.status === 'BATAL') throw Conflict('Kasus sudah dibatalkan');
    await query("UPDATE tpa_transaksi SET status = 'DIBATALKAN', diputus_at = NOW(), diputus_sumber = 'MANUAL', diputus_by = ? WHERE kasus_id = ? AND status IN ('MENGIRIM','MENUNGGU')", [req.user.id, kasusId], conn);
    await query("UPDATE tpa_kasus SET status = 'BATAL', alasan_batal = ? WHERE id = ?", [alasan, kasusId], conn);
    await audit(req, { aksi: 'UPDATE', entitas: 'tpa_kasus', entitasId: kasusId, data: { status: 'BATAL', alasan, dikirim_ke_tpa: Boolean(kirimBatal) } }, conn);
  });
  return { id: kasusId, status: 'BATAL', dikirim_ke_tpa: Boolean(kirimBatal) };
}

// =============================================================================
// WEBHOOK & POLLING
// =============================================================================
/**
 * Proses webhook TPA. Idempoten per (tpa, event_id). Bila path status diisi, keputusan DIKONFIRMASI ke API
 * status TPA (isi webhook hanya pemicu — pertahanan berlapis); selain itu isi webhook bertanda tangan dipakai.
 * @returns {Promise<{ hasil:string, transaksi_id?:number }>}
 */
export async function prosesWebhook(slot, { rawBody, headers, ip }) {
  const mulai = Date.now();
  const log = (e) => logIntegrasi({ kode: slot, arah: 'MASUK', method: 'POST', endpoint: `/api/v1/tpa/webhook/${slot}`, durasiMs: Date.now() - mulai, ...e });
  const cfg = await A.slotAktif(slot).catch(async (err) => {
    await log({ statusHttp: 503, pesan: 'Integrasi nonaktif' });
    throw err;
  });
  const m = await queryOne('SELECT id FROM tpa_mitra WHERE slot_integrasi = ? AND deleted_at IS NULL', [slot]);
  if (!m) {
    await log({ statusHttp: 404, pesan: 'Slot belum dipakai master TPA' });
    throw NotFound('TPA untuk slot ini');
  }
  let body;
  try {
    body = A.verifikasiWebhook(cfg, { rawBody, headers });
  } catch (err) {
    await log({ statusHttp: err.status ?? 401, pesan: `Ditolak: ${err.message} (IP ${ip})` });
    throw err;
  }
  const eventId = String(C.ambilField(body, A.kfg(cfg, 'wh_event_id')) ?? '').trim();
  const refRs = String(C.ambilField(body, A.kfg(cfg, 'wh_ref_rs')) ?? '').trim();
  if (!/^[A-Za-z0-9._:-]{1,80}$/.test(eventId)) throw ValidationError({ event_id: 'ID event webhook tidak ada / tidak valid' });
  const sudah = await queryOne('SELECT hasil, transaksi_id FROM tpa_webhook_masuk WHERE tpa_id = ? AND event_id = ?', [m.id, eventId]);
  if (sudah) {
    await log({ statusHttp: 200, kodeRespon: 'DUPLIKAT', pesan: `Event ${eventId} sudah diproses` });
    return { hasil: 'DUPLIKAT', transaksi_id: sudah.transaksi_id };
  }
  const t = refRs ? await queryOne('SELECT t.id FROM tpa_transaksi t JOIN tpa_kasus ks ON ks.id = t.kasus_id WHERE t.ref_rs = ? AND ks.tpa_id = ?', [refRs, m.id]) : null;
  let hasil = 'ABAIKAN';
  let pesan = null;
  if (!t) pesan = `ref_rs ${refRs || '-'} tidak dikenal`;
  else {
    let kep = A.bacaKeputusan(cfg, body);
    if (A.urlOperasi(cfg, 'status', { wajib: false })) {
      const tr = await queryOne('SELECT ref_tpa FROM tpa_transaksi WHERE id = ?', [t.id]);
      try {
        kep = A.bacaKeputusan(cfg, await A.kirimOperasi(cfg, 'status', { ref_rs: refRs, ref_tpa: tr.ref_tpa ?? kep.ref_tpa }, { ref_rs: refRs, jenis: 'konfirmasi-webhook' }));
      } catch (err) {
        await log({ statusHttp: 503, pesan: `Konfirmasi status gagal: ${err.message}` });
        throw new AppError(503, 'CEK_STATUS_GAGAL', 'Status belum dapat dipastikan, kirim ulang nanti');
      }
    }
    const h = await terapkanKeputusan(t.id, kep, { sumber: 'WEBHOOK', cfg });
    hasil = h.aksi;
    pesan = `${refRs} → ${h.status}`;
  }
  try {
    await query('INSERT INTO tpa_webhook_masuk (tpa_id, event_id, ref_rs, transaksi_id, hasil, pesan) VALUES (?, ?, ?, ?, ?, ?)', [m.id, eventId, refRs || null, t?.id ?? null, hasil, pesan]);
  } catch (err) {
    if (err.code !== 'ER_DUP_ENTRY') throw err; // event sama diproses bersamaan — terapkanKeputusan sudah idempoten
  }
  await log({ statusHttp: 200, kodeRespon: hasil, pesan: `Event ${eventId}: ${pesan ?? '-'}` });
  return { hasil, transaksi_id: t?.id ?? null };
}

/** Satu putaran polling: transaksi menunggu pada TPA ber-metode POLLING/KEDUANYA, sesuai interval TPA. */
export async function putaranPolling({ batas = 20 } = {}) {
  const rows = await query(
    `SELECT t.id FROM tpa_transaksi t JOIN tpa_kasus ks ON ks.id = t.kasus_id JOIN tpa_mitra m ON m.id = ks.tpa_id
       JOIN integrasi i ON i.kode = m.slot_integrasi AND i.aktif = 1
      WHERE t.sumber = 'TPA' AND m.metode_status IN ('POLLING','KEDUANYA') AND m.aktif = 1
        AND (t.status = 'MENUNGGU' OR (t.status = 'MENGIRIM' AND t.diajukan_at < NOW() - INTERVAL 2 MINUTE))
        AND (t.cek_terakhir_at IS NULL OR t.cek_terakhir_at < NOW() - INTERVAL m.interval_polling_menit MINUTE)
      ORDER BY t.cek_terakhir_at IS NOT NULL, t.cek_terakhir_at LIMIT ?`,
    [batas],
  );
  let diproses = 0;
  let gagal = 0;
  for (const r of rows) {
    try {
      await cekStatus(r.id, { sumber: 'POLLING' });
      diproses += 1;
    } catch (err) {
      gagal += 1;
      console.error(`[tpa-polling] transaksi ${r.id}: ${err.message}`);
    }
  }
  return { diproses, gagal };
}

/** Log transaksi (semua kasus) untuk audit operasional. */
export async function logTransaksi(user, q) {
  const where = ['1=1'];
  const params = [];
  if (q.status) {
    where.push('t.status = ?');
    params.push(q.status);
  }
  if (q.jenis) {
    where.push('t.jenis = ?');
    params.push(q.jenis);
  }
  if (q.tpa_id) {
    where.push('ks.tpa_id = ?');
    params.push(q.tpa_id);
  }
  const f = filterUnit(user);
  const offset = (q.page - 1) * q.limit;
  const w = `WHERE ${where.join(' AND ')}${f.sql}`;
  const dari = `FROM tpa_transaksi t JOIN tpa_kasus ks ON ks.id = t.kasus_id JOIN tpa_mitra m ON m.id = ks.tpa_id
                JOIN kunjungan k ON k.id = ks.kunjungan_id JOIN pasien p ON p.id = ks.pasien_id LEFT JOIN pengguna u ON u.id = t.diajukan_by`;
  const [rows, total] = await Promise.all([
    query(
      `SELECT t.id, t.kasus_id, t.jenis, t.ref_rs, t.sumber, t.status, t.status_tpa, t.ref_tpa, t.nilai_diajukan, t.nilai_disetujui, t.pesan,
              t.diajukan_at, t.diputus_at, t.diputus_sumber, t.jumlah_cek, ks.no_kasus, m.nama AS tpa_nama, p.no_rm, p.nama AS pasien_nama, p.is_rahasia,
              u.nama AS diajukan_oleh
         ${dari} ${w} ORDER BY t.id DESC LIMIT ? OFFSET ?`,
      [...params, ...f.params, q.limit, offset],
    ),
    queryOne(`SELECT COUNT(*) AS n ${dari} ${w}`, [...params, ...f.params]),
  ]);
  return { rows: rows.map((r) => samarkanRahasia(r, user)), total: Number(total.n) };
}

/** Transaksi + pemeriksaan akses kunjungan (pembatasan unit, pasien rahasia). */
export async function transaksiDenganAkses(req, transaksiId) {
  const t = await queryOne('SELECT t.id, t.jenis, t.status, ks.kunjungan_id FROM tpa_transaksi t JOIN tpa_kasus ks ON ks.id = t.kasus_id WHERE t.id = ?', [transaksiId]);
  if (!t) throw NotFound('Transaksi TPA');
  await kunjunganAkses(req, t.kunjungan_id, 'BACA');
  return t;
}
