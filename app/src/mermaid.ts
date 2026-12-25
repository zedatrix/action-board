type ContextSegment = { kind: "text"; text: string } | { kind: "mermaid"; code: string };

export function splitContextSegments(text: string): ContextSegment[] {
  // Keep this fence syntax in sync with contextError in bin/ab.mjs.
  const fence = /^[ \t]*```mermaid[ \t]*\r?\n([\s\S]*?)^[ \t]*```[ \t]*(?=\r?$)/gim;
  const segments: ContextSegment[] = [];
  let offset = 0;
  for (const match of text.matchAll(fence)) {
    const start = match.index!;
    if (start > offset) segments.push({ kind: "text", text: text.slice(offset, start) });
    segments.push({ kind: "mermaid", code: match[1].trim() });
    offset = start + match[0].length;
  }
  if (offset < text.length) segments.push({ kind: "text", text: text.slice(offset) });
  return segments;
}

const svgNamespace = "http://www.w3.org/2000/svg";
const blockedElements = new Set([
  "script", "foreignobject", "iframe", "object", "embed", "link", "meta", "base",
  // SVG animation can change a sanitized attribute after insertion.
  "animate", "animatecolor", "animatemotion", "animatetransform", "set", "discard",
]);
const unsafeHref = /^(?:javascript|data|vbscript):/i;
const nonFragmentCssUrl = /url\((?!\s*["']?#)/i;

function unsafeCss(css: string): boolean {
  const normalized = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return /\\|@import|javascript\s*:|expression\s*\(|(?:-webkit-)?image-set\s*\(/i.test(normalized)
    || nonFragmentCssUrl.test(normalized);
}

export function sanitizeSvg(rawSvg: string): string | null {
  const doc = new DOMParser().parseFromString(rawSvg, "image/svg+xml");
  const root = doc.documentElement;
  if (doc.getElementsByTagNameNS("*", "parsererror").length || root.localName !== "svg"
    || (root.namespaceURI !== null && root.namespaceURI !== svgNamespace)) return null;

  for (const element of [root, ...root.querySelectorAll("*")]) {
    const name = element.localName.toLowerCase();
    if ((element.namespaceURI !== null && element.namespaceURI !== svgNamespace)
      || blockedElements.has(name) || (name === "style" && unsafeCss(element.textContent ?? ""))) {
      element.remove();
      continue;
    }
    for (const attr of [...element.attributes]) {
      const name = attr.localName.toLowerCase();
      if (name.startsWith("on")
        || (name === "href" && unsafeHref.test(attr.value.trim().replace(/[\t\r\n]/g, "")))
        || (name === "style" && unsafeCss(attr.value))
        || nonFragmentCssUrl.test(attr.value)) element.removeAttributeNode(attr);
    }
  }
  if (!root.namespaceURI) root.setAttribute("xmlns", svgNamespace);
  return new XMLSerializer().serializeToString(root);
}
