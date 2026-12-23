/**
 * SHIFT KASIR — buka (modal awal) → transaksi dicap shift → tutup (hitung fisik, selisih dijurnal) → setor ke bank.
 *
 * Kas sistem shift (uang TUNAI yang seharusnya ada di laci):
 *     modal awal
 *   + pembayaran tagihan TUNAI            (pembayaran.shift_id)
 *   + deposit diterima TUNAI              (deposit_pasien TERIMA .shift_id)
 *   − pembayaran TUNAI dibatalkan         (pembayaran.batal_shift_id — shift yang mengembalikan uangnya)
 *   − deposit TUNAI dibatalkan            (deposit_pasien TERIMA .batal_shift_id)
 *   − pengembalian deposit TUNAI disetujui (deposit_pasien REFUND .shift_id)
 *   − penggantian obat JKN dibayar TUNAI  (resep_kekosongan.bayar_shift_id)
 *
 * Akuntansi: SEMUA uang tunai kasir dijurnal ke akun pemetaan KAS.TUNAI (posting.js, posting-deposit.js,
 * posting-f1.js). Karena itu:
 *  - modal awal TIDAK dijurnal (uang kembalian di laci sudah bagian saldo akun kas kasir);
 *  - selisih saat tutup: kurang → Dr KAS.SELISIH_KURANG / Cr KAS.TUNAI; lebih → Dr KAS.TUNAI / Cr KAS.SELISIH_LEBIH;
 *  - setoran = transaksi kas TRANSFER dari rekening kas ber-akun KAS.TUNAI → rekening bank (Dr Bank / Cr Kas).
 *    Yang disetor biasanya fisik − modal awal (modal tetap di laci / brankas untuk shift berikutnya).
 *
 * Satu kasir hanya boleh punya satu shift BUKA (kasir_shift.buka_kasir_id UNIQUE). Shift dikunci FOR SHARE oleh
 * transaksi yang mencapnya & FOR UPDATE oleh tutup → transaksi yang sedang berjalan selalu masuk hitungan tutup.
 * Pengaturan Akuntansi → Pengaturan → Kasir: wajib_shift = transaksi TUNAI ditolak bila kasir belum membuka shift.
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { nextDailyNo } from '../../core/numbering.js';
import { BadRequest, Conflict, Forbidden, NotFound, AppError } from '../../core/errors.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { hasPermission } from '../../config/permissions.js';
import { createJurnal, cr, dr, resolveAkun, reverseJurnal } from '../akuntansi/jurnal.service.js';
import { toSen, fromSen } from '../akuntansi/money.js';
import { getPengaturanAkt } from '../akuntansi/coa.js';
import { buatTransaksiKas } from '../akuntansi/kasbank.js';

const rp = (n) => fromSen(toSen(n ?? 0));
export const PECAHAN = [100000, 50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100];

const bolehKelola = (user) => hasPermission(user.izin, 'kasir.shift_kelola');

// ---------------------------------------------------------------------------
// Cap shift (dipanggil di DALAM transaksi pembayaran / deposit / penggantian obat)
// ---------------------------------------------------------------------------

/** Shift BUKA milik pengguna (dikunci FOR SHARE bila `kunci`: tutup shift menunggu transaksi ini selesai). */
export async function shiftAktif(conn, userId, { kunci = false } = {}) {
  if (!userId) return null;
  return queryOne(`SELECT * FROM kasir_shift WHERE kasir_id = ? AND status = 'BUKA' LIMIT 1${kunci ? ' FOR SHARE' : ''}`, [userId], conn);
}

/** Shift yang dicap pada transaksi uang oleh `userId`. TUNAI tanpa shift ditolak bila Pengaturan wajib_shift. */
export async function capShift(conn, userId, metode, { cadangan = [] } = {}) {
  const s = await shiftAktif(conn, userId, { kunci: true });
  if (s) return s.id;
  // Cadangan (mis. shift asal pembayaran yang dibatalkan, atau shift kasir pengaju refund) — hanya bila masih BUKA.
  for (const id of cadangan.filter(Boolean)) {
    const c = await queryOne("SELECT id FROM kasir_shift WHERE id = ? AND status = 'BUKA' FOR SHARE", [id], conn);
    if (c) return c.id;
  }
  if (metode === 'TUNAI' && (await getPengaturanAkt('kasir', conn)).wajib_shift) {
    throw Conflict('Buka shift kasir terlebih dahulu (Kasir → Shift Kasir) sebelum menerima atau mengeluarkan uang tunai.');
  }
  return null;
}

