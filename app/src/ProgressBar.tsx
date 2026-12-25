import { progressSummary } from "./payroll";

export function ProgressBar({ done, total, label, summary }: { done: number; total: number; label: string; summary?: string }) {
  const percent = total ? Math.round(100 * done / total) : 0;
  const progress = `${summary ?? progressSummary({ done, total })} (${percent}%)`;
  return (
    <div className="documents-progress">
      <progress aria-label={label} aria-valuemin={0} aria-valuemax={total || 1}
        aria-valuenow={done} aria-valuetext={progress} max={total || 1} value={done} />
      <span>{progress}</span>
    </div>
  );
}
