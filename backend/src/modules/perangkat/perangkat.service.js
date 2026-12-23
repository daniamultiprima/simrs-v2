/**
 * GATEWAY PERANGKAT MEDIS — penerimaan IHE PCD-01 → ANTRIAN VALIDASI perawat → flowsheet ICU (N3-13).
 *
 * Alur:
 *   1. Pesan ORU^R01 PCD-01 tiba di pendengar MLLP Gateway HL7 (modules/hl7) → penangan terdaftar
 *      (daftarkanPenanganHl7) memanggil terimaPcd().
 *   2. Metrik dikelompokkan per perangkat (OBX-18). Perangkat harus terdaftar & aktif; lokasi = bed
 *      tetap perangkat, atau PV1-3 (kode kamar^kode bed) untuk perangkat bergerak. Bed harus ditempati
 *      kunjungan aktif. PID-3 (bila dikirim) dibandingkan dengan No. RM pasien di bed: beda → antrian
 *      ditandai identitas TIDAK cocok dan tidak dapat disetujui.
 *   3. Nilai dipetakan (perangkat_peta_mdc) & dikonversi satuannya, lalu DIGABUNG ke satu baris antrian
 *      per pasien per slot waktu (bawaan 60 menit): data terbaru menimpa nilai parameter yang sama.
 *      Slot yang sudah divalidasi/ditolak tidak diubah lagi.
 *   4. Perawat menyetujui (boleh mengoreksi) → simpanObservasiIcu() modul ICU (tanda_vital + NEWS2 +
 *      icu_observasi) & titrasi infus untuk laju pompa yang dipetakan; atau menolak (artefak, sensor
 *      lepas). Antrian MENUNGGU lewat batas jam → KEDALUWARSA (tidak pernah menjadi RME).
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { emitTo } from '../../realtime/socket.js';
import { formatDateTime } from '../../utils/date.js';
import { isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import { hasPermission } from '../../config/permissions.js';
import { observasiSchema, simpanObservasiIcu, titrasiInfusIcu } from '../icu/module.js';
import { PARAMETER, PARAMETER_OBSERVASI, awalSlot, bacaPcd01, petakanMetrik } from './pcd.js';
import { cfgPerangkat } from './konfigurasi.js';

const galatAck = (kode, pesan) => Object.assign(new Error(pesan), { kodeAck: kode });
const parseJson = (v, bawaan) => (v == null ? bawaan : typeof v === 'string' ? JSON.parse(v) : v);
const toleransiMasaDepanMs = 10 * 60_000;

/** Peta MDC aktif (cache 30 detik). */
let cachePeta = { exp: 0, rows: [] };
export async function petaAktif() {
  if (cachePeta.exp > Date.now()) return cachePeta.rows;
  const rows = await query('SELECT kode_mdc, ref_id, parameter, prioritas FROM perangkat_peta_mdc WHERE aktif = 1');
  cachePeta = { exp: Date.now() + 30_000, rows };
  return rows;
}
export const resetCachePeta = () => {
  cachePeta = { exp: 0, rows: [] };
};

/** Periksa nilai terhadap batas skema flowsheet ICU → daftar peringatan per parameter. */
export function cekBatas(nilaiParam) {
  const obj = Object.fromEntries(Object.entries(nilaiParam).map(([k, v]) => [k, v.nilai]));
  const hasil = observasiSchema.safeParse(obj);
  if (hasil.success) return [];
  return hasil.error.issues.map((i) => `${PARAMETER[i.path[0]]?.label ?? i.path[0]}: ${i.message}`);
}

