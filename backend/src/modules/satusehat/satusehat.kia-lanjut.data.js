/**
 * Pengumpul data fase KIA_LANJUT (use case ANC_PNC & BBL) untuk satu kunjungan — hasilnya
 * `data.useCase.kiaLanjut`, dibaca builders/kia-lanjut.js:
 *   anc[]        kunjungan ANC pada kunjungan ini (+ baris kehamilan & pemeriksa)       — migrasi 805
 *   nifas[]      kunjungan nifas KF1–KF4 pada kunjungan ini (+ kehamilan & pemeriksa)    — migrasi 805
 *   tdModulImun  Td juga tercatat di modul Imunisasi pada kunjungan ini → Td ANC tidak dikirim (anti-ganda)
 *   bbl          esensial/skrining/KN bayi pada kunjungan bayi ini (kia-neonatal)        — migrasi 806
 *   sentLintas   EpisodeOfCare & observasi per-kehamilan yang sudah terkirim lewat kunjungan lain
 */
import { query } from '../../db/pool.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { dataSatusehatBbl } from '../kia-neonatal/bbl.service.js';
import { kunci } from './builders/fhir-dasar.js';
import { fhirRequest } from './satusehat.client.js';
import { getIntegrasi } from '../../core/integrasi.js';

const parse = (v) => {
  if (v == null || typeof v === 'object') return v;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};

/** @param {{ id:number, pasien_id:number }} k kunjungan */
export async function loadKiaLanjut(k) {
  const [anc, nifas, td] = await Promise.all([
    query(
      `SELECT a.*, n.ihs_id AS pemeriksa_ihs, ${NAMA_NAKES_SQL('n')} AS pemeriksa_nama
         FROM kia_anc a LEFT JOIN nakes n ON n.id = a.pemeriksa_id
        WHERE a.kunjungan_id = ? AND a.pasien_id = ? ORDER BY a.tanggal, a.id`,
      [k.id, k.pasien_id],
    ),
    query(
      `SELECT f.*, n.ihs_id AS pemeriksa_ihs, ${NAMA_NAKES_SQL('n')} AS pemeriksa_nama
         FROM kia_nifas f LEFT JOIN nakes n ON n.id = f.pemeriksa_id
        WHERE f.kunjungan_id = ? AND f.pasien_id = ? ORDER BY f.waktu, f.id`,
      [k.id, k.pasien_id],
    ),
    query(
      `SELECT 1 FROM imunisasi i JOIN imunisasi_vaksin v ON v.id = i.vaksin_id
        WHERE i.kunjungan_id = ? AND v.kode = 'TD' AND i.batal_at IS NULL LIMIT 1`,
      [k.id],
    ),
  ]);
  const idHamil = [...new Set([...anc.map((a) => a.kehamilan_id), ...nifas.map((n) => n.kehamilan_id)].filter(Boolean))];
  const kehamilan = idHamil.length ? await query('SELECT * FROM kia_kehamilan WHERE id IN (?)', [idHamil]) : [];
  const hamilMap = new Map(kehamilan.map((h) => [Number(h.id), { ...h, riwayat_obstetri: parse(h.riwayat_obstetri), kspr_item: parse(h.kspr_item) }]));

  const sentLintas = new Map();
  if (idHamil.length) {
    const rows = await query(
      `SELECT entitas, entitas_id, resource_type, resource_id FROM satusehat_resource
        WHERE entitas_id IN (?) AND (entitas IN ('kia_anc_episode','kia_pnc_episode','kia_anc_episode_selesai','kia_pnc_episode_selesai','kia_anc_episode_luar','kia_pnc_episode_luar') OR entitas LIKE 'kia\\_hamil\\_%')`,
      [idHamil],
    );
    for (const r of rows) {
      // EpisodeOfCare milik fasyankes lain: dirujuk saja — tidak dibuat ulang & tidak ditutup oleh RS ini.
      const luar = /^kia_(anc|pnc)_episode_luar$/.exec(r.entitas);
      if (luar) {
        sentLintas.set(kunci(`kia_${luar[1]}_episode`, r.entitas_id, r.resource_type), r.resource_id);
        sentLintas.set(kunci(`kia_${luar[1]}_episode_selesai`, r.entitas_id, r.resource_type), r.resource_id);
      } else sentLintas.set(kunci(r.entitas, r.entitas_id, r.resource_type), r.resource_id);
    }
  }

  // SATUSEHAT hanya mengizinkan SATU EpisodeOfCare aktif per tipe per pasien (RuleNumber 10109/10110, uji sandbox):
  // bila belum pernah kita kirim, cari dulu yang masih aktif (mis. dibuat fasyankes lain) lalu pakai ID-nya.
  if (idHamil.length) await pakaiEpisodeAktif(k, kehamilan, anc, nifas, sentLintas).catch(() => {});

  const [vTd] = await query("SELECT kfa_kode, nama FROM imunisasi_vaksin WHERE kode = 'TD' LIMIT 1").catch(() => []);
  // Laporan USG obstetri FINAL pada kunjungan ini (modules/usg, migrasi 819) → Observation biometri janin.
  const usg = await query(
    `SELECT u.*, n.ihs_id AS dokter_ihs, ${NAMA_NAKES_SQL('n')} AS dokter_nama
       FROM usg_pemeriksaan u LEFT JOIN nakes n ON n.id = u.dokter_id
      WHERE u.kunjungan_id = ? AND u.pasien_id = ? AND u.jenis = 'OBSTETRI' AND u.status = 'FINAL' ORDER BY u.waktu, u.id`,
    [k.id, k.pasien_id],
  ).catch(() => []);
  const bbl = await dataSatusehatBbl(k.id).catch(() => null);
  const adaBbl = Boolean(bbl && (bbl.esensial || bbl.skrining?.length || bbl.kn?.length));
  return {
    anc: anc.map((a) => ({ ...a, kehamilan: hamilMap.get(Number(a.kehamilan_id)) ?? null })),
    nifas: nifas.map((n) => ({ ...n, kehamilan: n.kehamilan_id ? hamilMap.get(Number(n.kehamilan_id)) ?? null : null })),
    tdModulImun: td.length > 0,
    kfaTd: vTd?.kfa_kode ? { code: vTd.kfa_kode, display: vTd.nama } : null,
    usg: usg.map((u) => ({ ...u, detail: parse(u.detail) ?? {}, hasil_hitung: parse(u.hasil_hitung) ?? {} })),
    bbl: adaBbl ? bbl : null,
    sentLintas,
  };
}

