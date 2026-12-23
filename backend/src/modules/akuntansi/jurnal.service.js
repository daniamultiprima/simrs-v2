/**
 * INTI JURNAL — satu-satunya jalan menulis ke buku besar.
 *
 * Aturan yang dijamin di sini (tidak bisa dilewati modul lain):
 *  1. Total debit = total kredit, minimal satu baris, nilai tidak negatif.
 *  2. Hanya akun DETAIL yang aktif yang boleh dijurnal.
 *  3. Periode tanggal jurnal harus BUKA.
 *  4. Satu sumber (sumber + ref_tipe + ref_id) hanya punya satu jurnal aktif → idempoten.
 *  5. Jurnal yang sudah POSTED tidak pernah diubah/dihapus; koreksi dengan JURNAL PEMBALIK.
 *
 * Status yang dihitung di saldo ("efektif"): POSTED & DIBATALKAN (= sudah diposting
 * lalu dibalik — jurnal asal tetap terhitung, pembaliknya menetralkan).
 */
import { query, queryOne } from '../../db/pool.js';
import { nextDailyNo } from '../../core/numbering.js';
import { AppError, Conflict, ValidationError } from '../../core/errors.js';
import { formatDate } from '../../utils/date.js';
import { toSen, fromSen } from './money.js';

/** Status jurnal yang masuk perhitungan saldo. */
export const EFEKTIF = "('POSTED','DIBATALKAN')";

const PREFIX = { UMUM: 'JU', OTOMATIS: 'JO', PENYESUAIAN: 'JS', PENUTUP: 'JP', PEMBALIK: 'JB', SALDO_AWAL: 'SA' };

/** Error khusus: jurnal untuk sumber ini sudah ada (idempotensi). */
export class SudahDijurnal extends Error {
  constructor(jurnalId) {
    super('Sumber ini sudah dijurnal');
    this.jurnalId = jurnalId;
  }
}

// ---------------------------------------------------------------------------
// Periode
// ---------------------------------------------------------------------------
const ym = (tanggal) => {
  const [y, m] = String(tanggal).slice(0, 10).split('-').map(Number);
  return { tahun: y, bulan: m };
};

/** Status periode untuk sebuah tanggal (periode yang belum pernah dibuat dianggap BUKA). */
export async function statusPeriode(conn, tanggal) {
  const { tahun, bulan } = ym(tanggal);
  const row = await queryOne('SELECT status FROM periode_akuntansi WHERE tahun = ? AND bulan = ?', [tahun, bulan], conn);
  return row?.status ?? 'BUKA';
}

export async function assertPeriodeBuka(conn, tanggal) {
  if ((await statusPeriode(conn, tanggal)) === 'TUTUP') {
    const { tahun, bulan } = ym(tanggal);
    throw new AppError(409, 'PERIODE_TUTUP', `Periode ${String(bulan).padStart(2, '0')}/${tahun} sudah ditutup. Buka periode terlebih dahulu atau gunakan tanggal lain.`);
  }
}

// ---------------------------------------------------------------------------
// Akun & pemetaan
// ---------------------------------------------------------------------------

/**
 * Cari akun dari daftar kunci pemetaan (urutan = prioritas). Pemetaan khusus unit
 * mengalahkan pemetaan umum (unit_id = 0) untuk kunci yang sama.
 * @returns {Promise<number>} akun_id
 */
export async function resolveAkun(conn, keys, unitId = 0) {
  const list = (Array.isArray(keys) ? keys : [keys]).filter(Boolean);
  const rows = await query(
    `SELECT p.kunci, p.unit_id, p.akun_id FROM akun_pemetaan p JOIN akun a ON a.id = p.akun_id
      WHERE p.kunci IN (?) AND p.unit_id IN (?, 0) AND a.aktif = 1 AND a.is_header = 0`,
    [list, unitId || 0],
    conn,
  );
  for (const k of list) {
    const hit = rows.find((r) => r.kunci === k && r.unit_id === (unitId || 0) && unitId) ?? rows.find((r) => r.kunci === k && r.unit_id === 0);
    if (hit) return hit.akun_id;
  }
  throw new AppError(422, 'PEMETAAN_KOSONG', `Pemetaan akun belum diatur untuk: ${list.join(' / ')}. Atur di Akuntansi → Master → Pemetaan Akun.`);
}

export async function akunIdByKode(conn, kode) {
  const r = await queryOne('SELECT id FROM akun WHERE kode = ?', [kode], conn);
  if (!r) throw new AppError(422, 'AKUN_TIDAK_ADA', `Akun ${kode} tidak ditemukan`);
  return r.id;
}

// ---------------------------------------------------------------------------
// Penyusun baris
// ---------------------------------------------------------------------------

/**
 * Baris debit. Nilai negatif otomatis dipindah ke sisi kredit (berguna untuk
 * selisih yang tandanya bisa berubah, mis. selisih klaim).
 */
export function dr(akunId, nilai, extra = {}) {
  const s = toSen(nilai);
  return s >= 0 ? { akunId, debit: s, kredit: 0, ...extra } : { akunId, debit: 0, kredit: -s, ...extra };
}
export function cr(akunId, nilai, extra = {}) {
  const s = toSen(nilai);
  return s >= 0 ? { akunId, debit: 0, kredit: s, ...extra } : { akunId, debit: -s, kredit: 0, ...extra };
}

