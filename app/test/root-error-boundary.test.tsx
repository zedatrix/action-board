// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RootErrorBoundary } from "../src/RootErrorBoundary";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("offers a reload when a child throws during render", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  function BrokenView(): never {
    throw new Error("Test render failure");
  }

  render(<RootErrorBoundary><BrokenView /></RootErrorBoundary>);
  expect(screen.getByRole("alert").textContent).toBe("Something broke, reload");
  expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
});
