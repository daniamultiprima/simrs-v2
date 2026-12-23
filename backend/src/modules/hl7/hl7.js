/**
 * HL7 v2 — PARSER & PEMBANGUN PESAN (fungsi murni, tanpa database; diuji tests/hl7-gateway.test.js).
 *
 * Acuan:
 *  - HL7 v2.3.1 bab 2 "Control": struktur pesan, MSH, MSA/ERR, aturan escape
 *    (\F\ field, \S\ komponen, \T\ subkomponen, \R\ repetisi, \E\ escape; FT: \.br\ baris baru).
 *  - HL7 v2.3.1 bab 4 "Order Entry" (ORM^O01: PID, PV1, ORC, OBR) & bab 7 "Observation
 *    Reporting" (ORU^R01: OBR, OBX).
 *  - IHE Radiology Technical Framework Vol. 2, RAD-4 "Procedure Scheduled" (ORM v2.3.1):
 *    OBR-18 Placer Field 1 = Accession Number (→ DICOM 0008,0050), OBR-19 Placer Field 2 =
 *    Requested Procedure ID (0040,1001), OBR-20 Filler Field 1 = Scheduled Procedure Step ID
 *    (0040,0009), OBR-24 Diagnostic Service Section ID = Modality (0008,0060).
 *
 * Model data: pesan = daftar segmen; segmen = { name, fields[] } dengan fields[n] = isi
 * mentah field ke-n (TANPA unescape) sesuai penomoran HL7 (MSH-1 = pemisah field,
 * MSH-2 = karakter encoding). Ambil nilai dengan `nilai(seg, field, komponen, repetisi)`.
 */

export const ENC_DEFAULT = { field: '|', comp: '^', rep: '~', esc: '\\', sub: '&' };
export const VERSI_DEFAULT = '2.3.1';

const p2 = (n) => String(n).padStart(2, '0');

/** Waktu HL7 TS (YYYYMMDDHHMMSS) dari Date / string "YYYY-MM-DD HH:MM:SS" waktu lokal RS. */
export function waktuHl7(v = new Date()) {
  if (v instanceof Date) {
    return `${v.getFullYear()}${p2(v.getMonth() + 1)}${p2(v.getDate())}${p2(v.getHours())}${p2(v.getMinutes())}${p2(v.getSeconds())}`;
  }
  const m = String(v ?? '').match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return '';
  return `${m[1]}${m[2]}${m[3]}${m[4] ? `${m[4]}${m[5]}${m[6] ?? '00'}` : ''}`;
}

/** Escape teks bebas agar aman dimasukkan sebagai NILAI komponen HL7. */
export function escapeHl7(s, enc = ENC_DEFAULT) {
  if (s == null) return '';
  let out = '';
  for (const ch of String(s).replace(/\r\n|\r|\n/g, ' ')) {
    if (ch === enc.esc) out += `${enc.esc}E${enc.esc}`;
    else if (ch === enc.field) out += `${enc.esc}F${enc.esc}`;
    else if (ch === enc.comp) out += `${enc.esc}S${enc.esc}`;
    else if (ch === enc.sub) out += `${enc.esc}T${enc.esc}`;
    else if (ch === enc.rep) out += `${enc.esc}R${enc.esc}`;
    else if (ch.charCodeAt(0) < 32) out += ' ';
    else out += ch;
  }
  return out;
}

/** Kebalikan escapeHl7. `\.br\` (FT) → baris baru; urutan escape lain tak dikenal dibuang. */
export function unescapeHl7(s, enc = ENC_DEFAULT) {
  const e = enc.esc;
  const str = s == null ? '' : String(s);
  if (!str.includes(e)) return str;
  const PETA = { F: enc.field, S: enc.comp, T: enc.sub, R: enc.rep, E: enc.esc, '.br': '\n' };
  let out = '';
  let i = 0;
  while (i < str.length) {
    const ch = str[i];
    if (ch !== e) {
      out += ch;
      i++;
      continue;
    }
    const tutup = str.indexOf(e, i + 1);
    if (tutup < 0) {
      out += str.slice(i); // escape tidak ditutup → apa adanya
      break;
    }
    out += PETA[str.slice(i + 1, tutup)] ?? ''; // urutan tak dikenal (\H\, \Xhh\ …) dibuang
    i = tutup + 1;
  }
  return out;
}

