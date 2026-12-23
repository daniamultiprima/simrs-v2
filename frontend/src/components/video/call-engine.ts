"use client";

/**
 * MESIN PANGGILAN VIDEO WebRTC (1:1) — dipakai telekonsultasi bawaan (penyedia BAWAAN).
 *
 * - Sinyal lewat Socket.IO namespace `/tele` (backend realtime/tele.js) dengan token bergabung
 *   berumur pendek dari endpoint berotorisasi (bukan cookie) → bekerja untuk petugas & pasien portal.
 * - Media peer-to-peer (DTLS-SRTP) — server tidak menerima/merekam media. STUN/TURN dari server.
 * - Pola "perfect negotiation" (W3C/MDN): DOKTER = impolite (pembuat offer awal, pemilik transceiver),
 *   PASIEN = polite. Tabrakan offer (mis. ICE restart dari dua sisi) diselesaikan otomatis.
 * - Koneksi peer baru dibuat setiap kali lawan (ber)gabung, sehingga keadaan lama tidak tersisa.
 * - ICE restart otomatis saat koneksi gagal/terputus (kredensial TURN segar diminta lebih dulu).
 * - Mikrofon/kamera dimatikan tanpa negosiasi ulang (track.enabled); ganti kamera depan/belakang
 *   memakai replaceTrack. Izin ditolak / tanpa kamera → fallback hanya suara / hanya menerima.
 * Tidak bergantung React: keadaan dibaca lewat subscribe()/getState() (useSyncExternalStore).
 */
import { io, type Socket } from "socket.io-client";

export type PeranTele = "DOKTER" | "PASIEN";
export type IceServer = { urls: string | string[]; username?: string; credential?: string };
export type AksesPanggilan = { token: string; ice_servers: IceServer[] };

export type StatusPanggilan = "menyiapkan" | "menyambung-server" | "menunggu" | "menyambung" | "terhubung" | "tersendat" | "pulih" | "gagal" | "berakhir";
export type Kualitas = "baik" | "sedang" | "buruk";

export type KeadaanPanggilan = {
  status: StatusPanggilan;
  /** Teks status untuk pengguna (Bahasa Indonesia). */
  pesan: string;
  /** Masalah kamera/mikrofon lokal (izin ditolak, tidak ada kamera, dsb.). */
  galatMedia: string | null;
  lokal: MediaStream | null;
  remote: MediaStream | null;
  /** Versi naik setiap track remote bertambah/berubah (agar elemen video memuat ulang). */
  versiRemote: number;
  mic: boolean;
  kamera: boolean;
  adaAudio: boolean;
  adaVideo: boolean;
  speaker: boolean;
  bisaGantiKamera: boolean;
  facing: "user" | "environment";
  peer: { peran: PeranTele; nama: string } | null;
  peerMic: boolean | null;
  peerKamera: boolean | null;
  kualitas: Kualitas | null;
  rttMs: number | null;
  relay: boolean;
  /** Socket sinyal tersambung (media bisa tetap jalan walau sinyal sesaat putus). */
  sinyal: boolean;
  statusSesi: string | null;
  mulaiTerhubung: number | null;
  alasanBerakhir: string | null;
  /** Peramban menahan pemutaran suara otomatis — perlu ketukan pengguna. */
  perluKetuk: boolean;
};

export type OpsiMesin = {
  peran: PeranTele;
  akses: AksesPanggilan;
  /** Minta token/ICE baru (token kedaluwarsa atau ditolak). */
  ambilAksesBaru?: () => Promise<AksesPanggilan>;
  /** Nama lawan bicara yang ditampilkan sebelum ia bergabung. */
  namaLawan?: string;
  statusSesi?: string | null;
};

const NAMA_PERAN: Record<PeranTele, string> = { DOKTER: "Dokter", PASIEN: "Pasien" };
const KENDALA_AUDIO: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
const kendalaVideo = (facing: "user" | "environment"): MediaTrackConstraints => ({ width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 24 }, facingMode: facing });
const MAKS_RESTART = 4;

