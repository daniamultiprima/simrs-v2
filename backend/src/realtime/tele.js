/**
 * NAMESPACE SOCKET.IO `/tele` — SINYAL PANGGILAN VIDEO BAWAAN (WebRTC) TELEKONSULTASI.
 *
 * Terpisah dari namespace utama (room antrean/farmasi/kunjungan… di socket.js tidak tersentuh).
 *
 * AUTENTIKASI: token bergabung bertanda tangan (modules/telekonsultasi/sinyal.js) di
 * `handshake.auth.token` — BUKAN cookie (cookie portal pasien ber-path /api/v1/portal sehingga tidak
 * ikut ke /socket.io). Token diterbitkan endpoint berotorisasi: dokter sesi (POST
 * /telekonsultasi/sesi/:id/buka|gabung) dan pasien pemilik (POST /portal/telekonsultasi/sesi/:id/gabung,
 * dengan aturan persetujuan & wajib lunas). Saat handshake juga dicek: sesi DIBUKA/BERLANGSUNG dan
 * token terikat pada ruang yang sedang dibuka (sidik nama ruang) → token sesi lama/selesai ditolak.
 *
 * ROOM `tele:<sesiId>`: maksimal satu koneksi DOKTER + satu PASIEN. Koneksi baru dengan peran sama
 * MENGGANTIKAN koneksi lama (tab/perangkat lain) — yang lama menerima `tele:diganti` lalu diputus.
 *
 * Server → klien:  tele:siap { peran, polite, status, peers[], kedaluwarsa }   (setelah bergabung)
 *                  tele:peer-joined { peran, nama } · tele:peer-left { peran, alasan }
 *                  tele:status { status } (mis. BERLANGSUNG) · tele:berakhir { status } (selesai/batal → diputus)
 *                  tele:diganti · tele:galat { kode }
 * Klien ↔ klien (direlai HANYA ke peserta lain di room yang sama, setelah validasi bentuk & ukuran):
 *                  offer { type, sdp } · answer { type, sdp } · ice { candidate, sdpMid, sdpMLineIndex } | null
 *                  hangup {} · state { mic, kamera, audioSaja }
 * Klien → server:  tele:ice-servers (ack) — kredensial STUN/TURN segar (mis. sebelum ICE restart).
 *
 * Batas laju per socket (token bucket) untuk semua pesan relai; pelanggaran berat → diputus.
 * Masuk/keluar panggilan dicatat di jejak sesi (tele_sesi_log). Tidak ada media yang melewati server
 * dan tidak ada perekaman.
 */
import { sidikRuang, verifikasiTokenTele } from '../modules/telekonsultasi/sinyal.js';

export const NAMESPACE_TELE = '/tele';
const STATUS_AKTIF = new Set(['DIBUKA', 'BERLANGSUNG']);
export const EVENT_RELAI = ['offer', 'answer', 'ice', 'hangup', 'state'];
const MAKS_SDP = 40_000;

/** @type {import('socket.io').Namespace | null} */
let nsp = null;

const roomTele = (sesiId) => `tele:${Number(sesiId)}`;

/** Dependensi bawaan (DB) — dapat diganti saat pengujian. Dimuat dinamis agar tidak ada impor melingkar. */
const DEPS_BAWAAN = {
  async ambilSesi(id) {
    const { queryOne } = await import('../db/pool.js');
    return queryOne('SELECT id, no_sesi, status, ruang FROM tele_sesi WHERE id = ?', [id]);
  },
  async catat(sesiId, peristiwa, opsi) {
    const { logSesi } = await import('../modules/telekonsultasi/sesi.service.js');
    await logSesi(sesiId, peristiwa, opsi);
  },
  async iceServers(sesi) {
    const { konfigurasiVideo, iceServersUntuk } = await import('../modules/telekonsultasi/video.js');
    const cfg = await konfigurasiVideo();
    return (await iceServersUntuk(cfg, { label: sesi.no_sesi ?? `tele${sesi.id}` })).iceServers;
  },
};

/**
 * Token bucket sederhana.
 * @param {{ kapasitas?:number, isiPerDetik?:number, kini?:() => number }} [o]
 */
export function buatPembatas({ kapasitas = 120, isiPerDetik = 30, kini = Date.now } = {}) {
  let token = kapasitas;
  let terakhir = kini();
  return {
    ambil() {
      const t = kini();
      token = Math.min(kapasitas, token + ((t - terakhir) / 1000) * isiPerDetik);
      terakhir = t;
      if (token < 1) return false;
      token -= 1;
      return true;
    },
  };
}

