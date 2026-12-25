// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { bareUrl, linkify } from "../src/linkify";

afterEach(cleanup);

const links = (text: string, expectedText = text) => {
  const { container } = render(<p>{linkify(text)}</p>);
  expect(container.textContent).toBe(expectedText);
  return [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
};

describe("linkify", () => {
  it("returns plain text untouched", () => {
    expect(linkify("ROWS-4382 is open.")).toEqual(["ROWS-4382 is open."]);
    expect(linkify("")).toEqual([]);
  });

  it("finds several URLs and trims trailing punctuation", () => {
    expect(links("a https://x.io/a, b http://y.io/b; c (https://z.io/c). d https://w.io/d?!")).toEqual([
      "https://x.io/a",
      "http://y.io/b",
      "https://z.io/c",
      "https://w.io/d",
    ]);
  });

  it("keeps query strings and fragments", () => {
    expect(links("go to https://x.io/p?a=1&b=2#top now")).toEqual(["https://x.io/p?a=1&b=2#top"]);
  });

  it("ignores a bare scheme and non-http schemes", () => {
    expect(links("https://. and ftp://x.io and javascript:alert(1)")).toEqual([]);
  });

  it("renders the Markdown label with the usual card-link attributes", () => {
    const { container, getByRole } = render(<p>{linkify("See [approval PR]( https://example.com/p?a=1#top ).")}</p>);
    const link = getByRole("link", { name: "approval PR" });
    expect(link.textContent).toBe("approval PR");
    expect(link.getAttribute("href")).toBe("https://example.com/p?a=1#top");
    expect(link.className).toBe("card-link");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.nextSibling?.textContent).toBe(".");
    expect(container.textContent).toBe("See approval PR.");
  });

  it("links several Markdown destinations, including balanced parentheses", () => {
    expect(links("[One](http://x.io/a) and [Two](https://y.io/b(c(d)))!", "One and Two!")).toEqual([
      "http://x.io/a",
      "https://y.io/b(c(d))",
    ]);
  });

  it("still auto-links bare URLs between Markdown links and after them", () => {
    expect(links(
      "[One](https://x.io/a) or https://y.io/b, then [Two](https://z.io/c) and https://w.io/d.",
      "One or https://y.io/b, then Two and https://w.io/d.",
    )).toEqual(["https://x.io/a", "https://y.io/b", "https://z.io/c", "https://w.io/d"]);
  });

  it.each(["javascript:alert(1)", "data:text/plain,https://x.io", "file:///tmp/a", "ftp://x.io", "//x.io"])(
    "leaves a Markdown destination with an unsupported scheme as text (%s)",
    (url) => {
      expect(links(`[hi](${url})`)).toEqual([]);
    },
  );

  it.each(["[hi](https://x.io", "[hi(https://x.io)", "[hi](https://x.io with spaces)"])(
    "keeps malformed Markdown text and still links its bare URL (%s)",
    (text) => {
      expect(links(text)).toEqual(["https://x.io"]);
    },
  );
});

describe("bareUrl", () => {
  it("accepts a whole-text URL and rejects anything else", () => {
    expect(bareUrl("https://github.com/ROWSHR/rows-backend/pull/1800")).toBe("https://github.com/ROWSHR/rows-backend/pull/1800");
    expect(bareUrl(" https://x.io/a ")).toBe("https://x.io/a");
    expect(bareUrl("ROWS-4382")).toBeNull();
    expect(bareUrl("https://x.io/a.")).toBeNull();
    expect(bareUrl("see https://x.io/a")).toBeNull();
    expect(bareUrl("[hi](https://x.io/a)")).toBeNull();
  });
});
