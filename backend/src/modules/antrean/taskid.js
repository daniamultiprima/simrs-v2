/**
 * JEJAK WAKTU LAYANAN (TaskID antrean online BPJS & response time internal).
 *
 *   task 1  mulai tunggu admisi            task 2  mulai dilayani admisi
 *   task 3  selesai admisi / tunggu poli   task 4  mulai dilayani poli
 *   task 5  selesai poli / tunggu farmasi  task 6  mulai racik obat
 *   task 7  obat selesai / diserahkan      task 99 batal
 *
 * Aturan:
 *  - Idempoten: task yang sama untuk kunjungan (atau antrean) yang sama hanya
 *    dicatat SEKALI (pemanggilan ulang diabaikan).
 *  - Pengiriman ke BPJS dilakukan SETELAH transaksi pemanggil commit (onCommit),
 *    lewat antrean kirim di modules/bpjs/bpjs.antrean.js. Gagal kirim dicoba ulang
 *    otomatis tiap 2 menit dan tidak pernah menggagalkan pelayanan.
 */
import { query, queryOne } from '../../db/pool.js';
import { formatDateTime } from '../../utils/date.js';
import { onCommit } from '../../core/events.js';
import { kirimTask, antreanAktif } from '../bpjs/bpjs.antrean.js';

const VALID_TASKS = new Set([1, 2, 3, 4, 5, 6, 7, 99]);

/** Format DATETIME(3) MySQL dengan milidetik. */
const toSql = (d) => `${formatDateTime(d)}.${String(d.getMilliseconds()).padStart(3, '0')}`;

/**
 * @param {import('mysql2/promise').PoolConnection} conn  koneksi transaksi pemanggil
 * @param {{ kunjunganId?: number|null, antreanId?: number|null, taskId: number, waktu?: Date }} data
 */
export async function catatWaktu(conn, { kunjunganId = null, antreanId = null, taskId, waktu = new Date() }) {
  if (!VALID_TASKS.has(taskId)) throw new Error(`TaskID tidak dikenal: ${taskId}`);
  if (!kunjunganId && !antreanId) return;

  // Cek dulu agar idempoten (UNIQUE (kunjungan_id, task_id) tidak berlaku untuk NULL).
  const existing = kunjunganId
    ? await queryOne('SELECT id FROM kunjungan_waktu WHERE kunjungan_id = ? AND task_id = ?', [kunjunganId, taskId], conn)
    : await queryOne('SELECT id FROM kunjungan_waktu WHERE antrean_id = ? AND kunjungan_id IS NULL AND task_id = ?', [antreanId, taskId], conn);
  if (existing) return;

  const r = await query(
    'INSERT IGNORE INTO kunjungan_waktu (kunjungan_id, antrean_id, task_id, waktu) VALUES (?, ?, ?, ?)',
    [kunjunganId, antreanId, taskId, toSql(waktu)],
    conn,
  );
  if (!r.insertId) return;
  // Kirim ke BPJS setelah commit (jika rollback, baris tidak ada & tidak dikirim).
  onCommit(conn, () => {
    antreanAktif()
      .then((aktif) => (aktif ? kirimTask(r.insertId) : null))
      .catch((err) => console.error('[taskid] gagal kirim BPJS:', err.message));
  });
}
