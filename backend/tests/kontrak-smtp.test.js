/**
 * Uji unit: perhitungan kontrak penjamin, pembagian obat kronis JKN, level biaya JKN,
 * dan klien SMTP minimal (terhadap server SMTP palsu berbasis node:net).
 * Jalankan: node --test tests/kontrak-smtp.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { hitungKontrak, bagiKronis, qtyDitagih, levelBiaya } from '../src/modules/kontrak/kontrak.calc.js';
import { sendMail } from '../src/modules/notifikasi/smtp.js';

const items = [
  { id: 1, sumber: 'ADMINISTRASI', qty: 1, harga: 10000, subtotal: 10000 },
  { id: 2, sumber: 'TINDAKAN', qty: 1, harga: 100000, subtotal: 100000, layanan_id: 4 },
  { id: 3, sumber: 'OBAT', qty: 10, harga: 1000, subtotal: 10000, barang_id: 1 },
  { id: 4, sumber: 'OBAT', qty: 5, harga: 2000, subtotal: 10000, barang_id: 2 },
  { id: 5, sumber: 'KAMAR', qty: 2, harga: 500000, subtotal: 1000000 },
];
const invariant = (h) => assert.equal(h.diskon + h.ditanggung + h.bagian_pasien, h.total);

test('tanpa aturan: semua ditanggung', () => {
  const h = hitungKontrak(items, {});
  assert.equal(h.total, 1130000);
  assert.equal(h.ditanggung, 1130000);
  assert.equal(h.bagian_pasien, 0);
  invariant(h);
});

test('diskon persen per kategori + SEMUA sebagai cadangan', () => {
  const h = hitungKontrak(items, { diskon: [{ sumber: 'TINDAKAN', tipe: 'PERSEN', nilai: 10 }, { sumber: 'SEMUA', tipe: 'PERSEN', nilai: 5 }] });
  // TINDAKAN 10% = 10.000; lainnya 5%: ADM 500, OBAT 1.000, KAMAR 50.000 → total 61.500
  assert.equal(h.diskon, 61500);
  assert.equal(h.ditanggung, 1130000 - 61500);
  invariant(h);
});

test('diskon nominal tidak melebihi nilai kategori', () => {
  const h = hitungKontrak(items, { diskon: [{ sumber: 'OBAT', tipe: 'NOMINAL', nilai: 50000 }] });
  assert.equal(h.diskon, 20000); // OBAT hanya 20.000
  invariant(h);
});

test('eksklusi barang & layanan → bagian pasien, tanpa diskon', () => {
  const h = hitungKontrak(items, {
    diskon: [{ sumber: 'SEMUA', tipe: 'PERSEN', nilai: 10 }],
    eksklusi: [{ jenis: 'BARANG', barang_id: 2 }, { jenis: 'LAYANAN', layanan_id: 4 }],
  });
  assert.equal(h.rincian.pasien_eksklusi, 110000);
  assert.equal(h.diskon, Math.round((10000 + 10000 + 1000000) * 0.1));
  invariant(h);
});

test('plafon per kunjungan sebagian & sisa plafon tahunan (yang terkecil berlaku)', () => {
  const h1 = hitungKontrak(items, { plafonKunjungan: 500000 });
  assert.equal(h1.ditanggung, 500000);
  assert.equal(h1.rincian.kelebihan_plafon, 630000);
  invariant(h1);
  const h2 = hitungKontrak(items, { plafonKunjungan: 500000, sisaPlafonTahunan: 200000 });
  assert.equal(h2.ditanggung, 200000);
  invariant(h2);
  const h3 = hitungKontrak(items, { sisaPlafonTahunan: 0 });
  assert.equal(h3.ditanggung, 0);
  invariant(h3);
});

test('hak kelas: selisih tarif kamar dibayar pasien', () => {
  const h = hitungKontrak(items, { tarifHakKamar: 300000 });
  assert.equal(h.rincian.selisih_kelas, 400000); // (500rb-300rb) × 2 malam
  assert.equal(h.ditanggung, 1130000 - 400000);
  invariant(h);
});

test('obat kronis: 30 tablet → 7 ditagih, 23 kronis; diskalakan saat diberikan sebagian', () => {
  assert.deepEqual(bagiKronis(30), { qtyTagih: 7, qtyKronis: 23 });
  assert.deepEqual(bagiKronis(60), { qtyTagih: 14, qtyKronis: 46 });
  assert.deepEqual(bagiKronis(10), { qtyTagih: 3, qtyKronis: 7 });
  const it = { kronis: 1, qty: 30, qty_kronis: 23 };
  assert.equal(qtyDitagih(it, 30), 7);
  assert.equal(qtyDitagih(it, 15), 3.5);
  assert.equal(qtyDitagih({ kronis: 0, qty: 30, qty_kronis: null }, 30), 30);
});

test('level biaya JKN: aman / waspada (≥80%) / melewati (≥100%)', () => {
  assert.equal(levelBiaya(100000, 185000).level, 'AMAN');
  assert.equal(levelBiaya(148000, 185000).level, 'WASPADA');
  assert.equal(levelBiaya(185000, 185000).level, 'MELEWATI');
  assert.equal(levelBiaya(10, null).level, 'TIDAK_ADA_ESTIMASI');
});

// -----------------------------------------------------------------------------
// SMTP palsu
// -----------------------------------------------------------------------------
function fakeSmtp({ starttls = false } = {}) {
  const sessions = [];
  const server = net.createServer((sock) => {
    const s = { cmds: [], data: '' };
    sessions.push(s);
    let inData = false;
    let buf = '';
    sock.write('220 fake.smtp ESMTP\r\n');
    sock.on('data', (chunk) => {
      buf += chunk.toString();
      let idx;
      while ((idx = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        if (inData) {
          if (line === '.') {
            inData = false;
            sock.write('250 OK queued\r\n');
          } else s.data += `${line}\n`;
          continue;
        }
        s.cmds.push(line);
        if (line.startsWith('EHLO')) sock.write(`250-fake.smtp\r\n${starttls ? '250-STARTTLS\r\n' : ''}250 AUTH LOGIN\r\n`);
        else if (line === 'AUTH LOGIN') sock.write('334 VXNlcm5hbWU6\r\n');
        else if (s.cmds.length >= 2 && s.cmds[s.cmds.length - 2] === 'AUTH LOGIN') sock.write('334 UGFzc3dvcmQ6\r\n');
        else if (s.cmds.length >= 3 && s.cmds[s.cmds.length - 3] === 'AUTH LOGIN') sock.write(Buffer.from(line, 'base64').toString() === 'rahasia' ? '235 OK\r\n' : '535 salah\r\n');
        else if (line.startsWith('MAIL FROM') || line.startsWith('RCPT TO')) sock.write('250 OK\r\n');
        else if (line === 'DATA') {
          inData = true;
          sock.write('354 lanjut\r\n');
        } else if (line === 'QUIT') {
          sock.write('221 bye\r\n');
          sock.end();
        } else sock.write('502 ?\r\n');
      }
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, sessions })));
}

test('SMTP: kirim email (tanpa STARTTLS ditawarkan → dilewati), AUTH LOGIN, isi base64 UTF-8', async () => {
  const { server, port, sessions } = await fakeSmtp();
  try {
    const r = await sendMail({ host: '127.0.0.1', port, user: 'rs@contoh.id', password: 'rahasia', from: 'RS Contoh <rs@contoh.id>' }, { to: 'pasien@contoh.id', subject: 'Hasil siap ✓', text: 'Halo Bapak/Ibu — hasil sudah tersedia.\n.titik di awal baris' });
    assert.equal(r.ok, true);
    const s = sessions[0];
    assert.ok(!s.cmds.includes('STARTTLS'));
    assert.ok(s.cmds.includes('MAIL FROM:<rs@contoh.id>'));
    assert.ok(s.cmds.includes('RCPT TO:<pasien@contoh.id>'));
    assert.match(s.data, /Subject: =\?UTF-8\?B\?/);
    const body = s.data.split('\n\n').slice(1).join('').replace(/\n/g, '');
    assert.equal(Buffer.from(body, 'base64').toString('utf8'), 'Halo Bapak/Ibu — hasil sudah tersedia.\n.titik di awal baris');
  } finally {
    server.close();
  }
});

test('SMTP: password salah ditolak; header injection ditolak', async () => {
  const { server, port } = await fakeSmtp();
  try {
    await assert.rejects(sendMail({ host: '127.0.0.1', port, user: 'u', password: 'salah', from: 'a@b.id' }, { to: 'x@y.id', subject: 's', text: 't' }), /AUTH ditolak/);
    await assert.rejects(sendMail({ host: '127.0.0.1', port, from: 'a@b.id' }, { to: 'x@y.id\r\nBcc: z@z.id', subject: 's', text: 't' }), /baris baru/);
    await assert.rejects(sendMail({ host: '127.0.0.1', port, from: 'a@b.id' }, { to: 'x@y.id', subject: 'a\nBcc: z', text: 't' }), /baris baru/);
  } finally {
    server.close();
  }
});

test('SMTP: onlyVerify hanya login lalu QUIT', async () => {
  const { server, port, sessions } = await fakeSmtp();
  try {
    await sendMail({ host: '127.0.0.1', port, user: 'u', password: 'rahasia', from: 'a@b.id' }, {}, { onlyVerify: true });
    assert.ok(!sessions[0].cmds.some((c) => c.startsWith('MAIL FROM')));
  } finally {
    server.close();
  }
});
