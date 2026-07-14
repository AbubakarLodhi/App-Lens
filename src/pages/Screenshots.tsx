import html2canvas from "html2canvas";
import { useRef, useState } from "react";
import PageHeader from "../components/PageHeader";
import PreviewFrame from "../components/PreviewFrame";
import { useApp } from "../context/AppContext";
import { captureScreenshotRemote } from "../services/screenshotCapture";
import {
  dataUrlToBlob,
  deleteScreenshotBlob,
  getScreenshotBlob,
  readPngDimensions,
  saveScreenshotBlob,
} from "../services/screenshotStorage";
import { getProjectSiteAuth } from "../services/siteAuth";
import { isSameOrigin, resolveTargetUrl } from "../services/urlUtils";
import type { Screenshot } from "../types";

function getPreviewSrc(shot: Screenshot): string {
  return shot.previewDataUrl || shot.dataUrl || "";
}

async function getDownloadBlob(shot: Screenshot): Promise<Blob> {
  const stored = await getScreenshotBlob(shot.id);
  if (stored) return stored;

  if (shot.dataUrl) {
    return dataUrlToBlob(shot.dataUrl);
  }

  throw new Error("Full-page image not found. Delete this screenshot and capture again.");
}

export default function Screenshots() {
  const { targetUrl, screenshots, setScreenshots, activeProject } = useApp();
  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const [capturing, setCapturing] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const captureFromIframe = async (): Promise<{ previewDataUrl: string; fullDataUrl: string }> => {
    const iframe = document.querySelector<HTMLIFrameElement>('iframe[title="Preview"]');
    const canvas = canvasRef.current;
    if (!iframe || !canvas) {
      throw new Error("Preview frame is not ready.");
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Could not create canvas context.");
    }

    canvas.width = iframe.offsetWidth;
    canvas.height = iframe.offsetHeight;

    const doc = iframe.contentDocument;
    if (!doc?.body) {
      throw new Error("Cannot access preview frame (cross-origin).");
    }

    const frameCanvas = await html2canvas(doc.body, {
      width: iframe.offsetWidth,
      height: iframe.offsetHeight,
      useCORS: true,
    });
    ctx.drawImage(frameCanvas, 0, 0);
    const dataUrl = canvas.toDataURL("image/png");
    return { previewDataUrl: dataUrl, fullDataUrl: dataUrl };
  };

  const captureScreenshot = async () => {
    setCapturing(true);
    setCaptureError(null);

    try {
      const resolved = resolveTargetUrl(targetUrl);
      const id = crypto.randomUUID();
      let previewDataUrl: string;
      let fullDataUrl: string;
      let width: number | undefined;
      let height: number | undefined;

      if (resolved && !isSameOrigin(resolved)) {
        const captured = await captureScreenshotRemote(
          resolved,
          5000,
          getProjectSiteAuth(activeProject),
        );
        previewDataUrl = captured.previewDataUrl;
        fullDataUrl = captured.fullDataUrl;
        width = captured.width;
        height = captured.height;
      } else {
        const captured = await captureFromIframe();
        previewDataUrl = captured.previewDataUrl;
        fullDataUrl = captured.fullDataUrl;
      }

      const savedBlob = await saveScreenshotBlob(id, fullDataUrl);
      const savedDims = readPngDimensions(await savedBlob.arrayBuffer());
      const previewDims = readPngDimensions(await dataUrlToBlob(previewDataUrl).arrayBuffer());

      if (savedDims && previewDims && savedDims.height <= previewDims.height + 50) {
        throw new Error(
          "Full-page capture failed — only a viewport image was saved. Try again in a few seconds.",
        );
      }

      const screenshot: Screenshot = {
        id,
        name: name || `Screenshot ${screenshots.length + 1}`,
        previewDataUrl,
        url: targetUrl,
        createdAt: new Date().toISOString(),
        notes,
        width: savedDims?.width ?? width,
        height: savedDims?.height ?? height,
      };
      setScreenshots((prev) => [screenshot, ...prev]);
      setName("");
      setNotes("");
    } catch (err) {
      setCaptureError(err instanceof Error ? err.message : "Screenshot capture failed.");
    } finally {
      setCapturing(false);
    }
  };

  const download = async (shot: Screenshot) => {
    try {
      const blob = await getDownloadBlob(shot);
      const dims = readPngDimensions(await blob.arrayBuffer());
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const sizeLabel = dims ? `${dims.width}x${dims.height}` : "fullpage";
      a.download = `${shot.name.replace(/\s+/g, "-")}-${sizeLabel}.png`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setCaptureError(err instanceof Error ? err.message : "Download failed.");
    }
  };

  const viewFull = async (shot: Screenshot) => {
    try {
      const blob = await getDownloadBlob(shot);
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      setCaptureError(err instanceof Error ? err.message : "Could not open full screenshot.");
    }
  };

  const remove = async (id: string) => {
    await deleteScreenshotBlob(id).catch(() => {});
    setScreenshots((prev) => prev.filter((s) => s.id !== id));
  };

  const isExternal = !isSameOrigin(resolveTargetUrl(targetUrl));

  return (
    <div>
      <PageHeader
        title="Screenshots"
        description="Capture and manage testing screenshots from the target page."
      />

      <PreviewFrame url={targetUrl} height={300} />
      <canvas ref={canvasRef} style={{ display: "none" }} />

      {isExternal && (
        <div className="alert alert-info">
          Gallery shows a small preview. Download / View Full saves the entire scrollable page.
        </div>
      )}

      {captureError && <div className="alert alert-warning">{captureError}</div>}

      <div className="capture-form">
        <input
          placeholder="Screenshot name (optional)"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          placeholder="Notes (optional)"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
        <button
          type="button"
          className="btn btn-primary"
          onClick={captureScreenshot}
          disabled={capturing}
        >
          {capturing ? "Capturing..." : "Capture Screenshot"}
        </button>
      </div>

      <div className="gallery">
        {screenshots.length === 0 ? (
          <p className="empty-state">No screenshots yet.</p>
        ) : (
          screenshots.map((shot) => (
            <div className="gallery-card" key={shot.id}>
              <img
                className="screenshot-preview"
                src={getPreviewSrc(shot)}
                alt={shot.name}
              />
              <div className="gallery-info">
                <strong>{shot.name}</strong>
                <small>{new Date(shot.createdAt).toLocaleString()}</small>
                <small>{shot.url}</small>
                {shot.width && shot.height && (
                  <small>Full size: {shot.width}×{shot.height}px</small>
                )}
                {shot.notes && <p>{shot.notes}</p>}
                <div className="gallery-actions">
                  <button type="button" onClick={() => void viewFull(shot)}>View Full Page</button>
                  <button type="button" onClick={() => void download(shot)}>Download</button>
                  <button type="button" className="btn-danger-text" onClick={() => void remove(shot.id)}>
                    Delete
                  </button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
