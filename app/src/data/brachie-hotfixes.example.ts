import type { BrachieHotfixes } from "../brachie";
// Example tracked hotfix project: which PRs and tickets the tab tracks. Edit it by hand.
export const brachieHotfixes: BrachieHotfixes = {
  title: "Example hotfixes",
  intro: "Hotfixes tracked from ",
  sourceLabel: "a request",
  source: "https://example.com/request",
  release: "release-v0.1.15",
  prs: [
    { repo: "rows-frontend", number: 101, client: "Example Client", purpose: "Example frontend fix" },
    { repo: "rows-frontend", number: 102, copy_of: 101, client: "Example Client", purpose: "Example frontend fix, release copy" },
  ],
  tickets: [
    { id: "EX-1", area: "BE", client: "Example Client", purpose: "Example backend ticket" },
    { id: "EX-2", area: "FE", client: "Example Client", purpose: "Example frontend ticket" },
  ],
};
