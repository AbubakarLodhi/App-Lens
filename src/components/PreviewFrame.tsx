import { useEffect, useRef, useState } from "react";

interface PreviewFrameProps {
  url: string;
  onLoad?: (doc: Document) => void;
  height?: number;
}

export default function PreviewFrame({ url, onLoad, height = 400 }: PreviewFrameProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [resolvedUrl, setResolvedUrl] = useState(url);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      if (url.startsWith("/")) {
        setResolvedUrl(`${window.location.origin}${url}`);
      } else {
        new URL(url);
        setResolvedUrl(url);
      }
      setError(null);
    } catch {
      setError("Invalid URL");
    }
  }, [url]);

  const handleLoad = () => {
    const iframe = iframeRef.current;
    if (!iframe) return;

    try {
      const doc = iframe.contentDocument;
      if (doc) onLoad?.(doc);
    } catch {
      setError("Cannot access iframe content (cross-origin). Use /demo for full inspection.");
    }
  };

  return (
    <div className="preview-frame">
      {error && <div className="alert alert-warning">{error}</div>}
      <iframe
        ref={iframeRef}
        src={resolvedUrl}
        title="Preview"
        style={{ width: "100%", height, border: "1px solid var(--border)", borderRadius: 8 }}
        onLoad={handleLoad}
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
      />
    </div>
  );
}
