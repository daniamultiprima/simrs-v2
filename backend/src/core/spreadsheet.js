/**
 * SPREADSHEET (XLSX & CSV) TANPA DEPENDENSI TAMBAHAN — dipakai modul Ekspor & Impor.
 *
 *  - XlsxStreamWriter : tulis .xlsx secara STREAMING (baris demi baris) langsung ke
 *                       respons HTTP → ekspor ratusan ribu baris tanpa menumpuk di memori.
 *  - readXlsx         : baca sheet pertama .xlsx (shared strings, inline string, angka,
 *                       tanggal) dengan batas ukuran hasil ekstraksi (anti "zip bomb").
 *  - decodeText       : deteksi encoding CSV (UTF-8 BOM, UTF-16, UTF-8, Windows-1252).
 *  - parseCsv         : RFC 4180 + deteksi pemisah otomatis ( , ; TAB ) — Excel berbahasa
 *                       Indonesia menyimpan CSV dengan titik koma.
 *  - csvLine / safeText : tulis CSV dengan perlindungan "CSV/formula injection".
 *
 * Format .xlsx = arsip ZIP berisi XML (ECMA-376). Penulis memakai entri ZIP "deflate"
 * dengan data descriptor (ukuran & CRC ditulis setelah data) sehingga bisa streaming.
 */
import zlib from 'node:zlib';
import { once } from 'node:events';
import { formatDateTime } from '../utils/date.js';

// =============================================================================
// Perlindungan formula injection
// =============================================================================
/** Teks yang akan dianggap RUMUS oleh Excel/LibreOffice bila diawali karakter ini. */
const FORMULA_PREFIX = /^[=+\-@\t\r]/;

/**
 * Amankan teks untuk sel spreadsheet/CSV: teks yang diawali = + - @ TAB CR diberi
 * awalan apostrof agar ditampilkan sebagai teks, bukan dieksekusi sebagai rumus.
 * Angka negatif murni ("-1500") dibiarkan.
 */
export function safeText(v) {
  const s = String(v);
  if (!FORMULA_PREFIX.test(s)) return s;
  if (/^[+-]?\d+([.,]\d+)?$/.test(s)) return s;
  return `'${s}`;
}

/**
 * Apakah nilai IMPOR tampak seperti rumus berbahaya? Dipakai validasi impor.
 * "+62812..." (nomor HP) & "-5" (angka negatif) tidak dianggap rumus.
 */
export function looksLikeFormula(v) {
  if (typeof v !== 'string' || v === '') return false;
  if (/^[=@\t\r]/.test(v)) return true;
  if (/^[+-]/.test(v) && !/^[+-][\d\s.,()/-]*$/.test(v)) return true;
  return false;
}

