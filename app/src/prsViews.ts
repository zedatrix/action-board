export const PR_VIEW_GROUPS = [
  {
    label: "Needs your action",
    views: [
      { key: "tier3", label: "Tier 3 Reviews" },
      { key: "hotfixes", label: "Hotfixes" },
      { key: "review-requests", label: "Review requests" },
    ],
  },
  {
    label: "Lookup / reference",
    views: [
      { key: "non-payroll", label: "Non-payroll PRs" },
      { key: "tickets", label: "Tickets with no PR yet" },
      { key: "other-repos", label: "Other repos" },
      { key: "additional", label: "Additional GitHub PRs" },
    ],
  },
] as const;

export const PR_VIEWS = [...PR_VIEW_GROUPS[0].views, ...PR_VIEW_GROUPS[1].views];
export type PrView = (typeof PR_VIEWS)[number]["key"];
export const DEFAULT_PR_VIEW: PrView = "tier3";

let lastView: PrView = DEFAULT_PR_VIEW;
export const lastPrView = (): PrView => lastView;
export const rememberPrView = (view: PrView) => { lastView = view; };

export const prViewHash = (view: PrView): string => `#prs/${view}`;

export function prViewFromHash(hash: string): PrView | undefined {
  if (hash === "#prs") return DEFAULT_PR_VIEW;
  if (hash.startsWith("#prs/")) return PR_VIEWS.find(({ key }) => prViewHash(key) === hash)?.key ?? DEFAULT_PR_VIEW;
}

export const prViewForSection = (section: string): PrView | undefined => PR_VIEWS.find(({ label }) => label === section)?.key;
