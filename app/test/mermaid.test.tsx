// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import mermaid from "mermaid";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DecisionCard } from "../src/DecisionCard";
import { MermaidDiagram } from "../src/MermaidDiagram";
import { sanitizeSvg, splitContextSegments } from "../src/mermaid";

vi.mock("mermaid", () => ({ default: { initialize: vi.fn(), render: vi.fn() } }));

const renderDiagram = vi.mocked(mermaid.render);
const fence = "```";
const diagram = "flowchart TD\nA --> B";
const block = [fence + "mermaid", diagram, fence].join("\n");
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><path d="M0 0L10 10"/><text>Approval</text></svg>';

afterEach(() => {
  cleanup();
  renderDiagram.mockReset();
});

describe("splitContextSegments", () => {
  it("keeps plain text as one segment", () => {
    expect(splitContextSegments("Plain prose.")).toEqual([{ kind: "text", text: "Plain prose." }]);
  });

  it("reads one fenced block with mixed-case language and CRLF", () => {
    const context = [fence + "MeRmAiD ", "  flowchart TD", "A --> B", fence].join("\r\n");
    expect(splitContextSegments(context)).toEqual([{ kind: "mermaid", code: "flowchart TD\r\nA --> B" }]);
  });

  it("keeps prose in order on both sides of a diagram", () => {
    expect(splitContextSegments("Before.\n" + block + "\nAfter.")).toEqual([
      { kind: "text", text: "Before.\n" },
      { kind: "mermaid", code: diagram },
      { kind: "text", text: "\nAfter." },
    ]);
  });

  it("finds multiple diagrams", () => {
    expect(splitContextSegments(block + "\n" + block.replace("A --> B", "B --> C"))).toEqual([
      { kind: "mermaid", code: diagram },
      { kind: "text", text: "\n" },
      { kind: "mermaid", code: "flowchart TD\nB --> C" },
    ]);
  });

  it("keeps an unclosed fence as plain text", () => {
    const unclosed = "Before.\n" + fence + "mermaid\n" + diagram;
    expect(splitContextSegments(unclosed)).toEqual([{ kind: "text", text: unclosed }]);
  });
});

describe("sanitizeSvg", () => {
  it("removes unsafe elements, styles, and attributes while preserving diagram content", () => {
    const source = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="bad()">'
      + '<style>.node { fill: #1b1b2a; marker-end: url(#arrow); }</style>'
      + '<style>@import "bad.css";</style><style>.bad { fill: url("https://example.com/bad"); }</style>'
      + '<style>.bad { fill: url(data:text/plain,bad); }</style><style>.bad { width: expression(bad()); }</style>'
      + '<style>.bad { fill: url(javascript:bad()); }</style>'
      + '<g><script>bad()</script><foreignObject/><iframe/><object/><embed/><link/><meta/><base/>'
      + '<a href=" JavaScript:bad()" xlink:href="data:text/plain,bad"><path d="M0 0L10 10" onclick="bad()"/></a>'
      + '<a href="VBScript:bad()"><text>Approval</text></a><use href="#node"/></g></svg>';
    const safe = sanitizeSvg(source);
    expect(safe).not.toBeNull();
    const doc = new DOMParser().parseFromString(safe!, "image/svg+xml");
    expect(doc.querySelector("script, foreignObject, iframe, object, embed, link, meta, base, [onclick], [onload]")).toBeNull();
    expect(doc.querySelector("a")?.attributes).toHaveLength(0);
    expect(doc.querySelectorAll("a")[1].hasAttribute("href")).toBe(false);
    expect(doc.querySelector("use")?.getAttribute("href")).toBe("#node");
    expect(doc.querySelector("path")?.getAttribute("d")).toBe("M0 0L10 10");
    expect(doc.querySelector("text")?.textContent).toBe("Approval");
    expect([...doc.querySelectorAll("style")].map((style) => style.textContent)).toEqual([
      ".node { fill: #1b1b2a; marker-end: url(#arrow); }",
    ]);
  });

  it("rejects malformed XML and non-SVG roots", () => {
    expect(sanitizeSvg("<svg><path></svg>")).toBeNull();
    expect(sanitizeSvg("<html/>")).toBeNull();
  });
});