const str = (v, maks) => typeof v === 'string' && v.length <= maks;

/**
 * Validasi & bersihkan pesan relai. `undefined` = tolak (tidak direlai).
 * @param {string} event
 * @param {any} data
 */
export function validasiPesan(event, data) {
  switch (event) {
    case 'offer':
    case 'answer':
      if (!data || data.type !== event || !str(data.sdp, MAKS_SDP) || !data.sdp) return undefined;
      return { type: data.type, sdp: data.sdp };
    case 'ice':
      if (data === null || data === undefined) return null; // akhir kandidat
      if (typeof data !== 'object' || !str(data.candidate, 2048)) return undefined;
      if (data.sdpMid != null && !str(data.sdpMid, 64)) return undefined;
      if (data.sdpMLineIndex != null && !(Number.isInteger(data.sdpMLineIndex) && data.sdpMLineIndex >= 0 && data.sdpMLineIndex < 64)) return undefined;
      if (data.usernameFragment != null && !str(data.usernameFragment, 256)) return undefined;
      return { candidate: data.candidate, sdpMid: data.sdpMid ?? null, sdpMLineIndex: data.sdpMLineIndex ?? null, ...(data.usernameFragment ? { usernameFragment: data.usernameFragment } : {}) };
    case 'hangup':
      return {};
    case 'state': {
      if (!data || typeof data !== 'object') return undefined;
      const hasil = {};
      for (const k of ['mic', 'kamera', 'audioSaja']) if (typeof data[k] === 'boolean') hasil[k] = data[k];
      return hasil;
    }
    default:
      return undefined;
  }
}

