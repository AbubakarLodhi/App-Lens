/** Max time to wait for a UI state condition (modal open, element visible, etc.). */
export const STATE_WAIT_MS = 5000;

const MODAL_OPEN_CLASS = /\b(open|show|active|visible|is-open)\b/i;

/**
 * Browser-side helpers (passed to page.waitForFunction / page.evaluate).
 */
export function elementInteractableScript() {
  return function isInteractable(el) {
    if (!el || el.disabled) return false;
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      style.visibility !== "hidden" &&
      style.display !== "none" &&
      style.pointerEvents !== "none"
    );
  };
}

export function modalOpenScript() {
  return function isModalOpen(modal) {
    if (!modal) return false;
    const style = window.getComputedStyle(modal);
    const className = modal.className?.toString?.() ?? "";
    if (MODAL_OPEN_CLASS.test(className)) return true;
    if (modal.getAttribute("aria-hidden") === "false") return true;
    if (modal.hasAttribute("open")) return true;
    return (
      style.visibility === "visible" &&
      style.display !== "none" &&
      style.pointerEvents !== "none" &&
      modal.getBoundingClientRect().width > 0
    );
  };
}

export function findModalRootScript() {
  return function findModalRoot(el) {
    if (!el) return null;
    return el.closest(
      '[class*="modal"], [id*="modal" i], [role="dialog"], dialog, [aria-modal="true"]',
    );
  };
}

export function modalSelectorForElementScript() {
  const findModal = findModalRootScript();
  return function modalSelectorFor(el) {
    const modal = findModal(el);
    if (!modal) return null;
    if (modal.id) return `#${CSS.escape(modal.id)}`;
    if (modal.getAttribute("role") === "dialog") return '[role="dialog"]';
    if (modal.classList.contains("modal")) return ".modal";
    return null;
  };
}

/** Wait until the document has meaningful content (replaces fixed post-load sleep). */
export async function waitForPageReady(page, timeoutMs = STATE_WAIT_MS) {
  await page
    .waitForFunction(
      () => document.body?.innerText?.trim().length > 20,
      { timeout: timeoutMs },
    )
    .catch(() => {});

  await page.waitForNetworkIdle({ idleTime: 400, timeout: 3000 }).catch(() => {});
}

/** Explicit wait: element exists and is interactable. */
export async function waitForElementInteractable(page, selector, timeoutMs = STATE_WAIT_MS) {
  try {
    await page.waitForFunction(
      (sel) => {
        const el = document.querySelector(sel);
        if (!el || el.disabled) return false;
        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          style.visibility !== "hidden" &&
          style.display !== "none" &&
          style.pointerEvents !== "none"
        );
      },
      { timeout: timeoutMs },
      selector,
    );
    return await page.$(selector);
  } catch {
    return null;
  }
}

/** Explicit wait: modal container reaches an open/visible state. */
export async function waitForModalOpen(page, modalSelector, timeoutMs = STATE_WAIT_MS) {
  try {
    await page.waitForFunction(
      (sel) => {
        const modal =
          (sel && document.querySelector(sel)) ||
          document.querySelector('[id*="modal" i], .modal.open, .modal.show, [role="dialog"][open], [role="dialog"]');
        if (!modal) return false;
        const style = window.getComputedStyle(modal);
        const className = modal.className?.toString?.() ?? "";
        if (/\b(open|show|active|visible|is-open)\b/i.test(className)) return true;
        if (modal.getAttribute("aria-hidden") === "false") return true;
        if (modal.hasAttribute("open")) return true;
        return (
          style.visibility === "visible" &&
          style.display !== "none" &&
          style.pointerEvents !== "none" &&
          modal.getBoundingClientRect().width > 0
        );
      },
      { timeout: timeoutMs },
      modalSelector ?? "",
    );
    return true;
  } catch {
    return false;
  }
}

/** Explicit wait: modal is closed or target is no longer interactable. */
export async function waitForModalClosed(page, modalSelector, timeoutMs = STATE_WAIT_MS) {
  try {
    await page.waitForFunction(
      (sel) => {
        const modal = sel ? document.querySelector(sel) : null;
        if (!modal) return true;
        const style = window.getComputedStyle(modal);
        const className = modal.className?.toString?.() ?? "";
        const explicitlyOpen = /\b(open|show|active|visible|is-open)\b/i.test(className);
        if (!explicitlyOpen && style.visibility === "hidden") return true;
        if (modal.getAttribute("aria-hidden") === "true") return true;
        return style.pointerEvents === "none" && style.visibility === "hidden";
      },
      { timeout: timeoutMs },
      modalSelector ?? "",
    );
    return true;
  } catch {
    return false;
  }
}

/** Open a closed modal, then explicitly wait for modal + target state. */
export async function revealElementIfHidden(page, targetSelector, timeoutMs = STATE_WAIT_MS) {
  const context = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return { found: false };

    const isInteractable = (node) => {
      if (!node || node.disabled) return false;
      const rect = node.getBoundingClientRect();
      const style = window.getComputedStyle(node);
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        style.visibility !== "hidden" &&
        style.display !== "none" &&
        style.pointerEvents !== "none"
      );
    };

    if (isInteractable(el)) {
      return { found: true, alreadyVisible: true };
    }

    const modal = el.closest(
      '[class*="modal"], [id*="modal" i], [role="dialog"], dialog, [aria-modal="true"]',
    );
    if (!modal) return { found: true, alreadyVisible: false, inModal: false };

    let modalSelector = null;
    if (modal.id) modalSelector = `#${modal.id}`;
    else if (modal.classList.contains("modal")) modalSelector = ".modal";

    const triggers = Array.from(document.querySelectorAll("button, a, [role='button']"));
    const patterns = [/view details/i, /open/i, /show/i, /read more/i, /learn more/i];
    for (const trigger of triggers) {
      const text = (trigger.textContent ?? "").trim();
      if (!text || !patterns.some((p) => p.test(text))) continue;
      if (!isInteractable(trigger)) continue;
      trigger.click();
      return {
        found: true,
        alreadyVisible: false,
        inModal: true,
        modalSelector,
        trigger: text.slice(0, 50),
      };
    }

    return { found: true, alreadyVisible: false, inModal: true, modalSelector, trigger: null };
  }, targetSelector);

  if (!context.found) {
    return { ok: false, detail: `Element not found: ${targetSelector}` };
  }

  if (context.alreadyVisible) {
    return { ok: true, alreadyVisible: true };
  }

  if (!context.inModal) {
    const handle = await waitForElementInteractable(page, targetSelector, timeoutMs);
    return handle
      ? { ok: true, waitedFor: "element interactable" }
      : { ok: false, detail: `Timed out waiting for ${targetSelector} to become interactable` };
  }

  if (!context.trigger) {
    return { ok: false, detail: "Element is in a closed modal but no opener control was found" };
  }

  const modalOpened = await waitForModalOpen(page, context.modalSelector, timeoutMs);
  if (!modalOpened) {
    return {
      ok: false,
      detail: `Clicked "${context.trigger}" but modal did not reach open state within ${timeoutMs}ms`,
    };
  }

  const handle = await waitForElementInteractable(page, targetSelector, timeoutMs);
  if (!handle) {
    return {
      ok: false,
      detail: `Modal opened via "${context.trigger}" but ${targetSelector} did not become interactable within ${timeoutMs}ms`,
    };
  }

  return {
    ok: true,
    trigger: context.trigger,
    modalSelector: context.modalSelector,
    waitedFor: "modal open + element interactable",
  };
}
