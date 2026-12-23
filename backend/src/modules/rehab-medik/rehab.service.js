/**
 * REHABILITASI MEDIK (KFR) — logika bisnis.
 *
 * Alur program:
 *   asesmen awal (dokter SpKFR) → PROGRAM AKTIF → sesi terapi (terapis) ...
 *     setiap `evaluasi_tiap_sesi` sesi → EVALUASI ULANG dokter (wajib sebelum sesi berikutnya)
 *       keputusan LANJUT/MODIFIKASI (+tambahan sesi) · SELESAI · RUJUK → program SELESAI
 *   program bisa DIHENTIKAN (alasan wajib) kapan saja.
 *
 * Status sesi: DIJADWALKAN ──selesai──▶ SELESAI (nomor sesi_ke + tagihan)
 *                   └──batal / tidak hadir──▶ BATAL / TIDAK_HADIR
 * Sesi SELESAI ditagihkan ke KUNJUNGAN tempat terapi diberikan (kunjungan RJ
 * poli KFR atau kunjungan rawat inap yang sedang berjalan) — pasien yang sama.
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { formatDate, formatDateTime, hariIso } from '../../utils/date.js';
import { addItem } from '../billing/billing.core.js';
import { getTarif } from '../master/tarif.service.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { assertKunjunganAktif } from '../kunjungan/kunjungan.helpers.js';
import { likeParam } from '../../core/http.js';

// ---- Fungsi murni (diuji di tests/rehab-medik.test.js) ----------------------------

/**
 * Progres program dari jumlah sesi selesai.
 * @returns {{ selesai:number, rencana:number, sisa:number, persen:number, sesi_berikutnya:number,
 *            sejak_evaluasi:number, evaluasi_jatuh_tempo:boolean, kuota_habis:boolean }}
 */
export function hitungProgres({ sesiSelesai = 0, rencana = 0, evaluasiTiap = 0, sesiEvaluasiTerakhir = 0 }) {
  const selesai = Math.max(0, Number(sesiSelesai) || 0);
  const ren = Math.max(0, Number(rencana) || 0);
  const tiap = Math.max(0, Number(evaluasiTiap) || 0);
  const sejak = Math.max(0, selesai - (Number(sesiEvaluasiTerakhir) || 0));
  return {
    selesai,
    rencana: ren,
    sisa: Math.max(0, ren - selesai),
    persen: ren ? Math.min(100, Math.round((selesai / ren) * 100)) : 0,
    sesi_berikutnya: selesai + 1,
    sejak_evaluasi: sejak,
    evaluasi_jatuh_tempo: tiap > 0 && sejak >= tiap,
    kuota_habis: ren > 0 && selesai >= ren,
  };
}

/**
 * Susun tanggal jadwal: `jumlah` tanggal mulai `tanggalMulai` (inklusif) pada hari ISO tertentu
 * (1 = Senin … 7 = Minggu), melewati tanggal pada `kecuali`. Maksimal 180 hari ke depan.
 */
export function susunJadwal(tanggalMulai, hari, jumlah, kecuali = []) {
  const set = new Set((hari ?? []).map(Number));
  const skip = new Set(kecuali);
  const out = [];
  if (!set.size || jumlah <= 0) return out;
  const d = new Date(`${tanggalMulai}T00:00:00`);
  for (let i = 0; i < 180 && out.length < jumlah; i++) {
    const s = formatDate(d);
    if (set.has(hariIso(d)) && !skip.has(s)) out.push(s);
    d.setDate(d.getDate() + 1);
  }
  return out;
}

/** Jika sesi baru dicatat dalam kondisi ini, apa yang menghalanginya? (null = boleh) */
export function hambatanSesi(program, progres) {
  if (program.status !== 'AKTIF') return `Program berstatus ${program.status}`;
  if (progres.evaluasi_jatuh_tempo) return `Evaluasi ulang dokter wajib dilakukan setelah ${progres.sejak_evaluasi} sesi sebelum sesi berikutnya`;
  if (progres.kuota_habis) return 'Jumlah sesi rencana sudah tercapai. Lakukan evaluasi (lanjut dengan tambahan sesi / selesai).';
  return null;
}

// ---- Query --------------------------------------------------------------------------
const parseJson = (v) => (typeof v === 'string' ? JSON.parse(v) : v ?? null);

