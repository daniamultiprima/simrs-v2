/**
 * NOTIFIKASI PROAKTIF KE PASIEN (N2-24) + pengingat minum obat portal (N3-07).
 *
 * Latar: keluhan publik (Ombudsman 2025) — pasien menunggu obat ±3 jam & antre poli 4–6 jam tanpa
 * informasi. Pesan yang dikirim lewat kanal notifikasi yang ada (WA Cloud API / gateway, email):
 *   GILIRAN_DEKAT     "giliran ±N lagi" + perkiraan menit (eta.js) — saat antrean poli bergerak
 *   OBAT_SIAP         resep rawat jalan/bebas/pulang DISIAPKAN → "obat siap diambil"
 *   SURVEI_KUNJUNGAN  setelah kunjungan selesai (+jeda, digeser keluar jam tenang) → tautan survei sekali pakai
 *   KOMPLAIN_DITANGGAPI / RESEP_ULANG / PENGGANTIAN_OBAT  pembaruan status layanan yang diminta pasien
 *   PENGINGAT_OBAT    jadwal minum obat yang diatur pasien/wali di portal
 *
 * Tanpa spam:
 *  - persetujuan pasien (pasien_notifikasi) & opt-out (STOP) diperiksa di antrikan();
 *  - satu peristiwa = satu pesan (UNIQUE template + ref di notifikasi_antrian);
 *  - batas pesan proaktif per pasien per hari (kebijakan maks_proaktif_per_hari) + batas per tujuan per jam;
 *  - survei tidak dikirim pada jam tenang; pesan tidak diantrikan bila kanal belum aktif.
 */
import crypto from 'node:crypto';
import { query, queryOne } from '../../db/pool.js';
import { onEvent } from '../../core/events.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { estimasiAntrean, rataLayanan } from '../antrean/eta.js';
import { antrikan, dataPasien, kanalAktif, render, rupiah } from './notifikasi.service.js';
import { kebijakanNotif, setelahJamTenang } from './kebijakan.js';
import { kabariPercakapan } from './chatbot.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';

/** ref_tipe pesan yang dihitung dalam batas harian proaktif. */
export const REF_PROAKTIF = ['antrean_giliran', 'resep_siap', 'survei_kunjungan'];

/**
 * Antrikan pesan semua template AKTIF suatu pemicu ke seorang pasien, hanya ke kanal yang aktif.
 * @param {{ pemicu:string, pasienId:number, data?:Record<string, any>, refTipe:string, refId:number,
 *           kirimSetelah?:Date|null, proaktif?:boolean }} p  proaktif=true → dikenai batas harian & saklar proaktif
 * @returns {Promise<{ id:number|null, alasan?:string }[]>}
 */
export async function picuProaktif({ pemicu, pasienId, data = {}, refTipe, refId, kirimSetelah = null, proaktif = true }) {
  const k = await kebijakanNotif();
  if (proaktif && !k.proaktif_aktif) return [{ id: null, alasan: 'Notifikasi proaktif dinonaktifkan' }];
  const templates = await query('SELECT * FROM notifikasi_template WHERE pemicu = ? AND aktif = 1', [pemicu]);
  if (!templates.length) return [{ id: null, alasan: 'Tidak ada template aktif' }];
  const { p, rs } = await dataPasien(pasienId);
  if (!p) return [{ id: null, alasan: 'Pasien tidak ditemukan' }];
  if (proaktif) {
    const c = await queryOne(
      'SELECT COUNT(*) AS n FROM notifikasi_antrian WHERE pasien_id = ? AND created_at >= CURDATE() AND ref_tipe IN (?)',
      [p.id, REF_PROAKTIF],
    );
    if (Number(c.n) >= k.maks_proaktif_per_hari) return [{ id: null, alasan: 'Batas pesan proaktif harian pasien tercapai' }];
  }
  const vars = { nama: p.nama, no_rm: p.no_rm, rs, ...data };
  const hasil = [];
  for (const t of templates) {
    if (!(await kanalAktif(t.kanal))) {
      hasil.push({ id: null, alasan: `Kanal ${t.kanal} belum aktif` });
      continue;
    }
    const tujuan = t.kanal === 'WA' ? p.no_hp : p.email;
    hasil.push(
      await antrikan({
        templateKode: t.kode, kanal: t.kanal, tujuan, pasienId: p.id, subjek: render(t.subjek, vars), isi: render(t.isi, vars),
        refTipe, refId, kirimSetelah, variabel: vars,
      }),
    );
  }
  return hasil;
}

// =============================================================================
// GILIRAN SEBENTAR LAGI (antrean poli)
// =============================================================================
const tunda = new Map();

