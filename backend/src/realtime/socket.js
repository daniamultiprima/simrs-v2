/**
 * Realtime (Socket.IO) — untuk layar antrean, notifikasi order lab/radiologi,
 * resep baru di farmasi, dsb.
 *
 * Perbedaan dengan v1: di v1 CLIENT yang mem-broadcast event ke semua orang
 * (siapa pun bisa memalsukan panggilan antrean). Di v2 hanya SERVER yang
 * mengirim event, setelah data benar-benar tersimpan di database.
 *
 * Client bergabung ke "room" sesuai kebutuhan, mis:
 *   socket.emit('join', 'antrean:POLI')     → layar TV antrean poli (publik)
 *   socket.emit('join', 'farmasi:3')        → worklist depo farmasi id 3 (staf)
 *
 * KEAMANAN:
 *  - Room PUBLIK hanya `display:*` (sinyal "segarkan" tanpa data pasien) dan
 *    `antrean:*` (nomor antrean + unit, lihat publicView di antrean.service).
 *  - Room lain (kunjungan, farmasi, lab, radiologi, kasir, unit, bed) WAJIB login:
 *    cookie sesi yang sama dengan API (simrs_at) divalidasi saat koneksi, lalu
 *    setiap join dicek izinnya (izin modul, hak akses kunjungan termasuk pasien
 *    rahasia & pembatasan unit, room pribadi nakes hanya untuk nakes tsb).
 *  - Sesi dicek ulang berkala: logout, sesi dicabut, akun nonaktif, atau
 *    password diganti → koneksi diputus.
 */
import { Server } from 'socket.io';
import { parse as parseCookie } from 'cookie';
import { env } from '../config/env.js';
import { hasPermission } from '../config/permissions.js';
import { ACCESS_COOKIE, isFamilyRevoked, loadUser, userDariAccessToken } from '../middlewares/auth.js';
import { queryOne } from '../db/pool.js';
import { assertAksesKunjungan } from '../modules/kunjungan/kunjungan.helpers.js';
import { pasangTele } from './tele.js';
import { pasangTeleChat } from './tele-chat.js';

/** @type {Server | null} */
let io = null;

// Room yang boleh diikuti (pola sederhana agar tidak sembarang room).
const ROOM_PATTERN = /^(antrean|farmasi|lab|radiologi|kunjungan|kasir|unit|display|bed):[A-Za-z0-9_-]{1,40}$/;
const ROOM_PUBLIK = new Set(['display', 'antrean']);
// Batas room per koneksi (layar gabungan ± 10 room) — cegah satu klien menimbun room.
const MAX_ROOM = 40;
// Token akses kedaluwarsa masih diterima untuk menyambung ulang selama ≤ 12 jam
// sejak diterbitkan (setara masa sesi), asalkan sesinya belum dicabut.
const MAKS_UMUR_TOKEN_DETIK = 12 * 3600;
const INTERVAL_CEK_SESI_MS = 5 * 60_000;

/** Izin modul per awalan room (cukup salah satu). */
const IZIN_ROOM = {
  farmasi: ['farmasi.lihat', 'farmasi.stok'],
  lab: ['lab.lihat', 'pa.lihat', 'mikro.lihat', 'mikro.proses'],
  radiologi: ['radiologi.lihat', 'endoskopi.lihat', 'endoskopi.proses'],
  kasir: ['kasir.lihat'],
  // Papan okupansi bed (modul bed, P2-03): staf rawat inap / manajemen bed saja.
  bed: ['bed.lihat', 'rawat_inap.lihat'],
};

/** Ambil pengguna dari cookie handshake (null = anonim, hanya room publik). */
async function autentikasi(socket) {
  try {
    const cookies = parseCookie(socket.handshake.headers.cookie ?? '');
    const hasil = await userDariAccessToken(cookies[ACCESS_COOKIE], { maksUmurDetik: MAKS_UMUR_TOKEN_DETIK });
    return hasil;
  } catch {
    return null;
  }
}

/** Apakah socket boleh bergabung ke room ini? */
export async function bolehJoin(user, room) {
  const i = room.indexOf(':');
  const awalan = room.slice(0, i);
  const kunci = room.slice(i + 1);
  if (ROOM_PUBLIK.has(awalan)) return true;
  if (!user) return false;
  const punya = (...kode) => kode.some((k) => hasPermission(user.izin, k));

  if (IZIN_ROOM[awalan]) return punya(...IZIN_ROOM[awalan]);
  if (awalan === 'kunjungan') {
    const id = Number(kunci);
    if (!Number.isSafeInteger(id) || id <= 0) return false;
    const k = await queryOne('SELECT id, pasien_id, unit_id FROM kunjungan WHERE id = ?', [id]);
    if (!k) return false;
    try {
      // Aturan sama dengan membuka RME: pembatasan unit, pasien rahasia, break-the-glass.
      await assertAksesKunjungan(user, k, { aksi: 'BACA', sumber: 'REALTIME' });
      return true;
    } catch {
      return false;
    }
  }
  if (awalan === 'unit') {
    if (kunci === 'KEAMANAN') return punya('keamanan.btg_tinjau', 'keamanan.akses_log');
    if (kunci === 'RRT') return punya('rrt.respon', 'rrt.lihat'); // alarm tim reaksi cepat / code blue (modules/rrt)
    if (kunci === 'SISTEM') return punya('sistem.kelola'); // alert observabilitas (modules/observabilitas)
    const nakes = /^nakes-(\d+)$/.exec(kunci);
    if (nakes) return user.nakesId != null && Number(user.nakesId) === Number(nakes[1]);
    // Notifikasi staf pribadi (modules/notif-staf): hanya pemilik akun.
    const pengguna = /^pengguna-(\d+)$/.exec(kunci);
    if (pengguna) return Number(user.id) === Number(pengguna[1]);
    return true; // room unit kerja (mis. unit:RI, unit:12) — cukup staf yang login
  }
  return false;
}

