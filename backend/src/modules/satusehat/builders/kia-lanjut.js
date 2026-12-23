/**
 * FASE KIA_LANJUT — Antenatal Care (ANC), Postnatal Care/nifas (PNC) & Bayi Baru Lahir (BBL). Fungsi MURNI.
 *
 * Builder isi resource ada di modul pemilik datanya (diuji di sana):
 *   kia-maternal/satusehat-anc.js   EpisodeOfCare ANC/PNC, Observation ANC & PNC, Immunization Td, Condition perdarahan
 *   kia-neonatal/satusehat-bbl.js   SHK ServiceRequest+Specimen(+TSH), Procedure vitamin K1, Observation KN1–KN3
 * Berkas ini hanya merangkai: sakelar use case (ANC_PNC, BBL), kunci idempoten, dan anti-ganda lintas kunjungan.
 *
 * Kunci idempoten (satusehat_resource.entitas, UNIQUE entitas+id+type):
 *   kia_anc_episode / kia_pnc_episode (id kehamilan)     EpisodeOfCare — sekali per kehamilan, lintas kunjungan
 *   kia_hamil_<LOINC> (id kehamilan)                     G/P/A, HPHT, HPL, TB, BB pra-hamil — sekali per kehamilan
 *   kia_anc_<LOINC|SNOMED> (id kia_anc)                  observasi per kunjungan ANC
 *   kia_anc_td (id kia_anc)                              Immunization Td (tidak dikirim bila Td juga dicatat di modul Imunisasi)
 *   kia_pnc_<kode> / kia_pnc_cond (id kia_nifas)         observasi & Condition nifas
 *
 * Identifier kunjungan ANC (K1M/K1A/K2..K6) & PNC (KF1..KF4) ditambahkan ke Encounter.identifier oleh
 * buildEncounter (identifierKiaEncounter di bawah) saat Encounter dikirim/diperbarui (fase INTI).
 * BELUM: Encounter.episodeOfCare (EpisodeOfCare dibuat setelah Encounter "finished" terkirim) — peringatan.
 * Kedua use case NONAKTIF bawaan: kode kustom ANC & system EpisodeOfCare perlu diuji di sandbox dulu.
 */
import { ancPerluDitutup, episodeOfCare, identifierKunjunganAnc, identifierKunjunganPnc, observasiAnc, observasiPnc } from '../../kia-maternal/satusehat-anc.js';
import { buildBbl } from '../../kia-neonatal/satusehat-bbl.js';
import { observasiUsg } from '../../usg/satusehat-usg.js';
import { bundleOf, prasyaratDasar, refEncounter, refNakes, refPasien } from './fhir-dasar.js';
import { aktif, hasilKosong, pengumpul } from './usecase-dasar.js';

/** Kode observasi sekali per kehamilan (dikirim pada kunjungan ANC pertama yang terkirim). */
const PER_KEHAMILAN = new Set(['11996-6', '11977-6', '69043-8', '8665-2', '11778-8', '8302-2', '56077-1']);
const kodeUtama = (r) => r?.code?.coding?.[0]?.code ?? 'x';

/** Encounter.identifier tambahan (K1M/K1A/K2..K6 · KF1..KF4) bila use case ANC_PNC aktif. */
export function identifierKiaEncounter(data) {
  const u = data?.useCase?.kiaLanjut;
  if (!u || !aktif(data, 'ANC_PNC')) return [];
  const out = [];
  const anc = u.anc?.[0];
  if (anc) out.push(identifierKunjunganAnc(anc.kunjungan_ke, anc.trimester));
  const nf = u.nifas?.[0];
  if (nf) out.push(identifierKunjunganPnc(nf.ke));
  return out;
}

