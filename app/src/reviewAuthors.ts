export const NOT_HUMAN = [
  "cursor",
  "cursor-bugbot",
  "bugbot",
  "github-actions",
  "codex",
  "chatgpt-codex-connector",
  "claude",
  "claude-code",
  "copilot",
  "copilot-pull-request-reviewer",
  "linear-code",
  "dependabot",
];

export function isBotReviewer(login: string, typename?: string): boolean {
  const key = login.toLowerCase();
  return typename === "Bot" || key.endsWith("[bot]") || NOT_HUMAN.includes(key);
}
