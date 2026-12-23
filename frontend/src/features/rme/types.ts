/**
 * Tipe data modul RME (cerminan respons backend /api/v1/rme & /rawat-inap).
 */
import type { FormSection, Kunjungan, Umur } from "@/lib/types";

export type News2Risiko = "RENDAH" | "RENDAH_SEDANG" | "SEDANG" | "TINGGI";

export type Ttv = {
  id: number;
  kunjungan_id: number;
  waktu: string;
  sistolik: number | null;
  diastolik: number | null;
  nadi: number | null;
  respirasi: number | null;
  suhu: number | null;
  spo2: number | null;
  oksigen_tambahan: number;
  kesadaran: "ALERT" | "VERBAL" | "PAIN" | "UNRESPONSIVE" | "CONFUSION" | null;
  gcs_e: number | null;
  gcs_v: number | null;
  gcs_m: number | null;
  skala_nyeri: number | null;
  berat_badan: number | null;
  tinggi_badan: number | null;
  gula_darah: string | null;
  skor_ews: number | null;
  catatan: string | null;
  petugas_nama: string | null;
  created_by: number;
  created_at: string;
  gcs_total: number | null;
  imt: number | null;
  news2: { skor: number | null; risiko: News2Risiko | null; rincian: Record<string, number>; lengkap: boolean };
};

export type Triase = {
  id: number;
  waktu: string;
  level: number;
  cara_datang: string | null;
  /** Label referensi CARA_DATANG_IGD (termasuk kode lama yang dinonaktifkan). */
  cara_datang_nama?: string | null;
  keluhan: string;
  data: Record<string, unknown> | null;
  petugas_nama: string | null;
};

export type Cppt = {
  id: number;
  kunjungan_id: number;
  waktu: string;
  profesi: string;
  penulis_id: number;
  penulis_nama: string;
  subjective: string | null;
  objective: string | null;
  assessment: string | null;
  plan: string | null;
  instruksi: string | null;
  /** Instruksi lisan/telepon (TBaK) — diverifikasi oleh dokter pemberi instruksi. */
  tbak?: number;
  tbak_pemberi_id?: number | null;
  tbak_pemberi_nama?: string | null;
  /** [N2-28] Salin-maju: CPPT sumber & penanda isi identik yang dikonfirmasi penulis. */
  disalin_dari_id?: number | null;
  disalin_dari_waktu?: string | null;
  salin_identik?: number;
  /** [N2-28] Templat CPPT yang dipakai. */
  templat_id?: number | null;
  is_verified: number;
  verified_by: number | null;
  verified_at: string | null;
  verifikator_nama: string | null;
  created_by: number;
  created_at: string;
  deleted_at: string | null;
  alasan_hapus: string | null;
  // daftar verifikasi
  no_registrasi?: string;
  pasien_nama?: string;
  no_rm?: string;
  unit_nama?: string;
};

export type FormTemplateLite = {
  id: number;
  kode: string;
  nama: string;
  kategori: string;
  berlaku_untuk: string[];
  skema: { sections: FormSection[] };
  versi: number;
};

export type Asesmen = {
  id: number;
  kunjungan_id: number;
  template_id: number;
  template_versi: number;
  template_kode: string;
  template_nama: string;
  template_kategori: string;
  waktu: string;
  data: Record<string, unknown>;
  petugas_nama: string | null;
  created_by: number;
  created_at: string;
  skema?: { sections: FormSection[] };
};

export type Diagnosa = {
  id: number;
  icd10_kode: string;
  icd10_nama: string;
  tipe: "PRIMER" | "SEKUNDER" | "KOMPLIKASI" | "PENYEBAB_LUAR";
  kasus: "BARU" | "LAMA";
  keterangan: string | null;
  dokter_nama: string | null;
  /** Hanya pada respons tambah/ubah: temuan aturan koding ICD (backend master/icd.rules.js). */
  peringatan_koding?: { kode: string; aturan: string; severity: "error" | "peringatan"; pesan: string }[];
};

export type Prosedur = { id: number; icd9_kode: string; icd9_nama: string; waktu: string; dokter_nama: string | null; keterangan: string | null };

export type Tindakan = {
  id: number;
  layanan_id: number;
  layanan_kode: string;
  layanan_nama: string;
  kategori: string;
  unit_nama: string;
  waktu: string;
  qty: number;
  tarif: number;
  subtotal: number;
  pelaksana_nama: string | null;
  catatan: string | null;
  created_by: number;
};

export type TimelineEvent = { tipe: string; id: number; waktu: string; judul: string; detail: string; verified?: boolean };

/** Detail kunjungan dari GET /kunjungan/:id (Slice A) — field tambahan yang dipakai RME. */
export type KunjunganDetail = Kunjungan & {
  umur?: Umur;
  nik?: string | null;
  no_bpjs?: string | null;
  no_hp?: string | null;
  alamat?: string | null;
  golongan_darah?: string;
  rhesus?: string;
  unit_jenis?: string;
  kunjungan_asal_id: number | null;
};

export type ResumeData = {
  kunjungan: KunjunganDetail & {
    tempat_lahir?: string | null;
    dokter_sip?: string | null;
    dokter_ttd?: string | null;
    cara_pulang_nama?: string | null;
    keadaan_pulang_nama?: string | null;
    cara_masuk_nama?: string | null;
    asal_no_registrasi?: string | null;
    umur: Umur;
  };
  lama_rawat: number | null;
  triase: { level: number; keluhan: string; cara_datang: string | null; waktu: string } | null;
  ttv_awal: Ttv | null;
  ttv_akhir: Ttv | null;
  diagnosa: { icd10_kode: string; icd10_nama: string; tipe: string; kasus: string; keterangan: string | null }[];
  prosedur: { icd9_kode: string; icd9_nama: string; waktu: string }[];
  tindakan: { waktu: string; qty: number; layanan_nama: string; kategori: string }[];
  penunjang: {
    id: number;
    no_order: string;
    jenis: "LAB" | "RADIOLOGI";
    status: string;
    waktu_order: string;
    item_id: number;
    layanan_nama: string;
    hasil_teks: string | null;
    kesan: string | null;
    hasil_lab: { parameter: string; nilai: string; satuan: string | null; nilai_rujukan: string | null; flag: string }[];
  }[];
  obat_selama_dirawat: ObatResume[];
  obat_pulang: ObatResume[];
  resume: { waktu: string; data: Record<string, unknown> } | null;
  asesmen_awal: { waktu: string; data: Record<string, unknown> } | null;
};

export type ObatResume = { obat: string; kekuatan: string | null; satuan: string; qty: number; qty_diberikan: number | null; signa: string; rute: string | null; racikan_nama: string | null };
