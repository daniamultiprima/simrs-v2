// BERKAS HASIL SINKRON dari frontend/src/lib/standar/kodesistem.ts — JANGAN DIEDIT LANGSUNG.
// Ubah sumbernya lalu jalankan: node scripts/sinkron-standar.mjs
/**
 * PEMETAAN KODE: nilai SIMRS ↔ kode KMK HK.01.07/MENKES/1423/2022 ↔ FHIR/SATUSEHAT ↔ ISO/ISCED/KBJI.
 *
 * Nilai yang disimpan di tabel (L/P, kode referensi seperti "ISLAM", "SMA_SMK") TIDAK diubah —
 * pemetaan ini dipakai untuk pelaporan, interoperabilitas, dan disalin ke kolom `meta`
 * tabel referensi (lihat terapkanMetaReferensi di backend/database/seeds).
 *
 * Catatan sistem kode FHIR:
 *  - Jenis kelamin  : http://hl7.org/fhir/administrative-gender (male|female|other|unknown)
 *  - Status kawin   : http://terminology.hl7.org/CodeSystem/v3-MaritalStatus (S|M|D|W)
 *  - Hubungan       : http://terminology.hl7.org/CodeSystem/v3-RoleCode
 *  - Agama/pendidikan/pekerjaan: SATUSEHAT belum menetapkan CodeSystem → dipetakan ke kode KMK
 *    (system lokal KMK_SYSTEM) + ISCED 2011 (pendidikan) / KBJI 2014 golongan pokok (pekerjaan).
 *
 * FILE SUMBER BERSAMA — salinan backend dibangkitkan oleh backend/scripts/sinkron-standar.mjs.
 */
export const SISTEM = {
    gender: "http://hl7.org/fhir/administrative-gender",
    maritalStatus: "http://terminology.hl7.org/CodeSystem/v3-MaritalStatus",
    roleCode: "http://terminology.hl7.org/CodeSystem/v3-RoleCode",
    bcp47: "urn:ietf:bcp:47",
    iso3166: "urn:iso:std:iso:3166",
    iso4217: "urn:iso:std:iso:4217",
    icd10: "http://hl7.org/fhir/sid/icd-10",
    icd9cm: "http://hl7.org/fhir/sid/icd-9-cm",
    loinc: "http://loinc.org",
    snomed: "http://snomed.info/sct",
    ucum: "http://unitsofmeasure.org",
    kfa: "http://sys-ids.kemkes.go.id/kfa",
    atc: "http://www.whocc.no/atc",
    nik: "https://fhir.kemkes.go.id/id/nik",
    kk: "https://fhir.kemkes.go.id/id/kk",
    paspor: "https://fhir.kemkes.go.id/id/paspor",
};
/** Penanda sistem lokal untuk kode KMK 1423/2022 (bukan URL resmi — hanya label pelaporan). */
export const KMK_SYSTEM = "KMK-HK.01.07/MENKES/1423/2022";
/** Jenis kelamin KMK 1423: 0 tidak diketahui, 1 laki-laki, 2 perempuan, 3 tidak dapat ditentukan, 4 tidak mengisi. */
export const JENIS_KELAMIN = [
    { kode: "L", kmk: "1", fhir: "male", nama: "Laki-laki" },
    { kode: "P", kmk: "2", fhir: "female", nama: "Perempuan" },
    { kode: null, kmk: "0", fhir: "unknown", nama: "Tidak diketahui" },
    { kode: null, kmk: "3", fhir: "other", nama: "Tidak dapat ditentukan" },
    { kode: null, kmk: "4", fhir: "unknown", nama: "Tidak mengisi" },
];
/** "L"/"P" → kode KMK ("1"/"2"); lainnya → "0". */
export function jkKeKmk(jk) {
    return JENIS_KELAMIN.find((x) => x.kode === jk)?.kmk ?? "0";
}
/** "L"/"P" → FHIR administrative-gender. */
export function jkKeFhir(jk) {
    return JENIS_KELAMIN.find((x) => x.kode === jk)?.fhir ?? "unknown";
}
/** Kode KMK / FHIR / teks → "L" | "P" | null. */
export function jkDari(v) {
    const s = String(v ?? "").trim().toLowerCase();
    if (["l", "1", "male", "m", "laki-laki", "laki laki", "pria", "lk"].includes(s))
        return "L";
    if (["p", "2", "female", "f", "perempuan", "wanita", "pr", "w"].includes(s))
        return "P";
    return null;
}
/**
 * Meta per kategori & kode referensi SIMRS. Kunci: kategori → kode → meta.
 *  kmk        : kode KMK 1423/2022
 *  fhir_system/fhir_code: pemetaan FHIR bila ada
 *  isced      : ISCED 2011 level (pendidikan)
 *  kbji       : golongan pokok KBJI 2014 (pekerjaan; null = tidak dapat dipetakan)
 */