/**
 * Parse pesan HL7 v2. Segmen dipisah CR (LF/CRLF juga diterima).
 * @returns {{ enc: typeof ENC_DEFAULT, segments: { name: string, fields: string[] }[] }}
 */
export function parseHl7(text) {
  const raw = String(text ?? '').replace(/^\uFEFF/, '');
  const lines = raw.split(/\r\n|\r|\n/).map((l) => l.trimEnd()).filter((l) => l.length);
  if (!lines.length || !lines[0].startsWith('MSH') || lines[0].length < 8) throw new Error('Pesan HL7 harus diawali segmen MSH');
  const field = lines[0][3];
  const encChars = lines[0].slice(4, 8);
  const enc = { field, comp: encChars[0] ?? '^', rep: encChars[1] ?? '~', esc: encChars[2] ?? '\\', sub: encChars[3] ?? '&' };
  const segments = lines.map((line) => {
    const parts = line.split(field);
    const name = parts[0];
    if (!/^[A-Z][A-Z0-9]{2}$/.test(name)) throw new Error(`Nama segmen tidak valid: ${name.slice(0, 10)}`);
    // MSH: fields[1] = pemisah field, fields[2] = karakter encoding, lalu MSH-3 dst.
    const fields = name === 'MSH' ? [name, field, ...parts.slice(1)] : parts;
    return { name, fields };
  });
  return { enc, segments };
}

/**
 * Nilai satu (sub)komponen, sudah di-unescape. Penomoran 1-based seperti spesifikasi
 * (komponen 1 = bagian sebelum ^ pertama). komponen 0 = field utuh (mentah, di-unescape).
 */
export function nilai(seg, fieldNo, komponen = 1, repetisi = 0, enc = ENC_DEFAULT) {
  if (!seg) return '';
  const f = seg.fields[fieldNo];
  if (f == null || f === '') return '';
  if (seg.name === 'MSH' && fieldNo <= 2) return f;
  const rep = f.split(enc.rep)[repetisi] ?? '';
  if (!komponen) return unescapeHl7(rep, enc);
  return unescapeHl7(rep.split(enc.comp)[komponen - 1] ?? '', enc);
}

export const segmen = (msg, name) => msg.segments.find((s) => s.name === name) ?? null;
export const semuaSegmen = (msg, name) => msg.segments.filter((s) => s.name === name);

/** Field dibangun dari string (sudah aman), atau array komponen (masing-masing di-escape). */
function bangunField(v, enc) {
  if (v == null) return '';
  if (Array.isArray(v)) {
    // Buang komponen kosong di ekor agar ringkas ("A^B^^" → "A^B").
    const komp = v.map((x) => (Array.isArray(x) ? x.map((y) => escapeHl7(y, enc)).join(enc.sub) : escapeHl7(x, enc)));
    while (komp.length && komp.at(-1) === '') komp.pop();
    return komp.join(enc.comp);
  }
  if (typeof v === 'object' && v.mentah != null) return String(v.mentah);
  return escapeHl7(v, enc);
}

/**
 * Bangun satu segmen. `fields` diindeks seperti nomor field (fields[1] = field 1).
 * Untuk MSH, field 1 & 2 diisi otomatis.
 */
export function bangunSegmen(name, fields, enc = ENC_DEFAULT) {
  const arr = [...fields];
  if (name === 'MSH') {
    const rest = arr.slice(3).map((v) => bangunField(v, enc));
    while (rest.length && rest.at(-1) === '') rest.pop();
    return `MSH${enc.field}${enc.comp}${enc.rep}${enc.esc}${enc.sub}${rest.length ? enc.field : ''}${rest.join(enc.field)}`;
  }
  const rest = arr.slice(1).map((v) => bangunField(v, enc));
  while (rest.length && rest.at(-1) === '') rest.pop();
  return `${name}${enc.field}${rest.join(enc.field)}`;
}

