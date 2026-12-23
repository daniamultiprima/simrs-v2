/**
 * ASTM — protokol alat laboratorium (fungsi murni + mesin status penerima).
 *
 *  - ASTM E1381-02 (CLSI LIS1-A) lapisan rendah: penerima menjawab <ENQ> dengan <ACK>, lalu
 *    menerima bingkai  <STX> FN teks <ETB|ETX> C1 C2 <CR><LF>  (FN = nomor bingkai 1..7,0 berulang;
 *    C1C2 = checksum heksa huruf besar = jumlah byte dari FN s.d. ETB/ETX mod 256). Bingkai benar →
 *    <ACK>, salah → <NAK>. <EOT> mengakhiri transmisi. Teks bingkai maksimal 240 karakter (ETB =
 *    lanjutan, ETX = akhir rekaman).
 *  - ASTM E1394-97 (CLSI LIS2-A2) rekaman: H (header, mendefinisikan pemisah di H-2 "|\^&"),
 *    P (pasien), O (order: O-3 Specimen ID, O-5 Universal Test ID), R (hasil: R-3 Universal Test
 *    ID ^^^kode, R-4 nilai, R-5 satuan, R-7 flag), C (komentar), L (terminator).
 */

export const ENQ = 0x05;
export const ACK = 0x06;
export const NAK = 0x15;
export const EOT = 0x04;
export const STX = 0x02;
export const ETX = 0x03;
export const ETB = 0x17;

/** Checksum E1381: jumlah byte FN..ETX/ETB mod 256 → 2 digit heksa huruf besar. */
export function checksumAstm(bagian) {
  let s = 0;
  for (const b of Buffer.from(bagian, 'latin1')) s = (s + b) % 256;
  return s.toString(16).toUpperCase().padStart(2, '0');
}

/** Bangun satu bingkai E1381 (untuk pengujian / simulasi alat). */
export function bingkaiAstm(fn, teks, akhir = true) {
  const inti = `${fn % 8}${teks}${String.fromCharCode(akhir ? ETX : ETB)}`;
  return Buffer.from(`${String.fromCharCode(STX)}${inti}${checksumAstm(inti)}\r\n`, 'latin1');
}

/**
 * Mesin status penerima E1381 untuk satu koneksi.
 * `terima(buf)` → { balas: Buffer[] (ACK/NAK untuk ditulis ke soket), pesan: string[] (transmisi utuh) }.
 */
export class PenerimaAstm {
  constructor(maksByte = 512 * 1024) {
    this.maks = maksByte;
    this.reset();
  }

  reset() {
    this.buf = Buffer.alloc(0);
    this.teks = '';
    this.rekaman = '';
    this.fnHarap = 1;
    this.aktif = false;
  }

  terima(chunk) {
    const balas = [];
    const pesan = [];
    this.buf = Buffer.concat([this.buf, chunk]);
    if (this.buf.length > this.maks || this.teks.length > this.maks) throw new Error('Transmisi ASTM melebihi batas ukuran');
    for (;;) {
      if (!this.buf.length) break;
      const b = this.buf[0];
      if (b === ENQ) {
        this.buf = this.buf.subarray(1);
        this.teks = '';
        this.rekaman = '';
        this.fnHarap = 1;
        this.aktif = true;
        balas.push(Buffer.from([ACK]));
        continue;
      }
      if (b === EOT) {
        this.buf = this.buf.subarray(1);
        if (this.aktif && this.teks) pesan.push(this.teks);
        this.aktif = false;
        this.teks = '';
        this.rekaman = '';
        continue;
      }
      if (b !== STX) {
        this.buf = this.buf.subarray(1); // abaikan byte di luar bingkai
        continue;
      }
      // Bingkai: STX FN teks ETX/ETB C1 C2 CR LF
      let akhirIdx = -1;
      for (let i = 1; i < this.buf.length; i++) if (this.buf[i] === ETX || this.buf[i] === ETB) {
        akhirIdx = i;
        break;
      }
      if (akhirIdx < 0 || this.buf.length < akhirIdx + 5) break; // tunggu sisa bingkai
      const inti = this.buf.subarray(1, akhirIdx + 1).toString('latin1');
      const cs = this.buf.subarray(akhirIdx + 1, akhirIdx + 3).toString('latin1').toUpperCase();
      this.buf = this.buf.subarray(akhirIdx + 5);
      const fn = Number(inti[0]);
      if (!this.aktif || checksumAstm(inti) !== cs || !Number.isInteger(fn)) {
        balas.push(Buffer.from([NAK]));
        continue;
      }
      if (fn !== this.fnHarap % 8) {
        // Bingkai ulang (FN sebelumnya) → ACK tanpa menambah data; lainnya NAK.
        balas.push(Buffer.from([fn === (this.fnHarap + 7) % 8 ? ACK : NAK]));
        continue;
      }
      this.fnHarap++;
      const isi = inti.slice(1, -1);
      this.rekaman += isi;
      if (inti.endsWith(String.fromCharCode(ETX))) {
        this.teks += this.rekaman.endsWith('\r') ? this.rekaman : `${this.rekaman}\r`;
        this.rekaman = '';
      }
      balas.push(Buffer.from([ACK]));
    }
    return { balas, pesan };
  }
}

