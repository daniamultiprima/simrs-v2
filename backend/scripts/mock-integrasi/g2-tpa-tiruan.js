#!/usr/bin/env node
/**
 * SERVER TIRUAN TPA (paket G2, N3-05) — HANYA UNTUK PENGEMBANGAN / QA (jangan dipakai di produksi).
 *
 * Meniru KONTRAK ADAPTER GENERIK SIMRS (src/modules/tpa/tpa.adapter.js) — BUKAN API resmi TPA mana pun:
 *   POST /auth/token               { username, password }            → { data: { token } }
 *   POST /eligibility              header X-API-Key / Bearer         → { data: { eligible, reference_no, plan, remaining_limit, remarks } }
 *   POST /guarantee/initial|additional|final, /claim                  → { data: { status, reference_no, approved_amount, remarks } }
 *   POST /status                   { ref_rs, ref_tpa }               → keputusan terakhir transaksi
 *   POST /guarantee/cancel         { ref_rs, ref_gl, alasan }        → { data: { status: 'APPROVED' } }
 * Keputusan per operasi diatur lewat atur({ keputusan: { gl_awal:'SETUJU'|'SEBAGIAN'|'TOLAK'|'PENDING', ... } }).
 * Transaksi PENDING diputus kemudian dengan putuskan(ref_rs, { status, nilai }) yang MENGIRIM WEBHOOK bertanda
 * tangan (X-TPA-Timestamp + X-TPA-Signature HMAC-SHA256) ke SIMRS — persis kontrak webhook.
 *
 * Dipakai tests/tpa-g2.test.js (in-process), atau mandiri:
 *   node scripts/mock-integrasi/g2-tpa-tiruan.js [--port 4995] [--simrs http://127.0.0.1:4000] [--slot TPA_1]
 * Isi Konsol Integrasi (DEV) slot TPA_n: base_url http://127.0.0.1:4995, auth API_KEY, api_key & webhook_secret
 * sesuai yang dicetak di konsol, path: /eligibility, /guarantee/initial, /guarantee/additional, /guarantee/final,
 * /claim, /status, /guarantee/cancel.
 */
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

