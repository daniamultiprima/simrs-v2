/**
 * PEMICU NOTIFIKASI STAF dari event bus internal (core/events.js). Dipasang sekali oleh module.js.
 *
 * Event → penerima:
 *   kunjungan.dibuat   RJ: DPJP (pasien baru di antrean poli) · IGD: DPJP + pemegang igd.layani di unit IGD
 *                      (perlu triase) · RI: DPJP + pemegang rawat_inap.layani di ruang tsb (pasien masuk ruangan)
 *   penunjang.selesai  dokter pengirim + DPJP — hasil selesai; KRITIS bila ada nilai LL/HH (lab)
 *   resep.status       DIKIRIM → pemegang farmasi.telaah / farmasi.serah di depo (resep baru; CITO = PENTING)
 *                      DITELAAH dengan catatan apoteker → dokter penulis resep
 *   tagihan.final      FINAL dengan sisa bayar > 0 → pemegang kasir.bayar
 *   klaim.status       KODING → klaim.koding · PENDING/DISPUTE/TIDAK_LAYAK → klaim.koding & klaim.kelola
 *   darah.reaksi       reaksi transfusi → DPJP (KRITIS)
 *   tte.ditandatangani pengunggah dokumen
 * Pemicu langsung (bukan event): konsul masuk/dijawab (modules/konsul), dokumen menunggu TTE
 * (modules/tte), cuti diajukan (modules/sdm/pengajuan.js), alert observabilitas
 * (modules/observabilitas/alert.js); pekerja di module.js: STR/SIP akan kedaluwarsa, integrasi gagal.
 */
import { onEvent } from '../../core/events.js';
import { query, queryOne } from '../../db/pool.js';
import { kirimNotifStaf, labelPasien } from './notif-staf.service.js';
import { SUKSES_SQL } from '../monitor-integrasi/monitor.sql.js';

const SELECT_KUNJUNGAN = `SELECT k.id, k.no_registrasi, k.jenis, k.unit_id, k.dokter_id, u.nama AS unit_nama,
       p.nama AS pasien_nama, p.no_rm, p.is_rahasia
  FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id LEFT JOIN unit u ON u.id = k.unit_id WHERE k.id = ?`;

const LABEL_PENUNJANG = { LAB: 'laboratorium', RADIOLOGI: 'radiologi', PA: 'patologi anatomi', MIKRO: 'mikrobiologi', ENDOSKOPI: 'endoskopi' };

let terpasang = false;

