/**
 * ANTREAN RS BPJS (sisi BPJS) — melaporkan antrean & TaskID ke Mobile JKN.
 *
 * Endpoint BPJS (base_url integrasi BPJS_ANTREAN):
 *   GET  /ref/poli · /ref/dokter · /ref/poli/fp · /ref/pasien/fp/identitas/{jenis}/noidentitas/{no}
 *   GET  /jadwaldokter/kodepoli/{poli}/tanggal/{tgl}       POST /jadwaldokter/updatejadwaldokter
 *   POST /antrean/add · /antrean/farmasi/add · /antrean/updatewaktu · /antrean/batal · /antrean/getlisttask
 *   GET  /dashboard/waktutunggu/tanggal/{tgl}/waktu/{rs|server}
 *   GET  /dashboard/waktutunggu/bulan/{bln}/tahun/{thn}/waktu/{rs|server}
 *   GET  /antrean/pendaftaran/tanggal/{tgl} · /kodebooking/{kode} · /aktif
 *
 * Pengiriman TaskID memakai ANTREAN KIRIM: baris kunjungan_waktu dengan
 * terkirim_bpjs = 0 dikirim berurutan; gagal → dicoba ulang tiap 2 menit
 * (maks 10 kali). Pelayanan tidak pernah menunggu BPJS.
 */
import { logIntegrasi } from '../../core/integrasi.js';
import { query, queryOne } from '../../db/pool.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { onEvent } from '../../core/events.js';
import { formatDate } from '../../utils/date.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';
import { bpjsCall, seg } from './bpjs.client.js';
import { antreanAddBody, antreanFarmasiBody, jenisResepAntrean, updateWaktuBody, waktuTaskBerurutan } from './bpjs.payload.js';

export const antreanCall = (method, path, body, penggunaId, opts = {}) => bpjsCall('BPJS_ANTREAN', { method, path, body, penggunaId, ...opts });

// ---- Pembungkus endpoint ----------------------------------------------------
export const refPoli = (uid) => antreanCall('GET', '/ref/poli', undefined, uid);
export const refDokter = (uid) => antreanCall('GET', '/ref/dokter', undefined, uid);
export const refPoliFp = (uid) => antreanCall('GET', '/ref/poli/fp', undefined, uid);
export const refPasienFp = (jenis, nomor, uid) => antreanCall('GET', `/ref/pasien/fp/identitas/${seg(jenis)}/noidentitas/${seg(nomor)}`, undefined, uid);
export const jadwalDokter = (poli, tgl, uid) => antreanCall('GET', `/jadwaldokter/kodepoli/${seg(poli)}/tanggal/${seg(tgl)}`, undefined, uid);
export const updateJadwalDokter = (payload, uid) => antreanCall('POST', '/jadwaldokter/updatejadwaldokter', payload, uid);
export const tambahAntrean = (payload, uid) => antreanCall('POST', '/antrean/add', payload, uid);
export const tambahAntreanFarmasi = (payload, uid) => antreanCall('POST', '/antrean/farmasi/add', antreanFarmasiBody(payload), uid);
export const batalAntrean = ({ kodeBooking, keterangan }, uid) => antreanCall('POST', '/antrean/batal', { kodebooking: kodeBooking, keterangan: keterangan || 'Dibatalkan oleh RS' }, uid);
export const listTask = (kodeBooking, uid) => antreanCall('POST', '/antrean/getlisttask', { kodebooking: kodeBooking }, uid);
export const dashboardTanggal = (tgl, waktu, uid) => antreanCall('GET', `/dashboard/waktutunggu/tanggal/${seg(tgl)}/waktu/${seg(waktu)}`, undefined, uid, { encrypted: false });
export const dashboardBulan = (bulan, tahun, waktu, uid) =>
  antreanCall('GET', `/dashboard/waktutunggu/bulan/${String(bulan).padStart(2, '0')}/tahun/${seg(tahun)}/waktu/${seg(waktu)}`, undefined, uid, { encrypted: false });
export const pendaftaranTanggal = (tgl, uid) => antreanCall('GET', `/antrean/pendaftaran/tanggal/${seg(tgl)}`, undefined, uid);
export const pendaftaranKodeBooking = (kode, uid) => antreanCall('GET', `/antrean/pendaftaran/kodebooking/${seg(kode)}`, undefined, uid);
export const pendaftaranAktif = (uid) => antreanCall('GET', '/antrean/pendaftaran/aktif', undefined, uid);

