/**
 * Sanitasi HTML dari editor teks kaya (laporan operasi, dsb.).
 *
 * Whitelist sederhana: hanya tag format dasar yang dipertahankan; semua atribut
 * dibuang (mencegah onclick=, style berbahaya, javascript: URL). Dipakai di SERVER
 * sebagai jaminan — jangan percaya HTML dari browser.
 */
const ALLOWED = new Set(['p', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'ul', 'ol', 'li', 'h2', 'h3', 'h4', 'blockquote', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'hr', 'span']);

export function sanitizeHtml(html) {
  if (html == null) return null;
  let s = String(html).slice(0, 200_000);
  // Buang blok berbahaya beserta isinya.
  s = s.replace(/<(script|style|iframe|object|embed|svg|math|template)[\s\S]*?<\/\1\s*>/gi, '');
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  // Pertahankan tag yang diizinkan TANPA atribut; tag lain dihapus (isi teks tetap).
  s = s.replace(/<\/?([a-z0-9]+)(\s[^>]*)?>/gi, (m, tag) => {
    const t = tag.toLowerCase();
    if (!ALLOWED.has(t)) return '';
    return m.startsWith('</') ? `</${t}>` : t === 'br' || t === 'hr' ? `<${t}>` : `<${t}>`;
  });
  return s.trim();
}