/** Gabungkan segmen dengan terminator CR (wajib HL7). */
export const gabungSegmen = (lines) => `${lines.join('\r')}\r`;

/** Nomor kontrol pesan (MSH-10) — unik, ≤ 20 karakter. */
export function controlId(prefix = 'S') {
  const t = Date.now().toString(36).toUpperCase();
  const r = Math.floor(Math.random() * 36 ** 4).toString(36).toUpperCase().padStart(4, '0');
  return `${prefix}${t}${r}`.slice(0, 20);
}

/**
 * MSH standar.
 * @param {{ sendingApp?:string, sendingFacility?:string, receivingApp?:string, receivingFacility?:string,
 *           tipe:string, controlId:string, versi?:string, waktu?:Date|string, prosesId?:string }} o
 */
export function bangunMsh(o) {
  const [kode, event, struktur] = String(o.tipe).split('^');
  const f = [];
  f[3] = o.sendingApp || 'SIMRS';
  f[4] = o.sendingFacility || '';
  f[5] = o.receivingApp || '';
  f[6] = o.receivingFacility || '';
  f[7] = waktuHl7(o.waktu ?? new Date());
  f[9] = [kode, event, struktur].filter((x) => x != null);
  f[10] = o.controlId;
  f[11] = o.prosesId || 'P';
  f[12] = o.versi || VERSI_DEFAULT;
  return bangunSegmen('MSH', f);
}

const SEX = { L: 'M', P: 'F' };
const KELAS_PASIEN = { RJ: 'O', IGD: 'E', RI: 'I' };
const PRIORITAS = { CITO: 'S', RUTIN: 'R' };

/**
 * ORM^O01 — order baru (NW) / batal (CA) untuk LIS atau RIS (broker Modality Worklist).
 *
 * @param {{
 *   tujuan: 'LIS'|'RIS', kontrol: 'NW'|'CA', controlId: string, versi?: string,
 *   sendingApp?: string, sendingFacility?: string, receivingApp?: string, receivingFacility?: string,
 *   pasien: { no_rm: string, nama?: string, tanggal_lahir?: string, jenis_kelamin?: string },
 *   kunjungan: { no_registrasi: string, jenis: string, unit_kode?: string, unit_nama?: string },
 *   order: { no_order: string, prioritas?: string, waktu_order?: string, diagnosa_klinis?: string,
 *            dokter_kode?: string, dokter_nama?: string, catatan?: string },
 *   items: { id: number, kode: string, nama: string, loinc?: string|null, acsn?: string|null, modalitas?: string|null }[]
 * }} o
 * @returns {string} pesan (segmen dipisah CR)
 */
