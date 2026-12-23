/**
 * KLIEN MQTT 3.1.1 MINIMAL (khusus BERLANGGANAN) — tanpa dependensi tambahan.
 * Acuan: OASIS MQTT Version 3.1.1 (2014) §2 (fixed header, remaining length), §3.1 CONNECT,
 * §3.2 CONNACK, §3.3 PUBLISH, §3.4 PUBACK, §3.5–3.7 PUBREC/PUBREL/PUBCOMP, §3.8 SUBSCRIBE,
 * §3.9 SUBACK, §3.12 PINGREQ, §3.13 PINGRESP, §3.14 DISCONNECT.
 *
 * Cakupan: CONNECT (clean session, username/password opsional, keep-alive), SUBSCRIBE satu filter
 * QoS 1, menerima PUBLISH QoS 0/1/2 (PUBACK / PUBREC→PUBCOMP), PINGREQ berkala, sambung ulang dengan
 * jeda bertahap. Pesan RETAIN diabaikan (keadaan lama broker, bukan event baru). TLS lewat mqtts://.
 * Tidak mendukung: publish keluar, sesi persisten, MQTT 5.
 *
 * KEAMANAN: host broker diperiksa periksaTujuan() (anti alamat terlarang/metadata), ukuran paket
 * dibatasi, galat jaringan tidak pernah menjatuhkan proses.
 */
import net from 'node:net';
import tls from 'node:tls';
import { periksaTujuan } from '../hl7/mllp.js';

const MAKS_PAKET = 64 * 1024;

const str = (s) => {
  const b = Buffer.from(String(s), 'utf8');
  const len = Buffer.alloc(2);
  len.writeUInt16BE(b.length);
  return Buffer.concat([len, b]);
};

/** Remaining length (varint 7-bit, maks 4 byte). */
export function kodeLength(n) {
  const out = [];
  let x = n;
  do {
    let b = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) b |= 0x80;
    out.push(b);
  } while (x > 0);
  return Buffer.from(out);
}

export const paket = (byte1, isi) => Buffer.concat([Buffer.from([byte1]), kodeLength(isi.length), isi]);

export function paketConnect({ clientId, username, password, keepalive = 30 }) {
  let flag = 0x02; // clean session
  if (username) flag |= 0x80;
  if (username && password) flag |= 0x40;
  const ka = Buffer.alloc(2);
  ka.writeUInt16BE(keepalive);
  const isi = [str('MQTT'), Buffer.from([0x04, flag]), ka, str(clientId)];
  if (username) isi.push(str(username));
  if (username && password) isi.push(str(password));
  return paket(0x10, Buffer.concat(isi));
}

export function paketSubscribe(id, topik, qos = 1) {
  const pid = Buffer.alloc(2);
  pid.writeUInt16BE(id);
  return paket(0x82, Buffer.concat([pid, str(topik), Buffer.from([qos])]));
}

const pid2 = (jenis, id) => {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(id);
  return paket(jenis, b);
};

/**
 * Pengurai aliran paket MQTT. push(buf) → array { tipe, flag, isi }.
 */
export class PenguraiMqtt {
  constructor(maks = MAKS_PAKET) {
    this.maks = maks;
    this.buf = Buffer.alloc(0);
  }

  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : Buffer.from(chunk);
    const out = [];
    for (;;) {
      if (this.buf.length < 2) break;
      let mult = 1;
      let len = 0;
      let i = 1;
      let lengkap = false;
      for (; i <= 4 && i < this.buf.length; i++) {
        const b = this.buf[i];
        len += (b & 0x7f) * mult;
        mult *= 128;
        if (!(b & 0x80)) {
          lengkap = true;
          break;
        }
      }
      if (!lengkap) {
        if (i > 4) throw new Error('Panjang paket MQTT tidak valid');
        break;
      }
      if (len > this.maks) throw new Error(`Paket MQTT melebihi ${Math.round(this.maks / 1024)} KB`);
      const awal = i + 1;
      if (this.buf.length < awal + len) break;
      out.push({ tipe: this.buf[0] >> 4, flag: this.buf[0] & 0x0f, isi: this.buf.subarray(awal, awal + len) });
      this.buf = this.buf.subarray(awal + len);
    }
    return out;
  }
}

/** Uraikan isi PUBLISH. */
export function bacaPublish(flag, isi) {
  const qos = (flag >> 1) & 0x03;
  const tlen = isi.readUInt16BE(0);
  const topik = isi.subarray(2, 2 + tlen).toString('utf8');
  let off = 2 + tlen;
  let id = null;
  if (qos > 0) {
    id = isi.readUInt16BE(off);
    off += 2;
  }
  return { topik, qos, retain: Boolean(flag & 0x01), id, payload: isi.subarray(off) };
}

/**
 * Klien berlangganan dengan sambung ulang otomatis.
 * @param {{ url:string, topik:string, clientId:string, username?:string, password?:string, keepalive?:number,
 *           onPesan:(topik:string, payload:Buffer)=>void|Promise<void>, log?:(m:string)=>void }} o
 */
