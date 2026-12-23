/**
 * WORKLIST "PASIEN SAYA" (N2-30) — pasien AKTIF milik petugas lintas unit (RI, RJ, IGD).
 *
 * Sumber hubungan pasien ↔ petugas:
 *   DPJP      : kunjungan.dokter_id = nakes akun ini (RJ, IGD, RI) — juga dokter IGD pertama (dokter_pertama_id)
 *   KONSULEN  : konsul ke dokter ini yang belum dijawab, atau rawat bersama / alih rawat (belum batal)
 *   PENUGASAN : petugas menandai dirinya (PPJA, perawat pelaksana, bidan, dokter jaga, …) — tabel
 *               pasien_saya_penugasan; penandaan memeriksa hak akses kunjungan (kunjunganAkses).
 * RJ/IGD hanya kunjungan ≤ 2 hari terakhir (kunjungan lama yang lupa ditutup tidak menumpuk); RI tanpa batas.
 *
 * Tugas tertunda per pasien:
 *   cppt_verifikasi_saya    : CPPT belum diverifikasi yang menjadi tanggung jawab saya (DPJP / pemberi TBaK)
 *   cppt_belum_verifikasi   : seluruh CPPT kunjungan yang belum diverifikasi DPJP (informasi)
 *   konsul_untuk_saya       : konsul ke saya berstatus DIMINTA/DIBACA
 *   konsul_menunggu         : seluruh konsul kunjungan yang belum dijawab (informasi)
 *   kritis_belum_konfirmasi : order lab dengan nilai kritis (HH/LL) ≤ 72 jam yang belum dilaporkan/dibaca ulang
 *   tte_menunggu            : dokumen TTE kunjungan yang menunggu tanda tangan saya
 *   emar_terlambat          : dosis obat terjadwal (bukan PRN) lewat > 60 menit dalam 24 jam terakhir, belum dicatat
 *   rrt_aktif               : aktivasi RRT/Code Blue yang masih berjalan
 *   order_proses            : order penunjang yang belum selesai (informasi)
 *
 * PRIVASI: pasien rahasia disamarkan ("PASIEN RAHASIA", No. RM tersamar, tanpa diagnosis) bagi pengguna
 * tanpa izin akses.rahasia. Membuka RME tetap melewati aturan akses kunjungan (break-the-glass, log akses).
 */
