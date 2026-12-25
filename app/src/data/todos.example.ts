import type { Todos } from "./types";
// The Board's to-do list. Change it only with `node bin/ab.mjs todo-add|todo-update|todo-comment|todo-done|todo-reopen`
// (the page writes through POST /__ab/todo, which runs ab). Everything between the two marker lines must stay valid JSON.
// Shape (types in ./types.ts):
//   { updated_at (ISO UTC), items: [{ id, name, description?, priority: "urgent"|"high"|"medium"|"low",
//     due?: { date: "YYYY-MM-DD", time?: "HH:MM" } (Eastern wall clock), parent_id? (subtask of a top-level to-do),
//     comments: [{ id, text, author, at }], created_at, updated_at, done_at? }] }
//   Done means done_at is set. Completing a parent leaves its subtasks as they are.
export const todos: Todos =
/* TODOS-JSON-START */
{
  "updated_at": "2026-12-25T20:46:10.233Z",
  "items": [
    {
      "id": "example-to-do-send-the-preview-43a579",
      "name": "Example to-do: send the preview",
      "priority": "high",
      "comments": [],
      "created_at": "2026-12-25T20:46:07.761Z",
      "updated_at": "2026-12-25T20:46:07.761Z"
    },
    {
      "id": "example-subtask-check-the-mobile-layout-9024aa",
      "name": "Example subtask: check the mobile layout",
      "priority": "medium",
      "parent_id": "example-to-do-send-the-preview-43a579",
      "comments": [],
      "created_at": "2026-12-25T20:46:10.233Z",
      "updated_at": "2026-12-25T20:46:10.233Z"
    }
  ]
}
/* TODOS-JSON-END */
;