/** Laporkan waktu task (1–7, 99). `waktu` Date atau epoch ms. jenisResep opsional (antrean farmasi). */
export function updateWaktu({ kodeBooking, taskId, waktu, jenisResep = null }) {
  return antreanCall('POST', '/antrean/updatewaktu', updateWaktuBody({ kodeBooking, taskId, waktu, jenisResep }));
}

const benar = (v) => v === true || v === 1 || v === '1' || v === 'true';

/** RS memakai antrean farmasi Mobile JKN? (opsi di Konsol Sistem → Integrasi Antrean RS) */
export async function antreanFarmasiAktif() {
  const cfg = await getIntegrasi('BPJS_ANTREAN');
  return Boolean(cfg.aktif && benar(cfg.konfigurasi.antrean_farmasi));
}

/** Item resep (non-batal) sebuah kunjungan + nomor antrean farmasi (bila ada). */
async function resepKunjungan(kunjunganId) {
  const items = await query(
    `SELECT ri.racikan_grup, r.antrean_id, a.nomor AS nomor_antrean_farmasi
       FROM resep r JOIN resep_item ri ON ri.resep_id = r.id LEFT JOIN antrean a ON a.id = r.antrean_id
      WHERE r.kunjungan_id = ? AND r.status <> 'BATAL'`,
    [kunjunganId],
  );
  return items;
}

// =============================================================================
// ANTREAN KIRIM TASKID
// =============================================================================
const MAKS_PERCOBAAN = 10;
/** Lama klaim satu baris (detik) — lebih lama dari timeout HTTP BPJS (15 dtk). */
const KLAIM_DETIK = 60;
/** DATETIME(3) lokal 'YYYY-MM-DD HH:mm:ss.SSS' → epoch ms (TZ proses = zona RS). */
const keMs = (v) => new Date(String(v).replace(' ', 'T')).getTime();

/** Apakah bridging Antrean aktif? (dibaca dari brankas, di-cache 30 detik) */
export async function antreanAktif() {
  const cfg = await getIntegrasi('BPJS_ANTREAN');
  return cfg.aktif;
}

/**
 * Kirim satu baris kunjungan_waktu. Task harus dikirim berurutan: jika ada task
 * lebih kecil dari kode booking yang sama belum terkirim, baris ini ditunda.
 */
