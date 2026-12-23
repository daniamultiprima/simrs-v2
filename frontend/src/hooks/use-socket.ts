"use client";

/**
 * Realtime via Socket.IO.
 *
 *   useSocketEvent("antrean:POLI", "antrean:dipanggil", (data) => { ... });
 *
 * - Satu koneksi dipakai bersama seluruh halaman (hemat resource)
 * - Otomatis join room saat komponen tampil & leave saat ditutup
 * - Otomatis reconnect jika jaringan putus
 */
import { useEffect, useRef } from "react";
import { io, type Socket } from "socket.io-client";
import { api } from "@/lib/api";

let socket: Socket | null = null;
const roomCount = new Map<string, number>();

export function getSocket() {
  if (!socket) {
    // NEXT_PUBLIC_SOCKET_URL opsional: isi jika socket backend beda host.
    socket = io(process.env.NEXT_PUBLIC_SOCKET_URL || undefined, {
      path: "/socket.io",
      // Mulai dengan polling lalu otomatis naik ke websocket bila jaringan/proxy
      // mengizinkan — paling tahan terhadap proxy & firewall rumah sakit.
      transports: ["polling", "websocket"],
      withCredentials: true,
    });
    // Saat reconnect, gabung ulang ke semua room yang sedang dipakai.
    socket.on("connect", () => {
      for (const room of roomCount.keys()) socket?.emit("join", room);
    });
    // KEAMANAN: room staf ditolak bila sesi (cookie access token) belum/tidak terbawa
    // saat koneksi dibuat — mis. token baru saja kedaluwarsa. Perbarui sesi lewat API
    // lalu sambung ulang (maks. sekali per menit agar tidak berputar-putar).
    const s = socket;
    let terakhirPulih = 0;
    const pulihkanSesi = async () => {
      if (Date.now() - terakhirPulih < 60_000) return;
      terakhirPulih = Date.now();
      try {
        // Lewat klien API: refresh token berotasi memakai SATU promise bersama
        // (dua refresh paralel bisa dianggap pencurian sesi & mencabut sesi).
        await api.get("/auth/me");
        if (socket === s) s.disconnect().connect();
      } catch {
        /* sesi benar-benar habis (diarahkan ke login oleh klien API) atau jaringan putus */
      }
    };
    s.on("join:ditolak", pulihkanSesi);
    // Server memutus koneksi secara sengaja (umur token handshake > 12 jam, izin/peran
    // diubah, sesi dicabut). Socket.IO TIDAK menyambung ulang otomatis untuk alasan
    // "io server disconnect" → tanpa ini realtime di layar kerja mati diam-diam.
    s.on("disconnect", (reason) => {
      if (reason !== "io server disconnect" || socket !== s) return;
      if (roomCount.size === 0) return; // tidak ada room yang dipakai → sambung saat dibutuhkan
      void pulihkanSesi().then(() => {
        if (socket === s && !s.connected) s.connect();
      });
    });
  }
  return socket;
}

/**
 * Putuskan & buang koneksi bersama (dipanggil saat logout / ganti password).
 * Koneksi lama membawa identitas pengguna sebelumnya — pengguna berikutnya di
 * komputer yang sama tidak boleh mewarisinya.
 */
export function resetSocket() {
  const s = socket;
  socket = null;
  roomCount.clear();
  s?.removeAllListeners();
  s?.disconnect();
}

export function useSocketEvent<T = unknown>(room: string | null, event: string, handler: (payload: T) => void) {
  const handlerRef = useRef(handler);
  // Simpan handler terbaru di ref SETELAH render (bukan saat render) — aturan React.
  useEffect(() => {
    handlerRef.current = handler;
  });

  useEffect(() => {
    if (!room) return;
    const s = getSocket();
    const n = roomCount.get(room) ?? 0;
    roomCount.set(room, n + 1);
    if (n === 0) s.emit("join", room);

    const listener = (payload: T) => handlerRef.current(payload);
    s.on(event, listener);

    return () => {
      s.off(event, listener);
      const left = (roomCount.get(room) ?? 1) - 1;
      if (left <= 0) {
        roomCount.delete(room);
        s.emit("leave", room);
      } else roomCount.set(room, left);
    };
  }, [room, event]);
}
