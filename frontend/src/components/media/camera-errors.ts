/** Ubah error kamera browser menjadi pesan yang mudah dipahami petugas. */
export function cameraErrorMessage(e: unknown): string {
  if (typeof window !== "undefined" && !window.isSecureContext) {
    return "Kamera hanya bisa dipakai lewat HTTPS atau localhost. Minta admin memasang sertifikat HTTPS.";
  }
  if (typeof navigator !== "undefined" && !navigator.mediaDevices?.getUserMedia) return "Browser ini tidak mendukung akses kamera.";
  const name = (e as { name?: string })?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return "Izin kamera ditolak. Klik ikon gembok di bilah alamat → izinkan Kamera, lalu coba lagi.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "Kamera tidak ditemukan di perangkat ini.";
  if (name === "NotReadableError") return "Kamera sedang dipakai aplikasi lain. Tutup aplikasi tersebut lalu coba lagi.";
  return e instanceof Error ? e.message : "Kamera tidak dapat dibuka.";
}
