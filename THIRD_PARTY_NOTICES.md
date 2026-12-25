# Third-party notices

## agent-board (Ari Bennett)

Source: https://github.com/aribennett1/agent-board

Used in: `bin/ab.mjs`, the `raise` link guard (`linkError`, `parseLink`, `bareRef`).

What was taken: the idea and regexes of its `groupLinkError` function: a card named by a PR ref (`#1234`, `repo#1234`) or ticket key (`ROWS-1234`) must carry a GitHub URL of the form `https://github.com/ROWSHR/<repo>/pull/<number>` or a Linear URL of the form `https://linear.app/rows/issue/<KEY>` that matches it (same PR number, same repo when named, same ticket key). The code in `bin/ab.mjs` is a rewrite: it parses links with the `URL` class and compares path segments instead of prefix-matching strings, accepts the `rowsone` Linear workspace too, and allows a bare ref without a link.

License:

```text
MIT License

Copyright (c) 2026 Agent Board contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## agent-board (Ari Bennett): the PR feed

Source: https://github.com/aribennett1/agent-board (its `feed.ts`)

Used in: `app/server/feed.ts`, the dev server's PR feed (`normalizePr`, `checksOf`, `unresolvedOf`, `createPrFeed`).

What was taken: the shape of its `feed.ts`: the GraphQL PR fields, `normalizePr` with its `checksOf` and `unresolvedOf` helpers (CI state, check counts, open review threads with their first comment, comment totals, body cut-offs), and the timer that runs at once, then on an interval, skipping a tick while one is in flight. The code here is a rewrite: one paged search instead of two lists, no REST call (the login comes from `viewer` in the same query), failing checks counted from the rollup's per-state counts, a JSON cache file instead of SQLite, plus backoff and a low-quota pause.

License: MIT, the same text as above (Copyright (c) 2026 Agent Board contributors).

## agent-board (Ari Bennett): PR row chips and details

Source: https://github.com/aribennett1/agent-board (its `liveLists.ts` and `LiveLists.tsx`)

Used in: `app/src/prFeed.ts` (`openReasons`), `app/src/PrChips.tsx` and `app/src/PrDetail.tsx`, the PRs tab's row chips and chevron details.

What was taken: `openReasons` is adapted from its `mineOpenReasons` (the "changes requested", "N failing checks" and "N unresolved comments" reasons, singular and plural), and the row layout follows its `PrRow`: chips for CI, labels, comments and +/- lines, and a chevron that opens the description and the open review comments. The components here are a rewrite: plain-text rendering only (no Markdown), comment links only to `https://github.com/...`, label colors as a tint with the page's text color, and rows joined to Six's glance by link instead of grouped from the feed.

License: MIT, the same text as above (Copyright (c) 2026 Agent Board contributors).
