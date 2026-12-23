/**
 * JEJAK AUDIT (siapa melakukan apa) — ANTI MANIPULASI.
 *
 * Cara kerja:
 *  1. audit() menulis baris ke `audit_log` (ikut transaksi pemanggil bila `conn`
 *     diberikan, sehingga audit & perubahan data jadi/batal bersama).
 *  2. Setelah commit, "penyambung rantai" (chainPending) memberi nomor urut `seq`
 *     dan `hash = SHA-256(prev_hash | seq | isi baris)` secara BERURUTAN dalam
 *     satu transaksi yang mengunci `audit_chain_head` → aman dari balapan.
 *  3. Trigger database menolak UPDATE (kecuali pengisian hash sekali) & DELETE.
 *  4. verifyChain() menelusuri rantai; mengubah/menghapus satu baris akan
 *     memutus rantai dan langsung terdeteksi (menu Keamanan → Integritas Audit).
 *
 * Audit tidak boleh menggagalkan proses utama: error dicatat di console saja.
 * Field sensitif (password, token, secret, kode OTP) otomatis disensor.
 */
import crypto from 'node:crypto';
import { query, queryOne, transaction } from '../db/pool.js';
import { formatDateTime } from '../utils/date.js';

const SENSITIVE = new Set([
  'password', 'password_hash', 'token', 'refresh_token', 'access_token', 'secret', 'secret_key',
  'kode', 'kode_otp', 'kode_pemulihan', 'tantangan', 'oldpassword', 'newpassword', 'client_secret', 'user_key',
]);

function sanitize(data) {
  if (data == null || typeof data !== 'object') return data ?? null;
  if (Array.isArray(data)) return data.map(sanitize);
  const out = {};
  for (const [k, v] of Object.entries(data)) {
    out[k] = SENSITIVE.has(k.toLowerCase()) ? '***' : sanitize(v);
  }
  return out;
}