/** Shift kasir pengaju refund deposit (saat disetujui) → cadangan: shift penyetuju. */
export async function capShiftPengaju(conn, pengajuId, penyetujuId, metode) {
  const s = await shiftAktif(conn, pengajuId, { kunci: true });
  if (s) return s.id;
  return capShift(conn, penyetujuId, metode);
}

// ---------------------------------------------------------------------------
// Ringkasan shift
// ---------------------------------------------------------------------------

/**
 * Hitung ringkasan shift dari transaksi yang dicap. Nilai rupiah (2 desimal, dihitung dalam sen).
 * Kembalian: { tunai: { modal, masuk, keluar, sistem, rincian[] }, per_metode[], jumlah_transaksi, pakai_deposit }
 */
export async function hitungRingkasan(conn, shift) {
  const id = shift.id;
  const [bayar, batal, depTerima, depBatal, depRefund, ganti] = await Promise.all([
    query("SELECT metode, COUNT(*) AS n, COALESCE(SUM(jumlah), 0) AS jumlah FROM pembayaran WHERE shift_id = ? GROUP BY metode", [id], conn),
    query("SELECT metode, COUNT(*) AS n, COALESCE(SUM(jumlah), 0) AS jumlah FROM pembayaran WHERE batal_shift_id = ? AND dibatalkan_at IS NOT NULL GROUP BY metode", [id], conn),
    query("SELECT metode, COUNT(*) AS n, COALESCE(SUM(jumlah), 0) AS jumlah FROM deposit_pasien WHERE shift_id = ? AND jenis = 'TERIMA' GROUP BY metode", [id], conn),
    query("SELECT metode, COUNT(*) AS n, COALESCE(SUM(jumlah), 0) AS jumlah FROM deposit_pasien WHERE batal_shift_id = ? AND jenis = 'TERIMA' AND status = 'BATAL' GROUP BY metode", [id], conn),
    query("SELECT metode, COUNT(*) AS n, COALESCE(SUM(jumlah), 0) AS jumlah FROM deposit_pasien WHERE shift_id = ? AND jenis = 'REFUND' AND status = 'SAH' GROUP BY metode", [id], conn),
    query("SELECT bayar_metode AS metode, COUNT(*) AS n, COALESCE(SUM(nominal_disetujui), 0) AS jumlah FROM resep_kekosongan WHERE bayar_shift_id = ? AND penggantian_status = 'DIBAYAR' GROUP BY bayar_metode", [id], conn),
  ]);
  const sen = (rows, metode) => rows.filter((r) => metode === undefined || r.metode === metode).reduce((a, r) => a + toSen(r.jumlah), 0);
  const cnt = (rows, metode) => rows.filter((r) => metode === undefined || r.metode === metode).reduce((a, r) => a + Number(r.n), 0);

  const rincian = [
    { kode: 'BAYAR', label: 'Pembayaran tagihan tunai', arah: 1, sen: sen(bayar, 'TUNAI'), n: cnt(bayar, 'TUNAI') },
    { kode: 'DEPOSIT', label: 'Deposit / uang muka diterima tunai', arah: 1, sen: sen(depTerima, 'TUNAI'), n: cnt(depTerima, 'TUNAI') },
    { kode: 'BATAL', label: 'Pembatalan pembayaran tunai', arah: -1, sen: sen(batal, 'TUNAI'), n: cnt(batal, 'TUNAI') },
    { kode: 'DEPOSIT_BATAL', label: 'Pembatalan deposit tunai', arah: -1, sen: sen(depBatal, 'TUNAI'), n: cnt(depBatal, 'TUNAI') },
    { kode: 'REFUND', label: 'Pengembalian deposit tunai', arah: -1, sen: sen(depRefund, 'TUNAI'), n: cnt(depRefund, 'TUNAI') },
    { kode: 'PENGGANTIAN', label: 'Penggantian obat JKN dibayar tunai', arah: -1, sen: sen(ganti, 'TUNAI'), n: cnt(ganti, 'TUNAI') },
  ];
  const masuk = rincian.filter((r) => r.arah > 0).reduce((a, r) => a + r.sen, 0);
  const keluar = rincian.filter((r) => r.arah < 0).reduce((a, r) => a + r.sen, 0);
  const modal = toSen(shift.modal_awal);

  // Non-tunai per metode (neto setelah pembatalan) — dicocokkan dengan settlement EDC / QRIS / mutasi bank.
  const metodeSet = new Set([...bayar, ...batal, ...depTerima, ...depBatal, ...depRefund, ...ganti].map((r) => r.metode).filter((m) => m && m !== 'TUNAI' && m !== 'DEPOSIT'));
  const perMetode = [...metodeSet].sort().map((m) => {
    const neto = sen(bayar, m) + sen(depTerima, m) - sen(batal, m) - sen(depBatal, m) - sen(depRefund, m) - sen(ganti, m);
    return { metode: m, jumlah: fromSen(neto), n: cnt(bayar, m) + cnt(depTerima, m) };
  });
  return {
    tunai: {
      modal: fromSen(modal),
      masuk: fromSen(masuk),
      keluar: fromSen(keluar),
      sistem: fromSen(modal + masuk - keluar),
      rincian: rincian.map(({ sen: s, ...r }) => ({ ...r, jumlah: fromSen(s) })),
    },
    per_metode: perMetode,
    // Bayar memakai deposit bukan uang masuk (uangnya diterima saat deposit) — informasi.
    pakai_deposit: { jumlah: fromSen(sen(bayar, 'DEPOSIT') - sen(batal, 'DEPOSIT')), n: cnt(bayar, 'DEPOSIT') },
    jumlah_transaksi: cnt(bayar) + cnt(depTerima) + cnt(depRefund) + cnt(ganti),
    jumlah_batal: cnt(batal) + cnt(depBatal),
  };
}