export class KlienMqtt {
  constructor(o) {
    this.o = { keepalive: 30, log: () => {}, ...o };
    this.sock = null;
    this.berhenti = false;
    this.terhubung = false;
    this.galat = null;
    this.sejak = null;
    this.jeda = 1000;
    this.timerPing = null;
    this.timerUlang = null;
    this.diterima = 0;
  }

  status() {
    return { terhubung: this.terhubung, sejak: this.sejak, galat: this.galat, diterima: this.diterima };
  }

  async mulai() {
    this.berhenti = false;
    await this.#sambung();
  }

  async #sambung() {
    if (this.berhenti) return;
    let u;
    try {
      u = new URL(this.o.url);
      if (!['mqtt:', 'mqtts:'].includes(u.protocol)) throw new Error('URL broker harus mqtt:// atau mqtts://');
      if (!this.o.topik || /[\u0000]/.test(this.o.topik) || this.o.topik.length > 200) throw new Error('Topik langganan tidak valid');
      const tujuan = await periksaTujuan(u.hostname, Number(u.port) || (u.protocol === 'mqtts:' ? 8883 : 1883));
      const sock =
        u.protocol === 'mqtts:'
          ? tls.connect({ host: tujuan.host, port: tujuan.port, servername: net.isIP(u.hostname) ? undefined : u.hostname })
          : net.connect({ host: tujuan.host, port: tujuan.port });
      this.sock = sock;
      const parser = new PenguraiMqtt();
      sock.setTimeout(this.o.keepalive * 1500, () => sock.destroy(new Error('Broker tidak merespons (keep-alive)')));
      sock.on(u.protocol === 'mqtts:' ? 'secureConnect' : 'connect', () => {
        sock.write(paketConnect({ clientId: this.o.clientId, username: this.o.username, password: this.o.password, keepalive: this.o.keepalive }));
      });
      sock.on('data', (d) => {
        let pkts;
        try {
          pkts = parser.push(d);
        } catch (e) {
          sock.destroy(e);
          return;
        }
        for (const p of pkts) this.#tangani(p, sock);
      });
      sock.on('error', (e) => {
        this.galat = e.message;
      });
      sock.on('close', () => {
        this.terhubung = false;
        clearInterval(this.timerPing);
        if (this.sock === sock) this.sock = null;
        this.#jadwalUlang();
      });
    } catch (e) {
      this.galat = e.message;
      this.o.log(`MQTT: ${e.message}`);
      this.#jadwalUlang();
    }
  }

  #tangani(p, sock) {
    if (p.tipe === 2) {
      // CONNACK
      const rc = p.isi[1];
      if (rc !== 0) {
        const alasan = { 1: 'versi protokol ditolak', 2: 'client id ditolak', 3: 'server tidak tersedia', 4: 'username/password salah', 5: 'tidak berwenang' }[rc] ?? `kode ${rc}`;
        this.galat = `Broker menolak koneksi: ${alasan}`;
        sock.destroy();
        return;
      }
      sock.write(paketSubscribe(1, this.o.topik, 1));
      this.timerPing = setInterval(() => sock.writable && sock.write(Buffer.from([0xc0, 0x00])), this.o.keepalive * 1000);
      this.timerPing.unref?.();
    } else if (p.tipe === 9) {
      // SUBACK
      if (p.isi[2] === 0x80) {
        this.galat = `Langganan topik "${this.o.topik}" ditolak broker`;
        sock.destroy();
        return;
      }
      this.terhubung = true;
      this.galat = null;
      this.jeda = 1000;
      this.sejak = new Date().toISOString();
      this.o.log(`MQTT: berlangganan ${this.o.topik}`);
    } else if (p.tipe === 3) {
      let pub;
      try {
        pub = bacaPublish(p.flag, p.isi);
      } catch {
        return;
      }
      if (pub.qos === 1) sock.write(pid2(0x40, pub.id));
      else if (pub.qos === 2) sock.write(pid2(0x50, pub.id));
      if (pub.retain) return;
      this.diterima++;
      Promise.resolve()
        .then(() => this.o.onPesan(pub.topik, pub.payload))
        .catch((e) => this.o.log(`MQTT: pemrosesan pesan gagal: ${e.message}`));
    } else if (p.tipe === 6) {
      // PUBREL (QoS 2) → PUBCOMP
      sock.write(pid2(0x70, p.isi.readUInt16BE(0)));
    }
    // PINGRESP (13) & PUBACK lain: tidak perlu tindakan
  }

  #jadwalUlang() {
    if (this.berhenti || this.timerUlang) return;
    const tunggu = this.jeda;
    this.jeda = Math.min(60_000, this.jeda * 2);
    this.timerUlang = setTimeout(() => {
      this.timerUlang = null;
      void this.#sambung();
    }, tunggu);
    this.timerUlang.unref?.();
  }

  async henti() {
    this.berhenti = true;
    clearTimeout(this.timerUlang);
    this.timerUlang = null;
    clearInterval(this.timerPing);
    const s = this.sock;
    this.sock = null;
    if (s && !s.destroyed) {
      try {
        s.write(Buffer.from([0xe0, 0x00]));
      } catch {
        /* abaikan */
      }
      s.end();
      s.destroy();
    }
    this.terhubung = false;
  }
}