/**
 * Gabungkan baris dengan akun, unit, penjamin & sisi yang sama (jurnal lebih ringkas)
 * lalu buang baris bernilai nol. Nilai dalam SEN.
 */
export function compactLines(lines) {
  const map = new Map();
  for (const l of lines) {
    if (!l || (!l.debit && !l.kredit)) continue;
    const side = l.debit > 0 ? 'D' : 'K';
    const key = `${l.akunId}|${l.unitId ?? ''}|${l.penjaminId ?? ''}|${side}|${l.keterangan ?? ''}`;
    const cur = map.get(key);
    if (cur) {
      cur.debit += l.debit;
      cur.kredit += l.kredit;
    } else map.set(key, { ...l });
  }
  return [...map.values()];
}

// ---------------------------------------------------------------------------
// Buat jurnal
// ---------------------------------------------------------------------------

/**
 * Tulis jurnal. WAJIB di dalam transaksi.
 *
 * @param {*} conn
 * @param {{
 *   tanggal: string, jenis?: string, sumber?: string, refTipe?: string|null, refId?: number|null,
 *   keterangan: string, status?: 'DRAFT'|'DIAJUKAN'|'POSTED', userId?: number|null,
 *   lines: Array<{ akunId:number, debit:number, kredit:number, unitId?:number|null, penjaminId?:number|null, keterangan?:string }>,
 *   linesInRupiah?: boolean, fallbackPeriodeBuka?: boolean, jurnalAsalId?: number|null
 * }} j  — `lines` dalam SEN (hasil dr()/cr()), atau rupiah bila linesInRupiah = true.
 * @returns {Promise<{ id:number, no_jurnal:string, tanggal:string }>}
 */