/** Pakai EpisodeOfCare ANC/PNC yang sudah aktif di SATUSEHAT (dicatat ke satusehat_resource agar tidak dicari ulang). */
async function pakaiEpisodeAktif(k, kehamilan, anc, nifas, sentLintas) {
  const perlu = [];
  for (const h of kehamilan) {
    if (anc.some((a) => Number(a.kehamilan_id) === Number(h.id)) && !sentLintas.has(kunci('kia_anc_episode', h.id, 'EpisodeOfCare'))) perlu.push(['ANC', 'kia_anc_episode', h.id]);
    if (nifas.some((n) => Number(n.kehamilan_id) === Number(h.id)) && !sentLintas.has(kunci('kia_pnc_episode', h.id, 'EpisodeOfCare'))) perlu.push(['PNC', 'kia_pnc_episode', h.id]);
  }
  if (!perlu.length) return;
  const cfg = await getIntegrasi('SATUSEHAT');
  if (!cfg?.aktif) return;
  const [p] = await query('SELECT ihs_number FROM pasien WHERE id = ?', [k.pasien_id]);
  if (!p?.ihs_number) return;
  // Cari PER TIPE: pencarian ?patient= saja tidak memuat semua EpisodeOfCare (uji sandbox: PNC tidak muncul).
  const cache = new Map();
  const aktifTipe = async (jenis) => {
    if (!cache.has(jenis)) {
      const res = await fhirRequest('GET', `/EpisodeOfCare?patient=${encodeURIComponent(p.ihs_number)}&type=${jenis}`, undefined, { cfg });
      cache.set(jenis, (res?.entry ?? []).map((e) => e?.resource).filter((r) => r?.resourceType === 'EpisodeOfCare' && r.status === 'active' && /^[A-Za-z0-9\-.]{1,64}$/.test(String(r.id ?? ''))));
    }
    return cache.get(jenis);
  };
  for (const [jenis, entitas, idHamil] of perlu) {
    const eoc = (await aktifTipe(jenis)).find((r) => (r.type ?? []).some((t) => (t.coding ?? []).some((cd) => cd.code === jenis)));
    if (!eoc) continue;
    // Milik RS ini (identifier episode-of-care/{org kita}) → dipakai & boleh ditutup; milik fasyankes lain → dirujuk saja.
    const milikKita = (eoc.identifier ?? []).some((i) => String(i.system ?? '').endsWith(`/episode-of-care/${cfg.konfigurasi.organization_id}`));
    const ent = milikKita ? entitas : `${entitas}_luar`;
    sentLintas.set(kunci(entitas, idHamil, 'EpisodeOfCare'), eoc.id);
    if (!milikKita) sentLintas.set(kunci(`${entitas}_selesai`, idHamil, 'EpisodeOfCare'), eoc.id);
    await query(
      `INSERT INTO satusehat_resource (entitas, entitas_id, resource_type, resource_id, kunjungan_id) VALUES (?, ?, 'EpisodeOfCare', ?, ?)
       ON DUPLICATE KEY UPDATE resource_id = VALUES(resource_id)`,
      [ent, idHamil, eoc.id, k.id],
    );
  }
}