/** Pesan ramah untuk galat getUserMedia. */
export function pesanGalatMedia(err: unknown): string {
  const nama = (err as { name?: string })?.name ?? "";
  if (nama === "NotAllowedError" || nama === "SecurityError") return "Izin kamera/mikrofon ditolak. Izinkan lewat ikon gembok di bilah alamat peramban, lalu tekan \"Coba kamera lagi\".";
  if (nama === "NotFoundError" || nama === "DevicesNotFoundError") return "Kamera/mikrofon tidak ditemukan di perangkat ini.";
  if (nama === "NotReadableError" || nama === "TrackStartError") return "Kamera/mikrofon sedang dipakai aplikasi lain. Tutup aplikasi tersebut lalu coba lagi.";
  if (nama === "OverconstrainedError") return "Kamera tidak mendukung pengaturan yang diminta.";
  return "Kamera/mikrofon tidak dapat dibuka.";
}

/** setLocalDescription() tanpa argumen (implisit) dengan cadangan untuk peramban lama. */
async function sldOtomatis(pc: RTCPeerConnection) {
  try {
    await pc.setLocalDescription();
  } catch (err) {
    if (!(err instanceof TypeError)) throw err;
    if (pc.signalingState === "have-remote-offer") await pc.setLocalDescription(await pc.createAnswer());
    else await pc.setLocalDescription(await pc.createOffer());
  }
}

type WakeLockLike = { release: () => Promise<void> };

export class MesinPanggilan {
  private st: KeadaanPanggilan;
  private readonly pendengar = new Set<() => void>();
  private readonly opsi: OpsiMesin;
  private akses: AksesPanggilan;
  private socket: Socket | null = null;
  private pc: RTCPeerConnection | null = null;
  private polite: boolean;
  private makingOffer = false;
  private ignoreOffer = false;
  private srdAnswerPending = false;
  private antrian: Promise<void> = Promise.resolve();
  private restart = 0;
  private selesai = false;
  private percobaanToken = 0;
  private tokenHabis = false;
  private timerPulih: ReturnType<typeof setTimeout> | null = null;
  private timerTunggu: ReturnType<typeof setTimeout> | null = null;
  private timerStat: ReturnType<typeof setInterval> | null = null;
  private statLalu = { hilang: 0, terima: 0 };
  private wakeLock: WakeLockLike | null = null;
  private readonly onVisibility = () => {
    if (document.visibilityState === "visible" && !this.selesai) void this.mintaWakeLock();
  };

  constructor(opsi: OpsiMesin) {
    this.opsi = opsi;
    this.akses = opsi.akses;
    this.polite = opsi.peran === "PASIEN";
    this.st = {
      status: "menyiapkan",
      pesan: "Menyiapkan kamera & mikrofon…",
      galatMedia: null,
      lokal: null,
      remote: null,
      versiRemote: 0,
      mic: true,
      kamera: true,
      adaAudio: false,
      adaVideo: false,
      speaker: true,
      bisaGantiKamera: false,
      facing: "user",
      peer: null,
      peerMic: null,
      peerKamera: null,
      kualitas: null,
      rttMs: null,
      relay: false,
      sinyal: false,
      statusSesi: opsi.statusSesi ?? null,
      mulaiTerhubung: null,
      alasanBerakhir: null,
      perluKetuk: false,
    };
  }

  // ---- keadaan ----------------------------------------------------------------------------
  readonly getState = () => this.st;
  readonly subscribe = (fn: () => void) => {
    this.pendengar.add(fn);
    return () => {
      this.pendengar.delete(fn);
    };
  };
  private set(p: Partial<KeadaanPanggilan>) {
    this.st = { ...this.st, ...p };
    for (const fn of this.pendengar) fn();
  }
  get berakhir() {
    return this.selesai;
  }
  private get lawan() {
    return this.st.peer?.nama || this.opsi.namaLawan || NAMA_PERAN[this.opsi.peran === "DOKTER" ? "PASIEN" : "DOKTER"];
  }

