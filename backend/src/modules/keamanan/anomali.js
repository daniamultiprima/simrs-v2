/**
 * DETEKSI ANOMALI AKSES DATA SENSITIF (rekam medis).
 *
 * Dasar: SATUSEHAT Security Self-Assessment (Vendor) — "Melakukan pencatatan dan monitoring akses
 * terhadap data sensitif untuk mendeteksi anomali atau akses tidak sah" (akses massal, data
 * scraping, penyalahgunaan hak akses); ISO/IEC 27001:2022 A.8.16 (monitoring activities).
 *
 * Sumber data (sudah dicatat sistem):
 *   akses_rm_log   setiap baca/tulis/cetak rekam medis (BACA ganda dalam 5 menit di-dedup oleh
 *                  catatAksesRm — jumlah PASIEN BERBEDA tidak terpengaruh)
 *   akses_darurat  akses darurat / break-the-glass
 *
 * Aturan (ambang diatur di Konsol Super Admin → Keamanan; nilai bawaan di password-policy.js):
 *   VOLUME_AKSES_RM  1 akun membuka RM ≥ anomali_pasien_per_jam pasien BERBEDA dalam 60 menit
 *   CETAK_MASSAL     1 akun mencetak RM ≥ anomali_cetak_per_jam pasien berbeda dalam 60 menit
 *   BTG_BERULANG     1 akun memakai akses darurat ≥ anomali_btg_per_hari kali dalam 24 jam
 * Tingkat KRITIS bila nilai ≥ 3 × ambang, selain itu PERINGATAN.
 *
 * Satu temuan per (jenis, akun) per jendela: selama masih dalam jendela yang sama nilainya
 * diperbarui (bukan baris baru). Temuan BARU / NAIK ke KRITIS →
 *   - securityLog('AKSES_ANOMALI') → diteruskan ke SIEM (modules/keamanan/siem.js),
 *   - notifikasi lonceng ke pemegang izin keamanan.akses_log + Super Admin/Admin RS (kecuali akun
 *     yang bersangkutan), realtime ke room unit:KEAMANAN.
 * Ditinjau di Keamanan & Audit → Anomali akses (WAJAR / TINDAK_LANJUT + catatan).
 * Pekerja ber-kunci `keamanan-anomali` tiap 5 menit (satu instans).
 */
import { query, queryOne } from '../../db/pool.js';
import { securityLog } from '../../middlewares/request-context.js';
import { emitTo } from '../../realtime/socket.js';
import { getKebijakan } from '../auth/password-policy.js';
import { kabariStaf } from '../notif-staf/notif-staf.service.js';

export const ATURAN = {
  VOLUME_AKSES_RM: { jendelaMenit: 60, ambangKunci: 'anomali_pasien_per_jam', label: 'Akses rekam medis massal', satuan: 'pasien berbeda dibuka' },
  CETAK_MASSAL: { jendelaMenit: 60, ambangKunci: 'anomali_cetak_per_jam', label: 'Cetak rekam medis massal', satuan: 'pasien berbeda dicetak' },
  BTG_BERULANG: { jendelaMenit: 1440, ambangKunci: 'anomali_btg_per_hari', label: 'Akses darurat berulang', satuan: 'akses darurat' },
};
export const JENIS = Object.keys(ATURAN);

/** Tingkat temuan (fungsi murni). */
export const tingkatAnomali = (nilai, ambang) => (Number(nilai) >= Number(ambang) * 3 ? 'KRITIS' : 'PERINGATAN');

/**
 * Saring hasil agregasi menjadi kandidat temuan (fungsi MURNI — diuji tanpa DB).
 * @param {keyof typeof ATURAN} jenis
 * @param {Array<{ pengguna_id: number|string, nilai: number|string, mulai: any, selesai: any, ip?: string|null }>} baris
 * @param {number} ambang
 */
