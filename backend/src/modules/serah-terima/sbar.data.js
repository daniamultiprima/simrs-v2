/**
 * PENGUMPUL DATA OTOMATIS SBAR dari RME yang sudah ada (tanpa menulis apa pun):
 *   - identitas, bed, DPJP, hari rawat           : kunjungan, pasien, kunjungan_bed, nakes
 *   - diagnosis medis                             : diagnosa + icd10 (kunjungan ini; bila kosong → kunjungan asal IGD)
 *   - masalah keperawatan & tugas tertunda        : askep_rencana AKTIF (+ askep_catatan implementasi pada shift)
 *   - evaluasi askep terakhir                     : askep_catatan EVALUASI
 *   - alergi                                      : pasien_alergi berlaku (migrasi 650), cadangan pasien.alergi
 *   - risiko jatuh                                : asesmen RISIKO_JATUH_MORSE / RISIKO_JATUH_HUMPTY (_skor_<section>)
 *   - TTV & NEWS2 terakhir                        : tanda_vital (decorateTtv — modul rme)
 *   - obat (eMAR)                                 : emar — diberikan pada shift, terlambat, sisa shift, jatuh tempo shift berikutnya
 *   - order penunjang & konsul belum selesai      : order_penunjang, konsul
 *   - ketergantungan terakhir                     : ketergantungan_pasien
 */
import { query, queryOne } from '../../db/pool.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { decorateTtv } from '../rme/ttv.js';
import { hitungUmur, formatDateTime } from '../../utils/date.js';
import { JENDELA_MENIT } from '../emar/module.js';
import { fmtDt, levelRisikoJatuh } from './sbar.calc.js';

const MAKS_DAFTAR = 30;

/**
 * @param {object} k  baris kunjungan (getKunjungan)
 * @param {{ mulai:Date, selesai:Date }} shift  interval shift penyerah
 * @param {{ mulai:Date, selesai:Date } | null} berikut  interval shift penerima
 * @param {Date} [sekarang]
 */
