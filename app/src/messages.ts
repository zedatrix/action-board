const messageSections = ["epic", "hold", "milestone", "payroll_path", "pr", "ticket", "todo"] as const;
export const MESSAGE_SECTIONS: ReadonlySet<string> = new Set(messageSections);

// A board item as a "Message Six" note names it, in payload field names. Optional fields are absent, never null.
export type BoardItem = {
  item_id: string;
  item_section: (typeof messageSections)[number];
  item_title: string;
  item_who?: string;
  item_status?: string;
  item_link?: string;
  item_context?: string;
};

export type MessagePayload = { event: "item.message"; message_id: string } & BoardItem & { text: string; sent_at: string };

export function refusedMessageText(text: string): "blank" | "selector" | null {
  const note = text.trim();
  if (!note) return "blank";
  if (/^(?:[a-z][\w-]*(?:[.#][a-z_][\w-]*)+|[.#][a-z_][\w-]*)$/i.test(note)) return "selector";
  if (/^(?:[a-z][\w-]*)?\[[a-z_][\w-]*(?:=(?:[\w-]+|"[^"\s]*"|'[^'\s]*'))?\]$/i.test(note)) return "selector";
  return null;
}

// crypto.randomUUID only exists in secure contexts, and http://grok.board:8085 is not one.
export function newMessageId(c: Pick<Crypto, "getRandomValues"> & { randomUUID?: () => string } = globalThis.crypto): string {
  if (typeof c.randomUUID === "function") return c.randomUUID();
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// The item.message payload, fields in a fixed order. Throws on blank text; the text is trimmed.
export function buildMessagePayload(item: BoardItem, text: string, now: Date, messageId: string): MessagePayload {
  const t = text.trim();
  if (!t) throw new Error("Message is blank");
  const opt = (k: "item_who" | "item_status" | "item_link" | "item_context") =>
    item[k]?.trim() ? { [k]: item[k] } : {};
  return {
    event: "item.message",
    message_id: messageId,
    item_id: item.item_id,
    item_section: item.item_section,
    item_title: item.item_title,
    ...opt("item_who"),
    ...opt("item_status"),
    ...opt("item_link"),
    ...opt("item_context"),
    text: t,
    sent_at: now.toISOString(),
  };
}
