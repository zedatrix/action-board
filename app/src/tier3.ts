import { cut, githubUrl, type Tier3Pr } from "./feedTypes";
import { isBotReviewer } from "./reviewAuthors";

export const TIER3_LABEL = "review-tier:3";

const tier3Signature = /^(?:\*\*)?Cally QA\b|Cally, Ethan['’]s QA bot/i;

export const isCallyReview = (body?: string | null): boolean => tier3Signature.test(body ?? "");

export type Review = {
  body?: string | null;
  state?: string;
  submittedAt?: string | null;
  commit?: { oid?: string } | null;
  author?: { login?: string; __typename?: string } | null;
};

type ReviewConnection = { nodes?: (Review | null)[] };
type OtherHumanReviews = {
  author?: { login?: string } | null;
  allReviews?: ReviewConnection;
  latestOpinionatedReviews?: ReviewConnection;
  latestReviews?: ReviewConnection;
};

type Tier3Node = OtherHumanReviews & {
  state?: string;
  isDraft?: boolean;
  number: number;
  url?: string;
  repository?: { name?: string };
  title?: string;
  headRefName?: string;
  headRefOid?: string;
  updatedAt?: string;
  createdAt?: string;
  labels?: { nodes?: ({ name?: string } | null)[] };
  reviewRequests?: { nodes?: ({ requestedReviewer?: { login?: string } | null } | null)[] };
  ownReviews?: ReviewConnection;
};

const timestamp = (at?: string | null) => Date.parse(at ?? "") || 0;

const reviewKey = (review: Review) =>
  JSON.stringify([review.author?.login?.toLowerCase(), review.state, review.submittedAt, review.commit?.oid]);

export function countOtherHumanApprovalsAtHead(pr: OtherHumanReviews, headSha: string, viewer = "zedatrix"): {
  count: number; logins: string[];
} {
  if (!headSha) return { count: 0, logins: [] };
  const excluded = new Set(["zedatrix", viewer.toLowerCase(), pr.author?.login?.toLowerCase()]);
  const reviews = [
    ...(pr.allReviews?.nodes ?? []),
    ...(pr.latestOpinionatedReviews?.nodes ?? []),
    ...(pr.latestReviews?.nodes ?? []),
  ];
  const callyReviews = new Set(reviews.flatMap((review) => review && isCallyReview(review.body) ? [reviewKey(review)] : []));
  const latest = new Map<string, { login: string; review: Review; at: number }>();
  for (const review of reviews) {
    const login = review?.author?.login;
    const typename = review?.author?.__typename;
    if (!review || !login || typename !== "User" || isBotReviewer(login, typename)) continue;
    const key = login.toLowerCase();
    if (excluded.has(key) || !review.state || review.state === "COMMENTED" || review.state === "PENDING" ||
        review.state === "DISMISSED" || callyReviews.has(reviewKey(review))) continue;
    const at = timestamp(review.submittedAt);
    const previous = latest.get(key);
    if (!previous || at > previous.at) latest.set(key, { login: previous?.login ?? login, review, at });
  }
  const logins = [...latest.values()]
    .filter(({ review }) => review.state === "APPROVED" && review.commit?.oid === headSha)
    .sort((a, b) => a.at - b.at)
    .map(({ login }) => login);
  return { count: logins.length, logins };
}

type HumanApprovals = Pick<Tier3Pr, "otherHumanApprovalsAtHead" | "otherHumanApproversAtHead">;

export function callyAtHead(qa: Review | undefined, headOid: string): Tier3Pr["cally"] {
  const commit = qa?.commit?.oid;
  if (!qa || !commit || !headOid) return "pending";
  if (commit !== headOid) return "stale";
  if (qa.state === "CHANGES_REQUESTED" || /\bChanges requested\b/i.test(qa.body ?? "")) return "changes_requested";
  if (qa.state === "APPROVED" && /\*\*Cally QA:\*\*\s*Approved/i.test(qa.body ?? "")) return "approved";
  return "pending";
}

export function classifyTier3(pr: Tier3Node, login: string): (Omit<Tier3Pr, "ci" | "checks"> & Required<HumanApprovals>) | undefined {
  const viewer = login.toLowerCase();
  const author = pr.author?.login ?? "unknown";
  const link = githubUrl(pr.url);
  if (!link || pr.state !== "OPEN" || pr.isDraft || author.toLowerCase() === viewer ||
      !pr.labels?.nodes?.some((label) => label?.name === TIER3_LABEL)) return;

  const head_oid = pr.headRefOid ?? "";
  const head = pr.headRefName ?? "";
  const reviews = (pr.ownReviews?.nodes ?? [])
    .filter((review): review is Review => review?.author?.login?.toLowerCase() === viewer &&
      review.state !== "DISMISSED" && review.state !== "PENDING")
    .sort((a, b) => timestamp(b.submittedAt) - timestamp(a.submittedAt));
  const qa = reviews.find((review) => isCallyReview(review.body) &&
    (review.state === "APPROVED" || review.state === "CHANGES_REQUESTED"));
  const cally_commit = qa?.commit?.oid;
  const cally = callyAtHead(qa, head_oid);
  const personal = reviews.find((review) => !isCallyReview(review.body) && review.state !== "COMMENTED");
  const ethan = head_oid && personal?.state === "APPROVED" && personal.commit?.oid === head_oid ? "approved" : "needed";
  const id = (pr.title?.match(/\bROWS-\d+\b/i) ?? head.match(/\bROWS-\d+\b/i))?.[0].toUpperCase();

  const { count, logins } = countOtherHumanApprovalsAtHead(pr, head_oid, login);

  return {
    link, repo: pr.repository?.name ?? "", number: pr.number, title: cut(pr.title, 500), author, head, head_oid,
    updated_at: pr.updatedAt ?? "", created_at: pr.createdAt ?? "",
    requested: pr.reviewRequests?.nodes?.some((request) => request?.requestedReviewer?.login?.toLowerCase() === viewer) ?? false,
    cally, ethan,
    otherHumanApprovalsAtHead: count, otherHumanApproversAtHead: logins,
    ...(qa?.submittedAt ? { cally_at: qa.submittedAt } : {}),
    ...(cally_commit ? { cally_commit } : {}),
    ...(id ? { ticket: { id, url: `https://linear.app/rows/issue/${id}` } } : {}),
  };
}

export const CALLY_LABEL: Record<Tier3Pr["cally"], string> = {
  approved: "Approved at head",
  changes_requested: "Changes requested",
  stale: "Stale (older head)",
  pending: "Pending",
};

const CALLY_ORDER = { approved: 0, changes_requested: 1, stale: 2, pending: 3 };

const HUMAN_APPROVALS_NEEDED = 2;
type Tier3Readiness = HumanApprovals & Pick<Tier3Pr, "cally">;
const humanApprovalCount = (pr: HumanApprovals): number => pr.otherHumanApprovalsAtHead ?? 0;
export const isTier3Ready = (pr: Tier3Readiness): boolean =>
  humanApprovalCount(pr) >= HUMAN_APPROVALS_NEEDED && pr.cally === "approved";
export const tier3HumanApprovers = (pr: HumanApprovals): string[] => pr.otherHumanApproversAtHead ?? [];
export function tier3HumanApprovalLabel(pr: Tier3Readiness): string {
  const count = humanApprovalCount(pr);
  const label = isTier3Ready(pr) ? "Ready for you" : count >= HUMAN_APPROVALS_NEEDED ? "Waiting on Cally" : "Waiting";
  return `${label} (${count}/${HUMAN_APPROVALS_NEEDED})`;
}

export function sortTier3(prs: readonly Tier3Pr[]): Tier3Pr[] {
  return [...prs].sort((a, b) => Number(isTier3Ready(b)) - Number(isTier3Ready(a)) ||
    CALLY_ORDER[a.cally] - CALLY_ORDER[b.cally] || timestamp(b.updated_at) - timestamp(a.updated_at));
}

export const needsEthan = (pr: Tier3Pr): boolean => pr.ethan === "needed";
export const ethanLabel = (pr: Tier3Pr): string => needsEthan(pr) ? "Needed" : "Approved";
