/**
 * KONFIGURASI FASE SATUSEHAT LANJUTAN (paket B3) — Konsol Super Admin → Integrasi → "SATUSEHAT Lanjutan".
 *
 * Memakai kredensial integrasi SATUSEHAT (Organization ID, Client ID/Secret, Base URL). Setiap fase
 * NONAKTIF bawaan dan diaktifkan sendiri-sendiri. Keempat playbook masih berstatus "sedang dalam tahap
 * pengembangan (hanya tersedia di Environment Sandbox)" per 17-11-2026 → UI menampilkan label SANDBOX.
 *
 *   rujukan      Playbook Rujukan Pasien v6.1 (21-08-2026)            — N1-10
 *   kefarmasian  Playbook Pelayanan Kefarmasian v1.3 (28-11-2024)     — N2-15
 *   tte          Playbook Tanda Tangan Elektronik v1.1 (19-10-2026)   — N2-16a
 *   klaim        Playbook Klaim BPJS Kesehatan V2 (24-08-2026)        — N2-16b
 */
import { AppError } from '../../core/errors.js';
import { INTEGRASI_DEF, getIntegrasi, registerTester, requireIntegrasi } from '../../core/integrasi.js';
import { fhirRequest, getToken } from '../satusehat/satusehat.client.js';

export const KODE_LANJUT = 'SATUSEHAT_LANJUT';

export const FASE = {
  rujukan: { label: 'SATUSEHAT Rujukan', playbook: 'Rujukan Pasien', versi: 'v6.1 (21 Agu 2026)', sandbox: true, gap: 'N1-10' },
  kefarmasian: { label: 'Kefarmasian (dokumen resep & Nomor Resep Nasional)', playbook: 'Pelayanan Kefarmasian', versi: 'v1.3 (28 Nov 2024)', sandbox: true, gap: 'N2-15' },
  tte: { label: 'Tanda Tangan Elektronik via SATUSEHAT', playbook: 'Tanda Tangan Elektronik', versi: 'v1.1 (19 Okt 2026)', sandbox: true, gap: 'N2-16a' },
  klaim: { label: 'Klaim BPJS Kesehatan via SATUSEHAT', playbook: 'Pembiayaan Kesehatan Klaim BPJS', versi: 'V2 (24 Agu 2026)', sandbox: true, gap: 'N2-16b' },
};

INTEGRASI_DEF[KODE_LANJUT] = {
  nama: 'SATUSEHAT Lanjutan — Rujukan, Kefarmasian, TTE, Klaim BPJS',
  deskripsi:
    'Fase playbook SATUSEHAT di luar paket inti. Memakai kredensial integrasi SATUSEHAT (aktifkan itu dulu). Keempat playbook masih SANDBOX — aktifkan per fase hanya setelah diuji di lingkungan sandbox.',
  fields: [
    { key: 'fase_rujukan', label: 'Aktifkan SATUSEHAT Rujukan (Playbook v6.1, SANDBOX)', type: 'bool' },
    { key: 'fase_kefarmasian', label: 'Aktifkan Kefarmasian: dokumen resep & Nomor Resep Nasional (v1.3, SANDBOX)', type: 'bool' },
    { key: 'fase_tte', label: 'Aktifkan Tanda Tangan Elektronik via SATUSEHAT (v1.1, SANDBOX)', type: 'bool' },
    { key: 'fase_klaim', label: 'Aktifkan Klaim BPJS Kesehatan via SATUSEHAT (V2, SANDBOX)', type: 'bool' },
    { key: 'kefarmasian_otomatis', label: 'Kefarmasian: kirim dokumen resep otomatis setelah MedicationRequest terkirim', type: 'bool' },
    { key: 'klaim_otomatis', label: 'Klaim: kirim Account/ChargeItem/Invoice otomatis untuk kunjungan BPJS yang selesai', type: 'bool' },
    { key: 'org_bpjs', label: 'Organization ID BPJS Kesehatan di SATUSEHAT (Coverage, identifier asuransi)', type: 'text' },
    { key: 'homepage_url', label: 'Kop resep — homepage RS (DF000001)', type: 'url', placeholder: 'https://rs-anda.id' },
    { key: 'kontak_emergensi_url', label: 'Kop resep — link kontak emergensi (DF000002)', type: 'url', placeholder: 'https://wa.me/62811xxxx' },
    { key: 'konfirmasi_resep_url', label: 'Kop resep — link kontak konfirmasi resep (DF000003)', type: 'url', placeholder: 'https://wa.me/62812xxxx' },
  ],
};

