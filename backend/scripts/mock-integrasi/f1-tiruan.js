#!/usr/bin/env node
/**
 * SERVER TIRUAN PAKET F1 — HANYA UNTUK PENGEMBANGAN / QA (jangan dipakai di produksi).
 *
 *   1. Bank SNAP BI (VA & QRIS MPM): memverifikasi token B2B (SHA256withRSA kunci publik RS) & tanda tangan
 *      HMAC_SHA512 setiap layanan, menyimpan VA/QR, dan bisa "membayar" lalu mengirim notifikasi bertanda
 *      tangan (token B2B dari SIMRS + HMAC) ke SIMRS — persis alur produksi.
 *   2. Terminal EDC / jembatan ECR (HTTP_JSON & TCP_JSON): balas APPROVED/DECLINED/diam (uji batas waktu).
 *   3. Distributor e-Meterai: login → token, bubuh → nomor seri + PDF.
 *
 * Dipakai tests/snap-edc-f1.test.js & tests/emeterai-cicilan-f1.test.js (in-process), atau mandiri:
 *   node scripts/mock-integrasi/f1-tiruan.js     (bank :4991, EDC http :4992, EDC tcp :4993, e-meterai :4994)
 * Kunci & rahasia di bawah PALSU (dibangkitkan saat start) — dicetak ke konsol untuk diisi di Konsol Integrasi (DEV).
 */
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { signAsimetris, signSimetris, verifyAsimetris, waktuSnap, externalId } from '../../src/modules/payment-gateway/providers/snap.crypto.js';

function bacaBody(req) {
  return new Promise((resolve) => {
    const c = [];
    req.on('data', (d) => c.push(d));
    req.on('end', () => resolve(Buffer.concat(c)));
  });
}
function json(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}
const dengar = (server, port = 0) => new Promise((r) => server.listen(port, '127.0.0.1', () => r(server.address().port)));

// =============================================================================
// 1. BANK SNAP BI
// =============================================================================
/**
 * @param {{ port?:number, clientId?:string, clientSecret?:string, simrsUrl?:string }} o
 */
