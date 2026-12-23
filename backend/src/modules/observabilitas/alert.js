/**
 * ALERT BAWAAN OBSERVABILITAS (N2-33) — "antrean macet" & "pekerja latar gagal/macet".
 *
 * Dievaluasi pekerja ber-kunci `observabilitas-alert` tiap 5 menit (satu instans saja) dan
 * manual dari Konsol. Setiap kondisi = satu baris `observabilitas_alert` (AKTIF → PULIH);
 * notifikasi ke admin (pemegang izin `sistem.kelola`):
 *   - realtime ke room `unit:SISTEM` (toast di aplikasi, lihat frontend SistemAlert),
 *   - email (bila integrasi SMTP aktif & pengaturan email_admin) lewat antrean notifikasi,
 * saat alert MUNCUL, NAIK TINGKAT, diulang tiap `ulang_jam` selama masih aktif, dan saat PULIH.
 * Ambang diatur di Konsol Super Admin → Kesehatan Sistem (pengaturan grup `observabilitas`).
 */
import { z } from 'zod';
import { query } from '../../db/pool.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { statusPekerjaDb, statusPekerjaLokal } from '../../core/pekerja.js';
import { ringkasanAntrean } from '../../core/observabilitas.js';
import { emitTo } from '../../realtime/socket.js';
import { SETTING_PERMISSION, SETTING_SCHEMAS, getSetting, invalidateSettingsCache } from '../pengaturan/pengaturan.routes.js';
import { antrikan } from '../notifikasi/notifikasi.service.js';
import { kabariStaf } from '../notif-staf/notif-staf.service.js';

export const SKEMA_AMBANG = z.object({
  aktif: z.boolean().default(true),
  // Umur item jatuh tempo tertua (menit) sebelum antrean dianggap macet. KRITIS bila ≥ 3× ambang.
  satusehat_menit: z.coerce.number().int().min(5).max(1440).default(60),
  bpjs_antrean_menit: z.coerce.number().int().min(5).max(1440).default(30),
  notifikasi_menit: z.coerce.number().int().min(5).max(1440).default(30),
  hl7_keluar_menit: z.coerce.number().int().min(5).max(1440).default(30),
  siem_menit: z.coerce.number().int().min(5).max(1440).default(30),
  // Item gagal permanen dalam 24 jam per antrean.
  gagal_24j_maks: z.coerce.number().int().min(1).max(100000).default(50),
  // Pekerja: gagal berturut-turut & keterlambatan (kelipatan interval) sebelum alert.
  pekerja_gagal_beruntun: z.coerce.number().int().min(1).max(100).default(3),
  pekerja_kelipatan_interval: z.coerce.number().int().min(2).max(50).default(3),
  ulang_jam: z.coerce.number().int().min(1).max(168).default(6),
  email_admin: z.boolean().default(true),
});
SETTING_SCHEMAS.observabilitas = SKEMA_AMBANG;
SETTING_PERMISSION.observabilitas = 'sistem.kelola';
invalidateSettingsCache();

export const ambangObservabilitas = async () => (await getSetting('observabilitas')) ?? SKEMA_AMBANG.parse({});

/** Detik keterlambatan maksimal pekerja (fungsi murni). */
export const batasTerlambatDetik = (intervalDetik, kelipatan) => Math.max(intervalDetik * kelipatan, intervalDetik + 300);

/**
 * Hitung kondisi alert dari data terukur (fungsi MURNI — diuji tanpa DB).
 * @param {{ antrean: any[], pekerja: any[], terdaftar: Array<{nama:string, intervalMs:number|null}>, uptimeDetik: number, ambang: z.infer<typeof SKEMA_AMBANG> }} d
 * @returns {Array<{ kode: string, tingkat: 'PERINGATAN'|'KRITIS', judul: string, pesan: string, nilai: number }>}
 */