/** JSON kanonik (kunci diurutkan) agar hash sama walau MySQL menata ulang JSON. */
export function canonicalJson(v) {
  if (v === undefined || v === null) return 'null';
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (typeof v === 'object') {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

/** Hash satu baris audit (dipakai saat menyambung & saat verifikasi). */
export function hashRow(prevHash, seq, r) {
  const data = typeof r.data === 'string' ? safeParse(r.data) : r.data;
  const parts = [
    prevHash, seq, r.id, r.pengguna_id ?? '', r.aksi, r.entitas, r.entitas_id ?? '',
    canonicalJson(data ?? null), r.ip ?? '', String(r.created_at).slice(0, 19), r.request_id ?? '',
  ];
  return crypto.createHash('sha256').update(parts.join('|'), 'utf8').digest('hex');
}

function safeParse(s) {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}

/**
 * Catat jejak audit.
 * @param {import('express').Request|null} req
 * @param {{ aksi:string, entitas:string, entitasId?:string|number|null, data?:any }} entry
 * @param {import('mysql2/promise').PoolConnection} [conn]
 */
export async function audit(req, { aksi, entitas, entitasId = null, data = null }, conn) {
  try {
    await query(
      'INSERT INTO audit_log (pengguna_id, aksi, entitas, entitas_id, data, ip, request_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [
        req?.user?.id ?? null,
        String(aksi).slice(0, 20),
        String(entitas).slice(0, 60),
        entitasId == null ? null : String(entitasId).slice(0, 64),
        data == null ? null : JSON.stringify(sanitize(data)),
        req?.ip ?? null,
        req?.id ?? null,
        formatDateTime(new Date()),
      ],
      conn,
    );
    // Sambungkan ke rantai SETELAH transaksi pemanggil commit (atau segera).
    if (conn && Array.isArray(conn.__afterCommit)) conn.__afterCommit.push(scheduleChain);
    else scheduleChain();
    // Pengamat ikut menunggu commit (data yang di-rollback tidak memicu pengamat).
    if (pengamatAudit.size) {
      const kabari = () => beritahuPengamat(req, { aksi, entitas, entitasId });
      if (conn && Array.isArray(conn.__afterCommit)) conn.__afterCommit.push(kabari);
      else kabari();
    }
  } catch (err) {
    console.error('[audit] gagal mencatat:', err.message);
  }
}

/**
 * PENGAMAT AUDIT — modul lain dapat bereaksi atas setiap entri audit yang tercatat (mis. penanda
 * "input susulan" downtime: modules/downtime/susulan.js). Pengamat dijalankan setelah baris audit
 * ditulis, tanpa menunggu & tanpa bisa menggagalkan proses utama (galat hanya dicatat).
 * @param {(req: any, entry: { aksi:string, entitas:string, entitasId?:any }) => void|Promise<void>} fn
 */
export function onAudit(fn) {
  pengamatAudit.add(fn);
  return () => pengamatAudit.delete(fn);
}
const pengamatAudit = new Set();
function beritahuPengamat(req, entry) {
  for (const fn of pengamatAudit) {
    Promise.resolve()
      .then(() => fn(req, entry))
      .catch((err) => console.error('[audit] pengamat gagal:', err.message));
  }
}

// ---- Penyambung rantai (satu proses berjalan pada satu waktu) -----------------
let chaining = null;
let again = false;

function scheduleChain() {
  if (chaining) {
    again = true;
    return;
  }
  chaining = chainPending()
    .catch((err) => console.error('[audit] gagal menyambung rantai:', err.message))
    .finally(() => {
      chaining = null;
      if (again) {
        again = false;
        setImmediate(scheduleChain);
      }
    });
}

/** Beri seq & hash untuk baris yang belum tersambung (batch 500, urut id). */
export async function chainPending(batch = 500) {
  let total = 0;
  for (;;) {
    const n = await transaction(async (conn) => {
      const head = await queryOne('SELECT seq, hash FROM audit_chain_head WHERE id = 1 FOR UPDATE', [], conn);
      if (!head) return 0;
      const rows = await query(
        'SELECT id, pengguna_id, aksi, entitas, entitas_id, data, ip, created_at, request_id FROM audit_log WHERE seq IS NULL ORDER BY id LIMIT ? FOR UPDATE',
        [batch],
        conn,
      );
      let { seq, hash } = head;
      seq = Number(seq);
      const isi = [];
      for (const r of rows) {
        seq += 1;
        const h = hashRow(hash, seq, r);
        isi.push({ id: r.id, seq, prev: hash, hash: h });
        hash = h;
      }
      // PERFORMA: satu UPDATE ... CASE per 100 baris (bukan satu round-trip per baris) —
      // penyambung rantai tidak lagi tertinggal saat lalu lintas tulis tinggi.
      for (let i = 0; i < isi.length; i += 100) {
        const p = isi.slice(i, i + 100);
        const kasus = `CASE id ${p.map(() => 'WHEN ? THEN ?').join(' ')} END`;
        await query(
          `UPDATE audit_log SET seq = ${kasus}, prev_hash = ${kasus}, hash = ${kasus} WHERE id IN (?)`,
          [...p.flatMap((x) => [x.id, x.seq]), ...p.flatMap((x) => [x.id, x.prev]), ...p.flatMap((x) => [x.id, x.hash]), p.map((x) => x.id)],
          conn,
        );
      }
      if (rows.length) await query('UPDATE audit_chain_head SET seq = ?, hash = ? WHERE id = 1', [seq, hash], conn);
      return rows.length;
    });
    total += n;
    if (n < batch) return total;
  }
}

/**
 * Verifikasi sekumpulan baris berurutan (fungsi murni — dipakai verifyChain & unit test).
 * @returns {{ diperiksa:number, prev:string, expectSeq:number, rusak?:{ seq:number, id:number, alasan:string } }}
 */
export function verifyRows(rows, { prev = '0'.repeat(64), expectSeq = 1 } = {}) {
  let diperiksa = 0;
  for (const r of rows) {
    const seq = Number(r.seq);
    if (seq !== expectSeq) return { diperiksa, prev, expectSeq, rusak: { seq: expectSeq, id: r.id, alasan: `Baris dengan seq ${expectSeq} hilang (terhapus)` } };
    if (r.prev_hash !== prev) return { diperiksa, prev, expectSeq, rusak: { seq, id: r.id, alasan: 'prev_hash tidak cocok dengan hash baris sebelumnya' } };
    if (hashRow(prev, seq, r) !== r.hash) return { diperiksa, prev, expectSeq, rusak: { seq, id: r.id, alasan: 'Isi baris berubah setelah dicatat' } };
    prev = r.hash;
    expectSeq += 1;
    diperiksa += 1;
  }
  return { diperiksa, prev, expectSeq };
}

/**
 * Verifikasi integritas seluruh rantai (dibaca bertahap agar hemat memori).
 * @returns {Promise<{ ok:boolean, diperiksa:number, rusak?:{ seq:number, id:number, alasan:string }, belum_tersambung:number, head_seq:number }>}
 */
export async function verifyChain({ batch = 2000 } = {}) {
  await chainPending().catch(() => {});
  const head = await queryOne('SELECT seq, hash FROM audit_chain_head WHERE id = 1');
  let prev = '0'.repeat(64);
  let expectSeq = 1;
  let diperiksa = 0;
  for (;;) {
    const rows = await query(
      'SELECT id, seq, prev_hash, hash, pengguna_id, aksi, entitas, entitas_id, data, ip, created_at, request_id FROM audit_log WHERE seq >= ? ORDER BY seq LIMIT ?',
      [expectSeq, batch],
    );
    const v = verifyRows(rows, { prev, expectSeq });
    diperiksa += v.diperiksa;
    if (v.rusak) return result(false, v.rusak);
    prev = v.prev;
    expectSeq = v.expectSeq;
    if (rows.length < batch) break;
  }
  if (head && Number(head.seq) !== expectSeq - 1) {
    return result(false, { seq: expectSeq, id: null, alasan: `Ujung rantai menunjuk seq ${head.seq} tetapi data berhenti di ${expectSeq - 1}` });
  }
  if (head && head.hash !== prev) return result(false, { seq: expectSeq - 1, id: null, alasan: 'Hash ujung rantai tidak cocok' });
  return result(true);

  async function result(okVal, rusak) {
    const [{ n }] = await query('SELECT COUNT(*) AS n FROM audit_log WHERE seq IS NULL AND created_at < NOW() - INTERVAL 5 MINUTE');
    return { ok: okVal, diperiksa, rusak, belum_tersambung: Number(n), head_seq: Number(head?.seq ?? 0) };
  }
}

/** Jalankan penyambung secara berkala (cadangan jika ada baris tertinggal). */
export function startAuditChainer(intervalMs = 30_000) {
  const t = setInterval(scheduleChain, intervalMs);
  t.unref();
  scheduleChain();
}