import { query, queryOne } from '../../db/pool.js';
import { Conflict, NotFound } from '../../core/errors.js';
import { hasPermission } from '../../config/permissions.js';
import { isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { likeParam } from '../../core/http.js';

const STATUS_AKTIF = "('TERDAFTAR','MENUNGGU','TRIASE','DILAYANI')";
const BATAS = 300;
const TUGAS_AKSI = ['cppt_verifikasi_saya', 'konsul_untuk_saya', 'kritis_belum_konfirmasi', 'tte_menunggu', 'emar_terlambat', 'rrt_aktif'];

export const PERAN_PENUGASAN = {
  PPJA: 'Perawat penanggung jawab (PPJA)',
  PERAWAT: 'Perawat pelaksana',
  BIDAN: 'Bidan',
  DOKTER_JAGA: 'Dokter jaga',
  DPJP_TAMBAHAN: 'DPJP tambahan / rawat bersama',
  LAINNYA: 'Lainnya',
};

/** Samarkan pasien rahasia di daftar. */
export function samarkanBaris(row, user) {
  const { is_rahasia: rahasia, ...rest } = row;
  if (!Number(rahasia) || hasPermission(user?.izin, 'akses.rahasia')) return { ...rest, rahasia: false };
  return {
    ...rest,
    pasien_nama: 'PASIEN RAHASIA',
    no_rm: row.no_rm ? `${String(row.no_rm).slice(0, 2)}******` : null,
    jenis_kelamin: null,
    tanggal_lahir: null,
    diagnosa: null,
    rahasia: true,
  };
}

const kelompokkan = (rows, key = 'kunjungan_id') => new Map(rows.map((r) => [Number(r[key]), r]));

/**
 * @param {object} user req.user
 * @param {{ jenis?: 'RI'|'RJ'|'IGD', hubungan?: 'DPJP'|'KONSULEN'|'PENUGASAN', tugas?: boolean }} f
 */
export async function daftarPasienSaya(user, f = {}) {
  const nakes = user.nakesId ? Number(user.nakesId) : null;
  const sumber = [];
  const params = [];
  if (nakes && (!f.hubungan || f.hubungan === 'DPJP')) {
    // DPJP kunjungan (RJ/IGD/RI; pergantian DPJP RI memperbarui kunjungan.dokter_id) + dokter IGD yang pertama
    // memeriksa (kunjungan.dokter_pertama_id — pasien IGD sering didaftarkan tanpa DPJP). Otomatis, tanpa penandaan.
    sumber.push("SELECT k.id, 'DPJP' AS hub, NULL AS peran FROM kunjungan k WHERE k.dokter_id = ?");
    sumber.push("SELECT k.id, 'DPJP' AS hub, NULL AS peran FROM kunjungan k WHERE k.jenis = 'IGD' AND k.dokter_pertama_id = ? AND (k.dokter_id IS NULL OR k.dokter_id <> k.dokter_pertama_id)");
    params.push(nakes, nakes);
  }
  if (nakes && (!f.hubungan || f.hubungan === 'KONSULEN')) {
    // Rawat bersama / alih rawat: diminta sejak awal (jenis) ATAU direkomendasikan konsulen saat menjawab (rekomendasi).
    sumber.push(`SELECT ks.kunjungan_id AS id, 'KONSULEN' AS hub, NULL AS peran FROM konsul ks
                  WHERE ks.ke_nakes_id = ? AND ks.status <> 'BATAL'
                    AND (ks.status IN ('DIMINTA','DIBACA') OR ks.jenis IN ('RAWAT_BERSAMA','ALIH_RAWAT') OR ks.rekomendasi IN ('RAWAT_BERSAMA','ALIH_RAWAT'))`);
    params.push(nakes);
  }
  if (!f.hubungan || f.hubungan === 'PENUGASAN') {
    sumber.push("SELECT ps.kunjungan_id AS id, 'PENUGASAN' AS hub, ps.peran AS peran FROM pasien_saya_penugasan ps WHERE ps.pengguna_id = ?");
    params.push(user.id);
  }
  const kosong = { rows: [], ringkasan: { pasien: 0, ...Object.fromEntries(TUGAS_AKSI.map((t) => [t, 0])) }, terpotong: false, tanpa_nakes: !nakes };
  if (!sumber.length) return kosong;

  const where = [`k.status IN ${STATUS_AKTIF}`, "(k.jenis = 'RI' OR k.waktu_daftar >= CURDATE() - INTERVAL 2 DAY)"];
  const wp = [];
  if (f.jenis) {
    where.push('k.jenis = ?');
    wp.push(f.jenis);
  }
  const rows = await query(
    `SELECT k.id AS kunjungan_id, k.no_registrasi, k.jenis, k.status, k.waktu_daftar, k.unit_id, u.nama AS unit_nama,
            p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.is_rahasia,
            k.dokter_id, NULLIF(${NAMA_NAKES_SQL('d')}, '') AS dpjp_nama, km.nama AS kamar, tt.kode AS bed,
            GROUP_CONCAT(DISTINCT s.hub ORDER BY s.hub) AS hubungan, GROUP_CONCAT(DISTINCT s.peran) AS peran_penugasan,
            (SELECT CONCAT(dg.icd10_kode, ' ', COALESCE(i.nama, '')) FROM diagnosa dg LEFT JOIN icd10 i ON i.kode = dg.icd10_kode
              WHERE dg.kunjungan_id = k.id ORDER BY dg.tipe = 'PRIMER' DESC, dg.id LIMIT 1) AS diagnosa
       FROM (${sumber.join(' UNION ALL ')}) s
       JOIN kunjungan k ON k.id = s.id
       JOIN pasien p ON p.id = k.pasien_id
       JOIN unit u ON u.id = k.unit_id
       LEFT JOIN nakes d ON d.id = k.dokter_id
       LEFT JOIN tempat_tidur tt ON tt.id = k.tempat_tidur_id
       LEFT JOIN kamar km ON km.id = tt.kamar_id
      WHERE ${where.join(' AND ')}
      GROUP BY k.id
      ORDER BY k.waktu_daftar DESC
      LIMIT ${BATAS + 1}`,
    [...params, ...wp],
  );
  const terpotong = rows.length > BATAS;
  const daftar = rows.slice(0, BATAS);
  if (!daftar.length) return { ...kosong, tanpa_nakes: !nakes };
  const ids = daftar.map((r) => Number(r.kunjungan_id));

  const [cppt, konsul, kritis, tte, emar, rrt, order] = await Promise.all([
    query(
      `SELECT c.kunjungan_id, COUNT(*) AS semua, SUM(k.dokter_id <=> ? OR c.tbak_pemberi_id <=> ?) AS saya
         FROM cppt c JOIN kunjungan k ON k.id = c.kunjungan_id
        WHERE c.kunjungan_id IN (?) AND c.is_verified = 0 AND c.deleted_at IS NULL GROUP BY c.kunjungan_id`,
      [nakes ?? -1, nakes ?? -1, ids],
    ),
    query(
      `SELECT kunjungan_id, COUNT(*) AS semua, SUM(ke_nakes_id <=> ?) AS saya FROM konsul
        WHERE kunjungan_id IN (?) AND status IN ('DIMINTA','DIBACA') GROUP BY kunjungan_id`,
      [nakes ?? -1, ids],
    ),
    query(
      `SELECT o.kunjungan_id, COUNT(*) AS n FROM order_penunjang o
        WHERE o.kunjungan_id IN (?) AND o.jenis = 'LAB' AND o.status <> 'BATAL' AND o.waktu_order >= NOW() - INTERVAL 72 HOUR
          AND (o.kritis_lapor_at IS NULL OR o.kritis_baca_ulang = 0)
          AND EXISTS (SELECT 1 FROM order_penunjang_item oi JOIN hasil_lab h ON h.order_item_id = oi.id WHERE oi.order_id = o.id AND h.flag IN ('HH','LL'))
        GROUP BY o.kunjungan_id`,
      [ids],
    ),
    query("SELECT kunjungan_id, COUNT(*) AS n FROM tte_dokumen WHERE kunjungan_id IN (?) AND status = 'MENUNGGU' AND penandatangan_id = ? GROUP BY kunjungan_id", [ids, user.id]),
    query(
      `SELECT kunjungan_id, COUNT(*) AS n FROM emar
        WHERE kunjungan_id IN (?) AND status = 'DIJADWALKAN' AND is_prn = 0
          AND waktu_jadwal < NOW() - INTERVAL 60 MINUTE AND waktu_jadwal >= NOW() - INTERVAL 24 HOUR GROUP BY kunjungan_id`,
      [ids],
    ),
    query("SELECT kunjungan_id, COUNT(*) AS n FROM rrt_aktivasi WHERE kunjungan_id IN (?) AND status IN ('AKTIF','DITERIMA','TIBA') GROUP BY kunjungan_id", [ids]),
    query("SELECT kunjungan_id, COUNT(*) AS n FROM order_penunjang WHERE kunjungan_id IN (?) AND status NOT IN ('SELESAI','BATAL') GROUP BY kunjungan_id", [ids]),
  ]);
  const m = { cppt: kelompokkan(cppt), konsul: kelompokkan(konsul), kritis: kelompokkan(kritis), tte: kelompokkan(tte), emar: kelompokkan(emar), rrt: kelompokkan(rrt), order: kelompokkan(order) };
  const n = (v) => Number(v ?? 0);

  let hasil = daftar.map((r) => {
    const id = Number(r.kunjungan_id);
    const tugas = {
      cppt_verifikasi_saya: n(m.cppt.get(id)?.saya),
      cppt_belum_verifikasi: n(m.cppt.get(id)?.semua),
      konsul_untuk_saya: n(m.konsul.get(id)?.saya),
      konsul_menunggu: n(m.konsul.get(id)?.semua),
      kritis_belum_konfirmasi: n(m.kritis.get(id)?.n),
      tte_menunggu: n(m.tte.get(id)?.n),
      emar_terlambat: n(m.emar.get(id)?.n),
      rrt_aktif: n(m.rrt.get(id)?.n),
      order_proses: n(m.order.get(id)?.n),
    };
    const total = TUGAS_AKSI.reduce((a, k) => a + tugas[k], 0);
    return samarkanBaris(
      {
        ...r,
        kunjungan_id: id,
        hubungan: String(r.hubungan ?? '').split(',').filter(Boolean),
        peran_penugasan: r.peran_penugasan ? String(r.peran_penugasan).split(',').filter(Boolean) : [],
        tugas,
        tugas_total: total,
      },
      user,
    );
  });
  if (f.tugas) hasil = hasil.filter((r) => r.tugas_total > 0);
  const urutJenis = { RI: 0, IGD: 1, RJ: 2 };
  hasil.sort((a, b) => b.tugas_total - a.tugas_total || (urutJenis[a.jenis] ?? 9) - (urutJenis[b.jenis] ?? 9) || String(b.waktu_daftar).localeCompare(String(a.waktu_daftar)));
  const ringkasan = { pasien: hasil.length, ...Object.fromEntries(TUGAS_AKSI.map((t) => [t, hasil.reduce((a, r) => a + r.tugas[t], 0)])) };
  return { rows: hasil, ringkasan, terpotong, tanpa_nakes: !nakes };
}

/**
 * Cari kunjungan aktif untuk ditandai sebagai "pasien saya" (pembatasan unit & pasien rahasia dihormati).
 * @param {object} user
 * @param {string} q nama / No. RM / No. registrasi (≥ 2 karakter)
 */
export async function cariKunjunganAktif(user, q) {
  const where = [`k.status IN ${STATUS_AKTIF}`, "(k.jenis = 'RI' OR k.waktu_daftar >= CURDATE() - INTERVAL 2 DAY)", '(p.nama LIKE ? OR p.no_rm LIKE ? OR k.no_registrasi LIKE ?)'];
  const like = likeParam(q);
  const params = [like, like, like];
  if (isUnitRestricted(user)) {
    where.push('k.unit_id IN (?)');
    params.push(user.unitIds.map(Number));
  }
  // Pasien rahasia tidak muncul di pencarian bagi yang tidak berizin (penandaan tetap lewat RME + break-the-glass).
  if (!hasPermission(user.izin, 'akses.rahasia')) where.push('p.is_rahasia = 0');
  return query(
    `SELECT k.id AS kunjungan_id, k.no_registrasi, k.jenis, u.nama AS unit_nama, p.no_rm, p.nama AS pasien_nama,
            km.nama AS kamar, tt.kode AS bed,
            EXISTS (SELECT 1 FROM pasien_saya_penugasan ps WHERE ps.kunjungan_id = k.id AND ps.pengguna_id = ?) AS sudah
       FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id
       LEFT JOIN tempat_tidur tt ON tt.id = k.tempat_tidur_id LEFT JOIN kamar km ON km.id = tt.kamar_id
      WHERE ${where.join(' AND ')} ORDER BY k.waktu_daftar DESC LIMIT 20`,
    [user.id, ...params],
  );
}

/** Tandai diri sebagai petugas pasien (setelah kunjunganAkses di rute). */
export async function tambahPenugasan(user, k, { peran, catatan }) {
  if (!['TERDAFTAR', 'MENUNGGU', 'TRIASE', 'DILAYANI'].includes(k.status)) throw Conflict('Kunjungan sudah selesai / batal');
  const ada = await queryOne('SELECT id FROM pasien_saya_penugasan WHERE kunjungan_id = ? AND pengguna_id = ?', [k.id, user.id]);
  if (ada) throw Conflict('Pasien ini sudah ada di daftar "Pasien saya" Anda');
  const r = await query('INSERT INTO pasien_saya_penugasan (kunjungan_id, pengguna_id, peran, catatan) VALUES (?, ?, ?, ?)', [k.id, user.id, peran, catatan ?? null]);
  return { id: r.insertId, kunjungan_id: k.id, peran };
}

/** Lepas penugasan milik sendiri. */
export async function hapusPenugasan(user, id) {
  const row = await queryOne('SELECT id, kunjungan_id, peran FROM pasien_saya_penugasan WHERE id = ? AND pengguna_id = ?', [id, user.id]);
  if (!row) throw NotFound('Penugasan');
  await query('DELETE FROM pasien_saya_penugasan WHERE id = ?', [id]);
  return row;
}

/** Penugasan saya (untuk tombol "lepas" di daftar). */
export function penugasanSaya(user) {
  return query('SELECT id, kunjungan_id, peran, catatan, created_at FROM pasien_saya_penugasan WHERE pengguna_id = ? ORDER BY id DESC LIMIT 500', [user.id]);
}
