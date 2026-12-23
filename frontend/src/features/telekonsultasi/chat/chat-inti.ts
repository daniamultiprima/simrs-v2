"use client";

/**
 * CHAT TELEKONSULTASI — tipe, koneksi realtime (namespace Socket.IO /tele-chat), kompresi gambar & unggah.
 * Dipakai sisi dokter (aplikasi petugas) dan sisi pasien (portal).
 */
import { useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";

export type PeranChat = "PASIEN" | "DOKTER";
export type PengirimChat = PeranChat | "SISTEM";
export type LampiranChat = { id: number; nama: string; mime: string; ukuran: number };
export type PesanChat = {
  id: number;
  sesi_id: number;
  pengirim: PengirimChat;
  oleh_wali: boolean;
  jenis: "TEKS" | "GAMBAR" | "DOKUMEN" | "SISTEM";
  teks: string | null;
  lampiran: LampiranChat | null;
  klien_id: string | null;
  dikirim_at: string;
  diterima_at: string | null;
  dibaca_at: string | null;
};
export type HalamanPesan = { items: PesanChat[]; ada_lagi: boolean };
export type StatusChat = "TERJADWAL" | "DIBUKA" | "BERLANGSUNG" | "SELESAI" | "BATAL" | "TIDAK_HADIR";

export const STATUS_CHAT_AKTIF: StatusChat[] = ["DIBUKA", "BERLANGSUNG"];

export const buatKlienId = () => `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

export function ukuranBerkas(b: number) {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
}

// ---- Koneksi realtime -----------------------------------------------------------------------------

type Pendengar = (data: unknown) => void;
export type ChatSoket = {
  /** Daftarkan pendengar event server; kembalian = lepas. Event lokal: "sambung" (tersambung/menyambung ulang). */
  on: <T>(event: string, fn: (data: T) => void) => () => void;
  emit: (event: string, data?: unknown, ack?: (r: unknown) => void) => boolean;
};

const EVENT_SERVER = ["chat:siap", "chat:pesan", "chat:tanda", "chat:status", "chat:ketik", "chat:hadir", "chat:video", "chat:inbox", "chat:galat"];

/** Pengendali stabil (satu per komponen): pendengar tetap terdaftar walau koneksi dibuat ulang. */
class PengendaliChat implements ChatSoket {
  private pendengar = new Map<string, Set<Pendengar>>();
  private s: Socket | null = null;
  on = <T,>(ev: string, fn: (data: T) => void) => {
    const set = this.pendengar.get(ev) ?? new Set<Pendengar>();
    set.add(fn as Pendengar);
    this.pendengar.set(ev, set);
    return () => void set.delete(fn as Pendengar);
  };
  emit = (ev: string, data?: unknown, ack?: (r: unknown) => void) => {
    if (!this.s?.connected) return false;
    if (ack) this.s.emit(ev, data, ack);
    else this.s.emit(ev, data);
    return true;
  };
  sebar(ev: string, d: unknown) {
    this.pendengar.get(ev)?.forEach((fn) => fn(d));
  }
  pasang(s: Socket | null) {
    this.s = s;
  }
  milik(s: Socket) {
    return this.s === s;
  }
}

/**
 * Satu koneksi /tele-chat per `kunci` (mis. "dokter" atau "pasien:12"). Token diminta ulang setiap menyambung
 * (callback auth), sehingga token kedaluwarsa diperbarui otomatis.
 */
export function useChatSoket(kunci: string | null, ambilToken: () => Promise<string>) {
  const tokenRef = useRef(ambilToken);
  useEffect(() => {
    tokenRef.current = ambilToken;
  });
  const [tersambung, setTersambung] = useState(false);
  const [ctl] = useState(() => new PengendaliChat());

  useEffect(() => {
    if (!kunci) return;
    const dasar = process.env.NEXT_PUBLIC_SOCKET_URL || "";
    const s = io(`${dasar}/tele-chat`, {
      path: "/socket.io",
      transports: ["polling", "websocket"],
      withCredentials: true,
      forceNew: true,
      reconnectionDelayMax: 8000,
      auth: (cb) => {
        tokenRef.current().then(
          (token) => cb({ token }),
          () => cb({ token: "" }),
        );
      },
    });
    ctl.pasang(s);
    let coba: ReturnType<typeof setTimeout> | null = null;
    const sambungLagi = (ms: number) => {
      if (coba) clearTimeout(coba);
      coba = setTimeout(() => {
        if (ctl.milik(s) && !s.connected) s.connect();
      }, ms);
    };
    s.on("connect", () => {
      setTersambung(true);
      ctl.sebar("sambung", null);
    });
    s.on("disconnect", (alasan) => {
      setTersambung(false);
      // Diputus server (mis. token kedaluwarsa) → Socket.IO tidak menyambung otomatis.
      if (alasan === "io server disconnect") sambungLagi(1500);
    });
    s.on("connect_error", () => {
      setTersambung(false);
      // Ditolak middleware (token kedaluwarsa/tidak sah) → tidak dicoba otomatis; minta token baru sebentar lagi.
      if (!s.active) sambungLagi(5000);
    });
    for (const ev of EVENT_SERVER) s.on(ev, (d: unknown) => ctl.sebar(ev, d));
    return () => {
      if (coba) clearTimeout(coba);
      ctl.pasang(null);
      s.removeAllListeners();
      s.disconnect();
    };
  }, [kunci, ctl]);

  return { soket: ctl as ChatSoket, tersambung };
}

// ---- Gambar & unggah -----------------------------------------------------------------------------

const HEIC = /\.(heic|heif)$/i;

/**
 * Kompres gambar di peramban → JPEG (sisi terpanjang ≤ `maksSisi`), metadata EXIF (termasuk lokasi) terbuang.
 * HEIC/HEIF dikonversi bila peramban dapat membacanya (Safari/iOS); bila tidak → galat yang jelas.
 */
export async function kompresGambar(file: File, { maksSisi = 1600, kualitas = 0.82, maksByte = 4.5 * 1024 * 1024 } = {}): Promise<File> {
  const heic = /image\/hei[cf]/i.test(file.type) || HEIC.test(file.name);
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error(heic ? "Foto HEIC belum dapat dibaca peramban ini. Ubah format kamera ke \"Paling Kompatibel\" (JPG) atau kirim lewat peramban Safari." : "Gambar tidak dapat dibaca");
  }
  const skala = Math.min(1, maksSisi / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * skala));
  const h = Math.max(1, Math.round(bmp.height * skala));
  const kanvas = document.createElement("canvas");
  kanvas.width = w;
  kanvas.height = h;
  const ctx = kanvas.getContext("2d");
  if (!ctx) throw new Error("Peramban tidak mendukung kompresi gambar");
  ctx.fillStyle = "#ffffff"; // PNG transparan → latar putih (JPEG tanpa alfa)
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  let q = kualitas;
  let blob: Blob | null = null;
  for (let i = 0; i < 5; i++) {
    blob = await new Promise<Blob | null>((r) => kanvas.toBlob(r, "image/jpeg", q));
    if (!blob || blob.size <= maksByte) break;
    q -= 0.12;
  }
  if (!blob) throw new Error("Gagal mengompres gambar");
  const nama = `${file.name.replace(/\.[^.]+$/, "") || "foto"}.jpg`;
  return new File([blob], nama, { type: "image/jpeg", lastModified: Date.now() });
}

/** Unggah multipart dengan progres (XHR). Respons mengikuti format API { success, data, error }. */
export function unggahDenganProgres<T>(url: string, form: FormData, onProgres?: (persen: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.withCredentials = true;
    xhr.setRequestHeader("X-Requested-With", "simrs");
    xhr.setRequestHeader("Accept", "application/json");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgres?.(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onerror = () => reject(Object.assign(new Error("Tidak dapat terhubung. Periksa koneksi internet."), { status: 0 }));
    xhr.onload = () => {
      let json: { success?: boolean; data?: T; error?: { message?: string; details?: Record<string, string> } } | null = null;
      try {
        json = JSON.parse(xhr.responseText);
      } catch {
        /* bukan JSON */
      }
      if (xhr.status >= 200 && xhr.status < 300 && json?.success) return resolve(json.data as T);
      const rinci = json?.error?.details ? Object.values(json.error.details)[0] : null;
      reject(Object.assign(new Error(rinci || json?.error?.message || `Gagal mengunggah (${xhr.status})`), { status: xhr.status }));
    };
    xhr.send(form);
  });
}
