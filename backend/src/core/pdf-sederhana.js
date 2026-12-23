/**
 * PDF SEDERHANA — pembangkit PDF teks (tanpa pustaka luar) untuk dokumen yang harus dirender
 * di SERVER: berkas klaim elektronik E-Klaim (resume medis, SEP, rincian tagihan, hasil
 * penunjang, resep, identitas) dan PDF resume yang ditandatangani TTE.
 *
 * Kenapa dirender server (bukan "cetak → simpan PDF → unggah")?
 *  - SEB klaim elektronik (2026) meminta dokumen klaim bersumber RME, tanpa unduh–unggah manual.
 *  - Isi PDF dapat ditelusuri (hash SHA-256 dicatat) dan dibangkitkan ulang kapan saja.
 *
 * Fitur: A4 potret, font standar PDF (Helvetica / Helvetica-Bold, WinAnsiEncoding — tidak perlu
 * menanam font), kop RS, judul, pasangan label–nilai, paragraf dengan pemenggalan baris otomatis,
 * tabel dengan kepala tabel berulang di halaman baru, blok tanda tangan, nomor "Halaman x dari y",
 * stream terkompresi (FlateDecode). Karakter di luar WinAnsi diganti padanan ASCII / "?".
 *
 *   const pdf = new PdfSederhana({ kop, judul: 'RESUME MEDIS', nomor: 'RJ-001' });
 *   pdf.kv([['Nama', 'BUDI']]); pdf.subjudul('Diagnosis'); pdf.tabel({ kolom, baris });
 *   const buf = pdf.selesai();   // Buffer berawalan %PDF-
 */
import zlib from 'node:zlib';

const A4 = { w: 595.28, h: 841.89 };
const MARGIN = { kiri: 42, kanan: 42, atas: 40, bawah: 48 };

// Lebar glyph (1/1000 em) Helvetica & Helvetica-Bold untuk ASCII 32–126 (AFM standar Adobe).
// prettier-ignore
const W_REG = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
// prettier-ignore
const W_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