export function bangunOrm(o) {
  const lines = [
    bangunMsh({ ...o, tipe: 'ORM^O01' }),
    bangunSegmen('PID', [
      'PID',
      '1',
      '',
      [o.pasien.no_rm, '', '', o.sendingFacility || 'SIMRS', 'MR'],
      '',
      o.pasien.nama ? [o.pasien.nama] : '',
      '',
      waktuHl7(o.pasien.tanggal_lahir ?? '').slice(0, 8),
      SEX[o.pasien.jenis_kelamin] ?? 'U',
    ]),
    bangunSegmen('PV1', (() => {
      const f = ['PV1', '1', KELAS_PASIEN[o.kunjungan.jenis] ?? 'O', [o.kunjungan.unit_kode ?? '', '', '', '', '', '', '', '', o.kunjungan.unit_nama ?? '']];
      f[8] = o.order.dokter_kode ? [o.order.dokter_kode, o.order.dokter_nama ?? ''] : '';
      f[19] = o.kunjungan.no_registrasi;
      return f;
    })()),
  ];
  const waktu = waktuHl7(o.order.waktu_order ?? new Date());
  const prio = PRIORITAS[o.order.prioritas] ?? 'R';
  o.items.forEach((it, i) => {
    const orc = ['ORC', o.kontrol, [o.order.no_order, o.sendingApp || 'SIMRS'], '', [o.order.no_order]];
    orc[5] = o.kontrol === 'CA' ? 'CA' : 'SC';
    orc[7] = ['', '', '', waktu, '', prio];
    orc[9] = waktu;
    orc[12] = o.order.dokter_kode ? [o.order.dokter_kode, o.order.dokter_nama ?? ''] : '';
    lines.push(bangunSegmen('ORC', orc));
    const kodeLayanan = o.tujuan === 'LIS' && it.loinc ? [it.loinc, it.nama, 'LN', it.kode, it.nama, 'L'] : [it.kode, it.nama, 'L'];
    const obr = ['OBR', String(i + 1), [o.order.no_order, o.sendingApp || 'SIMRS'], '', kodeLayanan];
    obr[5] = prio;
    obr[6] = waktu;
    obr[7] = waktu;
    obr[13] = o.order.diagnosa_klinis ?? '';
    obr[16] = o.order.dokter_kode ? [o.order.dokter_kode, o.order.dokter_nama ?? ''] : '';
    if (o.tujuan === 'RIS') {
      // IHE SWF RAD-4: OBR-18 Accession Number, OBR-19 Requested Procedure ID, OBR-20 SPS ID, OBR-24 modalitas.
      obr[18] = it.acsn ?? '';
      obr[19] = it.acsn ?? '';
      obr[20] = it.acsn ?? '';
      obr[24] = it.modalitas ?? '';
    } else {
      obr[24] = 'LAB';
    }
    obr[27] = ['', '', '', waktu, '', prio];
    if (o.order.catatan) obr[13] = [o.order.diagnosa_klinis ?? '', o.order.catatan].filter(Boolean).join(' / ');
    lines.push(bangunSegmen('OBR', obr));
  });
  return gabungSegmen(lines);
}

/** Event ADT keluar yang didukung (N2-37) & struktur pesannya (MSH-9.3, HL7 v2.3.1 bab 3). */
export const ADT_EVENT = {
  A01: { struktur: 'ADT_A01', label: 'Admisi rawat inap' },
  A04: { struktur: 'ADT_A01', label: 'Registrasi rawat jalan / IGD' },
  A08: { struktur: 'ADT_A01', label: 'Pembaruan data pasien/kunjungan' },
  A03: { struktur: 'ADT_A03', label: 'Pulang / kunjungan selesai' },
  A40: { struktur: 'ADT_A39', label: 'Gabung pasien (No. RM duplikat)' },
};

/**
 * ADT keluar ke LIS / RIS / broker PACS (HL7 v2.3.1 bab 3; IHE RAD-1/RAD-12 "Patient Registration/Update").
 *   A01/A04/A08/A03 : MSH, EVN, PID, PV1        (A08 tanpa kunjungan → PV1-2 "N" tidak berlaku)
 *   A40             : MSH, EVN, PID, MRG        (MRG-1 = No. RM duplikat yang digabung ke PID-3)
 * Identitas pribadi di PID-5/7/11/13 disamarkan saat disimpan ke log (samarkanHl7).
 *
 * @param {{
 *   event: 'A01'|'A04'|'A08'|'A03'|'A40', controlId: string, versi?: string, waktu?: Date|string,
 *   sendingApp?: string, sendingFacility?: string, receivingApp?: string,
 *   pasien: { no_rm: string, nama?: string, tanggal_lahir?: string, jenis_kelamin?: string, alamat?: string, no_hp?: string },
 *   kunjungan?: { no_registrasi: string, jenis: string, unit_kode?: string, unit_nama?: string, kamar?: string, bed?: string,
 *                 dokter_kode?: string, dokter_nama?: string, waktu_daftar?: string, waktu_selesai?: string } | null,
 *   mrg?: { no_rm: string } | null
 * }} o
 */
