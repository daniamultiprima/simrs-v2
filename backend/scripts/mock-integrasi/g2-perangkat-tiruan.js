#!/usr/bin/env node
/**
 * PERANGKAT & NURSE CALL TIRUAN (paket G2, N3-13) — HANYA UNTUK PENGEMBANGAN / QA, jangan dipakai di produksi.
 *
 *   1. Gateway perangkat IHE PCD-01: membangun ORU^R01 (monitor pasien / ventilator / pompa infus) dengan
 *      kode MDC ISO/IEEE 11073-10101 & EUI-64 di OBX-18, lalu mengirim lewat MLLP ke pendengar Gateway HL7.
 *   2. Nurse call: event JSON lewat HTTP (token + HMAC opsional) dan ORU^R40 (IHE PCD-04) lewat MLLP.
 *   3. Broker MQTT 3.1.1 tiruan (CONNECT/SUBSCRIBE/PUBLISH/PING) untuk menguji klien MQTT SIMRS.
 *
 * Dipakai tests/perangkat-g2.test.js (in-process) atau mandiri:
 *   node scripts/mock-integrasi/g2-perangkat-tiruan.js pcd   --host 127.0.0.1 --port 2575 --eui 0123456789ABCDEF [--rm 00001234] [--interval 60]
 *   node scripts/mock-integrasi/g2-perangkat-tiruan.js panggil --url http://127.0.0.1:4000 --token RAHASIA --titik RIMEL-301-A [--event PANGGIL] [--hmac RAHASIA2]
 *   node scripts/mock-integrasi/g2-perangkat-tiruan.js broker --port 1883
 */
import net from 'node:net';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { bangunMsh, bangunSegmen, controlId, gabungSegmen, waktuHl7 } from '../../src/modules/hl7/hl7.js';
import { kirimMllp } from '../../src/modules/hl7/mllp.js';
import { PenguraiMqtt, kodeLength } from '../../src/modules/perangkat/mqtt.js';

// Kode MDC (ISO/IEEE 11073-10101) & satuan yang dipakai contoh pesan.
const MDC = {
  hr: ['147842', 'MDC_ECG_HEART_RATE', '264864', 'MDC_DIM_BEAT_PER_MIN'],
  spo2: ['150456', 'MDC_PULS_OXIM_SAT_O2', '262688', 'MDC_DIM_PERCENT'],
  sistolik: ['150021', 'MDC_PRESS_BLD_NONINV_SYS', '266016', 'MDC_DIM_MMHG'],
  diastolik: ['150022', 'MDC_PRESS_BLD_NONINV_DIA', '266016', 'MDC_DIM_MMHG'],
  rr: ['151562', 'MDC_RESP_RATE', '264928', 'MDC_DIM_RESP_PER_MIN'],
  suhu: ['150364', 'MDC_TEMP_BODY', '268192', 'MDC_DIM_DEGC'],
  etco2_kpa: ['151708', 'MDC_AWAY_CO2_ET', '', 'MDC_DIM_KILO_PASCAL'],
  peep: ['', 'MDC_PRESS_AWAY_END_EXP_POS', '', 'MDC_DIM_CM_H2O'],
  laju: ['', 'MDC_FLOW_FLUID_PUMP', '', 'MDC_DIM_MILLI_L_PER_HR'],
};

/**
 * ORU^R01 IHE PCD-01.
 * @param {{ eui64:string, rm?:string|null, lokasi?:string[], waktu?:Date, nilai:Record<string, number>, controlId?:string, mds?:string }} o
 */
