/**
 * SANITASI HTML (allowlist ketat) — mencegah XSS dari isi editor teks kaya.
 *
 * Hanya tag & atribut format dokumen yang diizinkan. Semua script, event
 * handler (onclick=…), iframe, style bebas, dan URL berbahaya (javascript:,
 * data:) dibuang. Dipakai sebelum HTML disimpan maupun sebelum ditampilkan.
 * Backend tetap boleh menyimpan HTML apa adanya karena tampilan SELALU lewat sini.
 */
const ALLOWED_TAGS = new Set([
  "p", "br", "strong", "b", "em", "i", "u", "s", "mark", "sub", "sup", "code", "pre", "blockquote", "hr",
  "h1", "h2", "h3", "h4", "ul", "ol", "li", "a", "span", "div",
  "table", "thead", "tbody", "tr", "th", "td", "colgroup", "col",
]);
const ALLOWED_ATTR: Record<string, Set<string>> = {
  a: new Set(["href", "title"]),
  td: new Set(["colspan", "rowspan"]),
  th: new Set(["colspan", "rowspan"]),
  ol: new Set(["start"]),
};
const ALIGN = /^text-align:\s*(left|right|center|justify);?$/i;
const SAFE_URL = /^(https?:|mailto:|\/(?!\/)|#)/i;

function clean(node: Node, doc: Document): Node | null {
  if (node.nodeType === Node.TEXT_NODE) return doc.createTextNode(node.textContent ?? "");
  if (node.nodeType !== Node.ELEMENT_NODE) return null; // komentar, dsb. dibuang
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (["script", "style", "iframe", "object", "embed", "form", "input", "textarea", "select", "button", "svg", "math", "template"].includes(tag)) return null;

  const children = Array.from(el.childNodes)
    .map((c) => clean(c, doc))
    .filter((c): c is Node => c !== null);

  // Tag tak dikenal: buang tag-nya, pertahankan isinya.
  if (!ALLOWED_TAGS.has(tag)) {
    const frag = doc.createDocumentFragment();
    children.forEach((c) => frag.appendChild(c));
    return frag;
  }

  const out = doc.createElement(tag);
  const allowed = ALLOWED_ATTR[tag];
  for (const attr of Array.from(el.attributes)) {
    const name = attr.name.toLowerCase();
    const value = attr.value.trim();
    if (name === "style") {
      if (ALIGN.test(value)) out.setAttribute("style", value.endsWith(";") ? value : `${value};`);
      continue;
    }
    if (!allowed?.has(name)) continue;
    if (name === "href") {
      if (!SAFE_URL.test(value)) continue;
      out.setAttribute("href", value);
      out.setAttribute("target", "_blank");
      out.setAttribute("rel", "noopener noreferrer nofollow");
      continue;
    }
    if ((name === "colspan" || name === "rowspan" || name === "start") && !/^\d{1,3}$/.test(value)) continue;
    out.setAttribute(name, value);
  }
  children.forEach((c) => out.appendChild(c));
  return out;
}

/** Bersihkan HTML. Di server (tanpa DOM) dikembalikan teks polos yang di-escape. */
export function sanitizeHtml(html: string): string {
  if (!html) return "";
  if (typeof window === "undefined" || typeof DOMParser === "undefined") {
    return html
      .replace(/<[^>]*>/g, " ")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const wrap = doc.createElement("div");
  Array.from(doc.body.childNodes).forEach((n) => {
    const c = clean(n, doc);
    if (c) wrap.appendChild(c);
  });
  return wrap.innerHTML;
}
