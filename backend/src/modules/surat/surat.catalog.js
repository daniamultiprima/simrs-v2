/**
 * KATALOG JENIS SURAT KETERANGAN.
 *
 * Setiap jenis punya:
 *   kode_nomor : kode di nomor surat, mis. 001/SKS/RS/XI/2026
 *   judul      : judul dokumen cetak
 *   sections   : definisi field dengan FORMAT YANG SAMA dengan form dinamis
 *                (frontend memakai <DynamicForm> untuk merendernya)
 *   compute    : (opsional) hitung field turunan di server
 *   check      : (opsional) validasi tambahan yang melibatkan data pasien
 *
 * Validasi isian dibangun OTOMATIS dari definisi field (buildValidator), jadi
 * menambah field baru cukup di sini — tidak perlu menulis skema terpisah.
 */
import { BadRequest, ValidationError } from '../../core/errors.js';
import { tidakMasaDepan } from '../rme/asesmen.validator.js';

const yaTidak = ['Ya', 'Tidak'];

export const SURAT_JENIS = {
  KET_SAKIT: {
    kode_nomor: 'SKS',
    nama: 'Surat Keterangan Sakit / Istirahat',
    judul: 'SURAT KETERANGAN SAKIT',
    icon: 'bed',
    sections: [
      {
        id: 'istirahat',
        title: 'Istirahat',
        columns: 2,
        fields: [
          { key: 'tanggal_mulai', label: 'Mulai istirahat', type: 'date', required: true },
          { key: 'jumlah_hari', label: 'Jumlah hari', type: 'number', required: true, min: 1, max: 90, unit: 'hari' },
          { key: 'diagnosa', label: 'Diagnosis (opsional, atas persetujuan pasien)', type: 'text', span: 2 },
          { key: 'keperluan', label: 'Keperluan', type: 'text', span: 2, placeholder: 'mis. untuk keperluan kantor / sekolah' },
        ],
      },
    ],
    // tanggal_selesai = mulai + jumlah_hari − 1 (dihitung server, tidak bisa dimanipulasi)
    compute: (d) => {
      const start = new Date(`${d.tanggal_mulai}T00:00:00`);
      start.setDate(start.getDate() + Number(d.jumlah_hari) - 1);
      const p = (n) => String(n).padStart(2, '0');
      return { ...d, tanggal_selesai: `${start.getFullYear()}-${p(start.getMonth() + 1)}-${p(start.getDate())}` };
    },
  },

  KET_SEHAT: {
    kode_nomor: 'SKD',
    nama: 'Surat Keterangan Sehat',
    judul: 'SURAT KETERANGAN SEHAT',
    icon: 'heart',
    sections: [
      {
        id: 'pemeriksaan',
        title: 'Hasil Pemeriksaan',
        columns: 3,
        fields: [
          { key: 'tinggi_badan', label: 'Tinggi badan', type: 'number', required: true, min: 30, max: 250, unit: 'cm' },
          { key: 'berat_badan', label: 'Berat badan', type: 'number', required: true, min: 1, max: 300, unit: 'kg' },
          { key: 'tekanan_darah', label: 'Tekanan darah', type: 'text', placeholder: '120/80', unit: 'mmHg' },
          { key: 'buta_warna', label: 'Buta warna', type: 'radio', options: ['Tidak', 'Parsial', 'Total'] },
          { key: 'golongan_darah', label: 'Golongan darah', type: 'select', options: ['A', 'B', 'AB', 'O', 'Tidak diperiksa'] },
          { key: 'kesimpulan', label: 'Kesimpulan', type: 'radio', required: true, options: ['Sehat', 'Tidak sehat'] },
          { key: 'keperluan', label: 'Keperluan', type: 'text', required: true, span: 3, placeholder: 'mis. melamar pekerjaan' },
        ],
      },
    ],
  },

  KET_LAHIR: {
    kode_nomor: 'SKL',
    nama: 'Surat Keterangan Lahir',
    judul: 'SURAT KETERANGAN LAHIR',
    icon: 'baby',
    // Pasien yang dipilih adalah IBU.
    check: (_d, pasien) => {
      if (pasien.jenis_kelamin !== 'P') throw BadRequest('Untuk surat keterangan lahir, pilih data IBU sebagai pasien');
    },
    sections: [
      {
        id: 'bayi',
        title: 'Data Bayi',
        columns: 3,
        fields: [
          { key: 'nama_bayi', label: 'Nama bayi', type: 'text', required: true, span: 2, placeholder: 'Bila belum bernama: By. Ny. (nama ibu)' },
          { key: 'jenis_kelamin_bayi', label: 'Jenis kelamin', type: 'radio', required: true, options: ['Laki-laki', 'Perempuan'] },
          { key: 'tanggal_lahir', label: 'Tanggal lahir', type: 'date', required: true, notFuture: true },
          { key: 'jam_lahir', label: 'Jam lahir', type: 'time', required: true },
          { key: 'anak_ke', label: 'Kelahiran ke-', type: 'number', required: true, min: 1, max: 30 },
          { key: 'berat_badan', label: 'Berat badan', type: 'number', required: true, min: 100, max: 8000, unit: 'gram' },
          { key: 'panjang_badan', label: 'Panjang badan', type: 'number', required: true, min: 10, max: 80, unit: 'cm' },
          { key: 'lingkar_kepala', label: 'Lingkar kepala', type: 'number', min: 10, max: 60, unit: 'cm' },
          { key: 'jenis_kelahiran', label: 'Jenis kelahiran', type: 'select', required: true, options: ['Tunggal', 'Kembar 2', 'Kembar 3', 'Lainnya'] },
          { key: 'cara_lahir', label: 'Cara lahir', type: 'select', options: ['Spontan', 'Sectio caesarea', 'Vakum', 'Forceps'] },
          { key: 'penolong', label: 'Penolong persalinan', type: 'select', required: true, options: ['Dokter', 'Bidan', 'Lainnya'] },
        ],
      },
      {
        id: 'orang_tua',
        title: 'Orang Tua',
        description: 'Data ibu diambil dari pasien yang dipilih.',
        columns: 2,
        fields: [
          { key: 'nama_ayah', label: 'Nama ayah', type: 'text' },
          { key: 'nik_ayah', label: 'NIK ayah', type: 'text', pattern: '^\\d{16}$', patternMessage: 'NIK harus 16 digit angka' },
        ],
      },
    ],
  },

  KET_KEMATIAN: {
    kode_nomor: 'SKM',
    nama: 'Surat Keterangan Kematian',
    judul: 'SURAT KETERANGAN KEMATIAN',
    icon: 'cross',
    sections: [
      {
        id: 'kematian',
        title: 'Keterangan Kematian',
        columns: 2,
        fields: [
          { key: 'tanggal_meninggal', label: 'Tanggal meninggal', type: 'date', required: true, notFuture: true },
          { key: 'jam_meninggal', label: 'Jam meninggal', type: 'time', required: true },
          { key: 'tempat_meninggal', label: 'Tempat meninggal', type: 'select', required: true, options: ['Rumah sakit', 'IGD', 'Dalam perjalanan (DOA)', 'Rumah', 'Lainnya'] },
          { key: 'ruangan', label: 'Ruangan', type: 'text' },
          { key: 'sebab_langsung', label: 'I.a Sebab langsung', type: 'text', required: true, span: 2, help: 'Penyakit/kondisi yang langsung menyebabkan kematian (bukan cara meninggal seperti "henti jantung").' },
          { key: 'sebab_antara', label: 'I.b Sebab antara', type: 'text', span: 2 },
          { key: 'sebab_dasar', label: 'I.c Sebab dasar (ICD-10)', type: 'text', required: true, span: 2, placeholder: 'mis. I21.9 Infark miokard akut', help: 'Penyakit yang mengawali rangkaian kejadian — dipakai untuk statistik penyebab kematian.' },
          { key: 'kondisi_lain', label: 'II. Kondisi lain yang berkontribusi', type: 'text', span: 2 },
          { key: 'cara_kematian', label: 'Jenis kematian', type: 'radio', required: true, span: 2, options: ['Wajar (sakit)', 'Tidak wajar (kecelakaan / kekerasan / keracunan)', 'Belum dapat ditentukan'], help: 'Kematian tidak wajar dilaporkan kepada kepolisian (pemeriksaan forensik).' },
          { key: 'tanggal_dimakamkan', label: 'Tanggal dimakamkan (tidak wajib)', type: 'date' },
          { key: 'tempat_dimakamkan', label: 'Tempat dimakamkan', type: 'text' },
        ],
      },
    ],
  },

  VISUM: {
    kode_nomor: 'VER',
    nama: 'Visum et Repertum',
    judul: 'VISUM ET REPERTUM',
    icon: 'scale',
    sections: [
      {
        id: 'permintaan',
        title: 'Permintaan',
        columns: 2,
        fields: [
          { key: 'permintaan_dari', label: 'Permintaan dari (instansi)', type: 'text', required: true, placeholder: 'mis. Polsek ...' },
          { key: 'no_surat_permintaan', label: 'No. surat permintaan', type: 'text', required: true },
          { key: 'tanggal_permintaan', label: 'Tanggal surat permintaan', type: 'date', required: true, notFuture: true },
          { key: 'tanggal_pemeriksaan', label: 'Tanggal & jam pemeriksaan', type: 'datetime', required: true, notFuture: true },
        ],
      },
      {
        id: 'hasil',
        title: 'Hasil Pemeriksaan',
        columns: 1,
        fields: [
          { key: 'hasil_pemeriksaan', label: 'Hasil pemeriksaan', type: 'textarea', required: true },
          { key: 'kesimpulan', label: 'Kesimpulan', type: 'textarea', required: true },
        ],
      },
    ],
  },

  BEBAS_NARKOBA: {
    kode_nomor: 'SBN',
    nama: 'Surat Keterangan Bebas Narkoba',
    judul: 'SURAT KETERANGAN BEBAS NARKOBA',
    icon: 'flask',
    sections: [
      {
        id: 'hasil',
        title: 'Hasil Pemeriksaan Urin',
        columns: 3,
        fields: [
          { key: 'metode', label: 'Metode', type: 'select', required: true, options: ['Rapid test urin', 'Laboratorium'] },
          { key: 'amfetamin', label: 'Amfetamin (AMP)', type: 'radio', required: true, options: ['Negatif', 'Positif'] },
          { key: 'metamfetamin', label: 'Metamfetamin (MET)', type: 'radio', required: true, options: ['Negatif', 'Positif'] },
          { key: 'thc', label: 'Ganja (THC)', type: 'radio', required: true, options: ['Negatif', 'Positif'] },
          { key: 'morfin', label: 'Morfin (MOP)', type: 'radio', required: true, options: ['Negatif', 'Positif'] },
          { key: 'kokain', label: 'Kokain (COC)', type: 'radio', options: ['Negatif', 'Positif'] },
          { key: 'benzodiazepin', label: 'Benzodiazepin (BZO)', type: 'radio', options: ['Negatif', 'Positif'] },
          { key: 'keperluan', label: 'Keperluan', type: 'text', required: true, span: 3 },
        ],
      },
    ],
  },

  RUJUKAN: {
    kode_nomor: 'SRJ',
    nama: 'Surat Rujukan',
    judul: 'SURAT RUJUKAN',
    icon: 'send',
    sections: [
      {
        id: 'rujukan',
        title: 'Rujukan',
        columns: 2,
        fields: [
          { key: 'rs_tujuan', label: 'Rumah sakit tujuan', type: 'text', required: true },
          { key: 'poli_tujuan', label: 'Poli / dokter tujuan', type: 'text' },
          { key: 'alasan', label: 'Alasan rujukan', type: 'select', required: true, options: ['Fasilitas tidak tersedia', 'Tenaga ahli tidak tersedia', 'Kamar penuh', 'Permintaan pasien', 'Lainnya'] },
          { key: 'kondisi', label: 'Kondisi saat dirujuk', type: 'radio', options: ['Stabil', 'Tidak stabil'] },
          { key: 'diagnosa', label: 'Diagnosis', type: 'textarea', required: true, span: 2 },
          { key: 'terapi', label: 'Terapi / tindakan yang telah diberikan', type: 'textarea', span: 2 },
          { key: 'didampingi', label: 'Didampingi petugas', type: 'radio', options: yaTidak },
        ],
      },
    ],
  },

  // Surat keterangan rawat inap / opname (untuk kantor, sekolah, asuransi, klaim santunan).
  KET_RAWAT_INAP: {
    kode_nomor: 'SKRI',
    nama: 'Surat Keterangan Rawat Inap',
    judul: 'SURAT KETERANGAN RAWAT INAP',
    icon: 'bed-double',
    // "Sudah pulang" tanpa tanggal keluar mencetak "sampai dengan tanggal -"; keluar sebelum masuk tidak masuk akal.
    check: (d) => {
      if (d.status_rawat !== 'Sudah pulang') return;
      if (!d.tanggal_keluar) throw ValidationError({ 'data.tanggal_keluar': 'Tanggal keluar wajib diisi untuk pasien yang sudah pulang' });
      if (d.tanggal_masuk && d.tanggal_keluar < d.tanggal_masuk) throw ValidationError({ 'data.tanggal_keluar': 'Tanggal keluar tidak boleh sebelum tanggal masuk' });
    },
    sections: [
      {
        id: 'rawat',
        title: 'Perawatan',
        columns: 2,
        fields: [
          { key: 'status_rawat', label: 'Status', type: 'radio', required: true, options: ['Masih dirawat', 'Sudah pulang'] },
          { key: 'ruang', label: 'Ruang perawatan', type: 'text', required: true },
          { key: 'tanggal_masuk', label: 'Tanggal masuk', type: 'date', required: true, notFuture: true },
          { key: 'tanggal_keluar', label: 'Tanggal keluar', type: 'date', notFuture: true, showIf: { field: 'status_rawat', equals: 'Sudah pulang' } },
          { key: 'diagnosa', label: 'Diagnosis', type: 'text', span: 2 },
          { key: 'keperluan', label: 'Keperluan', type: 'text', span: 2, placeholder: 'mis. keterangan untuk kantor / asuransi' },
        ],
      },
    ],
  },

  KONTROL: {
    kode_nomor: 'SKK',
    nama: 'Surat Kontrol',
    judul: 'SURAT KETERANGAN KONTROL',
    icon: 'calendar',
    sections: [
      {
        id: 'kontrol',
        title: 'Rencana Kontrol',
        columns: 2,
        fields: [
          { key: 'tanggal_kontrol', label: 'Tanggal kontrol', type: 'date', required: true, notPast: true },
          { key: 'poli', label: 'Poli', type: 'text', required: true },
          { key: 'diagnosa', label: 'Diagnosis', type: 'text', span: 2 },
          { key: 'catatan', label: 'Catatan / persiapan', type: 'textarea', span: 2 },
        ],
      },
    ],
  },
};