/** Periksa antrean poli sebuah unit: pasien dengan ≤ N antrean di depan & belum diberi tahu → kirim. */
export async function cekGiliran(jenis, unitId) {
  if (jenis !== 'POLI' || !unitId) return 0;
  const k = await kebijakanNotif();
  if (!k.proaktif_aktif) return 0;
  if (!(await kanalAktif('WA')) && !(await kanalAktif('EMAIL'))) return 0;
  const semua = await query(
    `SELECT a.id, a.tanggal, a.jenis, a.unit_id, a.nakes_id, a.nomor, a.kode, a.is_prioritas, a.status, a.pasien_id, a.created_at, u.nama AS unit_nama,
            EXISTS(SELECT 1 FROM notifikasi_antrian n WHERE n.ref_tipe = 'antrean_giliran' AND n.ref_id = a.id) AS sudah
       FROM antrean a JOIN unit u ON u.id = a.unit_id
      WHERE a.tanggal = ? AND a.jenis = 'POLI' AND a.unit_id = ? AND a.status = 'MENUNGGU'
      ORDER BY a.is_prioritas DESC, a.nomor ASC LIMIT 300`,
    [formatDate(), unitId],
  );
  const batasBuat = Date.now() - k.giliran_min_menit * 60_000;
  const posisi = new Map();
  let n = 0;
  for (const [i, a] of semua.entries()) {
    // Posisi dalam antrean dokter yang sama (antrean tanpa dokter: posisi di seluruh poli) — sama dengan eta.jumlahDiDepan.
    const kunci = a.nakes_id ?? '*';
    const diDepan = a.nakes_id ? (posisi.get(kunci) ?? 0) : i;
    posisi.set(kunci, diDepan + 1);
    if (!a.pasien_id || Number(a.sudah) || diDepan > k.giliran_sisa) continue;
    if (new Date(String(a.created_at).replace(' ', 'T')).getTime() > batasBuat) continue;
    const rata = await rataLayanan({ jenis: 'POLI', unitId: a.unit_id, nakesId: a.nakes_id });
    const eta = diDepan === 0 ? (await estimasiAntrean(a)).estimasi_menit : Math.round(diDepan * rata.menit);
    const r = await picuProaktif({
      pemicu: 'GILIRAN_DEKAT',
      pasienId: a.pasien_id,
      data: { kode: a.kode, unit: a.unit_nama, sisa: diDepan, eta: Math.max(diDepan > 0 ? 1 : 0, eta ?? 0) },
      refTipe: 'antrean_giliran',
      refId: a.id,
    });
    if (r.some((x) => x.id)) n += 1;
  }
  return n;
}

// =============================================================================
// OBAT SIAP DIAMBIL
// =============================================================================
export async function obatSiap(resepId) {
  const r = await queryOne(
    `SELECT r.id, r.no_resep, r.jenis, r.status, r.pasien_id, a.kode, d.nama AS depo_nama
       FROM resep r JOIN unit d ON d.id = r.depo_id LEFT JOIN antrean a ON a.id = r.antrean_id WHERE r.id = ?`,
    [resepId],
  );
  // Obat rawat inap diantar ke ruangan — tidak perlu diberitahukan ke pasien.
  if (!r || r.status !== 'DISIAPKAN' || !r.pasien_id || r.jenis === 'RAWAT_INAP') return [];
  return picuProaktif({ pemicu: 'OBAT_SIAP', pasienId: r.pasien_id, data: { kode: r.kode ?? r.no_resep, depo: r.depo_nama, no_resep: r.no_resep }, refTipe: 'resep_siap', refId: r.id });
}

