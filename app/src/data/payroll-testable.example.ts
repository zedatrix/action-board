import type { PayrollTestable } from "./types";
// Example "Testable in the UI" list.
export const payrollTestable: PayrollTestable =
/* TESTABLE-JSON-START */
{
  "updated_at": "2026-01-01T00:00:00.000Z",
  "items": [
    {
      "title": "Example testable item",
      "where": "https://example.rowstest.com/payroll",
      "how_to_test": "Open the example page and check it loads.",
      "milestone": "ROWS-3",
      "ticket": "ROWS-4",
      "pr_url": "https://github.com/acme/example-web/pull/1",
      "added_at": "2026-01-01T00:00:00.000Z"
    }
  ]
}
/* TESTABLE-JSON-END */
;