export function initSocket(httpServer) {
  io = new Server(httpServer, {
    cors: { origin: env.corsOrigins, credentials: true },
    path: '/socket.io',
  });

  io.on('connection', (socket) => {
    // Listener dipasang SINKRON — klien langsung mengirim 'join' begitu tersambung;
    // bila listener baru dipasang setelah autentikasi (async), join tsb hilang.
    // Setiap handler menunggu promise autentikasi yang sama.
    const siap = autentikasi(socket).then((auth) => {
      socket.data.user = auth?.user ?? null;
      socket.data.payload = auth?.payload ?? null;
    });

    socket.on('join', async (room) => {
      if (typeof room !== 'string' || !ROOM_PATTERN.test(room) || socket.rooms.size > MAX_ROOM) return;
      try {
        await siap;
        if (await bolehJoin(socket.data.user, room)) socket.join(room);
        else socket.emit('join:ditolak', room);
      } catch {
        socket.emit('join:ditolak', room);
      }
    });
    socket.on('leave', (room) => {
      if (typeof room === 'string') socket.leave(room);
    });
  });

  // Namespace terpisah /tele: sinyal panggilan video bawaan telekonsultasi (token bergabung, bukan cookie).
  pasangTele(io);
  // Namespace /tele-chat: chat telekonsultasi pasien–dokter (token chat, bukan cookie).
  pasangTeleChat(io);

  // Cek ulang sesi pengguna yang tersambung: sesi dicabut / akun nonaktif → putus.
  // Hanya socket LOKAL instans ini (io.local): dengan adapter multi-instans (realtime/adapter.js)
  // setiap instans memeriksa koneksinya sendiri, bukan seluruh klaster berulang-ulang.
  const cek = setInterval(async () => {
    if (!io) return;
    let sockets = [];
    try {
      sockets = await io.local.fetchSockets();
    } catch {
      return;
    }
    for (const socket of sockets) {
      const p = socket.data.payload;
      if (!p) continue;
      const user = socket.data.user;
      try {
        // Validasi ulang memakai payload yang sama (tanpa token mentah).
        const u = await loadUser(Number(p.sub));
        const dicabut = p.fam ? await isFamilyRevoked(Number(p.fam)) : false;
        if (!u || !u.aktif || u.tokenVersi !== p.ver || dicabut || Date.now() / 1000 - (p.iat ?? 0) > MAKS_UMUR_TOKEN_DETIK) {
          socket.disconnect(true);
        } else if (user) {
          socket.data.user = u; // izin terbaru (mis. izin dikurangi admin)
        }
      } catch {
        /* DB sementara gagal — coba lagi di putaran berikutnya */
      }
    }
  }, INTERVAL_CEK_SESI_MS);
  cek.unref();

  return io;
}

/**
 * Putuskan SEGERA koneksi realtime milik sesi yang baru dicabut (logout, cabut perangkat,
 * ganti/reset password) — tanpa menunggu pemeriksaan berkala 5 menit. Selama jeda itu
 * koneksi lama masih menerima event room staf atas nama pengguna yang sudah keluar.
 * @param {{ keluarga?: number|null, penggunaId?: number|null, kecualiKeluarga?: number|null }} opt
 */
export async function putuskanSesi({ keluarga = null, penggunaId = null, kecualiKeluarga = null } = {}) {
  if (!io || (keluarga == null && penggunaId == null)) return;
  try {
    for (const socket of await io.fetchSockets()) {
      const p = socket.data.payload;
      if (!p) continue;
      const fam = p.fam != null ? Number(p.fam) : null;
      if (kecualiKeluarga != null && fam === Number(kecualiKeluarga)) continue;
      if ((keluarga != null && fam === Number(keluarga)) || (penggunaId != null && Number(p.sub) === Number(penggunaId))) socket.disconnect(true);
    }
  } catch {
    /* gagal di sini tidak fatal — pemeriksaan berkala tetap memutus koneksi */
  }
}

/**
 * Kirim event ke sebuah room. Aman dipanggil walau socket belum siap.
 * @param {string} room  mis. 'antrean:POLI'
 * @param {string} event mis. 'antrean:dipanggil'
 * @param {any} payload
 */
export function emitTo(room, event, payload) {
  io?.to(room).emit(event, payload);
}

/** Instans Socket.IO (null sebelum initSocket) — dipakai realtime/adapter.js & metrik. */
export function getIo() {
  return io;
}