/** Daftar transaksi shift (untuk layar & laporan cetak), urut waktu. */
async function transaksiShift(conn, id) {
  const rows = await query(
    `SELECT * FROM (
       SELECT 'BAYAR' AS jenis, b.id, b.no_kwitansi AS nomor, b.waktu, b.metode, b.jumlah, b.referensi,
              COALESCE(p.nama, pr.nama, r.nama_pembeli) AS nama, IF(b.dibatalkan_at IS NULL, NULL, b.dibatalkan_at) AS dibatalkan_at,
              IF(b.batal_shift_id = ?, 1, 0) AS batal_di_shift_ini
         FROM pembayaran b JOIN tagihan t ON t.id = b.tagihan_id LEFT JOIN kunjungan k ON k.id = t.kunjungan_id
         LEFT JOIN pasien p ON p.id = k.pasien_id LEFT JOIN resep r ON r.id = t.resep_id LEFT JOIN pasien pr ON pr.id = r.pasien_id
        WHERE b.shift_id = ?
       UNION ALL
       SELECT 'BATAL', b.id, b.no_kwitansi, b.dibatalkan_at, b.metode, b.jumlah, b.alasan_batal, COALESCE(p.nama, pr.nama, r.nama_pembeli), b.dibatalkan_at, 1
         FROM pembayaran b JOIN tagihan t ON t.id = b.tagihan_id LEFT JOIN kunjungan k ON k.id = t.kunjungan_id
         LEFT JOIN pasien p ON p.id = k.pasien_id LEFT JOIN resep r ON r.id = t.resep_id LEFT JOIN pasien pr ON pr.id = r.pasien_id
        WHERE b.batal_shift_id = ? AND b.dibatalkan_at IS NOT NULL AND (b.shift_id IS NULL OR b.shift_id <> ?)
       UNION ALL
       SELECT IF(d.jenis = 'TERIMA', 'DEPOSIT', 'REFUND'), d.id, d.no_transaksi, IF(d.jenis = 'REFUND', d.disetujui_at, d.waktu), d.metode, d.jumlah, d.referensi,
              p.nama, d.dibatalkan_at, IF(d.batal_shift_id = ?, 1, 0)
         FROM deposit_pasien d JOIN pasien p ON p.id = d.pasien_id
        WHERE d.shift_id = ? AND (d.jenis = 'TERIMA' OR (d.jenis = 'REFUND' AND d.status = 'SAH'))
       UNION ALL
       SELECT 'DEPOSIT_BATAL', d.id, d.no_transaksi, d.dibatalkan_at, d.metode, d.jumlah, d.alasan_batal, p.nama, d.dibatalkan_at, 1
         FROM deposit_pasien d JOIN pasien p ON p.id = d.pasien_id
        WHERE d.batal_shift_id = ? AND d.jenis = 'TERIMA' AND d.status = 'BATAL' AND (d.shift_id IS NULL OR d.shift_id <> ?)
       UNION ALL
       SELECT 'PENGGANTIAN', k.id, k.bayar_no_bukti, k.bayar_at, k.bayar_metode, k.nominal_disetujui, k.bayar_referensi, COALESCE(k.bayar_penerima, p.nama), NULL, 0
         FROM resep_kekosongan k LEFT JOIN pasien p ON p.id = k.pasien_id
        WHERE k.bayar_shift_id = ? AND k.penggantian_status = 'DIBAYAR'
     ) x ORDER BY waktu, nomor`,
    [id, id, id, id, id, id, id, id, id],
    conn,
  );
  return rows.map((r) => ({ ...r, jumlah: rp(r.jumlah), batal_di_shift_ini: Boolean(Number(r.batal_di_shift_ini)) }));
}