export function susunKandidat(jenis, baris, ambang) {
  const a = Number(ambang);
  if (!ATURAN[jenis] || !Number.isFinite(a) || a < 1) return [];
  return baris
    .filter((r) => Number(r.nilai) >= a)
    .map((r) => ({
      jenis,
      pengguna_id: Number(r.pengguna_id),
      nilai: Number(r.nilai),
      ambang: a,
      jendela_menit: ATURAN[jenis].jendelaMenit,
      mulai: r.mulai,
      selesai: r.selesai,
      ip: r.ip ? String(r.ip).slice(0, 45) : null,
      tingkat: tingkatAnomali(r.nilai, a),
    }));
}

// ip terakhir dalam jendela: GROUP_CONCAT terurut menurun lalu ambil elemen pertama.
const IP_TERAKHIR = "SUBSTRING_INDEX(GROUP_CONCAT(COALESCE(ip, '') ORDER BY id DESC SEPARATOR ','), ',', 1)";

/** Agregasi per akun dalam jendela; hanya akun yang mencapai ambang. */
async function ukur(jenis, ambang) {
  const { jendelaMenit } = ATURAN[jenis];
  if (jenis === 'BTG_BERULANG') {
    return query(
      `SELECT pengguna_id, COUNT(*) AS nilai, MIN(created_at) AS mulai, MAX(created_at) AS selesai, ${IP_TERAKHIR} AS ip
         FROM akses_darurat WHERE created_at >= NOW() - INTERVAL ? MINUTE
        GROUP BY pengguna_id HAVING nilai >= ?`,
      [jendelaMenit, ambang],
    );
  }
  const filterAksi = jenis === 'CETAK_MASSAL' ? "AND aksi = 'CETAK'" : '';
  return query(
    `SELECT pengguna_id, COUNT(DISTINCT pasien_id) AS nilai, MIN(created_at) AS mulai, MAX(created_at) AS selesai, ${IP_TERAKHIR} AS ip
       FROM akses_rm_log WHERE created_at >= NOW() - INTERVAL ? MINUTE ${filterAksi}
      GROUP BY pengguna_id HAVING nilai >= ?`,
    [jendelaMenit, ambang],
  );
}

async function kabari(temuan, jenisKabar) {
  const a = ATURAN[temuan.jenis];
  const u = await queryOne('SELECT nama, username FROM pengguna WHERE id = ?', [temuan.pengguna_id]).catch(() => null);
  const siapa = u ? `${u.nama} (@${u.username})` : `pengguna #${temuan.pengguna_id}`;
  const jam = a.jendelaMenit >= 120 && a.jendelaMenit % 60 === 0 ? `${a.jendelaMenit / 60} jam` : `${a.jendelaMenit} menit`;
  securityLog('AKSES_ANOMALI', null, {
    pengguna_id: temuan.pengguna_id,
    username: u?.username ?? null,
    aksi: temuan.jenis,
    code: temuan.tingkat,
    target: String(temuan.nilai),
    entitas: 'keamanan_anomali',
    entitas_id: temuan.id,
    ip: temuan.ip ?? null,
  });
  emitTo('unit:KEAMANAN', 'anomali:baru', { id: temuan.id, jenis: temuan.jenis, tingkat: temuan.tingkat, pengguna: siapa });
  kabariStaf({
    jenis: 'ANOMALI_AKSES',
    tingkat: temuan.tingkat === 'KRITIS' ? 'KRITIS' : 'PENTING',
    judul: `${jenisKabar === 'NAIK' ? 'Naik ke KRITIS — ' : ''}${a.label}: ${siapa}`,
    pesan: `${temuan.nilai} ${a.satuan} dalam ${jam} terakhir (ambang ${temuan.ambang}). Tinjau di Keamanan & Audit → Anomali akses.`,
    tautan: '/keamanan?tab=anomali',
    izin: ['keamanan.akses_log'],
    termasukPengelola: true,
    kecualiPenggunaId: temuan.pengguna_id,
    entitas: 'keamanan_anomali',
    entitasId: temuan.id,
    kunci: `anomali:${temuan.id}:${temuan.tingkat}`,
  });
}

