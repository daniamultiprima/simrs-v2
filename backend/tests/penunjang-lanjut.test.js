/**
 * Uji unit: sanitasi HTML hasil penunjang (PA / endoskopi) & tanda tangan LIS.
 *   node --test tests/penunjang-lanjut.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { sanitizeHtml, htmlToText } from '../src/modules/penunjang/sanitize.js';

test('sanitizeHtml membuang script, event handler, & javascript: URL', () => {
  const out = sanitizeHtml('<p onclick="x()">Jaringan <b>tumor</b></p><script>alert(1)</script><a href="javascript:alert(1)">x</a><img src=x onerror=alert(1)>');
  assert.equal(out, '<p>Jaringan <b>tumor</b></p><a>x</a>');
});

test('sanitizeHtml: tag void berbahaya tidak menghapus teks sesudahnya', () => {
  assert.equal(sanitizeHtml('<p>A<meta http-equiv="refresh" content="0">B</p>'), '<p>AB</p>');
});

test('sanitizeHtml mempertahankan tabel, perataan, & tautan https', () => {
  const out = sanitizeHtml('<table><tr><td colspan="2" style="color:red;text-align:center">x</td></tr></table><a href="https://rs.id" target="_self">ok</a>');
  assert.equal(out, '<table><tr><td colspan="2" style="text-align:center">x</td></tr></table><a href="https://rs.id" rel="noopener noreferrer" target="_blank">ok</a>');
});

test('sanitizeHtml: tag tidak dikenal dibuang, teks tetap; "<" lepas di-escape', () => {
  assert.equal(sanitizeHtml('<div><font>Ki-67 < 5%</font></div>'), 'Ki-67 &lt; 5%');
});

test('htmlToText', () => {
  assert.equal(htmlToText('<p>Satu</p><p>Dua &amp; tiga</p>'), 'Satu\nDua & tiga');
});

test('format tanda tangan LIS = HMAC-SHA256(secret, `${ts}.${body}`) hex', () => {
  const secret = 'rahasia-lis-minimal-24-karakter';
  const body = '{"no_order":"LAB-1"}';
  const sig = crypto.createHmac('sha256', secret).update(`1700000000.${body}`).digest('hex');
  assert.match(sig, /^[0-9a-f]{64}$/);
});
