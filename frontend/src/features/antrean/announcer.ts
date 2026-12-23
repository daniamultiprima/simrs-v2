/**
 * PENGUMUMAN SUARA ANTREAN (Web Speech API + nada "ding-dong").
 *
 * Menggantikan rekaman audio per angka di v1 (folder data/audio). Browser
 * membacakan kalimat dalam Bahasa Indonesia, mis:
 *   "Nomor antrean, A, nol, nol, tujuh. Silakan menuju Loket 2."
 *
 * Pengumuman diantrikan (tidak saling tumpang tindih). Catatan: browser
 * mewajibkan interaksi pengguna (klik) sekali sebelum suara boleh diputar.
 */

const DIGIT: Record<string, string> = { "0": "nol", "1": "satu", "2": "dua", "3": "tiga", "4": "empat", "5": "lima", "6": "enam", "7": "tujuh", "8": "delapan", "9": "sembilan" };

/** "A-007" → "A, nol, nol, tujuh" */
export function ejaKode(kode: string) {
  return kode
    .replace(/-/g, "")
    .split("")
    .map((c) => DIGIT[c] ?? c)
    .join(", ");
}

let audioCtx: AudioContext | null = null;

/** Nada "ding-dong" sederhana via WebAudio (tanpa file audio). */
function chime(): Promise<void> {
  return new Promise((resolve) => {
    try {
      audioCtx ??= new AudioContext();
      const ctx = audioCtx;
      const notes = [880, 660];
      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        const t = ctx.currentTime + i * 0.45;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.35, t + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.8);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.85);
      });
      setTimeout(resolve, 1300);
    } catch {
      resolve();
    }
  });
}

function speak(text: string): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "id-ID";
    u.rate = 0.9;
    const voice = window.speechSynthesis.getVoices().find((v) => v.lang?.toLowerCase().startsWith("id"));
    if (voice) u.voice = voice;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    // Pengaman: jika event onend tidak pernah datang (bug sebagian browser).
    setTimeout(resolve, 12_000);
    window.speechSynthesis.speak(u);
  });
}

const queue: string[] = [];
let running = false;

async function run() {
  if (running) return;
  running = true;
  while (queue.length) {
    const text = queue.shift()!;
    await chime();
    await speak(text);
    await new Promise((r) => setTimeout(r, 400));
  }
  running = false;
}

/** Tambahkan pengumuman ke antrean suara. */
export function umumkan({ kode, tujuan }: { kode: string; tujuan: string }) {
  queue.push(`Nomor antrean, ${ejaKode(kode)}. Silakan menuju ${tujuan}.`);
  void run();
}

/** Panggil saat pengguna pertama kali klik, agar audio & suara diizinkan browser. */
export function aktifkanSuara() {
  try {
    audioCtx ??= new AudioContext();
    void audioCtx.resume();
    window.speechSynthesis?.getVoices();
  } catch {
    /* abaikan */
  }
}
