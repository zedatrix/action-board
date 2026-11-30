import type { Board } from "./types";

export const board: Board =
/* BOARD-JSON-START */
{
  "updated_at": "2026-11-23T15:00:00.000Z",
  "decisions": [
    {
      "id": "sample-preview",
      "title": "Website preview rollout",
      "context": "The redesign is ready for a preview. The team can invite a small group before making it public.",
      "question": "Who should see the preview first?",
      "what_happens_after": "The assistant sends the preview link to the selected group.",
      "options": [
        {
          "id": "team",
          "label": "Internal team"
        },
        {
          "id": "pilot",
          "label": "Pilot customers"
        }
      ],
      "card_ref": "https://example.com/preview",
      "blocking": false,
      "priority": "high",
      "created_at": "2026-11-23T14:00:00.000Z",
      "updated_at": "2026-11-23T15:00:00.000Z"
    },
    {
      "id": "sample-preview-reminder",
      "title": "Pilot reminder schedule",
      "context": "The pilot group needs a reminder before the preview closes.",
      "question": "Who should receive the reminder first?",
      "what_happens_after": "The assistant sends the reminder to the selected group.",
      "options": [
        {
          "id": "team",
          "label": "Internal team"
        },
        {
          "id": "pilot",
          "label": "Pilot customers"
        }
      ],
      "card_ref": "https://example.com/preview",
      "blocking": false,
      "priority": "medium",
      "created_at": "2026-11-23T14:00:00.000Z",
      "updated_at": "2026-11-23T15:00:00.000Z"
    },
    {
      "id": "sample-preview-draft",
      "title": "Preview draft recipients",
      "context": "The preview draft is ready to share.",
      "question": "Who should receive the draft?",
      "what_happens_after": "The assistant sends the draft to the selected group.",
      "options": [
        {
          "id": "team",
          "label": "Internal team"
        },
        {
          "id": "pilot",
          "label": "Pilot customers"
        }
      ],
      "card_ref": "https://example.com/preview",
      "blocking": false,
      "priority": "medium",
      "created_at": "2026-11-23T14:00:00.000Z",
      "updated_at": "2026-11-23T14:30:00.000Z",
      "answer": {
        "answer": "team",
        "answer_label": "Internal team",
        "answered_at": "2026-11-23T14:30:00.000Z",
        "answered_by": "chat"
      }
    }
  ],
  "glance": {
    "waiting": [
      {
        "title": "Fix checkout retry",
        "who": "Waiting on CI",
        "link": "https://github.com/acme/example-api/pull/11",
        "base": "main"
      }
    ],
    "others": [],
    "tickets": [
      {
        "id": "PROJ-118",
        "title": "Add a cookie banner",
        "status": "To Do",
        "link": "https://example.com/tickets/PROJ-118"
      }
    ]
  }
}
/* BOARD-JSON-END */
;
