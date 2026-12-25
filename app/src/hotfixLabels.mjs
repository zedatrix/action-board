export function isHotfixLabel(name) {
  return typeof name === "string" && name.toLowerCase().replace(/[^a-z]/g, "").includes("hotfix");
}
