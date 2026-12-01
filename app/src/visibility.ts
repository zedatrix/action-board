import type { Answer, Decision } from "./data/types";

type LocalAnswers = Record<string, { status?: string; payload?: Partial<Answer> }>;

export function wasReraised(decision: Decision, answeredAt: string | undefined): boolean {
  return Date.parse(decision.updated_at ?? decision.created_at) > Date.parse(answeredAt ?? "");
}

// The dock and the queue both treat file answers as final. The queue also hides a card with a saved
// answer until the file records it or the card is re-raised.
export function needsYou(decisions: Decision[], appAnswered: LocalAnswers): Decision[] {
  return decisions.filter((d) => !d.answer && (
    !Object.prototype.hasOwnProperty.call(appAnswered, d.id) || wasReraised(d, appAnswered[d.id]?.payload?.answered_at)
  ));
}
