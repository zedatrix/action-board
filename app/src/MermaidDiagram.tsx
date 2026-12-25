import { useCallback, useEffect, useState } from "react";
import { sanitizeSvg } from "./mermaid";

let renderer: Promise<typeof import("mermaid").default> | undefined;
let nextId = 0;

function loadMermaid() {
  return renderer ??= import("mermaid").then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      // Keep Mermaid's secure defaults and prevent diagram directives from overriding these settings.
      secure: [
        "secure", "securityLevel", "startOnLoad", "maxTextSize", "maxEdges", "suppressErrorRendering",
        "htmlLabels", "flowchart", "theme", "themeCSS", "themeVariables", "fontFamily", "altFontFamily",
      ],
      theme: "base",
      themeVariables: {
        darkMode: true,
        background: "#1b1b2a",
        primaryColor: "#1b1b2a",
        primaryTextColor: "#f6f5fb",
        primaryBorderColor: "#4f7cff",
        lineColor: "#9a98ac",
        secondaryColor: "#13131e",
        secondaryTextColor: "#f6f5fb",
        secondaryBorderColor: "#2c2c44",
        tertiaryColor: "#13131e",
        tertiaryTextColor: "#f6f5fb",
        noteBkgColor: "#2a1e08",
        noteTextColor: "#ffd38a",
        noteBorderColor: "#e0a23a",
        fontFamily: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif',
        fontSize: "26px", // Matches --font-scale at 2.
      },
    });
    return mermaid;
  });
}

export function MermaidDiagram({ code }: { code: string }) {
  const trimmedCode = code.trim();
  const [result, setResult] = useState<{ code: string; svg: string | null }>();
  const current = result?.code === trimmedCode ? result : undefined;
  const svg = current?.svg;
  const mountSvg = useCallback((figure: HTMLElement | null) => {
    if (!figure || !svg) return;
    // Insert as SVG nodes so the HTML parser cannot reinterpret the sanitized XML.
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    figure.replaceChildren(figure.ownerDocument.importNode(doc.documentElement, true));
  }, [svg]);

  useEffect(() => {
    let cancelled = false;
    async function renderDiagram() {
      let svg: string | null = null;
      try {
        const mermaid = await loadMermaid();
        if (cancelled) return;
        const output = await mermaid.render("ab-mermaid-" + ++nextId, trimmedCode);
        if (cancelled) return;
        svg = sanitizeSvg(output.svg);
      } catch {
        // Keep the diagram source readable if Mermaid cannot render it.
      }
      if (!cancelled) setResult({ code: trimmedCode, svg });
    }
    if (trimmedCode) void renderDiagram();
    return () => { cancelled = true; };
  }, [trimmedCode]);

  if (!trimmedCode || !current) return null;
  if (svg) return <figure className="mermaid-diagram" role="img" aria-label="Diagram" ref={mountSvg} />;
  return (
    <div className="mermaid-fallback">
      <div className="mermaid-fallback-label">Diagram source (could not render)</div>
      <pre><code>{trimmedCode}</code></pre>
    </div>
  );
}
