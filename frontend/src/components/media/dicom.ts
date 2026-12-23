/**
 * Pembaca DICOM sederhana (dicom-parser, MIT) — untuk melihat citra radiologi
 * langsung di web tanpa software PACS.
 *
 * Didukung: transfer syntax tidak terkompresi little-endian
 *   1.2.840.10008.1.2   (Implicit VR LE)
 *   1.2.840.10008.1.2.1 (Explicit VR LE)
 * dengan citra MONOCHROME1/2 8/16 bit dan RGB 8 bit, single/multi-frame.
 * Format terkompresi (JPEG, JPEG2000, RLE) → pesan agar dibuka di viewer PACS.
 */
const UNCOMPRESSED = new Set(["1.2.840.10008.1.2", "1.2.840.10008.1.2.1"]);

export type DicomImage = {
  rows: number;
  cols: number;
  frames: number;
  samples: number;
  bits: number;
  signed: boolean;
  photometric: string;
  planar: number;
  slope: number;
  intercept: number;
  windowCenter: number;
  windowWidth: number;
  tags: { pasien: string; modalitas: string; tanggal: string; bagian: string; deskripsi: string; institusi: string };
  /** Ambil nilai piksel mentah (sudah di-rescale untuk monochrome) satu frame. */
  frame: (index: number) => Float32Array | Uint8Array;
};

/** Samarkan nama pasien: "BUDI^SANTOSO" → "B*** S***" (privasi saat layar dilihat orang lain). */
function maskName(raw: string) {
  return raw
    .split(/[\^ ]+/)
    .filter(Boolean)
    .map((p) => `${p[0]}***`)
    .join(" ");
}

function fmtDate(d: string) {
  return /^\d{8}$/.test(d) ? `${d.slice(6, 8)}-${d.slice(4, 6)}-${d.slice(0, 4)}` : d;
}

export async function parseDicomFile(buffer: ArrayBuffer): Promise<DicomImage> {
  // Paket UMD: tergantung bundler, isinya ada di `default` atau langsung di namespace.
  const mod = await import("dicom-parser");
  const dicomParser = (mod as unknown as { default?: typeof mod }).default ?? mod;
  const bytes = new Uint8Array(buffer);
  const ds = dicomParser.parseDicom(bytes);

  const ts = ds.string("x00020010") ?? "1.2.840.10008.1.2";
  if (!UNCOMPRESSED.has(ts.trim())) {
    throw new Error("Format DICOM terkompresi belum didukung di browser. Unduh file untuk dibuka di viewer PACS.");
  }
  const rows = ds.uint16("x00280010") ?? 0;
  const cols = ds.uint16("x00280011") ?? 0;
  const bits = ds.uint16("x00280100") ?? 16;
  const samples = ds.uint16("x00280002") ?? 1;
  const signed = (ds.uint16("x00280103") ?? 0) === 1;
  const photometric = (ds.string("x00280004") ?? "MONOCHROME2").trim();
  const planar = ds.uint16("x00280006") ?? 0;
  const frames = Number.parseInt(ds.string("x00280008") ?? "1", 10) || 1;
  const slope = Number.parseFloat(ds.string("x00281053") ?? "1") || 1;
  const intercept = Number.parseFloat(ds.string("x00281052") ?? "0") || 0;
  const pixel = ds.elements.x7fe00010;
  if (!rows || !cols || !pixel) throw new Error("File DICOM tidak memiliki data gambar");
  if (bits !== 8 && bits !== 16) throw new Error(`Kedalaman bit ${bits} belum didukung`);
  if (samples === 3 && bits !== 8) throw new Error("RGB non-8-bit belum didukung");

  const frameBytes = rows * cols * samples * (bits / 8);
  const frame = (index: number) => {
    const start = pixel.dataOffset + Math.max(0, Math.min(frames - 1, index)) * frameBytes;
    const slice = buffer.slice(start, start + frameBytes); // salin → aman dari masalah alignment
    if (samples === 3) return new Uint8Array(slice);
    const raw = bits === 8 ? new Uint8Array(slice) : signed ? new Int16Array(slice) : new Uint16Array(slice);
    const out = new Float32Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw[i] * slope + intercept;
    return out;
  };

  // Window center/width: ambil nilai pertama dari tag; jika tidak ada, hitung dari min–max frame 0.
  let wc = Number.parseFloat((ds.string("x00281050") ?? "").split("\\")[0]);
  let ww = Number.parseFloat((ds.string("x00281051") ?? "").split("\\")[0]);
  if (samples === 1 && (!Number.isFinite(wc) || !Number.isFinite(ww) || ww <= 0)) {
    const f = frame(0) as Float32Array;
    let min = Infinity;
    let max = -Infinity;
    // Sampel ±100 ribu piksel (cukup akurat & tetap cepat untuk citra besar).
    const step = Math.max(1, Math.floor(f.length / 100_000));
    for (let i = 0; i < f.length; i += step) {
      if (f[i] < min) min = f[i];
      if (f[i] > max) max = f[i];
    }
    wc = (min + max) / 2;
    ww = Math.max(1, max - min);
  }

  return {
    rows,
    cols,
    frames,
    samples,
    bits,
    signed,
    photometric,
    planar,
    slope,
    intercept,
    windowCenter: Number.isFinite(wc) ? wc : 128,
    windowWidth: Number.isFinite(ww) && ww > 0 ? ww : 256,
    tags: {
      pasien: maskName(ds.string("x00100010") ?? ""),
      modalitas: ds.string("x00080060") ?? "-",
      tanggal: fmtDate(ds.string("x00080020") ?? ""),
      bagian: ds.string("x00180015") ?? "-",
      deskripsi: ds.string("x00081030") ?? ds.string("x0008103e") ?? "",
      institusi: ds.string("x00080080") ?? "",
    },
    frame,
  };
}

/** Gambar frame ke ImageData dengan window/level. */
export function renderDicomFrame(img: DicomImage, index: number, wc: number, ww: number): ImageData {
  const { rows, cols } = img;
  const out = new ImageData(cols, rows);
  const px = out.data;
  const data = img.frame(index);
  if (img.samples === 3) {
    const n = rows * cols;
    for (let i = 0; i < n; i++) {
      const [r, g, b] = img.planar === 1 ? [data[i], data[i + n], data[i + 2 * n]] : [data[i * 3], data[i * 3 + 1], data[i * 3 + 2]];
      px[i * 4] = r;
      px[i * 4 + 1] = g;
      px[i * 4 + 2] = b;
      px[i * 4 + 3] = 255;
    }
    return out;
  }
  const lower = wc - ww / 2;
  const invert = img.photometric === "MONOCHROME1";
  for (let i = 0; i < data.length; i++) {
    let v = ((data[i] - lower) / ww) * 255;
    v = v < 0 ? 0 : v > 255 ? 255 : v;
    if (invert) v = 255 - v;
    px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v;
    px[i * 4 + 3] = 255;
  }
  return out;
}