export function bangunOruPcd01(o) {
  const ts = waktuHl7(o.waktu ?? new Date());
  const lines = [
    bangunSegmen('MSH', ['MSH', '', '', 'GATEWAY_TIRUAN', 'ICU', 'SIMRS', 'RS', ts, '', ['ORU', 'R01', 'ORU_R01'], o.controlId ?? controlId('P'), 'P', '2.6', '', '', 'AL', 'NE', '', '', '', '', ['IHE_PCD_001', 'IHE PCD', '1.3.6.1.4.1.19376.1.6.1.1.1', 'ISO']]),
    bangunSegmen('PID', ['PID', '1', '', o.rm ? [o.rm, '', '', 'RS', 'MR'] : '', '', ['TIRUAN', 'PASIEN']]),
    bangunSegmen('PV1', ['PV1', '1', 'I', o.lokasi ?? '']),
    bangunSegmen('OBR', ['OBR', '1', '', '', ['182777000', 'monitoring of patient', 'SNOMED-CT'], '', '', ts]),
    bangunSegmen('OBX', ['OBX', '1', '', [o.mds ?? '69965', 'MDC_DEV_MON_PHYSIO_MULTI_PARAM_MDS', 'MDC'], '1', '', '', '', '', '', '', 'X', '', '', '', '', '', '', [o.eui64, '', o.eui64, 'EUI-64']]),
  ];
  let n = 2;
  for (const [k, v] of Object.entries(o.nilai)) {
    const m = MDC[k];
    if (!m) throw new Error(`Parameter tiruan tidak dikenal: ${k}`);
    lines.push(bangunSegmen('OBX', ['OBX', String(n), 'NM', [m[0], m[1], 'MDC'], `1.1.1.${n}`, String(v), [m[2], m[3], 'MDC'], '', '', '', '', 'R', '', '', ts]));
    n++;
  }
  return gabungSegmen(lines);
}

/** ORU^R40 (IHE PCD-04 Report Alert) untuk nurse call. fase: start | end */
export function bangunOruR40({ lokasi, alert = 'NURSE_CALL', fase = 'start', controlId: cid }) {
  const ts = waktuHl7(new Date());
  return gabungSegmen([
    bangunMsh({ sendingApp: 'NURSECALL_TIRUAN', tipe: 'ORU^R40^ORU_R40', controlId: cid ?? controlId('N'), versi: '2.6' }),
    bangunSegmen('PID', ['PID', '1']),
    bangunSegmen('PV1', ['PV1', '1', 'I', lokasi]),
    bangunSegmen('OBR', ['OBR', '1', '', '', ['196616', 'MDC_EVT_ALARM', 'MDC'], '', '', ts]),
    bangunSegmen('OBX', ['OBX', '1', 'ST', ['', alert, 'LOKAL'], '1', alert, '', '', '', '', '', 'F', '', '', ts]),
    bangunSegmen('OBX', ['OBX', '2', 'ST', ['68481', 'MDC_ATTR_EVENT_PHASE', 'MDC'], '1', fase, '', '', '', '', '', 'F']),
  ]);
}

export const kirimHl7 = ({ host = '127.0.0.1', port, pesan }) => kirimMllp({ host, port, pesan, timeoutMs: 10_000 });

/** Event nurse call lewat HTTP. */
export async function kirimEventNurseCall({ url, token, hmac = null, events }) {
  const headers = { 'Content-Type': 'application/json', 'X-NurseCall-Token': token };
  if (hmac) {
    const ts = String(Math.floor(Date.now() / 1000));
    const baris = events.map((e) => [e.id_event, e.titik, e.event, e.waktu ?? ''].join('|')).join('\n');
    headers['X-Timestamp'] = ts;
    headers['X-Signature'] = crypto.createHmac('sha256', hmac).update(`${ts}\n${baris}`).digest('hex');
  }
  const r = await fetch(`${url.replace(/\/$/, '')}/api/v1/perangkat/nurse-call/event`, { method: 'POST', headers, body: JSON.stringify({ events }) });
  return { status: r.status, json: await r.json().catch(() => null) };
}

