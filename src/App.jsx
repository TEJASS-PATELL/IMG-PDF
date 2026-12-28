import React, { useEffect, useState } from "react";
import { FileText, Image as ImageIcon, ShieldCheck } from "lucide-react";
import Darkroom from "./Darkroom";
import FolioPress from "./FolioPress";
import "./studio.css";

export default function App() {
  const [activeTool, setActiveTool] = useState("image"); // "image" | "pdf"
  const [imageCount, setImageCount] = useState(0);
  const [pdfPageCount, setPdfPageCount] = useState(0);

  // Hamesha crisp White Studio theme lock rakhega
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", "light");
  }, []);

  useEffect(() => {
    document.title =
      activeTool === "image"
        ? "Darkroom — Image Compressor & Editor"
        : "FolioPress — Image to PDF & Exact-Size PDF Studio";
  }, [activeTool]);

  return (
    <div className="unified-shell" data-theme="light">
      {/* SHARED TOP NAVIGATION & TOOL SWITCHER */}
      <header className="unified-topbar">
        <div className="unified-topbar-inner">
          <div className="unified-brand">
            <span className="unified-brand-mark" aria-hidden="true">
              {activeTool === "image" ? (
                <ImageIcon size={17} strokeWidth={2.2} />
              ) : (
                <FileText size={17} strokeWidth={2.2} />
              )}
            </span>
            <div className="unified-brand-copy">
              <strong>
                {activeTool === "image" ? "Darkroom" : "FolioPress"}
              </strong>
              <span>Local Media Suite</span>
            </div>
          </div>

          {/* MAIN TOOL TOGGLE SWITCH */}
          <nav
            className="tool-switcher"
            role="tablist"
            aria-label="Switch studio tool"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTool === "image"}
              className={`tool-switch-btn ${
                activeTool === "image" ? "is-active" : ""
              }`}
              onClick={() => setActiveTool("image")}
            >
              <ImageIcon size={15} strokeWidth={2.1} />
              <span>Image Compressor</span>
              {imageCount > 0 && (
                <em className="tool-switch-badge">{imageCount}</em>
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTool === "pdf"}
              className={`tool-switch-btn ${
                activeTool === "pdf" ? "is-active" : ""
              }`}
              onClick={() => setActiveTool("pdf")}
            >
              <FileText size={15} strokeWidth={2.1} />
              <span>PDF Studio</span>
              {pdfPageCount > 0 && (
                <em className="tool-switch-badge">{pdfPageCount}</em>
              )}
            </button>
          </nav>

          <div className="unified-topbar-meta">
            <span className="unified-privacy-chip">
              <ShieldCheck size={14} strokeWidth={2.2} />
              100% On-Device
            </span>
          </div>
        </div>
      </header>

      {/* BOTH APPS STAY MOUNTED SO FILES NEVER RESET ON TOGGLE */}
      <div
        className="darkroom-scope"
        style={{ display: activeTool === "image" ? "block" : "none" }}
        aria-hidden={activeTool !== "image"}
      >
        <Darkroom
          isActive={activeTool === "image"}
          onCountChange={setImageCount}
          onSwitchToPdf={() => setActiveTool("pdf")}
        />
      </div>

      <div
        className="foliopress-scope"
        style={{ display: activeTool === "pdf" ? "block" : "none" }}
        aria-hidden={activeTool !== "pdf"}
      >
        <FolioPress
          isActive={activeTool === "pdf"}
          onCountChange={setPdfPageCount}
          onSwitchToImage={() => setActiveTool("image")}
        />
      </div>
    </div>
  );
}