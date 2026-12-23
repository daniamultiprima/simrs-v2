/**
 * Konfigurasi aplikasi Express (tanpa listen) — dipisah dari server.js
 * agar mudah diuji.
 */
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import { apiRouter } from './routes.js';
import { csrfGuard, apiLimiter, jsonShapeGuard } from './middlewares/security.js';
import { requestId } from './middlewares/request-context.js';
import { errorHandler, notFoundHandler } from './middlewares/error-handler.js';
import { middlewareMetrik, pasangRuteObservabilitas } from './core/observabilitas.js';

export function createApp() {
  const app = express();

  // Jika berada di belakang reverse proxy (nginx / Next.js rewrites), agar req.ip benar (env TRUST_PROXY,
  // bawaan 1; lihat docs/keamanan-satusehat/ARSITEKTUR-JARINGAN.md).
  app.set('trust proxy', env.TRUST_PROXY);
  app.disable('x-powered-by');
  // KEAMANAN: query string hanya diparse sederhana (tanpa objek bersarang ?a[b]=c).
  app.set('query parser', 'simple');
  app.use(requestId);
  app.use(middlewareMetrik); // latensi & status per pola rute (core/metrik.js, N2-33)

  // API hanya mengembalikan JSON → CSP paling ketat; HSTS aktif bila memakai HTTPS.
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'same-site' },
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] } },
      hsts: env.COOKIE_SECURE ? { maxAge: 31_536_000, includeSubDomains: true } : false,
      referrerPolicy: { policy: 'no-referrer' },
    }),
  );
  app.use(cors({ origin: env.corsOrigins, credentials: true }));
  app.use(compression());
  app.use(
    express.json({
      limit: '4mb', // cukup untuk tanda tangan / foto kamera (data URL)
      // Webhook payment gateway: simpan body MENTAH (byte asli) agar tanda tangan
      // (mis. Stripe-Signature) bisa diverifikasi — hanya untuk path webhook.
      verify: (req, _res, buf) => {
        if (req.originalUrl.startsWith('/api/v1/payment-gateway/webhook/')) req.rawBody = buf;
        // Webhook WhatsApp Cloud API: tanda tangan X-Hub-Signature-256 dihitung atas body mentah.
        else if (req.originalUrl.startsWith('/api/v1/notifikasi/wa/')) req.rawBody = buf;
        // Webhook TPA (modules/tpa): HMAC X-TPA-Signature dihitung atas body mentah.
        else if (req.originalUrl.startsWith('/api/v1/tpa/webhook/')) req.rawBody = buf;
      },
    }),
  );
  app.use(express.urlencoded({ extended: false, limit: '2mb' }));
  app.use(cookieParser());
  app.use(jsonShapeGuard);

  // Health check (untuk monitoring / load balancer)
  app.get('/health', (_req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));
  // /health/live, /health/ready (cek DB), /metrics (Prometheus, terlindungi token/IP) — N2-33.
  pasangRuteObservabilitas(app);

  // File unggahan publik terbatas: hanya folder "public" (logo RS, dsb).
  // File medis (hasil lab, KTP) diakses lewat endpoint ber-otorisasi.
  app.use(
    '/files/public',
    express.static(path.resolve(env.UPLOAD_DIR, 'public'), {
      maxAge: '7d',
      fallthrough: false,
      // KEAMANAN: file publik (logo, termasuk SVG) tidak boleh menjalankan script.
      setHeaders: (res) => {
        res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
        res.setHeader('X-Content-Type-Options', 'nosniff');
      },
    }),
    // Berkas tidak ada (404), path terlarang/traversal (403) atau URL rusak (400) dari serve-static → 404 seragam.
    // Tanpa ini galat diteruskan ke errorHandler umum dan dijawab 500 (temuan pentest 23 Des 2026).
    (err, req, res, next) => {
      const st = Number(err?.status ?? err?.statusCode);
      if (st >= 400 && st < 500) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Berkas tidak ditemukan', requestId: req.id } });
      return next(err);
    },
  );

  app.use('/api/v1', apiLimiter, csrfGuard, apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
