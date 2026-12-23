"use client";

/**
 * EDITOR TEKS KAYA — expertise radiologi, isi surat, laporan operasi, dll.
 *
 *   const [html, setHtml] = useState("");
 *   <RichTextEditor value={html} onChange={setHtml} placeholder="Tulis expertise…" />
 *   <RichTextView html={html} />          // tampilan / cetak (HTML sudah disanitasi)
 *
 * Fitur: tebal/miring/garis bawah/coret, judul, daftar, kutipan, rata teks,
 * tautan aman, tabel, undo/redo. Pustaka Tiptap (MIT) dimuat saat editor
 * pertama kali tampil, jadi tidak menambah berat halaman lain.
 * Keamanan: HTML SELALU disanitasi (allowlist) → aman dari XSS.
 */
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";
import { sanitizeHtml } from "./sanitize-html";

const Impl = dynamic(() => import("./rich-text-impl"), {
  ssr: false,
  loading: () => <div className="h-48 animate-pulse rounded-xl border border-border bg-surface-2" aria-label="Memuat editor" />,
});

/** Gaya isi dokumen (dipakai editor & tampilan). */
export const RICH_TEXT_CSS = `
.rt-content{font-size:14px;line-height:1.6}
.rt-content p{margin:0 0 .5em}
.rt-content h2{font-size:1.25em;font-weight:800;margin:.8em 0 .4em}
.rt-content h3{font-size:1.1em;font-weight:700;margin:.7em 0 .3em}
.rt-content h4{font-weight:700;margin:.6em 0 .3em}
.rt-content ul{list-style:disc;padding-left:1.4em;margin:.3em 0}
.rt-content ol{list-style:decimal;padding-left:1.4em;margin:.3em 0}
.rt-content blockquote{border-left:3px solid var(--border-strong);padding-left:.8em;color:var(--text-muted);margin:.5em 0}
.rt-content a{color:var(--brand);text-decoration:underline}
.rt-content hr{border:0;border-top:1px solid var(--border-strong);margin:1em 0}
.rt-content table{border-collapse:collapse;width:100%;margin:.5em 0}
.rt-content th,.rt-content td{border:1px solid var(--border-strong);padding:4px 8px;vertical-align:top}
.rt-content th{background:var(--surface-2);font-weight:700}
.rt-content p.is-editor-empty:first-child::before{content:attr(data-placeholder);color:var(--text-subtle);float:left;height:0;pointer-events:none}
@media print{.rt-content th,.rt-content td{border-color:#000}}
`;

function Styles() {
  return (
    <style href="simrs-rich-text" precedence="default">
      {RICH_TEXT_CSS}
    </style>
  );
}

/** Tampilkan HTML hasil editor dengan aman (disanitasi). */
export function RichTextView({ html }: { html: string }) {
  // Sanitasi butuh DOMParser (hanya di browser) → render setelah mount agar
  // HTML server & klien identik (tidak terjadi hydration mismatch).
  const [safe, setSafe] = useState<string | null>(null);
  useEffect(() => setSafe(sanitizeHtml(html)), [html]);
  return (
    <>
      <Styles />
      {safe === null ? <div className="rt-content whitespace-pre-wrap">{html.replace(/<[^>]*>/g, " ")}</div> : <div className={cn("rt-content")} dangerouslySetInnerHTML={{ __html: safe }} />}
    </>
  );
}

export function RichTextEditor({ value, onChange, placeholder, readOnly }: { value: string; onChange: (html: string) => void; placeholder?: string; readOnly?: boolean }) {
  return (
    <>
      <Styles />
      <Impl value={value} onChange={onChange} placeholder={placeholder} readOnly={readOnly} />
    </>
  );
}
