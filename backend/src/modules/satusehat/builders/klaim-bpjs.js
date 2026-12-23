/**
 * SATUSEHAT PEMBIAYAAN KESEHATAN — KLAIM BPJS KESEHATAN, Playbook V2 (24-08-2026, SANDBOX), fungsi MURNI.
 * Sumber: https://satusehat.kemkes.go.id/platform/docs/id/interoperability/klaim-bpjs/ + berkas playbook
 * (Bab C.1–C.8, Lampiran 1–3, dibaca 2026-11-17) + profil id-fhir (simplifier.net/id-fhir: ChargeItem
 * extension unitPrice/totalPrice, Coverage extension primaryCareProvider). Diuji di tests/satusehat-b3.test.js.
 *
 *   Coverage (dikirim BPJS-K)     GET Coverage?patient={IHS}&identifier=https://sys-ids.kemkes.go.id/insurance-subscriber/{Org BPJS}|{No. kartu}
 *                                 status active|cancelled, class group (Lampiran 1) & class (1/2/3)
 *   CoverageEligibilityRequest    identifier https://sys-ids.kemkes.go.id/insurance-number/{org} (No. kartu, period = tgl SEP),
 *                                 facility Location, insurance.coverage, patient, enterer Practitioner,
 *                                 item.diagnosis ICD-10 (diagnosa awal), contained QuestionnaireResponse
 *                                 https://fhir.kemkes.go.id/Questionnaire/Q0006 (linkId 1–14, Tabel 3)
 *   CoverageEligibilityResponse   No. SEP: identifier system http://sys-ids.kemkes.go.id/jkn-claim-number
 *   Account                       type v3-ActCode PBILLACCT "patient billing account", subject Patient,
 *                                 servicePeriod, coverage.coverage + priority; lalu PATCH Encounter.account
 *   ChargeItem                    code KFA (http://sys-ids.kemkes.go.id/kfa) | KPTL (http://terminology.kemkes.go.id/CodeSystem/kptl),
 *                                 quantity.value, extension unitPrice & totalPrice (valueMoney IDR), performer.actor Practitioner
 *   Invoice                       status issued, lineItem.chargeItemReference + priceComponent type surcharge
 *                                 (code KFA/KPTL, amount IDR), totalNet IDR
 *   ClaimResponse                 dikirim BPJS-K (purifikasi/verifikasi); excess pasien = item.adjudication category copay
 *
 * ASUMSI (dicatat di laporan):
 *   - Placeholder {{organization-ihs-number}} pada identifier eligibilitas & {{Org_id_Asuransi}} = Organization ID
 *     BPJS-K di SATUSEHAT (diisi di Konsol → Integrasi → SATUSEHAT Lanjutan).
 *   - QuestionnaireResponse Q0006 dirujuk dari CoverageEligibilityRequest.supportingInfo (contained wajib dirujuk);
 *     purpose "validation" (elemen wajib R4; playbook tidak menyebut nilai); insurer = Organization BPJS-K.
 *   - Account tidak diberi identifier (system resmi tidak dipublikasikan); ChargeItem.performer.function
 *     (Lampiran 3) belum dikirim karena SIMRS belum memetakan spesialisasi nakes ke kode SNOMED Lampiran 3.
 *   - Invoice.totalNet = jumlah lineItem yang terkirim (item tanpa kode KPTL/KFA tidak dapat dikirim).
 *   - Webhook (eligibilitas & ClaimResponse) belum dipublikasikan spesifikasinya → SIMRS memantau dengan GET.
 */
import { CS, fhirDate, fhirDateTime } from '../fhir.util.js';
import { clean, ref } from './fhir-dasar.js';

export const EXT_KLAIM = {
  unitPrice: 'https://fhir.kemkes.go.id/r4/StructureDefinition/unitPrice',
  totalPrice: 'https://fhir.kemkes.go.id/r4/StructureDefinition/totalPrice',
};
export const SIS_KLAIM = {
  subscriber: (orgBpjs) => `https://sys-ids.kemkes.go.id/insurance-subscriber/${orgBpjs}`,
  insuranceNumber: (org) => `https://sys-ids.kemkes.go.id/insurance-number/${org}`,
  sep: 'http://sys-ids.kemkes.go.id/jkn-claim-number',
  q0006: 'https://fhir.kemkes.go.id/Questionnaire/Q0006',
  orgType: 'http://terminology.kemkes.go.id/CodeSystem/organization-type',
  poli: 'http://terminology.kemkes.go.id/CodeSystem/clinical-speciality',
  wilayah: 'http://sys-ids.kemkes.go.id/administrative-area',
};
export const KODE_SISTEM = { KPTL: CS.kptl, KFA: CS.kfa };
const IDR = (v) => ({ value: Math.round(Number(v) * 100) / 100, currency: 'IDR' });