export async function kirimTask(rowId) {
  const row = await queryOne(
    `SELECT kw.id, kw.task_id, kw.waktu, kw.terkirim_bpjs, kw.percobaan, kw.kunjungan_id,
            COALESCE(a.kode_booking, ak.kode_booking) AS kode_booking
       FROM kunjungan_waktu kw
       LEFT JOIN antrean a  ON a.id = kw.antrean_id
       LEFT JOIN antrean ak ON ak.kunjungan_id = kw.kunjungan_id AND ak.kode_booking IS NOT NULL
      WHERE kw.id = ? LIMIT 1`,
    [rowId],
  );
  if (!row || row.terkirim_bpjs || !row.kode_booking || row.percobaan >= MAKS_PERCOBAAN) return false;
  let sebelumnyaMs = null;
  if (row.kunjungan_id && row.task_id !== 99) {
    const pending = await queryOne(
      'SELECT id FROM kunjungan_waktu WHERE kunjungan_id = ? AND task_id < ? AND terkirim_bpjs = 0 AND percobaan < ? LIMIT 1',
      [row.kunjungan_id, row.task_id, MAKS_PERCOBAAN],
    );
    if (pending) return false;
    // Waktu task besar wajib SETELAH task kecil (katalog Antrean RS). Waktu efektif task kecil
    // dihitung berantai persis seperti saat dikirim (termasuk pergeseran +1 detik), sehingga
    // task berikutnya tidak pernah lebih awal dari waktu yang benar-benar diterima BPJS.
    const prev = await query('SELECT waktu FROM kunjungan_waktu WHERE kunjungan_id = ? AND task_id < ? AND task_id <> 99 ORDER BY task_id', [row.kunjungan_id, row.task_id]);
    for (const p of prev) sebelumnyaMs = waktuTaskBerurutan(keMs(p.waktu), sebelumnyaMs);
  }
  // KLAIM baris (atomik): pekerja berkala, pengiriman setelah commit, dan tombol kirim ulang
  // bisa berjalan bersamaan (juga di beberapa instance server). Hanya satu yang berhasil
  // menandai terakhir_coba; yang lain mundur → TaskID tidak terkirim ganda.
  const klaim = await query(
    `UPDATE kunjungan_waktu SET terakhir_coba = NOW()
      WHERE id = ? AND terkirim_bpjs = 0 AND (terakhir_coba IS NULL OR terakhir_coba < DATE_SUB(NOW(), INTERVAL ${KLAIM_DETIK} SECOND))`,
    [rowId],
  );
  if (!klaim.affectedRows) return false;
  try {
    const waktu = waktuTaskBerurutan(keMs(row.waktu), sebelumnyaMs);
    // Antrean farmasi: task 5 menyertakan jenisresep, lalu RS menambahkan antrean farmasi.
    let jenisResep = null;
    let resep = [];
    if (row.task_id === 5 && row.kunjungan_id && (await antreanFarmasiAktif())) {
      resep = await resepKunjungan(row.kunjungan_id);
      jenisResep = jenisResepAntrean(resep);
    }
    const { meta } = await updateWaktu({ kodeBooking: row.kode_booking, taskId: row.task_id, waktu, jenisResep });
    await query('UPDATE kunjungan_waktu SET terkirim_bpjs = 1, respon_bpjs = ?, terakhir_coba = NOW() WHERE id = ?', [String(meta.message).slice(0, 255), rowId]);
    if (jenisResep && jenisResep !== 'Tidak ada') {
      await tambahAntreanFarmasi({ kodeBooking: row.kode_booking, jenisResep, nomorAntrean: resep.find((r) => r.nomor_antrean_farmasi)?.nomor_antrean_farmasi ?? 1 }).catch((err) =>
        logIntegrasi({ kode: 'BPJS_ANTREAN', method: 'POST', endpoint: '/antrean/farmasi/add', pesan: `Gagal tambah antrean farmasi: ${err.message}`.slice(0, 255) }),
      );
    }
    return true;
  } catch (err) {
    // BPJS menolak task yang sudah pernah dikirim → anggap terkirim. Task 99 dikirim SETELAH
    // /antrean/batal (kunjungan.batal): penolakan "sudah dibatalkan" berarti tujuan tercapai —
    // jangan diulang 10× tiap 2 menit.
    const sudah = /sudah ada|sudah pernah|exist|already/i.test(err.message) || (row.task_id === 99 && /batal/i.test(err.message));
    await query('UPDATE kunjungan_waktu SET terkirim_bpjs = ?, percobaan = percobaan + 1, terakhir_coba = NOW(), respon_bpjs = ? WHERE id = ?', [sudah ? 1 : 0, String(err.message).slice(0, 255), rowId]);
    return false;
  }
}

/**
 * Proses antrean kirim (dijalankan berkala). Hanya task 3 hari terakhir.
 * Hanya baris yang SUDAH punya kode booking (bisa dikirim): baris tanpa kode booking (mis. poli/dokter
 * belum dipetakan ke BPJS) tidak pernah dihitung sebagai percobaan, jadi dulu menumpuk di urutan
 * terdepan — bila > 200, task kunjungan baru tidak pernah terambil (kelaparan) sampai 3 hari.
 * @param {{ kunjunganId?: number }} [opt] batasi ke satu kunjungan (setelah pendaftaran dilaporkan).
 */
export async function prosesAntreanTask({ kunjunganId } = {}) {
  if (!(await antreanAktif())) return 0;
  const rows = await query(
    `SELECT kw.id FROM kunjungan_waktu kw
      WHERE kw.terkirim_bpjs = 0 AND kw.percobaan < ? AND kw.waktu >= DATE_SUB(NOW(), INTERVAL 3 DAY)
        AND (kw.terakhir_coba IS NULL OR kw.terakhir_coba < DATE_SUB(NOW(), INTERVAL 90 SECOND))
        AND (EXISTS (SELECT 1 FROM antrean a WHERE a.id = kw.antrean_id AND a.kode_booking IS NOT NULL)
             OR EXISTS (SELECT 1 FROM antrean ak WHERE ak.kunjungan_id = kw.kunjungan_id AND ak.kode_booking IS NOT NULL))
        ${kunjunganId ? 'AND kw.kunjungan_id = ?' : ''}
      ORDER BY kw.kunjungan_id, kw.task_id LIMIT 200`,
    kunjunganId ? [MAKS_PERCOBAAN, kunjunganId] : [MAKS_PERCOBAAN],
  );
  let n = 0;
  for (const r of rows) if (await kirimTask(r.id)) n++;
  return n;
}