  // ---- siklus hidup -----------------------------------------------------------------------
  async mulai() {
    document.addEventListener("visibilitychange", this.onVisibility);
    const lokal = await this.ambilMedia();
    if (this.selesai) {
      lokal?.getTracks().forEach((t) => t.stop());
      return;
    }
    this.pasangLokal(lokal);
    void this.cekBisaGantiKamera();
    void this.mintaWakeLock();
    this.set({ status: "menyambung-server", pesan: "Menyambung ke server…" });
    this.sambungSinyal();
  }

  /** Tutup panggilan (tanpa mengakhiri sesi telekonsultasi). */
  async akhiri(alasan = "Anda menutup panggilan") {
    if (this.selesai) return;
    const s = this.socket;
    if (s?.connected) {
      try {
        await s.timeout(800).emitWithAck("hangup", {});
      } catch {
        /* abaikan — server tetap memberi tahu lawan saat koneksi putus */
      }
    }
    this.bersihkan(alasan);
  }

  private bersihkan(alasan: string) {
    if (this.selesai) return;
    this.selesai = true;
    for (const t of [this.timerPulih, this.timerTunggu]) if (t) clearTimeout(t);
    if (this.timerStat) clearInterval(this.timerStat);
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.tutupPc();
    this.st.lokal?.getTracks().forEach((t) => t.stop());
    const s = this.socket;
    this.socket = null;
    s?.removeAllListeners();
    s?.disconnect();
    void this.wakeLock?.release().catch(() => {});
    this.wakeLock = null;
    this.set({ status: "berakhir", pesan: alasan, alasanBerakhir: alasan, lokal: null, remote: null, sinyal: false, kualitas: null });
  }

  /** Sambung ulang penuh (sinyal + koneksi peer baru di kedua sisi). */
  sambungUlang() {
    if (this.selesai || !this.socket) return;
    this.restart = 0;
    this.tutupPc();
    this.set({ status: "menyambung-server", pesan: "Menyambung ulang…", remote: null });
    this.socket.disconnect();
    this.socket.connect();
  }

  // ---- media lokal ------------------------------------------------------------------------
  private async ambilMedia(): Promise<MediaStream | null> {
    const md = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    if (!md?.getUserMedia) {
      this.set({ galatMedia: "Peramban ini tidak mendukung kamera/mikrofon (pastikan alamat memakai HTTPS). Anda tetap dapat melihat & mendengar lawan bicara." });
      return null;
    }
    try {
      return await md.getUserMedia({ audio: KENDALA_AUDIO, video: kendalaVideo(this.st.facing) });
    } catch (e1) {
      try {
        const s = await md.getUserMedia({ audio: KENDALA_AUDIO });
        this.set({ galatMedia: `${pesanGalatMedia(e1)} Panggilan berjalan dengan suara saja.` });
        return s;
      } catch (e2) {
        try {
          const s = await md.getUserMedia({ video: kendalaVideo(this.st.facing) });
          this.set({ galatMedia: `${pesanGalatMedia(e2)} Mikrofon tidak aktif — lawan bicara tidak mendengar Anda.` });
          return s;
        } catch {
          this.set({ galatMedia: `${pesanGalatMedia(e1)} Anda tetap dapat melihat & mendengar lawan bicara.` });
          return null;
        }
      }
    }
  }

  private pasangLokal(lokal: MediaStream | null) {
    const a = lokal?.getAudioTracks()[0];
    const v = lokal?.getVideoTracks()[0];
    if (a) a.enabled = this.st.mic;
    if (v) v.enabled = this.st.kamera;
    this.set({ lokal, adaAudio: Boolean(a), adaVideo: Boolean(v) });
  }

  /** Coba buka kamera/mikrofon lagi (setelah izin diberikan). */
  async cobaMediaLagi() {
    if (this.selesai) return;
    this.set({ galatMedia: null });
    const baru = await this.ambilMedia();
    if (!baru || this.selesai) {
      baru?.getTracks().forEach((t) => t.stop());
      return;
    }
    this.st.lokal?.getTracks().forEach((t) => t.stop());
    this.pasangLokal(baru);
    void this.cekBisaGantiKamera();
    if (this.pc) await this.pasangTrack(this.pc, true);
    this.kirimState();
  }