/** Uji koneksi: token SATUSEHAT + Organization RS (+ Master Sarana Index bila fase rujukan aktif). */
registerTester(KODE_LANJUT, async (cfgLanjut) => {
  const ss = await getIntegrasi('SATUSEHAT');
  if (!ss.aktif) return { ok: false, pesan: 'Integrasi SATUSEHAT (kredensial inti) belum aktif — aktifkan itu dulu' };
  await getToken(ss, { force: true });
  const org = ss.konfigurasi.organization_id;
  const res = org ? await fhirRequest('GET', `/Organization/${encodeURIComponent(org)}`, undefined, { cfg: ss }) : null;
  const aktif = Object.keys(FASE).filter((f) => cfgLanjut.konfigurasi?.[`fase_${f}`]);
  return { ok: true, pesan: `Terhubung${res?.name ? ` (${res.name})` : ''}. Fase aktif: ${aktif.length ? aktif.join(', ') : 'belum ada'}.` };
});

/** Status semua fase (untuk UI & worker). */
export async function statusFase() {
  const [ss, lanjut] = await Promise.all([getIntegrasi('SATUSEHAT'), getIntegrasi(KODE_LANJUT)]);
  const k = lanjut.konfigurasi ?? {};
  const fase = Object.fromEntries(
    Object.entries(FASE).map(([kode, f]) => [kode, { ...f, dikonfigurasi: Boolean(k[`fase_${kode}`]), aktif: Boolean(ss.aktif && lanjut.aktif && k[`fase_${kode}`]) }]),
  );
  return {
    satusehat_aktif: ss.aktif,
    lanjut_aktif: lanjut.aktif,
    mode: ss.mode,
    organization_id: ss.konfigurasi?.organization_id ?? null,
    org_bpjs: k.org_bpjs || null,
    kefarmasian_otomatis: Boolean(k.kefarmasian_otomatis),
    klaim_otomatis: Boolean(k.klaim_otomatis),
    tautan_resep: { homepage: k.homepage_url || null, emergensi: k.kontak_emergensi_url || null, konfirmasi: k.konfirmasi_resep_url || null },
    fase,
  };
}

/** Konfigurasi fase aktif; lempar 503 INTEGRASI_NONAKTIF yang jelas bila belum. */
export async function requireFase(kode) {
  const ss = await requireIntegrasi('SATUSEHAT');
  const lanjut = await getIntegrasi(KODE_LANJUT);
  const f = FASE[kode];
  if (!lanjut.aktif || !lanjut.konfigurasi?.[`fase_${kode}`]) {
    throw new AppError(
      503,
      'INTEGRASI_NONAKTIF',
      `${f.label} belum diaktifkan. Super Admin dapat mengaktifkannya di Konsol Sistem → Integrasi → SATUSEHAT Lanjutan (playbook ${f.versi} masih SANDBOX).`,
    );
  }
  if (!ss.konfigurasi?.organization_id) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'Organization ID SATUSEHAT belum diisi (Konsol Sistem → Integrasi → SATUSEHAT)');
  return { ss, lanjut, orgId: ss.konfigurasi.organization_id, k: lanjut.konfigurasi ?? {} };
}

/** Versi "tidak melempar" untuk worker. */
export async function faseAktif(kode) {
  try {
    return await requireFase(kode);
  } catch {
    return null;
  }
}