/** Path pencarian Coverage peserta BPJS-K (Bab C.2). */
export function pathCariCoverage({ pasienIhs, orgBpjs, noKartu }) {
  const id = `${SIS_KLAIM.subscriber(orgBpjs)}|${noKartu ?? ''}`;
  return `/Coverage?patient=${encodeURIComponent(pasienIhs)}&identifier=${encodeURIComponent(id)}`;
}

/** Pilih Coverage aktif yang cocok dengan No. kartu (bila ada). */
export function pilihCoverage(bundle, noKartu) {
  const list = (bundle?.entry ?? []).map((e) => e?.resource).filter((r) => r?.resourceType === 'Coverage' && r.id);
  const aktif = list.filter((r) => r.status === 'active');
  const cocok = aktif.find((r) => noKartu && String(r.subscriberId ?? '') === String(noKartu)) ?? aktif[0] ?? null;
  if (!cocok) return null;
  const kelas = (cocok.class ?? []).find((c) => (c.type?.coding ?? []).some((x) => x.code === 'class'));
  const grup = (cocok.class ?? []).find((c) => (c.type?.coding ?? []).some((x) => x.code === 'group'));
  return { id: cocok.id, status: cocok.status, subscriberId: cocok.subscriberId ?? null, kelas: kelas?.value ?? null, kelas_nama: kelas?.name ?? null, jenis_peserta: grup?.name ?? grup?.value ?? null };
}

/** Account pasien (Tabel 5). */
export function buildAccount({ orgId, pasien, coverageId, mulai, selesai, noRegistrasi }) {
  return clean({
    resourceType: 'Account',
    status: 'active',
    type: { coding: [{ system: CS.actCode, code: 'PBILLACCT', display: 'patient billing account' }] },
    name: `Akun BPJS-K kunjungan ${noRegistrasi}`,
    subject: [ref('Patient', pasien.ihs, pasien.nama)],
    servicePeriod: { start: fhirDateTime(mulai), end: fhirDateTime(selesai) ?? undefined },
    coverage: [{ coverage: ref('Coverage', coverageId), priority: 1 }],
    owner: ref('Organization', orgId),
  });
}

/**
 * ChargeItem per item tagihan (Tabel 7).
 * @param {{ kodeSistem:'KPTL'|'KFA', kode:string, display:string, qty:number, harga:number, waktu:string,
 *           performer?:{ihs?:string,nama?:string}|null }} item
 */
export function buildChargeItem({ orgId, pasien, encounterId, accountId, item, status = 'billable' }) {
  const total = Number(item.qty) * Number(item.harga);
  return clean({
    resourceType: 'ChargeItem',
    extension: [
      { url: EXT_KLAIM.unitPrice, valueMoney: IDR(item.harga) },
      { url: EXT_KLAIM.totalPrice, valueMoney: IDR(total) },
    ],
    status,
    code: { coding: [{ system: KODE_SISTEM[item.kodeSistem], code: item.kode, display: item.display }] },
    subject: ref('Patient', pasien.ihs, pasien.nama),
    context: ref('Encounter', encounterId),
    occurrenceDateTime: fhirDateTime(item.waktu),
    performer: item.performer?.ihs ? [{ actor: ref('Practitioner', item.performer.ihs, item.performer.nama ?? undefined) }] : undefined,
    performingOrganization: ref('Organization', orgId),
    quantity: { value: Number(item.qty) },
    enteredDate: fhirDateTime(item.waktu),
    account: accountId ? [ref('Account', accountId)] : undefined,
  });
}

/** Invoice saat pulang (Tabel 8). lines: [{ chargeItemId, kodeSistem, kode, display, total }] */
export function buildInvoice({ orgId, pasien, accountId, lines, tanggal }) {
  const total = lines.reduce((s, l) => s + Number(l.total), 0);
  return clean({
    resourceType: 'Invoice',
    status: 'issued',
    subject: ref('Patient', pasien.ihs, pasien.nama),
    date: fhirDateTime(tanggal),
    issuer: ref('Organization', orgId),
    account: accountId ? ref('Account', accountId) : undefined,
    lineItem: lines.map((l, i) => ({
      sequence: i + 1,
      chargeItemReference: { reference: `ChargeItem/${l.chargeItemId}` },
      priceComponent: [{ type: 'surcharge', code: { coding: [{ system: KODE_SISTEM[l.kodeSistem], code: l.kode, display: l.display }] }, amount: IDR(l.total) }],
    })),
    totalNet: IDR(total),
  });
}

