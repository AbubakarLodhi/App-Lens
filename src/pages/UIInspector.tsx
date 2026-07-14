import { useCallback, useEffect, useRef, useState } from "react";
import PageHeader from "../components/PageHeader";
import PreviewFrame from "../components/PreviewFrame";
import { useApp } from "../context/AppContext";
import { captureUiRemote } from "../services/uiCapture";
import {
  elementsHaveDimensions,
  extractColorScheme,
  inspectDocument,
  rgbToHex,
} from "../services/uiInspector";
import { getProjectSiteAuth } from "../services/siteAuth";
import { isSameOrigin, resolveTargetUrl } from "../services/urlUtils";
import type { ColorSchemeEntry, UIElementInfo } from "../types";

type Tab = "elements" | "colors" | "dimensions";

export default function UIInspector() {
  const { targetUrl, lastAnalysis, activeProject } = useApp();
  const [tab, setTab] = useState<Tab>("elements");
  const [elements, setElements] = useState<UIElementInfo[]>([]);
  const [colors, setColors] = useState<ColorSchemeEntry[]>([]);
  const [uiLoading, setUiLoading] = useState(false);
  const [uiError, setUiError] = useState<string | null>(null);
  const [selected, setSelected] = useState<UIElementInfo | null>(null);
  const [filter, setFilter] = useState("");

  const resolvedUrl = resolveTargetUrl(targetUrl);
  const uiFetchStarted = useRef(false);

  const needsRemoteUi = useCallback(
    (els: UIElementInfo[], cols: ColorSchemeEntry[]) =>
      !isSameOrigin(resolvedUrl) &&
      (!elementsHaveDimensions(els) || cols.length === 0),
    [resolvedUrl],
  );

  const loadRemoteUi = useCallback(() => {
    if (!resolvedUrl || isSameOrigin(resolvedUrl) || uiLoading || uiFetchStarted.current) return;
    uiFetchStarted.current = true;
    setUiLoading(true);
    setUiError(null);
    captureUiRemote(resolvedUrl, 5000, getProjectSiteAuth(activeProject))
      .then((captured) => {
        if (captured.elements.length > 0) setElements(captured.elements);
        if (captured.colors.length > 0) setColors(captured.colors);
      })
      .catch((err) => {
        setUiError(err instanceof Error ? err.message : "Failed to load UI data.");
      })
      .finally(() => setUiLoading(false));
  }, [resolvedUrl, uiLoading, activeProject]);

  useEffect(() => {
    uiFetchStarted.current = false;
  }, [resolvedUrl]);

  useEffect(() => {
    if (lastAnalysis && lastAnalysis.url === resolvedUrl) {
      setElements(lastAnalysis.elements);
      setColors(lastAnalysis.colors);
      if (needsRemoteUi(lastAnalysis.elements, lastAnalysis.colors)) {
        loadRemoteUi();
      }
    }
  }, [lastAnalysis, resolvedUrl, loadRemoteUi, needsRemoteUi]);

  useEffect(() => {
    if (
      (tab === "colors" || tab === "dimensions" || tab === "elements") &&
      needsRemoteUi(elements, colors) &&
      !uiLoading
    ) {
      loadRemoteUi();
    }
  }, [tab, elements, colors, uiLoading, loadRemoteUi, needsRemoteUi]);

  const handleFrameLoad = (doc: Document) => {
    setElements(inspectDocument(doc));
    setColors(extractColorScheme(doc));
    setUiError(null);
  };

  const filtered = elements.filter(
    (el) =>
      el.tag.includes(filter.toLowerCase()) ||
      el.selector.includes(filter.toLowerCase()) ||
      el.text.toLowerCase().includes(filter.toLowerCase()),
  );

  const dimensionElements = elements.filter((el) => el.width > 0 || el.height > 0);

  return (
    <div>
      <PageHeader
        title="UI Inspector"
        description="Inspect dimensions, color scheme, spacing, and UI components on the target page."
      />

      {lastAnalysis?.url === resolvedUrl && (
        <div className="alert alert-info">Showing results from auto-scan. Preview below for live inspection.</div>
      )}

      {uiLoading && (
        <div className="alert alert-info">Loading dimensions and colors from rendered page...</div>
      )}
      {uiError && <div className="alert alert-warning">{uiError}</div>}

      <PreviewFrame url={targetUrl} onLoad={handleFrameLoad} height={320} />

      <div className="tabs">
        {(["elements", "colors", "dimensions"] as Tab[]).map((t) => (
          <button key={t} type="button" className={tab === t ? "active" : ""} onClick={() => setTab(t)}>
            {t === "elements" ? "Components" : t === "colors" ? "Color Scheme" : "Dimensions"}
          </button>
        ))}
      </div>

      {tab === "elements" && (
        <div className="inspector-panel">
          <input
            className="search-input"
            placeholder="Filter by tag, selector, or text..."
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <div className="split-view">
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Selector</th>
                    <th>Tag</th>
                    <th>Text</th>
                    <th>Size</th>
                    <th>Colors</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="empty-state">
                        {uiLoading ? "Loading components..." : "No components with dimensions found."}
                      </td>
                    </tr>
                  ) : (
                    filtered.map((el, i) => (
                      <tr
                        key={`${el.selector}-${i}`}
                        className={selected?.selector === el.selector ? "selected" : ""}
                        onClick={() => setSelected(el)}
                      >
                        <td><code>{el.selector}</code></td>
                        <td>{el.tag}</td>
                        <td>{el.text}</td>
                        <td>{el.width}×{el.height}</td>
                        <td>
                          <span className="color-swatch" style={{ background: el.backgroundColor }} title={el.backgroundColor} />
                          <span className="color-swatch" style={{ background: el.color }} title={el.color} />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {selected && (
              <div className="detail-panel">
                <h3>Element Details</h3>
                <dl>
                  <dt>Selector</dt><dd><code>{selected.selector}</code></dd>
                  <dt>Dimensions</dt><dd>{selected.width} × {selected.height} px at ({selected.x}, {selected.y})</dd>
                  <dt>Background</dt><dd>{selected.backgroundColor} ({rgbToHex(selected.backgroundColor)})</dd>
                  <dt>Text Color</dt><dd>{selected.color} ({rgbToHex(selected.color)})</dd>
                  <dt>Font</dt><dd>{selected.fontSize} {selected.fontFamily}</dd>
                  <dt>Margin</dt><dd>{selected.margin}</dd>
                  <dt>Padding</dt><dd>{selected.padding}</dd>
                  <dt>Border Radius</dt><dd>{selected.borderRadius}</dd>
                  <dt>Display</dt><dd>{selected.display}</dd>
                </dl>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "colors" && (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Color</th>
                <th>Hex</th>
                <th>Usage Count</th>
                <th>Sample Elements</th>
              </tr>
            </thead>
            <tbody>
              {colors.length === 0 ? (
                <tr>
                  <td colSpan={4} className="empty-state">
                    {uiLoading
                      ? "Extracting colors..."
                      : "No colors found. Re-scan the URL or ensure the API server is running."}
                  </td>
                </tr>
              ) : (
                colors.map((c) => (
                  <tr key={c.color}>
                    <td><span className="color-swatch large" style={{ background: c.color }} /></td>
                    <td><code>{rgbToHex(c.color)}</code></td>
                    <td>{c.count}</td>
                    <td>{c.elements.join(", ")}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === "dimensions" && (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Component</th>
                <th>Width</th>
                <th>Height</th>
                <th>Position (X, Y)</th>
                <th>Margin</th>
                <th>Padding</th>
              </tr>
            </thead>
            <tbody>
              {dimensionElements.length === 0 ? (
                <tr>
                  <td colSpan={6} className="empty-state">
                    {uiLoading
                      ? "Measuring components..."
                      : "No dimension data. Re-scan the URL or ensure the API server is running."}
                  </td>
                </tr>
              ) : (
                dimensionElements.map((el, i) => (
                  <tr key={`dim-${i}`}>
                    <td><code>{el.selector}</code></td>
                    <td>{el.width}px</td>
                    <td>{el.height}px</td>
                    <td>({el.x}, {el.y})</td>
                    <td>{el.margin}</td>
                    <td>{el.padding}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
