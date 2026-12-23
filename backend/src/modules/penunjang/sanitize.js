/**
 * SANITASI HTML SISI SERVER untuk narasi hasil (makroskopis/mikroskopis PA,
 * temuan endoskopi, catatan HD) yang ditulis lewat editor teks kaya.
 *
 * Browser memang sudah menyanitasi saat menampilkan, tetapi server TIDAK boleh
 * percaya pada input klien: HTML disaring di sini sebelum disimpan sehingga
 * data di database selalu bersih (aman juga untuk dicetak / dikirim ke
 * SATUSEHAT / diekspor).
 *
 * Kebijakan (allowlist ketat):
 *  - Blok berbahaya dibuang seluruhnya beserta isinya: script, style, iframe,
 *    object, embed, svg, math, template, noscript, form, textarea, select, button;
 *    tag tanpa penutup (link, meta, base, input, img) dibuang tanpa menghapus teks sesudahnya.
 *  - Tag yang diizinkan: p br b strong i em u s ul ol li h1–h4 blockquote span
 *    table thead tbody tr th td a hr sub sup.
 *  - Semua atribut dibuang, KECUALI:
 *      a[href]  → hanya http(s):// atau mailto: (javascript:, data: ditolak)
 *      td/th[colspan|rowspan] → angka 1–20
 *      p, h1–h4, td, th [style] → hanya text-align (left|right|center|justify)
 *  - Tag lain dihapus tetapi teks di dalamnya dipertahankan.
 */

const DROP_WITH_CONTENT = /<(script|style|iframe|object|embed|svg|math|template|noscript|form|textarea|select|button)\b[\s\S]*?(<\/\1\s*>|$)/gi;
// Tag tanpa penutup yang berbahaya: cukup tag-nya yang dibuang (bukan sisa teks sesudahnya).
const DROP_VOID = /<(link|meta|base|input|img|source|track|param)\b[^>]*>/gi;
const ALLOWED = new Set(['p', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'blockquote', 'span', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a', 'hr', 'sub', 'sup']);
const VOID = new Set(['br', 'hr']);
const ALIGN_TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'td', 'th']);

function attr(attrs, name) {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(attrs);
  return m ? (m[2] ?? m[3] ?? m[4] ?? '') : null;
}

const escAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * @param {string|null|undefined} html
 * @param {number} [max] batas panjang hasil (karakter)
 * @returns {string|null}
 */
export function sanitizeHtml(html, max = 100_000) {
  if (html == null) return null;
  let s = String(html).slice(0, max * 2);
  s = s.replace(/<!--[\s\S]*?-->/g, '').replace(DROP_WITH_CONTENT, '').replace(DROP_VOID, '');
  s = s.replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g, (full, rawTag, attrs) => {
    const tag = rawTag.toLowerCase();
    if (!ALLOWED.has(tag)) return '';
    const closing = full.startsWith('</');
    if (closing) return VOID.has(tag) ? '' : `</${tag}>`;
    const keep = [];
    if (tag === 'a') {
      const href = (attr(attrs, 'href') ?? '').trim();
      if (/^(https?:\/\/|mailto:)/i.test(href)) keep.push(`href="${escAttr(href)}" rel="noopener noreferrer" target="_blank"`);
    }
    if (tag === 'td' || tag === 'th') {
      for (const n of ['colspan', 'rowspan']) {
        const v = Number(attr(attrs, n));
        if (Number.isInteger(v) && v >= 1 && v <= 20) keep.push(`${n}="${v}"`);
      }
    }
    if (ALIGN_TAGS.has(tag)) {
      const align = /text-align\s*:\s*(left|right|center|justify)/i.exec(attr(attrs, 'style') ?? '');
      if (align) keep.push(`style="text-align:${align[1].toLowerCase()}"`);
    }
    return `<${tag}${keep.length ? ` ${keep.join(' ')}` : ''}>`;
  });
  // Sisa "<" yang bukan tag yang sah ditampilkan sebagai teks.
  s = s.replace(/<(?!\/?(?:p|br|b|strong|i|em|u|s|ul|ol|li|h[1-4]|blockquote|span|table|thead|tbody|tr|th|td|a|hr|sub|sup)\b)/gi, '&lt;');
  return s.slice(0, max);
}

/** Teks polos dari HTML (untuk ringkasan / hasil_teks / pencarian). */
export function htmlToText(html, max = 5000) {
  if (!html) return '';
  return String(html)
    .replace(/<\/(p|li|h[1-4]|tr|blockquote)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}
