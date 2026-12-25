import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RootErrorBoundary } from "./RootErrorBoundary";
import Tabs from "./Tabs";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RootErrorBoundary>
      <Tabs />
    </RootErrorBoundary>
  </StrictMode>,
);