export function pasangPemicuNotif() {
  if (terpasang) return;
  terpasang = true;

  onEvent('kunjungan.dibuat', async ({ kunjunganId }) => {
    const k = await queryOne(SELECT_KUNJUNGAN, [kunjunganId]);
    if (!k) return;
    const pasien = labelPasien(k);
    const dasar = { jenis: 'PASIEN_BARU', tautan: `/kunjungan/${k.id}`, entitas: 'kunjungan', entitasId: k.id, kunci: `kunjungan:${k.id}:baru` };
    const nakesIds = k.dokter_id ? [k.dokter_id] : [];
    if (k.jenis === 'IGD') {
      await kirimNotifStaf({ ...dasar, tingkat: 'PENTING', judul: 'Pasien baru di IGD — perlu triase', pesan: `${pasien} · ${k.no_registrasi}`, nakesIds, izin: ['igd.layani'], unitId: k.unit_id });
    } else if (k.jenis === 'RI') {
      await kirimNotifStaf({ ...dasar, judul: `Pasien baru masuk ${k.unit_nama ?? 'ruang rawat'}`, pesan: `${pasien} · ${k.no_registrasi}`, nakesIds, izin: ['rawat_inap.layani'], unitId: k.unit_id });
    } else if (nakesIds.length) {
      await kirimNotifStaf({ ...dasar, judul: `Pasien baru di antrean ${k.unit_nama ?? 'poli'} Anda`, pesan: `${pasien} · ${k.no_registrasi}`, nakesIds });
    }
  });

  onEvent('penunjang.selesai', async ({ orderId }) => {
    const o = await queryOne(
      `SELECT o.id, o.no_order, o.jenis, o.kunjungan_id, o.dokter_pengirim_id, k.dokter_id, p.nama AS pasien_nama, p.no_rm, p.is_rahasia,
              (SELECT COUNT(*) FROM order_penunjang_item oi JOIN hasil_lab h ON h.order_item_id = oi.id
                WHERE oi.order_id = o.id AND oi.status <> 'BATAL' AND h.flag IN ('LL','HH')) AS kritis
         FROM order_penunjang o JOIN kunjungan k ON k.id = o.kunjungan_id JOIN pasien p ON p.id = k.pasien_id WHERE o.id = ?`,
      [orderId],
    );
    if (!o) return;
    const nakesIds = [o.dokter_pengirim_id, o.dokter_id].filter(Boolean);
    if (!nakesIds.length) return;
    const kritis = Number(o.kritis) > 0;
    const label = LABEL_PENUNJANG[o.jenis] ?? String(o.jenis).toLowerCase();
    await kirimNotifStaf({
      jenis: kritis ? 'HASIL_KRITIS' : 'HASIL_PENUNJANG',
      tingkat: kritis ? 'KRITIS' : 'INFO',
      judul: kritis ? `Hasil ${label} KRITIS (${o.kritis} parameter)` : `Hasil ${label} selesai`,
      pesan: `${labelPasien(o)} · ${o.no_order}`,
      tautan: `/kunjungan/${o.kunjungan_id}`,
      nakesIds,
      entitas: 'order_penunjang',
      entitasId: o.id,
      kunci: `penunjang:${o.id}:selesai`,
    });
  });

  onEvent('resep.status', async ({ resepId, depoId, status }) => {
    if (status !== 'DIKIRIM' && status !== 'DITELAAH') return;
    const r = await queryOne(
      `SELECT r.id, r.no_resep, r.is_cito, r.dokter_id, r.kunjungan_id, r.telaah, d.nama AS depo_nama, p.nama AS pasien_nama, p.no_rm, p.is_rahasia
         FROM resep r LEFT JOIN unit d ON d.id = r.depo_id LEFT JOIN pasien p ON p.id = r.pasien_id WHERE r.id = ?`,
      [resepId],
    );
    if (!r) return;
    if (status === 'DIKIRIM') {
      await kirimNotifStaf({
        jenis: 'RESEP_BARU',
        tingkat: Number(r.is_cito) ? 'PENTING' : 'INFO',
        judul: `${Number(r.is_cito) ? 'Resep CITO' : 'Resep baru'} ${r.no_resep}`,
        pesan: `${labelPasien(r)}${r.depo_nama ? ` · ${r.depo_nama}` : ''}`,
        tautan: '/farmasi',
        izin: ['farmasi.telaah', 'farmasi.serah'],
        unitId: depoId,
        entitas: 'resep',
        entitasId: r.id,
        kunci: `resep:${r.id}:baru`,
      });
      return;
    }
    let telaah = r.telaah;
    if (typeof telaah === 'string') {
      try {
        telaah = JSON.parse(telaah);
      } catch {
        telaah = null;
      }
    }
    const catatan = typeof telaah?.catatan === 'string' ? telaah.catatan.trim() : '';
    if (!catatan || !r.dokter_id) return;
    await kirimNotifStaf({
      jenis: 'RESEP_TELAAH',
      tingkat: 'PENTING',
      judul: `Catatan telaah apoteker — ${r.no_resep}`,
      pesan: `${labelPasien(r)}: ${catatan}`,
      tautan: r.kunjungan_id ? `/kunjungan/${r.kunjungan_id}` : null,
      nakesIds: [r.dokter_id],
      entitas: 'resep',
      entitasId: r.id,
      kunci: `resep:${r.id}:telaah`,
    });
  });

  onEvent('tagihan.final', async ({ tagihanId }) => {
    const t = await queryOne(
      `SELECT t.id, t.no_tagihan, t.status, (t.total - t.diskon - t.ditanggung - t.dibayar) AS sisa, p.nama AS pasien_nama, p.no_rm, p.is_rahasia
         FROM tagihan t LEFT JOIN kunjungan k ON k.id = t.kunjungan_id LEFT JOIN pasien p ON p.id = k.pasien_id WHERE t.id = ?`,
      [tagihanId],
    );
    if (!t || t.status !== 'FINAL' || !(Number(t.sisa) > 0)) return;
    await kirimNotifStaf({
      jenis: 'TAGIHAN_SIAP',
      judul: `Tagihan siap dibayar — ${t.no_tagihan}`,
      pesan: `${labelPasien(t)} · sisa Rp ${Math.round(Number(t.sisa)).toLocaleString('id-ID')}`,
      tautan: '/kasir',
      izin: ['kasir.bayar'],
      entitas: 'tagihan',
      entitasId: t.id,
      kunci: `tagihan:${t.id}:final`,
    });
  });

  onEvent('klaim.status', async ({ klaimId, kunjunganId, status }) => {
    const masalah = ['PENDING', 'DISPUTE', 'TIDAK_LAYAK'].includes(status);
    if (status !== 'KODING' && !masalah) return;
    const k = await queryOne(`SELECT kl.no_sep, k.no_registrasi, p.nama AS pasien_nama, p.no_rm, p.is_rahasia
                                FROM klaim kl JOIN kunjungan k ON k.id = kl.kunjungan_id JOIN pasien p ON p.id = k.pasien_id WHERE kl.id = ?`, [klaimId]);
    if (!k) return;
    const label = { PENDING: 'pending (perlu dilengkapi)', DISPUTE: 'dispute', TIDAK_LAYAK: 'tidak layak' }[status];
    await kirimNotifStaf({
      jenis: masalah ? 'KLAIM_DIKEMBALIKAN' : 'KLAIM_KODING',
      tingkat: masalah ? 'PENTING' : 'INFO',
      judul: masalah ? `Klaim ${label}` : 'Klaim siap dikoding',
      pesan: `${labelPasien(k)} · ${k.no_sep ?? k.no_registrasi}`,
      tautan: `/klaim/${kunjunganId}`,
      izin: masalah ? ['klaim.koding', 'klaim.kelola'] : ['klaim.koding'],
      entitas: 'klaim',
      entitasId: klaimId,
      kunci: `klaim:${klaimId}:${status}`,
    });
  });

  onEvent('darah.reaksi', async ({ transfusiId, kunjunganId }) => {
    const k = kunjunganId ? await queryOne(SELECT_KUNJUNGAN, [kunjunganId]) : null;
    if (!k?.dokter_id) return;
    await kirimNotifStaf({
      jenis: 'REAKSI_TRANSFUSI',
      tingkat: 'KRITIS',
      judul: 'Reaksi transfusi dilaporkan',
      pesan: `${labelPasien(k)} · ${k.no_registrasi}`,
      tautan: `/kunjungan/${k.id}`,
      nakesIds: [k.dokter_id],
      entitas: 'darah_transfusi',
      entitasId: transfusiId,
      kunci: `transfusi:${transfusiId}:reaksi`,
    });
  });

  onEvent('tte.ditandatangani', async ({ dokumenId }) => {
    const d = await queryOne('SELECT id, judul, created_by, penandatangan_id FROM tte_dokumen WHERE id = ?', [dokumenId]);
    if (!d?.created_by || Number(d.created_by) === Number(d.penandatangan_id)) return;
    await kirimNotifStaf({
      jenis: 'TTE_SELESAI',
      judul: 'Dokumen sudah ditandatangani',
      pesan: d.judul,
      tautan: '/tte',
      penggunaIds: [d.created_by],
      entitas: 'tte_dokumen',
      entitasId: d.id,
      kunci: `tte:${d.id}:ttd`,
    });
  });
}