export function bangunAdt(o) {
  const ev = ADT_EVENT[o.event];
  if (!ev) throw new Error(`Event ADT ${o.event} tidak didukung`);
  if (!o.pasien?.no_rm) throw new Error('No. RM pasien wajib untuk pesan ADT');
  if (o.event === 'A40' && !o.mrg?.no_rm) throw new Error('A40 memerlukan No. RM pasien yang digabung (MRG-1)');
  if (['A01', 'A04', 'A03'].includes(o.event) && !o.kunjungan?.no_registrasi) throw new Error(`ADT ${o.event} memerlukan data kunjungan`);
  const fac = o.sendingFacility || 'SIMRS';
  const lines = [
    bangunMsh({ ...o, tipe: `ADT^${o.event}^${ev.struktur}` }),
    bangunSegmen('EVN', ['EVN', o.event, waktuHl7(o.waktu ?? new Date())]),
  ];
  const pid = ['PID', '1', '', [o.pasien.no_rm, '', '', fac, 'MR'], '', o.pasien.nama ? [o.pasien.nama] : '', '', waktuHl7(o.pasien.tanggal_lahir ?? '').slice(0, 8), SEX[o.pasien.jenis_kelamin] ?? 'U'];
  pid[11] = o.pasien.alamat ? [o.pasien.alamat] : '';
  pid[13] = o.pasien.no_hp ? [o.pasien.no_hp] : '';
  lines.push(bangunSegmen('PID', pid));
  if (o.event === 'A40') {
    lines.push(bangunSegmen('MRG', ['MRG', [o.mrg.no_rm, '', '', fac, 'MR']]));
    return gabungSegmen(lines);
  }
  const k = o.kunjungan;
  const pv1 = ['PV1', '1', k ? KELAS_PASIEN[k.jenis] ?? 'O' : 'N'];
  if (k) {
    pv1[3] = [k.unit_kode ?? '', k.kamar ?? '', k.bed ?? '', '', '', '', '', '', k.unit_nama ?? ''];
    pv1[7] = k.dokter_kode ? [k.dokter_kode, k.dokter_nama ?? ''] : '';
    pv1[19] = k.no_registrasi;
    pv1[44] = waktuHl7(k.waktu_daftar ?? '');
    if (o.event === 'A03') pv1[45] = waktuHl7(k.waktu_selesai ?? '');
  }
  lines.push(bangunSegmen('PV1', pv1));
  return gabungSegmen(lines);
}

/**
 * ACK untuk pesan masuk (MSA-1: AA diterima, AE galat data, AR ditolak).
 * @param {{ fields: string[] }} mshAsal segmen MSH pesan yang dibalas (boleh null bila tak terbaca)
 */
export function bangunAck(mshAsal, kode, teks = '', { controlId: cid, sendingApp = 'SIMRS', sendingFacility = '', versi } = {}) {
  const g = (n) => (mshAsal ? nilai(mshAsal, n, 0) : '');
  const tipeAsal = mshAsal ? nilai(mshAsal, 9, 2) : '';
  const lines = [
    bangunMsh({
      sendingApp,
      sendingFacility,
      receivingApp: g(3),
      receivingFacility: g(4),
      tipe: tipeAsal ? `ACK^${tipeAsal}` : 'ACK',
      controlId: cid ?? controlId('A'),
      versi: versi || g(12) || VERSI_DEFAULT,
      prosesId: g(11) || 'P',
    }),
    bangunSegmen('MSA', ['MSA', kode, g(10), String(teks ?? '').slice(0, 80)]),
  ];
  if (kode !== 'AA' && kode !== 'CA' && teks) lines.push(bangunSegmen('ERR', ['ERR', ['', '', '', String(teks).slice(0, 200)]]));
  return gabungSegmen(lines);
}

/** Baca ACK: { kode, controlId, teks }. Bukan ACK / tanpa MSA → lempar. */
export function bacaAck(text) {
  const msg = parseHl7(text);
  const msa = segmen(msg, 'MSA');
  if (!msa) throw new Error('Balasan tanpa segmen MSA');
  const err = segmen(msg, 'ERR');
  return {
    kode: nilai(msa, 1, 1, 0, msg.enc).toUpperCase(),
    controlId: nilai(msa, 2, 1, 0, msg.enc),
    teks: nilai(msa, 3, 0, 0, msg.enc) || (err ? nilai(err, 1, 4, 0, msg.enc) || nilai(err, 1, 0, 0, msg.enc) : ''),
  };
}