function bacaBody(req) {
  return new Promise((resolve) => {
    const c = [];
    req.on('data', (d) => c.push(d));
    req.on('end', () => resolve(Buffer.concat(c)));
  });
}
function kirim(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

const OPERASI_PATH = {
  '/guarantee/initial': 'gl_awal',
  '/guarantee/additional': 'tambahan',
  '/guarantee/final': 'final',
  '/claim': 'klaim',
};
const STATUS_TPA = { SETUJU: 'APPROVED', SEBAGIAN: 'APPROVED', TOLAK: 'REJECTED', PENDING: 'PENDING' };

/**
 * @param {{ port?:number, apiKey?:string, webhookSecret?:string, simrsUrl?:string, slot?:string, username?:string, password?:string }} o
 */
export async function tpaTiruan(o = {}) {
  const apiKey = o.apiKey ?? `tpa-key-${crypto.randomBytes(6).toString('hex')}`;
  const webhookSecret = o.webhookSecret ?? `tpa-wh-${crypto.randomBytes(8).toString('hex')}`;
  const tokenSah = new Set();
  const rekaman = [];
  const transaksi = new Map(); // ref_rs → { operasi, status, ref, nilai, diajukan }
  let aturan = { keputusan: {}, eligible: {}, gagalHttp: {} };
  let urutRef = 1000;

  const sah = (req) => {
    const auth = String(req.headers.authorization ?? '');
    if (req.headers['x-api-key'] === apiKey) return true;
    if (auth.startsWith('Bearer ') && tokenSah.has(auth.slice(7))) return true;
    return false;
  };

  const server = http.createServer(async (req, res) => {
    const raw = await bacaBody(req);
    let body = {};
    try {
      body = raw.length ? JSON.parse(raw.toString('utf8')) : {};
    } catch {
      return kirim(res, 400, { message: 'JSON tidak valid' });
    }
    const path = new URL(req.url, 'http://x').pathname;
    rekaman.push({ path, headers: { 'x-api-key': req.headers['x-api-key'] ? '***' : undefined, 'x-rs-signature': req.headers['x-rs-signature'] }, body });
    if (req.method !== 'POST') return kirim(res, 405, { message: 'Metode tidak didukung' });
    if (path === '/auth/token') {
      if (body.username !== (o.username ?? 'rs') || body.password !== (o.password ?? 'rahasia-tpa')) return kirim(res, 401, { message: 'Login gagal' });
      const tok = crypto.randomBytes(12).toString('hex');
      tokenSah.add(tok);
      return kirim(res, 200, { data: { token: tok } });
    }
    if (!sah(req)) return kirim(res, 401, { message: 'Tidak berwenang' });
    if (aturan.gagalHttp[path]) return kirim(res, aturan.gagalHttp[path], { message: 'Gangguan TPA (tiruan)' });

    if (path === '/eligibility') {
      const el = aturan.eligible[body.no_peserta] ?? { eligible: true, plan: 'GOLD-RI', sisa: 50_000_000 };
      return kirim(res, 200, { data: { eligible: el.eligible ? 'Y' : 'N', reference_no: `EL-${urutRef++}`, plan: el.plan ?? null, remaining_limit: el.sisa ?? null, remarks: el.eligible ? 'Peserta aktif' : 'Polis tidak aktif' } });
    }
    if (OPERASI_PATH[path]) {
      const op = OPERASI_PATH[path];
      if (!body.ref_rs) return kirim(res, 422, { message: 'ref_rs wajib' });
      // Idempoten per ref_rs (kontrak): kirim ulang ref_rs yang sama → keputusan yang sama.
      if (transaksi.has(body.ref_rs)) return kirim(res, 200, { data: bentuk(transaksi.get(body.ref_rs)) });
      const mode = aturan.keputusan[op] ?? 'SETUJU';
      const diajukan = Number(body.nilai_diajukan ?? body.nilai_tambahan ?? body.nilai_klaim ?? 0);
      const t = {
        operasi: op,
        status: STATUS_TPA[mode] ?? 'PENDING',
        ref: mode === 'TOLAK' ? null : `${op.toUpperCase()}-${urutRef++}`,
        nilai: mode === 'SETUJU' ? diajukan : mode === 'SEBAGIAN' ? Math.round(diajukan / 2) : null,
        remarks: mode === 'TOLAK' ? 'Diagnosis termasuk pengecualian polis' : mode === 'PENDING' ? 'Menunggu review medis' : 'OK',
        diajukan,
      };
      transaksi.set(body.ref_rs, t);
      return kirim(res, 200, { data: bentuk(t) });
    }
    if (path === '/status') {
      const t = transaksi.get(body.ref_rs);
      if (!t) return kirim(res, 404, { message: 'Referensi tidak ditemukan' });
      return kirim(res, 200, { data: bentuk(t) });
    }
    if (path === '/guarantee/cancel') return kirim(res, 200, { data: { status: 'APPROVED', reference_no: `CX-${urutRef++}` } });
    return kirim(res, 404, { message: 'Path tidak dikenal' });
  });
  const bentuk = (t) => ({ status: t.status, reference_no: t.ref, approved_amount: t.nilai, remarks: t.remarks });

  const port = await new Promise((r) => server.listen(o.port ?? 0, '127.0.0.1', () => r(server.address().port)));

  /** Kirim webhook bertanda tangan ke SIMRS. `rusak` = tanda tangan salah (uji penolakan). */
  async function kirimWebhook(payload, { rusak = false, timestamp = Math.floor(Date.now() / 1000) } = {}) {
    const raw = JSON.stringify(payload);
    const sig = crypto.createHmac('sha256', webhookSecret).update(`${timestamp}.${raw}`).digest('hex');
    const r = await fetch(`${String(o.simrsUrl).replace(/\/$/, '')}/api/v1/tpa/webhook/${o.slot ?? 'TPA_1'}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-TPA-Timestamp': String(timestamp), 'X-TPA-Signature': rusak ? sig.replace(/^./, (c) => (c === 'a' ? 'b' : 'a')) : sig },
      body: raw,
    });
    return { status: r.status, json: await r.json().catch(() => null) };
  }

  return {
    url: `http://127.0.0.1:${port}`,
    port,
    apiKey,
    webhookSecret,
    rekaman,
    transaksi,
    atur(a) {
      aturan = { keputusan: { ...aturan.keputusan, ...(a.keputusan ?? {}) }, eligible: { ...aturan.eligible, ...(a.eligible ?? {}) }, gagalHttp: { ...aturan.gagalHttp, ...(a.gagalHttp ?? {}) } };
    },
    reset() {
      aturan = { keputusan: {}, eligible: {}, gagalHttp: {} };
      rekaman.length = 0;
    },
    /** Putuskan transaksi PENDING lalu kirim webhook. */
    async putuskan(refRs, { status = 'SETUJU', nilai = null, eventId = `EV-${crypto.randomBytes(5).toString('hex')}`, kirimWebhook: kw = true } = {}) {
      const t = transaksi.get(refRs);
      if (!t) throw new Error(`ref_rs ${refRs} tidak ada di TPA tiruan`);
      t.status = STATUS_TPA[status];
      t.ref = status === 'TOLAK' ? t.ref : (t.ref ?? `${t.operasi.toUpperCase()}-${urutRef++}`);
      t.nilai = status === 'TOLAK' ? null : (nilai ?? t.diajukan);
      t.remarks = status === 'TOLAK' ? 'Ditolak setelah review' : 'Disetujui setelah review';
      if (!kw) return null;
      return kirimWebhook({ event_id: eventId, ref_rs: refRs, data: bentuk(t) });
    },
    kirimWebhook,
    tutup: () => new Promise((r) => server.close(() => r())),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = (n, d) => {
    const i = process.argv.indexOf(`--${n}`);
    return i > 0 ? process.argv[i + 1] : d;
  };
  const t = await tpaTiruan({ port: Number(arg('port', 4995)), simrsUrl: arg('simrs', 'http://127.0.0.1:4000'), slot: arg('slot', 'TPA_1') });
  console.log(`TPA tiruan di ${t.url}\n  api_key        : ${t.apiKey}\n  webhook_secret : ${t.webhookSecret}`);
}