  private async cekBisaGantiKamera() {
    try {
      const daftar = await navigator.mediaDevices.enumerateDevices();
      this.set({ bisaGantiKamera: daftar.filter((d) => d.kind === "videoinput").length > 1 });
    } catch {
      /* abaikan */
    }
  }

  toggleMic() {
    const t = this.st.lokal?.getAudioTracks()[0];
    const mic = !this.st.mic;
    if (t) t.enabled = mic;
    this.set({ mic });
    this.kirimState();
  }

  toggleKamera() {
    const t = this.st.lokal?.getVideoTracks()[0];
    const kamera = !this.st.kamera;
    if (t) t.enabled = kamera;
    this.set({ kamera });
    this.kirimState();
  }

  toggleSpeaker() {
    this.set({ speaker: !this.st.speaker });
  }

  setPerluKetuk(v: boolean) {
    if (this.st.perluKetuk !== v) this.set({ perluKetuk: v });
  }

  /** Ganti kamera depan ↔ belakang (ponsel). Track lama dihentikan dulu — banyak ponsel Android tidak bisa membuka dua kamera. */
  async gantiKamera() {
    const lokal = this.st.lokal;
    const lama = lokal?.getVideoTracks()[0];
    if (!lokal || !lama) return;
    const facing: "user" | "environment" = this.st.facing === "user" ? "environment" : "user";
    lama.stop();
    let baru: MediaStreamTrack | undefined;
    try {
      baru = (await navigator.mediaDevices.getUserMedia({ video: { ...kendalaVideo(facing), facingMode: { exact: facing } } })).getVideoTracks()[0];
    } catch {
      try {
        // Cadangan: pilih perangkat video lain berdasarkan deviceId.
        const id = lama.getSettings().deviceId;
        const lain = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput" && d.deviceId !== id);
        if (lain[0]) baru = (await navigator.mediaDevices.getUserMedia({ video: { ...kendalaVideo(facing), facingMode: undefined, deviceId: { exact: lain[0].deviceId } } })).getVideoTracks()[0];
      } catch {
        baru = undefined;
      }
    }
    let facingAkhir: "user" | "environment" = facing;
    if (!baru) {
      // Kembalikan kamera semula.
      facingAkhir = this.st.facing;
      try {
        baru = (await navigator.mediaDevices.getUserMedia({ video: kendalaVideo(facingAkhir) })).getVideoTracks()[0];
      } catch {
        this.set({ galatMedia: "Kamera tidak dapat dibuka ulang." });
      }
      if (!baru) return;
    }
    baru.enabled = this.st.kamera;
    if (this.selesai) {
      baru.stop();
      return;
    }
    lokal.removeTrack(lama);
    lokal.addTrack(baru);
    for (const tr of this.pc?.getTransceivers() ?? []) {
      if (tr.receiver.track?.kind === "video" && tr.direction !== "stopped") await tr.sender.replaceTrack(baru).catch(() => {});
    }
    // Stream yang sama dengan track baru → objek baru agar elemen video memuat ulang.
    this.set({ lokal: new MediaStream(lokal.getTracks()), facing: facingAkhir });
  }