const PROG_COLS = `pr.*, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.alamat, COALESCE(k.no_kartu, p.no_bpjs) AS no_kartu,
  k.no_registrasi, k.no_sep, u.nama AS unit_nama, pj.nama AS penjamin_nama, ${NAMA_NAKES_SQL('n')} AS dokter_nama, n.no_sip AS dokter_sip,
  i.nama AS icd10_nama,
  (SELECT COUNT(*) FROM kfr_sesi s WHERE s.program_id = pr.id AND s.status = 'SELESAI') AS sesi_selesai,
  (SELECT COALESCE(MAX(e.sesi_ke), 0) FROM kfr_evaluasi e WHERE e.program_id = pr.id) AS sesi_evaluasi_terakhir,
  (SELECT MIN(s.tanggal) FROM kfr_sesi s WHERE s.program_id = pr.id AND s.status = 'DIJADWALKAN' AND s.tanggal >= CURDATE()) AS jadwal_berikutnya`;
const PROG_FROM = `kfr_program pr
  JOIN pasien p ON p.id = pr.pasien_id
  JOIN kunjungan k ON k.id = pr.kunjungan_id
  JOIN unit u ON u.id = k.unit_id
  JOIN penjamin pj ON pj.id = k.penjamin_id
  LEFT JOIN nakes n ON n.id = pr.dokter_id
  LEFT JOIN icd10 i ON i.kode = pr.icd10_kode`;

function bentukProgram(r) {
  if (!r) return r;
  r.program_terapi = parseJson(r.program_terapi) ?? [];
  r.progres = hitungProgres({ sesiSelesai: r.sesi_selesai, rencana: r.jumlah_sesi_rencana, evaluasiTiap: r.evaluasi_tiap_sesi, sesiEvaluasiTerakhir: r.sesi_evaluasi_terakhir });
  return r;
}

/** Lengkapi nama layanan default pada item program terapi (untuk tampilan). */
async function lengkapiLayanan(rows, conn) {
  const ids = [...new Set(rows.flatMap((r) => r.program_terapi.map((t) => t.layanan_id)).filter(Boolean))];
  if (!ids.length) return rows;
  const nama = new Map((await query('SELECT id, nama FROM layanan WHERE id IN (?)', [ids], conn)).map((l) => [Number(l.id), l.nama]));
  for (const r of rows) r.program_terapi = r.program_terapi.map((t) => (t.layanan_id ? { ...t, layanan_nama: nama.get(Number(t.layanan_id)) ?? null } : t));
  return rows;
}

export async function listProgram({ status, q, unitIdsScope, page = 1, limit = 50 }) {
  const where = ['1=1'];
  const params = [];
  if (status) {
    where.push('pr.status = ?');
    params.push(status);
  }
  if (q) {
    where.push('(p.nama LIKE ? OR p.no_rm LIKE ? OR pr.no_program LIKE ?)');
    params.push(likeParam(q), likeParam(q), likeParam(q));
  }
  if (unitIdsScope?.length) {
    where.push('(k.unit_id IN (?) OR EXISTS (SELECT 1 FROM kfr_sesi s JOIN kunjungan ks ON ks.id = s.kunjungan_id WHERE s.program_id = pr.id AND ks.unit_id IN (?)))');
    params.push(unitIdsScope, unitIdsScope);
  }
  const total = (await queryOne(`SELECT COUNT(*) AS n FROM ${PROG_FROM} WHERE ${where.join(' AND ')}`, params)).n;
  const rows = await query(
    `SELECT ${PROG_COLS} FROM ${PROG_FROM} WHERE ${where.join(' AND ')} ORDER BY FIELD(pr.status,'AKTIF','SELESAI','DIHENTIKAN'), pr.tanggal_asesmen DESC LIMIT ? OFFSET ?`,
    [...params, limit, (page - 1) * limit],
  );
  return { rows: rows.map(bentukProgram), total };
}

export async function programPasien(pasienId) {
  const rows = await query(`SELECT ${PROG_COLS} FROM ${PROG_FROM} WHERE pr.pasien_id = ? ORDER BY pr.tanggal_asesmen DESC LIMIT 50`, [pasienId]);
  return lengkapiLayanan(rows.map(bentukProgram));
}