const SELECT_SHIFT = `SELECT s.*, u.nama AS kasir_nama, u.username AS kasir_username, ut.nama AS ditutup_nama, us.nama AS disetor_nama,
       j.no_jurnal AS jurnal_selisih_no, j.status AS jurnal_selisih_status, tk.no_bukti AS setoran_no_bukti, tk.jumlah AS setoran_jumlah,
       tk.tanggal AS setoran_tanggal, tk.referensi AS setoran_referensi, rk.nama AS setoran_rekening
  FROM kasir_shift s JOIN pengguna u ON u.id = s.kasir_id LEFT JOIN pengguna ut ON ut.id = s.ditutup_oleh LEFT JOIN pengguna us ON us.id = s.disetor_oleh
  LEFT JOIN jurnal j ON j.id = s.jurnal_selisih_id LEFT JOIN transaksi_kas tk ON tk.id = s.setoran_kas_id LEFT JOIN rekening_kas rk ON rk.id = tk.rekening_tujuan_id`;

function bentuk(s) {
  if (!s) return s;
  const num = (v) => (v == null ? null : rp(v));
  return {
    ...s,
    modal_awal: rp(s.modal_awal),
    sistem_tunai: num(s.sistem_tunai),
    fisik_tunai: num(s.fisik_tunai),
    selisih: num(s.selisih),
    setoran_jumlah: num(s.setoran_jumlah),
    pecahan: typeof s.pecahan === 'string' ? JSON.parse(s.pecahan) : s.pecahan,
    ringkasan: typeof s.ringkasan === 'string' ? JSON.parse(s.ringkasan) : s.ringkasan,
  };
}

function assertAkses(s, user) {
  if (Number(s.kasir_id) !== Number(user.id) && !bolehKelola(user) && !hasPermission(user.izin, 'kasbank.lihat')) {
    throw Forbidden('Shift kasir lain hanya dapat dilihat supervisor kasir / keuangan');
  }
}

export async function detailShift(id, user) {
  const s = bentuk(await queryOne(`${SELECT_SHIFT} WHERE s.id = ?`, [id]));
  if (!s) throw NotFound('Shift kasir');
  if (user) assertAkses(s, user);
  const ringkasan = await hitungRingkasan(undefined, s);
  const transaksi = await transaksiShift(undefined, id);
  return { ...s, ringkasan_live: ringkasan, transaksi };
}

/** Shift BUKA milik pengguna + ringkasan berjalan (layar kasir). */
export async function shiftSaya(userId) {
  const s = await shiftAktif(undefined, userId);
  const pengaturan = await getPengaturanAkt('kasir');
  if (!s) return { shift: null, wajib_shift: Boolean(pengaturan.wajib_shift) };
  const full = bentuk(await queryOne(`${SELECT_SHIFT} WHERE s.id = ?`, [s.id]));
  return { shift: { ...full, ringkasan_live: await hitungRingkasan(undefined, full) }, wajib_shift: Boolean(pengaturan.wajib_shift) };
}

