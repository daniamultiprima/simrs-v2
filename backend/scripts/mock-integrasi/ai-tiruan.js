#!/usr/bin/env node
/**
 * SERVER TIRUAN AI (LLM + STT) — HANYA UNTUK PENGEMBANGAN / QA. JANGAN dipakai di produksi.
 *
 * Meniru tiga dialek API LLM yang didukung modules/ai/penyedia.js + satu API STT, MEREKAM setiap
 * permintaan (path, header tanpa kunci, body) agar tes dapat memastikan identitas pasien (nama, NIK,
 * No. RM, alamat) TIDAK ikut terkirim:
 *   POST /v1/chat/completions        OpenAI-compatible (base_url = http://127.0.0.1:<port>/v1)
 *   POST /v1/messages                Anthropic Messages  (base_url = http://127.0.0.1:<port>)
 *   POST /api/chat                   Ollama native       (base_url = http://127.0.0.1:<port>)
 *   POST /v1/audio/transcriptions    Whisper-compatible  (base_url = http://127.0.0.1:<port>/v1)
 * Jawaban dipilih dari isi system prompt (koding / SOAP / ringkasan pulang / uji koneksi) dan dapat
 * diatur: POST /__atur { koding?:object|string, soap?:object, ringkasan?:object, transkrip?:string, gagal?:number(status) }.
 * Kendali: GET /__log · POST /__reset.
 * Kunci API (opsional): bila permintaan membawa Authorization Bearer / x-api-key, nilainya harus "tiruan-ai-key".
 *
 *   node scripts/mock-integrasi/ai-tiruan.js [--port 4995]
 */
import http from 'node:http';
import { fileURLToPath } from 'node:url';

export const KUNCI_TIRUAN = 'tiruan-ai-key';

const BAWAAN = {
  koding: {
    diagnosa: [
      { kode: 'J18.9', tipe: 'PRIMER', alasan: 'Batuk, demam, ronki, foto toraks infiltrat', keyakinan: 0.86 },
      { kode: 'I10', tipe: 'SEKUNDER', alasan: 'Riwayat hipertensi, TD 160/95', keyakinan: 0.74 },
      { kode: 'Z99.999', tipe: 'SEKUNDER', alasan: 'kode karangan', keyakinan: 0.4 },
      { kode: 'ABC', tipe: 'SEKUNDER', alasan: 'bukan format ICD', keyakinan: 0.2 },
    ],
    prosedur: [
      { kode: '87.44', alasan: 'Foto toraks', keyakinan: 0.9 },
      { kode: '99.999', alasan: 'kode karangan', keyakinan: 0.3 },
    ],
    catatan: 'Dokumentasi saturasi oksigen kurang lengkap',
  },
  soap: { subjective: 'Batuk berdahak 5 hari, demam.', objective: 'Suhu 38,5 °C, ronki basah kanan bawah.', assessment: 'Suspek pneumonia komunitas.', plan: 'Foto toraks, darah lengkap, antibiotik empiris.', catatan: 'Konfirmasi riwayat alergi obat.' },
  ringkasan: {
    indikasi_rawat: 'Pneumonia komunitas dengan sesak.',
    ringkasan_riwayat: 'Batuk 5 hari, demam, riwayat hipertensi.',
    perjalanan_penyakit: 'Perbaikan klinis setelah antibiotik intravena 3 hari.',
    kondisi_pulang: 'Membaik, tidak sesak.',
    instruksi_pulang: 'Lanjutkan antibiotik oral 5 hari, kontrol poli paru 1 minggu.',
    catatan: '',
  },
  transkrip: 'Dokter: Keluhannya apa Bu? Pasien: Batuk berdahak lima hari, demam. Dokter: Ada sesak? Pasien: Sedikit.',
};