const SESI_COLS = `s.*, ${NAMA_NAKES_SQL('t')} AS terapis_nama, l.nama AS layanan_nama, ks.no_registrasi AS kunjungan_no_registrasi`;
const SESI_FROM = 'kfr_sesi s LEFT JOIN nakes t ON t.id = s.terapis_id LEFT JOIN layanan l ON l.id = s.layanan_id LEFT JOIN kunjungan ks ON ks.id = s.kunjungan_id';
const bentukSesi = (s) => ({ ...s, tindakan: parseJson(s.tindakan) ?? [] });

export async function getProgram(id, conn) {
  const r = bentukProgram(await queryOne(`SELECT ${PROG_COLS} FROM ${PROG_FROM} WHERE pr.id = ?`, [id], conn));
  if (!r) throw NotFound('Program rehabilitasi medik');
  await lengkapiLayanan([r], conn);
  r.sesi = (await query(`SELECT ${SESI_COLS} FROM ${SESI_FROM} WHERE s.program_id = ? ORDER BY s.tanggal, s.jam, s.id`, [id], conn)).map(bentukSesi);
  r.evaluasi = (
    await query(`SELECT e.*, ${NAMA_NAKES_SQL('n')} AS dokter_nama FROM kfr_evaluasi e LEFT JOIN nakes n ON n.id = e.dokter_id WHERE e.program_id = ? ORDER BY e.sesi_ke, e.id`, [id], conn)
  ).map((e) => ({ ...e, program_baru: parseJson(e.program_baru) }));
  return r;
}

/** Jadwal sesi pada satu tanggal (papan kerja terapis). */
export async function sesiHarian(tanggal, unitIdsScope = null) {
  const where = ['s.tanggal = ?'];
  const params = [tanggal];
  if (unitIdsScope?.length) {
    where.push('k.unit_id IN (?)');
    params.push(unitIdsScope);
  }
  const rows = await query(
    `SELECT ${SESI_COLS}, pr.no_program, pr.status AS program_status, pr.jumlah_sesi_rencana, p.id AS pasien_id, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir
       FROM ${SESI_FROM} JOIN kfr_program pr ON pr.id = s.program_id JOIN pasien p ON p.id = pr.pasien_id JOIN kunjungan k ON k.id = pr.kunjungan_id
      WHERE ${where.join(' AND ')} ORDER BY s.jam IS NULL, s.jam, p.nama LIMIT 300`,
    params,
  );
  return rows.map(bentukSesi);
}

// ---- Mutasi -------------------------------------------------------------------------
const PROGRAM_FIELDS = [
  'dokter_id', 'anamnesis', 'pemeriksaan_fisik', 'icd10_kode', 'diagnosis_medis', 'diagnosis_fungsi', 'keterbatasan_aktivitas', 'hambatan_partisipasi',
  'faktor_lingkungan', 'pemeriksaan_penunjang', 'tujuan_jangka_pendek', 'tujuan_jangka_panjang', 'program_terapi', 'tata_laksana_icd9',
  'frekuensi_per_minggu', 'jumlah_sesi_rencana', 'evaluasi_tiap_sesi', 'edukasi', 'perhatian', 'suspek_pak',
];
const nilai = (f, v) => (f === 'program_terapi' ? JSON.stringify(v ?? []) : f === 'suspek_pak' ? (v ? 1 : 0) : v ?? null);

async function assertIcd10(kode, conn) {
  if (!kode) return;
  const ada = await queryOne('SELECT kode FROM icd10 WHERE kode = ? AND aktif = 1', [kode], conn);
  if (!ada) throw BadRequest(`Kode ICD-10 ${kode} tidak ditemukan`);
}

export async function buatProgram(data, user) {
  return transaction(async (conn) => {
    const k = await assertKunjunganAktif(data.kunjungan_id, conn);
    await assertIcd10(data.icd10_kode, conn);
    const no = await nextDailyNo(conn, 'KFR');
    const cols = PROGRAM_FIELDS.filter((f) => data[f] !== undefined);
    const r = await query(
      `INSERT INTO kfr_program (no_program, pasien_id, kunjungan_id, tanggal_asesmen, created_by${cols.map((c) => `, ${c}`).join('')})
       VALUES (?, ?, ?, ?, ?${cols.map(() => ', ?').join('')})`,
      [no, k.pasien_id, k.id, data.tanggal_asesmen ?? formatDateTime(), user.id, ...cols.map((c) => nilai(c, data[c]))],
      conn,
    );
    if (data.dokter_id === undefined) await query('UPDATE kfr_program SET dokter_id = ? WHERE id = ?', [user.nakesId ?? k.dokter_id ?? null, r.insertId], conn);
    return r.insertId;
  });
}

