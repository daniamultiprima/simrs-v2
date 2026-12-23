/**
 * Pemuat pdf.js (pdfjs-dist, Apache-2.0) — dimuat HANYA saat dibutuhkan
 * (dynamic import) sehingga halaman lain tidak ikut membawa ~1 MB kode PDF.
 *
 * Worker pdf.js dijalankan di Web Worker terpisah agar render PDF besar tidak
 * membuat UI macet. File worker disalin ke /public/pdfjs/ oleh
 * scripts/copy-pdf-worker.mjs (otomatis saat `npm install`) sehingga versinya
 * selalu sama dengan pustaka & tidak perlu internet/CDN.
 */
type PdfJs = typeof import("pdfjs-dist");

let loading: Promise<PdfJs> | null = null;

export function loadPdfJs(): Promise<PdfJs> {
  if (!loading) {
    loading = import("pdfjs-dist").then((pdfjs) => {
      if (!pdfjs.GlobalWorkerOptions.workerSrc && !pdfjs.GlobalWorkerOptions.workerPort) {
        // ?v= mencegah browser memakai worker versi lama dari cache setelah upgrade.
        pdfjs.GlobalWorkerOptions.workerSrc = `/pdfjs/pdf.worker.min.mjs?v=${pdfjs.version}`;
      }
      return pdfjs;
    });
    loading.catch(() => {
      loading = null; // izinkan coba lagi bila gagal (mis. jaringan)
    });
  }
  return loading;
}

/** CSS minimal lapisan teks pdf.js (agar teks PDF bisa diseleksi & dicari). */
export const PDF_TEXT_LAYER_CSS = `
.pdf-text-layer{position:absolute;inset:0;overflow:clip;line-height:1;text-align:initial;-webkit-text-size-adjust:none;text-size-adjust:none;forced-color-adjust:none;transform-origin:0 0;z-index:1;color-scheme:only light;
  --min-font-size:1;--text-scale-factor:calc(var(--total-scale-factor) * var(--min-font-size));--min-font-size-inv:calc(1 / var(--min-font-size))}
.pdf-text-layer :is(span,br){color:transparent;position:absolute;white-space:pre;cursor:text;transform-origin:0% 0%;user-select:text}
.pdf-text-layer > :not(.markedContent),.pdf-text-layer .markedContent span:not(.markedContent){z-index:1;--font-height:0;font-size:calc(var(--text-scale-factor) * var(--font-height));--scale-x:1;--rotate:0deg;transform:rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv))}
.pdf-text-layer .markedContent{display:contents}
.pdf-text-layer ::selection{background:rgb(0 100 255 / .3)}
.pdf-text-layer .pdf-hit{background:rgb(250 204 21 / .45);border-radius:2px}
.pdf-text-layer .pdf-hit-active{background:rgb(249 115 22 / .6);outline:2px solid rgb(249 115 22)}
`;