export function hitungKondisi({ antrean, pekerja, terdaftar, uptimeDetik, ambang }) {
  const out = [];
  for (const a of antrean) {
    if (!a.tersedia || !a.integrasi_aktif) continue;
    const batasMenit = ambang[`${a.kode}_menit`];
    const menit = Math.floor(a.tertua_detik / 60);
    if (batasMenit && menit >= batasMenit) {
      out.push({
        kode: `ANTREAN:${a.kode}`,
        tingkat: menit >= batasMenit * 3 ? 'KRITIS' : 'PERINGATAN',
        judul: `Antrean ${a.label} macet`,
        pesan: `${a.tertunda} item tertunda; item jatuh tempo tertua belum diproses selama ${menit} menit (ambang ${batasMenit} menit). Periksa koneksi/kredensial integrasi & log integrasi.`,
        nilai: menit,
      });
    }
    if (a.gagal_24j >= ambang.gagal_24j_maks) {
      out.push({
        kode: `ANTREAN_GAGAL:${a.kode}`,
        tingkat: 'PERINGATAN',
        judul: `Banyak kiriman ${a.label} gagal`,
        pesan: `${a.gagal_24j} item gagal permanen dalam 24 jam terakhir (ambang ${ambang.gagal_24j_maks}). Tinjau & kirim ulang dari modul terkait.`,
        nilai: a.gagal_24j,
      });
    }
  }
  const perNama = new Map(pekerja.map((p) => [p.nama, p]));
  for (const p of pekerja) {
    if (Number(p.gagal_beruntun) >= ambang.pekerja_gagal_beruntun) {
      out.push({
        kode: `PEKERJA_GAGAL:${p.nama}`,
        tingkat: 'KRITIS',
        judul: `Pekerja latar "${p.nama}" gagal`,
        pesan: `Gagal ${p.gagal_beruntun}× berturut-turut. Galat terakhir: ${String(p.galat_terakhir ?? '-').slice(0, 200)}`,
        nilai: Number(p.gagal_beruntun),
      });
    }
  }
  // Keterlambatan hanya untuk pekerja yang TERDAFTAR di instans ini (nama lama yang sudah
  // dihapus dari kode tidak memicu alert selamanya).
  for (const t of terdaftar) {
    if (!t.intervalMs) continue;
    const interval = Math.round(t.intervalMs / 1000);
    const batas = batasTerlambatDetik(interval, ambang.pekerja_kelipatan_interval);
    const p = perNama.get(t.nama);
    const sejak = p?.detik_sejak_selesai == null ? null : Number(p.detik_sejak_selesai);
    // Masa tenggang setelah instans ini start: beri kesempatan pekerjanya berjalan dulu (status
    // lama milik instans yang sudah mati tidak langsung memicu alert saat server dimulai ulang).
    const terlambat = uptimeDetik > batas && (sejak == null || sejak > batas);
    if (terlambat) {
      out.push({
        kode: `PEKERJA_MACET:${t.nama}`,
        tingkat: 'PERINGATAN',
        judul: `Pekerja latar "${t.nama}" tidak berjalan`,
        pesan:
          sejak == null
            ? `Belum pernah selesai sejak server berjalan ${Math.round(uptimeDetik / 60)} menit (jadwal tiap ${Math.round(interval / 60) || 1} menit).`
            : `Putaran terakhir selesai ${Math.round(sejak / 60)} menit lalu (jadwal tiap ${Math.round(interval / 60) || 1} menit). Kemungkinan macet atau semua instans mati.`,
        nilai: Math.round((sejak ?? uptimeDetik) / 60),
      });
    }
  }
  return out;
}

async function emailAdmin() {
  return query(
    `SELECT DISTINCT p.email FROM pengguna p JOIN peran r ON r.id = p.peran_id
      WHERE p.aktif = 1 AND p.deleted_at IS NULL AND p.email IS NOT NULL AND p.email <> ''
        AND (JSON_CONTAINS(r.izin, '"sistem.kelola"') OR JSON_CONTAINS(r.izin, '"*"'))
      LIMIT 20`,
  );
}