/** STR/SIP/SIK kedaluwarsa ≤ 30 hari: SDM (sdm.kelola) + pegawai ybs. Satu kali per ambang (30/7/0 hari). */
export async function periksaKredensial() {
  const rows = await query(
    `SELECT k.id, k.jenis, k.nomor, DATEDIFF(k.berlaku_sampai, CURDATE()) AS sisa, p.id AS pegawai_id, p.nama, p.pengguna_id
       FROM sdm_kredensial k JOIN sdm_pegawai p ON p.id = k.pegawai_id
      WHERE k.deleted_at IS NULL AND p.aktif = 1 AND p.deleted_at IS NULL AND k.jenis IN ('STR','SIP','SIK')
        AND k.berlaku_sampai IS NOT NULL AND k.berlaku_sampai <= DATE_ADD(CURDATE(), INTERVAL 30 DAY)
        AND k.berlaku_sampai >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)
      LIMIT 500`,
  );
  let n = 0;
  for (const k of rows) {
    const sisa = Number(k.sisa);
    const ambang = sisa <= 0 ? '0' : sisa <= 7 ? '7' : '30';
    n += await kirimNotifStaf({
      jenis: 'KREDENSIAL_KEDALUWARSA',
      tingkat: sisa <= 7 ? 'PENTING' : 'INFO',
      judul: sisa < 0 ? `${k.jenis} sudah kedaluwarsa` : sisa === 0 ? `${k.jenis} kedaluwarsa hari ini` : `${k.jenis} kedaluwarsa dalam ${sisa} hari`,
      pesan: `${k.nama} · No. ${k.nomor}`,
      tautan: '/sdm/kredensial',
      izin: ['sdm.kelola'],
      penggunaIds: k.pengguna_id ? [k.pengguna_id] : [],
      entitas: 'sdm_kredensial',
      entitasId: k.id,
      kunci: `kredensial:${k.id}:${ambang}`,
    });
  }
  return { kredensial: rows.length, notifikasi: n };
}