// Unicode → byte WinAnsi (CP1252) untuk karakter di luar Latin-1 yang lazim muncul di teks klinis.
const WINANSI = { '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '‰': 0x89, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99 };
const PADANAN = { '≥': '>=', '≤': '<=', '≠': '!=', '→': '->', '←': '<-', '₂': '2', '₃': '3', '⁰': '0', '✓': 'v', '✔': 'v', '×': 'x', ' ': ' ', '\t': '    ' };

/** Ubah teks JS menjadi daftar kode byte WinAnsi. */
export function keWinAnsi(teks) {
  const out = [];
  for (const ch of String(teks ?? '').normalize('NFC')) {
    if (PADANAN[ch] != null) {
      for (const c of PADANAN[ch]) out.push(c.charCodeAt(0));
      continue;
    }
    const cp = ch.codePointAt(0);
    if (WINANSI[ch] != null) out.push(WINANSI[ch]);
    else if (cp >= 32 && cp <= 126) out.push(cp);
    else if (cp >= 0xa0 && cp <= 0xff) out.push(cp);
    else if (cp === 10 || cp === 13) out.push(32);
    else out.push(63); // '?'
  }
  return out;
}

/** Literal string PDF (byte > 126 & tanda kurung/backslash di-escape oktal). */
function literal(bytes) {
  let s = '(';
  for (const b of bytes) {
    if (b === 0x28 || b === 0x29 || b === 0x5c) s += `\\${String.fromCharCode(b)}`;
    else if (b < 32 || b > 126) s += `\\${b.toString(8).padStart(3, '0')}`;
    else s += String.fromCharCode(b);
  }
  return `${s})`;
}

/** Lebar teks (pt) untuk ukuran huruf tertentu. */
export function lebarTeks(teks, ukuran, tebal = false) {
  const tab = tebal ? W_BOLD : W_REG;
  let w = 0;
  for (const b of keWinAnsi(teks)) w += b >= 32 && b <= 126 ? tab[b - 32] : 556;
  return (w * ukuran) / 1000;
}

/** Pecah teks menjadi baris-baris yang muat dalam lebar (pt). Baris baru eksplisit dipertahankan. */
export function pecahBaris(teks, lebar, ukuran, tebal = false) {
  const hasil = [];
  for (const paragraf of String(teks ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const kata = paragraf.split(/ +/);
    let baris = '';
    for (let k of kata) {
      const coba = baris ? `${baris} ${k}` : k;
      if (lebarTeks(coba, ukuran, tebal) <= lebar) {
        baris = coba;
        continue;
      }
      if (baris) hasil.push(baris);
      // Kata lebih panjang dari satu baris → dipotong per karakter.
      while (lebarTeks(k, ukuran, tebal) > lebar && k.length > 1) {
        let n = k.length - 1;
        while (n > 1 && lebarTeks(k.slice(0, n), ukuran, tebal) > lebar) n--;
        hasil.push(k.slice(0, n));
        k = k.slice(n);
      }
      baris = k;
    }
    hasil.push(baris);
  }
  return hasil;
}

const f2 = (n) => (Math.round(n * 100) / 100).toString();

export class PdfSederhana {
  /**
   * @param {{ kop?: { nama?:string, alamat?:string, kontak?:string }, judul?:string, nomor?:string,
   *           kaki?:string, info?: { judul?:string, subjek?:string, pembuat?:string } }} opsi
   */
  constructor(opsi = {}) {
    this.opsi = opsi;
    this.halaman = [];
    this.lebarIsi = A4.w - MARGIN.kiri - MARGIN.kanan;
    this._halamanBaru();
    if (opsi.kop) this._kop(opsi.kop);
    if (opsi.judul) this.judul(opsi.judul, opsi.nomor);
  }

  // ---- primitif ------------------------------------------------------------------
  _halamanBaru() {
    this.ops = [];
    this.halaman.push(this.ops);
    this.y = A4.h - MARGIN.atas;
  }

  /** Pastikan ruang setinggi `tinggi` tersedia; bila tidak, pindah halaman. @returns {boolean} pindah? */
  _ruang(tinggi) {
    if (this.y - tinggi < MARGIN.bawah) {
      this._halamanBaru();
      return true;
    }
    return false;
  }

  _teks(x, y, teks, ukuran = 9.5, tebal = false) {
    this.ops.push(`BT /${tebal ? 'F2' : 'F1'} ${f2(ukuran)} Tf ${f2(x)} ${f2(y)} Td ${literal(keWinAnsi(teks))} Tj ET`);
  }

  _garis(x1, y1, x2, y2, tebal = 0.6) {
    this.ops.push(`${f2(tebal)} w ${f2(x1)} ${f2(y1)} m ${f2(x2)} ${f2(y2)} l S`);
  }

  _kotak(x, y, w, h, abu = null) {
    if (abu != null) this.ops.push(`${f2(abu)} g ${f2(x)} ${f2(y)} ${f2(w)} ${f2(h)} re f 0 g`);
    else this.ops.push(`0.5 w ${f2(x)} ${f2(y)} ${f2(w)} ${f2(h)} re S`);
  }

  // ---- blok ----------------------------------------------------------------------
  _kop({ nama, alamat, kontak }) {
    const x = MARGIN.kiri;
    if (nama) {
      this._teks(x, this.y - 13, String(nama).toUpperCase(), 13, true);
      this.y -= 17;
    }
    for (const t of [alamat, kontak].filter(Boolean)) {
      this._teks(x, this.y - 9, t, 8.5);
      this.y -= 11;
    }
    this.y -= 4;
    this._garis(x, this.y, A4.w - MARGIN.kanan, this.y, 1.4);
    this._garis(x, this.y - 2, A4.w - MARGIN.kanan, this.y - 2, 0.4);
    this.y -= 12;
  }

  judul(teks, nomor = null) {
    this._ruang(30);
    const w = lebarTeks(teks, 12, true);
    this._teks((A4.w - w) / 2, this.y - 12, teks, 12, true);
    this.y -= 16;
    if (nomor) {
      const t = `No. ${nomor}`;
      this._teks((A4.w - lebarTeks(t, 9)) / 2, this.y - 9, t, 9);
      this.y -= 13;
    }
    this.y -= 6;
    return this;
  }

  subjudul(teks) {
    this._ruang(28);
    this.y -= 5;
    this._teks(MARGIN.kiri, this.y - 10, teks, 10, true);
    this.y -= 13;
    this._garis(MARGIN.kiri, this.y, A4.w - MARGIN.kanan, this.y, 0.4);
    this.y -= 5;
    return this;
  }

  /** Paragraf berpemenggal baris. */
  paragraf(teks, { ukuran = 9.5, tebal = false, indent = 0 } = {}) {
    const baris = pecahBaris(teks == null || teks === '' ? '-' : teks, this.lebarIsi - indent, ukuran, tebal);
    const lh = ukuran * 1.32;
    for (const b of baris) {
      this._ruang(lh);
      this._teks(MARGIN.kiri + indent, this.y - ukuran, b, ukuran, tebal);
      this.y -= lh;
    }
    this.y -= 2;
    return this;
  }

  /**
   * Pasangan label : nilai (satu atau dua kolom).
   * @param {Array<[string, any]>} pasangan
   */
  kv(pasangan, { kolom = 1, lebarLabel = null, ukuran = 9.5 } = {}) {
    const lebarKol = (this.lebarIsi - (kolom - 1) * 14) / kolom;
    const wl = lebarLabel ?? Math.min(130, lebarKol * 0.38);
    const lh = ukuran * 1.3;
    const isi = pasangan.filter(Boolean).map(([l, v]) => [String(l), v == null || v === '' ? '-' : String(v)]);
    for (let i = 0; i < isi.length; i += kolom) {
      const kelompok = isi.slice(i, i + kolom).map(([l, v]) => ({ l: pecahBaris(l, wl - 6, ukuran), baris: pecahBaris(v, lebarKol - wl - 8, ukuran) }));
      const tinggi = Math.max(...kelompok.map((g) => Math.max(g.baris.length, g.l.length))) * lh;
      this._ruang(tinggi);
      kelompok.forEach((g, j) => {
        const x = MARGIN.kiri + j * (lebarKol + 14);
        g.l.forEach((b, n) => this._teks(x, this.y - ukuran - n * lh, b, ukuran));
        this._teks(x + wl, this.y - ukuran, ':', ukuran);
        g.baris.forEach((b, n) => this._teks(x + wl + 8, this.y - ukuran - n * lh, b, ukuran, false));
      });
      this.y -= tinggi + 1;
    }
    this.y -= 3;
    return this;
  }

  /**
   * Tabel. kolom: [{ judul, lebar (proporsi), rata: 'kiri'|'kanan'|'tengah' }]. Baris: array nilai.
   * Baris `{ tebal: true, sel: [...] }` dicetak tebal (mis. TOTAL).
   */
  tabel({ kolom, baris, ukuran = 8.5 }) {
    const total = kolom.reduce((a, k) => a + (k.lebar ?? 1), 0);
    const lebar = kolom.map((k) => ((k.lebar ?? 1) / total) * this.lebarIsi);
    const lh = ukuran * 1.25;
    const pad = 3;
    const gambarBaris = (sel, { kepala = false, tebal = false } = {}) => {
      // null/undefined → "-" (data kosong); string kosong → sel kosong (mis. baris judul kelompok).
      const pecah = sel.map((v, i) => pecahBaris(v == null ? (kepala ? '' : '-') : String(v), lebar[i] - pad * 2, ukuran, kepala || tebal));
      const tinggi = Math.max(...pecah.map((p) => p.length)) * lh + pad * 2;
      const pindah = this._ruang(tinggi);
      if (pindah && !kepala) gambarBaris(kolom.map((k) => k.judul), { kepala: true });
      let x = MARGIN.kiri;
      if (kepala) this._kotak(x, this.y - tinggi, this.lebarIsi, tinggi, 0.9);
      pecah.forEach((p, i) => {
        this._kotak(x, this.y - tinggi, lebar[i], tinggi);
        p.forEach((b, n) => {
          const w = lebarTeks(b, ukuran, kepala || tebal);
          const rata = kolom[i].rata ?? 'kiri';
          const tx = rata === 'kanan' ? x + lebar[i] - pad - w : rata === 'tengah' ? x + (lebar[i] - w) / 2 : x + pad;
          this._teks(tx, this.y - pad - ukuran - n * lh + 1.5, b, ukuran, kepala || tebal);
        });
        x += lebar[i];
      });
      this.y -= tinggi;
    };
    this._ruang(lh * 3);
    gambarBaris(kolom.map((k) => k.judul), { kepala: true });
    for (const b of baris) {
      if (Array.isArray(b)) gambarBaris(b);
      else gambarBaris(b.sel, { tebal: Boolean(b.tebal) });
    }
    this.y -= 6;
    return this;
  }

  /** Blok tanda tangan di kanan. */
  ttd({ kotaTanggal, jabatan, nama, keterangan = null, tinggi = 46 }) {
    this._ruang(tinggi + 50);
    const x = A4.w - MARGIN.kanan - 210;
    this.y -= 8;
    if (kotaTanggal) {
      this._teks(x, this.y - 9.5, kotaTanggal, 9.5);
      this.y -= 13;
    }
    this._teks(x, this.y - 9.5, jabatan ?? '', 9.5);
    this.y -= 13;
    if (keterangan) {
      for (const b of pecahBaris(keterangan, 205, 7.5)) {
        this._teks(x, this.y - 8, b, 7.5);
        this.y -= 9.5;
      }
    } else {
      this.y -= tinggi;
    }
    this._teks(x, this.y - 10, `( ${nama ?? '..............................'} )`, 9.5, true);
    this.y -= 18;
    return this;
  }

  spasi(pt = 6) {
    this.y -= pt;
    return this;
  }

  /** Susun berkas PDF. @returns {Buffer} */
  selesai() {
    const n = this.halaman.length;
    const kaki = this.opsi.kaki ?? '';
    this.halaman.forEach((ops, i) => {
      const y = MARGIN.bawah - 22;
      ops.push(`0.4 w ${f2(MARGIN.kiri)} ${f2(y + 11)} m ${f2(A4.w - MARGIN.kanan)} ${f2(y + 11)} l S`);
      if (kaki) ops.push(`BT /F1 7 Tf ${f2(MARGIN.kiri)} ${f2(y)} Td ${literal(keWinAnsi(String(kaki).slice(0, 140)))} Tj ET`);
      const hal = `Halaman ${i + 1} dari ${n}`;
      ops.push(`BT /F1 7 Tf ${f2(A4.w - MARGIN.kanan - lebarTeks(hal, 7))} ${f2(y)} Td ${literal(keWinAnsi(hal))} Tj ET`);
    });

    const objek = []; // isi objek (Buffer) berindeks nomor-1
    const tambah = (isi) => {
      objek.push(Buffer.isBuffer(isi) ? isi : Buffer.from(isi, 'latin1'));
      return objek.length;
    };
    const catalog = tambah(''); // diisi belakangan
    const pages = tambah('');
    const f1 = tambah('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2b = tambah('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const kids = [];
    for (const ops of this.halaman) {
      const isi = zlib.deflateSync(Buffer.from(ops.join('\n'), 'latin1'));
      const s = tambah(Buffer.concat([Buffer.from(`<< /Length ${isi.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'), isi, Buffer.from('\nendstream', 'latin1')]));
      kids.push(tambah(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${A4.w} ${A4.h}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2b} 0 R >> >> /Contents ${s} 0 R >>`));
    }
    objek[catalog - 1] = Buffer.from(`<< /Type /Catalog /Pages ${pages} 0 R >>`, 'latin1');
    objek[pages - 1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`, 'latin1');
    const info = this.opsi.info ?? {};
    const d = new Date();
    const p2 = (x) => String(x).padStart(2, '0');
    const tglPdf = `D:${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
    const infoObj = tambah(
      `<< /Title ${literal(keWinAnsi(info.judul ?? this.opsi.judul ?? 'Dokumen'))} /Subject ${literal(keWinAnsi(info.subjek ?? ''))} /Creator ${literal(keWinAnsi(info.pembuat ?? 'SIMRS v2'))} /Producer (SIMRS v2 pdf-sederhana) /CreationDate (${tglPdf}) >>`,
    );

    const bagian = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
    let offset = bagian[0].length;
    const offsets = [];
    objek.forEach((isi, i) => {
      offsets.push(offset);
      const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), isi, Buffer.from('\nendobj\n', 'latin1')]);
      bagian.push(b);
      offset += b.length;
    });
    const xref = [`xref\n0 ${objek.length + 1}\n`, '0000000000 65535 f \n', ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)].join('');
    bagian.push(Buffer.from(`${xref}trailer\n<< /Size ${objek.length + 1} /Root ${catalog} 0 R /Info ${infoObj} 0 R >>\nstartxref\n${offset}\n%%EOF\n`, 'latin1'));
    return Buffer.concat(bagian);
  }
}
