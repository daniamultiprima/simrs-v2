/**
 * LAYANAN PEMBAYARAN ONLINE — buat transaksi, cek status, terima webhook, batal, kedaluwarsa.
 *
 * Alur singkat (lihat docs/PEMBAYARAN-ONLINE.md):
 *   1. buatTransaksi(): nominal = SISA tagihan dihitung server (tagihan dikunci), satu transaksi
 *      aktif per tagihan, baris dibuat dulu (status MENUNGGU) lalu provider dipanggil di luar transaksi DB.
 *   2. Konfirmasi datang dari webhook (tanda tangan/token diverifikasi) ATAU polling — keduanya
 *      SELALU mengambil status resmi dari API provider memakai kredensial server (defense in depth).
 *   3. terapkanStatus(): kunci tagihan → kunci transaksi → putuskan() → bila sah, catat lewat
 *      bayarDalamTransaksi() (jalur kasir yang sama: kuitansi, event pembayaran.dibuat, jurnal).
 *      Idempoten: pembayaran_id unik, transaksi yang sudah DIBAYAR tidak dicatat ulang.
 */
import crypto from 'node:crypto';
import { query, queryOne, transaction } from '../../db/pool.js';
import { audit } from '../../core/audit.js';
import { AppError, BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { getIntegrasi, logIntegrasi, requireIntegrasi } from '../../core/integrasi.js';
import { formatDateTime } from '../../utils/date.js';
import { emitTo } from '../../realtime/socket.js';
import { onCommit } from '../../core/events.js';
import { bayarDalamTransaksi, hitung, rp } from '../billing/billing.service.js';
import { PROVIDERS, getProvider } from './providers/index.js';
import { bersihkan } from './providers/http.js';
import { QRIS_MAKS, buatOrderId, masaBerlaku, putuskan } from './pg.core.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';

const JEDA_CEK_MS = 4_000; // pembatas polling ke API provider per transaksi
const toDate = (s) => (s ? new Date(String(s).replace(' ', 'T')) : null);

/** Logger integrasi_log untuk adapter (tanpa rahasia — adapter hanya mengirim ringkasan aman). */
const ctxLog = (penggunaId = null) => ({ log: (e) => logIntegrasi({ ...e, penggunaId }) });

/** Kolom aman untuk dikirim ke browser. `lengkap` = untuk kasir (termasuk catatan & status provider). */
export function publik(t, { lengkap = false } = {}) {
  if (!t) return t;
  const exp = toDate(t.kedaluwarsa_at);
  return {
    id: t.id,
    provider: t.provider,
    order_id: t.order_id,
    tagihan_id: t.tagihan_id,
    metode: t.metode,
    saluran: t.saluran,
    status: t.status,
    jumlah: rp(t.jumlah),
    qr_string: t.status === 'MENUNGGU' ? t.qr_string : null,
    qr_gambar: t.status === 'MENUNGGU' && !t.qr_string && Boolean(t.qr_url),
    redirect_url: t.status === 'MENUNGGU' ? t.redirect_url : null,
    // Virtual account (SNAP BI): nomor VA ditampilkan selama menunggu pembayaran.
    va_nomor: t.status === 'MENUNGGU' ? (t.va_nomor ?? null) : null,
    va_bank: t.va_bank ?? null,
    kedaluwarsa_at: t.kedaluwarsa_at,
    sisa_detik: exp ? Math.max(0, Math.round((exp.getTime() - Date.now()) / 1000)) : 0,
    dibayar_at: t.dibayar_at,
    pembayaran_id: t.pembayaran_id,
    no_kwitansi: t.no_kwitansi ?? null,
    sumber: t.sumber,
    created_at: t.created_at,
    ...(lengkap ? { status_provider: t.status_provider, catatan: t.catatan, ref_provider: t.ref_provider, dibuat_oleh_nama: t.dibuat_oleh_nama ?? null } : {}),
  };
}

const SELECT_TRX = `SELECT po.*, b.no_kwitansi, u.nama AS dibuat_oleh_nama
  FROM pembayaran_online po LEFT JOIN pembayaran b ON b.id = po.pembayaran_id LEFT JOIN pengguna u ON u.id = po.dibuat_oleh`;

export async function getTrx(id) {
  const t = await queryOne(`${SELECT_TRX} WHERE po.id = ?`, [id]);
  if (!t) throw NotFound('Transaksi pembayaran online');
  return t;
}

// -----------------------------------------------------------------------------
// AKUN SISTEM — "kasir" untuk pembayaran yang dimulai pasien sendiri dari portal.
// Tidak bisa login (aktif = 0) & perannya tanpa izin apa pun.
// -----------------------------------------------------------------------------
const AKUN_SISTEM = 'sistem.pembayaran-online';
let akunSistemId = null;
async function getAkunSistem(conn) {
  if (akunSistemId) return akunSistemId;
  const ada = await queryOne('SELECT id FROM pengguna WHERE username = ?', [AKUN_SISTEM], conn);
  if (ada) return (akunSistemId = ada.id);
  await query(
    `INSERT IGNORE INTO peran (kode, nama, level, deskripsi, izin, is_sistem) VALUES ('SISTEM_PG', 'Sistem — Pembayaran Online', 0, 'Akun teknis pencatat pembayaran online dari portal pasien. Tanpa izin.', '[]', 1)`,
    [],
    conn,
  );
  const peran = await queryOne("SELECT id FROM peran WHERE kode = 'SISTEM_PG'", [], conn);
  // Password acak yang tidak pernah disimpan siapa pun + akun nonaktif → tidak bisa dipakai login.
  const hashPalsu = `!nologin:${crypto.randomBytes(32).toString('hex')}`;
  await query('INSERT IGNORE INTO pengguna (username, nama, password_hash, peran_id, aktif) VALUES (?, ?, ?, ?, 0)', [AKUN_SISTEM, 'Pembayaran Online (Sistem)', hashPalsu, peran.id], conn);
  const row = await queryOne('SELECT id FROM pengguna WHERE username = ?', [AKUN_SISTEM], conn);
  return (akunSistemId = row.id);
}

// -----------------------------------------------------------------------------
// OPSI (provider & metode aktif)
// -----------------------------------------------------------------------------
export async function opsi() {
  const out = [];
  for (const p of Object.values(PROVIDERS)) {
    const cfg = await getIntegrasi(p.integrasi);
    const metode = cfg.aktif ? p.metode(cfg) : [];
    if (metode.length) out.push({ provider: p.kode, nama: p.nama, mode: cfg.mode, metode, qris_maks: QRIS_MAKS });
  }
  return out;
}

function urlKembali(cfg, path) {
  const base = String(cfg.konfigurasi?.url_publik ?? '').trim().replace(/\/+$/, '');
  return /^https?:\/\/[^\s]+$/i.test(base) ? `${base}${path}` : null;
}

// -----------------------------------------------------------------------------
// BUAT TRANSAKSI
// -----------------------------------------------------------------------------
/**
 * @param {{ tagihanId:number, provider:string, metode:'QRIS'|'LINK', sumber:'KASIR'|'PORTAL', penggunaId?:number|null, pasienId?:number|null, req?:any }} p
 */
export async function buatTransaksi({ tagihanId, provider, metode, sumber, penggunaId = null, pasienId = null, req = null }) {
  const adapter = getProvider(provider);
  if (!adapter) throw BadRequest('Penyedia pembayaran tidak dikenal');
  const cfg = await requireIntegrasi(adapter.integrasi);
  if (!adapter.metode(cfg).includes(metode)) throw BadRequest(`Metode ${metode} tidak diaktifkan untuk ${adapter.nama}`);

  // Pastikan transaksi lama yang lewat masa berlaku sudah dipastikan statusnya (bisa jadi dibayar di detik terakhir).
  await rekonsiliasiKedaluwarsa({ tagihanId });

  const menit = masaBerlaku(cfg);
  const hasil = await transaction(async (conn) => {
    const t = await queryOne('SELECT * FROM tagihan WHERE id = ? FOR UPDATE', [tagihanId], conn);
    if (!t) throw NotFound('Tagihan');
    if (t.status !== 'FINAL') throw Conflict(t.status === 'TERBUKA' ? 'Tagihan belum difinalkan kasir' : `Tagihan berstatus ${t.status}`);
    // KEAMANAN: nominal SELALU dari sisa tagihan di server — tidak pernah dari klien.
    const jumlah = hitung(t).sisa;
    if (jumlah <= 0) throw Conflict('Tagihan sudah lunas');
    if (metode === 'QRIS' && jumlah > QRIS_MAKS) {
      throw BadRequest(`QRIS maksimal ${QRIS_MAKS.toLocaleString('id-ID')} rupiah per transaksi. Gunakan halaman pembayaran (VA/kartu) atau bayar di kasir.`);
    }

    const aktif = await query("SELECT * FROM pembayaran_online WHERE tagihan_id = ? AND status = 'MENUNGGU' FOR UPDATE", [tagihanId], conn);
    for (const a of aktif) {
      const masihBerlaku = toDate(a.kedaluwarsa_at) > new Date();
      if (!masihBerlaku) throw Conflict('Status transaksi online sebelumnya belum dapat dipastikan dari penyedia pembayaran. Coba lagi sebentar.');
      // Buka ulang dialog → tampilkan QR/link yang sama (bukan membuat tagihan ganda di provider).
      if (a.provider === adapter.kode && a.metode === metode && rp(a.jumlah) === jumlah && (a.qr_string || a.qr_url || a.redirect_url || a.va_nomor)) return { pakaiUlang: a.id };
      throw new AppError(409, 'PEMBAYARAN_ONLINE_AKTIF', 'Masih ada pembayaran online yang aktif untuk tagihan ini. Batalkan dulu sebelum membuat yang baru.', { transaksi_id: a.id });
    }

    const orderId = buatOrderId(tagihanId);
    const r = await query(
      `INSERT INTO pembayaran_online (provider, order_id, tagihan_id, jumlah, metode, status, kedaluwarsa_at, sumber, dibuat_oleh, pasien_id)
       VALUES (?, ?, ?, ?, ?, 'MENUNGGU', ?, ?, ?, ?)`,
      [adapter.kode, orderId, tagihanId, jumlah, metode, formatDateTime(new Date(Date.now() + menit * 60_000)), sumber, penggunaId, pasienId],
      conn,
    );
    return { id: r.insertId, orderId, jumlah, noTagihan: t.no_tagihan };
  });
  if (hasil.pakaiUlang) return getTrx(hasil.pakaiUlang);

  // Panggil provider DI LUAR transaksi DB (jangan menahan kunci tagihan selama panggilan jaringan).
  let res;
  try {
    res = await adapter.createPayment(
      cfg,
      {
        orderId: hasil.orderId,
        jumlah: hasil.jumlah,
        metode,
        menit,
        kedaluwarsa: new Date(Date.now() + menit * 60_000),
        noTagihan: hasil.noTagihan,
        deskripsi: `Tagihan ${hasil.noTagihan}`,
        returnUrl: urlKembali(cfg, sumber === 'PORTAL' ? `/portal/tagihan/${tagihanId}` : '/portal/pembayaran-selesai'),
      },
      ctxLog(penggunaId),
    );
  } catch (err) {
    await query("UPDATE pembayaran_online SET status = 'GAGAL', catatan = ? WHERE id = ? AND status = 'MENUNGGU'", [String(err.message).slice(0, 255), hasil.id]);
    throw err;
  }
  await query(
    `UPDATE pembayaran_online SET ref_provider = ?, qr_string = ?, qr_url = ?, redirect_url = ?, va_nomor = ?, va_bank = ?, status_provider = ?,
            kedaluwarsa_at = COALESCE(?, kedaluwarsa_at) WHERE id = ?`,
    [res.refProvider ?? null, res.qrString ?? null, res.qrUrl ?? null, res.redirectUrl ?? null, res.vaNomor ?? null, res.vaBank ?? null, res.statusProvider ? String(res.statusProvider).slice(0, 40) : null,
      res.kedaluwarsa ? formatDateTime(res.kedaluwarsa) : null, hasil.id],
  );
  await audit(req, {
    aksi: 'CREATE',
    entitas: 'pembayaran_online',
    entitasId: hasil.id,
    data: { tagihan_id: tagihanId, provider: adapter.kode, metode, jumlah: hasil.jumlah, order_id: hasil.orderId, sumber, pasien_id: pasienId },
  });
  kabari({ id: hasil.id, tagihan_id: tagihanId, status: 'MENUNGGU' });
  return getTrx(hasil.id);
}

// -----------------------------------------------------------------------------
// TERAPKAN STATUS (inti idempoten — dipanggil webhook, polling, sweeper)
// -----------------------------------------------------------------------------
function kabari(payload) {
  // Hanya id & status — tanpa data pasien (room kasir:all tidak ber-otorisasi per pengguna).
  emitTo('kasir:all', 'pembayaran-online:update', payload);
}

/**
 * @param {number} trxId
 * @param {{ status:string, statusProvider?:string, jumlah?:number|null, mataUang?:string, saluran?:string|null, refProvider?:string|null, refProvider2?:string|null }} h
 * @param {{ sumber:'WEBHOOK'|'POLLING'|'SWEEPER'|'BATAL', webhook?:any, req?:any }} o
 */
export async function terapkanStatus(trxId, h, { sumber, webhook = null, req = null } = {}) {
  const awal = await queryOne('SELECT tagihan_id FROM pembayaran_online WHERE id = ?', [trxId]);
  if (!awal) throw NotFound('Transaksi pembayaran online');
  const out = await transaction(async (conn) => {
    // Urutan kunci SELALU tagihan → transaksi (sama dengan buatTransaksi) → bebas deadlock.
    const tagihan = await queryOne('SELECT * FROM tagihan WHERE id = ? FOR UPDATE', [awal.tagihan_id], conn);
    const trx = await queryOne('SELECT * FROM pembayaran_online WHERE id = ? FOR UPDATE', [trxId], conn);
    await query(
      `UPDATE pembayaran_online SET dicek_at = NOW(), status_provider = COALESCE(?, status_provider), saluran = COALESCE(?, saluran),
              ref_provider = COALESCE(ref_provider, ?), ref_provider_2 = COALESCE(?, ref_provider_2)
              ${webhook ? ', webhook_terakhir = ?, webhook_terakhir_at = NOW()' : ''} WHERE id = ?`,
      [h.statusProvider ? String(h.statusProvider).slice(0, 40) : null, h.saluran ? String(h.saluran).slice(0, 40) : null, h.refProvider ?? null,
        h.refProvider2 ?? null, ...(webhook ? [JSON.stringify(bersihkan(webhook)).slice(0, 60_000)] : []), trxId],
      conn,
    );
    const d = putuskan(trx, h, tagihan ? { status: tagihan.status, sisa: hitung(tagihan).sisa } : null);

    if (d.aksi === 'CATAT') {
      const kasirId = trx.dibuat_oleh ?? (await getAkunSistem(conn));
      const ref = `${trx.provider}:${h.refProvider ?? trx.ref_provider ?? trx.order_id}`.slice(0, 60);
      const bayar = await bayarDalamTransaksi(conn, trx.tagihan_id, { metode: 'GATEWAY', jumlah: rp(trx.jumlah), referensi: ref }, kasirId);
      await query("UPDATE pembayaran_online SET status = 'DIBAYAR', pembayaran_id = ?, dibayar_at = NOW(), catatan = NULL WHERE id = ?", [bayar.pembayaran_id, trxId], conn);
      await audit(req, { aksi: 'CREATE', entitas: 'pembayaran', entitasId: bayar.pembayaran_id, data: { tagihan_id: trx.tagihan_id, metode: 'GATEWAY', jumlah: rp(trx.jumlah), provider: trx.provider, order_id: trx.order_id, via: sumber } }, conn);
      return { ...d, status: 'DIBAYAR', pembayaran_id: bayar.pembayaran_id, tagihan_id: trx.tagihan_id };
    }
    if (d.aksi === 'TINJAU') {
      await query("UPDATE pembayaran_online SET status = 'PERLU_TINJAU', catatan = ? WHERE id = ?", [d.alasan.slice(0, 255), trxId], conn);
      await audit(req, { aksi: 'UPDATE', entitas: 'pembayaran_online', entitasId: trxId, data: { status: 'PERLU_TINJAU', alasan: d.alasan, provider_status: h.statusProvider, jumlah_provider: h.jumlah, via: sumber } }, conn);
      return { ...d, status: 'PERLU_TINJAU', tagihan_id: trx.tagihan_id };
    }
    if (d.aksi === 'UBAH_STATUS') {
      await query("UPDATE pembayaran_online SET status = ? WHERE id = ? AND status = 'MENUNGGU'", [d.status, trxId], conn);
      return { ...d, tagihan_id: trx.tagihan_id };
    }
    return { ...d, status: trx.status, tagihan_id: trx.tagihan_id };
  });
  if (out.aksi !== 'ABAIKAN') {
    const payload = { id: trxId, tagihan_id: out.tagihan_id, status: out.status };
    setImmediate(() => kabari(payload));
  }
  return out;
}

/**
 * Cek status ke API provider lalu terapkan. `paksa` = abaikan pembatas jeda.
 * Transaksi yang sudah final tidak dicek ulang (kecuali DIBAYAR saat `paksa`, untuk deteksi refund).
 */
export async function cekStatus(trx, { paksa = false, sumber = 'POLLING', penggunaId = null } = {}) {
  if (trx.status !== 'MENUNGGU' && !(paksa && trx.status === 'DIBAYAR')) return trx;
  if (!paksa && trx.dicek_at && Date.now() - toDate(trx.dicek_at).getTime() < JEDA_CEK_MS) return trx;
  const adapter = getProvider(trx.provider);
  const cfg = await getIntegrasi(adapter.integrasi);
  if (!cfg.aktif) return trx;
  // Klaim jeda lebih dulu (cegah banyak polling bersamaan memukul API provider).
  if (!paksa) {
    const klaim = await query('UPDATE pembayaran_online SET dicek_at = NOW() WHERE id = ? AND (dicek_at IS NULL OR dicek_at < NOW() - INTERVAL 4 SECOND)', [trx.id]);
    if (!klaim.affectedRows) return trx;
  }
  try {
    const h = await adapter.getStatus(cfg, trx, ctxLog(penggunaId));
    await terapkanStatus(trx.id, h, { sumber });
  } catch (err) {
    if (paksa) throw err;
    console.error(`[pembayaran-online] cek status #${trx.id} gagal:`, err.message);
  }
  return getTrx(trx.id);
}

// -----------------------------------------------------------------------------
// BATAL & KEDALUWARSA
// -----------------------------------------------------------------------------
/** Batalkan transaksi yang belum dibayar. Bila ternyata sudah dibayar, pembayaran tetap dicatat. */
export async function batalkan(trxId, { req = null, penggunaId = null, alasan = 'Dibatalkan' } = {}) {
  const trx = await getTrx(trxId);
  if (trx.status !== 'MENUNGGU') throw Conflict(`Transaksi berstatus ${trx.status}, tidak bisa dibatalkan`);
  const adapter = getProvider(trx.provider);
  const cfg = await getIntegrasi(adapter.integrasi);
  let catatan = null;
  try {
    const r = await adapter.cancel(cfg, trx, ctxLog(penggunaId));
    if (!r.ok) catatan = `Pembatalan di provider gagal: ${r.pesan}`;
  } catch (err) {
    catatan = `Pembatalan di provider gagal: ${err.message}`;
  }
  // Pastikan tidak terlanjur dibayar (balapan pasien membayar tepat saat kasir membatalkan).
  try {
    const h = await adapter.getStatus(cfg, trx, ctxLog(penggunaId));
    const r = await terapkanStatus(trx.id, h, { sumber: 'BATAL', req });
    if (r.status === 'DIBAYAR' || r.status === 'PERLU_TINJAU') return getTrx(trx.id);
  } catch {
    /* status tidak bisa dicek — tetap tandai batal; webhook susulan tetap diproses (uang diterima tetap dicatat) */
  }
  await query("UPDATE pembayaran_online SET status = 'DIBATALKAN', catatan = ? WHERE id = ? AND status = 'MENUNGGU'", [catatan ?? String(alasan).slice(0, 255), trx.id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'pembayaran_online', entitasId: trx.id, data: { status: 'DIBATALKAN', alasan, catatan } });
  kabari({ id: trx.id, tagihan_id: trx.tagihan_id, status: 'DIBATALKAN' });
  return getTrx(trx.id);
}

/**
 * Pastikan transaksi MENUNGGU yang lewat masa berlakunya: cek provider dulu (mungkin dibayar
 * di detik terakhir), bila masih menunggu → hentikan di provider lalu tandai KEDALUWARSA.
 */
export async function rekonsiliasiKedaluwarsa({ tagihanId = null, batas = 20 } = {}) {
  const rows = await query(
    `SELECT * FROM pembayaran_online WHERE status = 'MENUNGGU' AND kedaluwarsa_at < NOW() ${tagihanId ? 'AND tagihan_id = ?' : ''} ORDER BY id LIMIT ?`,
    tagihanId ? [tagihanId, batas] : [batas],
  );
  for (const trx of rows) {
    try {
      const adapter = getProvider(trx.provider);
      const cfg = await getIntegrasi(adapter.integrasi);
      if (!trx.ref_provider && !trx.qr_string && !trx.redirect_url && !trx.va_nomor) {
        // Provider tidak pernah berhasil dibuat (mis. server mati di tengah) — aman ditandai kedaluwarsa.
        await query("UPDATE pembayaran_online SET status = 'KEDALUWARSA' WHERE id = ? AND status = 'MENUNGGU'", [trx.id]);
        continue;
      }
      if (!cfg.aktif) continue;
      const h = await adapter.getStatus(cfg, trx, ctxLog());
      const r = await terapkanStatus(trx.id, h, { sumber: 'SWEEPER' });
      if (r.aksi !== 'ABAIKAN' || h.status !== 'MENUNGGU') continue;
      await adapter.cancel(cfg, trx, ctxLog()).catch(() => null);
      const h2 = await adapter.getStatus(cfg, trx, ctxLog());
      const r2 = await terapkanStatus(trx.id, h2, { sumber: 'SWEEPER' });
      if (r2.aksi === 'ABAIKAN' && h2.status === 'MENUNGGU') {
        await query("UPDATE pembayaran_online SET status = 'KEDALUWARSA' WHERE id = ? AND status = 'MENUNGGU'", [trx.id]);
        kabari({ id: trx.id, tagihan_id: trx.tagihan_id, status: 'KEDALUWARSA' });
      }
    } catch (err) {
      console.error(`[pembayaran-online] rekonsiliasi #${trx.id} gagal:`, err.message);
    }
  }
  return rows.length;
}

/** Cek berkala transaksi menunggu yang lama tidak dicek (mis. webhook tidak sampai). */
async function rekonsiliasiBerkala() {
  await rekonsiliasiKedaluwarsa();
  const rows = await query(
    `SELECT * FROM pembayaran_online WHERE status = 'MENUNGGU' AND kedaluwarsa_at >= NOW()
        AND (dicek_at IS NULL OR dicek_at < NOW() - INTERVAL 2 MINUTE) ORDER BY id LIMIT 20`,
  );
  for (const trx of rows) await cekStatus(trx, { sumber: 'SWEEPER' });
}

let timer = null;
export function startWorker(intervalMs = 60_000) {
  if (timer || process.env.NODE_ENV === 'test') return;
  // Ber-kunci lintas instans & tanpa tumpang-tindih (core/pekerja.js, N2-32).
  timer = jadwalkanPekerja('pembayaran-online', intervalMs, async () => {
    try {
      await rekonsiliasiBerkala();
    } catch (e) {
      // Tabel belum ada (migrasi 180 belum dijalankan) → diam saja.
      if (e.code !== 'ER_NO_SUCH_TABLE') throw e;
    }
  });
}

// -----------------------------------------------------------------------------
// DAFTAR (monitoring kasir / rekonsiliasi)
// -----------------------------------------------------------------------------
export async function daftar(q) {
  const where = ['1=1'];
  const params = [];
  const STATUS = ['MENUNGGU', 'DIBAYAR', 'KEDALUWARSA', 'DIBATALKAN', 'GAGAL', 'PERLU_TINJAU'];
  if (q.status && STATUS.includes(String(q.status))) {
    where.push('po.status = ?');
    params.push(String(q.status));
  }
  if (q.provider && Object.hasOwn(PROVIDERS, String(q.provider))) {
    where.push('po.provider = ?');
    params.push(String(q.provider));
  }
  const tgl = typeof q.tanggal === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(q.tanggal) ? q.tanggal : null;
  if (tgl) {
    where.push('po.created_at >= ? AND po.created_at < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(tgl, tgl);
  } else if (q.status !== 'PERLU_TINJAU') {
    where.push('po.created_at >= NOW() - INTERVAL 31 DAY');
  }
  if (typeof q.tagihan_id === 'string' && /^\d+$/.test(q.tagihan_id)) {
    where.push('po.tagihan_id = ?');
    params.push(Number(q.tagihan_id));
  }
  const rows = await query(
    `SELECT po.*, b.no_kwitansi, u.nama AS dibuat_oleh_nama, t.no_tagihan,
            COALESCE(p.nama, pr.nama, r.nama_pembeli) AS pasien_nama, COALESCE(p.no_rm, pr.no_rm) AS no_rm
       FROM pembayaran_online po
       JOIN tagihan t ON t.id = po.tagihan_id
       LEFT JOIN pembayaran b ON b.id = po.pembayaran_id
       LEFT JOIN pengguna u ON u.id = po.dibuat_oleh
       LEFT JOIN kunjungan k ON k.id = t.kunjungan_id
       LEFT JOIN pasien p ON p.id = k.pasien_id
       LEFT JOIN resep r ON r.id = t.resep_id
       LEFT JOIN pasien pr ON pr.id = r.pasien_id
      WHERE ${where.join(' AND ')} ORDER BY po.id DESC LIMIT 200`,
    params,
  );
  return rows.map((t) => ({ ...publik(t, { lengkap: true }), no_tagihan: t.no_tagihan, pasien_nama: t.pasien_nama, no_rm: t.no_rm }));
}