export const META_REFERENSI = {
    AGAMA: {
        ISLAM: { kmk: "1" }, KRISTEN_PROTESTAN: { kmk: "2" }, KATOLIK: { kmk: "3" }, HINDU: { kmk: "4" }, BUDDHA: { kmk: "5" },
        KONGHUCU: { kmk: "6" }, KEPERCAYAAN_LAIN: { kmk: "7" }, LAIN_LAIN: { kmk: "8" },
    },
    PENDIDIKAN: {
        TIDAK_SEKOLAH: { kmk: "0", isced: null }, SD: { kmk: "1", isced: "1" }, SMP: { kmk: "2", isced: "2" }, SMA_SMK: { kmk: "3", isced: "3" },
        D1: { kmk: "4", isced: "5" }, D3: { kmk: "4", isced: "5" }, D4: { kmk: "5", isced: "6" }, S1: { kmk: "6", isced: "6" },
        S2: { kmk: "7", isced: "7" }, S3: { kmk: "8", isced: "8" },
    },
    PEKERJAAN: {
        TIDAK_BEKERJA: { kmk: "0", kbji: null }, PELAJAR_MAHASISWA: { kmk: "0", kbji: null }, IBU_RUMAH_TANGGA: { kmk: "0", kbji: null },
        PENSIUNAN: { kmk: "0", kbji: null }, PNS: { kmk: "1", kbji: null }, TNI_POLRI: { kmk: "2", kbji: "0" }, BUMN_BUMD: { kmk: "3", kbji: null },
        PEGAWAI_SWASTA: { kmk: "4", kbji: null }, WIRASWASTA: { kmk: "4", kbji: "5" }, PETANI: { kmk: "5", kbji: "6" }, NELAYAN: { kmk: "5", kbji: "6" },
        BURUH: { kmk: "5", kbji: "9" }, TENAGA_KESEHATAN: { kmk: "5", kbji: "2" }, LAINNYA: { kmk: "5", kbji: null },
    },
    STATUS_KAWIN: {
        BELUM_KAWIN: { kmk: "1", fhir_system: SISTEM.maritalStatus, fhir_code: "S", fhir_display: "Never Married" },
        KAWIN: { kmk: "2", fhir_system: SISTEM.maritalStatus, fhir_code: "M", fhir_display: "Married" },
        CERAI_HIDUP: { kmk: "3", fhir_system: SISTEM.maritalStatus, fhir_code: "D", fhir_display: "Divorced" },
        CERAI_MATI: { kmk: "4", fhir_system: SISTEM.maritalStatus, fhir_code: "W", fhir_display: "Widowed" },
    },
    HUBUNGAN: {
        DIRI_SENDIRI: { kmk: "1", fhir_system: SISTEM.roleCode, fhir_code: "ONESELF" },
        AYAH: { kmk: "2", fhir_system: SISTEM.roleCode, fhir_code: "FTH" },
        IBU: { kmk: "2", fhir_system: SISTEM.roleCode, fhir_code: "MTH" },
        ANAK: { kmk: "3", fhir_system: SISTEM.roleCode, fhir_code: "CHILD" },
        SUAMI: { kmk: "4", fhir_system: SISTEM.roleCode, fhir_code: "HUSB" },
        ISTRI: { kmk: "4", fhir_system: SISTEM.roleCode, fhir_code: "WIFE" },
        SAUDARA: { kmk: "5", fhir_system: SISTEM.roleCode, fhir_code: "SIB" },
        KERABAT: { kmk: "5", fhir_system: SISTEM.roleCode, fhir_code: "EXT" },
        LAINNYA: { kmk: "6", fhir_system: null, fhir_code: null },
    },
    JENIS_KELAMIN: {
        L: { kmk: "1", fhir_system: SISTEM.gender, fhir_code: "male" },
        P: { kmk: "2", fhir_system: SISTEM.gender, fhir_code: "female" },
    },
};
/** Kode KMK untuk nilai referensi (mis. kmkReferensi("AGAMA","ISLAM") → "1"). */
export function kmkReferensi(kategori, kode) {
    const m = META_REFERENSI[kategori]?.[String(kode ?? "")];
    return m && m.kmk !== undefined && m.kmk !== null ? String(m.kmk) : null;
}
/** Status kawin → coding FHIR v3-MaritalStatus (null bila tak terpetakan). */
export function statusKawinFhir(kode) {
    const m = META_REFERENSI.STATUS_KAWIN[String(kode ?? "")];
    return m ? { system: String(m.fhir_system), code: String(m.fhir_code), display: String(m.fhir_display) } : null;
}
