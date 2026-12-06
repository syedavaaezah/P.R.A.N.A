import "../styles/index.css";
import React, { useMemo, useState } from "react";
import ReactDOM from "react-dom/client";
import { EmergencyQrPage } from "./pages/emergency/EmergencyQrPage";
import { PublicEmergencyPage } from "./pages/public/PublicEmergencyPage";
import { createDemoEmergencyApiD } from "./mockEmergencyApi";

function PreviewDShell() {
  const initialParams = new URLSearchParams(window.location.search);
  const initialView =
    initialParams.get("view") === "public" ? "public" : "settings";
  const [view, setView] = useState<"settings" | "public">(initialView);
  const demoApi = useMemo(() => createDemoEmergencyApiD(), []);

  return (
    <div className="min-h-screen bg-bg text-text">
      <div className="sticky top-0 z-40 border-b border-border bg-surface px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <span className="rounded bg-primary/10 px-2 py-0.5 text-primary">
            Member D Preview
          </span>
          <span className="text-muted font-normal">
            Synthetic demo data (Neha K., Epilepsy)
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setView("settings")}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium border ${
              view === "settings"
                ? "bg-primary text-white border-primary"
                : "bg-surface text-text border-border"
            }`}
          >
            Emergency QR Settings (Profile / Contacts / QR / Print)
          </button>
          <button
            type="button"
            onClick={() => setView("public")}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium border ${
              view === "public"
                ? "bg-danger text-white border-danger"
                : "bg-surface text-text border-border"
            }`}
          >
            Public Emergency Page (/e/:token)
          </button>
        </div>
      </div>

      <div className="mx-auto max-w-5xl p-4 sm:p-6">
        {view === "settings" ? (
          <EmergencyQrPage api={demoApi} />
        ) : (
          <PublicEmergencyPage token="demo-neha-epilepsy-token" api={demoApi} />
        )}
      </div>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <PreviewDShell />
  </React.StrictMode>,
);
