# Ethan's Action Board

A small board that runs on Ethan's Mac. The tabs are "Board" (the default), "PRs", "Payroll project", "Documents Project", "CRM Project", "Brachie hotfixes", "Holds", "Usage", and "Settings". The Board shows decisions that need him ("Needs you") and his to-do list. The PRs tab holds his PRs waiting on others, other people's PRs that involve him, and tickets with no PR yet, alongside Tier 3 Reviews and Hotfixes. Payroll and Documents PRs appear in their project tabs. [To-do list](#to-do-list) · [PRs tab](#prs-tab) · [Payroll project tab](#payroll-project-tab) · [Documents Project tab](#documents-project-tab) · [CRM Project tab](#crm-project-tab) · [Brachie hotfixes tab](#example-a-tracked-hotfix-project-tab) · [Holds tab](#holds-tab) · [Usage tab](#usage-tab) · [Settings tab](#settings-tab)

There is no server and no database. The data is plain source files: `app/src/data/board.ts` (decisions and PRs) and `app/src/data/todos.ts` (the to-do list). Six (the chat agent) edits them with `bin/ab.mjs` (see [How Six edits the board](#how-six-edits-the-board)); the dev server watches them and pushes every change to each open tab, so the page updates within a second without a manual reload (see [Live updates](#live-updates)). When Ethan clicks an answer in the app, the app posts it to Six's webhook.

```
app/                   Vite 5 + React 18 + TypeScript board
app/src/data/board.ts  the data (decisions + glance: the PRs tab's PRs and tickets)
app/src/data/todos.ts  the Board's to-do list
app/src/data/payroll.ts  the Payroll project tab's data (milestone counts)
app/src/data/payroll-testable.ts  the Payroll project tab's "Testable in the UI" list
app/src/prs.ts         PRs tab sections (isReviewRequest, classifyPr, prSections) and their order (sortPrRows)
app/src/prFeed.ts      PRs tab rows joined to the GitHub PR feed by link, and the chip words (usePrFeed.ts follows the feed)
app/src/todos.ts       to-do sorting and subtasks
app/src/quickadd.ts    the to-do quick-add parser, shared by the page and ab todo-add
bin/ab.mjs             the only supported way to change board.ts (raise, lint-card, answer, clear, restore, priority, glance, hot, unhot, open, check, lint, backfill-stamps, backfill-titles), todos.ts (todo-add, todo-update, todo-comment, todo-done, todo-reopen; todo-list reads it), payroll.ts (payroll-refresh), payroll-testable.ts (payroll-testable), and payroll-path.json (payroll-path)
bin/ab.test.sh         ab.mjs checks against temp copies of board.ts, todos.ts, payroll.ts, payroll-testable.ts and payroll-path.json
e2e/local-e2e.mjs      headless Chrome check of the whole flow against mock webhooks
e2e/live-check.mjs     headless Chrome check that board.ts edits show live, with timings
start.sh               one-command start
add-host.sh            maps grok.board to this Mac (sudo, run once)
remove-host.sh         undoes add-host.sh (sudo)
```

## Start

Needs Node 18 or newer; `ab todo-add` with `quick` and `ab todo-list --view` need Node 22.18+ or 23.6+, because they load the app's TypeScript (`app/src/quickadd.ts`, `app/src/todos.ts`) with Node's type stripping (other versions exit 2 and say so).

```sh
cd ~/action-board && ./start.sh
```

`start.sh` installs `app/` dependencies on first run, creates `app/.env.local` from `app/.env.example` if it is missing (it never overwrites an existing one), and opens http://127.0.0.1:8085 (Vite on port 8085, `strictPort`, so it fails instead of moving to another port if 8085 is taken).

The server listens on 127.0.0.1 only (loopback, not reachable from the network).

To stop it, press Ctrl+C in that terminal, or from any terminal:

```sh
pkill -f "vite --port 8085"
```

### Open it at http://grok.board:8085

The board also answers at http://grok.board:8085 once `grok.board` points at this Mac. That takes one root step, which Ethan runs himself (it asks for his password once):

```sh
cd ~/action-board && ./add-host.sh
```

It adds the line `127.0.0.1 grok.board` to `/etc/hosts` only if no `grok.board` line is there yet, so running it again is harmless, then flushes the macOS DNS cache. The first time, type `http://grok.board:8085` in full, including `http://`, since `.board` is not a real TLD and a bare `grok.board` may be treated as a search.

To undo it:

```sh
cd ~/action-board && ./remove-host.sh
```

It deletes only the exact `127.0.0.1 grok.board` line and flushes the cache the same way. http://localhost:8085 and http://127.0.0.1:8085 keep working either way. Vite allows the `grok.board` host (`server.allowedHosts`). The board's own routes (`/__ab/webhook`, `/__ab/board`, `/__ab/todos`, `/__ab/events`, `/__ab/priority`, `/__ab/clear`, `/__ab/todo`, `/__ab/hot`, `/__ab/hot-log`, `/__ab/hotfix/state`) accept only the `grok.board`, `localhost` and `127.0.0.1` hosts and origins and refuse any other; they check the Host header themselves because Vite's `allowedHosts` check runs after plugin routes.

To let app answers reach Six, put the webhook in `app/.env.local` (gitignored) and restart `./start.sh`:

```
ACTION_BOARD_WEBHOOK_URL=
ACTION_BOARD_WEBHOOK_AUTH=
```

Without a URL the board still works; app answers wait in the browser and the header says "Webhook not set up (app/.env.local)".

## The data file

`app/src/data/board.ts` is plain data. Everything between the two marker comments is a single JSON object. Six changes it only through `bin/ab.mjs` (see [How Six edits the board](#how-six-edits-the-board)), not by writing the file directly.

```ts
import type { Board } from "./types";
// Edit freely. Everything between the two marker lines must stay valid JSON.
export const board: Board =
/* BOARD-JSON-START */
{
  "updated_at": "2026-11-10T09:00:00.000Z",
  "decisions": [
    {
      "id": "merge-1461",
      "title": "Merge #1461 hired application guard",
      "card_ref": "ROWS-4382",
      "context": "PR #1461 adds the hired application guard, which stops recruiters from moving a hired applicant back into the pipeline. Avi approved the code; Cally asked to review it too but is out until Monday.",
      "question": "Merge the hired application guard now, or wait for Cally?",
      "what_happens_after": "Six merges it and moves ROWS-4382 to Done.",
      "options": [{ "id": "merge", "label": "Merge now" }, { "id": "wait", "label": "Wait for Cally" }],
      "created_at": "2026-11-10T09:00:00.000Z",
      "updated_at": "2026-11-10T09:05:00.000Z",
      "answer": {
        "answer": "merge",
        "answer_label": "Merge now",
        "answered_by": "chat",
        "answered_at": "2026-11-10T09:05:00.000Z"
      }
    },
    {
      "id": "notify-1550",
      "title": "Billing banner PR reviewers",
      "card_ref": "rows-frontend#1550",
      "context": "PR #1550 moves the billing banner to the top of the Payroll screen. It is ready and needs a reviewer.",
      "question": "Who should I ask to look at the billing banner PR?",
      "what_happens_after": "Six sends each person you pick a note with the PR.",
      "options": [{ "id": "cally", "label": "Cally" }, { "id": "avi", "label": "Avi" }, { "id": "allen", "label": "Allen" }],
      "multiSelect": true,
      "created_at": "2026-11-10T09:00:00.000Z",
      "updated_at": "2026-11-10T09:00:00.000Z"
    }
  ],
  "glance": {
    "waiting": [{ "title": "Employee management analytics for Judy (#1764)", "who": "Allen's re-review", "link": "https://github.com/ROWSHR/rows-backend/pull/1764" }],
    "tickets": [{ "id": "ROWS-5067", "title": "Engineering Health Portal: align weeks", "status": "In Progress", "link": "https://linear.app/rows/issue/ROWS-5067" }],
    "others": [{ "title": "Payroll tax tiers from seed files (#1800)", "author": "Allen", "who": "Your review requested", "link": "https://github.com/ROWSHR/rows-backend/pull/1800", "base": "payroll", "head": "ROWS-5331-tax-tiers", "hot": true }]
  }
}
/* BOARD-JSON-END */
;
```

- `title` is optional in the file (answered and older cards lack it) but `ab raise` requires it: a short topic, one line, at most 60 characters, the same title that heads the chat card. The card shows it in bold as its first line, across the full width above the context; a card without it (or with a blank one) shows no title line and reads exactly as before. Fill old open cards with [backfill-titles](#backfill-titles).
- `context` is optional in the file (older cards lack it) but `ab raise` requires it: 1 to 3 plain sentences saying what the item is and what happened. The card shows it first, above the question; a card without it shows no context line.
- `answer` is optional. A decision without one shows in "Needs you". `card_ref` may be `null`. `link` is an optional PR or issue URL stored by `ab raise`. All timestamps are ISO 8601 UTC.
- `created_at` is when the decision was first raised. `updated_at` (optional; `ab` sets it) is when it last changed: equal to `created_at` for a new card, then moved to the time of each re-raise and of the answer. Older cards may lack it (see [backfill-stamps](#backfill-stamps)).
- Each card in "Needs you" shows when it came in, at the right of the question: the newer of the two stamps, in Eastern time (America/New_York). "added 9:14 AM" when `updated_at` is missing or not later than `created_at`, otherwise "updated 2:40 PM". A stamp from another Eastern day adds the date ("updated Nov 12, 2:40 PM"), and from another year the year too ("added Nov 12, 2025, 2:40 PM"). Hovering shows the full date and time. "Today" comes from one shared clock for the whole board that ticks every 60 seconds, so a stamp gains its date within a minute after midnight Eastern, without new board data or a reload. A card with neither stamp usable shows none. The helper is `cardStamp` in `app/src/stamp.ts`.
- `priority` is optional: `"high"`, `"medium"` or `"low"`. Missing (every card raised before priorities existed) means medium, and nothing ever writes it into an existing card on its own. It is set by `ab raise` (see [raise](#raise)), by `ab priority` (see [priority](#priority)), or by tapping the card's priority control (see [Priority on the card](#priority-on-the-card)). A value other than the three is treated as medium by the page.
- `blocking` is optional in the file (cards raised before it existed lack it, meaning unknown) but `ab raise` requires it: `true` only for a blocking card (see [raise](#raise) for the definition). `ab` keeps an open blocking card at `"high"`, so it shows in the High section first.
- `blocks` is the in-flight work a blocking card holds up, like `"PR #1461 hired application guard merge"`. `ab raise` requires it with `"blocking":true` and refuses it otherwise. The card shows it as "Blocks: ..." under the priority control.
- "Needs you" is sorted by priority: high, then medium, then low. Within a level the oldest `created_at` comes first; a card with a missing or unparseable `created_at` comes after the dated cards of its level, and ties keep the file's order. The card numbers follow that order; the heading count is the same. The helper is `sortByPriority` in `app/src/priority.ts`.
- `multiSelect` is optional. `true`: the option buttons toggle and a Submit button (disabled until at least one is picked) sends the picks. Missing or `false`: one click answers.
- `details` is optional: short structure shown under the question, above "After you answer". Keep `question` a short headline and put the rest here. Each entry is a bare string (a bullet; consecutive strings share one list) or a labeled list `{"label": "...", "items": ["..."], "ordered": true|false}` (`ordered: true` numbers the items). See [raise](#raise) for the rules and an example. A card without `details` renders exactly as before.
- Every open decision card shows a free-text field. The optional `allowCustom` boolean can still appear in card data. Send answer and plain Enter both submit trimmed text when the field contains a nonblank answer.
- `answer` is `{answer, answer_label, answered_by, answered_at, custom_text?}` with `answered_by` `"chat"` or `"app"`, in one of three shapes:

  | Shape | `answer` | `answer_label` | `custom_text` |
  | --- | --- | --- | --- |
  | single | option id, e.g. `"merge"` | its label, e.g. `"Merge now"` | absent |
  | multi (`multiSelect: true`) | option ids in option order, e.g. `["cally","allen"]` | labels in the same order, e.g. `["Cally","Allen"]` | absent |
  | custom (free text) | `"custom"` | the trimmed text | the same text |

  ```json
  {"answer":["cally","allen"],"answer_label":["Cally","Allen"],"answered_by":"chat","answered_at":"2026-11-10T09:05:00.000Z"}
  {"answer":"custom","answer_label":"Ask Cally on Monday","answered_by":"chat","answered_at":"2026-11-10T09:05:00.000Z","custom_text":"Ask Cally on Monday"}
  ```
- A decision shows in "Needs you" only if the file has no `answer` for it (of any shape) and Ethan has not answered it in the app. Once the file has an answer, the file wins, even if the app's answer had a different shape.
- The glance feeds the PRs and project tabs. The `waiting` and `others` lists supply PRs, and `tickets` supplies “Tickets with no PR yet.”
- `others` lists other people's open PRs that involve Ethan. Each item is `{"title", "author", "who", "link"}`, all non-blank strings, plus the optional PR fields below: `author` wrote the PR, `who` says what it waits on ("Your review requested", "Allen's fixes"), and `link` is the PR URL (`http://` or `https://`). The row links to the PR (new tab) and shows the title over "`author` · `who`". When the row has no PR feed match, an `author` other than `zedatrix` files it under Review requests (see [PRs tab](#prs-tab)). `others` is optional: a file without it (written before the panel existed) loads, and it counts as empty.
- Every PR item (`waiting` and `others`) may carry `base` and `head` (the PR's base and head branch names, non-blank strings; they pick its PRs tab section) and `hot` (`true` puts a HOT badge on it, see [HOT](#hot)). All three are optional: items without them (the live glance's rows usually carry no branches) load as before and are filed by their title and link instead (see [PRs tab](#prs-tab)).
- Types live in `app/src/data/types.ts`.

## Live updates

The dev server (a plugin in `app/vite.config.ts`, code in `app/server/live.ts`) watches `app/src/data/board.ts` and `app/src/data/todos.ts` and serves what it last parsed:

- `GET /__ab/events`: Server-Sent Events. On connect it sends `event: board` with the whole board as JSON, then `event: todos` with the whole to-do list as JSON, then one more `event: board` or `event: todos` with the whole file after every change to it, and a `: ping` comment every 15 seconds.
- `GET /__ab/board`: the same board JSON (`Cache-Control: no-store`).
- `GET /__ab/todos`: the same to-do list JSON (`Cache-Control: no-store`); 503 until `todos.ts` has parsed once (the stream then has no `todos` event yet either).
- `GET /__ab/usage`: Usage snapshots from `data/usage.json` (`Cache-Control: no-store`).

It watches the folder rather than the files, so `ab`'s write-temp-then-rename does not lose the watch, and also checks each file's size and modified time every 500 ms as a backstop. A change is read 100 ms after the last write. If the text between the markers does not parse (a half-written file, or a bad hand edit), the page keeps the last good version, the terminal prints a warning (`board.ts not applied yet: ...` or `todos.ts not applied yet: ...`), and the file is read again until it parses.

The page renders from that feed. If the stream drops, it polls `/__ab/board` and `/__ab/todos` every 2 seconds until the stream is back, and it also refetches when the window regains focus or the tab becomes visible. Edits to `board.ts` and `todos.ts` do not go through Vite's hot reload, so a change never re-runs the app's code; text typed in another card or an open to-do stays put. A full reload still shows the latest files.

```sh
curl -s http://127.0.0.1:8085/__ab/board        # the board the page is showing
curl -s http://127.0.0.1:8085/__ab/todos        # the to-do list the page is showing
curl -sN http://127.0.0.1:8085/__ab/events      # watch the stream (Ctrl+C to stop)
```

## PR feed

The dev server also fetches Ethan's open pull requests from GitHub itself (code in `app/server/feed.ts`, types in `app/src/feedTypes.ts`), so PR data no longer has to come through `ab glance`. It only reads: nothing is written to GitHub, `board.ts` or `todos.ts`.

- **PR data** includes the title, author, repo, base and head branch, head commit OID (`head_oid`), creation time (`created_at`), review decision, individual reviewers, CI counts, up to 100 labels, GitHub's `totalCommentsCount`, and lines added and removed. A PR is `mine` when its author is the signed-in user. Older cache rows can lack `head_oid` and `reviewers`.
- **Reviewers** come from `latestOpinionatedReviews` (up to 20), falling back to `latestReviews` (up to 20) and then to pending `reviewRequests` (up to 10). The feed excludes the PR author and records whether each reviewer reviewed the current head and has a pending request.
- **Human reviews and threads** use the GitHub author type and login. `Bot` accounts, logins ending in `[bot]`, and the tool accounts in `NOT_HUMAN` (including Cursor and Linear Code) are excluded. Fleet signatures such as `Cally:` and `-- Six` only filter posts made under the feed viewer's login. For each open human thread, the feed stores its first comment, trimmed to 400 characters, and orders threads newest first.
- **Fetching** starts with the search `org:ROWSHR is:pr is:open archived:false involves:@me`, paged 25 at a time with a cursor (up to 8 pages). The search returns the viewer, rate limit, and up to the last 100 thread IDs and their resolution flags per PR. After paging, the feed uses GraphQL `nodes(ids: ...)` to fetch the first comment on each open thread in batches of up to 100 IDs, with up to five batches per poll. `unresolved_more` flags PRs whose thread lookup is incomplete. CI uses the check rollup's per-state counts.
- **Estimated cost.** Each search page has 1 search connection plus 7 per PR (labels, review requests, latest reviews, latest opinionated reviews, review threads, commits and check contexts). For 25 PRs, `1 + 25 × 7 = 176`, or `ceil(176 / 100) = 2` points per page. Each second-phase batch costs about 2 points (up to about 10 per poll). The feed sums GitHub's reported costs across both phases and takes the quota from the final response.
- **When**: once when the dev server starts listening (`npm run dev`; not a Vite server in middleware mode, such as vite-node or the tests), then every 120 seconds; a run never overlaps another. A failed run keeps the last good PRs, sets `github.error`, and waits 2, 4, 8, 16, then 30 minutes (until a run succeeds). The GraphQL budget (5000 points an hour) is shared with other bots, so, until the rate limit's `resetAt`: with fewer than 1500 points left, runs are 360 seconds apart (a run starts no sooner than 6 minutes after the last one ended); with fewer than 500 left, runs pause until `resetAt`. The page can also ask for a run out of turn with [POST /__ab/feed/refresh](#post-__abfeedrefresh).
- **Log**: `pr-feed: ok prs=<n> pages=<p> cost=<c> remaining=<r>` or `pr-feed: error <first line of the error>`. Cost includes search pages, repository and PR lookups, and thread batches. A failed Linear lookup adds a short `pr-feed: Linear …` line. Credentials and request headers stay out of the log.
- **Hotfix tickets** come from a read-only Linear query. The feed includes the ticket ID, URL, title, Linear status name, completion flag, and associated Rows backend and frontend PRs. A PR matches by a whole ticket ID in its title or head branch, or by a GitHub PR attachment on the Linear ticket. The feed includes tickets with no PRs and includes open, merged, and closed-unmerged PRs. It looks up at most 40 additional attached PRs by number per run.
- **Cache**: the last good feed is written to `app/.pr-feed.json` (gitignored; temp file then rename) and read at start, so the page has PRs before the first run ends. Older caches without `hotfix_tickets` still load. The feed in memory is the source of truth.
- **Route**: `GET /__ab/feed` answers the feed as JSON (`Cache-Control: no-store`, same Host and Origin checks as `/__ab/board`): `{ fetched_at, github: { ok, login, error, last_ok }, rate_limit: { cost, remaining, limit, resetAt, pages }, prs: [...], hotfix_tickets: [...] }`. Before the first run and with no cache it is the empty feed (`fetched_at: null`, `prs: []`).
- **Stream**: `/__ab/events` sends `event: feed` with the same JSON after `board` and `todos` on connect, and again after every run that changed it.
- **Off switch**: `ACTION_BOARD_FEED=off` (in the environment or `app/.env.local`) stops the fetching; the route and the event still serve the cached feed. The tests never fetch: under vitest the timer does not start, and `app/test/feed.test.ts` drives the feed with a fake `gh`.

```sh
curl -s http://127.0.0.1:8085/__ab/feed         # the PR feed the server last fetched
```

### POST /__ab/feed/refresh

Asks the feed for a run now. The page calls it when PRs, Payroll project or Documents Project opens, and when the window regains focus or becomes visible while one of those tabs is shown; the page asks at most once every 30 seconds and ignores a failed call. The body is empty or a small JSON value (at most 256 bytes), and is ignored. The server starts no run when one is in flight (`"in-flight"`), when the last run started less than 60 seconds ago (`"debounced"`), when the quota guard or an error backoff says to wait (`"quota"`), or when the feed is not running (`"off"`: `ACTION_BOARD_FEED=off`, or a server that does not listen). It answers at once, without waiting for the run; the `feed` event brings the result. The 120-second timer restarts after a run it started. Same guards as [POST /__ab/hot](#post-__abhot): POST only (405), local Host and Origin only (403), a content type other than `application/json` (or a body without one) is 415, bad JSON or a bigger body 400; refusals answer `{"ok":false}`.

```sh
curl -s -X POST http://127.0.0.1:8085/__ab/feed/refresh
# {"ok":true,"started":true}   or   {"ok":true,"started":false,"reason":"debounced"}
```

## PRs tab

The “PRs” tab has two groups of views.

- **Needs your action** contains Tier 3 Reviews, Hotfixes, and Review requests.
- **Lookup / reference** contains Non-payroll PRs, Tickets with no PR yet, Other repos, and Additional GitHub PRs.

Payroll and Documents PRs appear in their respective project tabs. Tier 3 Reviews also includes project PRs that need Ethan’s approval. “Ready for you” requires at least two other human approvals and Cally’s posted `APPROVED` review, all at the current head. The old `#prs/payroll` hash opens the default Tier 3 Reviews view.

The PR sections hold PRs from both `waiting` (Ethan's PRs) and `others` (other people's PRs that involve him). Hotfixes groups PRs under Linear tickets and includes standalone open hotfix PRs. Other PR rows show their title, who line, and a label naming their source, “Waiting on others” or “Others' PRs with you.” A row from a repo outside `rows-backend` and `rows-frontend` shows the repo name in a chip after its title. Each section heading shows its count. The PRs heading counts the PR lists and Hotfixes. Tier 3 Reviews and tickets with no PR have their own counts. An empty section shows “Nothing here.”

Glance rows join to the [PR feed](#pr-feed) by `link`, ignoring case, a trailing slash, a `#fragment` or `?query`. Hotfixes can also come directly from the feed. Remaining feed-only PRs that involve Ethan appear in Additional GitHub PRs.

PRs grouped under a Linear hotfix ticket appear under that ticket. Remaining PRs go to the first section whose rule matches. Its author is the feed's when the row has a feed match, else, for an `others` row, the row's own `author` (`waiting` rows are Ethan's own). Its `base` and `head` are the row's own when it has them, else the feed's; its repo is the feed's, else the one in its link (`https://github.com/ROWSHR/<repo>/pull/...`); a row with no repo at all (no feed match, no such link) counts as `rows-backend` / `rows-frontend`, so it files as before. Logins, branch and repo names are trimmed and compared without case.

| Section | Rule |
| --- | --- |
| Hotfixes | open manually tracked PRs or open PRs with a GitHub or Linear hotfix label match in `rows-backend` and `rows-frontend`, at any base and regardless of author |
| Review requests | the author differs from the feed's `github.login` (`zedatrix` until the feed has said) |
| Other repos | the repo is not `rows-backend` or `rows-frontend` (such as `crm` and `app-deployment-automation`), including ordinary PRs into `main` |
| Hotfixes | `base` is `main` or `master`, or starts with `release-`, `hotfix` or `hot-fix`, or `head` starts with `hotfix/` or `hot-fix/` |
| Non-payroll PRs | remaining PRs after project PRs and the other views are handled |

Other repos exists because `rows-backend` and `rows-frontend` (`MAIN_REPOS` in `app/src/prs.ts`) have `dev` as their trunk, so a PR into `main` there is a hotfix, while repos like `crm` and `app-deployment-automation` use `main` as their only trunk: their ordinary PRs into `main` (such as app-deployment-automation #7, "Redact sensitive request payload fields sent to Nightwatch", and crm #57) go to Other repos rather than Hotfixes.

Standalone PRs in each section are in the same order: HOT PRs first (the board's `hot` map entry when there is one, so an explicit unhot wins, else the item's own `hot`); then PRs by when they were opened (the feed's `created_at`), oldest first, equal times by PR number (the feed's, else the link's `/pull/<n>`), lowest first; then the rows with no `created_at` (no feed match) in the order they came (`waiting` in file order, then `others` in file order). The helpers are `isReviewRequest`, `classifyPr`, `sortPrRows` and `prSections` in `app/src/prs.ts`.

### Hotfixes

Each Linear hotfix ticket has a parent row with its identifier and title linked to Linear, and a chip for its Linear status. Under it, PRs show their repo, number and GitHub link, target branch, and state. Open PRs come first, then merged PRs newest merge first, then closed-unmerged PRs. Tickets with no matches show “No PRs yet.”

A ticket is **Ready** once any associated PR has merged into `main` or `master`. Ready tickets stay visible until cleared. Ready tickets sort first, followed by tickets with open PRs, then by descending ticket ID within each group. The panel count includes each visible ticket and each standalone PR once.

Open Rows backend and frontend PRs that qualify as hotfixes and have no matching ticket in the feed show “No Linear ticket.” Pins from `ab hotfix-track`, hotfix branch rules, and GitHub or Linear hotfix label matches can qualify a PR. Label matching lowercases the name and removes characters outside `a-z`, so `Hotfix ⚠️`, `hot fix 🌶️`, and `HOT-FIX` all qualify. A PR already associated with a ticket stays with that group even after the ticket is cleared. Older feeds without ticket data show the qualifying open PRs as standalone rows.

Click **Done** or **Dismiss** on a ticket or standalone PR to hide it immediately. The row returns with an inline error if saving fails. Both actions affect only this board and persist across refreshes and server restarts. The page reads the saved state on mount and on PR feed events.

To enable Linear lookups, save a read-only Linear personal API key in the Settings tab. The feed includes active hotfix issues and hotfix issues completed within the last 90 days, excluding canceled issues. The feed reads the key on its next run and reports the lookup status and number of matching issues. GitHub continues to refresh when Linear is disabled or unavailable. An existing `LINEAR_API_KEY` in `EnvironmentVariables` in the `com.ethan.actionboard` launchd plist works as a fallback. [Settings tab](#settings-tab)

#### GET and POST /__ab/hotfix/state

GET returns `{"done":[...],"dismissed":[...]}` with `Cache-Control: no-store`. POST accepts exactly `{"key":"ROWS-6119","action":"done"}` with `action` set to `done`, `dismiss`, or `restore`, and returns `{"ok":true,"done":[...],"dismissed":[...]}`. The key is an uppercase Linear ticket ID or a lowercase canonical GitHub PR URL for `ROWSHR/rows-backend` or `ROWSHR/rows-frontend`. Restore clears both marks for that key.

The route accepts local hosts and origins, returning 403 for foreign requests, 405 for unsupported methods, 415 for non-JSON POSTs, and 400 for invalid POST bodies or bodies over 8 KB. Writes atomically replace the gitignored `app/.hotfix-board-state.json` with owner-only permissions. The file has `done` and `dismissed` maps from keys to ISO timestamps. Missing or corrupt state is treated as empty. These actions use local storage on the dev server and make no GitHub or Linear requests.

### Chips and details

A row with a feed match shows small chips under its title (they wrap on narrow screens; each says its fact in words, so none depends on color alone):

- **Open items** (dark text on amber) list each standing change request as “changes requested by <Name>”, followed by failing checks and “1 open thread” or “N open threads”. An outstanding request for that reviewer adds “ · re-review requested”. A review on an older head with no outstanding request adds “ · pushed since, not re-requested”. “N+ open threads” signals an incomplete thread lookup.
- **CI**: "CI passing" (green), "CI failing" (red), "CI pending" (amber); no chip when the PR has no checks.
- **Labels**: each GitHub label by name, tinted with its GitHub color (the text keeps the page's color, so it stays readable).
- **Comments**: "1 comment" / "N comments"; hidden at 0.
- **Lines**: "+A −D", added in green and removed in red; hidden when both are 0.

The chevron button (“Show details”) opens the reviewer list, with change requests first, then pending requests, comments, approvals and dismissals. Each review can show the older head's short commit OID and whether re-review was requested. The open-thread section shows the author, file path and first comment as plain text, with a “View on GitHub” link for `https://github.com/...` URLs. An empty detail reads “No human reviews or open threads.” Open rows stay open through live updates, keyed by link.

Under the grid a line reads "Last updated 3:49 PM ET" (the feed's `fetched_at`, Eastern time), and when the last run failed, "GitHub feed error: <message>, showing last good data". The data is at most about 2 minutes old while the feed runs normally (every 120 seconds; 360 seconds under 1500 GraphQL points left; paused under 500; after errors, 2, 4, 8, 16 then 30 minutes), and the tab asks for a fresh run with [POST /__ab/feed/refresh](#post-__abfeedrefresh) when it is shown and on focus. The page follows the `feed` event on `/__ab/events`, fetches `/__ab/feed` at start, polls it every 10 seconds while the stream is down, and refetches when the window regains focus (`app/src/usePrFeed.ts`). A feed of the wrong shape is ignored, and odd fields on a PR are coerced (`normalizeItem` in `app/src/prFeed.ts`).

### HOT

A HOT PR shows a red-orange "HOT" badge (the text "HOT", so it never depends on color alone) and sorts first in its section; HOT PRs keep the order above among themselves. Whether a row is HOT comes from the board's `hot` map first: an entry for the row's canonical link (trailing slash, query and fragment dropped, any case) decides, `"hot": false` included, so an explicit unhot wins over a glance item that still says `"hot": true`; only a row with no entry falls back to its own `"hot": true` (`isHot` in `app/src/prs.ts`). The badge's tooltip says who marked it and when ("HOT by ethan 10:04 AM ET").

Every standalone PR row has a flame button beside its title, outside the row link: an outline flame when off, a solid orange one when on (`aria-pressed`, labeled "Mark HOT" / "Remove HOT", its tooltip the latest mark's who and when). A click posts `{"url":<canonical link>,"hot":<the opposite>}` to [POST /__ab/hot](#post-__abhot) and shows the change at once; the button is disabled until the reply, a failure rolls the row back with a short inline error, and the live board feed then confirms it with no reload. It keys only on the PR URL, so it works on any row. Mark one from the shell with [hot](#hot-and-unhot) and clear it with [unhot](#hot-and-unhot). HOT lives only on the board: the flame and `ab` never add a GitHub label or call `gh`.

The explicit toggles (`ab hot` / `ab unhot`, and the PRs tab's flame through [POST /__ab/hot](#post-__abhot)) are kept in the board's top-level `hot` map, keyed by the canonical PR URL `https://github.com/ROWSHR/<repo>/pull/<n>` (no trailing slash, query or fragment):

```json
"hot": {
  "https://github.com/ROWSHR/rows-backend/pull/1764": { "hot": true, "by": "ethan", "at": "2026-11-26T15:04:05.000Z" },
  "https://github.com/ROWSHR/rows-backend/pull/1800": { "hot": false, "by": "cli", "at": "2026-11-26T15:10:00.000Z" }
}
```

`by` is who toggled it (`ethan` from the page, `cli` by default from `ab`), `at` when (ISO 8601 UTC). An unhot is kept as `"hot": false`, not deleted, so it sticks. The map is optional (older files have none) and works for any ROWSHR PR, including a feed row with no glance item yet. A glance PR whose link has an entry also carries it as `hot` (set or removed), `hot_by` and `hot_at`.

`ab glance` replaces the whole glance, then applies the map: an incoming PR whose canonical link has an entry gets that entry's state, whatever the input or the old file said, so an explicit unhot sticks against a glance that re-hots the PR, and an explicit hot sticks against a glance that leaves it out. A PR with no entry keeps the older rules: an explicit `"hot": false` (or `true`) in the glance input wins, else an incoming PR with no `hot` key whose `link` was hot in the file stays hot.

Every real change (not a toggle to the state it already has) also appends one line to the event log, `data/events.jsonl` in the repo (`~/action-board/data/events.jsonl`; `AB_EVENTS_FILE` overrides it; the folder is created as needed and ignored by git):

```json
{"at":"2026-11-26T15:04:05.000Z","kind":"hot","url":"https://github.com/ROWSHR/rows-backend/pull/1764","by":"ethan"}
```

`ab` writes `board.ts` first and the log line after it, in one append. If the append fails, `ab` prints `ab: warning: ...` on stderr and still exits 0; the board keeps the change.

#### POST /__ab/hot

The PRs tab's flame. The body is exactly `{"url":"https://github.com/ROWSHR/<repo>/pull/<n>","hot":true|false}` (a trailing `/`, `?query` or `#fragment` is allowed and dropped). The server runs `node <AB_BIN> hot|unhot <url> --by ethan` (no shell, 15 second timeout) with `AB_FILE` set to its own `src/data/board.ts`, `AB_EVENTS_FILE` to the event log (`AB_EVENTS_FILE` from its environment, else `../data/events.jsonl` next to the app folder) and `AB_NO_SERVER=1`. `by` is fixed on the server: a body with any other key, `by` included, is refused. Same guards as `/__ab/todo`: POST only (405), a local Host (403), a local Origin when one is sent (403), `Content-Type: application/json` (415), a JSON object body of at most 4 KB with exactly `url` (a ROWSHR pull URL) and a boolean `hot` (400). It answers `200 {"ok":true,"mark":{"hot","by","at"},"changed":<bool>}` (`changed` is false when the PR already had that state: nothing written, no event), and otherwise `{"ok":false}` with 400 (`ab` exit 2) or 502 (anything else, including the timeout).

```sh
curl -s -X POST http://127.0.0.1:8085/__ab/hot -H 'Content-Type: application/json' \
  -d '{"url":"https://github.com/ROWSHR/rows-backend/pull/1764","hot":true}'
# {"ok":true,"mark":{"hot":true,"by":"ethan","at":"2026-11-26T15:04:05.000Z"},"changed":true}
```

#### GET /__ab/hot-log

The event log as `{"events":[{"at","kind":"hot"|"unhot","url","by"},...]}`, oldest first, at most the newest 500. `?since=<ISO 8601 date-time>` keeps only events with `at` after it; leave it out for all. A local Host (403) and Origin (403) only, GET only (405), `Cache-Control: no-store`; a `since` that is not an ISO date-time is 400. A missing log is `{"events":[]}`; lines that do not parse are skipped. (`/__ab/events` is the live stream, not this log.)

```sh
curl -s http://127.0.0.1:8085/__ab/hot-log
curl -s 'http://127.0.0.1:8085/__ab/hot-log?since=2026-11-26T15:00:00Z'
```

## To-do list

The Board's "To-do" panel, under "Needs you", is Ethan's to-do list (it replaces Todoist). It is a single list: no recurring to-dos, no other lists, no labels.

The data is `app/src/data/todos.ts`, the same marker approach as `board.ts`: everything between `/* TODOS-JSON-START */` and `/* TODOS-JSON-END */` is one JSON object. Change it only with the `ab todo-*` commands (see [todo-add](#todo-add) and the sections after it); the page writes through them too.

```json
{
  "updated_at": "2026-11-26T19:00:00.000Z",
  "items": [
    {
      "id": "call-fuchs",
      "name": "call Fuchs",
      "description": "Ask about the lease renewal",
      "priority": "urgent",
      "comments": [{ "id": "c-1a2b3c4d", "text": "Left a voicemail", "author": "Six", "at": "2026-11-26T20:05:00.000Z" }],
      "created_at": "2026-11-26T19:00:00.000Z",
      "updated_at": "2026-11-26T20:05:00.000Z"
    },
    {
      "id": "find-the-lease-pdf-4f9a2c",
      "name": "Find the lease PDF",
      "priority": "medium",
      "parent_id": "call-fuchs",
      "comments": [],
      "created_at": "2026-11-26T19:01:00.000Z",
      "updated_at": "2026-11-26T19:30:00.000Z",
      "done_at": "2026-11-26T19:30:00.000Z"
    }
  ]
}
```

| Field | Rule |
| --- | --- |
| `id` | lowercase kebab, 3 to 81 characters, unique. `todo-add` makes one from the name plus 6 random hex characters (`call-fuchs-4f9a2c`) unless one is given |
| `name` | non-blank, one line, at most 200 characters, stored trimmed |
| `description` | optional, at most 4000 characters, stored trimmed |
| `priority` | `"urgent"`, `"high"`, `"medium"` (the default) or `"low"` |
| `parent_id` | optional: makes it a subtask of that to-do, which must exist and be top-level (one level deep only) |
| `comments` | `[{"id","text","author","at"}]`, oldest first. `author` is `"Ethan"` from the page and `"bot"` unless a bot names itself |
| `created_at`, `updated_at` | ISO 8601 UTC, set by `ab`; every change moves `updated_at` |
| `done_at` | ISO 8601 UTC, when it was completed. A to-do is done exactly when it has `done_at` |

The Board keeps one running list of open to-dos. It sorts by priority (urgent, high, medium, low), then by creation time with the oldest first. Urgent rows have a visible marker.

- Quick add accepts plain text and submits on Enter. Use `!urgent`, `!high`, `!medium`, `!low` or `p1` to `p4` (with or without `!`) to set priority. The first priority token wins. After removing the priority tokens, the remaining text becomes the name, including date and time words. For example, "call Fuchs p1" adds "call Fuchs" at urgent priority.
- Check a to-do to complete it. The collapsed **Done (N)** toggle below the list shows completed items and lets you reopen them.
- Tap a priority chip to cycle through the levels. Expand a row to edit its name, description or priority, add or complete subtasks, or read and add comments.
- Open subtasks show under their open parent. Completing a parent leaves its open subtasks in the running list as separate rows. Completed subtasks appear under **Done (N)**.
- The page saves changes through `POST /__ab/todo`, and edits from `ab` arrive through the live feed (see [Live updates](#live-updates)).

Existing stored `due` values are preserved for compatibility and hidden on the Board.

### POST /__ab/todo

The page's to-do writes. The body is `{"action":"add"|"update"|"comment"|"done"|"reopen", ...}` with that command's keys:

| `action` | Keys | Runs |
| --- | --- | --- |
| `add` | `name`, `description`, `priority`, `due`, `parent_id`, `quick` | `ab todo-add` (`id` is always generated) |
| `update` | `id` and any of `name`, `description`, `priority`, `due`, `parent_id` | `ab todo-update` |
| `comment` | `id`, `text` | `ab todo-comment` with `"author":"Ethan"`, set by the server (the page cannot choose it) |
| `done`, `reopen` | `id` | `ab todo-done`, `ab todo-reopen` |

The server runs `node <AB_BIN> todo-<action> '<the other keys as JSON>'` (no shell, 15 second timeout) with `AB_FILE` and `AB_TODOS_FILE` set to its own `src/data/board.ts` and `src/data/todos.ts` and `AB_NO_SERVER=1`, so the write goes through `ab`'s lock and checks like every other write. The route has the same guards as `/__ab/priority`: POST only (405), a local Host (403), a local Origin when one is sent (403), `Content-Type: application/json` (415), and a JSON object body of at most 16 KB with a known `action`, only that action's keys and a non-empty string `id` where needed (400). It answers `200 {"ok":true,"todo":{...}}` (the to-do as `ab` stored it) when `ab` exits 0, and otherwise `{"ok":false}` with 400 (`ab` exit 2: a refused value), 404 (exit 5: no such to-do) or 502 (anything else, including the timeout). It never returns `ab`'s error output.

## Holds tab

Holds lists Ethan's active pauses on PRs and tickets and lets him lift them. Open it from the Board's active hold count.
Each hold has a Message Six box (Ethan, Dec 7 2026, 4:03 PM), as do the CRM Project, Documents Project and Payroll project rows; decision cards do not, they use the free-text answer.
The dev server reads the Worker token from `~/.config/fleet-holds/token` by default.

## Usage tab

Usage shows weekly included usage, on-demand spend, and Grok Bot shares for payroll and everything else. It also shows bot, routine, and activity breakdowns, a daily grid, and spend history. The box snapshot sync writes `data/usage.json` from saved usage reports. The board refreshes it every five minutes while Usage is open.

Dollar estimates apply reported shares to the on-demand billing total. That total covers Grok Bot and Cursor together.

## Settings tab

Open Settings (`#settings` or Cmd-9) to save, replace, or clear keys such as `LINEAR_API_KEY`. Each row shows whether the setting is set and where its value comes from. Saved secret values stay hidden.

The board stores settings on this Mac in `app/.settings.local.json` with mode `0600` (owner read/write only). The settings file takes precedence over environment variables. Clearing a saved value restores the environment fallback if one exists. To clear an environment value, remove it from the launchd plist or shell environment and restart the board.

To add a setting, add one entry to `SETTINGS` in `app/server/settings.mjs` with its key, label, description, and `secret` flag. The API and Settings tab derive their rows and validation from the registry. Non-secret entries show their current values in editable text fields. Server code can read the effective value with `getSetting`.

## Tab shortcuts

Cmd-1 opens Board, Cmd-2 opens PRs, Cmd-3 opens Payroll project, Cmd-4 opens Documents Project, Cmd-5 opens CRM Project, Cmd-6 opens Brachie hotfixes, Cmd-7 opens Holds, Cmd-8 opens Usage, and Cmd-9 opens Settings. The numbers follow the tab list (`TABS` in `app/src/Tabs.tsx`) up to Cmd-9. Only Cmd plus a digit counts (no Shift, Option or Ctrl), a digit past the last tab does nothing, and the shortcut is ignored while the cursor is in a text field, textarea, select or contenteditable, so typing is never interrupted. Switching this way is the same as clicking the tab, so the hash updates too.

In Chrome and Safari, Cmd-1..9 are reserved for the browser's own tab switching, so the page usually never sees them there; the handler works wherever the browser lets the key through, and always in the [Desktop app](#desktop-app) through its Go menu. There is no other key combination.

Code: `app/src/tabKeys.ts` (`tabIndexForKey`, `isEditableTarget`) and the keydown listener in `app/src/Tabs.tsx`, which also sets `window.actionBoardTabs` (`labels()`, and `select(i)`, which returns false and does nothing while a field has focus or for an index out of range) for the desktop app.

The URL hash preserves the selected tab on reload. `#prs` opens PRs, `#payroll` opens Payroll project, `#documents` opens Documents Project, `#crm` opens CRM Project, `#brachie` opens Brachie hotfixes, `#holds` opens Holds, `#usage` opens Usage, and `#settings` opens Settings. An empty or unrecognized hash opens Board. The tabs follow the ARIA tabs pattern (`role="tablist"`/`"tab"`, `aria-selected`). Tab focuses the selected tab, and the arrow keys, Home and End move between tabs. The Board stays mounted while another tab shows, so typed answers and open to-dos survive a switch.

## Global search

Press Cmd-K on Mac or Ctrl-K elsewhere to search Board, PRs, Payroll project, Documents Project, and CRM Project from any tab, even while a text field has focus. Select a result to jump to it, or press Esc to close search. Cmd-F and Ctrl-F keep their normal browser find-in-page behavior.

## Payroll project tab

The "Payroll project" tab shows the payroll project in Linear ([ROWS-2628](https://linear.app/rows/issue/ROWS-2628)) as one table, one row per milestone: Milestone | Done | In progress | Left | Total. Each milestone name (for example "M1 NCS connection and links", with its ticket id "ROWS-5231" in small type) links to its Linear ticket in a new tab. A completion bar beneath each milestone shows how many tickets are done and the percentage. The bold "All milestones" row at the bottom is the sum of the rows; it is computed by the page, not stored. Above the table: "Left includes in progress. Duplicate and canceled tickets excluded." and "Last updated <time> ET", the file's `updated_at` in Eastern time (America/New_York), for example "Nov 23, 2026, 1:35 PM ET".

The **Pull requests** table spans the full width at the bottom, below the milestones and **Testable in the UI**. It shows open Payroll PRs from the board and GitHub feed, newest update first, with author, CI and review status. Payroll signals include the target or head branch, the Payroll ticket-code title prefix, a project or testable ticket ID, a testable PR link, or a Payroll label.

The data is `app/src/data/payroll.ts`, the same marker approach as `board.ts`: everything between `/* PAYROLL-JSON-START */` and `/* PAYROLL-JSON-END */` is one JSON object. Change it with [payroll-refresh](#payroll-refresh), not by hand.

```json
{
  "updated_at": "2026-11-23T18:35:00.000Z",
  "parent": { "id": "ROWS-2628", "url": "https://linear.app/rows/issue/ROWS-2628" },
  "milestones": [
    { "key": "M1", "id": "ROWS-5231", "title": "NCS connection and links", "url": "https://linear.app/rows/issue/ROWS-5231", "done": 17, "in_progress": 0, "left": 1, "total": 18 }
  ]
}
```

- Counts leave out duplicate and canceled tickets. `left` includes `in_progress`, so `done + left = total`.
- `updated_at` is ISO 8601 UTC. `url` is `https://linear.app/rows/issue/<id>`.

Milestone counts and testable items update through Vite's hot module reload. When `payroll.ts` or `payroll-testable.ts` changes, Vite reloads that module and the tab in every open tab re-renders in place, without a page reload and without re-running the Board's code. A reload also shows the latest file.

### Testable in the UI

Below the milestone table, "Testable in the UI" lists work Ethan can try on payroll-dev now, one card per ticket, newest `added_at` first (an unparseable stamp goes last; ties keep the file's order). The heading carries a count, then "Last updated <time> ET" (the file's `updated_at`, same Eastern format as the table). Each card shows:

- the title, in bold, with a small "new" badge when `added_at` is within the last 24 hours. The badge runs on the board's shared clock (`useNow`, ticks every 60 seconds), so it drops off on its own without new data or a reload;
- where: a page path links to `https://payroll-dev.rowstest.com<path>`, a full URL links as written;
- how to test;
- when the item became testable, in Eastern time, when `testable_at` is available;
- the milestone ("M8 Approvals, notes and documents", from `payroll.ts`, linking to its Linear ticket; an id not in `payroll.ts` shows as the raw id, linking to Linear), the ticket (linking to `https://linear.app/rows/issue/<ticket>`) and "PR" (linking to `pr_url`).

Every link opens in a new tab (`target="_blank" rel="noopener"`). An empty list shows "Nothing testable yet." Code: `app/src/TestableSection.tsx` (the section), `app/src/testable.ts` (link, sort and "new" helpers).

The data is `app/src/data/payroll-testable.ts`, everything between `/* TESTABLE-JSON-START */` and `/* TESTABLE-JSON-END */`. Change it with [payroll-testable](#payroll-testable), not by hand.

```json
{
  "updated_at": "2026-11-24T15:00:00.000Z",
  "items": [
    {
      "title": "Payroll documents modal",
      "where": "/payroll/123/documents",
      "how_to_test": "Open a payroll, click Documents and upload a PDF.",
      "milestone": "ROWS-5684",
      "ticket": "ROWS-6001",
      "pr_url": "https://github.com/ROWSHR/rows-frontend/pull/1900",
      "added_at": "2026-11-24T14:30:00.000Z",
      "testable_at": "2026-11-24T14:30:00.000Z"
    }
  ]
}
```

| Field | Rule |
| --- | --- |
| `title` | non-blank, one line, plain words |
| `where` | a page path starting with `/` (no spaces), or a full `https://payroll-dev.rowstest.com/...` URL |
| `how_to_test` | non-blank, at most 300 characters |
| `milestone` | `ROWS-<n>`; not required to be in `payroll.ts` |
| `ticket` | `ROWS-<n>`, unique in the list (the key for upsert and remove) |
| `pr_url` | starts with `https://github.com/` |
| `added_at` | ISO 8601 with a zone, stored as UTC. Optional on input: a ticket already in the file keeps its stored one, a new ticket gets now |
| `testable_at` | Optional ISO 8601 time with a zone, stored as UTC. A stored timestamp takes precedence, followed by the supplied time, then the current time. |

## Documents Project tab

The Documents Project tab shows the Library Feature epic, its Done, In progress, Left and Total counts, and a completion bar. The child tickets link to Linear and appear in progress first, then to do, then done, in ticket-number order within each group. See [Library Feature (ROWS-5349)](https://linear.app/rows/issue/ROWS-5349/library-feature).

The **Pull requests** table spans the full width at the bottom, below the epic and its tickets and **Testable in the UI**. It shows open Documents PRs from the board and GitHub feed, newest update first, with author, CI and review status. PRs can match the epic or a child ticket ID, a Documents or Library branch, or a Documents or Library label.

The data in `app/src/data/documents.ts` and `app/src/data/documents-testable.ts` hot-reloads when either file changes. Use [documents-refresh](#documents-refresh) to update the epic and tickets and [documents-testable](#documents-testable) to update the shared "Testable in the UI" section.

## CRM Project tab

The CRM Project tab shows the Symphony team's CRM epic and its child tickets, with counts and a completion bar. Tickets link to Linear and appear in progress first, then to do, then done, in ticket-number order within each group. Use `crm-refresh` to update the epic and tickets in `app/src/data/crm.ts`. [CRM epic (SYM-108)](https://linear.app/rows/issue/SYM-108/crm-pipeline-information-gathering-and-follow-up-updates)

## Example: a tracked hotfix project tab

A temporary, locked project for a set of hotfixes someone needs merged, with a link to where the request came from. The PRs still show in the PRs tab's Hotfixes table too. A data file under `app/src/data/` lists only which PRs and Linear tickets to track, with client, purpose and notes, for example two PRs (a fix into `dev` and its `copy_of` copy into the release branch) and two tickets with no PR yet. Locked means no `ab` command writes that file (each refresh rewrites only its own file between its own markers), so edit it by hand; `bin/ab.test.sh` checks glance and every refresh leave it byte for byte, with every PR number and ticket id it listed before.

Status is live. Each feed run (`app/server/feed.ts`, `fetchTrackedPrs`) looks up every listed PR and the original each copy was made from, and `fetchLinearIssues` (`app/server/linearIssues.mjs`) looks up each ticket's status, assignee, priority, open blockers and attached PRs. The Dev, release and Prod columns say whether the fix is on `dev`, the release branch the file names (like `release-v0.1.15`) and `main` (frontend) or `master` (backend): a fix is on a branch when any merged PR in its group (the original and its `copy_of` copies) has its merge commit in that branch, by GitHub's compare (`behind` or `identical`). A PR merged into that branch counts without asking. New hotfix-labeled PRs on the tracked tickets (except ones marked `payroll_tracking`) or on a listed PR's ticket join as Auto rows; one into the release or prod counts as a copy of the single listed fix on its ticket. Each row has a Message Six box (`item_section` `pr` or `ticket`).

## Adding a custom project view

A project view is a tab like Payroll project, Documents Project, CRM Project or Brachie hotfixes, built on the standard project template. For a hand-picked list of PRs and tickets, copy Brachie hotfixes. It is the closest model.

### Files to touch

| File | Change |
| --- | --- |
| `app/src/search.ts` | Add the id to `TabId`. The id is also the URL hash (`#<id>`). |
| `app/src/Tabs.tsx` | Add `{ id, label }` to `TABS`, a `useState` for the panel element, the panel `<div role="tabpanel" id="panel-<id>" className="tabpanel" aria-labelledby="tab-<id>">`, and pass the panel to `<App>`. |
| `app/src/App.tsx` | Add `<id>Panel` to `Panels` and render the tab into it with `createPortal`, passing `renderMessage`. A view that reads the PR feed goes inside `<PrFeedProvider>`. |
| `app/src/PrFeedContext.tsx` | Only if the view reads the PR feed. Add the panel prop and put it in `panels`, so the feed loads when that tab opens. |
| `app/src/<Name>Tab.tsx` | The view. Model it on `CrmTab.tsx` and `EpicSection.tsx`, or on `BrachieTab.tsx` for tracked PRs and tickets. |
| `app/src/<name>.ts` | Types and pure helpers for the list, like `app/src/brachie.ts`. |
| `app/src/data/<name>.ts` | A new file that lists only which items to track. No status. |
| `app/src/styles.css` | Only if needed. For one column, add `#panel-<id> .payroll` to the `#panel-crm .payroll, #panel-brachie .payroll` rule. |
| `app/vite.config.ts` | Only for live items. See [Live status](#live-status-from-github-and-linear). |
| `README.md` | A section for the tab, and the tab in [Tab shortcuts](#tab-shortcuts) (the Cmd-number list and the hash list). The desktop Go menu picks up the new tab by itself. |

The standard project template is: a `kicker` heading with a count, a short note (where the list came from, when it was last updated, feed errors), a progress bar when there is a done count, then tables or lists. Every row links out in a new tab and has a Message Six box from the shared `renderMessage`, like other project rows. Decision cards never get one.

### Lock the list

Put the list in a brand-new file under `app/src/data/`. Each `ab` refresh command rewrites only its own file, between its own markers (`board.ts`, `payroll.ts`, `crm.ts` and so on), so a file that no command owns is never rewritten. Don't reuse another file's markers. Edit the list by hand.

Then add a lock guard to `bin/ab.test.sh`, copied from the Brachie one. It copies every data file plus the new one to a temp folder, runs the real write paths on the copies (glance, every refresh, `todo-add`), checks that a write landed, then checks that the new file is byte for byte unchanged and still lists every id.

### Live status from GitHub and Linear

Don't write a new fetcher. The PR feed (`app/server/feed.ts`, served at `/__ab/feed`, read in the page with `useSharedPrFeed()`) already looks up a tracked list on every run:

- `tracked_prs`, from `fetchTrackedPrs`: each PR's state, draft, base and review, and which of the dev, release and prod branches contain its merge.
- `tracked_tickets`, from `fetchLinearIssues` (`app/server/linearIssues.mjs`): each ticket's status, assignee, priority, open blockers and attached PRs.
- Optional: hotfix-labeled PRs on a ticket in `hotfixTickets` join `tracked_prs` by themselves (`trackedRefs`). Leave a ticket out of `hotfixTickets` to turn this off for it, the way Brachie's `payroll_tracking` does.

The feed takes one tracked set, `tracked: brachieTracked()` in `app/vite.config.ts`. A second view adds its own PRs and tickets to that set, and each tab picks out only its own rows. Watch for Brachie's `autoPrs`: it treats every tracked PR with a ticket that its list does not name as one of its own auto rows, so limit it to Brachie's tickets before you merge the sets. If a lookup fails, the feed keeps the last good rows and reports the failure in `tracked_error`.

### Order

- Tab order is the position in `TABS` in `app/src/Tabs.tsx`. Cmd-1..9 follow that order. To put a view right after Board, insert it second, then update the Cmd-number list in [Tab shortcuts](#tab-shortcuts) and the order checks in `app/test/tabs.test.tsx`.
- Row order is the order of the list in the data file. Brachie's tab shows listed PRs in file order, then auto-included PRs after them. To pin a group at the top, put it first in the file. If the order has to survive sorting, add an explicit `order` field and sort on it in the tab.

### Tests

- A UI test (like `app/test/brachie.test.tsx`) that checks every listed item renders with its link and a Message Six button.
- Feed tests for the live lookups (like `app/test/brachie-feed.test.ts`), using a fake `gh` and no network.
- The lock guard in `bin/ab.test.sh`.
- `app/test/tabs.test.tsx`: the tab list, the `#<id>` hash route, and Cmd-number order.

Run them:

```sh
cd app && npx tsc --noEmit && npx vitest run
cd .. && bash bin/ab.test.sh
```

### Prompt for your own bot

```text
Add a project view called <name> to my Action Board using the standard project template,
following "Adding a custom project view" in README.md. Lock it: put the list in a new file
under app/src/data/ that no ab command owns, and add a lock guard to bin/ab.test.sh.
Get live status from the existing PR feed (tracked PRs and tracked Linear tickets), not a
new fetcher. Put Message Six on every row. Place the tab <after Board | after CRM Project>.
Show my items in this order, with <group> pinned at the top.
Track these PRs: <repo>#<number>, ...
Track these tickets: <ID>, ...
Then run cd app && npx tsc --noEmit && npx vitest run, and bash bin/ab.test.sh.
```

## How Six edits the board

Six changes decisions, the glance and the to-do list only through `bin/ab.mjs` (`ab`). Writing `board.ts` or `todos.ts` directly (the old `node -e` one-liners, or any other script) is no longer the supported path. `ab raise` writes the decision, confirms the live board serves it, and only then prints the chat card, so a decision never exists only in chat.

`ab` reads the block between the markers, makes one change, sets the board's `updated_at`, and writes the file back through a temp file plus rename so Vite never sees a half-written file. It appends one line per change to `app/.ab-log.jsonl`, and one line per clear or restore to `app/.ab-cleared.jsonl`, the tombstones (both two folders above `board.ts`). A clear line is `{"id","reason","at","card"}`, where `card` is the removed decision exactly as it was on the board (lines written before `card` existed have only `id`, `reason` and `at`); a restore line is `{"id","restored":true,"at"}`. An id counts as cleared when its latest line is a clear.

Environment:

- `AB_FILE`: the `board.ts` to edit (default `~/action-board/app/src/data/board.ts`).
- `AB_URL`: the live board (default `http://127.0.0.1:8085`). `raise`, `answer` and `glance` poll `AB_URL/__ab/board` for up to 4 seconds until it serves the change; `open` and `check` compare it with the file.
- `AB_PAYROLL_FILE`: the `payroll.ts` that `payroll-refresh` rewrites (default `payroll.ts` next to `AB_FILE`).
- `AB_TESTABLE_FILE`: the `payroll-testable.ts` that `payroll-testable` rewrites (default `payroll-testable.ts` next to `AB_PAYROLL_FILE`).
- `AB_PATH_FILE` overrides the `payroll-path.json` that `payroll-path` rewrites. The default is next to `AB_PAYROLL_FILE`.
- `AB_TODOS_FILE`: the `todos.ts` that the `todo-*` commands read and write, and that `check` checks (default `todos.ts` next to `AB_FILE`).
- `AB_MAX_HIGH`: how many open high cards `open` and `check` allow before flagging a flood (positive integer, default 10; anything else exits 2).
- `AB_NO_SERVER=1`: skip every live-board request (tests). The change counts as live.
- `AB_EVENTS_FILE`: the hot/unhot event log that `hot` and `unhot` append to (default `data/events.jsonl` in the repo, next to `bin/`). The dev server reads it too, for `POST /__ab/hot` and `GET /__ab/hot-log`.
- `AB_BIN` (read by the dev server, not by `ab`): the `ab.mjs` that `POST /__ab/priority`, `POST /__ab/clear`, `POST /__ab/todo` and `POST /__ab/hot` run. Default: `../bin/ab.mjs` next to the app folder. The local e2e sets it because its app copy lives in a temp folder.

Exit codes:

| Code | Meaning |
| --- | --- |
| 0 | done; also `answer` on a decision that is already answered (prints `"status":"already-answered"` and the existing answer, changes nothing); also `todo-done` on a done to-do and `todo-reopen` on an open one (`"status":"already-done"` / `"already-open"`, nothing changes) |
| 1 | `check` found a problem, or `lint` found a failing or stale open card; also invalid JSON on input or between the markers |
| 2 | bad input or usage, or the board markers are missing; also any `payroll-refresh` refusal (bad JSON, failed check, or a missing or corrupt `payroll.ts`); also any `payroll-testable` or `payroll-path` refusal; also any `todo-*` refusal (bad JSON or value, or a missing or corrupt `todos.ts`) |
| 3 | `raise` wrote `board.ts` but the live board did not serve it within 4 seconds. Do not send the chat card; start the dev server (`cd ~/action-board && ./start.sh`) and raise again |
| 4 | `raise` refused: the id was cleared before (and not restored), or the decision is already answered; `priority` refused: the decision is already answered; `restore` refused: the id is already on the board, or it was cleared without a saved card |
| 5 | `answer`, `clear` or `priority`: no decision with that id; `restore`: nothing to restore for that id; `todo-update`, `todo-comment`, `todo-done`, `todo-reopen`: no to-do with that id; also any writer when the lock stays held over 10 seconds |

Errors go to stderr as `ab: <message>`. The `lint-card` command reports validation results as JSON on stdout.

### raise

Adds a decision, or replaces an unanswered one with the same id in place (same position on the board, keeping its `created_at` even when the JSON passes one). A new decision gets `updated_at` equal to its `created_at`, so the card reads "added"; a replacement gets `updated_at` set to now, so it reads "updated". The JSON comes from the first argument when it starts with `{`, otherwise from stdin (`ab raise < decision.json`).

```sh
node ~/action-board/bin/ab.mjs raise '{"id":"merge-1461","title":"Merge #1461 hired application guard","card_ref":"https://linear.app/rows/issue/ROWS-4382","link":"https://github.com/ROWSHR/rows-frontend/pull/1461","context":"PR #1461 adds the hired application guard, which stops recruiters from moving a hired applicant back into the pipeline. Avi approved the code; Cally asked to review it too but is out until Monday.","question":"Merge the hired application guard now, or wait for Cally?","what_happens_after":"Six merges it and moves ROWS-4382 to Done.","options":[{"id":"merge","label":"Merge now"},{"id":"wait","label":"Wait for Cally"}],"blocking":true,"blocks":"PR #1461 hired application guard merge","checked_against":["https://github.com/ROWSHR/rows-frontend/pull/1461"]}'
```

- Board fields: `id`, `title`, `card_ref`, `link`, `context`, `question`, `details`, `what_happens_after`, `options`, `multiSelect`, `allowCustom`, `priority`, `blocking`, `blocks`, `checked_against`, `created_at`. `title` is required; it is stored trimmed as the first key after `id`, shown bold at the top of the board card, and heads the chat card. A re-raise replaces it with the new JSON's title. Any other field, including `answer` and `updated_at` (`ab` sets it), is refused.
- `raise` and `lint-card` require `checked_against` to be an array of 1 to 30 non-blank strings naming what you checked, such as PR URLs, plan paths or prior card IDs.
- `raise` reads each named PR's state with `gh pr` (GraphQL) and falls back to REST (`gh api`) on a rate limit. When both are rate limited it waits once (at most 5 seconds, or until the reset when sooner) and retries both. Still limited: exit 6, `ab: raise: GitHub rate limit (GraphQL and REST), retry after HH:MM ET`, `board.ts` unchanged. Any other failure to read PR state, or a live board that does not serve the card, is exit 3.
- When supplied, `link` must be a valid PR or issue URL. The CLI stores it trimmed and uses it to fill a missing `card_ref`. The printed card uses `link` first and falls back to `card_ref`.
- Link guard (raise and re-raise alike). A card is named by its `card_ref` when that is a bare PR ref (`#1550`, `rows-frontend#1550`) or a ticket key (`ROWS-1234`, any case); its link is `link`, else a `card_ref` that is itself a URL. `raise` refuses (exit 2, `board.ts` byte-identical) when:
  - a `card_ref` or `link` on GitHub is not exactly `https://github.com/ROWSHR/<repo>/pull/<number>`, or one on Linear is not exactly `https://linear.app/rows/issue/<KEY-N>` (legacy `rowsone` workspace URLs are also accepted). Either may go on with `/` (like `/files` or the issue's title slug), `?` or `#`. Each URL is parsed (not prefix-matched): it must be `https:`, with no `user:password@`, on exactly the host `github.com` / `linear.app`, and its path segments are compared one by one. So `http://`, another org or workspace, an `issues/`, `tree/`, `actions/` or `blob/` path, a missing number, and look-alikes such as `github.com.evil.io` or `linear.app@evil.io` are all refused. (This also covers GitHub Actions run, file and repo links; put those in `context` or `details`.)
  - `card_ref` is a bare PR ref or ticket key and a `link` is given that does not point at the same thing: the kinds must match (a PR ref needs a GitHub PR link, a ticket key a Linear issue link), the PR number must be equal, the repo too when the ref names one (any case), and the ticket key must be equal.
  - A bare PR ref or ticket key can appear in `card_ref` by itself when the card text does not name it. The `card_ref` field also accepts labels such as `"Coolify preview"` and URLs on other hosts.

  Errors on stderr name the field and the expected form. Invalid explicit links use the law q prefix.

  ```text
  ab: raise: law q: link must be a GitHub PR URL of the form https://github.com/ROWSHR/<repo>/pull/<number>, got http://github.com/ROWSHR/rows-frontend/pull/1550 (it must use https://) (NO DECISION CARD WITHOUT ITS LINK)
  ab: raise: law q: link must be a GitHub PR URL of the form https://github.com/ROWSHR/<repo>/pull/<number>, got https://github.com.evil.io/ROWSHR/rows-frontend/pull/1550 (the host must be exactly github.com) (NO DECISION CARD WITHOUT ITS LINK)
  ab: raise: law q: link must be a Linear issue URL of the form https://linear.app/rows/issue/<KEY-N>, got https://linear.app/acme/issue/ROWS-5054 (the workspace must be rows, not acme) (NO DECISION CARD WITHOUT ITS LINK)
  ab: raise: card_ref must be a GitHub PR URL of the form https://github.com/ROWSHR/<repo>/pull/<number>, got https://github.com/ROWSHR/rows-frontend/issues/1550 (it must be a /pull/ URL, not /issues/)
  ab: raise: link PR number 1986 does not match card_ref #1550
  ab: raise: link repo rows-frontend does not match card_ref rows-backend#1550
  ab: raise: link is a Linear issue URL but card_ref #1550 is a PR; use https://github.com/ROWSHR/<repo>/pull/1550
  ab: raise: link ticket ROWS-5055 does not match card_ref ROWS-5054
  ```

  Passing examples: `"card_ref":"rows-frontend#1550","link":"https://github.com/ROWSHR/rows-frontend/pull/1550"`, `"card_ref":"ROWS-5054","link":"https://linear.app/rows/issue/ROWS-5054/emergency-contact"`, `"card_ref":"ROWS-4382"` (no link), `"link":"https://github.com/ROWSHR/rows-backend/pull/1764"` (no `card_ref`: stored as both). The idea and regexes come from Ari Bennett's [agent-board](https://github.com/aribennett1/agent-board) (MIT, see `THIRD_PARTY_NOTICES.md`).
- `id` is lowercase kebab, 3 to 81 characters (`^[a-z0-9][a-z0-9-]{2,80}$`). `context`, `question`, `what_happens_after` and at least one option are required; option ids and labels are required, ids are unique, and `custom` is reserved. `multiSelect` and `allowCustom` must be `true` or `false` when present. `card_ref` defaults to `null`, `created_at` to now.
- Ethan reads each card cold, so `raise` refuses (exit 2, `board.ts` unchanged) one that does not say what it is about. Every error names the field to fix, and all of them are reported at once:
  - `context`: a string of 1 to 3 sentences (a sentence ends at `.`, `!` or `?` followed by a space or the end), at most 600 characters after trimming, with at least 6 words of letters once ids are removed (`ROWS-1234`, any `ABC-123`, `#123`, URLs). Say what the item is in plain words (the feature or screen, not just an id) and what happened that needs Ethan's call. It is stored trimmed.
  - `question` must name the thing (case-insensitive). Refused: `the`, `this`, `that`, `these` or `those` followed by `ticket`, `tickets`, `pr`, `prs`, `pull request`, `issue`, `card`, `bug`, `fix`, `change`, `branch`, `item` or `one`, when that is the end of the question, or comes before punctuation (`?.!,;:`) or one of `is are was were be been should will would can could go get stay need needs has have do does`; the word `it` anywhere; `this` or `that` at the end or before punctuation. "What should happen to the ticket?", "Should the PR be merged?", "Send it back to Brachie?" and "Ship that?" are refused; "Close the emergency contact Address asterisk ticket?", "Close the ticket ROWS-5054 now?" and "Now that the cause is clear, which fixes?" pass. The error quotes the phrase: `question: "the ticket" is vague. Name the thing in plain words, for example "the Emergency contact Address asterisk ticket".`
  - `title` is a short bold topic, like "Payroll guarded write merge order": a non-blank string on one line (no line breaks), at most 60 characters after trimming, with at least two words of letters once ids (as above, plus `PR 123`) and the words `pr`, `ticket` and `issue` are removed. Errors: `title is required: a short bold topic for the top of the card, for example "Payroll guarded write merge order"`, `title must be one line (no line breaks), ...`, `title is 61 chars; keep it to 60 or fewer, ...`, and `title: "ROWS-5054" is only an id. Add plain words saying what it is, for example "ROWS-1234 Emergency contact Address asterisk".`

  A card Ethan can act on:

  ```json
  {"id":"rows5054-close","title":"ROWS-5054 Emergency contact Address asterisk","link":"https://linear.app/rows/issue/ROWS-5054","context":"Ticket ROWS-5054 asks for a required asterisk on the Address field of the employee emergency contact form. Product (Brachie) says Address is optional, so the ticket asks for something product does not want.","question":"Close the emergency contact Address asterisk ticket?","what_happens_after":"Six closes ROWS-5054 with a note pointing at Brachie's call.","options":[{"id":"close","label":"Close ROWS-5054"},{"id":"keep","label":"Keep ROWS-5054 open"}],"blocking":false}
  ```
- `details` is optional. When present it must be a non-empty array; each entry is a non-blank string, or an object with a non-blank string `label`, a non-empty `items` array of non-blank strings, an optional boolean `ordered`, and no other keys. Anything else is refused (exit 2, `board.ts` unchanged). Example:

  ```json
  "details":["Reads CRM contacts nightly",{"label":"Defaults","items":["Sync every 24h","Read-only"]},{"label":"Tradeoffs","ordered":true,"items":["Cheaper","Slower to show changes"]}]
  ```
- A card is blocking only when a named piece of in-flight work (a specific open PR, merge or task being actively driven) cannot move until Ethan answers. Rules or process questions, optional proofs, and cards older than a day or two are not blocking.
- `blocking` is required: `true` for a blocking card, otherwise `false`. A missing or non-boolean value is refused with exit 2 and `ab: blocking is required: true only if a named open PR, merge or task cannot move until this is answered, and then blocks names it; else false`; `board.ts` is unchanged. It is stored on the card. Anything blocking something is the highest priority, so `"blocking":true` stores `"priority":"high"`: with no `priority` or `"high"` it is stored high, and with `"medium"` or `"low"` it is refused (exit 2, `ab: blocking cards are always high priority: ...`, `board.ts` unchanged). Raising an open id again with `"blocking":true` upgrades it to high, never down; with `"blocking":false` the rules below apply as before. Cards raised before this field have no `blocking` (unknown): they stay readable everywhere and are never an error.
- `blocks` names the work a blocking card holds up. With `"blocking":true` it is required: a string of 1 to 200 characters after trimming, stored trimmed. Missing, blank, not a string or longer is refused with exit 2 and `ab: blocking:true needs "blocks" (1 to 200 chars) naming the work it blocks: a card is blocking only when ...`. With `"blocking":false` it is refused with exit 2 and `ab: blocks is only for blocking:true cards: ...`. Either way `board.ts` is unchanged. Raising an open id again with `"blocking":false` drops a stored `blocks`.
- `priority` is optional: exactly `"high"`, `"medium"` or `"low"`. Anything else (another word, another case, a number, `null`) is refused with exit 2 and `ab: priority must be high, medium or low`; `board.ts` is unchanged. A new card raised without it is stored without the field (it counts as medium). Raising an open id again without `priority` keeps the stored one; raising it with `priority` sets it.
- On success it prints `{"ok":true,"board":"live","card":{...}}`; the card has `title`, `context`, `question`, `details` (only when given, as plain text lines: `- item`, `Label:`, `1. item`), `what_happens_after`, the option labels, `multiSelect`, `allowCustom`, `link`, `decision_id`, `priority` (the given or stored one, `"medium"` when there is none), `blocking`, `blocks` (`null` when there is none) and a footer pointing at the board. Six sends that card to chat, and only after a 0 exit.

#### Laws

| ID | Rule | Enforced by |
| --- | --- | --- |
| q | NO DECISION CARD WITHOUT ITS LINK | `ab raise` and `ab lint-card` |

Every PR or ticket named in the title, context, or question needs a matching URL. Supply it in `link`, in a URL-valued `card_ref`, or as a full URL in the card text. PR refs are case-insensitive and include `#123`, `repo#123`, `PR 123`, `PR #123`, `PR123` and `pull 123`. The PR number must match a ROWSHR pull URL, and the repo must match when named. Tickets match the key in a Linear issue URL. Ticket refs in text use 2 to 10 letters before the dash and digits after it. The prefixes `UTF`, `ISO`, `COVID`, `SHA` and `X` are excluded so terms such as `UTF-8` pass.

A missing match or invalid explicit `link` exits 2 and leaves the board untouched. The message starts with `ab: raise: law q:` and says what to fix. Each re-raise validates its own payload.

### lint-card

Use `ab lint-card '<json>'` or `ab lint-card < decision.json` to run the same payload checks as `raise` without accessing the board. This can validate a replay for an ID already on the board. Pass the original raise fields, omitting server-owned fields such as `answer` and `updated_at` from a stored card. A valid payload exits 0 and prints `{"ok":true}`. Invalid payloads exit 2 and print `{"ok":false,"error":"..."}`, with `"law":"q"` on law q refusals.

### answer

Records an answer and sets the decision's `updated_at` to now (its `created_at` stays). `--by chat|app` is required; `--at <ISO>` sets `answered_at` (default now). The answer is one of:

- one option id, for a single-select decision;
- comma-separated option ids, for a `multiSelect` decision (stored in option order; one id is fine too);
- `--custom "<text>"` accepts nonblank free text on any decision and trims it before saving.

It refuses (exit 2, `board.ts` unchanged) an unknown option id, more than one id on a single-select decision, a missing option id, and blank custom text.

Single option, answered in chat:

```sh
node ~/action-board/bin/ab.mjs answer merge-1461 merge --by chat
```

Several options on a multi-select decision (here `notify-1550` from the example above), answered in the app:

```sh
node ~/action-board/bin/ab.mjs answer notify-1550 cally,allen --by app --at 2026-11-10T09:05:00.000Z
```

Free text, when none of the options is right:

```sh
node ~/action-board/bin/ab.mjs answer merge-1461 --custom "Wait until Cally is back on Monday" --by chat
```

It prints `{"ok":true,"status":"answered","live":<true|false>,"answer":{...}}`.

### clear

Removes a decision and records its id as cleared; `raise` refuses that id from then on (exit 4) unless it is restored. `--reason` is required and is stored verbatim in the tombstone's `reason`.

```sh
node ~/action-board/bin/ab.mjs clear merge-1461 --reason "Cally merged it"
```

It prints `{"ok":true,"status":"cleared","id":"merge-1461"}` and logs `{"op":"clear","id"}`. An unknown id exits 5 (`ab: no decision <id>`); a missing id or `--reason` exits 2. The tombstone line keeps the whole removed decision in `card`, so a clear can be undone with `restore`. The board's "Not relevant anymore" control clears through this command with the reason exactly `not relevant` (see [Not relevant anymore](#not-relevant-anymore)).

### restore

Brings back the card saved by the id's latest clear: it goes back at the end of `decisions`, open (any `answer` it had is dropped), with every other field as saved (`priority`, `created_at`, `updated_at` unchanged). It takes the same lock as the other writers, appends `{"id","restored":true,"at"}` to the tombstones, so `raise` accepts the id again, and waits for the live board like them (skipped with `AB_NO_SERVER=1`).

```sh
node ~/action-board/bin/ab.mjs restore merge-1461
```

It prints `{"ok":true,"status":"restored","id":"merge-1461"}` and logs `{"op":"restore","id"}`. Refusals leave `board.ts` unchanged: a card with that id already on the board exits 4 (`ab: <id> is already on the board`, so a second restore fails); no clear to restore (an unknown id, or the latest line is already a restore) exits 5 (`ab: nothing to restore for <id>`); a clear written before tombstones kept the card exits 4 (`ab: <id> was cleared without a saved card; it cannot be restored`). Cards cleared before this change have no snapshot and cannot be restored; raise them again under a new id if they still matter.

### priority

Sets one open decision's `priority` to `high`, `medium` or `low` and changes nothing else on the card (its `updated_at` stays, so the card does not read "updated"; the board's own `updated_at` moves as for any write). It takes the same lock as the other writers and waits for the live board like them (skipped with `AB_NO_SERVER=1`). Setting the level a card already has is fine; `medium` is written as `"medium"`.

```sh
node ~/action-board/bin/ab.mjs priority merge-1461 high
```

It prints `{"ok":true,"id":"merge-1461","priority":"high","was":"medium","live":<true|false>}`, where `was` is the level before (`"medium"` for a card without the field), and logs `{"op":"priority","id","priority"}`. A missing id, a missing level or any other level is refused with exit 2 and `ab: usage: ab priority <id> <high|medium|low>`; an unknown id with exit 5 (`ab: no decision <id> on the board`); an answered decision with exit 4 (`ab: <id> is already answered`); `medium` or `low` on an open card stored with `"blocking":true` with exit 2 (`ab: <id> is a blocking card; blocking cards stay high`). Refusals leave `board.ts` unchanged.

### glance

Replaces the whole glance with `{"waiting":[...],"tickets":[...],"others":[...]}` from stdin; `waiting` and `tickets` must be arrays. `others` is optional and a missing one is written as `[]`. When present it must be an array, and each item an object with the keys `title`, `author`, `who` and `link`, each a non-blank string, with `link` starting with `http://` or `https://`, plus optionally `base`, `head`, `hot`, `hot_by` and `hot_at`. Anything else is refused with exit 2 and an error naming the item, for example `glance.others[1].author must be a non-blank string` or `glance.others[0] has unknown key status`; `board.ts` is unchanged. It prints `{"ok":true,"live":<true|false>,"counts":{"waiting":<n>,"tickets":<n>,"others":<n>}}`. A non-empty `parked` list is refused (exit 2, `board.ts` unchanged): raise each of those as a decision with `ab raise` instead.

- PR fields, on `waiting` and `others` items alike: `base` and `head` (the PR's branches; non-blank strings) pick its [PRs tab](#prs-tab) section, `hot` (`true` or `false`) is the [HOT](#hot) marker, and `hot_by` and `hot_at` (non-blank strings) say who toggled it and when. Any other type is refused with exit 2, for example `glance.waiting[0].base must be a non-blank string (a branch name)`, `glance.others[2].hot must be true or false` or `glance.others[0].hot_at must be a non-blank string`.
- HOT: an incoming PR item whose canonical link has an entry in the board's `hot` map gets that entry (`"hot": true` set or `hot` removed, plus `hot_by` and `hot_at`), over any `hot` in the input. Otherwise, carry-over: an item with no `hot` key whose `link` was `"hot": true` (in `waiting` or `others`) in the file before is written with `"hot": true`, so a routine refresh keeps the markers; an explicit `hot` in the input wins. See [HOT](#hot).

```sh
node ~/action-board/bin/ab.mjs glance < glance.json
```

### hot and unhot

`hot` marks a PR HOT and `unhot` unmarks it, on the board only (no GitHub label, no `gh`). The URL must be `https://github.com/ROWSHR/<repo>/pull/<n>`; a trailing `/`, `?query` or `#fragment` is dropped, and that canonical URL is the key. `--by <name>` (letters, digits, `_` or `-`, 1 to 32 characters; default `cli`) says who did it.

- It sets the board's [hot map](#hot) entry for the URL to `{"hot":true|false,"by","at"}` (`at` now, ISO UTC). An unhot is kept as `"hot": false`, so it sticks across `ab glance` refreshes.
- Every glance PR (`waiting` and `others`) whose link is that PR gets `"hot": true` (hot) or loses `hot` (unhot), and gets `hot_by` and `hot_at`. A PR in no glance list is fine: only the map entry is written (a feed row with no board card yet).
- If the entry already has that state, nothing is written or logged and `status` is `"unchanged"` (the first `by` and `at` stay). Otherwise `status` is `"changed"`, and after `board.ts` is written `ab` appends `{"at","kind":"hot"|"unhot","url","by"}` to the [event log](#hot) (a failed append is a stderr warning; the exit stays 0).

Both take the board lock, log `{"op":"hot"|"unhot","link","section","live"}` to `.ab-log.jsonl` on a change, and wait for the live board like `glance` (skipped with `AB_NO_SERVER=1`).

```sh
node ~/action-board/bin/ab.mjs hot https://github.com/ROWSHR/rows-backend/pull/1764
```

```sh
node ~/action-board/bin/ab.mjs unhot https://github.com/ROWSHR/rows-backend/pull/1764
```

Each prints `{"ok":true,"live":<true|false>,"section":"waiting"|"others"|null,"item":{...}|null,"mark":{"hot","by","at"},"status":"changed"|"unchanged"}`: the first glance PR with that link as written (waiting first; `null` when none) and the map entry. Exit 2, with `board.ts` and the event log unchanged: a missing URL, an extra argument or a URL not on github.com (`ab: usage: ab hot <pr-url> [--by name]`); a github.com URL that is not a ROWSHR pull URL, or has more path after the number such as `/files` (`ab: hot: url must be a GitHub PR URL of the form https://github.com/ROWSHR/<repo>/pull/<number>, got ... (why)`); a bad `--by` (`ab: hot: --by must be 1 to 32 letters, digits, _ or -`).

### open

Prints the open decision ids in the file (`open_on_board`) and on the live board (`served_open`, `null` when it is not reachable or with `AB_NO_SERVER=1`), and the file's glance list sizes (`counts`: `{"waiting":<n>,"tickets":<n>,"others":<n>}`; a missing list counts 0, so a file without `others` shows `"others":0`; `null` when the board is corrupt). Next to `counts` it prints `priority_open`, how many open decisions have each level (`{"high":<n>,"medium":<n>,"low":<n>}`, a card without `priority` counted as medium), and `open_priority`, each open decision's level, `blocking` and `blocks` in file order (`[{"id":"...","priority":"...","blocking":true|false|null,"blocks":"..."|null}]`, `null` for a card without the field); both are `null` when the board is corrupt. These are listed in `problems`: an open card with `"blocking":true` whose stored `priority` is not `"high"` (a hand edit), `blocking is true but priority is <level>; blocking cards must be high (fix with ab priority <id> high)`; an open card with `"blocking":true` and no non-blank `blocks`, `blocking is true but blocks is empty: name the in-flight work it holds up, or raise <id> again with blocking:false`; and more than `AB_MAX_HIGH` (default 10) open high cards, `12 open cards are high (limit 10): a flood of high cards hides the real blockers`. Cards without `blocking` never count as a blocking problem, though a high one still counts toward the flood. It does not exit 1 for problems; use `check` for that.

```sh
node ~/action-board/bin/ab.mjs open
```

### check

Same output as `open`, plus `problems`; exits 1 if there is any, including an open blocking card that is not high or has no `blocks`, a flood of high cards, and a `todos.ts` (`AB_TODOS_FILE`) that is there but does not load (`todos file needs exactly one TODOS-JSON-START and one TODOS-JSON-END marker: <path>`, or JSON that does not parse or has no `items` array; `open` lists the same problem). A missing `todos.ts` is not a `check` problem; the `todo-*` commands refuse it. Without `AB_NO_SERVER` it is a problem when the live board is unreachable or serves an older `updated_at` than the file. `--chat` takes the ids of the decision cards open in chat (comma-separated; `""` for none) and flags each chat card that is not open on the board and each open board decision with no chat card.

```sh
node ~/action-board/bin/ab.mjs check --chat merge-1461,notify-1550
```

### lint

Checks every open decision in the file against the `raise` rules for stored fields: a missing or invalid `context`, a vague `question`, a missing, blank, too long, multi-line or id-only `title` (each problem starts with the field name, for example `title is required: ...`), `"blocking":true` with a `priority` other than `"high"` (`blocking is true but priority is ...`), and `"blocking":true` without a non-blank `blocks` (`blocking is true but blocks is empty: ...`). It does not count high cards; `check` does. A card without `blocking` is never flagged for it. Answered decisions are skipped. It never touches the live board. Fix a failing card by raising it again with the same id and plain words, or, for open cards raised before titles were stored, with [backfill-titles](#backfill-titles). `check` does not run these rules.

`lint` uses read-only GitHub PR lookups and prints `{ok, failing, stale, unknown}`. The `failing` array contains `{id, problems}`, `stale` contains `{id, covered_by}` for cards covered by PRs, and `unknown` contains `{id, error}` for lookup failures. Non-empty `failing` or `stale` makes `lint` exit 1.

```sh
node ~/action-board/bin/ab.mjs lint
```

### backfill-stamps

A one-shot fix for cards raised before `updated_at` existed. It fills missing stamps from the log `app/.ab-log.jsonl` (a missing log counts as empty; unparseable lines are skipped) and changes nothing else:

- `created_at`: kept when present. When it is missing, it becomes the time of the first `raise` log line for that id, if there is one.
- `updated_at`: only set when missing. A raise is logged just after its board write, so the first `raise` line is the creation. If a `raise` or `answer` line comes after it, `updated_at` is the time of the latest one; if the first raise is the only one, `updated_at` equals `created_at`. An id with no log lines keeps no `updated_at`.

`--dry-run` prints the same report without writing. When nothing changes it does not write either. It prints `{"ok":true,"dry_run":<bool>,"wrote":<bool>,"stamped":[...],"blank":[...],"no_history":[...],"unchanged":<n>,"counts":{"stamped","blank","no_history","unchanged","total"}}`: `stamped` are the ids that got a stamp, `blank` the ids left with neither stamp (their cards show none), `no_history` the ids with no log lines. A write appends `{"op":"backfill-stamps","count":<n>}` to the log. Running it again is harmless.

```sh
node ~/action-board/bin/ab.mjs backfill-stamps
```

### backfill-titles

A one-shot fix for open cards raised before `title` was stored (`lint` flags them). It reads a map `{"<decision id>":"<title>"}` from stdin and checks every title with the `raise` rules first: if any is invalid it exits 2 with an error naming the id, and writes nothing. Then, per id: an id not on the board goes to `unknown`, an answered card to `skipped_answered`, a card that already has a non-blank title to `skipped_has_title` (its title is kept); any other card gets the trimmed title as the first key after `id`. Card stamps (`created_at`, `updated_at`) do not change. It takes the same lock and atomic write as the other commands, writes only when it set at least one title, and then appends `{"op":"backfill-titles","count":<n>}` to the log. It prints `{"ok":true,"wrote":<bool>,"set":[...],"unknown":[...],"skipped_answered":[...],"skipped_has_title":[...],"still_missing":[...]}`, where `still_missing` lists open cards still without a title.

```sh
node ~/action-board/bin/ab.mjs backfill-titles < titles.json
```

### payroll-refresh

Rewrites the milestones in `app/src/data/payroll.ts` (the [Payroll project tab](#payroll-project-tab)). The JSON comes from the argument, or from stdin when the argument is `-` or missing (`ab payroll-refresh < payroll.json`). Input:

```json
{"updated_at":"<ISO, optional, default now>","milestones":[{"id":"ROWS-5231","done":17,"in_progress":0,"left":1,"total":18}]}
```

- Each milestone needs `id`, `done`, `in_progress`, `left` and `total`. `key`, `title` and `url` are optional: a known id keeps the ones in `payroll.ts`, and `url` defaults to `https://linear.app/rows/issue/<id>`. An id not in `payroll.ts` needs `key` and `title`.
- The rows on the page follow the input order, and the input replaces the whole list: a milestone left out is dropped. `parent` is kept.
- `updated_at` must be ISO 8601 with a zone (`2026-11-23T18:35:00Z`, `2026-11-23T13:35:00-05:00`); it is stored as UTC.

It checks strictly and refuses with exit 2 and an `ab: payroll-refresh: ...` message, leaving `payroll.ts` unchanged, when: the input is not valid JSON or not an object, has a key other than `updated_at` and `milestones`, `milestones` is not a non-empty array, an id is not `ROWS-<n>` or appears twice, a count is not a non-negative integer, `in_progress` is more than `left`, `done + left` is not `total`, or a milestone has an unknown key. For example `ab: payroll-refresh: milestones[0] (ROWS-5231): done + left (17 + 1 = 18) must equal total (19)`. It takes the same lock (`payroll.ts.lock`) and atomic write (temp file, fsync, rename) as the board commands, logs `{"op":"payroll-refresh","milestones":<n>}`, and prints `{"ok":true,"milestones":<n>,"totals":{"done":<n>,"in_progress":<n>,"left":<n>,"total":<n>},"updated_at":"<ISO UTC>"}`. It does not touch `board.ts`, so `open` and `check` are unaffected.

```sh
node ~/action-board/bin/ab.mjs payroll-refresh '{"updated_at":"2026-11-23T18:35:00Z","milestones":[{"id":"ROWS-5231","done":17,"in_progress":0,"left":1,"total":18},{"id":"ROWS-5296","done":15,"in_progress":0,"left":2,"total":17},{"id":"ROWS-5331","done":27,"in_progress":8,"left":41,"total":68},{"id":"ROWS-5433","done":16,"in_progress":0,"left":1,"total":17},{"id":"ROWS-5568","done":2,"in_progress":0,"left":27,"total":29},{"id":"ROWS-5602","done":2,"in_progress":0,"left":23,"total":25},{"id":"ROWS-5633","done":2,"in_progress":0,"left":43,"total":45},{"id":"ROWS-5684","done":5,"in_progress":2,"left":27,"total":32},{"id":"ROWS-5754","done":0,"in_progress":0,"left":23,"total":23},{"id":"ROWS-5834","done":0,"in_progress":0,"left":23,"total":23},{"id":"ROWS-5835","done":0,"in_progress":0,"left":18,"total":18},{"id":"ROWS-5879","done":0,"in_progress":0,"left":28,"total":28}]}'
```

### payroll-testable

Rewrites "Testable in the UI" in `app/src/data/payroll-testable.ts` (see [Testable in the UI](#testable-in-the-ui) for the item fields). The JSON comes from the argument, or from stdin when the argument is `-` or missing (`ab payroll-testable < testable.json`). The input is exactly one of two shapes:

```json
{"items":[<item>, ...], "updated_at":"<ISO, optional, default now>"}
{"upsert":[<item>, ...], "remove":["ROWS-6002"], "updated_at":"<ISO, optional, default now>"}
```

- `items` is a full replace: the list becomes exactly these items, in this order. `{"items":[]}` empties it.
- `upsert` merges by `ticket`: a ticket already in the file has its fields replaced in place, a new ticket is added at the end, and every other stored item stays. Each upsert item includes all required fields. `upsert` may be empty when you only remove.
- `remove` (only with `upsert`) drops those stored tickets. Each must be in the file and not also in `upsert`.
- `added_at` on an item is kept when given; otherwise a ticket already in the file keeps its stored `added_at` (in both modes) and a new ticket gets now.
- Both modes keep the stored `testable_at` when present and otherwise use the supplied time or default to the current time.

It checks strictly and refuses with exit 2 and an `ab: payroll-testable: ...` message, leaving `payroll-testable.ts` byte-identical, when: the input is not valid JSON or not an object; it has both `items` and `upsert`, or neither; `remove` comes without `upsert`; there is an unknown key at the top or on an item; a ticket appears twice in the input (or twice in `remove`, or in both `upsert` and `remove`); `remove` names a ticket that is not stored; or a field breaks the rules in the table. For example `ab: payroll-testable: upsert[1] (ROWS-6001) is a duplicate ticket`. It takes the same lock (`payroll-testable.ts.lock`) and atomic write (temp file, fsync, rename) as the board commands, logs `{"op":"payroll-testable","mode":"<mode>","items":<n>}`, and prints:

```json
{"ok":true,"mode":"replace"|"upsert","items":<n in the file>,"added":<new tickets>,"updated":<given tickets that were stored>,"removed":<tickets dropped>,"updated_at":"<ISO UTC>"}
```

It does not touch `board.ts` or `payroll.ts`.

```sh
node ~/action-board/bin/ab.mjs payroll-testable '{"upsert":[{"title":"Payroll documents modal","where":"/payroll/123/documents","how_to_test":"Open a payroll, click Documents and upload a PDF.","milestone":"ROWS-5684","ticket":"ROWS-6001","pr_url":"https://github.com/ROWSHR/rows-frontend/pull/1900"}]}'
```

### payroll-path

Replaces the saved payroll path in `app/src/data/payroll-path.json`. Pass a bare array `[...]` or an object `{"rows":[...]}` as an argument or on stdin with `-` or no argument. An empty list clears the path in either format. The command sorts by `order` and saves the rows with an `updated_at` timestamp in UTC.

```sh
ab payroll-path - <<'JSON'
[
  {"order":1,"url":"https://github.com/ROWSHR/rows-backend/pull/2334","key":"rows-backend#2334","name":"Enable payroll run","depends_on":[3,4],"state":"waiting on Cally","why_blocks":"Enables the Run payroll button on payroll-dev."},
  {"order":2,"url":"https://linear.app/rows/issue/ROWS-6551/payroll-fe-04j-wire-process-payroll-continue-payroll-and-resume","key":"none (serves ROWS-5670)","name":"Wire the payroll controls","depends_on":[],"state":"no PR yet","why_blocks":"Allows testers to continue and resume payroll."}
]
JSON

ab payroll-path '{"rows":[]}'
```

Each row needs a unique positive integer `order` and a unique URL. Use `https://github.com/<owner>/<repo>/pull/<n>` or `https://linear.app/<workspace>/issue/<KEY-n>` with an optional trailing path. `key` and `state` are free text. Every text field is required. The limits are 60 characters for `key`, 140 for `name`, 80 for `state`, and 400 for `why_blocks`. The key and name must be non-blank.

`depends_on` is a required array of up to 40 distinct positive step numbers. A row cannot depend on its own `order`. Referenced steps may be absent from the list. The table shows `None` for `[]`, `Step 5` for `[5]`, and `Step 3, 4` for `[3,4]`.

Invalid JSON, unknown fields, more than 40 rows, or invalid or duplicate values cause exit 2 with an `ab: payroll-path: ...` message and leave the file byte-identical. The command takes `payroll-path.json.lock`, writes atomically, logs `{"op":"payroll-path","rows":<n>}`, and prints `{"ok":true,"rows":<n>,"updated_at":"<ISO UTC>"}`.

### documents-refresh

Replaces the epic and its tickets in `app/src/data/documents.ts` between the `DOCUMENTS-JSON-START` and `DOCUMENTS-JSON-END` markers. Pass JSON as an argument or on stdin with `-` or no argument. The input contains `parent`, `tickets`, and optional `updated_at`. The timestamp defaults to now and accepts ISO 8601 with a zone.

The parent needs a `ROWS-<n>` or `SYM-<n>` id and a title. Its optional URL must be HTTP or HTTPS. Omitted parent URLs and all child URLs use `https://linear.app/rows/issue/<id>`. Each ticket needs a unique `ROWS-<n>` or `SYM-<n>` id, a title, a status, and a `status_type` of `backlog`, `unstarted`, `started`, `completed`, or `canceled`. A ticket may also have a label. Canceled tickets are dropped. Done counts completed tickets, In progress counts started tickets, and Left includes every remaining ticket, including those in progress.

Invalid input, invalid markers or a missing file exit 2 and leave the file unchanged. The command takes `documents.ts.lock`, writes atomically, logs `{"op":"documents-refresh","tickets":<n>}`, and prints one JSON line with `ok`, `tickets`, `counts`, and `updated_at`. `AB_DOCUMENTS_FILE` overrides the default `documents.ts` next to `AB_FILE`.

```sh
node ~/action-board/bin/ab.mjs documents-refresh '{"updated_at":"2026-12-02T13:00:00Z","parent":{"id":"ROWS-5349","title":"Library Feature","url":"https://linear.app/rows/issue/ROWS-5349/library-feature"},"tickets":[{"id":"ROWS-1","title":"Example library ticket","status":"In Progress","status_type":"started","label":"Backend"}]}'
```

`crm-refresh` takes the same input as `documents-refresh`, including `ROWS-<n>` or `SYM-<n>` IDs. It writes `app/src/data/crm.ts` under `crm.ts.lock` and prints the same JSON summary. `AB_CRM_FILE` overrides the default `crm.ts` next to `AB_FILE`.

### documents-testable

Updates `app/src/data/documents-testable.ts` between the `DOCUMENTS-TESTABLE-JSON-START` and `DOCUMENTS-TESTABLE-JSON-END` markers. It uses the same input, replace and upsert modes, timestamp rules and JSON summary as [payroll-testable](#payroll-testable). For Documents Project, `where` requires a full HTTPS URL on a `.rowstest.com` subdomain. Set `milestone` to the epic id to show its title and link, or supply another `ROWS-<n>` id.

The command takes `documents-testable.ts.lock`, writes atomically, and logs `{"op":"documents-testable","mode":"<mode>","items":<n>}`. Invalid input, invalid markers or a missing file exit 2 and leave the file unchanged. `AB_DOCUMENTS_TESTABLE_FILE` overrides the default `documents-testable.ts` next to `AB_DOCUMENTS_FILE`.

```sh
node ~/action-board/bin/ab.mjs documents-testable '{"upsert":[{"title":"Library preview","where":"https://example.rowstest.com/library","how_to_test":"Open the library and preview a document.","milestone":"ROWS-5349","ticket":"ROWS-1","pr_url":"https://github.com/ROWSHR/rows-frontend/pull/1"}]}'
```

### The to-do commands

`todo-add`, `todo-update`, `todo-comment`, `todo-done` and `todo-reopen` change `app/src/data/todos.ts` (see [To-do list](#to-do-list) for the fields and rules). Each takes one JSON object, from the first argument when it starts with `{`, otherwise from stdin (`ab todo-add < todo.json`). They check strictly: invalid JSON, a key the command does not take, or a value that breaks the field rules exits 2 with `ab: <command>: <what to fix>`, for example `ab: todo-add: name must be a non-blank string`. An id that is not in the list exits 5 (`ab: todo-done: no to-do <id>`). A missing `todos.ts`, or one without exactly one of each marker, exits 2 (`ab: todos file needs exactly one TODOS-JSON-START and one TODOS-JSON-END marker: ...`). Refusals leave `todos.ts` byte-identical.

They take their own lock (`todos.ts.lock`) and atomic write (temp file, fsync, rename) like the board commands, set the list's `updated_at` and the to-do's `updated_at`, log `{"op":"todo-<command>","id",...}` to `app/.ab-log.jsonl`, and print one JSON line. They do not wait for the live page: the dev server's watcher pushes the change (see [Live updates](#live-updates)). They never touch `board.ts`.

#### todo-add

Adds a to-do to the file. Pass `name` or `quick`. Optional keys include `description`, `priority` (defaults to `"medium"`), `parent_id` (for a subtask) and `id` (defaults to a generated ID). Quick-add text uses the same parser as the Board and fills in the name and priority. Explicit values take precedence. Text containing only priority tokens requires a separate name. A given ID already in the list is refused.

```sh
node ~/action-board/bin/ab.mjs todo-add '{"id":"call-fuchs","quick":"call Fuchs p1"}'
```

It prints `{"ok":true,"todo":{...}}` with the stored to-do, including `"name":"call Fuchs"` and `"priority":"urgent"`.

#### todo-update

Changes the given fields of one to-do: `id` plus at least one of `name`, `description`, `priority` and `parent_id`. `null` clears `description` and `parent_id` (a cleared `parent_id` makes it top-level again); a blank `description` clears it too. A new `parent_id` must be a top-level to-do other than itself, and a to-do with subtasks cannot become a subtask. Comments, `created_at` and `done_at` are kept.

```sh
node ~/action-board/bin/ab.mjs todo-update '{"id":"call-fuchs","description":"Ask about the lease renewal","priority":"high"}'
```

It prints `{"ok":true,"todo":{...}}`.

#### todo-comment

Adds a comment at the end of a to-do's thread: `{"id","text","author"?}`. `text` is non-blank, at most 4000 characters, stored trimmed. `author` defaults to `"bot"`; a bot names itself with `"author"` or `--author <name>` (not both; non-blank, at most 100 characters). The page's comments are always by `"Ethan"`.

```sh
node ~/action-board/bin/ab.mjs todo-comment '{"id":"call-fuchs","text":"Left a voicemail at 3:05"}' --author Six
```

It prints `{"ok":true,"comment":{"id":"c-<8 hex>","text","author","at"},"todo":{...}}`.

#### todo-done

Completes a to-do: sets `done_at` (and `updated_at`) to now. Completing a parent leaves its subtasks as they are. A to-do that is already done is left alone and prints `"status":"already-done"`.

```sh
node ~/action-board/bin/ab.mjs todo-done '{"id":"call-fuchs"}'
```

It prints `{"ok":true,"status":"done"|"already-done","todo":{...}}`.

#### todo-reopen

Reopens a done to-do: removes `done_at` and sets `updated_at` to now. An open to-do is left alone and prints `"status":"already-open"`.

```sh
node ~/action-board/bin/ab.mjs todo-reopen '{"id":"call-fuchs"}'
```

It prints `{"ok":true,"status":"reopened"|"already-open","todo":{...}}`.

#### todo-list

Prints the to-dos as one JSON array. The default, `--view all`, prints every item in file order. The CLI still accepts the legacy filters `--view today|upcoming|done` for existing callers. It reads only, takes no lock and logs nothing.

```sh
node ~/action-board/bin/ab.mjs todo-list
```

These exact commands are run by `app/test/readme-commands.test.ts` against a temp `board.ts` (`AB_FILE`, `AB_NO_SERVER=1`) and temp to-do, Payroll and Documents files next to it, so keep the README and the test in step. `bash bin/ab.test.sh [board.ts]` also runs `ab`'s checks on temp files.

## Answers from the app: the webhook

When Ethan answers (clicks an option, presses Submit on a multi-select card, or sends his own text), the app stores the answer in the browser's localStorage (`action-board:app-answers`), hides the card, shows "Answered: <label>" (labels joined with commas for multi), and POSTs one of three shapes. `answer` and `answer_label` follow the file's answer shapes. A free-text answer also includes `custom_text` and the card's `title` when it has one.

Decision cards have no Message Six button; Ethan uses the free-text answer on a card to message Six (Ethan, Dec 7 2026). The PRs and Holds rows, and the epic, milestone, ticket and Testable in the UI rows on the CRM Project, Documents Project and Payroll project tabs, do have one; it sends an `item.message` with `item_section` `epic`, `milestone` or `ticket` and `item_context` naming the tab.

Single:

```json
{"event":"decision.answered","decision_id":"merge-1461","card_ref":"ROWS-4382","question":"Merge the hired application guard now, or wait for Cally?","answer":"merge","answer_label":"Merge now","answered_by":"app","answered_at":"2026-11-10T09:00:00.000Z"}
```

Multi (`multiSelect: true`; ids and labels in option order, even if Ethan picked them in another order):

```json
{"event":"decision.answered","decision_id":"notify-1550","card_ref":"rows-frontend#1550","question":"Who should I ask to look at the billing banner PR?","answer":["cally","allen"],"answer_label":["Cally","Allen"],"answered_by":"app","answered_at":"2026-11-10T09:00:00.000Z"}
```

Custom (free text, trimmed):

```json
{"event":"decision.answered","decision_id":"merge-1461","card_ref":"ROWS-4382","question":"Merge the hired application guard now, or wait for Cally?","answer":"custom","answer_label":"Wait until Cally is back on Monday","answered_by":"app","answered_at":"2026-11-10T09:00:00.000Z","custom_text":"Wait until Cally is back on Monday"}
```

Headers: `Content-Type: application/json`, plus `Authorization: <ACTION_BOARD_WEBHOOK_AUTH>` sent verbatim when it is set.

- The browser first POSTs straight to `ACTION_BOARD_WEBHOOK_URL`. If that throws (most webhook endpoints send no CORS headers, so the browser blocks it before the POST goes out), the app sends the same payload to the Vite dev server route `POST /__ab/webhook`, which forwards it from Node with the same headers and replies with only `{"status": <receiver HTTP status>}`.
- Each delivery cycle tries 3 times with a short backoff. Any 2xx counts as delivered. After a failed cycle the header shows "1 answer not delivered" until a later cycle succeeds. Pending and failed answers are retried when the board loads, when it is edited, and when the window regains focus.
- Treat `decision_id` as the idempotency key: a retry after a timeout can deliver the same answer twice.
- When Six receives an app answer, it records it with `node ~/action-board/bin/ab.mjs answer <decision_id> <answer> --by app --at <answered_at>` (see [answer](#answer)). Pass the answer as the payload's `answer` for single, its ids joined with commas for multi (`cally,allen`), or `--custom "<custom_text>"` for custom. Once the file has an answer for a decision, the app drops its local copy and the file wins. Six ignores app answers for decisions the file already shows as answered; `ab answer` exits 0 with `"status":"already-answered"` for them and changes nothing.

### Explain this better

Every open decision card has a small "Explain this better" button in its top right corner, under the added/updated stamp (on narrow screens it drops below the question). It asks Six to reword the card. Clicking it POSTs one `decision.clarify` payload; it does not answer, hide or clear the card and stores nothing in localStorage. Fields, in this order: `event`, `decision_id`, `question` (the card's current question), `context` (its current context, `""` when the card has none) and `clicked_at` (ISO 8601 UTC):

```json
{"event":"decision.clarify","decision_id":"merge-1461","question":"Merge the hired application guard now, or wait for Cally?","context":"PR #1461 guards hired applications against edits. Cally asked for one more pass before it merges.","clicked_at":"2026-11-10T09:00:00.000Z"}
```

- Delivery is the same as for answers: direct POST with the same headers, then the `/__ab/webhook` fallback (which accepts `decision.answered`, `item.message`, `decision.clarify` and `decision.not_relevant`) when the direct POST throws; 3 tries with the same backoff; any 2xx counts. Without a webhook URL in the page it goes straight to the fallback. It is sent once per click and never retried later.
- While the request is in flight the button is disabled, so a double click sends one POST.
- On a 2xx the card shows "Rewording..." and the button stays disabled. The app keeps, per decision id, a copy of the card as it was at the click. As soon as the live board shows that decision changed in any field other than `priority` (Six re-raises it with `ab raise` and the same id, which also moves `updated_at`), or answered, or gone, "Rewording..." clears and the button is enabled again. Changes to other cards, a new order, or a priority change leave it in place.
- On failure (no 2xx after the 3 tries) the card shows "Could not send (HTTP 502). Try again." (or "Could not send. Try again." when the receiver never answered) and the button is enabled again. Clicking it again clears the error.
- When Six receives one, it rewrites the card in plain words and runs `ab raise` with the same `id` and option ids (see [raise](#raise)); that updates the card in place.
- Each attempt adds one line to the delivery log with exactly `event` (`"decision.clarify"`), `decision_id`, `http`, `via`, `attempt`, `status` and `at`. It never contains the question, the context, the webhook URL or the Authorization value.

`ACTION_BOARD_WEBHOOK_URL` and `ACTION_BOARD_WEBHOOK_AUTH` are exposed to the page (Vite `envPrefix`) so the browser can try the direct POST. The app only runs on this Mac (localhost or grok.board), but do not deploy a `vite build` made with a real `.env.local`.

### Priority on the card

Every open card has a small segmented control in its top-right column (`.card-meta`), under the stamp and above "Explain this better": three buttons labeled `High`, `Medium` and `Low` in a group named "Priority". The active one is the card's badge: it is pressed (`aria-pressed="true"`), filled in its level's tone (high red-orange, medium amber, low blue-grey) and always shows its label, so the level never depends on color alone. The others are quiet outlines. A card without `priority` shows Medium. The card element carries `data-priority="high|medium|low"`. On a desktop the column sits right of the question and never overlaps it. Under 560px it is a row below the question: the stamp, the control and the button flow and wrap (the button goes below the control when both do not fit), all inside the card.

"Needs you" is split into sections in the order High, Medium, Low. Each section has a heading with the level's name and its card count (`High 3`), tinted like that level's badge. A level with no open cards gets no section at all (today every card is Medium, so only the Medium section shows). Inside a section the order is the same as before: oldest `created_at` first. The card numbers run on across the sections in display order (1 to N), so "card 5" means one card; the "Needs you N" count is the total, and "End of queue" shows once after the last section. The grouping helper is `groupByPriority` in `app/src/priority.ts`; it only splits the `sortByPriority` order, never re-sorts it.

- Tapping a level that is not active changes it; tapping the active one does nothing. The card shows the new level at once and moves to that level's section (see [The data file](#the-data-file)); if the save fails it moves back.
- The tap is saved to `board.ts`, not to localStorage: the page POSTs `{"id":"<decision id>","priority":"high|medium|low"}` to the dev server's `POST /__ab/priority` (same origin, `Content-Type: application/json`). The server runs `node <AB_BIN> priority <id> <level>` (no shell, 15 second timeout) with `AB_FILE` set to its own `src/data/board.ts` and `AB_NO_SERVER=1`, so the write goes through `ab`'s lock like every other write, and the board watcher pushes the change to every open tab.
- The route has the same guards as `/__ab/webhook`: POST only (405), a local Host (403), a local Origin when one is sent (403), `Content-Type: application/json` (415), a body of at most 1 KB that is exactly an id string and one of the three levels (400). It answers `200 {"ok":true,"priority":"<level>"}` when `ab` exits 0, and otherwise `{"ok":false}` with 404 (`ab` exit 5: no such decision), 409 (exit 4: already answered), 400 (exit 2) or 502 (anything else, including the timeout). It never returns `ab`'s output.
- While a save is in flight for a card, more taps on that card are ignored. If the save fails (no 2xx, or the request throws) the card goes back to the level the board has and shows "Could not save priority. Try again." as the last line of the top-right column; the next tap clears it. Once the live board shows the new level, the page drops its local copy and the file wins.
- A priority change does not clear "Rewording..." on that card.
- A card stored with `"blocking":true` stays High: tapping Medium or Low is refused by `ab` (400), so the card goes back to High with the error line.

### Not relevant anymore

Every open card has a small, quiet link-style button labeled `Not relevant anymore` at its bottom right, in a footer row below the answer controls: the `card_ref` (the evidence link) on the left, the button on the right (also when there is no `card_ref`). The row wraps on narrow screens and the button never overlaps the evidence link, the answer controls, the question or the top-right column. One tap tells Six the card no longer matters and then clears it from the board. There is no confirmation dialog.

```html
<div class="card-foot">
  <a class="evidence" href="...">...</a>            <!-- or <span class="evidence">, or nothing without a card_ref -->
  <div class="not-relevant">
    <p class="not-relevant-status" role="status">Clearing...</p>   <!-- while sending or clearing -->
    <p class="not-relevant-error" role="alert">...</p>              <!-- after a failure -->
    <button type="button" class="not-relevant-btn">Not relevant anymore</button>
  </div>
</div>
```

The order is fixed: the webhook first, the clear only after it got a 2xx.

1. The page POSTs one `decision.not_relevant` payload, delivered exactly like "Explain this better" (direct POST with the same headers, then the `/__ab/webhook` fallback, which accepts `decision.not_relevant`; 3 tries with the same backoff; any 2xx counts; nothing stored in localStorage). Fields, in this order: `event`, `decision_id`, `question` (the card's current question) and `cleared_at` (ISO 8601 UTC):

   ```json
   {"event":"decision.not_relevant","decision_id":"merge-1461","question":"Merge the hired application guard now, or wait for Cally?","cleared_at":"2026-11-10T09:00:00.000Z"}
   ```

2. Only after that 2xx, the page POSTs `{"id":"<decision id>"}` to the dev server's `POST /__ab/clear` (same origin, `Content-Type: application/json`). The server runs `node <AB_BIN> clear <id> --reason "not relevant"` (no shell, 15 second timeout) with `AB_FILE` set to its own `src/data/board.ts` and `AB_NO_SERVER=1`. The reason is fixed on the server, so the tombstone's `reason` is always exactly `not relevant`; the page cannot choose it. The route has the same guards as `/__ab/priority`: POST only (405), a local Host (403), a local Origin when one is sent (403), `Content-Type: application/json` (415), a body of at most 1 KB with a non-empty string `id` (400). It answers `200 {"ok":true}` when `ab` exits 0, and otherwise `{"ok":false}` with 404 (`ab` exit 5: no such decision), 400 (exit 2) or 502 (anything else, including the timeout). It never returns `ab`'s output.
3. The card stays, showing "Clearing..." with the button disabled, until the live board drops it; then it is gone and the "Needs you" count goes down by one.

- While a try is in flight, or the card is clearing, more taps are ignored, so a double tap sends one webhook POST and one clear.
- Webhook failure (no 2xx after the 3 tries): the card stays, shows "Could not send. Try again." and the button is enabled again. `/__ab/clear` is not called. The next tap starts over with the webhook.
- Webhook sent but the clear failed: the card stays and shows "Sent to Six, but could not clear. Try again."; the next tap skips the webhook and only retries the clear.
- It does not answer the card, and it is independent of "Explain this better" and the priority control.
- Each webhook attempt adds one line to the delivery log with exactly `event` (`"decision.not_relevant"`), `decision_id`, `http`, `via`, `attempt`, `status` and `at`. It never contains the question, the webhook URL or the Authorization value.
- When Six receives one, the card is already being cleared by the app; Six only drops its chat card. To bring a card back, run `node ~/action-board/bin/ab.mjs restore <id>` (see [restore](#restore)). Cards cleared before tombstones kept a snapshot cannot be restored.

## Desktop app

`desktop/` wraps the board in a small Electron app, "Action Board" (plain JS, no framework). It shows the same page as http://localhost:8085 in its own window, puts the number of open cards (decisions with no answer, same as "Needs you") on its dock icon, and posts a macOS notification for each new card. It reads the same `GET /__ab/board` the page polls, every 3 seconds; there is no other data path.

Build and install (ad-hoc signed, Apple silicon):

```sh
cd ~/action-board/desktop && npm install && npm test && npm run package
ditto desktop/dist/Action\ Board-darwin-arm64/Action\ Board.app "/Applications/Action Board.app"   # from ~/action-board
```

`npm run package` ends with `npm run sign`, which ad-hoc signs the bundle (`codesign --sign -`) with identifier `com.ethan.actionboard.desktop` (the bundle id) and checks it with `codesign --verify --deep --strict`. Without that the bundle keeps Electron's linker signature (`Identifier=Electron`) and macOS rejects its notifications. Check with `codesign -dv "dist/Action Board-darwin-arm64/Action Board.app"`. There is no Developer ID, so the first open may need right-click > Open in Finder. `npm start` runs it from source.

**Icon**: the icon is the Grok Bot ghost (same squircle, white blob and tilted eyes) on a dark violet background drawn from the board's own colors (the `:root` variables in `app/src/styles.css`, listed in the SVG and in `make-icon.js`), with a faint three-column kanban and a cobalt-to-fuchsia glow behind it and a check badge in the board's `--grad`. Its vector source is `desktop/icon/action-board-icon.svg`. `npm run icon` (`desktop/icon/make-icon.js`, no npm deps) renders it with headless Chrome to `desktop/icon/action-board-1024.png` (transparent background), makes the 10 sizes in `desktop/icon/ActionBoard.iconset` with `sips`, and packs them into `desktop/icon/icon.icns` with `iconutil`. It also writes the web app's favicons, `app/public/favicon.svg`, `favicon-32.png` and `apple-touch-icon.png`, linked from `app/index.html`. `npm run package` uses that icns. `desktop/icon/grokbot-base-256.png` and `grokbot-base.icns` are the Grok Bot reference art.

- **Server**: on launch it probes `/__ab/board`. If the board answers it is reused and nothing is started. If not, it runs `launchctl kickstart gui/<uid>/com.ethan.actionboard` and waits up to 15s; if still down it starts `app/node_modules/.bin/vite --port 8085 --strictPort` detached in `app/` (strictPort means a second copy can never start). The window shows "Starting the board..." until then, or an error page with Retry. `ACTION_BOARD_URL` and `ACTION_BOARD_HOME` override the URL and the repo folder.
- **Window**: closing it only hides it (badge and notifications keep running); Cmd+Q quits. Links to other sites (PR links) open in the default browser.
- **Shortcut**: Cmd+Shift+A shows and focuses the window from anywhere, or hides it if it is already in front.
- **Go menu**: next to View, one item per tab with Cmd-1..9 (see [Tab shortcuts](#tab-shortcuts)). After each page load the app reads the labels from the page (`window.actionBoardTabs.labels()`) and rebuilds the menu only if they changed, so a new tab shows up by itself; until the board has loaded there is no Go menu. Choosing an item shows the window and calls `window.actionBoardTabs.select(i)`, which does nothing while a text field has focus. Menu items come from `tabMenuItems` in `desktop/logic.js`.
- **Login item**: the installed app adds itself to Login Items and opens hidden at login. Remove it in System Settings > General > Login Items. Running from source (`npm start`) skips this.
- **Notifications**: cards already open at launch are not announced; each new card id is announced once, ever. Clicking a notification opens the window.
- **status.json**: after every poll the app writes `desktop/.userdata/status.json` (gitignored; all app data lives in `desktop/.userdata`) with `serverUp`, `openCount`, `badge`, `lastFreshIds`, `shortcutRegistered`, `loginItem`, `notificationSupported`, `notificationsShown`, `lastNotificationEvent` and `lastNotificationError` (the error text from the last `failed` notification). Check it to see what the app is doing without opening it.

## Develop and test

```sh
cd ~/action-board && bash bin/ab.test.sh   # ab's own checks on temp copies (board, glance and HOT, to-dos, payroll)

cd app
npm run typecheck
npm run build
npm test            # vitest: hide logic, payload shapes, delivery against a mock receiver, /__ab/webhook route, /__ab/priority and /__ab/clear routes (real ab on a temp board), /__ab/todo route (real ab on a temp todos.ts), /__ab/hot and /__ab/hot-log routes (real ab on a temp board and event log), PRs tab sections and HOT sort (prs.ts), quick add parsing (quickadd.ts, fixed reference date), to-do views, sort and subtasks (todos.ts), todos.ts parse, priority sort and control, Not relevant anymore (jsdom), board.ts parse, README commands, decision card (bold title, context, question) and Explain this better (jsdom), card stamp (added/updated, Eastern time), live watchers and /__ab/events + /__ab/board + /__ab/todos + /__ab/feed routes, PR feed (normalizePr, human review filter, reviewer states, paging, thread batches, backoff, quota skip, refresh, cache file; fake gh, no network), POST /__ab/feed/refresh route, live board in the page (jsdom), Payroll project table, Testable in the UI (order, "new" badge, links, empty state) and the Board / Payroll project tabs (jsdom)

cd ../e2e
npm install
node local-e2e.mjs  # headless Chrome (/usr/bin/google-chrome) against two mock webhooks, one with CORS and one without
node live-check.mjs # headless Chrome: bin/ab.mjs raise/answer while the page is open; prints the delay for each change
node payroll-shots.mjs # headless Chrome against the RUNNING server on :8085: Payroll project and Board screenshots, then a payroll-refresh round trip on the real payroll.ts with its own counts (ends byte for byte as it started)
node testable-shots.mjs # headless Chrome against the RUNNING server on :8085: upserts a demo item into the real payroll-testable.ts, checks it shows with no reload, screenshots runs/testable.png and runs/testable-360.png, restores the file byte for byte, then screenshots runs/testable-empty.png
```

Both e2e scripts work on a temp copy of `app/` and never touch the real `board.ts` or `.env.local`. It writes a screenshot to `runs/e2e-local.png`.
