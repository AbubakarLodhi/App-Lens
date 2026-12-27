import { useEffect, useState } from "react";
import PageHeader from "../components/PageHeader";
import PreviewFrame from "../components/PreviewFrame";
import { useApp } from "../context/AppContext";
import {
  checkAllLinks,
  explainBrokenLink,
  extractLinksFromDocument,
  isBrokenLink,
} from "../services/linkChecker";
import { formatDisplayUrl, resolveTargetUrl } from "../services/urlUtils";
import type { LinkCheckResult } from "../types";

export default function BrokenLinks() {
  const { targetUrl, lastAnalysis } = useApp();
  const [links, setLinks] = useState<{ url: string; text: string }[]>([]);
  const [results, setResults] = useState<LinkCheckResult[]>([]);
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });

  useEffect(() => {
    if (lastAnalysis && lastAnalysis.url === resolveTargetUrl(targetUrl)) {
      setResults(lastAnalysis.links);
      setLinks(lastAnalysis.links.map((l) => ({ url: l.url, text: l.text })));
    }
  }, [lastAnalysis, targetUrl]);

  const handleFrameLoad = (doc: Document) => {
    const base = resolveTargetUrl(targetUrl);
    setLinks(extractLinksFromDocument(doc, base));
    if (!lastAnalysis || lastAnalysis.url !== base) setResults([]);
  };

  const runScan = async () => {
    if (links.length === 0) return;
    setScanning(true);
    setProgress({ done: 0, total: links.length });

    const scanResults = await checkAllLinks(links, (done, total) => {
      setProgress({ done, total });
    });

    setResults(scanResults);
    setScanning(false);
  };

  const statusClass = (row: LinkCheckResult) => {
    if (row.status === "pending") return "status-pending";
    if (row.status === "skipped" || row.status === "unverified") return "status-warn";
    if (row.status === "error") return "status-fail";
    if (typeof row.status === "number" && row.status >= 200 && row.status < 400) return "status-pass";
    if (typeof row.status === "number" && row.status >= 400) return "status-fail";
    return "status-warn";
  };

  const statusLabel = (row: LinkCheckResult) => {
    if (row.status === "pending") return "—";
    if (row.status === "skipped") return "Skipped";
    if (row.status === "unverified") return "Unverified";
    if (row.status === "error") return "Error";
    if (row.status === 0) return "Unknown";
    return String(row.status);
  };

  const displayResults: LinkCheckResult[] =
    results.length > 0
      ? results
      : links.map((l) => ({ ...l, status: "pending" as const, responseTime: null }));
  const brokenCount = results.filter(isBrokenLink).length;

  return (
    <div>
      <PageHeader
        title="Broken Link Checker"
        description="Scan all links on the target page for broken URLs, status codes, and response times."
        actions={
          <button type="button" className="btn btn-primary" onClick={runScan} disabled={scanning || links.length === 0}>
            {scanning ? `Scanning ${progress.done}/${progress.total}...` : `Re-scan ${links.length} Links`}
          </button>
        }
      />

      {lastAnalysis?.url === resolveTargetUrl(targetUrl) && results.length > 0 && (
        <div className="alert alert-info">Showing link results from auto-scan.</div>
      )}

      <PreviewFrame url={targetUrl} onLoad={handleFrameLoad} height={200} />

      {results.length > 0 && (
        <div className="summary-bar">
          <span>Total: {results.length}</span>
          <span className="status-pass">
            OK:{" "}
            {results.length -
              brokenCount -
              results.filter((r) => r.status === "skipped" || r.status === "unverified").length}
          </span>
          <span className="status-fail">Broken: {brokenCount}</span>
          <span className="status-warn">
            Skipped / Unverified:{" "}
            {results.filter((r) => r.status === "skipped" || r.status === "unverified").length}
          </span>
        </div>
      )}

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Link Text</th>
              <th>URL</th>
              <th>Status</th>
              <th>Response Time</th>
              <th>Reason</th>
            </tr>
          </thead>
          <tbody>
            {displayResults.map((row, i) => {
              const broken = isBrokenLink(row);
              const reason =
                row.reason ??
                (broken ? explainBrokenLink(row) : row.status === "skipped" ? row.reason : undefined);

              return (
                <tr key={i} className={broken ? "row-broken" : undefined}>
                  <td>{row.text}</td>
                  <td>
                    <a href={row.url} target="_blank" rel="noreferrer" title={row.url}>
                      {formatDisplayUrl(row.url)}
                    </a>
                  </td>
                  <td className={statusClass(row)}>{statusLabel(row)}</td>
                  <td>{row.responseTime != null ? `${row.responseTime}ms` : "—"}</td>
                  <td className={broken ? "link-reason-fail" : "link-reason"}>
                    {row.status === "skipped"
                      ? (row.reason ?? "Non-HTTP link — not checked")
                      : row.status === "unverified"
                        ? (row.reason ?? "Could not verify automatically — may work in browser")
                        : broken
                          ? (reason || "—")
                          : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="hint">
        HTTP links are checked server-side. Social sites (LinkedIn, etc.) often block automated checks and show as
        Unverified even when they work in your browser. Email (mailto:) and phone (tel:) links are skipped.
      </p>
    </div>
  );
}