const galat = (kode, pesan) => Object.assign(new Error(kode), { data: { kode, pesan } });
const ipDari = (socket) => String(socket.handshake.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || socket.handshake.address || null;
const peristiwa = (jenis, peran) => `VIDEO_${jenis}_${peran}`; // ≤ 30 karakter (tele_sesi_log.peristiwa)

/**
 * Pasang namespace /tele pada server Socket.IO.
 * @param {import('socket.io').Server} io
 * @param {Partial<typeof DEPS_BAWAAN> & { pembatas?: () => { ambil(): boolean } }} [depsTimpa]
 */
export function pasangTele(io, depsTimpa = {}) {
  const deps = { ...DEPS_BAWAAN, ...depsTimpa };
  const n = io.of(NAMESPACE_TELE);
  nsp = n;

  n.use(async (socket, next) => {
    try {
      const p = verifikasiTokenTele(socket.handshake.auth?.token);
      const s = await deps.ambilSesi(p.sid);
      if (!s) return next(galat('SESI_TIDAK_AKTIF', 'Sesi telekonsultasi tidak ditemukan'));
      if (!STATUS_AKTIF.has(s.status)) return next(galat('SESI_TIDAK_AKTIF', s.status === 'TERJADWAL' ? 'Ruang belum dibuka dokter' : `Sesi sudah ${String(s.status).toLowerCase().replace('_', ' ')}`));
      if (!s.ruang || sidikRuang(s.ruang) !== p.rh) return next(galat('SESI_TIDAK_AKTIF', 'Ruang video sudah ditutup — minta tautan baru'));
      socket.data.tele = { sid: p.sid, peran: p.peran, nama: p.nama, pl: p.pl ?? (p.peran === 'DOKTER' ? 'PETUGAS' : 'PASIEN'), uid: p.uid ?? null, exp: p.exp, status: s.status, noSesi: s.no_sesi, masuk: Date.now() };
      return next();
    } catch (err) {
      return next(galat(err?.kode ?? 'GALAT', err?.kode ? err.message : 'Gagal memverifikasi panggilan'));
    }
  });

  n.on('connection', (socket) => {
    const t = socket.data.tele;
    const room = roomTele(t.sid);
    const batas = (depsTimpa.pembatas ?? buatPembatas)();
    let pelanggaran = 0;
    let terakhirIce = 0;

    // Listener dipasang SINKRON (sebelum operasi async) agar pesan awal klien tidak hilang.
    // `socket.use` berjalan SINKRON saat paket diterima; listener event baru dipanggil pada tick berikutnya
    // dan dibuang bila klien sudah memutus (emit 'hangup' lalu langsung disconnect) — tanda hangup dicatat di sini.
    socket.use(([ev], next) => {
      if (ev === 'hangup') socket.data.teleHangup = true;
      next();
    });
    for (const ev of EVENT_RELAI) {
      socket.on(ev, (...args) => {
        const ack = typeof args[args.length - 1] === 'function' ? args.pop() : null;
        const data = args[0];
        if (!batas.ambil()) {
          pelanggaran += 1;
          if (pelanggaran === 1 || pelanggaran % 50 === 0) socket.emit('tele:galat', { kode: 'BATAS_LAJU' });
          if (pelanggaran > 300) socket.disconnect(true);
          return;
        }
        const bersih = validasiPesan(ev, data);
        if (bersih === undefined) return ack?.(false);
        socket.to(room).emit(ev, bersih);
        ack?.(true);
      });
    }
    socket.on('tele:ice-servers', async (ack) => {
      if (typeof ack !== 'function') return;
      if (Date.now() - terakhirIce < 10_000) return ack({ ok: false, kode: 'BATAS_LAJU' });
      terakhirIce = Date.now();
      try {
        ack({ ok: true, iceServers: await deps.iceServers({ id: t.sid, no_sesi: t.noSesi }) });
      } catch {
        ack({ ok: false, kode: 'GALAT' });
      }
    });

    // Token kedaluwarsa saat tersambung → putus; klien meminta token baru lalu menyambung ulang.
    const sisaMs = t.exp * 1000 - Date.now();
    const timer = setTimeout(() => {
      socket.emit('tele:galat', { kode: 'TOKEN_KEDALUWARSA' });
      socket.disconnect(true);
    }, Math.max(1000, Math.min(sisaMs, 12 * 3600_000)));
    timer.unref?.();

    socket.on('disconnect', async (alasan) => {
      clearTimeout(timer);
      let digantikan = false;
      try {
        digantikan = (await n.in(room).fetchSockets()).some((x) => x.id !== socket.id && x.data?.tele?.peran === t.peran);
      } catch {
        /* abaikan */
      }
      if (!digantikan) n.to(room).emit('tele:peer-left', { peran: t.peran, alasan: socket.data.teleHangup ? 'hangup' : 'terputus' });
      const detik = Math.round((Date.now() - t.masuk) / 1000);
      deps.catat(t.sid, peristiwa('KELUAR', t.peran), { pelaku: t.pl, penggunaId: t.uid, ip: ipDari(socket), catatan: `Panggilan bawaan ${Math.floor(detik / 60)} mnt ${detik % 60} dtk${digantikan ? ' (pindah perangkat/tab)' : ''}` }).catch(() => {});
      void alasan;
    });

    void (async () => {
      try {
        // Satu koneksi per peran: koneksi LEBIH LAMA (tab/perangkat lain) digantikan. Bergabung dulu
        // lalu periksa — dua koneksi berperan sama yang nyaris bersamaan tetap menyisakan yang terbaru.
        socket.join(room);
        const ada = (await n.in(room).fetchSockets()).filter((x) => x.id !== socket.id && x.data?.tele);
        for (const x of ada) {
          if (x.data.tele.peran === t.peran && Number(x.data.tele.masuk) <= t.masuk) {
            x.emit('tele:diganti', { pesan: 'Panggilan dilanjutkan di tab/perangkat lain' });
            x.disconnect(true);
          }
        }
        const peers = ada.filter((x) => x.data.tele.peran !== t.peran).map((x) => ({ peran: x.data.tele.peran, nama: x.data.tele.nama }));
        socket.emit('tele:siap', { peran: t.peran, polite: t.peran === 'PASIEN', status: t.status, peers, kedaluwarsa: t.exp });
        socket.to(room).emit('tele:peer-joined', { peran: t.peran, nama: t.nama });
        await deps.catat(t.sid, peristiwa('MASUK', t.peran), { pelaku: t.pl, penggunaId: t.uid, ip: ipDari(socket), catatan: 'Panggilan video bawaan (WebRTC P2P)' });
      } catch {
        /* log gagal tidak memutus panggilan */
      }
    })();
  });

  return n;
}

/** Beri tahu peserta perubahan status sesi (mis. DIBUKA → BERLANGSUNG). Aman dipanggil sebelum init. */
export function kabarStatusTele(sesiId, status) {
  nsp?.to(roomTele(sesiId)).emit('tele:status', { status });
}

/**
 * Sesi selesai/batal/tidak hadir → beri tahu peserta lalu putuskan semua koneksi room.
 * Pemutusan ditunda sebentar agar `tele:berakhir` sempat terkirim (transport polling).
 */
export function tutupRuangTele(sesiId, status) {
  if (!nsp) return;
  const n = nsp;
  const room = roomTele(sesiId);
  n.to(room).emit('tele:berakhir', { status });
  const t = setTimeout(() => n.in(room).disconnectSockets(true), 1500);
  t.unref?.();
}