export async function bankSnap(o = {}) {
  const rs = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }); // kunci RS (privat diisi di SIMRS)
  const bank = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }); // kunci bank (publik diisi di SIMRS)
  const st = {
    clientId: o.clientId ?? 'RS-CLIENT-01',
    clientSecret: o.clientSecret ?? crypto.randomBytes(16).toString('hex'),
    bankClientId: 'BANK-CALLBACK-01',
    callbackSecret: crypto.randomBytes(16).toString('hex'),
    rsPrivatePem: rs.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    bankPublicPem: bank.publicKey.export({ type: 'spki', format: 'pem' }),
    token: null,
    va: new Map(), // trxId → { …, dibayar }
    qr: new Map(), // partnerReferenceNo → { …, status }
    log: [],
    simrsUrl: o.simrsUrl ?? null,
    tolakSignature: 0,
  };
  const rsPublik = rs.publicKey.export({ type: 'spki', format: 'pem' });

  const server = http.createServer(async (req, res) => {
    const raw = await bacaBody(req);
    const path = new URL(req.url, 'http://x').pathname;
    st.log.push({ method: req.method, path, headers: { ...req.headers }, body: raw.toString('utf8') });
    if (path === '/v1.0/access-token/b2b') {
      const ts = req.headers['x-timestamp'];
      if (req.headers['x-client-key'] !== st.clientId || !verifyAsimetris(rsPublik, `${st.clientId}|${ts}`, req.headers['x-signature'])) return json(res, 401, { responseCode: '4017300', responseMessage: 'Unauthorized. Signature' });
      st.token = crypto.randomBytes(16).toString('hex');
      return json(res, 200, { responseCode: '2007300', responseMessage: 'Successful', accessToken: st.token, tokenType: 'Bearer', expiresIn: '900' });
    }
    // Layanan: token + HMAC wajib sah.
    const token = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    const harap = signSimetris(st.clientSecret, { method: req.method, path, token, body: raw, timestamp: req.headers['x-timestamp'] });
    if (!st.token || token !== st.token) return json(res, 401, { responseCode: '4010001', responseMessage: 'Invalid Token (B2B)' });
    if (st.tolakSignature > 0 || harap !== req.headers['x-signature']) {
      st.tolakSignature = Math.max(0, st.tolakSignature - 1);
      return json(res, 401, { responseCode: '4010000', responseMessage: 'Unauthorized. Signature' });
    }
    if (!req.headers['x-external-id'] || !req.headers['x-partner-id'] || !req.headers['channel-id']) return json(res, 400, { responseCode: '4000002', responseMessage: 'Invalid Mandatory Field' });
    const b = raw.length ? JSON.parse(raw.toString('utf8')) : {};
    if (path === '/v1.0/transfer-va/create-va') {
      st.va.set(b.trxId, { ...b, dibayar: false });
      return json(res, 200, { responseCode: '2002700', responseMessage: 'Successful', virtualAccountData: { ...b } });
    }
    if (path === '/v1.0/transfer-va/status') {
      const v = [...st.va.values()].find((x) => x.virtualAccountNo === b.virtualAccountNo);
      if (!v) return json(res, 404, { responseCode: '4042601', responseMessage: 'Transaction Not Found' });
      return json(res, 200, {
        responseCode: '2002600', responseMessage: 'Successful',
        virtualAccountData: { ...b, trxId: v.trxId, paymentFlagStatus: v.dibayar ? '00' : '01', paidAmount: v.dibayar ? v.totalAmount : { value: '0.00', currency: 'IDR' }, totalAmount: v.totalAmount },
      });
    }
    if (path === '/v1.0/transfer-va/delete-va') {
      st.va.delete(b.trxId);
      return json(res, 200, { responseCode: '2003100', responseMessage: 'Successful' });
    }
    if (path === '/v1.0/qr/qr-mpm-generate') {
      const ref = `QR${Date.now()}`;
      st.qr.set(b.partnerReferenceNo, { ...b, referenceNo: ref, status: '03' });
      return json(res, 200, { responseCode: '2004700', responseMessage: 'Successful', referenceNo: ref, partnerReferenceNo: b.partnerReferenceNo, qrContent: `00020101021226${ref}5303360540${b.amount.value}6304ABCD` });
    }
    if (path === '/v1.0/qr/qr-mpm-query') {
      const q = st.qr.get(b.originalPartnerReferenceNo);
      if (!q) return json(res, 404, { responseCode: '4045101', responseMessage: 'Transaction Not Found' });
      return json(res, 200, { responseCode: '2005100', responseMessage: 'Successful', latestTransactionStatus: q.status, amount: q.amount, originalReferenceNo: q.referenceNo });
    }
    if (path === '/v1.0/qr/qr-mpm-cancel') {
      const q = st.qr.get(b.originalPartnerReferenceNo);
      if (q) q.status = '05';
      return json(res, 200, { responseCode: '2007700', responseMessage: 'Successful' });
    }
    return json(res, 404, { responseCode: '4040000', responseMessage: 'Not Found' });
  });
  const port = await dengar(server, o.port ?? 0);

  /** Kirim notifikasi bertanda tangan ke SIMRS (token B2B dari SIMRS dulu). */
  async function notifikasi(path, body, { salahTanda = false, extId = null } = {}) {
    const base = `${st.simrsUrl}/api/v1/payment-gateway/webhook/snap`;
    const ts = waktuSnap();
    const t = await fetch(`${base}/v1.0/access-token/b2b`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-TIMESTAMP': ts, 'X-CLIENT-KEY': st.bankClientId, 'X-SIGNATURE': signAsimetris(bank.privateKey.export({ type: 'pkcs8', format: 'pem' }), `${st.bankClientId}|${ts}`) },
      body: JSON.stringify({ grantType: 'client_credentials' }),
    });
    const tj = await t.json();
    if (t.status !== 200) return { status: t.status, json: tj, tahap: 'token' };
    const teks = JSON.stringify(body, null, 2); // sengaja tidak di-minify: SIMRS wajib minify sebelum hash
    const ts2 = waktuSnap();
    const tanda = signSimetris(salahTanda ? 'salah' : st.callbackSecret, { method: 'POST', path, token: tj.accessToken, body: teks, timestamp: ts2 });
    const r = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tj.accessToken}`, 'X-TIMESTAMP': ts2, 'X-SIGNATURE': tanda, 'X-PARTNER-ID': 'BANKTIRUAN', 'X-EXTERNAL-ID': extId ?? externalId(), 'CHANNEL-ID': '95221' },
      body: teks,
    });
    return { status: r.status, json: await r.json() };
  }

  return {
    url: `http://127.0.0.1:${port}`,
    st,
    konfigurasi: (simrsUrl) => {
      st.simrsUrl = simrsUrl ?? st.simrsUrl;
      return {
        konfigurasi: { nama_bank: 'Bank Tiruan', base_url: `http://127.0.0.1:${port}`, path_prefix: '', client_id: st.clientId, partner_id: 'RS-PARTNER', channel_id: '95221', metode_va: true, partner_service_id: '88899', panjang_customer_no: 12, metode_qris: true, merchant_id: 'MRC001', masa_berlaku_menit: 60, callback_client_id: st.bankClientId, callback_partner_id: 'BANKTIRUAN' },
        rahasia: { private_key: st.rsPrivatePem, client_secret: st.clientSecret, bank_public_key: st.bankPublicPem, callback_client_secret: st.callbackSecret },
      };
    },
    /** Tandai VA terbayar lalu kirim notifikasi payment (layanan 25). */
    async bayarVa(trxId, opt = {}) {
      const v = st.va.get(trxId);
      if (!v) throw new Error(`VA ${trxId} tidak ada di bank tiruan`);
      v.dibayar = true;
      return notifikasi('/v1.0/transfer-va/payment', {
        partnerServiceId: v.partnerServiceId, customerNo: v.customerNo, virtualAccountNo: v.virtualAccountNo, virtualAccountName: v.virtualAccountName,
        trxId: v.trxId, paymentRequestId: `PR${Date.now()}`, paidAmount: opt.paidAmount ?? v.totalAmount, trxDateTime: waktuSnap(),
      }, opt);
    },
    async bayarQr(partnerReferenceNo, opt = {}) {
      const q = st.qr.get(partnerReferenceNo);
      if (!q) throw new Error(`QR ${partnerReferenceNo} tidak ada`);
      q.status = '00';
      return notifikasi('/v1.0/qr/qr-mpm-notify', { originalReferenceNo: q.referenceNo, originalPartnerReferenceNo: partnerReferenceNo, latestTransactionStatus: '00', amount: q.amount }, opt);
    },
    notifikasi,
    close: () => new Promise((r) => server.close(r)),
  };
}

