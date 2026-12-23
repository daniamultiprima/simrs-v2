/**
 * NAMESPACE SOCKET.IO `/tele-chat` — CHAT TELEKONSULTASI (pesan realtime pasien–dokter).
 *
 * Terpisah dari namespace utama & `/tele` (video). AUTENTIKASI: token bertanda tangan
 * (modules/telekonsultasi/sinyal.js → terbitkanTokenChat) di `handshake.auth.token` — cookie portal
 * ber-path /api/v1/portal sehingga tidak ikut ke /socket.io. Token diterbitkan endpoint berotorisasi:
 *   PASIEN  POST /portal/telekonsultasi/sesi/:id/chat/token   (pemilik sesi; terikat SATU sesi)
 *   DOKTER  POST /telekonsultasi/chat/token                   (petugas login; izin telekonsultasi.*)
 *
 * PENGIRIMAN PESAN lewat REST (tersimpan dulu di DB, lalu disiarkan server) — socket hanya untuk:
 *   Server → klien:  chat:pesan {pesan}                       pesan baru (room sesi)
 *                    chat:tanda { pengirim, jenis, sampai_id, at }   stempel diterima/dibaca (centang)
 *                    chat:status { sesi_id, status, batas_at }  status sesi (DIBUKA/BERLANGSUNG/SELESAI/…)
 *                    chat:ketik { sesi_id, peran, ketik }       indikator mengetik
 *                    chat:hadir { sesi_id, peran, online }      kehadiran lawan bicara
 *                    chat:video { sesi_id }                     dokter mengajak beralih ke video
 *                    chat:inbox { sesi_id, … }                  (room dokter `nakes:<id>`) kotak masuk berubah
 *   Klien → server:  chat:gabung { sesi_id } (ack)              DOKTER: ikuti room sesi (dokter sesi / superuser)
 *                    chat:tinggal { sesi_id }
 *                    chat:ketik { sesi_id, ketik }              direlai ke peserta lain (batas laju)
 *                    chat:tanda { sesi_id, jenis: diterima|dibaca, sampai_id }   simpan stempel & siarkan
 *
 * Room: `sesi:<id>` (peserta sesi) · `nakes:<id>` (semua koneksi dokter tsb — kotak masuk & status online).
 * Token kedaluwarsa saat tersambung → diputus dengan `chat:galat {kode:TOKEN_KEDALUWARSA}`; klien meminta token
 * baru (callback `auth`) lalu menyambung ulang.
 */
import { buatPembatas } from './tele.js';
import { verifikasiTokenChat } from '../modules/telekonsultasi/sinyal.js';

export const NAMESPACE_CHAT = '/tele-chat';
const STATUS_AKTIF = ['DIBUKA', 'BERLANGSUNG'];

/** @type {import('socket.io').Namespace | null} */
let nsp = null;

export const roomSesiChat = (id) => `sesi:${Number(id)}`;
export const roomNakesChat = (id) => `nakes:${Number(id)}`;

const DEPS_BAWAAN = {
  async ambilSesi(id) {
    const { queryOne } = await import('../db/pool.js');
    return queryOne('SELECT id, jenis, status, pasien_id, nakes_id FROM tele_sesi WHERE id = ?', [id]);
  },
  async sesiAktifDokter(nakesId) {
    const { query } = await import('../db/pool.js');
    return (await query("SELECT id FROM tele_sesi WHERE jenis = 'CHAT' AND nakes_id = ? AND status IN ('DIBUKA','BERLANGSUNG')", [nakesId])).map((r) => Number(r.id));
  },
  async muatPengguna(uid) {
    const { loadUser } = await import('../middlewares/auth.js');
    return loadUser(Number(uid));
  },
  async tandai(sesiId, pembaca, jenis, sampaiId) {
    const { tandaiPesan } = await import('../modules/telekonsultasi/chat.service.js');
    return tandaiPesan(sesiId, pembaca, jenis, sampaiId);
  },
};

const galat = (kode, pesan) => Object.assign(new Error(kode), { data: { kode, pesan } });
const idSah = (v) => Number.isSafeInteger(Number(v)) && Number(v) > 0;

/**
 * @param {import('socket.io').Server} io
 * @param {Partial<typeof DEPS_BAWAAN>} [depsTimpa]
 */