// =============================================================================
// SURVEI KEPUASAN SETELAH KUNJUNGAN
// =============================================================================
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** Buat undangan survei sekali pakai + antrikan pesannya. @returns {Promise<{ token?:string, alasan?:string }>} */
export async function undangSurvei(kunjunganId) {
  const k = await kebijakanNotif();
  if (!k.proaktif_aktif || !k.survei_aktif) return { alasan: 'Survei otomatis nonaktif' };
  if (!k.url_publik) return { alasan: 'URL publik SIMRS belum diatur (kebijakan notifikasi)' };
  const kj = await queryOne(
    `SELECT k.id, k.pasien_id, k.unit_id, k.status, k.cara_pulang, k.keadaan_pulang, u.nama AS unit_nama, p.is_meninggal
       FROM kunjungan k JOIN unit u ON u.id = k.unit_id JOIN pasien p ON p.id = k.pasien_id WHERE k.id = ?`,
    [kunjunganId],
  );
  if (!kj || kj.status !== 'SELESAI') return { alasan: 'Kunjungan belum selesai' };
  if (Number(kj.is_meninggal) || kj.cara_pulang === 'MENINGGAL' || String(kj.keadaan_pulang ?? '').startsWith('MENINGGAL')) return { alasan: 'Pasien meninggal' };
  const izin = await queryOne('SELECT izin_wa, izin_email FROM pasien_notifikasi WHERE pasien_id = ?', [kj.pasien_id]);
  const bisa = (Number(izin?.izin_wa) && (await kanalAktif('WA'))) || (Number(izin?.izin_email) && (await kanalAktif('EMAIL')));
  if (!bisa) return { alasan: 'Pasien belum menyetujui notifikasi / kanal belum aktif' };

  const token = crypto.randomBytes(24).toString('base64url');
  const kirim = setelahJamTenang(new Date(Date.now() + k.survei_jeda_menit * 60_000), k);
  const berlaku = new Date(kirim.getTime() + k.survei_berlaku_hari * 86_400_000);
  const ins = await query(
    'INSERT IGNORE INTO survei_undangan (token_hash, kunjungan_id, pasien_id, unit_id, berlaku_sampai) VALUES (?, ?, ?, ?, ?)',
    [sha256(token), kj.id, kj.pasien_id, kj.unit_id, formatDateTime(berlaku)],
  );
  if (!ins.affectedRows) return { alasan: 'Undangan survei sudah pernah dibuat' };
  const tautan = `${String(k.url_publik).replace(/\/+$/, '')}/survei?u=${token}`;
  await picuProaktif({
    pemicu: 'SURVEI_KUNJUNGAN',
    pasienId: kj.pasien_id,
    data: { unit: kj.unit_nama, tautan, berlaku: k.survei_berlaku_hari },
    refTipe: 'survei_kunjungan',
    refId: kj.id,
    kirimSetelah: kirim,
  });
  return { token };
}

// =============================================================================
// PEMBARUAN STATUS LAYANAN YANG DIMINTA PASIEN
// =============================================================================
async function komplainBerubah(komplainId, status) {
  const c = await queryOne('SELECT id, no_komplain, kanal, pasien_id, pelapor_pasien_id, wa_percakapan_id FROM komplain WHERE id = ?', [komplainId]);
  if (!c || !['PORTAL', 'WHATSAPP'].includes(c.kanal)) return [];
  const label = status === 'SELESAI' ? 'diselesaikan' : 'ditanggapi';
  const target = c.pelapor_pasien_id ?? c.pasien_id;
  if (!target) {
    // Pengadu WA tanpa identifikasi: kabari lewat percakapan asal bila masih dalam jendela layanan 24 jam.
    if (c.wa_percakapan_id) await kabariPercakapan(c.wa_percakapan_id, `Pengaduan Anda nomor ${c.no_komplain} telah ${label}. Untuk rincian tanggapan, ketik 5 untuk bicara dengan petugas.`);
    return [];
  }
  return picuProaktif({
    pemicu: 'KOMPLAIN_DITANGGAPI',
    pasienId: target,
    data: { no_komplain: c.no_komplain, status: label },
    refTipe: status === 'SELESAI' ? 'komplain_selesai' : 'komplain_tanggap',
    refId: c.id,
    proaktif: false,
  });
}

async function resepUlangDiputuskan(id) {
  const r = await queryOne('SELECT id, no_permintaan, status, diajukan_oleh_id, catatan_keputusan, tanggal_ambil FROM portal_resep_ulang WHERE id = ?', [id]);
  if (!r || !['DISETUJUI', 'DITOLAK'].includes(r.status)) return [];
  const tgl = r.tanggal_ambil ? String(r.tanggal_ambil).slice(0, 10).split('-').reverse().join('-') : null;
  const keterangan = r.status === 'DISETUJUI' ? `${tgl ? `Silakan datang/ambil tanggal ${tgl}. ` : ''}${r.catatan_keputusan ?? ''}`.trim() : `Alasan: ${r.catatan_keputusan ?? '-'}`;
  return picuProaktif({
    pemicu: 'RESEP_ULANG',
    pasienId: r.diajukan_oleh_id,
    data: { no_permintaan: r.no_permintaan, status: r.status === 'DISETUJUI' ? 'disetujui' : 'tidak dapat disetujui', keterangan: keterangan || '-' },
    refTipe: 'resep_ulang_putus',
    refId: r.id,
    proaktif: false,
  });
}