/**
 * Parse teks rekaman ASTM E1394 (rekaman dipisah CR).
 * @returns {{ pengirim: string, pemisah: object, order: { no_order: string, kode: string[], hasil: { kode_parameter:string, nilai:string, satuan:string, flag:string }[] }[] }}
 */
export function parseAstm(teks) {
  const recs = String(teks ?? '').split(/\r\n|\r|\n/).map((l) => l.replace(/^\d(?=[A-Z]\|)/, '')).filter((l) => l.length);
  const h = recs.find((r) => r[0] === 'H');
  if (!h) throw new Error('Transmisi ASTM tanpa rekaman H (header)');
  const pem = { field: h[1], rep: h[2], comp: h[3], esc: h[4] };
  const f = (r) => r.split(pem.field);
  const komp = (v, n) => String(v ?? '').split(pem.rep)[0].split(pem.comp)[n - 1] ?? '';
  const hf = f(h);
  // H-5 = sender name/ID (indeks 4 karena H-1 = "H", H-2 = pemisah berisi | sendiri sudah terpecah)
  const pengirim = komp(hf[4] ?? '', 1);
  const order = [];
  let cur = null;
  for (const r of recs) {
    const x = f(r);
    if (r[0] === 'O') {
      // O-3 Specimen ID (diisi SIMRS = no. order), O-4 Instrument Specimen ID, O-5 Universal Test ID.
      cur = { no_order: komp(x[2], 1) || komp(x[3], 1), kode: [], hasil: [] };
      const tests = String(x[4] ?? '').split(pem.rep).map((t) => t.split(pem.comp)[3] || t.split(pem.comp).filter(Boolean).at(-1)).filter(Boolean);
      cur.kode = tests;
      order.push(cur);
    } else if (r[0] === 'R' && cur) {
      const ut = String(x[2] ?? '').split(pem.comp);
      // Universal Test ID: ^^^kode_lokal[^...] — ambil komponen ke-4, atau komponen terisi pertama.
      const kode = (ut[3] || ut.find(Boolean) || '').trim();
      cur.hasil.push({ kode_parameter: kode, nilai: komp(x[3], 1).trim(), satuan: komp(x[4], 1).trim(), flag: komp(x[6], 1).trim() });
    }
  }
  return { pengirim, pemisah: pem, order };
}

/** Samarkan rekaman P (nama, tanggal lahir, alamat, telepon, dokter) sebelum log. */
export function samarkanAstm(teks, maks = 16_000) {
  const out = String(teks ?? '')
    .split(/\r\n|\r|\n/)
    .map((l) => {
      if (!/^\d?P\|/.test(l)) return l;
      const x = l.split('|');
      for (const i of [5, 6, 7, 10, 12, 13]) if (x[i]) x[i] = '***';
      return x.join('|');
    })
    .join('\r');
  return out.length > maks ? `${out.slice(0, maks)}…[dipotong]` : out;
}