  // ---- sinyal ---------------------------------------------------------------------------------
  private sambungSinyal() {
    const dasar = process.env.NEXT_PUBLIC_SOCKET_URL || "";
    const s = io(`${dasar}/tele`, {
      path: "/socket.io",
      transports: ["polling", "websocket"],
      withCredentials: true,
      forceNew: true,
      reconnectionDelayMax: 5000,
      auth: (cb) => cb({ token: this.akses.token }),
    });
    this.socket = s;

    s.on("connect", () => {
      this.percobaanToken = 0;
      this.tokenHabis = false;
      this.set({ sinyal: true });
    });
    s.on("connect_error", (e: Error) => {
      if (this.selesai) return;
      const err = e as Error & { data?: { kode?: string; pesan?: string } };
      const kode = err.data?.kode ?? err.message;
      if (kode === "SESI_TIDAK_AKTIF") return this.bersihkan(err.data?.pesan ?? "Sesi telekonsultasi sudah tidak aktif");
      if (kode === "TOKEN_KEDALUWARSA" || kode === "TOKEN_TIDAK_SAH" || kode === "TOKEN_KOSONG") return void this.perbaruiAkses();
      // Gangguan jaringan/server: Socket.IO mencoba ulang otomatis.
      if (this.st.status !== "terhubung") this.set({ sinyal: false, status: "menyambung-server", pesan: "Menyambung ke server… periksa koneksi internet" });
      else this.set({ sinyal: false });
    });
    s.on("disconnect", (alasan) => {
      if (this.selesai) return;
      this.set({ sinyal: false });
      // Diputus server: Socket.IO tidak menyambung otomatis. Hanya token kedaluwarsa yang disambung ulang
      // (token baru); alasan lain (sesi ditutup, dipindah ke tab lain, pelanggaran batas) = panggilan berakhir —
      // mencegah dua tab saling merebut ruang tanpa henti.
      if (alasan === "io server disconnect") {
        if (this.tokenHabis) void this.perbaruiAkses();
        else this.bersihkan("Panggilan diputus server — gabung kembali dari halaman telekonsultasi");
      }
    });

    s.on("tele:siap", (d: { status: string; peers: { peran: PeranTele; nama: string }[] }) => {
      this.set({ statusSesi: d.status });
      const peer = d.peers.find((p) => p.peran !== this.opsi.peran) ?? null;
      if (peer) {
        this.set({ peer });
        this.buatPc();
      } else {
        this.tutupPc();
        this.set({ peer: null, remote: null, status: "menunggu", pesan: `Menunggu ${this.lawan} bergabung…` });
      }
      this.kirimState();
    });
    s.on("tele:peer-joined", (p: { peran: PeranTele; nama: string }) => {
      if (this.timerTunggu) clearTimeout(this.timerTunggu);
      this.set({ peer: p, peerMic: null, peerKamera: null });
      this.buatPc();
      this.kirimState();
    });
    s.on("tele:peer-left", (d: { alasan: string }) => {
      if (this.timerTunggu) clearTimeout(this.timerTunggu);
      const nama = this.lawan;
      const keMenunggu = (pesan: string) => {
        this.tutupPc();
        this.set({ remote: null, status: "menunggu", pesan, kualitas: null, peerMic: null, peerKamera: null });
      };
      if (d.alasan === "hangup" || this.st.status !== "terhubung") return keMenunggu(d.alasan === "hangup" ? `${nama} keluar dari panggilan. Menunggu bergabung kembali…` : `Menunggu ${nama} tersambung kembali…`);
      // Sinyal lawan putus sesaat — media P2P mungkin masih jalan; beri waktu untuk kembali.
      this.set({ pesan: `Sinyal ${nama} terputus, menunggu…` });
      this.timerTunggu = setTimeout(() => keMenunggu(`${nama} terputus. Menunggu bergabung kembali…`), 20_000);
    });
    s.on("tele:status", (d: { status: string }) => this.set({ statusSesi: d.status }));
    s.on("tele:berakhir", (d: { status: string }) => {
      this.set({ statusSesi: d.status });
      this.bersihkan(d.status === "SELESAI" ? "Sesi telekonsultasi telah diselesaikan" : d.status === "BATAL" ? "Sesi telekonsultasi dibatalkan" : "Sesi telekonsultasi ditutup");
    });
    s.on("tele:diganti", () => this.bersihkan("Panggilan dilanjutkan di tab/perangkat lain"));
    s.on("tele:galat", (d: { kode: string }) => {
      if (d.kode === "TOKEN_KEDALUWARSA") this.tokenHabis = true;
      if (d.kode === "BATAS_LAJU") console.warn("[tele] pesan sinyal dibatasi server");
    });

    s.on("offer", (d: RTCSessionDescriptionInit) => this.antre(() => this.terimaDeskripsi(d)));
    s.on("answer", (d: RTCSessionDescriptionInit) => this.antre(() => this.terimaDeskripsi(d)));
    s.on("ice", (d: RTCIceCandidateInit | null) => this.antre(() => this.terimaKandidat(d)));
    s.on("state", (d: { mic?: boolean; kamera?: boolean }) => this.set({ peerMic: d.mic ?? this.st.peerMic, peerKamera: d.kamera ?? this.st.peerKamera }));
  }