// =============================================================================
// 2. TERMINAL EDC (HTTP_JSON & TCP_JSON)
// =============================================================================
/** perilaku: 'APPROVED' | 'DECLINED' | 'DIAM' (tidak membalas) | 'TANPA_APPROVAL' */
export async function terminalEdc(o = {}) {
  const st = { perilaku: o.perilaku ?? 'APPROVED', approval: '654321', diterima: [] };
  const balas = (p) => {
    st.diterima.push(p);
    if (p.command === 'ECHO') return { status: 'OK', message: 'ECHO OK' };
    if (st.perilaku === 'DECLINED') return { status: 'DECLINED', message: 'Saldo tidak cukup' };
    if (st.perilaku === 'TANPA_APPROVAL') return { status: 'APPROVED' };
    return { status: 'APPROVED', approval_code: st.approval, rrn: '123456789012', card_no: '5264221234567890', message: 'Disetujui' };
  };
  const httpSrv = http.createServer(async (req, res) => {
    const p = JSON.parse((await bacaBody(req)).toString('utf8') || '{}');
    if (o.token && req.headers.authorization !== `Bearer ${o.token}`) return json(res, 401, { status: 'ERROR', message: 'token' });
    if (st.perilaku === 'DIAM' && p.command !== 'ECHO') return undefined; // biarkan menggantung (uji batas waktu)
    return json(res, 200, balas(p));
  });
  const tcpSrv = net.createServer((s) => {
    let buf = '';
    s.on('data', (d) => {
      buf += d;
      const i = buf.indexOf('\n');
      if (i < 0) return;
      const p = JSON.parse(buf.slice(0, i));
      if (st.perilaku === 'DIAM' && p.command !== 'ECHO') return;
      s.end(`${JSON.stringify(balas(p))}\n`);
    });
    s.on('error', () => {});
  });
  const portHttp = await dengar(httpSrv, o.portHttp ?? 0);
  const portTcp = await dengar(tcpSrv, o.portTcp ?? 0);
  return {
    st, portHttp, portTcp,
    close: async () => {
      httpSrv.closeAllConnections?.();
      await new Promise((r) => httpSrv.close(r));
      await new Promise((r) => tcpSrv.close(r));
    },
  };
}

