import { useMemo, type ReactNode } from "react";
import { documents } from "./data/documents";
import { documentsTestable } from "./data/documents-testable";
import { EpicSection } from "./EpicSection";
import type { BoardItem } from "./messages";
import { ProjectPrs, type ProjectPrProps } from "./ProjectPrsSection";
import { testableEntry } from "./search";
import { useSearchEntries } from "./searchContext";
import { TestableSection } from "./TestableSection";

// Only the component is exported so edits to either Documents data file hot-reload this tab.
export function DocumentsTab({ renderMessage, ...prs }: ProjectPrProps & { renderMessage?: (item: BoardItem) => ReactNode }) {
  const { parent, counts } = documents;
  const epic = useMemo(() => ({ key: "Epic", ...parent, ...counts }), [parent, counts]);
  const { items } = documentsTestable;
  const entries = useMemo(() => items.map((item) =>
    testableEntry(item, item.milestone === epic.id ? epic : undefined, "documents")), [epic, items]);
  useSearchEntries(entries);

  return (
    <main className="payroll">
      <EpicSection data={documents} heading="Documents Project" progressLabel="Documents project progress" tab="documents"
        renderMessage={renderMessage} />
      <div className="project-details">
        <TestableSection testable={documentsTestable} milestones={[epic]} view="Documents Project" renderMessage={renderMessage} />
      </div>
      <ProjectPrs project="documents" {...prs} />
    </main>
  );
}
