import type { Documents } from "./types";
// Example CRM project.
export const crm: Documents =
/* CRM-JSON-START */
{
  "updated_at": "2026-01-01T00:00:00.000Z",
  "parent": {
    "id": "SYM-108",
    "title": "Example CRM project",
    "url": "https://linear.app/rows/issue/SYM-108"
  },
  "counts": {
    "done": 1,
    "in_progress": 1,
    "left": 1,
    "total": 2
  },
  "tickets": [
    {
      "id": "SYM-1",
      "title": "Example CRM ticket",
      "url": "https://linear.app/rows/issue/SYM-1",
      "status": "In Progress",
      "status_type": "started"
    },
    {
      "id": "SYM-2",
      "title": "Example finished ticket",
      "url": "https://linear.app/rows/issue/SYM-2",
      "status": "Done",
      "status_type": "completed"
    }
  ]
}
/* CRM-JSON-END */
;
