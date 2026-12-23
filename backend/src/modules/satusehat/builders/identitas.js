/**
 * KLASIFIKASI IDENTITAS PASIEN untuk MPI SATUSEHAT (backlog N2-13) — fungsi MURNI.
 *
 * Metode resmi MPI yang terdokumentasi publik (dicek 2026-11-17):
 *   - GET Patient?identifier=https://fhir.kemkes.go.id/id/nik|{NIK}
 *   - Bayi: GET Patient?identifier=https://fhir.kemkes.go.id/id/nik-ibu|{NIK ibu}&birthdate= ;
 *           POST Patient ber-identifier nik-ibu
 *   https://satusehat.kemkes.go.id/platform/docs/id/master-data/master-patient-index/rest-api-mpi/
 * Halaman "Pasien tanpa NIK" (WNA/paspor, pasien tak dikenal) sudah dipindah dan isinya TIDAK
 * tersedia publik, sehingga SIMRS TIDAK mengarang identifier paspor/KITAS dan TIDAK mencari
 * pasien berdasarkan nama (berisiko tertukar). Penanganan aman:
 *   - pasien ditandai & dilaporkan (SATUSEHAT → Pasien tanpa NIK) dengan alasan yang jelas;
 *   - Encounter & data klinis TIDAK dikirim (tertahan sebagai prasyarat) sampai IHS Number
 *     tersedia — dari NIK yang dilengkapi kemudian, atau IHS Number yang diperoleh RS lewat
 *     kanal resmi lalu diisi manual (diverifikasi GET Patient/{id} sebelum disimpan).
 */

const NIK_RE = /^\d{16}$/;
const WNI_RE = /^(indonesia|wni|idn?|warga negara indonesia)$/i;

export const KATEGORI_IDENTITAS = {
  IHS: 'Sudah punya IHS Number',
  NIK: 'Ber-NIK, IHS belum ditemukan',
  BAYI: 'Bayi tanpa NIK (pakai NIK ibu)',
  WNA: 'WNA tanpa NIK (paspor/KITAS)',
  TANPA_IDENTITAS: 'Tanpa identitas (tak dikenal / NIK belum diketahui)',
};

/**
 * @param {{ ihs_number?:string|null, nik?:string|null, kewarganegaraan?:string|null, jenis_identitas_lain?:string|null,
 *           umur_hari?:number|null, ada_nik_ibu?:boolean|number }} p
 * @returns {{ kategori: keyof typeof KATEGORI_IDENTITAS, otomatis: boolean, alasan: string|null }}
 *   otomatis = SIMRS dapat memperoleh IHS sendiri dengan metode resmi (NIK / NIK ibu).
 */
export function klasifikasiIdentitas(p) {
  if (p?.ihs_number) return { kategori: 'IHS', otomatis: true, alasan: null };
  if (NIK_RE.test(String(p?.nik ?? ''))) {
    return { kategori: 'NIK', otomatis: true, alasan: 'IHS Number belum ditemukan dari NIK — pastikan NIK & nama sesuai KTP/Dukcapil lalu cari ulang (SATUSEHAT → Sinkron IHS)' };
  }
  const wna = Boolean(p?.jenis_identitas_lain) || (p?.kewarganegaraan != null && String(p.kewarganegaraan).trim() !== '' && !WNI_RE.test(String(p.kewarganegaraan).trim()));
  if (wna) {
    return {
      kategori: 'WNA',
      otomatis: false,
      alasan: 'Pasien WNA tanpa NIK: metode MPI SATUSEHAT untuk paspor/KITAS belum dipublikasikan — data DITAHAN (tidak dikirim). Bila RS memperoleh IHS Number lewat kanal resmi SATUSEHAT, isi manual di SATUSEHAT → Pasien tanpa NIK.',
    };
  }
  const umur = Number(p?.umur_hari);
  if (Number.isFinite(umur) && umur >= 0 && umur <= 365) {
    return Number(p?.ada_nik_ibu)
      ? { kategori: 'BAYI', otomatis: true, alasan: 'Bayi belum terhubung ke SATUSEHAT — cari/daftarkan dengan NIK ibu (menu Pasien → SATUSEHAT)' }
      : { kategori: 'BAYI', otomatis: false, alasan: 'Bayi tanpa NIK: isi NIK ibu kandung di data Keluarga (hubungan "Ibu") lalu daftarkan ke SATUSEHAT' };
  }
  return {
    kategori: 'TANPA_IDENTITAS',
    otomatis: false,
    alasan: 'Pasien tanpa NIK/identitas (mis. pasien tak dikenal): data DITAHAN sampai NIK diketahui — lengkapi NIK di menu Pasien (IHS dicari otomatis)',
  };
}