export function buatServerAiTiruan() {
  const rekaman = [];
  let atur = {};
  const ambil = (k) => atur[k] ?? BAWAAN[k];

  function balasanUntuk(system) {
    const s = String(system ?? '');
    if (/asisten koder/i.test(s)) return typeof ambil('koding') === 'string' ? ambil('koding') : JSON.stringify(ambil('koding'));
    if (/format SOAP/i.test(s)) return JSON.stringify(ambil('soap'));
    if (/resume medis/i.test(s)) return JSON.stringify(ambil('ringkasan'));
    return 'OK';
  }
  const tokenKira = (t) => Math.max(1, Math.ceil(String(t ?? '').length / 4));

  const server = http.createServer((req, res) => {
    const potong = [];
    req.on('data', (d) => potong.push(d));
    req.on('end', () => {
      const raw = Buffer.concat(potong);
      const json = (status, obj) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/__log') return json(200, rekaman);
      if (url.pathname === '/__reset') {
        rekaman.length = 0;
        atur = {};
        return json(200, { ok: true });
      }
      if (url.pathname === '/__atur') {
        atur = { ...atur, ...JSON.parse(raw.toString('utf8') || '{}') };
        return json(200, { ok: true });
      }
      const header = { ...req.headers };
      const kunci = (header.authorization ?? '').replace(/^Bearer\s+/i, '') || header['x-api-key'] || null;
      delete header.authorization;
      delete header['x-api-key'];
      const teks = raw.toString('utf8');
      rekaman.push({ waktu: new Date().toISOString(), method: req.method, path: url.pathname, header, body: teks.slice(0, 400_000), ada_kunci: Boolean(kunci) });
      if (kunci && kunci !== KUNCI_TIRUAN) return json(401, { error: { message: 'kunci API salah' } });
      if (atur.gagal) return json(Number(atur.gagal), { error: { message: 'galat tiruan' } });

      if (req.method === 'POST' && url.pathname === '/v1/audio/transcriptions') {
        if (!/multipart\/form-data/i.test(header['content-type'] ?? '') || !/name="model"/.test(teks) || !/name="file"/.test(teks)) return json(400, { error: { message: 'multipart tidak lengkap' } });
        return json(200, { text: ambil('transkrip'), duration: 12.4, language: 'id' });
      }
      let body;
      try {
        body = JSON.parse(teks || '{}');
      } catch {
        return json(400, { error: { message: 'JSON tidak valid' } });
      }
      if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
        const system = body.messages?.find((m) => m.role === 'system')?.content;
        const isi = balasanUntuk(system);
        return json(200, { id: 'tiruan', object: 'chat.completion', model: body.model, choices: [{ index: 0, message: { role: 'assistant', content: isi }, finish_reason: 'stop' }], usage: { prompt_tokens: tokenKira(teks), completion_tokens: tokenKira(isi), total_tokens: tokenKira(teks) + tokenKira(isi) } });
      }
      if (req.method === 'POST' && url.pathname === '/v1/messages') {
        if (!header['anthropic-version']) return json(400, { error: { message: 'anthropic-version wajib' } });
        const isi = balasanUntuk(body.system);
        return json(200, { id: 'msg_tiruan', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: isi }], stop_reason: 'end_turn', usage: { input_tokens: tokenKira(teks), output_tokens: tokenKira(isi) } });
      }
      if (req.method === 'POST' && url.pathname === '/api/chat') {
        const system = body.messages?.find((m) => m.role === 'system')?.content;
        const isi = balasanUntuk(system);
        return json(200, { model: body.model, message: { role: 'assistant', content: isi }, done: true, prompt_eval_count: tokenKira(teks), eval_count: tokenKira(isi) });
      }
      return json(404, { error: { message: 'tidak dikenal' } });
    });
  });
  return { server, rekaman, reset: () => { rekaman.length = 0; atur = {}; }, atur: (a) => { atur = { ...atur, ...a }; } };
}

/** Jalankan di proses tes: `const ai = await mulaiAiTiruan()` → ai.port, ai.rekaman, ai.atur(), ai.tutup(). */
export async function mulaiAiTiruan(port = 0) {
  const t = buatServerAiTiruan();
  await new Promise((r) => t.server.listen(port, '127.0.0.1', r));
  return { ...t, port: t.server.address().port, tutup: () => new Promise((r) => t.server.close(r)) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const i = process.argv.indexOf('--port');
  const port = i > 0 ? Number(process.argv[i + 1]) : 4995;
  const t = await mulaiAiTiruan(port);
  console.log(`Server tiruan AI di http://127.0.0.1:${t.port} — OPENAI_COMPAT base_url http://127.0.0.1:${t.port}/v1, ANTHROPIC/OLLAMA http://127.0.0.1:${t.port}, kunci API ${KUNCI_TIRUAN}`);
}