async function kabari(alert, jenis, ambang) {
  const payload = { id: alert.id, kode: alert.kode, tingkat: alert.tingkat, judul: alert.judul, pesan: alert.pesan, jenis, at: new Date().toISOString() };
  emitTo('unit:SISTEM', 'observabilitas:alert', payload);
  // Lonceng notifikasi staf (modules/notif-staf) pemegang sistem.kelola termasuk Super Admin; ULANG tidak diulang.
  if (jenis !== 'ULANG') {
    kabariStaf({
      jenis: 'ALERT_SISTEM', tingkat: jenis === 'PULIH' ? 'INFO' : alert.tingkat === 'KRITIS' ? 'KRITIS' : 'PENTING',
      judul: jenis === 'PULIH' ? `Pulih: ${alert.judul}` : alert.judul, pesan: alert.pesan, tautan: '/sistem?tab=kesehatan',
      izin: ['sistem.kelola'], termasukPengelola: true, entitas: 'observabilitas_alert', entitasId: alert.id,
      kunci: `alert:${alert.id}:${jenis}:${alert.tingkat}`,
    });
  }
  if (!ambang.email_admin) return 0;
  let smtp = false;
  try {
    smtp = (await getIntegrasi('SMTP')).aktif;
  } catch {
    smtp = false;
  }
  if (!smtp) return 0;
  const label = jenis === 'PULIH' ? 'PULIH' : alert.tingkat;
  let n = 0;
  for (const { email } of await emailAdmin()) {
    const r = await antrikan({
      kanal: 'EMAIL',
      tujuan: email,
      subjek: `[SIMRS ${label}] ${alert.judul}`.slice(0, 150),
      isi: `${jenis === 'PULIH' ? 'Kondisi berikut sudah PULIH' : 'Peringatan otomatis SIMRS'}:\n\n${alert.judul}\n${alert.pesan}\n\nKode: ${alert.kode}\nDetail: Konsol Super Admin → Kesehatan Sistem.`,
      refTipe: 'observabilitas_alert',
      refId: alert.id,
    }).catch(() => ({ id: null }));
    if (r.id) n += 1;
  }
  return n;
}

/**
 * Evaluasi semua kondisi & perbarui tabel alert. Dipanggil di bawah kunci pekerja (satu instans).
 * @returns {Promise<{ aktif: number, baru: number, pulih: number, dinonaktifkan?: boolean }>}
 */
export async function evaluasiAlert() {
  const ambang = await ambangObservabilitas();
  const lama = await query("SELECT *, TIMESTAMPDIFF(SECOND, dikirim_at, NOW()) AS detik_sejak_kirim FROM observabilitas_alert WHERE status = 'AKTIF'");
  if (!ambang.aktif) return { aktif: lama.length, baru: 0, pulih: 0, dinonaktifkan: true };

  const [antrean, pekerjaDb] = await Promise.all([ringkasanAntrean({ segar: true }), statusPekerjaDb()]);
  const terdaftar = statusPekerjaLokal().filter((p) => p.nama !== 'observabilitas-alert');
  const kondisi = hitungKondisi({ antrean, pekerja: pekerjaDb, terdaftar, uptimeDetik: process.uptime(), ambang });

  const aktifPerKode = new Map(lama.map((a) => [a.kode, a]));
  const kodeSekarang = new Set();
  let baru = 0;
  for (const k of kondisi) {
    kodeSekarang.add(k.kode);
    const ada = aktifPerKode.get(k.kode);
    if (!ada) {
      const r = await query(
        "INSERT INTO observabilitas_alert (kode, tingkat, status, judul, pesan, nilai, dikirim_at) VALUES (?, ?, 'AKTIF', ?, ?, ?, NOW())",
        [k.kode.slice(0, 80), k.tingkat, k.judul.slice(0, 150), k.pesan.slice(0, 500), k.nilai],
      );
      baru += 1;
      await kabari({ id: r.insertId, ...k }, 'BARU', ambang);
      continue;
    }
    const naik = ada.tingkat === 'PERINGATAN' && k.tingkat === 'KRITIS';
    const ulang = ada.detik_sejak_kirim == null || Number(ada.detik_sejak_kirim) >= ambang.ulang_jam * 3600;
    await query(
      `UPDATE observabilitas_alert SET tingkat = ?, judul = ?, pesan = ?, nilai = ?, terakhir_dicek = NOW()${naik || ulang ? ', dikirim_at = NOW()' : ''} WHERE id = ?`,
      [k.tingkat, k.judul.slice(0, 150), k.pesan.slice(0, 500), k.nilai, ada.id],
    );
    if (naik || ulang) await kabari({ id: ada.id, ...k }, naik ? 'NAIK' : 'ULANG', ambang);
  }
  let pulih = 0;
  for (const a of lama) {
    if (kodeSekarang.has(a.kode)) continue;
    const r = await query("UPDATE observabilitas_alert SET status = 'PULIH', pulih_at = NOW(), terakhir_dicek = NOW() WHERE id = ? AND status = 'AKTIF'", [a.id]);
    if (r.affectedRows) {
      pulih += 1;
      await kabari(a, 'PULIH', ambang);
    }
  }
  return { aktif: kondisi.length, baru, pulih };
}