// =============================================================================
// CSV
// =============================================================================
/** Satu baris CSV (selalu di-quote bila perlu; teks diamankan dari formula). */
export function csvLine(values, sep = ',') {
  return (
    values
      .map((v) => {
        if (v === null || v === undefined) return '';
        if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
        const s = safeText(v instanceof Date ? formatDateTime(v) : v); // waktu lokal RS, bukan UTC
        return /["\r\n]/.test(s) || s.includes(sep) ? `"${s.replace(/"/g, '""')}"` : s;
      })
      .join(sep) + '\r\n'
  );
}

/**
 * Ubah buffer berkas teks menjadi string dengan mendeteksi encoding.
 * @returns {{ text: string, encoding: 'utf-8'|'utf-8-bom'|'utf-16le'|'utf-16be'|'windows-1252' }}
 */
export function decodeText(buf) {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(buf.subarray(3)), encoding: 'utf-8-bom' };
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(buf.subarray(2)), encoding: 'utf-16le' };
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.from(buf.subarray(2));
    swapped.swap16();
    return { text: new TextDecoder('utf-16le').decode(swapped), encoding: 'utf-16be' };
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), encoding: 'utf-8' };
  } catch {
    // Excel Windows lama menyimpan CSV dalam ANSI (Windows-1252): "é", "ü", "–" dll.
    return { text: new TextDecoder('windows-1252').decode(buf), encoding: 'windows-1252' };
  }
}

/** Tebak pemisah dari baris pertama (di luar tanda kutip). */
export function detectDelimiter(text) {
  const counts = { ',': 0, ';': 0, '\t': 0, '|': 0 };
  let inQ = false;
  for (let i = 0; i < text.length && i < 10_000; i++) {
    const ch = text[i];
    if (ch === '"') inQ = !inQ;
    else if (!inQ && (ch === '\n' || ch === '\r')) break;
    else if (!inQ && ch in counts) counts[ch]++;
  }
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return best[1] > 0 ? best[0] : ',';
}

/**
 * Parser CSV RFC 4180 (kutip ganda, "" sebagai kutip, baris baru di dalam kutip).
 * @returns {string[][]}
 */
export function parseCsv(text, delimiter = detectDelimiter(text)) {
  const rows = [];
  let row = [];
  let field = '';
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQ = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === '') inQ = true;
    else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

// =============================================================================
// XML helper
// =============================================================================
const XML_ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
/** Escape teks XML + buang karakter kontrol yang tidak sah di XML 1.0. */
export function xmlEscape(s) {
  return String(s)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/[&<>"']/g, (c) => XML_ESC[c]);
}

function xmlDecode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
    const k = e.toLowerCase();
    if (k === 'amp') return '&';
    if (k === 'lt') return '<';
    if (k === 'gt') return '>';
    if (k === 'quot') return '"';
    if (k === 'apos') return "'";
    const code = k.startsWith('#x') ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : m;
  });
}

/** 0 → "A", 26 → "AA" */
export function colLetter(i) {
  let n = i + 1;
  let s = '';
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function colIndex(letters) {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

// =============================================================================
// ZIP streaming writer (deflate + data descriptor)
// =============================================================================
class ZipStream {
  /** @param {import('node:stream').Writable} out */
  constructor(out) {
    this.out = out;
    this.offset = 0;
    this.entries = [];
    this.cur = null;
  }

  async #raw(buf) {
    this.offset += buf.length;
    if (!this.out.write(buf)) await once(this.out, 'drain');
  }

  async begin(name) {
    const nameBuf = Buffer.from(name, 'utf8');
    const { time, date } = dosTime(new Date());
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4); // versi minimal
    h.writeUInt16LE(0x0808, 6); // bit 3 (data descriptor) + bit 11 (nama UTF-8)
    h.writeUInt16LE(8, 8); // deflate
    h.writeUInt16LE(time, 10);
    h.writeUInt16LE(date, 12);
    // crc & ukuran = 0 (ada di data descriptor)
    h.writeUInt16LE(nameBuf.length, 26);
    const entry = { nameBuf, time, date, offset: this.offset, crc: 0, csize: 0, usize: 0 };
    await this.#raw(Buffer.concat([h, nameBuf]));
    const deflate = zlib.createDeflateRaw({ level: 6 });
    deflate.on('data', (chunk) => {
      entry.csize += chunk.length;
      this.offset += chunk.length;
      if (!this.out.write(chunk)) {
        deflate.pause();
        this.out.once('drain', () => deflate.resume());
      }
    });
    this.cur = { entry, deflate, ended: once(deflate, 'end') };
  }

  async write(str) {
    const buf = Buffer.isBuffer(str) ? str : Buffer.from(str, 'utf8');
    const { entry, deflate } = this.cur;
    entry.crc = zlib.crc32(buf, entry.crc);
    entry.usize += buf.length;
    if (!deflate.write(buf)) await once(deflate, 'drain');
  }

  async end() {
    const { entry, deflate, ended } = this.cur;
    deflate.end();
    await ended;
    const d = Buffer.alloc(16);
    d.writeUInt32LE(0x08074b50, 0);
    d.writeUInt32LE(entry.crc >>> 0, 4);
    d.writeUInt32LE(entry.csize, 8);
    d.writeUInt32LE(entry.usize, 12);
    await this.#raw(d);
    this.entries.push(entry);
    this.cur = null;
  }

  async file(name, content) {
    await this.begin(name);
    await this.write(content);
    await this.end();
  }

  async finish() {
    const start = this.offset;
    for (const e of this.entries) {
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0);
      c.writeUInt16LE(20, 4);
      c.writeUInt16LE(20, 6);
      c.writeUInt16LE(0x0808, 8);
      c.writeUInt16LE(8, 10);
      c.writeUInt16LE(e.time, 12);
      c.writeUInt16LE(e.date, 14);
      c.writeUInt32LE(e.crc >>> 0, 16);
      c.writeUInt32LE(e.csize, 20);
      c.writeUInt32LE(e.usize, 24);
      c.writeUInt16LE(e.nameBuf.length, 28);
      c.writeUInt32LE(e.offset, 42);
      await this.#raw(Buffer.concat([c, e.nameBuf]));
    }
    const size = this.offset - start;
    const z = Buffer.alloc(22);
    z.writeUInt32LE(0x06054b50, 0);
    z.writeUInt16LE(this.entries.length, 8);
    z.writeUInt16LE(this.entries.length, 10);
    z.writeUInt32LE(size, 12);
    z.writeUInt32LE(start, 16);
    await this.#raw(z);
  }
}

function dosTime(d) {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

// =============================================================================
// XLSX writer
// =============================================================================
/** Indeks gaya sel di styles.xml. */
const STYLE = { text: 0, header: 1, date: 2, datetime: 3, rupiah: 4, number: 5, title: 6, subtitle: 7 };

/** Kode format angka bawaan (dapat diganti per ekspor: Format Dokumen & Ekspor → format_*). */
export const FORMAT_SEL_BAWAAN = { date: 'dd-mm-yyyy', datetime: 'dd-mm-yyyy hh:mm', rupiah: '"Rp"#,##0;[Red]-"Rp"#,##0', number: '#,##0.##' };

/** styles.xml dengan kode format angka/tanggal yang bisa dikonfigurasi (indeks gaya tetap = STYLE). */
export function stylesXml(fmt = {}, warnaHeader = '0E7C86') {
  const f = { ...FORMAT_SEL_BAWAAN, ...fmt };
  const warna = /^[0-9a-f]{6}$/i.test(warnaHeader) ? warnaHeader.toUpperCase() : '0E7C86';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="4"><numFmt numFmtId="164" formatCode="${xmlEscape(f.date)}"/><numFmt numFmtId="165" formatCode="${xmlEscape(f.datetime)}"/><numFmt numFmtId="166" formatCode="${xmlEscape(f.rupiah)}"/><numFmt numFmtId="167" formatCode="${xmlEscape(f.number)}"/></numFmts>
<fonts count="4"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/></font><font><b/><sz val="13"/><name val="Arial"/></font><font><i/><sz val="9"/><color rgb="FF555555"/><name val="Arial"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF${warna}"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="8">
<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
}

/** "2026-11-04" / "2026-11-04 08:30:00" → nomor seri Excel (zona waktu lokal diabaikan). */
export function excelSerial(v) {
  const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  return ms / 86_400_000 + 25569;
}

/**
 * Penulis .xlsx streaming (satu sheet).
 *
 *   const x = new XlsxStreamWriter(res, { sheetName: 'Pasien', columns, title, subtitle });
 *   await x.start();
 *   for await (const row of rows) await x.addRow(row);   // row = array nilai sesuai columns
 *   await x.end();
 *
 * columns: [{ header, width?, format?: 'text'|'number'|'rupiah'|'date'|'datetime' }]
 *
 * Opsi format (diatur per ekspor di Super Admin → Format Dokumen & Ekspor):
 *   subtitle    : teks atau array teks (baris identitas RS / periode / dicetak oleh / filter)
 *   numFmt      : { date, datetime, number, rupiah } kode format sel Excel
 *   freeze      : bekukan baris judul kolom (bawaan true)
 *   autoFilter  : filter otomatis di baris judul kolom (bawaan true)
 *   landscape   : orientasi cetak lembar kerja (bawaan true)
 */
export class XlsxStreamWriter {
  constructor(out, { sheetName = 'Data', columns, title, subtitle, author = 'SIMRS', numFmt, freeze = true, autoFilter = true, landscape = true, headerColor }) {
    this.zip = new ZipStream(out);
    // Karakter terlarang nama sheet Excel diganti "-" lalu spasi dirapikan ("Pemasok / PBF" → "Pemasok - PBF", bukan "Pemasok   PBF").
    this.sheetName = sheetName.replace(/\s*[[\]:*?/\\]+\s*/g, ' - ').replace(/\s+/g, ' ').trim().slice(0, 31).trim() || 'Data';
    this.columns = columns;
    this.title = title;
    this.subtitles = (Array.isArray(subtitle) ? subtitle : [subtitle]).filter(Boolean);
    this.author = author;
    this.numFmt = numFmt;
    this.freeze = freeze;
    this.autoFilter = autoFilter;
    this.landscape = landscape;
    this.headerColor = headerColor;
    this.rowNo = 0;
    this.headerRow = 0;
    this.buffer = '';
  }

  async start() {
    const z = this.zip;
    await z.file(
      '[Content_Types].xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    );
    await z.file(
      '_rels/.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    );
    await z.file(
      'docProps/core.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:creator>${xmlEscape(this.author)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>`,
    );
    await z.file(
      'xl/workbook.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xmlEscape(this.sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    );
    await z.file(
      'xl/_rels/workbook.xml.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    );
    await z.file('xl/styles.xml', stylesXml(this.numFmt, this.headerColor));

    await z.begin('xl/worksheets/sheet1.xml');
    const hdr = this.#headerIndex();
    const cols = this.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width ?? Math.min(45, Math.max(10, String(c.header).length + 4))}" customWidth="1"/>`).join('');
    await z.write(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetViews><sheetView workbookViewId="0">${this.freeze ? `<pane ySplit="${hdr}" topLeftCell="A${hdr + 1}" activePane="bottomLeft" state="frozen"/>` : ''}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols ? `<cols>${cols}</cols>` : ''}<sheetData>`,
    );
    if (this.title) await this.#rawRow([{ v: this.title, s: STYLE.title }]);
    for (const sub of this.subtitles) await this.#rawRow([{ v: sub, s: STYLE.subtitle }]);
    if (this.title || this.subtitles.length) await this.#rawRow([]);
    await this.#rawRow(this.columns.map((c) => ({ v: c.header, s: STYLE.header })));
    this.headerRow = this.rowNo;
  }

  #headerIndex() {
    const n = this.subtitles.length;
    return (this.title ? 1 : 0) + n + (this.title || n ? 1 : 0) + 1;
  }

  async #rawRow(cells) {
    this.rowNo += 1;
    const r = this.rowNo;
    let xml = `<row r="${r}">`;
    cells.forEach((c, i) => {
      if (c.v === null || c.v === undefined || c.v === '') return;
      xml += `<c r="${colLetter(i)}${r}" s="${c.s}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(c.v)}</t></is></c>`;
    });
    xml += '</row>';
    await this.#push(xml);
  }

  async #push(xml) {
    this.buffer += xml;
    if (this.buffer.length > 64_000) {
      const b = this.buffer;
      this.buffer = '';
      await this.zip.write(b);
    }
  }

  /** @param {any[]} values nilai per kolom (urutan = columns) */
  async addRow(values) {
    this.rowNo += 1;
    const r = this.rowNo;
    let xml = `<row r="${r}">`;
    for (let i = 0; i < this.columns.length; i++) {
      const v = values[i];
      if (v === null || v === undefined || v === '') continue;
      const ref = `${colLetter(i)}${r}`;
      const f = this.columns[i].format;
      if (f === 'date' || f === 'datetime') {
        const serial = excelSerial(v instanceof Date ? formatDateTime(v) : v); // jam dinding lokal (Excel tanpa zona)
        if (serial !== null) {
          xml += `<c r="${ref}" s="${f === 'date' ? STYLE.date : STYLE.datetime}"><v>${f === 'date' ? Math.floor(serial) : serial}</v></c>`;
          continue;
        }
      }
      if ((f === 'number' || f === 'rupiah') && v !== '' && Number.isFinite(Number(v))) {
        xml += `<c r="${ref}" s="${f === 'rupiah' ? STYLE.rupiah : STYLE.number}"><v>${Number(v)}</v></c>`;
        continue;
      }
      if (typeof v === 'number' && Number.isFinite(v) && !f) {
        xml += `<c r="${ref}" s="${STYLE.number}"><v>${v}</v></c>`;
        continue;
      }
      // Teks: inline string (aman dari formula — sel teks TIDAK dievaluasi Excel).
      xml += `<c r="${ref}" s="${STYLE.text}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(typeof v === 'boolean' ? (v ? 'Ya' : 'Tidak') : v)}</t></is></c>`;
    }
    xml += '</row>';
    await this.#push(xml);
  }

  async end() {
    const last = Math.max(this.rowNo, this.headerRow);
    const filter = this.columns.length && this.autoFilter ? `<autoFilter ref="A${this.headerRow}:${colLetter(this.columns.length - 1)}${last}"/>` : '';
    await this.#push(`</sheetData>${filter}<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${this.landscape ? 'landscape' : 'portrait'}"/></worksheet>`);
    if (this.buffer) await this.zip.write(this.buffer);
    this.buffer = '';
    await this.zip.end();
    await this.zip.finish();
  }
}

/** Buat .xlsx kecil di memori (mis. templat impor). */
export async function xlsxBuffer(opts, rows) {
  const { PassThrough } = await import('node:stream');
  const out = new PassThrough();
  const chunks = [];
  out.on('data', (c) => chunks.push(c));
  const w = new XlsxStreamWriter(out, opts);
  await w.start();
  for (const r of rows) await w.addRow(r);
  await w.end();
  out.end();
  return Buffer.concat(chunks);
}

// =============================================================================
// XLSX reader
// =============================================================================
/** Baca entri ZIP dari buffer (central directory). */
function unzip(buf, { maxTotal = 80 * 1024 * 1024 } = {}) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Berkas bukan .xlsx yang valid (struktur ZIP tidak ditemukan)');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Struktur ZIP rusak');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;
    total += usize;
    if (total > maxTotal) throw new Error('Isi berkas .xlsx terlalu besar setelah diekstrak');
    files.set(name, { method, csize, usize, local });
  }
  return {
    has: (name) => files.has(name),
    read(name) {
      const f = files.get(name);
      if (!f) return null;
      const lh = f.local;
      const start = lh + 30 + buf.readUInt16LE(lh + 26) + buf.readUInt16LE(lh + 28);
      const data = buf.subarray(start, start + f.csize);
      if (f.method === 0) return data.toString('utf8');
      if (f.method === 8) return zlib.inflateRawSync(data, { maxOutputLength: Math.max(f.usize, 1) + 1024 }).toString('utf8');
      throw new Error(`Metode kompresi ZIP ${f.method} tidak didukung`);
    },
  };
}