export function buildKiaLanjut(data, ctx) {
  const u = data.useCase?.kiaLanjut;
  const adaMaternal = Boolean(u?.anc?.length || u?.nifas?.length || u?.usg?.length);
  const adaBbl = Boolean(u?.bbl);
  if (!adaMaternal && !adaBbl) return hasilKosong();
  const onMaternal = adaMaternal && aktif(data, 'ANC_PNC');
  const onBbl = adaBbl && aktif(data, 'BBL');
  const warnings = [];
  if (adaMaternal && !onMaternal) warnings.push('Use case ANC/PNC nonaktif (SATUSEHAT → Use Case Program) — data ANC/nifas tidak dikirim');
  if (adaBbl && !onBbl) warnings.push('Use case Bayi Baru Lahir nonaktif (SATUSEHAT → Use Case Program) — data skrining/KN tidak dikirim');
  if (!onMaternal && !onBbl) return hasilKosong(warnings);

  const missing = [];
  prasyaratDasar(data, ctx, missing);
  const encounter = refEncounter(ctx, missing);
  if (missing.length) return { bundle: null, meta: [], warnings, missing };

  // Lintas kunjungan: EpisodeOfCare & observasi per-kehamilan yang terkirim di kunjungan lain tidak diulang.
  const lintas = new Map([...(data.useCase?.sentLintas ?? new Map()), ...(u.sentLintas ?? new Map())]);
  const c = pengumpul(ctx, { useCase: { sentLintas: lintas } });
  const subject = refPasien(data);
  const entri = [];
  const meta = [];

  const patches = [];
  const u_usg = u.usg ?? [];
  if (onMaternal) {
    const sudahEpisode = new Set();
    /**
     * EpisodeOfCare ANC: POST "active" sekali per kehamilan (atau pakai yang sudah aktif di SATUSEHAT — lihat
     * loadKiaLanjut); setelah persalinan/abortus → PUT "finished" sekali (SATUSEHAT menolak POST "finished").
     */
    const episodeAnc = (k) => {
      if (sudahEpisode.has(`ANC${k.id}`)) return;
      sudahEpisode.add(`ANC${k.id}`);
      const ada = c.terkirim('kia_anc_episode', k.id, 'EpisodeOfCare');
      if (!ada) {
        c.add('kia_anc_episode', k.id, episodeOfCare({ kehamilan: k, jenis: 'ANC', orgId: ctx.orgId, patient: subject }));
        return;
      }
      // Penutupan: JSON Patch langsung (uji sandbox: PUT di bundle dianggap "create" → ditolak 10109/10110;
      // PUT langsung → 403). Dijalankan layanan pengirim setelah bundle (lihat satusehat.service.js).
      if (ancPerluDitutup(k) && !c.terkirim('kia_anc_episode_selesai', k.id, 'EpisodeOfCare')) {
        const akhir = episodeOfCare({ kehamilan: k, jenis: 'ANC', orgId: ctx.orgId, patient: subject, id: ada }).period.end;
        if (akhir) {
          patches.push({
            path: `/EpisodeOfCare/${ada}`,
            ops: [{ op: 'replace', path: '/status', value: 'finished' }, { op: 'add', path: '/period/end', value: akhir }],
            meta: { entitas: 'kia_anc_episode_selesai', entitas_id: k.id, resourceType: 'EpisodeOfCare', id: ada },
          });
        }
      }
    };
    for (const a of u.anc ?? []) {
      const k = a.kehamilan;
      if (!k) continue;
      episodeAnc(k);
      const performer = refNakes({ ihs: a.pemeriksa_ihs, nama: a.pemeriksa_nama });
      if (!performer) warnings.push(`ANC ${a.tanggal}: pemeriksa belum memiliki IHS — Observation tanpa performer`);
      const { resources, warnings: w } = observasiAnc({ anc: a, kehamilan: k, subject, encounter, performer, pertama: true, waktu: a.tanggal });
      warnings.push(...w);
      for (const r of resources) {
        const kd = kodeUtama(r);
        if (PER_KEHAMILAN.has(kd)) c.add(`kia_hamil_${kd}`, k.id, r);
        else c.add(`kia_anc_${kd}`, a.id, r);
      }
      // Immunization Td TIDAK dikirim dari form ANC: SATUSEHAT mewajibkan lotNumber & expirationDate
      // (RuleNumber 10306/10307, uji sandbox) yang hanya dicatat modul Imunisasi. imunisasiTd() tetap
      // tersedia untuk riwayat/format, tetapi pengiriman Td = lewat modul Imunisasi.
      if (a.td_diberikan && !u.tdModulImun) warnings.push(`Td ${a.td_diberikan} pada ANC ${a.tanggal}: catat juga di modul Imunisasi (no. batch & kedaluwarsa) agar terkirim ke SATUSEHAT`);
    }
    for (const n of u.nifas ?? []) {
      const k = n.kehamilan;
      // Kunjungan nifas = persalinan sudah terjadi → tutup EpisodeOfCare ANC yang masih aktif (bila pernah dikirim).
      if (k && c.terkirim('kia_anc_episode', k.id, 'EpisodeOfCare')) episodeAnc(k);
      if (k && (k.waktu_persalinan || k.tanggal_selesai) && !sudahEpisode.has(`PNC${k.id}`)) {
        c.add('kia_pnc_episode', k.id, episodeOfCare({ kehamilan: { ...k, waktu_persalinan: k.waktu_persalinan ?? n.waktu_persalinan }, jenis: 'PNC', orgId: ctx.orgId, patient: subject }));
        sudahEpisode.add(`PNC${k.id}`);
      }
      const performer = refNakes({ ihs: n.pemeriksa_ihs, nama: n.pemeriksa_nama });
      const { resources, warnings: w } = observasiPnc({ nifas: n, subject, encounter, performer });
      warnings.push(...w);
      for (const r of resources) c.add(r.resourceType === 'Condition' ? 'kia_pnc_cond' : `kia_pnc_${kodeUtama(r)}`, n.id, r);
    }
    // Laporan USG obstetri FINAL (modules/usg) → Observation biometri janin; kunci idempoten usg_<LOINC> per laporan.
    for (const u of u_usg) {
      const performer = refNakes({ ihs: u.dokter_ihs, nama: u.dokter_nama });
      if (!performer) warnings.push(`USG #${u.id}: dokter penanda tangan belum memiliki IHS — Observation tanpa performer`);
      const hitung = { ...(u.hasil_hitung ?? {}), uk_usg_hari: u.uk_usg_hari ?? u.hasil_hitung?.uk_usg_hari, hpl_usg: u.hpl_usg ?? u.hasil_hitung?.hpl_usg };
      const { resources, warnings: w } = observasiUsg({ usg: u, hitung, subject, encounter, performer });
      warnings.push(...w.filter((x) => !/Hanya USG obstetri|belum final/.test(x)));
      for (const r of resources) c.add(`usg_${kodeUtama(r)}`, u.id, r);
    }
    if (sudahEpisode.size) warnings.push('Encounter.episodeOfCare belum ditautkan ke EpisodeOfCare ANC/PNC (EpisodeOfCare dikirim setelah Encounter)');
  }
  entri.push(...c.entries);
  meta.push(...c.meta);

  if (onBbl) {
    const b = buildBbl({ ...data, ...u.bbl }, { ...ctx, sent: new Set([...(ctx.sent ?? []), ...lintas.keys()]), sentIds: new Map([...(ctx.sentIds ?? new Map()), ...lintas]) });
    warnings.push(...b.warnings);
    if (b.missing?.length) return { bundle: null, meta: [], warnings, missing: b.missing };
    if (b.bundle) {
      entri.push(...b.bundle.entry);
      meta.push(...b.meta);
    }
  }
  if (!entri.length) return { bundle: null, meta: [], warnings, missing: [], patches };
  return { bundle: bundleOf(entri), meta, warnings, missing: [], patches };
}