  private async perbaruiAkses() {
    if (this.selesai || !this.socket) return;
    if (!this.opsi.ambilAksesBaru || this.percobaanToken >= 3) return this.bersihkan("Akses panggilan berakhir — gabung kembali dari halaman telekonsultasi");
    this.percobaanToken += 1;
    try {
      this.akses = await this.opsi.ambilAksesBaru();
    } catch (err) {
      return this.bersihkan(err instanceof Error && err.message ? err.message : "Tidak dapat memperbarui akses panggilan");
    }
    if (!this.selesai && this.socket && !this.socket.connected) this.socket.connect();
  }

  private kirim(ev: string, data: unknown) {
    this.socket?.emit(ev, data);
  }

  private kirimState() {
    if (this.socket?.connected) this.kirim("state", { mic: this.st.adaAudio && this.st.mic, kamera: this.st.adaVideo && this.st.kamera, audioSaja: !this.st.adaVideo });
  }

  private antre(fn: () => Promise<void>) {
    this.antrian = this.antrian.then(fn).catch((err) => console.warn("[tele] sinyal", err));
  }

  // ---- RTCPeerConnection ----------------------------------------------------------------------
  private tutupPc() {
    const pc = this.pc;
    this.pc = null;
    if (this.timerPulih) clearTimeout(this.timerPulih);
    if (this.timerStat) clearInterval(this.timerStat);
    this.timerStat = null;
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onnegotiationneeded = null;
      pc.onconnectionstatechange = null;
      pc.oniceconnectionstatechange = null;
      pc.close();
    }
  }

  private buatPc() {
    if (this.selesai) return;
    this.tutupPc();
    const pc = new RTCPeerConnection({ iceServers: this.akses.ice_servers as RTCIceServer[], bundlePolicy: "max-bundle" });
    this.pc = pc;
    this.makingOffer = false;
    this.ignoreOffer = false;
    this.srdAnswerPending = false;
    this.restart = 0;
    this.statLalu = { hilang: 0, terima: 0 };
    const remote = new MediaStream();
    this.set({ remote, versiRemote: this.st.versiRemote + 1, status: "menyambung", pesan: `Menyambungkan video dengan ${this.lawan}…`, relay: false, kualitas: null, rttMs: null });

    pc.ontrack = ({ track }) => {
      if (pc !== this.pc) return;
      for (const lama of remote.getTracks()) if (lama.kind === track.kind && lama.id !== track.id) remote.removeTrack(lama);
      if (!remote.getTrackById(track.id)) remote.addTrack(track);
      const segarkan = () => this.set({ versiRemote: this.st.versiRemote + 1 });
      track.onunmute = segarkan;
      track.onmute = segarkan;
      track.onended = segarkan;
      segarkan();
    };
    pc.onicecandidate = ({ candidate }) => {
      if (pc === this.pc) this.kirim("ice", candidate ? candidate.toJSON() : null);
    };
    pc.onnegotiationneeded = async () => {
      if (pc !== this.pc) return;
      try {
        this.makingOffer = true;
        await sldOtomatis(pc);
        const d = pc.localDescription;
        if (d && pc === this.pc) this.kirim(d.type, { type: d.type, sdp: d.sdp });
      } catch (err) {
        console.warn("[tele] negosiasi", err);
      } finally {
        this.makingOffer = false;
      }
    };
    const cek = () => this.periksaKoneksi(pc);
    pc.onconnectionstatechange = cek;
    pc.oniceconnectionstatechange = cek;

    // DOKTER (impolite) memiliki transceiver audio+video sejak awal → offer awal. PASIEN memasang
    // track-nya ke transceiver hasil offer dokter (pasangTrack) sebelum membuat answer.
    if (!this.polite) {
      const lokal = this.st.lokal;
      const a = lokal?.getAudioTracks()[0];
      const v = lokal?.getVideoTracks()[0];
      pc.addTransceiver(a ?? "audio", { direction: "sendrecv", streams: lokal ? [lokal] : [] });
      pc.addTransceiver(v ?? "video", { direction: "sendrecv", streams: lokal ? [lokal] : [] });
    }
  }

  /** Pasang track lokal ke transceiver yang belum membawa track (sisi polite, atau setelah izin kamera diberikan). */
  private async pasangTrack(pc: RTCPeerConnection, paksa = false) {
    const lokal = this.st.lokal;
    for (const tr of pc.getTransceivers()) {
      if (tr.direction === "stopped") continue;
      const kind = tr.receiver.track?.kind;
      const track = kind === "audio" ? lokal?.getAudioTracks()[0] : kind === "video" ? lokal?.getVideoTracks()[0] : undefined;
      if (track && (paksa || !tr.sender.track)) {
        await tr.sender.replaceTrack(track).catch(() => {});
        if (lokal) (tr.sender as RTCRtpSender & { setStreams?: (...s: MediaStream[]) => void }).setStreams?.(lokal);
      }
      if (this.polite || paksa) {
        const arah: RTCRtpTransceiverDirection = track || !this.polite ? "sendrecv" : "recvonly";
        if (tr.direction !== arah) tr.direction = arah; // dapat memicu negosiasi ulang (ditangani perfect negotiation)
      }
    }
  }

  private async terimaDeskripsi(d: RTCSessionDescriptionInit) {
    if (this.selesai) return;
    if (!this.pc) this.buatPc();
    const pc = this.pc;
    if (!pc) return;
    const siapTerimaOffer = !this.makingOffer && (pc.signalingState === "stable" || this.srdAnswerPending);
    const tabrakan = d.type === "offer" && !siapTerimaOffer;
    this.ignoreOffer = !this.polite && tabrakan;
    if (this.ignoreOffer) return;
    this.srdAnswerPending = d.type === "answer";
    await pc.setRemoteDescription(d);
    this.srdAnswerPending = false;
    if (d.type === "offer") {
      await this.pasangTrack(pc);
      await sldOtomatis(pc);
      const lokal = pc.localDescription;
      if (lokal && pc === this.pc) this.kirim(lokal.type, { type: lokal.type, sdp: lokal.sdp });
    }
  }

  private async terimaKandidat(c: RTCIceCandidateInit | null) {
    const pc = this.pc;
    if (!pc || this.selesai) return;
    try {
      await pc.addIceCandidate(c ?? undefined);
    } catch (err) {
      if (!this.ignoreOffer) console.warn("[tele] kandidat ICE", err);
    }
  }

  private periksaKoneksi(pc: RTCPeerConnection) {
    if (pc !== this.pc || this.selesai) return;
    const ice = pc.iceConnectionState;
    const s = pc.connectionState ?? (ice === "completed" ? "connected" : ice);
    if (s === "connected" || ice === "connected" || ice === "completed") {
      if (this.timerPulih) clearTimeout(this.timerPulih);
      this.restart = 0;
      this.set({ status: "terhubung", pesan: "Terhubung", mulaiTerhubung: this.st.mulaiTerhubung ?? Date.now() });
      if (!this.timerStat) {
        this.timerStat = setInterval(() => void this.ukurKualitas(), 3000);
        void this.ukurKualitas();
      }
    } else if (s === "disconnected") {
      this.set({ status: "tersendat", pesan: "Koneksi tersendat, mencoba memulihkan…" });
      if (this.timerPulih) clearTimeout(this.timerPulih);
      this.timerPulih = setTimeout(() => void this.mulaiUlangIce(pc), 4000);
    } else if (s === "failed") {
      void this.mulaiUlangIce(pc);
    }
  }

  private async mulaiUlangIce(pc: RTCPeerConnection) {
    if (pc !== this.pc || this.selesai) return;
    if (pc.connectionState === "connected") return;
    if (this.restart >= MAKS_RESTART) {
      this.set({
        status: "gagal",
        pesan: "Video tidak dapat tersambung. Jaringan mungkin memblokir panggilan langsung (perlu server TURN). Coba Wi-Fi/jaringan lain lalu tekan \"Sambung ulang\".",
      });
      return;
    }
    this.restart += 1;
    this.set({ status: "pulih", pesan: `Memulihkan koneksi (percobaan ${this.restart}/${MAKS_RESTART})…` });
    // Kredensial TURN segar sebelum ICE restart (kredensial lama bisa kedaluwarsa).
    try {
      const r = (await this.socket?.timeout(5000).emitWithAck("tele:ice-servers")) as { ok: boolean; iceServers?: IceServer[] } | undefined;
      if (r?.ok && r.iceServers?.length && pc === this.pc) {
        this.akses = { ...this.akses, ice_servers: r.iceServers };
        pc.setConfiguration({ ...pc.getConfiguration(), iceServers: r.iceServers as RTCIceServer[] });
      }
    } catch {
      /* pakai server ICE lama */
    }
    if (pc !== this.pc) return;
    if (typeof pc.restartIce === "function") pc.restartIce();
    else if (!this.polite) {
      try {
        this.makingOffer = true;
        await pc.setLocalDescription(await pc.createOffer({ iceRestart: true }));
        const d = pc.localDescription;
        if (d) this.kirim(d.type, { type: d.type, sdp: d.sdp });
      } finally {
        this.makingOffer = false;
      }
    }
    if (this.timerPulih) clearTimeout(this.timerPulih);
    this.timerPulih = setTimeout(() => {
      if (pc === this.pc && pc.connectionState !== "connected") void this.mulaiUlangIce(pc);
    }, 12_000);
  }

  private async ukurKualitas() {
    const pc = this.pc;
    if (!pc || this.selesai) return;
    try {
      const stats = await pc.getStats();
      let pasanganId: string | null = null;
      const pasangan = new Map<string, RTCIceCandidatePairStats & { selected?: boolean }>();
      const kandidat = new Map<string, { candidateType?: string }>();
      let hilang = 0;
      let terima = 0;
      stats.forEach((r) => {
        if (r.type === "transport" && r.selectedCandidatePairId) pasanganId = r.selectedCandidatePairId;
        if (r.type === "candidate-pair") pasangan.set(r.id, r);
        if (r.type === "local-candidate") kandidat.set(r.id, r);
        if (r.type === "inbound-rtp" && !r.isRemote) {
          hilang += Number(r.packetsLost ?? 0);
          terima += Number(r.packetsReceived ?? 0);
        }
      });
      let p = pasanganId ? pasangan.get(pasanganId) : undefined;
      if (!p) p = [...pasangan.values()].find((x) => x.selected) ?? [...pasangan.values()].find((x) => x.nominated && x.state === "succeeded");
      const rtt = p?.currentRoundTripTime != null ? Math.round(p.currentRoundTripTime * 1000) : null;
      const relay = Boolean(p && kandidat.get(p.localCandidateId)?.candidateType === "relay");
      const dHilang = Math.max(0, hilang - this.statLalu.hilang);
      const dTerima = Math.max(0, terima - this.statLalu.terima);
      this.statLalu = { hilang, terima };
      const persen = dHilang + dTerima > 0 ? (dHilang / (dHilang + dTerima)) * 100 : 0;
      const kualitas: Kualitas = (rtt ?? 0) <= 300 && persen < 2 ? "baik" : (rtt ?? 0) <= 600 && persen < 8 ? "sedang" : "buruk";
      if (pc === this.pc) this.set({ rttMs: rtt, relay, kualitas });
    } catch {
      /* statistik tidak tersedia */
    }
  }

  private async mintaWakeLock() {
    const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<WakeLockLike> } };
    if (!nav.wakeLock || document.visibilityState !== "visible" || this.wakeLock) return;
    try {
      this.wakeLock = await nav.wakeLock.request("screen");
      (this.wakeLock as WakeLockLike & { addEventListener?: (e: string, f: () => void) => void }).addEventListener?.("release", () => {
        this.wakeLock = null;
      });
    } catch {
      /* layar tetap boleh redup */
    }
  }
}

export const TEKS_KUALITAS: Record<Kualitas, string> = { baik: "Sinyal baik", sedang: "Sinyal sedang", buruk: "Sinyal lemah" };