export async function ubahProgram(id, data) {
  return transaction(async (conn) => {
    const pr = await queryOne('SELECT status FROM kfr_program WHERE id = ? FOR UPDATE', [id], conn);
    if (!pr) throw NotFound('Program rehabilitasi medik');
    if (pr.status !== 'AKTIF') throw Conflict(`Program sudah ${pr.status}, tidak bisa diubah`);
    await assertIcd10(data.icd10_kode, conn);
    const cols = PROGRAM_FIELDS.filter((f) => data[f] !== undefined);
    if (cols.length) await query(`UPDATE kfr_program SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...cols.map((c) => nilai(c, data[c])), id], conn);
  });
}

export async function hentikanProgram(id, alasan) {
  // Satu transaksi: program berhenti & jadwal sisanya batal bersamaan (tidak setengah jadi).
  return transaction(async (conn) => {
    const r = await query("UPDATE kfr_program SET status = 'DIHENTIKAN', alasan_berhenti = ?, selesai_at = NOW() WHERE id = ? AND status = 'AKTIF'", [alasan, id], conn);
    if (!r.affectedRows) throw Conflict('Program tidak ditemukan atau sudah tidak aktif');
    await query("UPDATE kfr_sesi SET status = 'BATAL', alasan = ? WHERE program_id = ? AND status = 'DIJADWALKAN'", [`Program dihentikan: ${alasan}`.slice(0, 255), id], conn);
  });
}

/** Buat jadwal sesi berulang (idempoten per tanggal: tanggal yang sudah punya sesi dilewati). */
export async function buatJadwal(programId, { tanggal_mulai, hari, jumlah, jam }) {
  return transaction(async (conn) => {
    const pr = await queryOne('SELECT * FROM kfr_program WHERE id = ? FOR UPDATE', [programId], conn);
    if (!pr) throw NotFound('Program rehabilitasi medik');
    if (pr.status !== 'AKTIF') throw Conflict(`Program berstatus ${pr.status}`);
    const ada = await query("SELECT DATE_FORMAT(tanggal, '%Y-%m-%d') AS t FROM kfr_sesi WHERE program_id = ? AND status IN ('DIJADWALKAN','SELESAI')", [programId], conn);
    const terpakai = (await queryOne("SELECT COUNT(*) AS n FROM kfr_sesi WHERE program_id = ? AND status IN ('DIJADWALKAN','SELESAI')", [programId], conn)).n;
    const maks = Math.max(0, pr.jumlah_sesi_rencana - terpakai);
    if (!maks) throw Conflict('Seluruh sesi rencana sudah terjadwal / selesai');
    const tanggal = susunJadwal(tanggal_mulai, hari, Math.min(jumlah, maks), ada.map((a) => a.t));
    for (const t of tanggal) await query('INSERT INTO kfr_sesi (program_id, tanggal, jam, created_by) VALUES (?, ?, ?, NULL)', [programId, t, jam ?? null], conn);
    return { dibuat: tanggal.length, tanggal, dibatasi: jumlah > maks };
  });
}

/**
 * Catat sesi SELESAI: dari jadwal (`sesiId`) atau sesi langsung tanpa jadwal (`sesiId` null).
 * Membentuk tindakan + item tagihan di kunjungan pelayanan.
 */
export async function selesaikanSesi(programId, sesiId, data, user) {
  return transaction(async (conn) => {
    const pr = await queryOne('SELECT * FROM kfr_program WHERE id = ? FOR UPDATE', [programId], conn);
    if (!pr) throw NotFound('Program rehabilitasi medik');
    const hitung = await queryOne(
      `SELECT (SELECT COUNT(*) FROM kfr_sesi WHERE program_id = ? AND status = 'SELESAI') AS selesai,
              (SELECT COALESCE(MAX(sesi_ke), 0) FROM kfr_evaluasi WHERE program_id = ?) AS evaluasi`,
      [programId, programId],
      conn,
    );
    const progres = hitungProgres({ sesiSelesai: hitung.selesai, rencana: pr.jumlah_sesi_rencana, evaluasiTiap: pr.evaluasi_tiap_sesi, sesiEvaluasiTerakhir: hitung.evaluasi });
    const hambat = hambatanSesi(pr, progres);
    if (hambat) throw Conflict(hambat);

    let sesi = null;
    if (sesiId) {
      sesi = await queryOne('SELECT * FROM kfr_sesi WHERE id = ? AND program_id = ? FOR UPDATE', [sesiId, programId], conn);
      if (!sesi) throw NotFound('Sesi terapi');
      if (sesi.status !== 'DIJADWALKAN') throw Conflict(`Sesi berstatus ${sesi.status}`);
    }

    const k = await assertKunjunganAktif(data.kunjungan_id, conn);
    if (Number(k.pasien_id) !== Number(pr.pasien_id)) throw BadRequest('Kunjungan bukan milik pasien program ini');

    // Layanan: dari input, atau layanan default item program pertama yang punya layanan_id.
    const terapi = parseJson(pr.program_terapi) ?? [];
    const layananId = data.layanan_id ?? terapi.find((t) => t.layanan_id)?.layanan_id ?? null;
    if (!layananId) throw ValidationError({ layanan_id: 'Pilih layanan/tarif sesi terapi' });
    const lay = await queryOne('SELECT id, nama, kategori FROM layanan WHERE id = ? AND aktif = 1 AND deleted_at IS NULL', [layananId], conn);
    if (!lay) throw BadRequest('Layanan tidak ditemukan / tidak aktif');
    if (!['TINDAKAN', 'KONSULTASI', 'LAINNYA'].includes(lay.kategori)) throw BadRequest('Layanan sesi terapi harus berkategori tindakan');

    const sesiKe = progres.sesi_berikutnya;
    const waktu = formatDateTime();
    const { tarif } = await getTarif(lay.id, k.kelas_id, formatDate(), conn);
    const terapisId = data.terapis_id ?? user.nakesId ?? null;
    const t = await query(
      'INSERT INTO tindakan (kunjungan_id, layanan_id, unit_id, waktu, qty, tarif, pelaksana_id, catatan, created_by) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)',
      [k.id, lay.id, k.unit_id, waktu, tarif, terapisId, `KFR ${pr.no_program} sesi ke-${sesiKe}`, user.id],
      conn,
    );
    await addItem(conn, { kunjunganId: k.id, sumber: 'TINDAKAN', refTipe: 'tindakan', refId: t.insertId, deskripsi: `${lay.nama} (sesi ke-${sesiKe})`, unitId: k.unit_id, qty: 1, harga: tarif, waktu });

    const isi = [
      sesiKe, k.id, terapisId, JSON.stringify(data.tindakan ?? []), data.durasi_menit ?? null, data.skala_nyeri ?? 'NRS', data.nyeri_sebelum ?? null,
      data.nyeri_sesudah ?? null, data.respon ?? null, data.catatan ?? null, lay.id, t.insertId,
    ];
    let id = sesiId;
    if (sesi) {
      await query(
        `UPDATE kfr_sesi SET status = 'SELESAI', selesai_at = NOW(), sesi_ke = ?, kunjungan_id = ?, terapis_id = ?, tindakan = ?, durasi_menit = ?,
                skala_nyeri = ?, nyeri_sebelum = ?, nyeri_sesudah = ?, respon = ?, catatan = ?, layanan_id = ?, tindakan_id = ? WHERE id = ?`,
        [...isi, sesiId],
        conn,
      );
    } else {
      const r = await query(
        `INSERT INTO kfr_sesi (program_id, tanggal, jam, status, selesai_at, sesi_ke, kunjungan_id, terapis_id, tindakan, durasi_menit,
                skala_nyeri, nyeri_sebelum, nyeri_sesudah, respon, catatan, layanan_id, tindakan_id, created_by)
         VALUES (?, CURDATE(), CURTIME(), 'SELESAI', NOW(), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [programId, ...isi, user.id],
        conn,
      );
      id = r.insertId;
    }
    return { id, sesi_ke: sesiKe, tarif, tindakan_id: t.insertId };
  });
}