export async function createJurnal(conn, j) {
  const status = j.status ?? 'POSTED';
  let tanggal = String(j.tanggal).slice(0, 10);
  let keterangan = String(j.keterangan ?? '').trim().slice(0, 255);
  if (!keterangan) throw ValidationError({ keterangan: 'Keterangan jurnal wajib diisi' });

  // Idempotensi: sumber yang sama tidak boleh dijurnal dua kali.
  if (j.refId != null) {
    const ada = await findActive(conn, j.sumber, j.refTipe, j.refId);
    if (ada) throw new SudahDijurnal(ada.id);
  }

  // Periode: jurnal otomatis boleh "jatuh" ke tanggal hari ini bila periode asal sudah tutup.
  if (status === 'POSTED' || status === 'DIAJUKAN') {
    if ((await statusPeriode(conn, tanggal)) === 'TUTUP') {
      if (!j.fallbackPeriodeBuka) await assertPeriodeBuka(conn, tanggal);
      const hariIni = formatDate();
      await assertPeriodeBuka(conn, hariIni);
      keterangan = `${keterangan} (tgl asal ${tanggal}, periode tutup)`.slice(0, 255);
      tanggal = hariIni;
    }
  }

  const raw = j.linesInRupiah ? j.lines.map((l) => ({ ...l, debit: toSen(l.debit), kredit: toSen(l.kredit) })) : j.lines;
  const lines = compactLines(raw);
  if (!lines.length) throw ValidationError({ lines: 'Jurnal minimal memiliki satu baris bernilai' });
  let totalD = 0;
  let totalK = 0;
  for (const l of lines) {
    if (!Number.isSafeInteger(l.debit) || !Number.isSafeInteger(l.kredit) || l.debit < 0 || l.kredit < 0) throw ValidationError({ lines: 'Nilai debit/kredit tidak valid' });
    if (l.debit > 0 && l.kredit > 0) throw ValidationError({ lines: 'Satu baris hanya boleh debit ATAU kredit' });
    totalD += l.debit;
    totalK += l.kredit;
  }
  if (totalD !== totalK) {
    throw ValidationError({ lines: `Jurnal tidak seimbang: debit ${fromSen(totalD).toLocaleString('id-ID')} ≠ kredit ${fromSen(totalK).toLocaleString('id-ID')}` });
  }

  // Validasi akun (detail & aktif).
  const ids = [...new Set(lines.map((l) => l.akunId))];
  const akun = await query('SELECT id, kode, is_header, aktif FROM akun WHERE id IN (?)', [ids], conn);
  for (const id of ids) {
    const a = akun.find((x) => x.id === id);
    if (!a) throw ValidationError({ lines: `Akun #${id} tidak ditemukan` });
    if (a.is_header) throw ValidationError({ lines: `Akun ${a.kode} adalah akun induk (header), pilih akun rinci` });
    if (!a.aktif) throw ValidationError({ lines: `Akun ${a.kode} tidak aktif` });
  }

  const no = await nextDailyNo(conn, PREFIX[j.jenis ?? 'UMUM'] ?? 'JU', new Date(`${tanggal}T00:00:00`));
  let r;
  try {
    r = await query(
      `INSERT INTO jurnal (no_jurnal, tanggal, jenis, sumber, ref_tipe, ref_id, keterangan, total, status, dibuat_oleh,
                           diajukan_at, disetujui_oleh, disetujui_at, jurnal_asal_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, tanggal, j.jenis ?? 'UMUM', j.sumber ?? 'MANUAL', j.refTipe ?? null, j.refId ?? null, keterangan, fromSen(totalD), status, j.userId ?? null,
        status === 'DIAJUKAN' ? new Date() : null, status === 'POSTED' ? (j.approverId ?? j.userId ?? null) : null, status === 'POSTED' ? new Date() : null, j.jurnalAsalId ?? null],
      conn,
    );
  } catch (err) {
    // Balapan dua proses untuk sumber yang sama → anggap sudah dijurnal.
    if (err.code === 'ER_DUP_ENTRY' && /uq_jurnal_sumber/.test(err.sqlMessage ?? '')) {
      const ada = await findActive(conn, j.sumber, j.refTipe, j.refId);
      throw new SudahDijurnal(ada?.id ?? null);
    }
    throw err;
  }
  await insertDetails(conn, r.insertId, lines);
  return { id: r.insertId, no_jurnal: no, tanggal };
}

export async function insertDetails(conn, jurnalId, lines) {
  const values = lines.map((l, i) => [jurnalId, i + 1, l.akunId, l.unitId ?? null, l.penjaminId ?? null, fromSen(l.debit), fromSen(l.kredit), l.keterangan ? String(l.keterangan).slice(0, 255) : null]);
  await query('INSERT INTO jurnal_detail (jurnal_id, urutan, akun_id, unit_id, penjamin_id, debit, kredit, keterangan) VALUES ?', [values], conn);
}

/** Jurnal aktif (DRAFT/DIAJUKAN/POSTED) untuk sebuah sumber. */
export async function findActive(conn, sumber, refTipe, refId) {
  return queryOne(
    "SELECT * FROM jurnal WHERE sumber = ? AND ref_tipe <=> ? AND ref_id = ? AND status IN ('DRAFT','DIAJUKAN','POSTED') LIMIT 1",
    [sumber, refTipe ?? null, refId],
    conn,
  );
}

/** Baris jurnal dalam sen (untuk perbandingan / pembalikan). */
export async function getLines(conn, jurnalId) {
  const rows = await query('SELECT akun_id, unit_id, penjamin_id, debit, kredit, keterangan FROM jurnal_detail WHERE jurnal_id = ? ORDER BY urutan', [jurnalId], conn);
  return rows.map((r) => ({ akunId: r.akun_id, unitId: r.unit_id, penjaminId: r.penjamin_id, debit: toSen(r.debit), kredit: toSen(r.kredit), keterangan: r.keterangan }));
}

/** Apakah dua set baris identik (abaikan urutan & keterangan)? */
export function sameLines(a, b) {
  const key = (l) => `${l.akunId}|${l.unitId ?? ''}|${l.penjaminId ?? ''}|${l.debit}|${l.kredit}`;
  const ka = compactLines(a.map((l) => ({ ...l, keterangan: '' }))).map(key).sort();
  const kb = compactLines(b.map((l) => ({ ...l, keterangan: '' }))).map(key).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i]);
}

/**
 * Balik jurnal POSTED: buat jurnal pembalik (debit ↔ kredit) dan tandai asal DIBATALKAN.
 * Tanggal pembalik = hari ini (atau `tanggal`) — periode lama yang sudah tutup tetap utuh.
 */
export async function reverseJurnal(conn, jurnalId, { alasan, userId, tanggal } = {}) {
  const j = await queryOne('SELECT * FROM jurnal WHERE id = ? FOR UPDATE', [jurnalId], conn);
  if (!j) throw new AppError(404, 'NOT_FOUND', 'Jurnal tidak ditemukan');
  if (j.status !== 'POSTED') throw Conflict(`Hanya jurnal POSTED yang bisa dibatalkan (status: ${j.status})`);
  if (j.jenis === 'PENUTUP') throw Conflict('Jurnal penutup dibatalkan melalui menu Tutup Buku (buka kembali tahun)');
  const lines = (await getLines(conn, jurnalId)).map((l) => ({ ...l, debit: l.kredit, kredit: l.debit }));
  // Lepaskan kunci idempotensi asal lebih dulu, agar sumber yang sama bisa dijurnal ulang.
  await query("UPDATE jurnal SET status = 'DIBATALKAN', dibatalkan_oleh = ?, dibatalkan_at = NOW(), alasan_batal = ? WHERE id = ?", [userId ?? null, (alasan ?? '').slice(0, 255) || null, jurnalId], conn);
  const rev = await createJurnal(conn, {
    tanggal: tanggal ?? formatDate(),
    jenis: 'PEMBALIK',
    sumber: 'PEMBALIK',
    refTipe: 'jurnal',
    refId: jurnalId,
    keterangan: `Pembalik ${j.no_jurnal}: ${alasan ?? j.keterangan}`,
    userId,
    lines,
    jurnalAsalId: jurnalId,
    fallbackPeriodeBuka: true,
  });
  return rev;
}
