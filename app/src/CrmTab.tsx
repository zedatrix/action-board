import type { ReactNode } from "react";
import { crm } from "./data/crm";
import { EpicSection } from "./EpicSection";
import type { BoardItem } from "./messages";

export function CrmTab({ renderMessage }: { renderMessage?: (item: BoardItem) => ReactNode }) {
  return (
    <main className="payroll">
      <EpicSection data={crm} heading="CRM Project" progressLabel="CRM project progress" tab="crm" renderMessage={renderMessage} />
    </main>
  );
}
