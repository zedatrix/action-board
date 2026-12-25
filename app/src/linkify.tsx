import type { ReactNode } from "react";

const URL_RE = /https?:\/\/[^\s<>"')\]]+/g;
const TRAILING = /[.,;:!?)]+$/;
const MARKDOWN_LINK_START = /\[([^\[\]\r\n]+)\]\(/g;

// A URL found in text, minus trailing sentence punctuation, or null when only a bare scheme is left.
function clean(match: string): string | null {
  const url = match.replace(TRAILING, "");
  return /^https?:\/\/./.test(url) ? url : null;
}

// Card text links open in a new tab and never get the opener.
export function Link({ href, className, children }: { href: string; className?: string; children?: ReactNode }) {
  return (
    <a className={className ?? "card-link"} href={href} target="_blank" rel="noopener noreferrer">
      {children ?? href}
    </a>
  );
}

function linkBareUrls(text: string, offset: number, out: ReactNode[]) {
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const url = clean(m[0]);
    if (!url) continue;
    const start = m.index!;
    if (start > last) out.push(text.slice(last, start));
    out.push(<Link key={offset + start} href={url} />);
    last = start + url.length;
  }
  if (last < text.length) out.push(text.slice(last));
}

// Find the closing delimiter while allowing balanced parentheses inside a destination.
function markdownLinkEnd(text: string, start: number): number {
  let depth = 1;
  for (let i = start; i < text.length; i++) {
    if (text[i] === "(") depth++;
    if (text[i] === ")" && --depth === 0) return i;
  }
  return -1;
}

export function linkify(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(MARKDOWN_LINK_START)) {
    const start = match.index!;
    if (start < last) continue;
    const destination = start + match[0].length;
    const end = markdownLinkEnd(text, destination);
    if (end < 0) continue;
    const url = text.slice(destination, end).trim();
    if (!url || /[\s<>"]/.test(url)) continue;
    const http = /^https?:\/\//i.test(url);
    if (/^https?:\/\/$/i.test(url)) continue;

    linkBareUrls(text.slice(last, start), last, out);
    out.push(http ? <Link key={start} href={url}>{match[1]}</Link> : text.slice(start, end + 1));
    last = end + 1;
  }
  linkBareUrls(text.slice(last), last, out);
  return out;
}

// The first URL in text, cleaned like linkify's, or undefined.
export function firstUrl(text: string): string | undefined {
  for (const m of text.matchAll(URL_RE)) {
    const url = clean(m[0]);
    if (url) return url;
  }
  return undefined;
}

// The URL when the whole text (trimmed) is a single URL, else null.
export function bareUrl(text: string): string | null {
  const t = text.trim();
  const m = t.match(/^https?:\/\/[^\s<>"')\]]+$/);
  return m && clean(m[0]) === t ? t : null;
}
