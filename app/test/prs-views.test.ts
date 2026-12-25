import { expect, it } from "vitest";
import { lastPrView, PR_VIEW_GROUPS, prViewForSection, prViewFromHash, prViewHash, rememberPrView } from "../src/prsViews";

it.each([
  ["#prs", "tier3"], ["#prs/tier3", "tier3"], ["#prs/hotfixes", "hotfixes"],
  ["#prs/unknown", "tier3"], ["#prs/payroll", "tier3"], ["#payroll", undefined], ["", undefined],
])("parses %s as %s", (hash, view) => {
  expect(prViewFromHash(hash)).toBe(view);
});

it("maps the two groups' search section labels and hashes to PR views", () => {
  expect(PR_VIEW_GROUPS.map(({ label }) => label)).toEqual(["Needs your action", "Lookup / reference"]);
  for (const { views } of PR_VIEW_GROUPS) {
    for (const { key, label } of views) {
      expect(prViewForSection(label)).toBe(key);
      expect(prViewFromHash(prViewHash(key))).toBe(key);
    }
  }
  expect(prViewForSection("Payroll PRs")).toBeUndefined();
  expect(prViewForSection("Milestones")).toBeUndefined();
  expect(lastPrView()).toBe("tier3");
  rememberPrView("hotfixes");
  expect(lastPrView()).toBe("hotfixes");
  rememberPrView("tier3");
});