describe("MermaidDiagram", () => {
  it("mounts sanitized SVG and passes trimmed source to Mermaid", async () => {
    renderDiagram.mockResolvedValue({ diagramType: "flowchart", svg: svg.replace("<path", '<script>bad()</script><path onclick="bad()"') });
    render(<MermaidDiagram code={"  " + diagram + "\n"} />);
    const figure = await screen.findByRole("img", { name: "Diagram" });
    expect(figure.querySelector("svg > path")).not.toBeNull();
    expect(figure.querySelector("script, [onclick]")).toBeNull();
    expect(renderDiagram).toHaveBeenCalledWith(expect.any(String), diagram);
    expect(mermaid.initialize).toHaveBeenCalledWith(expect.objectContaining({
      startOnLoad: false,
      securityLevel: "strict",
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      theme: "base",
    }));
  });

  it.each(["rejects", "returns invalid SVG"])("shows escaped source when Mermaid %s", async (failure) => {
    if (failure === "rejects") renderDiagram.mockRejectedValue(new Error("Parse error"));
    else renderDiagram.mockResolvedValue({ diagramType: "flowchart", svg: "<svg" });
    const source = '<img src="invalid" />';
    const { container } = render(<MermaidDiagram code={"  " + source + "\n"} />);
    await screen.findByText("Diagram source (could not render)");
    expect(container.querySelector(".mermaid-fallback pre > code")?.textContent).toBe(source);
    expect(container.querySelector("img, svg")).toBeNull();
  });

  it("ignores an older render that completes after the current diagram", async () => {
    let finishOld!: (result: Awaited<ReturnType<typeof mermaid.render>>) => void;
    renderDiagram.mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }));
    renderDiagram.mockResolvedValueOnce({ diagramType: "flowchart", svg });
    const { rerender } = render(<MermaidDiagram code={diagram + "\nOld"} />);
    await waitFor(() => expect(renderDiagram).toHaveBeenCalledTimes(1));
    rerender(<MermaidDiagram code={diagram} />);
    const figure = await screen.findByRole("img", { name: "Diagram" });
    await act(async () => finishOld({ diagramType: "flowchart", svg: "<svg/>" }));
    expect(figure.querySelector("text")?.textContent).toBe("Approval");
  });
});

it("renders inline and standalone diagrams in order before the card's source link", async () => {
  renderDiagram.mockResolvedValue({ diagramType: "flowchart", svg });
  const { container } = render(<DecisionCard
    decision={{
      id: "diagram-card",
      context: "Before.\n" + block + "\nAfter.",
      diagram: "sequenceDiagram\nA->>B: Review",
      card_ref: null,
      link: "https://example.com/source",
      question: "Approve the change?",
      what_happens_after: "The work proceeds.",
      options: [{ id: "approve", label: "Approve" }],
      created_at: "2026-11-10T09:00:00.000Z",
    }}
    index={1}
    onAnswer={vi.fn()}
  />);
  const figures = await screen.findAllByRole("img", { name: "Diagram" });
  expect(figures).toHaveLength(2);
  expect(container.querySelector(".context")?.nextElementSibling).toBe(figures[0]);
  expect(figures[0].nextElementSibling?.textContent?.trim()).toBe("After.");
  expect(figures[0].nextElementSibling?.nextElementSibling).toBe(figures[1]);
  expect(figures[1].nextElementSibling).toBe(screen.getByRole("link", { name: "https://example.com/source" }));
  const [[inlineId, inlineCode], [standaloneId, standaloneCode]] = renderDiagram.mock.calls;
  expect(inlineId).not.toBe(standaloneId);
  expect(inlineCode).toBe(diagram);
  expect(standaloneCode).toBe("sequenceDiagram\nA->>B: Review");
  expect(mermaid.initialize).toHaveBeenCalledTimes(1);
});