// =============================================================================
// BROKER MQTT 3.1.1 TIRUAN
// =============================================================================
const strBuf = (s) => {
  const b = Buffer.from(s, 'utf8');
  const l = Buffer.alloc(2);
  l.writeUInt16BE(b.length);
  return Buffer.concat([l, b]);
};
const cocokTopik = (filter, topik) => {
  const f = filter.split('/');
  const t = topik.split('/');
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return true;
    if (f[i] !== '+' && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
};

/**
 * @param {{ port?:number, username?:string, password?:string }} o
 * @returns {Promise<{ port:number, publish:(topik:string, payload:string|Buffer, opsi?:{qos?:number, retain?:boolean})=>number,
 *                     koneksi:()=>number, puback:number[], tutup:()=>Promise<void> }>}
 */
export async function brokerMqttTiruan(o = {}) {
  const klien = new Set();
  const puback = [];
  let pid = 1;
  const server = net.createServer((sock) => {
    const st = { sock, filter: [], login: false };
    const parser = new PenguraiMqtt();
    sock.on('error', () => {});
    sock.on('close', () => klien.delete(st));
    sock.on('data', (d) => {
      for (const p of parser.push(d)) {
        if (p.tipe === 1) {
          // CONNECT: lewati nama protokol (2+4), level (1), flag (1), keepalive (2) → client id, user, pass
          const flag = p.isi[7];
          let off = 10;
          const baca = () => {
            const n = p.isi.readUInt16BE(off);
            const s = p.isi.subarray(off + 2, off + 2 + n).toString('utf8');
            off += 2 + n;
            return s;
          };
          baca();
          const user = flag & 0x80 ? baca() : '';
          const pass = flag & 0x40 ? baca() : '';
          const ok = !o.username || (user === o.username && pass === o.password);
          sock.write(Buffer.from([0x20, 0x02, 0x00, ok ? 0x00 : 0x04]));
          if (!ok) sock.end();
          else {
            st.login = true;
            klien.add(st);
          }
        } else if (p.tipe === 8) {
          const id = p.isi.readUInt16BE(0);
          const n = p.isi.readUInt16BE(2);
          st.filter.push(p.isi.subarray(4, 4 + n).toString('utf8'));
          sock.write(Buffer.from([0x90, 0x03, id >> 8, id & 0xff, 0x01]));
        } else if (p.tipe === 12) sock.write(Buffer.from([0xd0, 0x00]));
        else if (p.tipe === 4) puback.push(p.isi.readUInt16BE(0));
      }
    });
  });
  await new Promise((r) => server.listen(o.port ?? 0, '127.0.0.1', r));
  return {
    port: server.address().port,
    puback,
    koneksi: () => [...klien].filter((k) => k.filter.length).length,
    publish(topik, payload, { qos = 1, retain = false } = {}) {
      let terkirim = 0;
      for (const k of klien) {
        if (!k.filter.some((f) => cocokTopik(f, topik))) continue;
        const id = pid++ & 0xffff || 1;
        const isi = Buffer.concat([strBuf(topik), ...(qos ? [Buffer.from([id >> 8, id & 0xff])] : []), Buffer.from(payload)]);
        k.sock.write(Buffer.concat([Buffer.from([0x30 | (qos << 1) | (retain ? 1 : 0)]), kodeLength(isi.length), isi]));
        terkirim++;
      }
      return terkirim;
    },
    tutup: () =>
      new Promise((r) => {
        for (const k of klien) k.sock.destroy();
        server.close(() => r());
      }),
  };
}

// =============================================================================
// MANDIRI
// =============================================================================
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = (n, d) => {
    const i = process.argv.indexOf(`--${n}`);
    return i > 0 ? process.argv[i + 1] : d;
  };
  const mode = process.argv[2];
  if (mode === 'pcd') {
    const kirim = async () => {
      const acak = (a, b) => Math.round(a + Math.random() * (b - a));
      const pesan = bangunOruPcd01({ eui64: arg('eui', '0123456789ABCDEF'), rm: arg('rm', null), nilai: { hr: acak(70, 110), spo2: acak(92, 99), sistolik: acak(100, 140), diastolik: acak(60, 85), rr: acak(14, 24), suhu: 37 } });
      console.log(await kirimHl7({ host: arg('host', '127.0.0.1'), port: Number(arg('port', 2575)), pesan }));
    };
    await kirim();
    const iv = Number(arg('interval', 0));
    if (iv > 0) setInterval(() => kirim().catch((e) => console.error(e.message)), iv * 1000);
  } else if (mode === 'panggil') {
    const r = await kirimEventNurseCall({ url: arg('url', 'http://127.0.0.1:4000'), token: arg('token', ''), hmac: arg('hmac', null), events: [{ id_event: crypto.randomUUID(), titik: arg('titik', ''), event: arg('event', 'PANGGIL') }] });
    console.log(r.status, JSON.stringify(r.json));
  } else if (mode === 'broker') {
    const b = await brokerMqttTiruan({ port: Number(arg('port', 1883)) });
    console.log(`Broker MQTT tiruan di 127.0.0.1:${b.port}. Ketik: <topik> <json> untuk publish.`);
    process.stdin.on('data', (d) => {
      const s = d.toString().trim();
      const i = s.indexOf(' ');
      if (i > 0) console.log(`terkirim ke ${b.publish(s.slice(0, i), s.slice(i + 1))} klien`);
    });
  } else {
    console.log('Mode: pcd | panggil | broker (lihat kepala berkas)');
  }
}
