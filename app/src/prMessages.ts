import type { ReactNode } from "react";
import type { PrFeedItem } from "./feedTypes";
import type { BoardItem } from "./messages";
import { CI_LABEL, linkKey, prIdentity } from "./prFeed";

export type RenderPrMessage = (item: BoardItem) => ReactNode;

type MessagePr = Pick<PrFeedItem, "title"> &
  Partial<Pick<PrFeedItem, "link" | "repo" | "number" | "author" | "ci" | "state">> & {
    ticket?: { id: string };
  };

export function prMessageItem(pr: MessagePr, view: string): BoardItem {
  const identity = pr.repo && pr.number ? { repo: pr.repo, number: pr.number } : prIdentity(pr.link);
  const ref = identity && `${identity.repo} #${identity.number}`;
  return {
    item_section: "pr",
    item_id: identity ? `${identity.repo}#${identity.number}` : linkKey(pr.link) || pr.title,
    item_title: ref ? `${ref}: ${pr.title}` : pr.title,
    item_link: pr.link?.trim(),
    item_status: pr.ci && pr.ci !== "none" ? CI_LABEL[pr.ci] : pr.state?.toLowerCase(),
    item_who: pr.author || undefined,
    item_context: `View: ${view}. ${ref ? `${ref} ` : ""}"${pr.title}"${pr.ticket ? ` (Linear: ${pr.ticket.id})` : ""}`,
  };
}
