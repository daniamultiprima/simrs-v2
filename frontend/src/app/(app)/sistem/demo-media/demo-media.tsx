"use client";

/**
 * HALAMAN UJI KOMPONEN MEDIA (khusus Super Admin) — /sistem/demo-media
 * Untuk mencoba semua teknologi media sekaligus: viewer gambar/PDF/DICOM,
 * kamera, pemindai QR, QR code, tanda tangan, dropzone, editor teks, ekspor Excel.
 * Contoh berkas dibuat langsung di browser (tidak perlu unggah apa pun).
 */
import { useEffect, useState } from "react";
import { Camera, FileSpreadsheet, Images, ScanQrCode } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/feedback";
import { MediaViewer } from "@/components/media/media-viewer";
import { PdfViewer } from "@/components/media/pdf-viewer";
import { SignaturePad } from "@/components/media/signature-pad";
import { CameraCapture } from "@/components/media/camera-capture";
import { QrScanner } from "@/components/media/qr-scanner";
import { QrCode } from "@/components/media/qr-code";
import { FileDropzone } from "@/components/media/file-dropzone";
import { RichTextEditor, RichTextView } from "@/components/media/rich-text";
import type { MediaFile } from "@/components/media/types";
import { exportExcel } from "@/lib/export-excel";
import { angka } from "@/lib/format";