// =============================================================================
// 3. DISTRIBUTOR e-METERAI
// =============================================================================
export async function distributorEmeterai(o = {}) {
  const st = { token: crypto.randomBytes(8).toString('hex'), n: 0, gagal: 0, diterima: [] };
  const server = http.createServer(async (req, res) => {
    const raw = await bacaBody(req);
    const b = raw.length ? JSON.parse(raw.toString('utf8')) : {};
    const path = new URL(req.url, 'http://x').pathname;
    if (path === '/api/auth/login') {
      if (b.username !== 'rs' || b.password !== 'rahasia') return json(res, 401, { message: 'login salah' });
      return json(res, 200, { data: { token: st.token } });
    }
    if (req.headers.authorization !== `Bearer ${st.token}`) return json(res, 401, { message: 'token' });
    if (path === '/api/emeterai/stamp') {
      st.diterima.push({ ...b, dokumen_base64: `(${b.dokumen_base64?.length ?? 0} karakter)` });
      if (st.gagal > 0) {
        st.gagal -= 1;
        return json(res, 500, { message: 'Kuota meterai habis' });
      }
      const pdf = Buffer.from(b.dokumen_base64 ?? '', 'base64');
      if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') return json(res, 400, { message: 'bukan PDF' });
      st.n += 1;
      const seri = `EMT${Date.now()}${st.n}`.slice(0, 24);
      return json(res, 200, { data: { serial_number: seri, document: Buffer.concat([pdf, Buffer.from(`\n% e-meterai ${seri}\n`)]).toString('base64') } });
    }
    return json(res, 404, { message: 'tidak ada' });
  });
  const port = await dengar(server, o.port ?? 0);
  return {
    st,
    url: `http://127.0.0.1:${port}`,
    konfigurasi: () => ({
      konfigurasi: { base_url: `http://127.0.0.1:${port}`, path_token: '/api/auth/login', path_stamp: '/api/emeterai/stamp', username: 'rs', jenis_dokumen: 'Kuitansi', lokasi: 'Jakarta', resp_token: 'data.token', resp_seri: 'data.serial_number', resp_pdf: 'data.document' },
      rahasia: { password: 'rahasia' },
    }),
    close: () => new Promise((r) => server.close(r)),
  };
}

// ---- Mandiri -------------------------------------------------------------------
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const simrs = process.env.SIMRS_URL ?? 'http://127.0.0.1:4000';
  const b = await bankSnap({ port: 4991, simrsUrl: simrs });
  const e = await terminalEdc({ portHttp: 4992, portTcp: 4993 });
  const m = await distributorEmeterai({ port: 4994 });
  console.log('Bank SNAP tiruan  :', b.url, '\nKonfigurasi PG_SNAP_BI (mode DEV):', JSON.stringify(b.konfigurasi(simrs), null, 2));
  console.log('Terminal EDC      : HTTP 127.0.0.1:4992 (path /ecr) · TCP 127.0.0.1:4993');
  console.log('Distributor e-Meterai:', m.url, JSON.stringify(m.konfigurasi()));
}