// ---- Eligibilitas peserta (Bab C.3) ---------------------------------------------------------------
const qItem = (linkId, text, answer, item) => clean({ linkId, text, answer: answer ? [answer] : undefined, item });
const bool = (v) => ({ valueBoolean: Boolean(v) });

/**
 * CoverageEligibilityRequest + QuestionnaireResponse Q0006 (22 variabel Tabel 3).
 * @param {object} p  data kunjungan + isian petugas
 * @returns {{ resource: object|null, errors: string[] }}
 */
export function buildEligibilityRequest(p) {
  const errors = [];
  if (!p.orgId) errors.push('Organization ID SATUSEHAT belum diisi');
  if (!p.orgBpjs) errors.push('Organization ID BPJS-K di SATUSEHAT belum diisi (Konsol → Integrasi → SATUSEHAT Lanjutan)');
  if (!p.pasien?.ihs) errors.push('Pasien belum memiliki IHS Number');
  if (!/^\d{13}$/.test(String(p.noKartu ?? ''))) errors.push('No. kartu BPJS-K harus 13 digit');
  if (!p.coverageId) errors.push('Coverage peserta belum ditemukan (cari kepesertaan dulu)');
  if (!p.locationId) errors.push('Location unit pelayanan belum terdaftar di SATUSEHAT');
  if (!p.petugas?.ihs) errors.push('Petugas pembuat SEP belum tertaut ke nakes ber-IHS');
  if (!p.diagnosaAwal?.kode) errors.push('Diagnosa awal (ICD-10) wajib diisi');
  if (!['RI', 'RJ'].includes(p.jenisPelayanan)) errors.push('Jenis pelayanan harus RI atau RJ');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p.tanggalSep ?? ''))) errors.push('Tanggal SEP tidak valid');
  if (p.jenisPelayanan === 'RJ' && !p.poli?.kode) errors.push('Poli tujuan wajib diisi untuk rawat jalan');
  if (p.kll?.jaminan && !p.kll?.tanggal) errors.push('Tanggal kejadian KLL wajib diisi bila dijamin KLL');
  if (p.kll?.suplesi && !p.kll?.noSepSuplesi) errors.push('No. SEP suplesi wajib diisi bila suplesi');
  if (errors.length) return { resource: null, errors };

  const items = [
    qItem('1', 'Jenis Pelayanan', {
      valueCoding: p.jenisPelayanan === 'RI' ? { system: CS.actCode, code: 'IMP', display: 'inpatient encounter' } : { system: CS.actCode, code: 'AMB', display: 'ambulatory' },
    }),
  ];
  if (p.rujukan?.nomor) {
    const r = p.rujukan;
    items.push(
      qItem('2', 'Rujukan', null, [
        r.asal ? qItem('2.1', 'Asal Rujukan', { valueCoding: { system: SIS_KLAIM.orgType, code: r.asal, display: r.asal === 'FKTP' ? 'Fasilitas Kesehatan Tingkat 1' : 'Fasilitas Kesehatan Tingkat 2' } }) : null,
        r.tanggal ? qItem('2.2', 'Tanggal Rujukan', { valueDate: r.tanggal }) : null,
        qItem('2.3', 'Nomor Rujukan', { valueString: r.nomor }),
        r.ppkOrgId ? qItem('2.4', 'PPK Rujukan', { valueCoding: { system: `http://sys-ids.kemkes.go.id/organization/${r.ppkOrgId}`, code: r.ppkOrgId, display: r.ppkNama ?? r.ppkOrgId } }) : null,
      ].filter(Boolean)),
    );
  }
  if (p.catatan) items.push(qItem('3', 'Catatan Peserta', { valueString: p.catatan }));
  if (p.poli?.kode) {
    items.push(
      qItem('4', 'Poli', null, [
        qItem('4.1', 'Tujuan', { valueCoding: { system: SIS_KLAIM.poli, code: p.poli.kode, display: p.poli.nama ?? p.poli.kode } }),
        qItem('4.2', 'Eksekutif', bool(p.poli.eksekutif)),
      ]),
    );
  }
  items.push(qItem('5', 'CoB', bool(p.cob)), qItem('6', 'Katarak', bool(p.katarak)), qItem('7', 'Jaminan Kecelakaan Lalu Lintas', bool(p.kll?.jaminan)));
  if (p.kll?.jaminan) {
    if (p.kll.penjaminOrgId) items.push(qItem('8', 'Penjamin Kecelakaan Lalu Lintas', { valueReference: ref('Organization', p.kll.penjaminOrgId) }));
    items.push(qItem('9', 'Tanggal Kejadian Kecelakaan Lalu Lintas', { valueDate: p.kll.tanggal }));
    if (p.kll.keterangan) items.push(qItem('10', 'Keterangan Kecelakaan Lalu Lintas', { valueString: p.kll.keterangan }));
    items.push(qItem('11', 'Suplesi', bool(p.kll.suplesi)));
    if (p.kll.suplesi) items.push(qItem('12', 'Nomor SEP Suplesi', { valueString: p.kll.noSepSuplesi }));
    const wil = [
      ['13.1', 'Kode Provinsi', p.kll.provinsi],
      ['13.2', 'Kode Kabupaten', p.kll.kabupaten],
      ['13.3', 'Kode Kecamatan', p.kll.kecamatan],
    ].filter(([, , v]) => v);
    if (wil.length) items.push(qItem('13', 'Lokasi Kecelakaan', null, wil.map(([id, t, v]) => qItem(id, t, { valueCoding: { system: SIS_KLAIM.wilayah, code: v } }))));
  }
  if (p.skdp?.nomor) {
    items.push(
      qItem('14', 'SKDP', null, [
        qItem('14.1', 'Nomor Surat Kontrol', { valueString: p.skdp.nomor }),
        p.skdp.dpjp?.ihs ? qItem('14.2', 'Kode DPJP', { valueReference: ref('Practitioner', p.skdp.dpjp.ihs, p.skdp.dpjp.nama) }) : null,
      ].filter(Boolean)),
    );
  }
  const qr = clean({
    resourceType: 'QuestionnaireResponse',
    id: 'q0006',
    questionnaire: SIS_KLAIM.q0006,
    status: 'completed',
    subject: ref('Patient', p.pasien.ihs, p.pasien.nama),
    authored: fhirDateTime(p.waktu ?? new Date()),
    item: items,
  });
  const resource = clean({
    resourceType: 'CoverageEligibilityRequest',
    contained: [qr],
    identifier: [{ system: SIS_KLAIM.insuranceNumber(p.orgBpjs), value: p.noKartu, period: { start: fhirDate(p.tanggalSep) } }],
    status: 'active',
    purpose: ['validation'],
    patient: ref('Patient', p.pasien.ihs, p.pasien.nama),
    created: fhirDateTime(p.waktu ?? new Date()),
    enterer: ref('Practitioner', p.petugas.ihs, p.petugas.nama),
    provider: ref('Organization', p.orgId),
    insurer: ref('Organization', p.orgBpjs),
    facility: ref('Location', p.locationId),
    supportingInfo: [{ sequence: 1, information: { reference: '#q0006' } }],
    insurance: [{ coverage: ref('Coverage', p.coverageId) }],
    item: [{ diagnosis: [{ diagnosisCodeableConcept: { coding: [{ system: CS.icd10, code: p.diagnosaAwal.kode, display: p.diagnosaAwal.nama ?? p.diagnosaAwal.kode }] } }] }],
  });
  return { resource, errors };
}