export async function listShift(q, user) {
  const tgl = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? String(v) : null);
  const dari = tgl(q.dari) ?? formatDate(new Date(Date.now() - 6 * 86400e3));
  const sampai = tgl(q.sampai) ?? formatDate();
  const where = [];
  const params = [];
  const semua = bolehKelola(user) || hasPermission(user.izin, 'kasbank.lihat');
  if (!semua) {
    where.push('s.kasir_id = ?');
    params.push(user.id);
  } else if (q.kasir_id) {
    where.push('s.kasir_id = ?');
    params.push(Number(q.kasir_id));
  }
  if (['BUKA', 'TUTUP', 'DISETOR'].includes(q.status)) {
    where.push('s.status = ?');
    params.push(q.status);
  }
  // Shift BUKA dari hari sebelumnya (lupa ditutup) tetap tampil walau di luar rentang tanggal.
  where.push("((s.dibuka_at >= ? AND s.dibuka_at < DATE_ADD(?, INTERVAL 1 DAY)) OR s.status = 'BUKA')");
  params.push(dari, sampai);
  const rows = await query(`${SELECT_SHIFT} WHERE ${where.join(' AND ')} ORDER BY s.status = 'BUKA' DESC, s.dibuka_at DESC LIMIT 500`, params);
  return { dari, sampai, items: rows.map(bentuk) };
}

// ---------------------------------------------------------------------------
// Buka · tutup · buka kembali · setor
// ---------------------------------------------------------------------------