const BUILTIN_DATE_FMT = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** Nomor seri Excel → "YYYY-MM-DD" atau "YYYY-MM-DD HH:mm:ss". */
export function serialToDate(serial, withTime = false) {
  const ms = Math.round((serial - 25569) * 86_400_000);
  const d = new Date(ms);
  const date = `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  if (!withTime) return date;
  return `${date} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`;
}

/**
 * Baca sheet pertama .xlsx menjadi array baris (array string).
 * Tanggal dikembalikan "YYYY-MM-DD" (atau dengan jam bila ada pecahan hari).
 * @returns {string[][]}
 */
export function readXlsx(buf, { maxRows = 100_000 } = {}) {
  const zip = unzip(buf);
  // Sheet pertama dari workbook.xml → relasi → path.
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wb = zip.read('xl/workbook.xml');
  const rels = zip.read('xl/_rels/workbook.xml.rels');
  if (wb && rels) {
    const rid = wb.match(/<sheet\b[^>]*\br:id="([^"]+)"/)?.[1] ?? wb.match(/<sheet\b[^>]*\bid="([^"]+)"/)?.[1];
    if (rid) {
      const rel = [...rels.matchAll(/<Relationship\b([^>]*)\/?>/g)].map((m) => m[1]).find((a) => a.includes(`Id="${rid}"`));
      const target = rel?.match(/Target="([^"]+)"/)?.[1];
      if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    }
  }
  const sheet = zip.read(sheetPath);
  if (!sheet) throw new Error('Sheet pertama tidak ditemukan di berkas .xlsx');

  const shared = [];
  const ss = zip.read('xl/sharedStrings.xml');
  if (ss) {
    for (const m of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
      // Abaikan teks fonetik (<rPh>), gabungkan semua run <t>.
      const inner = m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
      shared.push([...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => xmlDecode(t[1])).join(''));
    }
  }

  // Gaya sel bertipe tanggal.
  const dateStyles = new Set();
  const styles = zip.read('xl/styles.xml');
  if (styles) {
    const custom = new Map();
    for (const m of styles.matchAll(/<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)) custom.set(Number(m[1]), xmlDecode(m[2]));
    const xfs = styles.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/)?.[1] ?? '';
    let i = 0;
    for (const m of xfs.matchAll(/<xf\b([^>]*?)(\/>|>)/g)) {
      const id = Number(m[1].match(/numFmtId="(\d+)"/)?.[1] ?? 0);
      const code = custom.get(id);
      const isDate = BUILTIN_DATE_FMT.has(id) || (code ? /(^|[^\\"])[dmyhs]/i.test(code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '')) && !/^[#0.,%\s]*$/.test(code) : false);
      if (isDate) dateStyles.add(i);
      i++;
    }
  }

  const rows = [];
  const selTeks = new Set();
  // Sel ANGKA (t="n", bukan tanggal): kolom identitas (NIK, NPWP, No. BPJS, rekening) yang tersimpan sebagai
  // angka sudah kehilangan digit (>15 digit) / nol di depan — pemanggil menolaknya (lihat impor.normalisasi).
  const selAngka = new Set();
  // Baris kosong self-closing (<row r="3"/>) dicocokkan LEBIH DULU — bila tidak, pola pertama ikut
  // "menelan" baris berikutnya sampai </row> sehingga datanya tercatat di nomor baris yang salah.
  for (const rm of sheet.matchAll(/<row\b([^>]*?)\/>|<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const attrs = rm[1] ?? rm[2] ?? '';
    const rIdx = Number(attrs.match(/\br="(\d+)"/)?.[1] ?? rows.length + 1) - 1;
    const row = [];
    for (const cm of (rm[3] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const a = cm[1];
      const ref = a.match(/\br="([A-Z]+)\d+"/)?.[1];
      const ci = ref ? colIndex(ref) : row.length;
      const t = a.match(/\bt="([^"]+)"/)?.[1] ?? 'n';
      const s = Number(a.match(/\bs="(\d+)"/)?.[1] ?? 0);
      const body = cm[2] ?? '';
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let val = '';
      if (t === 's') val = shared[Number(v)] ?? '';
      else if (t === 'inlineStr') val = [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((x) => xmlDecode(x[1])).join('');
      else if (t === 'b') val = v === '1' ? 'TRUE' : 'FALSE';
      else if (t === 'str' || t === 'e') val = v != null ? xmlDecode(v) : '';
      // Sel bertipe tanggal ISO 8601 (t="d", mis. dari LibreOffice/pustaka lain) → "YYYY-MM-DD[ HH:mm:ss]".
      else if (t === 'd') val = v ? xmlDecode(v).replace('T', ' ').replace(/(\.\d+)?Z?$/, '').replace(/ 00:00:00$/, '') : '';
      else if (v != null && v !== '') {
        const num = Number(v);
        if (dateStyles.has(s) && Number.isFinite(num)) val = serialToDate(num, num % 1 !== 0);
        // Angka bulat besar (NIK/No. BPJS yang tersimpan sebagai angka) → tanpa notasi ilmiah.
        else if (Number.isFinite(num) && Number.isInteger(num) && Math.abs(num) >= 1e15) val = BigInt(Math.round(num)).toString();
        else if (Number.isFinite(num)) val = String(num);
        else val = xmlDecode(v);
        if (t === 'n' && !dateStyles.has(s) && Number.isFinite(num)) selAngka.add(`${rIdx}:${ci}`);
      }
      row[ci] = val;
      if (t === 's' || t === 'inlineStr' || t === 'str') selTeks.add(`${rIdx}:${ci}`);
    }
    for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = '';
    rows[rIdx] = row;
    if (rows.length > maxRows + 10) throw new Error(`Jumlah baris melebihi batas ${maxRows}`);
  }
  for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
  // Posisi sel bertipe TEKS ("baris:kolom", 0-based): angka yang diketik di sel teks (templat impor
  // berformat Teks) mengikuti format Indonesia "1.500" = seribu lima ratus — bukan 1,5 — sama seperti CSV.
  Object.defineProperty(rows, 'selTeks', { value: selTeks, enumerable: false });
  Object.defineProperty(rows, 'selAngka', { value: selAngka, enumerable: false });
  return rows;
}

/**
 * Baca berkas tabel (CSV / XLSX) dari buffer.
 * @returns {{ rows: string[][], format: 'csv'|'xlsx', encoding?: string, delimiter?: string }}
 */
export function readTable(buf, filename = '', opts = {}) {
  const isZip = buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50;
  if (isZip || /\.xlsx$/i.test(filename)) {
    if (!isZip) throw new Error('Berkas berekstensi .xlsx tetapi isinya bukan Excel (.xlsx)');
    return { rows: readXlsx(buf, opts), format: 'xlsx' };
  }
  if (/\.xls$/i.test(filename) || (buf.length > 8 && buf.readUInt32LE(0) === 0xe011cfd0)) {
    throw new Error('Format .xls (Excel 97-2003) tidak didukung. Simpan ulang sebagai .xlsx atau CSV.');
  }
  const { text, encoding } = decodeText(buf);
  const delimiter = detectDelimiter(text);
  return { rows: parseCsv(text, delimiter), format: 'csv', encoding, delimiter };
}