export async function kumpulkanDataSbar(k, shift, berikut, sekarang = new Date(), conn) {
  const mulai = fmtDt(shift.mulai);
  const selesai = fmtDt(shift.selesai);
  // Batas "terlambat": jadwal yang sudah lewat jendela ±60 menit pada saat disusun (maks. akhir shift).
  const acuan = sekarang < shift.selesai ? sekarang : shift.selesai;
  const batasTerlambat = fmtDt(new Date(acuan.getTime() - JENDELA_MENIT * 60_000));
  const kunjunganIds = [k.id, k.kunjungan_asal_id].filter(Boolean);

  const [info, diagnosis, masalah, tugas, evaluasi, alergi, jatuh, ttv, ktg, diberikan, terlambat, sisa, berikutnya, penunjang, konsul] = await Promise.all([
    queryOne(
      `SELECT k.id, k.jenis, k.cara_masuk, k.keluhan_utama, k.waktu_daftar, p.no_rm, p.nama, p.jenis_kelamin, p.tanggal_lahir, p.alergi,
              EXISTS (SELECT 1 FROM pasien_alergi_kajian ak WHERE ak.pasien_id = p.id) AS alergi_nka,
              u.nama AS unit_nama, CONCAT(km.nama, ' / ', tt.kode) AS bed, ${NAMA_NAKES_SQL('dp')} AS dpjp_nama,
              COALESCE((SELECT MIN(kb.masuk_at) FROM kunjungan_bed kb WHERE kb.kunjungan_id = k.id), k.waktu_mulai, k.waktu_daftar) AS tanggal_masuk
         FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id
         LEFT JOIN tempat_tidur tt ON tt.id = k.tempat_tidur_id LEFT JOIN kamar km ON km.id = tt.kamar_id
         LEFT JOIN nakes dp ON dp.id = k.dokter_id
        WHERE k.id = ?`,
      [k.id],
      conn,
    ),
    query(
      `SELECT d.kunjungan_id, d.icd10_kode AS kode, i.nama, d.tipe FROM diagnosa d LEFT JOIN icd10 i ON i.kode = d.icd10_kode
        WHERE d.kunjungan_id IN (?) ORDER BY d.kunjungan_id = ? DESC, d.tipe = 'PRIMER' DESC, d.id LIMIT ${MAKS_DAFTAR}`,
      [kunjunganIds, k.id],
      conn,
    ),
    query(
      `SELECT r.id, r.diagnosa_kode AS kode, d.nama, r.created_at AS sejak FROM askep_rencana r JOIN askep_diagnosa d ON d.kode = r.diagnosa_kode
        WHERE r.kunjungan_id = ? AND r.deleted_at IS NULL AND r.status = 'AKTIF' ORDER BY r.created_at`,
      [k.id],
      conn,
    ),
    query(
      `SELECT r.id, d.nama AS diagnosa FROM askep_rencana r JOIN askep_diagnosa d ON d.kode = r.diagnosa_kode
        WHERE r.kunjungan_id = ? AND r.deleted_at IS NULL AND r.status = 'AKTIF'
          AND NOT EXISTS (SELECT 1 FROM askep_catatan c WHERE c.rencana_id = r.id AND c.jenis = 'IMPLEMENTASI' AND c.deleted_at IS NULL AND c.waktu >= ? AND c.waktu < ?)
        ORDER BY r.created_at`,
      [k.id, mulai, selesai],
      conn,
    ),
    queryOne(
      `SELECT c.waktu, c.s, c.o, c.a, c.p, c.status_masalah FROM askep_catatan c
        WHERE c.kunjungan_id = ? AND c.jenis = 'EVALUASI' AND c.deleted_at IS NULL ORDER BY c.waktu DESC LIMIT 1`,
      [k.id],
      conn,
    ),
    query(
      `SELECT nama_zat, kategori, keparahan, kritikalitas, reaksi FROM pasien_alergi
        WHERE pasien_id = ? AND status_klinis = 'AKTIF' AND status_verifikasi IN ('BELUM_TERKONFIRMASI','TERKONFIRMASI')
        ORDER BY kritikalitas = 'TINGGI' DESC, id LIMIT ${MAKS_DAFTAR}`,
      [k.pasien_id],
      conn,
    ),
    queryOne(
      `SELECT ft.kode, a.waktu, JSON_UNQUOTE(JSON_EXTRACT(a.data, '$._skor_morse')) AS skor_morse, JSON_UNQUOTE(JSON_EXTRACT(a.data, '$._skor_humpty')) AS skor_humpty
         FROM asesmen a JOIN form_template ft ON ft.id = a.template_id
        WHERE a.kunjungan_id IN (?) AND ft.kode IN ('RISIKO_JATUH_MORSE','RISIKO_JATUH_HUMPTY') AND a.deleted_at IS NULL
        ORDER BY a.waktu DESC LIMIT 1`,
      [kunjunganIds],
      conn,
    ),
    queryOne('SELECT * FROM tanda_vital WHERE kunjungan_id = ? AND deleted_at IS NULL ORDER BY waktu DESC, id DESC LIMIT 1', [k.id], conn),
    queryOne(
      `SELECT kp.kategori, DATE_FORMAT(kp.tanggal, '%Y-%m-%d') AS tanggal, s.nama AS shift FROM ketergantungan_pasien kp JOIN sdm_shift s ON s.id = kp.shift_id
        WHERE kp.kunjungan_id = ? ORDER BY kp.mulai_shift DESC LIMIT 1`,
      [k.id],
      conn,
    ),
    queryOne("SELECT COUNT(*) AS n FROM emar WHERE kunjungan_id = ? AND status = 'DIBERIKAN' AND waktu_beri >= ? AND waktu_beri < ?", [k.id, mulai, selesai], conn),
    query(
      `SELECT waktu_jadwal, nama_obat, dosis, rute, is_high_alert FROM emar
        WHERE kunjungan_id = ? AND status = 'DIJADWALKAN' AND waktu_jadwal < ? AND waktu_jadwal >= ? ORDER BY waktu_jadwal LIMIT ${MAKS_DAFTAR}`,
      [k.id, batasTerlambat, fmtDt(new Date(shift.mulai.getTime() - 24 * 3_600_000))],
      conn,
    ),
    query(
      `SELECT waktu_jadwal, nama_obat, dosis, rute, is_high_alert FROM emar
        WHERE kunjungan_id = ? AND status = 'DIJADWALKAN' AND waktu_jadwal >= ? AND waktu_jadwal < ? ORDER BY waktu_jadwal LIMIT ${MAKS_DAFTAR}`,
      [k.id, batasTerlambat, selesai],
      conn,
    ),
    berikut
      ? query(
          `SELECT waktu_jadwal, nama_obat, dosis, rute, is_high_alert FROM emar
            WHERE kunjungan_id = ? AND status = 'DIJADWALKAN' AND waktu_jadwal >= ? AND waktu_jadwal < ? ORDER BY waktu_jadwal LIMIT ${MAKS_DAFTAR}`,
          [k.id, fmtDt(berikut.mulai), fmtDt(berikut.selesai)],
          conn,
        )
      : [],
    query(
      `SELECT o.no_order, o.jenis, o.status, o.prioritas, o.waktu_order,
              (SELECT GROUP_CONCAT(l.nama ORDER BY l.nama SEPARATOR ', ') FROM order_penunjang_item oi JOIN layanan l ON l.id = oi.layanan_id
                WHERE oi.order_id = o.id AND oi.status <> 'BATAL') AS item
         FROM order_penunjang o WHERE o.kunjungan_id = ? AND o.status NOT IN ('SELESAI','BATAL') ORDER BY o.waktu_order LIMIT ${MAKS_DAFTAR}`,
      [k.id],
      conn,
    ),
    query(
      `SELECT ks.no_konsul, ks.status, ks.urgensi, ks.created_at AS waktu, COALESCE(${NAMA_NAKES_SQL('n')}, u.nama, '-') AS tujuan
         FROM konsul ks LEFT JOIN nakes n ON n.id = ks.ke_nakes_id LEFT JOIN unit u ON u.id = ks.ke_unit_id
        WHERE ks.kunjungan_id = ? AND ks.status IN ('DIMINTA','DIBACA') ORDER BY ks.created_at LIMIT ${MAKS_DAFTAR}`,
      [k.id],
      conn,
    ),
  ]);

  // Diagnosis: kunjungan ini; bila belum ada, diagnosis kunjungan asal (IGD → RI).
  const dxIni = diagnosis.filter((d) => Number(d.kunjungan_id) === Number(k.id));
  const dx = (dxIni.length ? dxIni : diagnosis).map(({ kode, nama, tipe }) => ({ kode, nama, tipe }));
  const masuk = info.tanggal_masuk ? new Date(String(info.tanggal_masuk).replace(' ', 'T')) : null;
  const hariRawat = masuk ? Math.max(1, Math.floor((new Date(sekarang.getFullYear(), sekarang.getMonth(), sekarang.getDate()) - new Date(masuk.getFullYear(), masuk.getMonth(), masuk.getDate())) / 86_400_000) + 1) : null;
  const rj = jatuh ? levelRisikoJatuh(jatuh.kode, jatuh.kode === 'RISIKO_JATUH_MORSE' ? jatuh.skor_morse : jatuh.skor_humpty) : null;
  const t = ttv ? decorateTtv(ttv) : null;
  const tidakNull = (r) => ({ ...r, is_high_alert: Boolean(r.is_high_alert) });

  return {
    disusun_at: formatDateTime(sekarang),
    shift: { mulai, selesai, berikut: berikut ? { mulai: fmtDt(berikut.mulai), selesai: fmtDt(berikut.selesai) } : null },
    pasien: {
      nama: info.nama,
      no_rm: info.no_rm,
      jenis_kelamin: info.jenis_kelamin,
      umur: info.tanggal_lahir ? hitungUmur(info.tanggal_lahir, sekarang).teks : null,
      unit_nama: info.unit_nama,
      bed: info.bed,
      dpjp_nama: info.dpjp_nama,
      tanggal_masuk: info.tanggal_masuk,
      hari_rawat: hariRawat,
      cara_masuk: info.cara_masuk ? String(info.cara_masuk).replaceAll('_', ' ').toLowerCase() : null,
      keluhan_utama: info.keluhan_utama,
      alergi_teks: info.alergi,
      // Kajian "tidak ada alergi" (NKA) — membedakan dari status alergi yang belum pernah dikaji.
      alergi_nka: Boolean(Number(info.alergi_nka)),
    },
    diagnosis: dx,
    masalah_keperawatan: masalah.map((m) => ({ kode: m.kode, nama: m.nama, sejak: m.sejak })),
    tugas_tertunda: tugas.map((x) => ({ rencana_id: x.id, diagnosa: x.diagnosa })),
    evaluasi_terakhir: evaluasi ?? null,
    alergi,
    risiko_jatuh: rj ? { ...rj, waktu: jatuh.waktu } : null,
    ttv: t
      ? {
          waktu: t.waktu, sistolik: t.sistolik, diastolik: t.diastolik, nadi: t.nadi, respirasi: t.respirasi, suhu: t.suhu, spo2: t.spo2,
          oksigen_tambahan: Boolean(t.oksigen_tambahan), kesadaran: t.kesadaran, gcs_total: t.gcs_total, skala_nyeri: t.skala_nyeri,
          news2: { skor: t.news2.skor, risiko: t.news2.risiko },
        }
      : null,
    ketergantungan: ktg ?? null,
    obat: {
      diberikan_shift_ini: Number(diberikan?.n ?? 0),
      terlambat: terlambat.map(tidakNull),
      sisa_shift_ini: sisa.map(tidakNull),
      jatuh_tempo_berikut: berikutnya.map(tidakNull),
    },
    penunjang_tertunda: penunjang,
    konsul_tertunda: konsul,
  };
}