export async function bukaShift(user, { modal_awal: modal = 0, loket, catatan }) {
  try {
    return await transaction(async (conn) => {
      const ada = await shiftAktif(conn, user.id, { kunci: true });
      if (ada) throw Conflict(`Anda masih memiliki shift ${ada.no_shift} yang belum ditutup`);
      const no = await nextDailyNo(conn, 'SHF');
      const r = await query(
        "INSERT INTO kasir_shift (no_shift, kasir_id, loket, status, modal_awal, dibuka_at, catatan_buka) VALUES (?, ?, ?, 'BUKA', ?, ?, ?)",
        [no, user.id, loket ?? null, rp(modal), formatDateTime(), catatan ?? null],
        conn,
      );
      return { id: r.insertId, no_shift: no };
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY' && /uq_shift_buka/.test(err.sqlMessage ?? '')) throw Conflict('Anda masih memiliki shift yang belum ditutup');
    throw err;
  }
}

async function lockShift(conn, id) {
  const s = await queryOne('SELECT * FROM kasir_shift WHERE id = ? FOR UPDATE', [id], conn);
  if (!s) throw NotFound('Shift kasir');
  return s;
}

/** Fisik dari rincian pecahan (bila diisi) — harus sama dengan fisik_tunai yang dikirim (bila keduanya ada). */
function hitungFisik(fisik, pecahan) {
  if (!pecahan || !Object.keys(pecahan).length) {
    if (fisik === undefined || fisik === null) throw BadRequest('Isi jumlah uang fisik hasil hitung');
    return { fisikSen: toSen(fisik), pecahan: null };
  }
  let total = 0;
  const bersih = {};
  for (const [k, v] of Object.entries(pecahan)) {
    const nominal = Number(k);
    const lembar = Number(v);
    if (!Number.isFinite(nominal) || nominal <= 0 || !Number.isInteger(lembar) || lembar < 0) throw BadRequest(`Rincian pecahan tidak valid: ${k}`);
    if (lembar === 0) continue;
    bersih[String(nominal)] = lembar;
    total += toSen(nominal) * lembar;
  }
  if (fisik !== undefined && fisik !== null && toSen(fisik) !== total) {
    throw BadRequest(`Jumlah fisik (${fromSen(toSen(fisik)).toLocaleString('id-ID')}) tidak sama dengan total rincian pecahan (${fromSen(total).toLocaleString('id-ID')})`);
  }
  return { fisikSen: total, pecahan: bersih };
}

export async function tutupShift(id, user, { fisik_tunai: fisik, pecahan, catatan }) {
  return transaction(async (conn) => {
    const s = await lockShift(conn, id);
    if (Number(s.kasir_id) !== Number(user.id) && !bolehKelola(user)) throw Forbidden('Shift kasir lain hanya dapat ditutup supervisor kasir');
    if (s.status !== 'BUKA') throw Conflict(`Shift sudah ${s.status === 'TUTUP' ? 'ditutup' : 'disetor'}`);
    const { fisikSen, pecahan: pc } = hitungFisik(fisik, pecahan);
    const ringkasan = await hitungRingkasan(conn, s);
    const sistemSen = toSen(ringkasan.tunai.sistem);
    const selisihSen = fisikSen - sistemSen;
    if (selisihSen !== 0 && !String(catatan ?? '').trim()) throw BadRequest('Ada selisih kas — isi catatan penjelasan selisih');

    let jurnalId = null;
    if (selisihSen !== 0) {
      const kas = await resolveAkun(conn, ['KAS.TUNAI']);
      const nilai = fromSen(Math.abs(selisihSen));
      const lines =
        selisihSen < 0
          ? [dr(await resolveAkun(conn, ['KAS.SELISIH_KURANG']), nilai, { keterangan: `Selisih kurang kas ${s.no_shift}` }), cr(kas, nilai)]
          : [dr(kas, nilai), cr(await resolveAkun(conn, ['KAS.SELISIH_LEBIH']), nilai, { keterangan: `Selisih lebih kas ${s.no_shift}` })];
      const kasir = await queryOne('SELECT nama FROM pengguna WHERE id = ?', [s.kasir_id], conn);
      const j = await createJurnal(conn, {
        tanggal: formatDate(),
        sumber: 'SELISIH_KAS',
        refTipe: 'kasir_shift',
        refId: s.id,
        keterangan: `Selisih ${selisihSen < 0 ? 'kurang' : 'lebih'} kas tutup shift ${s.no_shift} (${kasir?.nama ?? ''}) — ${String(catatan).trim()}`.slice(0, 255),
        lines,
        userId: user.id,
      });
      jurnalId = j.id;
    }
    await query(
      `UPDATE kasir_shift SET status = 'TUTUP', ditutup_at = ?, ditutup_oleh = ?, sistem_tunai = ?, fisik_tunai = ?, selisih = ?, pecahan = ?,
              ringkasan = ?, catatan_tutup = ?, jurnal_selisih_id = ? WHERE id = ?`,
      [formatDateTime(), user.id, fromSen(sistemSen), fromSen(fisikSen), fromSen(selisihSen), pc ? JSON.stringify(pc) : null, JSON.stringify(ringkasan), catatan?.trim() || null, jurnalId, id],
      conn,
    );
    return { id, sistem_tunai: fromSen(sistemSen), fisik_tunai: fromSen(fisikSen), selisih: fromSen(selisihSen), jurnal_selisih_id: jurnalId };
  });
}

/** Supervisor membuka kembali shift TUTUP (salah hitung) — jurnal selisih dibalik; belum disetor. */
export async function bukaKembaliShift(id, user, alasan) {
  try {
    return await transaction(async (conn) => {
      const s = await lockShift(conn, id);
      if (s.status === 'DISETOR') throw Conflict('Shift sudah disetor — batalkan setorannya lewat menu Jurnal bila perlu, lalu catat koreksi');
      if (s.status !== 'TUTUP') throw Conflict('Shift masih terbuka');
      const lain = await shiftAktif(conn, s.kasir_id, { kunci: true });
      if (lain) throw Conflict(`Kasir sudah membuka shift baru (${lain.no_shift}). Tutup shift itu dahulu.`);
      if (s.jurnal_selisih_id) {
        const j = await queryOne('SELECT status FROM jurnal WHERE id = ?', [s.jurnal_selisih_id], conn);
        if (j?.status === 'POSTED') await reverseJurnal(conn, s.jurnal_selisih_id, { alasan: `Shift ${s.no_shift} dibuka kembali: ${alasan}`, userId: user.id });
      }
      await query(
        `UPDATE kasir_shift SET status = 'BUKA', ditutup_at = NULL, ditutup_oleh = NULL, sistem_tunai = NULL, fisik_tunai = NULL, selisih = NULL,
                pecahan = NULL, ringkasan = NULL, jurnal_selisih_id = NULL,
                catatan_tutup = ? WHERE id = ?`,
        [`Dibuka kembali: ${alasan}`.slice(0, 255), id],
        conn,
      );
      return { id };
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY' && /uq_shift_buka/.test(err.sqlMessage ?? '')) throw Conflict('Kasir sudah membuka shift baru. Tutup shift itu dahulu.');
    throw err;
  }
}

/** Rekening kas sumber setoran: rekening KAS aktif yang akunnya = pemetaan KAS.TUNAI (tempat uang tunai kasir dijurnal). */
async function rekeningKasKasir(conn) {
  const akun = await resolveAkun(conn, ['KAS.TUNAI']);
  const r = await queryOne("SELECT * FROM rekening_kas WHERE akun_id = ? AND aktif = 1 ORDER BY jenis = 'KAS' DESC, id LIMIT 1", [akun], conn);
  if (!r) {
    const a = await queryOne('SELECT kode, nama FROM akun WHERE id = ?', [akun], conn);
    throw new AppError(422, 'REKENING_KAS_KOSONG', `Belum ada rekening kas untuk akun ${a?.kode} ${a?.nama} (pemetaan KAS.TUNAI). Tambahkan di Akuntansi → Master → Rekening.`);
  }
  return r;
}

/** Rekening tujuan setoran: semua rekening aktif selain rekening kas kasir (bank dulu). Tanpa saldo. */
export async function rekeningSetor() {
  const akun = await resolveAkun(undefined, ['KAS.TUNAI']);
  const rows = await query(
    `SELECT id, kode, nama, jenis, nama_bank, no_rekening FROM rekening_kas WHERE aktif = 1 AND akun_id <> ? ORDER BY jenis = 'BANK' DESC, kode`,
    [akun],
  );
  return rows.map((r) => ({ ...r, value: r.id, label: `${r.nama}${r.no_rekening ? ` (${r.no_rekening})` : ''}` }));
}

export async function setorShift(id, user, { rekening_tujuan_id: tujuanId, jumlah, tanggal, referensi, catatan }) {
  return transaction(async (conn) => {
    const s = await lockShift(conn, id);
    if (Number(s.kasir_id) !== Number(user.id) && !bolehKelola(user) && !hasPermission(user.izin, 'kasbank.kelola')) {
      throw Forbidden('Setoran shift kasir lain hanya oleh supervisor kasir / keuangan');
    }
    if (s.status === 'BUKA') throw Conflict('Tutup shift (hitung fisik) sebelum menyetor');
    if (s.status === 'DISETOR') throw Conflict('Shift sudah disetor');
    const nilaiSen = toSen(jumlah);
    if (nilaiSen <= 0) throw BadRequest('Jumlah setoran harus lebih dari 0');
    if (nilaiSen > toSen(s.fisik_tunai)) throw BadRequest(`Jumlah setoran melebihi uang fisik shift (${rp(s.fisik_tunai).toLocaleString('id-ID')})`);
    const sumber = await rekeningKasKasir(conn);
    const kasir = await queryOne('SELECT nama FROM pengguna WHERE id = ?', [s.kasir_id], conn);
    const trx = await buatTransaksiKas(
      conn,
      {
        jenis: 'TRANSFER',
        tanggal: tanggal ?? formatDate(),
        rekening_id: sumber.id,
        rekening_tujuan_id: tujuanId,
        jumlah: fromSen(nilaiSen),
        keterangan: `Setoran kas shift ${s.no_shift} — ${kasir?.nama ?? ''}${catatan ? ` — ${catatan}` : ''}`.slice(0, 255),
        pihak: kasir?.nama ?? null,
        referensi: referensi ?? null,
        shift_id: s.id,
      },
      user.id,
    );
    await query("UPDATE kasir_shift SET status = 'DISETOR', setoran_kas_id = ?, disetor_at = ?, disetor_oleh = ? WHERE id = ?", [trx.id, formatDateTime(), user.id, id], conn);
    return { id, setoran: trx };
  });
}