const KODE_PANTAU = ['BPJS_VCLAIM', 'BPJS_ANTREAN', 'BPJS_APLICARES', 'BPJS_APOTEK', 'EKLAIM', 'SATUSEHAT'];

/**
 * Integrasi BPJS/SATUSEHAT gagal beruntun: ≥ 5 panggilan gagal dan ≥ 50% gagal dalam 15 menit
 * terakhir → pemegang sistem.integrasi (termasuk Super Admin). Satu notifikasi per layanan per jam.
 */
export async function periksaIntegrasiGagal() {
  const rows = await query(
    `SELECT l.kode, COUNT(*) AS total, SUM(NOT ${SUKSES_SQL}) AS gagal,
            SUBSTRING_INDEX(GROUP_CONCAT(IF(${SUKSES_SQL}, NULL, l.pesan) ORDER BY l.id DESC SEPARATOR '\\n'), '\\n', 1) AS pesan_terakhir
       FROM integrasi_log l
      WHERE l.created_at >= DATE_SUB(NOW(), INTERVAL 15 MINUTE) AND l.kode IN (${KODE_PANTAU.map(() => '?').join(',')})
        AND COALESCE(l.method, '') NOT IN ('TEST','PERINGATAN')
      GROUP BY l.kode`,
    KODE_PANTAU,
  );
  const jam = new Date().toISOString().slice(0, 13);
  let n = 0;
  for (const r of rows) {
    const gagal = Number(r.gagal);
    if (gagal < 5 || gagal / Number(r.total) < 0.5) continue;
    n += await kirimNotifStaf({
      jenis: 'INTEGRASI_GAGAL',
      tingkat: 'PENTING',
      judul: `Integrasi ${r.kode} banyak gagal`,
      pesan: `${gagal} dari ${r.total} panggilan gagal dalam 15 menit terakhir${r.pesan_terakhir ? ` · ${String(r.pesan_terakhir).slice(0, 200)}` : ''}`,
      tautan: `/monitor-integrasi?tab=log&kode=${r.kode}&status=gagal`,
      izin: ['sistem.integrasi'],
      termasukPengelola: true,
      kunci: `integrasi-gagal:${r.kode}:${jam}`,
    });
  }
  return { notifikasi: n };
}