/** No. SEP & disposisi dari CoverageEligibilityResponse. */
export function bacaEligibilitas(resp) {
  const sep = (resp?.identifier ?? []).find((i) => i?.system === SIS_KLAIM.sep && i?.value);
  return { id: resp?.id ?? null, outcome: resp?.outcome ?? null, disposisi: resp?.disposition ?? null, no_sep: sep?.value ?? null, error: (resp?.error ?? []).map((e) => e?.code?.text ?? e?.code?.coding?.[0]?.display).filter(Boolean) };
}

/** Ringkas ClaimResponse (purifikasi/verifikasi) — excess = adjudication category copay. */
export function ringkasClaimResponse(cr) {
  if (!cr) return null;
  const jumlah = (list, cat) =>
    (list ?? []).reduce((s, a) => s + ((a?.category?.coding ?? []).some((c) => c.code === cat) ? Number(a?.amount?.value ?? 0) : 0), 0);
  const items = (cr.item ?? []).map((it) => ({ urutan: it.itemSequence ?? null, excess: jumlah(it.adjudication, 'copay'), disetujui: jumlah(it.adjudication, 'benefit') }));
  return {
    id: cr.id ?? null,
    status: cr.status ?? null,
    outcome: cr.outcome ?? null,
    disposisi: cr.disposition ?? null,
    dibuat: cr.created ?? null,
    total: (cr.total ?? []).map((t) => ({ kategori: t?.category?.coding?.[0]?.code ?? null, nilai: Number(t?.amount?.value ?? 0) })),
    pembayaran: cr.payment?.amount?.value != null ? Number(cr.payment.amount.value) : null,
    excess: items.reduce((s, i) => s + i.excess, 0),
    items,
  };
}