const hariIni = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const optVal = (o) => (typeof o === 'string' ? o : o.value);
/** Sama dengan isVisible() di frontend (components/forms/dynamic-form.tsx). */
function terlihat(f, data) {
  const c = f.showIf;
  if (!c) return true;
  const v = data[c.field];
  if (c.equals !== undefined) return v === c.equals;
  if (c.in) return Array.isArray(v) ? v.some((x) => c.in.includes(String(x))) : c.in.includes(String(v ?? ''));
  if (c.notEmpty) return Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && v !== '';
  return true;
}

/**
 * Validasi & bersihkan isian `data` sesuai definisi field.
 * Field yang tidak dikenal dibuang (tidak bisa menyelipkan data liar).
 * @returns {{ data: object, errors: Record<string,string> }}
 */
export function validateSuratData(jenis, raw) {
  const def = SURAT_JENIS[jenis];
  const data = {};
  const errors = {};
  const input = raw && typeof raw === 'object' ? raw : {};

  for (const section of def.sections) {
    for (const f of section.fields) {
      // Field kondisional (showIf) yang tidak tampil di form tidak disimpan — sebelumnya nilai sisa
      // (mis. tanggal keluar saat status diganti "Masih dirawat") ikut tersimpan.
      if (!terlihat(f, input)) continue;
      let v = input[f.key];
      const empty = v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
      if (empty) {
        if (f.required) errors[f.key] = `${f.label} wajib diisi`;
        continue;
      }
      switch (f.type) {
        case 'number': {
          const n = Number(v);
          if (!Number.isFinite(n)) errors[f.key] = 'Harus berupa angka';
          else if (f.min !== undefined && n < f.min) errors[f.key] = `Minimal ${f.min}`;
          else if (f.max !== undefined && n > f.max) errors[f.key] = `Maksimal ${f.max}`;
          else v = n;
          break;
        }
        case 'date':
          if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v)) || Number.isNaN(Date.parse(String(v)))) errors[f.key] = 'Format tanggal tidak valid';
          else if (f.notFuture && !tidakMasaDepan(String(v), 'date')) errors[f.key] = 'Tanggal tidak boleh melebihi hari ini';
          else if (f.notPast && tidakMasaDepan(String(v), 'date') && String(v) !== hariIni()) errors[f.key] = 'Tanggal tidak boleh sebelum hari ini';
          break;
        case 'time':
          if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v))) errors[f.key] = 'Format jam HH:mm (00:00–23:59)';
          break;
        case 'datetime':
          if (Number.isNaN(Date.parse(String(v)))) errors[f.key] = 'Format waktu tidak valid';
          else if (f.notFuture && !tidakMasaDepan(String(v), 'datetime')) errors[f.key] = 'Waktu tidak boleh melebihi sekarang';
          break;
        case 'select':
        case 'radio':
          if (!f.options.map(optVal).includes(String(v))) errors[f.key] = 'Pilihan tidak valid';
          break;
        default:
          v = String(v).trim().slice(0, f.type === 'textarea' ? 4000 : 255);
          if (f.pattern && !new RegExp(f.pattern).test(v)) errors[f.key] = f.patternMessage ?? 'Format tidak valid';
      }
      data[f.key] = v;
    }
  }
  return { data: def.compute && !Object.keys(errors).length ? def.compute(data) : data, errors };
}

/** Katalog untuk frontend (tanpa fungsi). */
export function catalogPublic() {
  return Object.entries(SURAT_JENIS).map(([kode, j]) => ({ kode, nama: j.nama, judul: j.judul, kode_nomor: j.kode_nomor, icon: j.icon, sections: j.sections }));
}
