declare global {
  interface Window {
    applens?: {
      fetchPage: (url: string) => Promise<{ html: string; status: number }>;
    };
  }
}

export async function fetchPageHtml(url: string): Promise<{ html: string; status: number } | null> {
  // 1. Electron desktop app — no CORS limits
  if (window.applens?.fetchPage) {
    try {
      return await window.applens.fetchPage(url);
    } catch {
      // fall through
    }
  }

  // 2. Vite dev proxy — fetches any URL server-side during npm run dev
  try {
    const proxy = await fetch(`/api/fetch-page?url=${encodeURIComponent(url)}`);
    if (proxy.ok) {
      const data = (await proxy.json()) as { html: string; status: number };
      if (data.html) return data;
    }
  } catch {
    // fall through
  }

  // 3. Direct browser fetch (works for same-origin pages)
  try {
    const response = await fetch(url);
    if (response.ok) {
      const html = await response.text();
      return { html, status: response.status };
    }
  } catch {
    // fall through
  }

  return null;
}