export async function batalSesi(sesiId, status, alasan) {
  const r = await query("UPDATE kfr_sesi SET status = ?, alasan = ? WHERE id = ? AND status = 'DIJADWALKAN'", [status, alasan, sesiId]);
  if (!r.affectedRows) throw Conflict('Hanya sesi yang masih dijadwalkan yang bisa dibatalkan / ditandai tidak hadir');
}

/** Evaluasi ulang dokter. Keputusan SELESAI/RUJUK menutup program. */
export async function evaluasi(programId, data, user) {
  return transaction(async (conn) => {
    const pr = await queryOne('SELECT * FROM kfr_program WHERE id = ? FOR UPDATE', [programId], conn);
    if (!pr) throw NotFound('Program rehabilitasi medik');
    if (pr.status !== 'AKTIF') throw Conflict(`Program berstatus ${pr.status}`);
    const selesai = (await queryOne("SELECT COUNT(*) AS n FROM kfr_sesi WHERE program_id = ? AND status = 'SELESAI'", [programId], conn)).n;
    if (data.keputusan === 'MODIFIKASI' && !data.program_baru?.length) throw BadRequest('Isi program terapi baru untuk keputusan "Modifikasi"');
    const r = await query(
      `INSERT INTO kfr_evaluasi (program_id, tanggal, sesi_ke, dokter_id, hasil, capaian_tujuan, keputusan, tambahan_sesi, program_baru, catatan, created_by)
       VALUES (?, NOW(), ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [programId, selesai, data.dokter_id ?? user.nakesId ?? pr.dokter_id ?? null, data.hasil, data.capaian_tujuan, data.keputusan, data.tambahan_sesi ?? null,
        data.program_baru?.length ? JSON.stringify(data.program_baru) : null, data.catatan ?? null, user.id],
      conn,
    );
    if (data.keputusan === 'SELESAI' || data.keputusan === 'RUJUK') {
      await query("UPDATE kfr_program SET status = 'SELESAI', selesai_at = NOW() WHERE id = ?", [programId], conn);
      await query("UPDATE kfr_sesi SET status = 'BATAL', alasan = 'Program selesai setelah evaluasi' WHERE program_id = ? AND status = 'DIJADWALKAN'", [programId], conn);
    } else {
      // Tambahan sesi: rencana minimal = sesi selesai + tambahan (agar program bisa berlanjut).
      const tambah = data.tambahan_sesi ?? 0;
      const rencanaBaru = Math.max(pr.jumlah_sesi_rencana, selesai + tambah);
      await query(
        `UPDATE kfr_program SET jumlah_sesi_rencana = ?${data.keputusan === 'MODIFIKASI' ? ', program_terapi = ?' : ''} WHERE id = ?`,
        data.keputusan === 'MODIFIKASI' ? [rencanaBaru, JSON.stringify(data.program_baru), programId] : [rencanaBaru, programId],
        conn,
      );
    }
    return r.insertId;
  });
}

export async function rekap(dari, sampai) {
  const [ringkas] = await query(
    `SELECT COUNT(*) AS sesi_selesai, COUNT(DISTINCT pr.pasien_id) AS pasien, ROUND(AVG(s.durasi_menit)) AS rata_durasi,
            ROUND(AVG(s.nyeri_sebelum - s.nyeri_sesudah), 1) AS rata_penurunan_nyeri,
            SUM(s.respon = 'MEMBAIK') AS membaik, SUM(s.respon = 'MEMBURUK') AS memburuk
       FROM kfr_sesi s JOIN kfr_program pr ON pr.id = s.program_id
      WHERE s.status = 'SELESAI' AND s.tanggal BETWEEN ? AND ?`,
    [dari, sampai],
  );
  const [lain] = await query(
    `SELECT (SELECT COUNT(*) FROM kfr_program WHERE DATE(tanggal_asesmen) BETWEEN ? AND ?) AS program_baru,
            (SELECT COUNT(*) FROM kfr_sesi WHERE status = 'TIDAK_HADIR' AND tanggal BETWEEN ? AND ?) AS tidak_hadir,
            (SELECT COUNT(*) FROM kfr_evaluasi WHERE DATE(tanggal) BETWEEN ? AND ?) AS evaluasi`,
    [dari, sampai, dari, sampai, dari, sampai],
  );
  const perTerapis = await query(
    `SELECT ${NAMA_NAKES_SQL('n')} AS terapis_nama, COUNT(*) AS sesi FROM kfr_sesi s LEFT JOIN nakes n ON n.id = s.terapis_id
      WHERE s.status = 'SELESAI' AND s.tanggal BETWEEN ? AND ? GROUP BY s.terapis_id ORDER BY sesi DESC`,
    [dari, sampai],
  );
  return { ...ringkas, ...lain, per_terapis: perTerapis };
}