/** NMD^N02 (application management) — dipakai "Uji koneksi" tanpa data pasien. */
export function bangunNmd(o) {
  return gabungSegmen([bangunMsh({ ...o, tipe: 'NMD^N02' }), bangunSegmen('NCK', ['NCK', waktuHl7(new Date())])]);
}

/**
 * ORU^R01 → daftar kelompok hasil per OBR.
 * @returns {{ no_order:string, filler:string, acsn:string, kode:string, obx: { tipe:string, kode:string, sistem:string, nama:string, nilai:string, satuan:string, flag:string, status:string }[] }[]}
 */
export function bacaOru(msg) {
  const enc = msg.enc;
  const grup = [];
  let cur = null;
  for (const s of msg.segments) {
    if (s.name === 'OBR') {
      cur = {
        no_order: nilai(s, 2, 1, 0, enc),
        filler: nilai(s, 3, 1, 0, enc),
        kode: nilai(s, 4, 1, 0, enc),
        acsn: nilai(s, 18, 1, 0, enc),
        obx: [],
      };
      grup.push(cur);
    } else if (s.name === 'OBX' && cur) {
      const tipe = nilai(s, 2, 1, 0, enc).toUpperCase();
      // OBX-5 dapat berulang (~); untuk teks (TX/FT) gabungkan semua repetisi sebagai baris.
      const reps = String(s.fields[5] ?? '').split(enc.rep).map((r) => (['TX', 'FT', 'ST'].includes(tipe) ? unescapeHl7(r, enc) : unescapeHl7(r.split(enc.comp)[0] ?? '', enc)));
      cur.obx.push({
        tipe,
        kode: nilai(s, 3, 1, 0, enc),
        nama: nilai(s, 3, 2, 0, enc),
        sistem: nilai(s, 3, 3, 0, enc).toUpperCase(),
        nilai: reps.join('\n').trim(),
        satuan: nilai(s, 6, 1, 0, enc),
        flag: nilai(s, 8, 1, 0, enc),
        status: nilai(s, 11, 1, 0, enc).toUpperCase(),
      });
    }
  }
  return grup;
}

// ---- Penyamaran payload untuk log (KEAMANAN / PDP) ------------------------------
const TERSAMAR = '***';
/** Field identitas yang disamarkan per segmen (No. RM PID-3 dipertahankan untuk penelusuran). */
const SAMAR = {
  PID: [2, 4, 5, 6, 7, 9, 11, 12, 13, 14, 19, 20, 21],
  NK1: [2, 3, 4, 5, 6, 7, 12, 13, 33],
  GT1: [3, 4, 5, 6, 7, 8, 12, 19],
  IN1: [16, 17, 18, 19, 36, 49],
};

/**
 * Samarkan identitas pasien di pesan HL7 sebelum disimpan ke log. Pesan rusak tetap
 * disamarkan secara kasar (segmen PID/NK1 dibuang isinya). Panjang dibatasi `maks`.
 */
export function samarkanHl7(text, maks = 16_000) {
  const s = String(text ?? '');
  let out;
  try {
    const msg = parseHl7(s);
    out = msg.segments
      .map((seg) => {
        const idx = SAMAR[seg.name];
        if (!idx) return seg.name === 'MSH' ? [seg.name, ...seg.fields.slice(2)].join(msg.enc.field) : seg.fields.join(msg.enc.field);
        const f = [...seg.fields];
        for (const i of idx) if (f[i]) f[i] = TERSAMAR;
        return f.join(msg.enc.field);
      })
      .join('\r');
  } catch {
    out = s
      .split(/\r\n|\r|\n/)
      .map((l) => (/^(PID|NK1|GT1|IN1)\b/.test(l) ? `${l.slice(0, 3)}|${TERSAMAR}` : l))
      .join('\r');
  }
  return out.length > maks ? `${out.slice(0, maks)}…[dipotong]` : out;
}