async function penggantianDisetujui(kekosonganId) {
  const k = await queryOne(
    `SELECT k.id, k.pasien_id, k.nominal_disetujui, b.nama, b.kekuatan FROM resep_kekosongan k JOIN barang b ON b.id = k.barang_id WHERE k.id = ?`,
    [kekosonganId],
  );
  if (!k?.pasien_id) return [];
  return picuProaktif({
    pemicu: 'PENGGANTIAN_OBAT',
    pasienId: k.pasien_id,
    data: { obat: `${k.nama}${k.kekuatan ? ` ${k.kekuatan}` : ''}`, nominal: rupiah(k.nominal_disetujui) },
    refTipe: 'penggantian_obat',
    refId: k.id,
    proaktif: false,
  });
}

// =============================================================================
// PENGINGAT MINUM OBAT (portal)
// =============================================================================
const pad = (n) => String(n).padStart(2, '0');
let pengingatJalan = false;

/** Kirim pengingat yang jadwalnya jatuh dalam 5 menit terakhir (UNIQUE per jadwal → tidak ganda). */
export async function prosesPengingat(now = new Date()) {
  if (pengingatJalan) return 0;
  pengingatJalan = true;
  try {
    const k = await kebijakanNotif();
    if (!k.pengingat_obat_aktif) return 0;
    const tanggal = formatDate(now);
    const jendela = new Set();
    for (let i = 0; i < 5; i++) {
      const d = new Date(now.getTime() - i * 60_000);
      if (formatDate(d) === tanggal) jendela.add(`${pad(d.getHours())}:${pad(d.getMinutes())}`);
    }
    const rows = await query(
      'SELECT * FROM portal_pengingat_obat WHERE aktif = 1 AND mulai <= ? AND (sampai IS NULL OR sampai >= ?)',
      [tanggal, tanggal],
    );
    let n = 0;
    for (const r of rows) {
      const jam = Array.isArray(r.jam) ? r.jam : [];
      for (const j of jam) {
        if (!jendela.has(j)) continue;
        const ins = await query('INSERT IGNORE INTO portal_pengingat_kirim (pengingat_id, jadwal) VALUES (?, ?)', [r.id, `${tanggal} ${j}:00`]);
        if (!ins.affectedRows) continue;
        // Penerima = pemilik akun yang mengatur pengingat (pasien sendiri / wali yang mengelola obat).
        const hasil = await picuProaktif({
          pemicu: 'PENGINGAT_OBAT',
          pasienId: r.dibuat_oleh_id,
          data: { obat: r.nama_obat, dosis: r.dosis ?? '', jam: j },
          refTipe: 'pengingat_obat',
          refId: ins.insertId,
          proaktif: false,
        });
        const ok = hasil.find((h) => h.id);
        await query('UPDATE portal_pengingat_kirim SET hasil = ? WHERE id = ?', [(ok ? `antrean #${ok.id}` : hasil.map((h) => h.alasan).filter(Boolean).join('; ') || '-').slice(0, 120), ins.insertId]);
        if (ok) n += 1;
      }
    }
    return n;
  } finally {
    pengingatJalan = false;
  }
}

let timer = null;
/** Daftarkan pendengar event & pekerja pengingat (sekali). */
export function registerProaktif() {
  onEvent('antrean.berubah', ({ jenis, unitId }) => {
    if (jenis !== 'POLI' || !unitId) return;
    const kunci = `${jenis}:${unitId}`;
    clearTimeout(tunda.get(kunci));
    // Debounce: banyak perubahan beruntun (panggil, layani, selesai) cukup dihitung sekali.
    const t = setTimeout(() => {
      tunda.delete(kunci);
      cekGiliran(jenis, unitId).catch((e) => console.error('[notifikasi] cek giliran gagal:', e.message));
    }, 2000);
    t.unref?.();
    tunda.set(kunci, t);
  });
  onEvent('resep.status', ({ resepId, status }) => (status === 'DISIAPKAN' ? obatSiap(resepId) : null));
  onEvent('kunjungan.selesai', ({ kunjunganId }) => undangSurvei(kunjunganId));
  onEvent('komplain.ditanggapi', ({ komplainId }) => komplainBerubah(komplainId, 'DIPROSES'));
  onEvent('komplain.selesai', ({ komplainId }) => komplainBerubah(komplainId, 'SELESAI'));
  onEvent('resep_ulang.diputuskan', ({ id }) => resepUlangDiputuskan(id));
  onEvent('penggantian_obat.disetujui', ({ kekosonganId }) => penggantianDisetujui(kekosonganId));
  if (!timer && process.env.NODE_ENV !== 'test') {
    // Ber-kunci lintas instans (core/pekerja.js, N2-32); INSERT IGNORE per jadwal tetap mencegah ganda.
    timer = jadwalkanPekerja('notifikasi-pengingat-obat', 60_000, () => prosesPengingat());
  }
}