/** Cari bed dari lokasi PV1-3 (kode kamar + kode bed; point of care = kode unit bila diisi). */
async function bedDariLokasi(lokasi, conn) {
  if (!lokasi.kamar || !lokasi.bed) return null;
  return queryOne(
    `SELECT tt.id FROM tempat_tidur tt JOIN kamar km ON km.id = tt.kamar_id JOIN unit u ON u.id = km.unit_id
      WHERE km.kode = ? AND tt.kode = ? AND tt.aktif = 1 ${lokasi.poc ? 'AND u.kode = ?' : ''} LIMIT 1`,
    lokasi.poc ? [lokasi.kamar, lokasi.bed, lokasi.poc] : [lokasi.kamar, lokasi.bed],
    conn,
  );
}

/**
 * Proses satu pesan PCD-01 (dipanggil penangan Gateway HL7).
 * @returns {Promise<{ jumlah:number, pesan:string }>}
 */
export async function terimaPcd(msg, { hl7PesanId = null } = {}) {
  const cfg = await cfgPerangkat();
  if (!cfg.aktif) throw galatAck('AR', 'Integrasi perangkat medis (IHE PCD-01) nonaktif di SIMRS');
  const pcd = bacaPcd01(msg);
  if (!pcd.metrik.length) throw galatAck('AE', 'Tidak ada metrik numerik (OBX NM) yang dapat dibaca');
  if (cfg.wajibPid && !pcd.rm) throw galatAck('AE', 'PID-3 (No. RM) wajib diisi — perangkat belum diasosiasikan ke pasien');
  const peta = await petaAktif();

  const perPerangkat = new Map();
  for (const m of pcd.metrik) {
    const k = m.perangkat ?? '';
    if (!perPerangkat.has(k)) perPerangkat.set(k, []);
    perPerangkat.get(k).push(m);
  }

  const galat = [];
  const tersentuh = new Set();
  let diabaikan = 0;
  let jumlah = 0;
  const kini = Date.now();
  for (const [kodePerangkat, metrik] of perPerangkat) {
    if (!kodePerangkat) {
      galat.push('Identitas perangkat (OBX-18) tidak ada');
      continue;
    }
    const alat = await queryOne('SELECT * FROM perangkat_medis WHERE kode = ? AND deleted_at IS NULL', [kodePerangkat.slice(0, 64)]);
    if (!alat || !alat.aktif) {
      galat.push(`Perangkat ${kodePerangkat} tidak terdaftar/nonaktif`);
      continue;
    }
    const petaHasil = petakanMetrik(metrik, peta);
    if (!Object.keys(petaHasil.nilai).length && !petaHasil.pompa.length) {
      galat.push(`Perangkat ${kodePerangkat}: tidak ada kode MDC yang dipetakan (${petaHasil.tidakDipetakan.slice(0, 5).join(', ')})`);
      continue;
    }
    const waktu = metrik.map((m) => m.waktu).filter(Boolean).sort().at(-1) ?? formatDateTime();
    const waktuMs = new Date(waktu.replace(' ', 'T')).getTime();
    if (waktuMs > kini + toleransiMasaDepanMs) {
      galat.push(`Perangkat ${kodePerangkat}: waktu pengamatan ${waktu} di masa depan (periksa jam perangkat)`);
      continue;
    }
    if (kini - waktuMs > cfg.kedaluwarsaJam * 3_600_000) {
      galat.push(`Perangkat ${kodePerangkat}: data ${waktu} lebih lama dari batas ${cfg.kedaluwarsaJam} jam`);
      continue;
    }

    const hasil = await transaction(async (conn) => {
      const bedId = alat.tempat_tidur_id ?? (await bedDariLokasi(pcd.lokasi, conn))?.id ?? null;
      if (!bedId) return { galat: `Perangkat ${kodePerangkat}: lokasi bed tidak diketahui (atur bed tetap di master atau kirim PV1-3)` };
      const bed = await queryOne(
        `SELECT tt.id, tt.kunjungan_id, km.unit_id, k.status AS k_status, k.pasien_id, p.no_rm
           FROM tempat_tidur tt JOIN kamar km ON km.id = tt.kamar_id
           LEFT JOIN kunjungan k ON k.id = tt.kunjungan_id LEFT JOIN pasien p ON p.id = k.pasien_id
          WHERE tt.id = ?`,
        [bedId],
        conn,
      );
      if (!bed?.kunjungan_id || ['SELESAI', 'BATAL'].includes(bed.k_status)) return { galat: `Perangkat ${kodePerangkat}: bed tidak ditempati pasien aktif` };
      const identitas = pcd.rm == null ? null : String(pcd.rm) === String(bed.no_rm) ? 1 : 0;
      const slot = awalSlot(waktu, cfg.slotMenit);
      const nilaiBaru = Object.fromEntries(
        Object.entries(petaHasil.nilai).map(([p, v]) => [p, { nilai: v.nilai, satuan: v.satuan, kode_mdc: v.kode_mdc, ref_id: v.ref_id, waktu: v.waktu ?? waktu, perangkat_id: alat.id, perangkat_kode: alat.kode }]),
      );
      const pompaBaru = petaHasil.pompa.map((x) => ({ perangkat_id: alat.id, perangkat_kode: alat.kode, perangkat_nama: alat.nama, laju_ml_jam: x.laju_ml_jam, waktu: x.waktu ?? waktu }));
      const lama = await queryOne('SELECT * FROM perangkat_observasi WHERE kunjungan_id = ? AND slot_mulai = ? FOR UPDATE', [bed.kunjungan_id, slot], conn);
      if (lama && lama.status !== 'MENUNGGU') return { diabaikan: true };
      const nilai = { ...(lama ? parseJson(lama.nilai, {}) : {}) };
      for (const [p, v] of Object.entries(nilaiBaru)) if (!nilai[p] || String(v.waktu) >= String(nilai[p].waktu)) nilai[p] = v;
      const pompa = (lama ? parseJson(lama.pompa, []) : []).filter((x) => !pompaBaru.some((b) => b.perangkat_id === x.perangkat_id));
      pompa.push(...pompaBaru);
      const perangkatIds = [...new Set([...(lama ? parseJson(lama.perangkat_ids, []) : []), alat.id])];
      const peringatan = [...new Set([...petaHasil.peringatan, ...cekBatas(nilai), ...(identitas === 0 ? [`No. RM di pesan (${pcd.rm}) BERBEDA dengan pasien di bed (${bed.no_rm})`] : [])])].slice(0, 30);
      const identitasAkhir = lama?.identitas_cocok === 0 || identitas === 0 ? 0 : (identitas ?? lama?.identitas_cocok ?? null);
      const waktuAkhir = lama && String(lama.waktu_observasi) > waktu ? String(lama.waktu_observasi) : waktu;
      if (lama) {
        await query(
          `UPDATE perangkat_observasi SET nilai = ?, pompa = ?, perangkat_ids = ?, peringatan = ?, identitas_cocok = ?, no_rm_pesan = COALESCE(?, no_rm_pesan),
                  waktu_observasi = ?, jumlah_pesan = jumlah_pesan + 1, hl7_pesan_id = ?, tempat_tidur_id = ? WHERE id = ?`,
          [JSON.stringify(nilai), pompa.length ? JSON.stringify(pompa) : null, JSON.stringify(perangkatIds), peringatan.length ? JSON.stringify(peringatan) : null, identitasAkhir, pcd.rm, waktuAkhir, hl7PesanId, bed.id, lama.id],
          conn,
        );
      } else {
        await query(
          `INSERT INTO perangkat_observasi (kunjungan_id, pasien_id, unit_id, tempat_tidur_id, slot_mulai, waktu_observasi, nilai, pompa, perangkat_ids, peringatan, identitas_cocok, no_rm_pesan, hl7_pesan_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [bed.kunjungan_id, bed.pasien_id, bed.unit_id, bed.id, slot, waktu, JSON.stringify(nilai), pompa.length ? JSON.stringify(pompa) : null, JSON.stringify(perangkatIds), peringatan.length ? JSON.stringify(peringatan) : null, identitasAkhir, pcd.rm, hl7PesanId],
          conn,
        );
      }
      await query('UPDATE perangkat_medis SET terakhir_data_at = ? WHERE id = ?', [waktu, alat.id], conn);
      return { unitId: bed.unit_id };
    });
    if (hasil.galat) galat.push(hasil.galat);
    else if (hasil.diabaikan) diabaikan++;
    else {
      jumlah++;
      tersentuh.add(hasil.unitId);
      emitTo(`unit:${hasil.unitId}`, 'perangkat:antrian', { unitId: hasil.unitId });
    }
  }
  if (!tersentuh.size && !diabaikan) throw galatAck('AE', galat.join('; ').slice(0, 200) || 'Data perangkat tidak dapat diproses');
  const bagian = [`${jumlah} perangkat masuk antrian validasi`];
  if (diabaikan) bagian.push(`${diabaikan} diabaikan (slot sudah divalidasi)`);
  if (galat.length) bagian.push(galat.join('; '));
  return { jumlah, pesan: bagian.join('; ') };
}

// =============================================================================
// ANTRIAN VALIDASI
// =============================================================================
const SELECT_ANTRIAN = `
  SELECT o.*, p.no_rm, p.nama AS pasien_nama, p.is_rahasia, u.nama AS unit_nama, tt.kode AS bed_kode, km.nama AS kamar_nama,
         k.no_registrasi, g.nama AS validator_nama
    FROM perangkat_observasi o
    JOIN pasien p ON p.id = o.pasien_id
    JOIN unit u ON u.id = o.unit_id
    JOIN kunjungan k ON k.id = o.kunjungan_id
    LEFT JOIN tempat_tidur tt ON tt.id = o.tempat_tidur_id
    LEFT JOIN kamar km ON km.id = tt.kamar_id
    LEFT JOIN pengguna g ON g.id = o.divalidasi_by`;

function bentukAntrian(r, user, kedaluwarsaJam) {
  const rahasia = Boolean(r.is_rahasia) && !hasPermission(user.izin, 'akses.rahasia');
  const umurJam = (Date.now() - new Date(String(r.waktu_observasi).replace(' ', 'T')).getTime()) / 3_600_000;
  return {
    ...r,
    pasien_nama: rahasia ? 'Pasien rahasia' : r.pasien_nama,
    no_rm: rahasia ? null : r.no_rm,
    nilai: parseJson(r.nilai, {}),
    pompa: parseJson(r.pompa, []),
    perangkat_ids: parseJson(r.perangkat_ids, []),
    peringatan: parseJson(r.peringatan, []),
    nilai_final: parseJson(r.nilai_final, null),
    lewat_batas: r.status === 'MENUNGGU' && umurJam > kedaluwarsaJam,
  };
}

/** Daftar antrian (dibatasi unit kerja pengguna). */
export async function daftarAntrian(user, { unitId, status, dari, sampai, page = 1, limit = 50 }) {
  const cfg = await cfgPerangkat();
  const where = ['1=1'];
  const params = [];
  if (status) {
    where.push('o.status = ?');
    params.push(status);
  }
  if (unitId) {
    where.push('o.unit_id = ?');
    params.push(unitId);
  }
  if (isUnitRestricted(user)) {
    where.push('o.unit_id IN (?)');
    params.push(user.unitIds.map(Number));
  }
  if (dari) {
    where.push('o.slot_mulai >= ?');
    params.push(`${dari} 00:00:00`);
  }
  if (sampai) {
    where.push('o.slot_mulai < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(sampai);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, total, ringkas] = await Promise.all([
    query(`${SELECT_ANTRIAN} ${w} ORDER BY o.status = 'MENUNGGU' DESC, o.slot_mulai DESC, o.id DESC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]),
    queryOne(`SELECT COUNT(*) AS n FROM perangkat_observasi o ${w}`, params),
    query(
      `SELECT o.status, COUNT(*) AS n FROM perangkat_observasi o WHERE o.slot_mulai >= CURDATE() - INTERVAL 1 DAY ${isUnitRestricted(user) ? 'AND o.unit_id IN (?)' : ''} GROUP BY o.status`,
      isUnitRestricted(user) ? [user.unitIds.map(Number)] : [],
    ),
  ]);
  return {
    rows: rows.map((r) => bentukAntrian(r, user, cfg.kedaluwarsaJam)),
    total: Number(total.n),
    ringkasan: Object.fromEntries(ringkas.map((x) => [x.status, Number(x.n)])),
    kedaluwarsa_jam: cfg.kedaluwarsaJam,
  };
}

export async function getAntrian(id, user) {
  const r = await queryOne(`${SELECT_ANTRIAN} WHERE o.id = ?`, [id]);
  if (!r) throw NotFound('Data perangkat');
  const cfg = await cfgPerangkat();
  const out = bentukAntrian(r, user, cfg.kedaluwarsaJam);
  out.infus_berjalan = await query("SELECT id, obat, kategori, satuan_dosis FROM icu_infus WHERE kunjungan_id = ? AND status = 'BERJALAN' ORDER BY mulai_at", [r.kunjungan_id]);
  out.perangkat = out.perangkat_ids.length ? await query('SELECT id, kode, nama, jenis FROM perangkat_medis WHERE id IN (?)', [out.perangkat_ids]) : [];
  return out;
}

/**
 * Setujui satu baris antrian → flowsheet ICU. Pemanggil sudah memeriksa akses kunjungan (TULIS).
 * @param {{ observasi?: Record<string, any>, catatan?: string|null, infus?: {perangkat_id:number, infus_id:number}[] }} b
 * @returns {Promise<{ row:object, obs:object|null, titrasi:object[], kunjungan:object, diubah:boolean }>}
 */
export async function setujui(id, b, user) {
  const cfg = await cfgPerangkat();
  return transaction(async (conn) => {
    const row = await queryOne('SELECT * FROM perangkat_observasi WHERE id = ? FOR UPDATE', [id], conn);
    if (!row) throw NotFound('Data perangkat');
    if (row.status !== 'MENUNGGU') throw Conflict(`Data perangkat sudah ${row.status.toLowerCase()}`);
    if (Number(row.identitas_cocok) === 0) throw Conflict('Identitas pasien di pesan perangkat tidak cocok dengan pasien di bed — data harus ditolak');
    const waktu = String(row.waktu_observasi).slice(0, 19);
    if (Date.now() - new Date(waktu.replace(' ', 'T')).getTime() > cfg.kedaluwarsaJam * 3_600_000) {
      await query("UPDATE perangkat_observasi SET status = 'KEDALUWARSA' WHERE id = ?", [id], conn);
      throw Conflict(`Data perangkat sudah lewat ${cfg.kedaluwarsaJam} jam tanpa validasi (kedaluwarsa)`);
    }
    const nilai = parseJson(row.nilai, {});
    const asli = Object.fromEntries(PARAMETER_OBSERVASI.filter((p) => nilai[p]).map((p) => [p, nilai[p].nilai]));
    const bolehKoreksi = new Set(Object.keys(observasiSchema.shape).filter((k) => k !== 'waktu' && k !== 'catatan'));
    const koreksi = Object.fromEntries(Object.entries(b.observasi ?? {}).filter(([k]) => bolehKoreksi.has(k)));
    const akhir = { ...asli, ...koreksi };
    for (const [k, v] of Object.entries(akhir)) if (v === null || v === undefined || v === '') delete akhir[k];
    const diubah = Object.keys(koreksi).some((k) => (koreksi[k] ?? null) !== (asli[k] ?? null));
    const idPerangkat = parseJson(row.perangkat_ids, []);
    const sumber = idPerangkat.length ? await query('SELECT kode FROM perangkat_medis WHERE id IN (?)', [idPerangkat], conn) : [];
    const kodeSumber = sumber.map((s) => s.kode).join(', ').slice(0, 120);

    let obs = null;
    let kunjungan = null;
    if (Object.keys(akhir).length) {
      const parsed = observasiSchema.safeParse({ ...akhir, waktu, catatan: b.catatan ?? `Perangkat ${kodeSumber}`.slice(0, 255) });
      if (!parsed.success) throw ValidationError(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0] ?? '_'), i.message])));
      obs = await simpanObservasiIcu(conn, { kid: row.kunjungan_id, d: parsed.data, userId: user.id, nakesId: user.nakesId ?? null, catatanTtv: `Perangkat ${kodeSumber} — divalidasi`.slice(0, 255) });
      kunjungan = obs.k;
    }
    const pompa = parseJson(row.pompa, []);
    const titrasi = [];
    for (const m of b.infus ?? []) {
      const p = pompa.find((x) => Number(x.perangkat_id) === Number(m.perangkat_id));
      if (!p) throw ValidationError({ infus: 'Pompa tidak ada pada data ini' });
      const inf = await queryOne('SELECT id, kunjungan_id FROM icu_infus WHERE id = ?', [m.infus_id], conn);
      if (!inf || Number(inf.kunjungan_id) !== Number(row.kunjungan_id)) throw ValidationError({ infus: 'Infus bukan milik pasien ini' });
      const t = await titrasiInfusIcu(conn, { infusId: m.infus_id, b: { waktu: String(p.waktu).slice(0, 19), laju_ml_jam: p.laju_ml_jam, alasan: `Laju pompa ${p.perangkat_kode} (divalidasi)` }, userId: user.id });
      titrasi.push({ infus_id: m.infus_id, perangkat_id: p.perangkat_id, laju_ml_jam: t.t.laju_ml_jam, dosis: t.t.dosis });
    }
    if (!obs && !titrasi.length) throw ValidationError({ _: 'Tidak ada nilai yang disetujui — isi minimal satu parameter atau petakan laju pompa ke infus' });
    kunjungan ??= await queryOne('SELECT id, unit_id FROM kunjungan WHERE id = ?', [row.kunjungan_id], conn);
    await query(
      `UPDATE perangkat_observasi SET status = 'DISETUJUI', nilai_final = ?, diubah_perawat = ?, icu_observasi_id = ?, tanda_vital_id = ?, divalidasi_by = ?, divalidasi_at = NOW() WHERE id = ?`,
      [JSON.stringify({ observasi: obs ? akhir : null, titrasi }), diubah ? 1 : 0, obs?.id ?? null, obs?.ttvId ?? null, user.id, id],
      conn,
    );
    return { row, obs, titrasi, kunjungan, diubah };
  });
}

export async function tolak(id, alasan, user) {
  return transaction(async (conn) => {
    const row = await queryOne('SELECT id, status, unit_id, kunjungan_id FROM perangkat_observasi WHERE id = ? FOR UPDATE', [id], conn);
    if (!row) throw NotFound('Data perangkat');
    if (row.status !== 'MENUNGGU') throw Conflict(`Data perangkat sudah ${row.status.toLowerCase()}`);
    await query("UPDATE perangkat_observasi SET status = 'DITOLAK', alasan_tolak = ?, divalidasi_by = ?, divalidasi_at = NOW() WHERE id = ?", [alasan, user.id, id], conn);
    return row;
  });
}

/** Pekerja: tandai antrian lewat batas jam sebagai KEDALUWARSA. */
export async function tandaiKedaluwarsa() {
  const cfg = await cfgPerangkat();
  const r = await query("UPDATE perangkat_observasi SET status = 'KEDALUWARSA' WHERE status = 'MENUNGGU' AND waktu_observasi < NOW() - INTERVAL ? MINUTE", [Math.round(cfg.kedaluwarsaJam * 60)]);
  return r.affectedRows;
}
