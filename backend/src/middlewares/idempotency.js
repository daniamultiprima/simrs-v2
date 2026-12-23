/**
 * IDEMPOTENSI — cegah transaksi dobel (mis. pembayaran tercatat 2x karena
 * kasir menekan tombol dua kali atau jaringan putus lalu dikirim ulang).
 *
 * Klien mengirim header `Idempotency-Key: <uuid>` yang sama untuk percobaan
 * ulang. Server:
 *  - permintaan pertama → diproses, responsnya disimpan 24 jam
 *  - permintaan ulang dengan kunci sama → respons yang sama dikembalikan, TIDAK diproses lagi
 *  - permintaan ulang saat yang pertama masih diproses → 409
 * Kunci terikat ke pengguna & rute (tidak bisa dipakai pengguna lain).
 * Tanpa header, endpoint tetap berjalan normal (kompatibel).
 */
import { query, queryOne } from '../db/pool.js';
import { AppError, BadRequest } from '../core/errors.js';

const KEY = /^[A-Za-z0-9_-]{8,100}$/;
let lastCleanup = 0;

export function idempotent() {
  return async (req, res, next) => {
    const key = req.get('idempotency-key');
    if (!key) return next();
    if (!KEY.test(key)) return next(BadRequest('Idempotency-Key tidak valid'));
    if (!req.user) return next(); // hanya untuk endpoint ber-login
    const rute = `${req.method} ${req.baseUrl}${req.route?.path ?? req.path}`.slice(0, 200);

    // Bersihkan kunci > 24 jam sesekali.
    if (Date.now() - lastCleanup > 3_600_000) {
      lastCleanup = Date.now();
      query('DELETE FROM idempotensi WHERE created_at < NOW() - INTERVAL 24 HOUR').catch(() => {});
    }

    try {
      await query('INSERT INTO idempotensi (pengguna_id, kunci, rute) VALUES (?, ?, ?)', [req.user.id, key, rute]);
    } catch (err) {
      if (err.code !== 'ER_DUP_ENTRY') return next(err);
      const row = await queryOne('SELECT rute, status_http, respons FROM idempotensi WHERE pengguna_id = ? AND kunci = ?', [req.user.id, key]);
      if (row?.rute !== rute) return next(BadRequest('Idempotency-Key sudah dipakai untuk permintaan lain'));
      if (row.status_http == null) return next(new AppError(409, 'DIPROSES', 'Permintaan yang sama sedang diproses. Tunggu sebentar.'));
      res.setHeader('Idempotent-Replayed', 'true');
      return res.status(row.status_http).type('application/json').send(row.respons);
    }

    // Tangkap respons untuk disimpan.
    let tercatat = false;
    // Respons yang TIDAK lewat res.json (unduhan file, 204, koneksi putus) → lepaskan
    // kunci; tanpa ini kunci "sedang diproses" tertahan 24 jam & setiap kirim ulang 409.
    res.on('close', () => {
      if (!tercatat) query('DELETE FROM idempotensi WHERE pengguna_id = ? AND kunci = ? AND status_http IS NULL', [req.user.id, key]).catch(() => {});
    });
    const origJson = res.json.bind(res);
    res.json = (body) => {
      tercatat = true;
      const status = res.statusCode;
      if (status < 200 || status >= 300) {
        // KEAMANAN: hanya respons sukses yang di-replay. Error validasi (4xx) / server (5xx)
        // tidak mengubah data → kunci dihapus agar kasir bisa memperbaiki isian lalu kirim ulang
        // dengan kunci yang sama tanpa terjebak replay error lama.
        query('DELETE FROM idempotensi WHERE pengguna_id = ? AND kunci = ?', [req.user.id, key]).catch(() => {});
      } else {
        query('UPDATE idempotensi SET status_http = ?, respons = ? WHERE pengguna_id = ? AND kunci = ?', [status, JSON.stringify(body), req.user.id, key]).catch(() => {});
      }
      return origJson(body);
    };
    next();
  };
}