let timer = null;
/** Jalankan pekerja berkala (dipanggil sekali saat modul dimuat). */
export function startTaskWorker() {
  if (timer || process.env.NODE_ENV === 'test') return;
  // Ber-kunci lintas instans (core/pekerja.js, N2-32) — task tidak terkirim ganda dari 2 instans.
  timer = jadwalkanPekerja('bpjs-antrean-task', 120_000, () => prosesAntreanTask());
}

// =============================================================================
// LAPORKAN PENDAFTARAN DARI RS KE ANTREAN BPJS
// (pasien JKN yang mendaftar langsung di loket, bukan via Mobile JKN)
// =============================================================================

/** Bentuk kode booking RS: tanggal + kode poli + nomor (unik per hari). */
export const kodeBookingRs = (tanggal, kodePoli, nomor, unitId) => `${tanggal.replaceAll('-', '')}${(kodePoli || 'P').slice(0, 3)}${unitId}${String(nomor).padStart(3, '0')}`.slice(0, 40);

/**
 * Laporkan kunjungan RJ (pasien JKN maupun NON JKN — BPJS meminta semua pasien poli dilaporkan)
 * ke BPJS (/antrean/add). Dipanggil setelah kunjungan dibuat.
 * Aman dipanggil berulang (cek kode_booking antrean).
 */
export async function laporkanKunjunganRj(kunjunganId) {
  if (!(await antreanAktif())) return { dilewati: 'nonaktif' };
  const k = await queryOne(
    `SELECT k.id, k.jenis, k.no_kartu, k.no_rujukan, k.cara_masuk, k.is_pasien_baru, k.dokter_id, k.unit_id,
            p.nik, p.no_hp, p.no_rm, p.no_bpjs, pj.jenis AS penjamin_jenis,
            u.kode_bpjs AS kode_poli, u.nama AS nama_poli, n.kode_bpjs AS kode_dokter, n.nama AS nama_dokter,
            a.id AS antrean_id, a.nomor, a.kode, a.kode_booking, a.sumber, a.tanggal
       FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id JOIN penjamin pj ON pj.id = k.penjamin_id
       JOIN unit u ON u.id = k.unit_id LEFT JOIN nakes n ON n.id = k.dokter_id
       LEFT JOIN antrean a ON a.kunjungan_id = k.id AND a.jenis = 'POLI'
      WHERE k.id = ? LIMIT 1`,
    [kunjunganId],
  );
  if (!k || k.jenis !== 'RJ' || !k.antrean_id) return { dilewati: 'bukan RJ' };
  // Telekonsultasi bukan antrean poli fisik (tidak ada kedatangan/TaskID loket) → tidak dilaporkan ke Antrean RS.
  if (k.cara_masuk === 'TELEKONSULTASI') return { dilewati: 'telekonsultasi' };
  if (k.kode_booking || k.sumber === 'MOBILE_JKN') return { dilewati: 'sudah ada kode booking' };
  if (!k.kode_poli || !k.kode_dokter) return { dilewati: 'mapping poli/dokter BPJS belum diisi' };

  const jadwal = await queryOne(
    `SELECT jam_mulai, jam_selesai, kuota, kuota_jkn FROM jadwal_dokter WHERE nakes_id = ? AND unit_id = ? AND hari = (WEEKDAY(?) + 1) AND aktif = 1 ORDER BY jam_mulai LIMIT 1`,
    [k.dokter_id, k.unit_id, k.tanggal],
  );
  // Pemakaian kuota per jenis pasien (JKN / non JKN) pada jadwal dokter hari itu, termasuk pasien ini.
  const terpakai = await queryOne(
    `SELECT COALESCE(SUM(pj.jenis = 'BPJS'), 0) AS jkn, COALESCE(SUM(pj.jenis <> 'BPJS' OR pj.jenis IS NULL), 0) AS non
       FROM antrean a LEFT JOIN kunjungan kk ON kk.id = a.kunjungan_id LEFT JOIN penjamin pj ON pj.id = kk.penjamin_id
      WHERE a.tanggal = ? AND a.jenis = 'POLI' AND a.unit_id = ? AND a.nakes_id = ? AND a.status <> 'BATAL'`,
    [k.tanggal, k.unit_id, k.dokter_id],
  );
  const kodeBooking = kodeBookingRs(k.tanggal, k.kode_poli, k.nomor, k.unit_id);
  const payload = antreanAddBody(k, jadwal, { jkn: Number(terpakai?.jkn ?? 0), non: Number(terpakai?.non ?? 0) }, kodeBooking);
  try {
    await tambahAntrean(payload);
  } catch (err) {
    // Kode booking RS deterministik: bila percobaan sebelumnya sebenarnya sudah diterima BPJS
    // (mis. timeout setelah tersimpan), BPJS menolak sebagai duplikat → anggap sudah terlapor
    // agar kode booking tersimpan & TaskID tetap bisa dikirim.
    if (!/sudah (ada|terdaftar|pernah)|duplika|exist|already/i.test(String(err?.message ?? ''))) return { gagal: err.message };
  }
  await query('UPDATE antrean SET kode_booking = ? WHERE id = ? AND kode_booking IS NULL', [kodeBooking, k.antrean_id]);
  return { kodeBooking };
}

