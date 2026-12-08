import React from "react";
import ReactDOM from "react-dom/client";
import { PrivacyMonitor } from "./crypto/privacy_monitor.ts";
import { ErrorBoundary } from "./components/feedback/ErrorBoundary.tsx";
import { App } from "./App.tsx";
import "./index.css";
import { SieveWasmBridge, FilterOp } from "./sieve.ts";

// Enforce synchronous pre-mount air-gap interception before React renders
PrivacyMonitor.getInstance().start();

const rootEl =
  typeof document !== "undefined"
    ? (document.getElementById("root") ?? document.getElementById("app"))
    : null;
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>
  );
}

export { SieveWasmBridge, FilterOp };
export * from "./workers/protocol.ts";
export * from "./workers/worker_pool.ts";
export * from "./storage/db.ts";
export * from "./storage/repositories/history.repo.ts";
export * from "./state/useSieveStore.ts";
export * from "./crypto/pii_scrubber.ts";
export * from "./crypto/privacy_monitor.ts";
export * from "./crypto/attestation.ts";
export * from "./crypto/hash.ts";
export * from "./utils/logger.ts";
export * from "./config/env.ts";
export * from "./components/privacy/PrivacyBadgeModal.tsx";
export * from "./components/feedback/ErrorBoundary.tsx";
export * from "./components/dropzone/ArchivalNoticeBanner.tsx";
export * from "./components/dropzone/FileDropzone.tsx";
export * from "./components/dashboard/ExecutiveDashboard.tsx";
export * from "./components/kpi/SpendWaterfallBar.tsx";
export * from "./components/kpi/BidElasticityProbe.tsx";
export * from "./utils/executiveAnalytics.ts";
export * from "./components/sliders/ThresholdControls.tsx";
export * from "./components/grid/KeywordVirtualGrid.tsx";
export * from "./components/badges/CollisionBadge.tsx";
