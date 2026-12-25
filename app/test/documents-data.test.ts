import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { documents } from "../src/data/documents";
import { documentsTestable } from "../src/data/documents-testable";

function markedJson(name: string, marker: string) {
  const source = readFileSync(new URL(`../src/data/${name}.ts`, import.meta.url), "utf8");
  const start = `/* ${marker}-JSON-START */`, end = `/* ${marker}-JSON-END */`;
  const parts = source.split(start);
  expect(parts).toHaveLength(2);
  const payload = parts[1].split(end);
  expect(payload).toHaveLength(2);
  return JSON.parse(payload[0]);
}

const utc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const issueId = /^ROWS-\d+$/;

it("stores valid Documents JSON with unique issue ids and derived counts", () => {
  expect(markedJson("documents", "DOCUMENTS")).toEqual(documents);
  expect(documents.updated_at).toMatch(utc);
  expect(Date.parse(documents.updated_at)).not.toBeNaN();
  expect(documents.parent.id).toMatch(issueId);
  expect(documents.parent.title.trim()).toBeTruthy();
  expect(new URL(documents.parent.url).protocol).toMatch(/^https?:$/);
  const { tickets } = documents;
  const ids = [documents.parent.id, ...tickets.map((t) => t.id)];
  expect(new Set(ids).size).toBe(ids.length);
  for (const t of tickets) {
    expect(t.id).toMatch(issueId);
    expect(t.url).toBe(`https://linear.app/rows/issue/${t.id}`);
    expect(["backlog", "unstarted", "started", "completed"]).toContain(t.status_type);
    expect(t.title.trim()).toBeTruthy();
    expect(t.status.trim()).toBeTruthy();
    if (t.label !== undefined) expect(t.label.trim()).toBeTruthy();
  }
  expect(documents.counts).toEqual({
    done: tickets.filter((t) => t.status_type === "completed").length,
    in_progress: tickets.filter((t) => t.status_type === "started").length,
    left: tickets.filter((t) => t.status_type !== "completed").length,
    total: tickets.length,
  });
});

it("stores the Documents testable shape and valid full testing URLs", () => {
  expect(markedJson("documents-testable", "DOCUMENTS-TESTABLE")).toEqual(documentsTestable);
  expect(documentsTestable.updated_at).toMatch(utc);
  expect(Date.parse(documentsTestable.updated_at)).not.toBeNaN();
  const { items } = documentsTestable;
  expect(Array.isArray(items)).toBe(true);
  expect(new Set(items.map((i) => i.ticket)).size).toBe(items.length);
  for (const i of items) {
    expect(i).toEqual({
      title: expect.stringMatching(/\S/),
      where: expect.stringMatching(/^https:\/\//i),
      how_to_test: expect.stringMatching(/\S/),
      milestone: expect.stringMatching(issueId),
      ticket: expect.stringMatching(issueId),
      pr_url: expect.stringMatching(/^https:\/\/github\.com\/\S+$/),
      added_at: expect.stringMatching(utc),
    });
    expect(new URL(i.where).hostname).toMatch(/\.rowstest\.com$/);
    expect(i.how_to_test.length).toBeLessThanOrEqual(300);
    expect(Date.parse(i.added_at)).not.toBeNaN();
  }
});