/** Pasang pendengar event (dipanggil sekali). */
export function registerAntreanListeners() {
  onEvent('kunjungan.dibuat', async ({ kunjunganId, jenis }) => {
    if (jenis !== 'RJ') return;
    const r = await laporkanKunjunganRj(kunjunganId);
    // Setelah punya kode booking, task yang sudah tercatat (mis. task 3) dikirim.
    if (r.kodeBooking) await prosesAntreanTask({ kunjunganId });
  });
  onEvent('kunjungan.batal', async ({ kunjunganId }) => {
    const a = await queryOne("SELECT kode_booking FROM antrean WHERE kunjungan_id = ? AND kode_booking IS NOT NULL LIMIT 1", [kunjunganId]);
    if (a?.kode_booking && (await antreanAktif())) await batalAntrean({ kodeBooking: a.kode_booking, keterangan: 'Dibatalkan oleh RS' }).catch(() => {});
  });
  // Dokter cuti / tidak praktik pada tanggal tertentu (modul visite → kehadiran dokter).
  // BPJS updatejadwaldokter hanya mengatur jadwal MINGGUAN, bukan pembatalan per
  // tanggal, jadi booking JKN yang terdampak TIDAK dibatalkan otomatis: dicatat di
  // log integrasi agar petugas menghubungi pasien & membatalkan/menjadwalkan ulang
  // dari menu Bridging BPJS → Antrean Online (keputusan tetap di tangan manusia).
  onEvent('jadwal.berubah', async ({ nakesId, unitId, tanggal, status }) => {
    if (!['CUTI', 'TIDAK_PRAKTIK', 'DINAS_LUAR'].includes(status)) return;
    const rows = await query(
      `SELECT kode_booking FROM bpjs_booking WHERE nakes_id = ? AND tanggal_periksa = ? AND status = 'BOOKING' ${unitId ? 'AND unit_id = ?' : ''}`,
      unitId ? [nakesId, tanggal, unitId] : [nakesId, tanggal],
    );
    if (!rows.length) return;
    await logIntegrasi({
      kode: 'BPJS_ANTREAN',
      arah: 'KELUAR',
      method: 'PERINGATAN',
      endpoint: 'jadwal-dokter-berubah',
      kodeRespon: 'TINDAK_LANJUT',
      pesan: `Dokter #${nakesId} ${status} pada ${tanggal}: ${rows.length} booking Mobile JKN perlu dihubungi & dibatalkan/dijadwalkan ulang`,
      request: { nakesId, unitId, tanggal, status, kode_booking: rows.map((r) => r.kode_booking) },
    });
  });
}

export const hariIni = () => formatDate();