/** Simpan / perbarui satu kandidat. @returns {Promise<'BARU'|'NAIK'|'SAMA'>} */
async function simpan(k) {
  const ada = await queryOne(
    `SELECT id, tingkat, status FROM keamanan_anomali
      WHERE jenis = ? AND pengguna_id = ? AND created_at >= NOW() - INTERVAL ? MINUTE ORDER BY id DESC LIMIT 1`,
    [k.jenis, k.pengguna_id, k.jendela_menit],
  );
  if (ada) {
    const naik = ada.tingkat === 'PERINGATAN' && k.tingkat === 'KRITIS';
    await query(
      `UPDATE keamanan_anomali SET nilai = GREATEST(nilai, ?), tingkat = IF(tingkat = 'KRITIS', 'KRITIS', ?), selesai = GREATEST(selesai, ?),
              ip_terakhir = COALESCE(?, ip_terakhir) WHERE id = ?`,
      [k.nilai, k.tingkat, k.selesai, k.ip || null, ada.id],
    );
    // Naik ke KRITIS setelah ditinjau → buka kembali agar ditinjau ulang (tinjauan lama tetap ada di audit_log).
    if (naik && ada.status === 'DITINJAU') await query(
      "UPDATE keamanan_anomali SET status = 'BARU', hasil_tinjau = NULL, catatan_tinjau = NULL, ditinjau_oleh = NULL, ditinjau_at = NULL WHERE id = ?",
      [ada.id],
    );
    if (naik) await kabari({ ...k, id: ada.id }, 'NAIK');
    return naik ? 'NAIK' : 'SAMA';
  }
  const r = await query(
    `INSERT INTO keamanan_anomali (jenis, tingkat, pengguna_id, nilai, ambang, jendela_menit, mulai, selesai, ip_terakhir)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [k.jenis, k.tingkat, k.pengguna_id, k.nilai, k.ambang, k.jendela_menit, k.mulai, k.selesai, k.ip || null],
  );
  await kabari({ ...k, id: r.insertId }, 'BARU');
  return 'BARU';
}

/**
 * Jalankan seluruh aturan sekali. Dipanggil pekerja `keamanan-anomali` (dan uji).
 * @returns {Promise<{ dilewati?: boolean, baru: number, naik: number, diperiksa: number }>}
 */
export async function deteksiAnomali() {
  const kebijakan = await getKebijakan();
  if (!kebijakan.anomali_aktif) return { dilewati: true, baru: 0, naik: 0, diperiksa: 0 };
  let baru = 0;
  let naik = 0;
  let diperiksa = 0;
  for (const jenis of JENIS) {
    const ambang = Number(kebijakan[ATURAN[jenis].ambangKunci]);
    const kandidat = susunKandidat(jenis, await ukur(jenis, ambang), ambang);
    diperiksa += 1;
    for (const k of kandidat) {
      const h = await simpan(k);
      if (h === 'BARU') baru += 1;
      else if (h === 'NAIK') naik += 1;
    }
  }
  return { baru, naik, diperiksa };
}

/** Status deteksi untuk asesmen keamanan (cek otomatis) & ringkasan. */
export async function statusDeteksi() {
  const kebijakan = await getKebijakan();
  const [r] = await query(
    `SELECT SUM(status = 'BARU') AS belum, SUM(status = 'BARU' AND created_at < NOW() - INTERVAL 7 DAY) AS belum_lama,
            SUM(created_at >= NOW() - INTERVAL 30 DAY) AS bulan_ini
       FROM keamanan_anomali`,
  );
  return {
    aktif: Boolean(kebijakan.anomali_aktif),
    ambang: {
      pasien_per_jam: Number(kebijakan.anomali_pasien_per_jam),
      cetak_per_jam: Number(kebijakan.anomali_cetak_per_jam),
      btg_per_hari: Number(kebijakan.anomali_btg_per_hari),
    },
    belum_ditinjau: Number(r?.belum ?? 0),
    belum_ditinjau_lebih_7_hari: Number(r?.belum_lama ?? 0),
    temuan_30_hari: Number(r?.bulan_ini ?? 0),
  };
}