/** Gambar uji (pola rontgen tiruan) dari kanvas. */
async function makeImage(label: string, hue: number): Promise<string> {
  const c = document.createElement("canvas");
  c.width = 1200;
  c.height = 900;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(600, 450, 50, 600, 450, 600);
  grad.addColorStop(0, `hsl(${hue} 20% 85%)`);
  grad.addColorStop(1, `hsl(${hue} 30% 10%)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, 1200, 900);
  g.strokeStyle = "rgba(255,255,255,.5)";
  for (let i = 0; i < 12; i++) {
    g.beginPath();
    g.ellipse(600, 450, 60 + i * 40, 30 + i * 28, 0, 0, Math.PI * 2);
    g.stroke();
  }
  g.fillStyle = "#fff";
  g.font = "bold 64px sans-serif";
  g.fillText(label, 60, 120);
  g.font = "28px sans-serif";
  g.fillText("R ← kiri | kanan → L (uji balik gambar)", 60, 840);
  const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), "image/png"));
  return URL.createObjectURL(blob);
}

/** PDF 3 halaman minimal (offset xref dihitung) untuk menguji pdf.js. */
function makePdf(): string {
  const objs: string[] = [];
  const pages = [1, 2, 3];
  objs.push("<< /Type /Catalog /Pages 2 0 R >>");
  objs.push(`<< /Type /Pages /Kids [${pages.map((p) => `${2 + p * 2 - 1} 0 R`).join(" ")}] /Count ${pages.length} >>`);
  for (const p of pages) {
    const text = `BT /F1 28 Tf 72 720 Td (SIMRS - Halaman ${p} dari 3) Tj 0 -40 Td /F1 14 Tf (Hasil pemeriksaan laboratorium: Hemoglobin 13.5 g/dL normal) Tj 0 -24 Td (Cari kata "Hemoglobin" untuk menguji pencarian.) Tj ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${2 + p * 2} 0 R /Resources << /Font << /F1 ${2 + pages.length * 2 + 1} 0 R >> >> >>`);
    objs.push(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  }
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return URL.createObjectURL(new Blob([out], { type: "application/pdf" }));
}

/** DICOM sintetis 256×256 16-bit (Explicit VR LE) — gradien + lingkaran. */
function makeDicom(): string {
  const W = 256;
  const parts: Uint8Array[] = [];
  const enc = new TextEncoder();
  const el = (g: number, e: number, vr: string, val: Uint8Array) => {
    const long = ["OB", "OW", "UN"].includes(vr);
    const head = new DataView(new ArrayBuffer(long ? 12 : 8));
    head.setUint16(0, g, true);
    head.setUint16(2, e, true);
    head.setUint8(4, vr.charCodeAt(0));
    head.setUint8(5, vr.charCodeAt(1));
    if (long) head.setUint32(8, val.length, true);
    else head.setUint16(6, val.length, true);
    parts.push(new Uint8Array(head.buffer), val);
  };
  const str = (s: string) => enc.encode(s.length % 2 ? `${s} ` : s);
  const us = (n: number) => new Uint8Array(new Uint16Array([n]).buffer);
  parts.push(new Uint8Array(128), enc.encode("DICM"));
  el(0x0002, 0x0010, "UI", enc.encode("1.2.840.10008.1.2.1\0"));
  el(0x0008, 0x0020, "DA", str("20261104"));
  el(0x0008, 0x0060, "CS", str("CR"));
  el(0x0010, 0x0010, "PN", str("UJI^PASIEN"));
  el(0x0018, 0x0015, "CS", str("CHEST"));
  el(0x0028, 0x0002, "US", us(1));
  el(0x0028, 0x0004, "CS", str("MONOCHROME2"));
  el(0x0028, 0x0010, "US", us(W));
  el(0x0028, 0x0011, "US", us(W));
  el(0x0028, 0x0100, "US", us(16));
  el(0x0028, 0x0103, "US", us(0));
  el(0x0028, 0x1050, "DS", str("1024"));
  el(0x0028, 0x1051, "DS", str("2048"));
  const px = new Uint16Array(W * W);
  for (let y = 0; y < W; y++)
    for (let x = 0; x < W; x++) {
      const d = Math.hypot(x - 128, y - 128);
      px[y * W + x] = Math.round((x / W) * 2048 + (d < 60 ? 1500 : 0));
    }
  el(0x7fe0, 0x0010, "OW", new Uint8Array(px.buffer));
  return URL.createObjectURL(new Blob(parts as BlobPart[], { type: "application/dicom" }));
}

export function DemoMedia() {
  const { can } = useAuth();
  const [files, setFiles] = useState<MediaFile[]>([]);
  const [viewer, setViewer] = useState<number | null>(null);
  const [ttd, setTtd] = useState<string | null>(null);
  const [camera, setCamera] = useState(false);
  const [scan, setScan] = useState(false);
  const [scanned, setScanned] = useState("");
  const [qrText, setQrText] = useState("00012345");
  const [html, setHtml] = useState("<h2>Expertise</h2><p>Cor dan pulmo dalam batas <strong>normal</strong>.</p>");
  const [captured, setCaptured] = useState<string | null>(null);

  useEffect(() => {
    let urls: string[] = [];
    (async () => {
      const a = await makeImage("Thorax PA — uji", 210);
      const b = await makeImage("Thorax PA — kontrol", 30);
      const pdf = makePdf();
      const dcm = makeDicom();
      urls = [a, b, pdf, dcm];
      setFiles([
        { url: a, name: "thorax-pa.png", mime: "image/png", caption: "Gambar uji 1" },
        { url: b, name: "thorax-kontrol.png", mime: "image/png", caption: "Gambar uji 2 (mode bandingkan)" },
        { url: pdf, name: "hasil-lab.pdf", mime: "application/pdf" },
        { url: dcm, name: "cr-chest.dcm", mime: "application/dicom" },
      ]);
    })();
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  if (!can("sistem.kelola")) return <EmptyState title="Khusus Super Admin" description="Halaman uji komponen hanya untuk pemilik sistem." />;

  return (
    <div className="space-y-6">
      <PageHeader title="Demo Komponen Media" description="Uji viewer gambar/PDF/DICOM, kamera, QR, tanda tangan, editor, dan ekspor Excel." />

      <Card>
        <CardHeader title="Media Viewer" description="Klik berkas. Coba: scroll/cubit untuk zoom, R untuk putar, panah kiri/kanan, tombol Bandingkan, slider kecerahan, negatif, DICOM window/level." icon={<Images />} />
        <div className="flex flex-wrap gap-2">
          {files.map((f, i) => (
            <Button key={f.url} variant="outline" onClick={() => setViewer(i)}>
              {f.name}
            </Button>
          ))}
        </div>
        <MediaViewer files={files} index={viewer ?? 0} open={viewer !== null} onOpenChange={(o) => !o && setViewer(null)} />
      </Card>

      <Card>
        <CardHeader title="PDF Viewer (tertanam)" description="Halaman, zoom, putar, cari teks, thumbnail, cetak, unduh." />
        {files[2] && <PdfViewer url={files[2].url} className="h-[520px]" />}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Tanda Tangan Digital" />
          <SignaturePad value={ttd} onChange={setTtd} />
          {ttd && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={ttd} alt="Hasil tanda tangan" className="mt-3 h-20 rounded border border-border bg-white object-contain" />
          )}
        </Card>

        <Card>
          <CardHeader title="Kamera & Pemindai" icon={<Camera />} />
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" icon={<Camera />} onClick={() => setCamera(true)}>
              Ambil foto
            </Button>
            <Button variant="outline" icon={<ScanQrCode />} onClick={() => setScan(true)}>
              Pindai QR/barcode
            </Button>
          </div>
          {scanned && <p className="mt-3 text-sm">Terbaca: <b>{scanned}</b></p>}
          {captured && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={captured} alt="Foto" className="mt-3 max-h-48 rounded-lg" />
          )}
          <CameraCapture
            open={camera}
            onOpenChange={setCamera}
            onCapture={(f) => {
              setCaptured(URL.createObjectURL(f));
              toast.success(`Foto ${angka(f.size / 1024)} KB`);
            }}
          />
          <QrScanner open={scan} onOpenChange={setScan} onResult={setScanned} />
        </Card>

        <Card>
          <CardHeader title="QR Code" />
          <Input value={qrText} onChange={(e) => setQrText(e.target.value)} aria-label="Isi QR" />
          <div className="mt-3">
            <QrCode value={qrText} size={140} />
          </div>
        </Card>

        <Card>
          <CardHeader title="Dropzone" />
          <FileDropzone accept="image/*,application/pdf,.dcm" maxSizeMb={5} multiple onFiles={(fs) => toast.success(`${fs.length} file diterima: ${fs.map((f) => f.name).join(", ")}`)} />
        </Card>
      </div>

      <Card>
        <CardHeader title="Editor Teks Kaya" description="Hasil HTML disanitasi (coba tempel <script> — akan dibuang)." />
        <RichTextEditor value={html} onChange={setHtml} placeholder="Tulis expertise…" />
        <div className="mt-4 rounded-xl border border-border p-4">
          <RichTextView html={html} />
        </div>
      </Card>

      <Card>
        <CardHeader title="Ekspor Excel" icon={<FileSpreadsheet />} />
        <Button
          icon={<FileSpreadsheet />}
          onClick={() =>
            exportExcel({
              filename: "uji-ekspor",
              sheets: [
                {
                  name: "Pendapatan",
                  title: "Uji Ekspor Excel",
                  subtitle: "Header berwarna brand, format rupiah/tanggal, total otomatis",
                  columns: [
                    { header: "Tanggal", key: "tgl", format: "date", width: 14 },
                    { header: "Unit", key: "unit", width: 24 },
                    { header: "Kunjungan", key: "n", format: "number", width: 12 },
                    { header: "Pendapatan", key: "rp", format: "rupiah", width: 18 },
                  ],
                  rows: [
                    { tgl: "2026-11-01", unit: "Poli Umum", n: 54, rp: 3250000 },
                    { tgl: "2026-11-02", unit: "=CMD|' /C calc'!A0", n: 61, rp: 3780000 },
                  ],
                },
              ],
            })
          }
        >
          Unduh contoh .xlsx
        </Button>
      </Card>
    </div>
  );
}
