# Search result crash

The search box effect returned the Promise from `scrollIntoView()` in browsers that support awaitable scrolling. React tried to call that Promise as a cleanup function when selecting a result closed the search box, and the app unmounted. The effect now calls `scrollIntoView()` without returning its value, and a root error boundary offers a reload if React encounters another render or commit error.

Tests added

- Cmd-K and click navigation in the real Tabs tree with Promise-returning scrolling, covering open and answered decisions, listed and feed-only PRs, tickets, payroll milestones and testable items, and open, completed, and nested to-dos.
- Enter selection, a second click after the first result, and focus fallback when a live update removes the selected row.
- The reload fallback when a child throws during render.
- PR feed cases that verify known human logins are retained in reviews and threads without a local snapshot.