export function pasangTeleChat(io, depsTimpa = {}) {
  const deps = { ...DEPS_BAWAAN, ...depsTimpa };
  const n = io.of(NAMESPACE_CHAT);
  nsp = n;

  n.use(async (socket, next) => {
    try {
      const p = verifikasiTokenChat(socket.handshake.auth?.token);
      if (p.peran === 'PASIEN') {
        const s = await deps.ambilSesi(p.sid);
        if (!s || s.jenis !== 'CHAT' || Number(s.pasien_id) !== Number(p.pid)) return next(galat('SESI_TIDAK_SAH', 'Sesi chat tidak ditemukan'));
        socket.data.chat = { peran: 'PASIEN', sid: Number(s.id), nk: Number(s.nakes_id), exp: p.exp };
      } else {
        const u = await deps.muatPengguna(p.uid);
        if (!u || !u.aktif) return next(galat('TOKEN_TIDAK_SAH', 'Akun tidak aktif'));
        socket.data.chat = { peran: 'DOKTER', uid: Number(u.id), nk: u.nakesId != null ? Number(u.nakesId) : null, su: Array.isArray(u.izin) && u.izin.includes('*'), exp: p.exp };
      }
      return next();
    } catch (err) {
      return next(galat(err?.kode ?? 'GALAT', err?.kode ? err.message : 'Gagal memverifikasi chat'));
    }
  });

  n.on('connection', (socket) => {
    const c = socket.data.chat;
    const batasKetik = buatPembatas({ kapasitas: 20, isiPerDetik: 2 });
    const batasTanda = buatPembatas({ kapasitas: 60, isiPerDetik: 5 });
    const dalamRoom = (sesiId) => idSah(sesiId) && socket.rooms.has(roomSesiChat(sesiId));

    // Listener dipasang SINKRON.
    socket.on('chat:gabung', async (d, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      if (c.peran !== 'DOKTER' || !idSah(d?.sesi_id)) return cb({ ok: false });
      try {
        const s = await deps.ambilSesi(Number(d.sesi_id));
        if (!s || s.jenis !== 'CHAT' || !(c.su || (c.nk != null && Number(s.nakes_id) === c.nk))) return cb({ ok: false, kode: 'DITOLAK' });
        socket.join(roomSesiChat(s.id));
        const pasien = (await n.in(roomSesiChat(s.id)).fetchSockets()).some((x) => x.data?.chat?.peran === 'PASIEN');
        cb({ ok: true, pasien_online: pasien });
      } catch {
        cb({ ok: false });
      }
    });
    socket.on('chat:tinggal', (d) => {
      if (c.peran === 'DOKTER' && idSah(d?.sesi_id)) socket.leave(roomSesiChat(d.sesi_id));
    });
    socket.on('chat:ketik', (d) => {
      const sesiId = c.peran === 'PASIEN' ? c.sid : Number(d?.sesi_id);
      if (!dalamRoom(sesiId) || !batasKetik.ambil()) return;
      socket.to(roomSesiChat(sesiId)).emit('chat:ketik', { sesi_id: sesiId, peran: c.peran, ketik: Boolean(d?.ketik) });
    });
    socket.on('chat:tanda', async (d) => {
      const sesiId = c.peran === 'PASIEN' ? c.sid : Number(d?.sesi_id);
      if (!dalamRoom(sesiId) || !batasTanda.ambil() || !idSah(d?.sampai_id) || !['diterima', 'dibaca'].includes(d?.jenis)) return;
      try {
        await deps.tandai(sesiId, c.peran, d.jenis, Number(d.sampai_id));
      } catch {
        /* abaikan — stempel dapat dikirim ulang */
      }
    });

    const sisaMs = c.exp * 1000 - Date.now();
    const timer = setTimeout(() => {
      socket.emit('chat:galat', { kode: 'TOKEN_KEDALUWARSA' });
      socket.disconnect(true);
    }, Math.max(1000, Math.min(sisaMs, 12 * 3600_000)));
    timer.unref?.();

    socket.on('disconnect', async () => {
      clearTimeout(timer);
      try {
        if (c.peran === 'PASIEN') {
          const masih = (await n.in(roomSesiChat(c.sid)).fetchSockets()).some((x) => x.id !== socket.id && x.data?.chat?.peran === 'PASIEN');
          if (!masih) n.to(roomSesiChat(c.sid)).emit('chat:hadir', { sesi_id: c.sid, peran: 'PASIEN', online: false });
        } else if (c.nk != null) {
          const masih = (await n.in(roomNakesChat(c.nk)).fetchSockets()).some((x) => x.id !== socket.id);
          if (!masih) for (const id of await deps.sesiAktifDokter(c.nk)) n.to(roomSesiChat(id)).emit('chat:hadir', { sesi_id: id, peran: 'DOKTER', online: false });
        }
      } catch {
        /* abaikan */
      }
    });

    void (async () => {
      try {
        if (c.peran === 'PASIEN') {
          socket.join(roomSesiChat(c.sid));
          socket.to(roomSesiChat(c.sid)).emit('chat:hadir', { sesi_id: c.sid, peran: 'PASIEN', online: true });
          const dokter = (await n.in(roomNakesChat(c.nk)).fetchSockets()).length > 0;
          socket.emit('chat:hadir', { sesi_id: c.sid, peran: 'DOKTER', online: dokter });
        } else if (c.nk != null) {
          socket.join(roomNakesChat(c.nk));
          for (const id of await deps.sesiAktifDokter(c.nk)) n.to(roomSesiChat(id)).emit('chat:hadir', { sesi_id: id, peran: 'DOKTER', online: true });
        }
        socket.emit('chat:siap', { peran: c.peran, kedaluwarsa: c.exp });
      } catch {
        /* abaikan */
      }
    })();
  });

  return n;
}

/** Siarkan ke peserta sesi (aman sebelum init). */
export function kabarSesiChat(sesiId, event, data) {
  nsp?.to(roomSesiChat(sesiId)).emit(event, data);
}

/** Siarkan ke semua koneksi dokter (kotak masuk). */
export function kabarDokterChat(nakesId, event, data) {
  if (nakesId != null) nsp?.to(roomNakesChat(nakesId)).emit(event, data);
}

/** Dokter-dokter yang sedang membuka aplikasi chat (tersambung ke namespace). */
export async function nakesOnlineChat() {
  const hasil = new Set();
  if (!nsp) return hasil;
  try {
    for (const s of await nsp.fetchSockets()) if (s.data?.chat?.peran === 'DOKTER' && s.data.chat.nk != null) hasil.add(Number(s.data.chat.nk));
  } catch {
    /* abaikan */
  }
  return hasil;
}

/** Apakah peserta berperan `peran` sedang membuka sesi ini (tersambung di room sesi)? */
export async function pesertaDiSesi(sesiId, peran) {
  if (!nsp) return false;
  try {
    return (await nsp.in(roomSesiChat(sesiId)).fetchSockets()).some((x) => x.data?.chat?.peran === peran);
  } catch {
    return false;
  }
}

export const STATUS_CHAT_AKTIF = STATUS_AKTIF;
