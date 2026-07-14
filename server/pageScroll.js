/**
 * Scroll through a page to trigger lazy-loaded content, then return to the top.
 * Uses Node-driven steps so scans can log progress and honour cancellation between steps.
 */
export async function autoScrollPage(page, options = {}) {
  const {
    liveScan = false,
    step = liveScan ? 220 : 350,
    intervalMs = liveScan ? 320 : 150,
    maxMs = liveScan ? 30000 : 20000,
    onStep,
    shouldCancel,
  } = options;

  const start = Date.now();
  let lastHeight = 0;
  let stableAtBottom = 0;

  onStep?.(liveScan ? "Scrolling page — watch Chrome move through the site..." : "Scrolling page to load content...");

  while (Date.now() - start < maxMs) {
    if (shouldCancel?.()) {
      throw new Error("Scan cancelled by user.");
    }

    const metrics = await page.evaluate((stepPx) => {
      const scrollHeight = Math.max(
        document.body?.scrollHeight ?? 0,
        document.documentElement?.scrollHeight ?? 0,
      );
      const viewportHeight = window.innerHeight;
      if (scrollHeight <= viewportHeight + 4) {
        return { scrollHeight, atBottom: true, scrollY: 0, shortPage: true };
      }
      window.scrollBy(0, stepPx);
      const atBottom = window.scrollY + viewportHeight >= scrollHeight - 4;
      return { scrollHeight, atBottom, scrollY: window.scrollY, shortPage: false };
    }, step);

    if (metrics.shortPage) break;

    if (metrics.scrollHeight === lastHeight && metrics.atBottom) {
      stableAtBottom += 1;
      if (stableAtBottom >= 2) break;
    } else {
      stableAtBottom = 0;
      lastHeight = metrics.scrollHeight;
    }

    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  await page.evaluate(() => window.scrollTo(0, 0));
  await new Promise((resolve) => setTimeout(resolve, liveScan ? 700 : 500));
}
