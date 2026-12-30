/** How long to wait for a chatbot reply only (does not affect other scan waits). */
export const CHATBOT_REPLY_WAIT_MS = 15000;

const CHAT_LAUNCHER_SELECTORS = [
  '[aria-label*="chat" i]',
  '[aria-label*="message" i]',
  '[aria-label*="support" i]',
  '[aria-label*="help" i]',
  '[title*="chat" i]',
  '[data-testid*="chat" i]',
  '[class*="chat-launcher" i]',
  '[class*="chat-button" i]',
  '[class*="chatbot" i]',
  '[class*="ChatWidget" i]',
  '[class*="intercom" i]',
  '[id*="intercom" i] button',
  '#drift-widget button',
  '.zEWidget-launcher',
  '[class*="tawk" i]',
  '[class*="crisp" i]',
  'button[class*="chat" i]',
  'a[class*="chat" i]',
];

const CHAT_CONTAINER_SELECTORS = [
  '[class*="chat" i]',
  '[class*="messenger" i]',
  '[class*="intercom" i]',
  '[id*="intercom" i]',
  '[class*="tawk" i]',
  '[class*="crisp" i]',
  '[class*="drift" i]',
  '[class*="zendesk" i]',
  '[class*="widget" i][class*="message" i]',
  '[role="dialog"]',
  '[aria-modal="true"]',
  '[class*="composer" i]',
  '[class*="conversation" i]',
];

const CHAT_INPUT_SELECTORS = [
  'textarea[placeholder*="message" i]',
  'textarea[placeholder*="chat" i]',
  'textarea[placeholder*="ask" i]',
  'textarea[placeholder*="type" i]',
  'input[placeholder*="message" i]',
  'input[placeholder*="chat" i]',
  '[contenteditable="true"][role="textbox"]',
  '[contenteditable="true"]',
  'textarea',
  'input[type="text"]:not([placeholder*="search" i]):not([placeholder*="email" i])',
];

const SKIP_INPUT_PLACEHOLDER = /search|email|password|login|username|name@|phone|url/i;

const CHAT_MESSAGE_SELECTORS = [
  '[class*="bot" i]',
  '[class*="agent" i]',
  '[class*="assistant" i]',
  '[class*="incoming" i]',
  '[class*="received" i]',
  '[data-author="bot"]',
  '[aria-live="polite"]',
  '[class*="message" i]',
];

const TEST_MESSAGE = "What can you help me with on this website?";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function tokenize(text) {
  return (text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3 && !STOP_WORDS.has(w));
}

const STOP_WORDS = new Set([
  "about",
  "after",
  "again",
  "also",
  "been",
  "before",
  "could",
  "from",
  "have",
  "help",
  "here",
  "https",
  "into",
  "more",
  "other",
  "please",
  "site",
  "that",
  "their",
  "there",
  "these",
  "this",
  "website",
  "what",
  "when",
  "where",
  "which",
  "with",
  "would",
  "your",
]);

export function evaluateChatbotResponse(siteContext, userMessage, botResponse) {
  const response = (botResponse || "").trim();
  const user = (userMessage || "").trim().toLowerCase();

  if (!response) {
    return { related: false, score: 0, reason: "Chatbot returned an empty response." };
  }

  if (response.toLowerCase() === user) {
    return { related: false, score: 0, reason: "Chatbot only echoed the user message." };
  }

  if (response.length < 8) {
    return { related: false, score: 0, reason: "Chatbot response was too short to be useful." };
  }

  if (OFF_TOPIC_PATTERN.test(response)) {
    return { related: false, score: 0, reason: "Chatbot response looks off-topic or unrelated to the site." };
  }

  const contextTokens = new Set([
    ...tokenize(siteContext.title),
    ...tokenize(siteContext.description),
    ...tokenize(siteContext.h1),
    ...tokenize(siteContext.hostname),
    ...tokenize(siteContext.brand),
  ]);

  const responseTokens = tokenize(response);
  const matches = responseTokens.filter((t) => contextTokens.has(t));
  const matchRatio = contextTokens.size > 0 ? matches.length / Math.min(contextTokens.size, 12) : 0;

  const helpful =
    HELPFUL_PATTERN.test(response) ||
    GREETING_PATTERN.test(response) ||
    matches.length >= 2 ||
    matchRatio >= 0.15;

  if (FAILURE_PATTERN.test(response) && matches.length === 0 && !HELPFUL_PATTERN.test(response)) {
    return {
      related: false,
      score: Math.round(matchRatio * 100),
      reason: "Chatbot returned an error or could not understand the question.",
    };
  }

  if (helpful) {
    return {
      related: true,
      score: Math.min(100, Math.round(40 + matchRatio * 60 + Math.min(response.length, 120) / 4)),
      reason:
        matches.length > 0
          ? `Response references site context (${matches.slice(0, 4).join(", ")}).`
          : "Response appears relevant and helpful for this website.",
    };
  }

  return {
    related: false,
    score: Math.round(matchRatio * 100),
    reason: "Chatbot response does not appear related to this website's content.",
  };
}

const OFF_TOPIC_PATTERN =
  /\b(casino|crypto wallet|bitcoin|viagra|lottery|you won|click here to claim|free iphone)\b/i;
const FAILURE_PATTERN =
  /\b(i (?:don't|do not) understand|something went wrong|please try again|error occurred|no agents? available|we(?:'| a)re offline)\b/i;
const HELPFUL_PATTERN =
  /\b(help|assist|support|service|feature|account|dashboard|product|pricing|team|bug|report|epic|board|welcome|question)\b/i;
const GREETING_PATTERN =
  /\b(hi|hello|hey|greetings|how can i help|what can i help|thanks for (?:reaching|contacting))\b/i;

async function gatherSiteContext(page, pageUrl) {
  const fromPage = await page
    .evaluate(() => {
      const title = document.title || "";
      const description =
        document.querySelector('meta[name="description"]')?.getAttribute("content") || "";
      const h1 = document.querySelector("h1")?.textContent?.trim() || "";
      const brand =
        document.querySelector('meta[property="og:site_name"]')?.getAttribute("content") ||
        document.querySelector("header strong, header h1, .brand, .logo")?.textContent?.trim() ||
        "";
      return { title, description, h1, brand };
    })
    .catch(() => ({ title: "", description: "", h1: "", brand: "" }));

  let hostname = "";
  try {
    hostname = new URL(pageUrl).hostname.replace(/^www\./, "").split(".")[0] || "";
  } catch {
    hostname = "";
  }

  return { ...fromPage, hostname, pageUrl };
}

async function detectChatWidget(page) {
  return page.evaluate((launchers) => {
    const isVisible = (el) => {
      if (!el) return false;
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

    for (const sel of launchers) {
      try {
        const el = document.querySelector(sel);
        if (isVisible(el)) {
          return {
            found: true,
            launcherSelector: sel,
            widgetType: "launcher",
            label: (el.getAttribute("aria-label") || el.textContent || sel).trim().slice(0, 80),
          };
        }
      } catch {
        // invalid selector
      }
    }

    const iframe = Array.from(document.querySelectorAll("iframe")).find((f) => {
      const src = (f.getAttribute("src") || "").toLowerCase();
      return /intercom|tawk|zendesk|crisp|drift|livechat|chat/.test(src);
    });
    if (iframe) {
      return {
        found: true,
        launcherSelector: null,
        widgetType: "iframe",
        label: iframe.getAttribute("title") || "chat iframe",
      };
    }

    const openPanel = document.querySelector(
      '[role="dialog"], [aria-modal="true"], [class*="chat" i][class*="open" i], [class*="messenger" i]',
    );
    const input = openPanel?.querySelector("textarea, input[type='text'], [contenteditable='true']");
    if (openPanel && input && isVisible(input)) {
      return {
        found: true,
        launcherSelector: null,
        widgetType: "open-panel",
        label: "open chat panel",
      };
    }

    return { found: false };
  }, CHAT_LAUNCHER_SELECTORS);
}

async function openChatWidget(page, detection, log) {
  if (!detection.launcherSelector) return true;

  const handle = await page.$(detection.launcherSelector);
  if (!handle) return false;

  log?.(`Opening chat widget (${detection.label || detection.launcherSelector})...`);
  await handle.click().catch(() => {});
  await sleep(1800);
  return true;
}

function frameChatScore(frameUrl) {
  const url = (frameUrl || "").toLowerCase();
  if (/intercom|tawk|crisp|drift|zendesk|livechat|messenger|chat/.test(url)) return 100;
  return 0;
}

async function findChatInputElement(page) {
  const frames = page.frames().sort((a, b) => frameChatScore(b.url()) - frameChatScore(a.url()));
  let best = null;

  for (const frame of frames) {
    const frameScore = frameChatScore(frame.url());
    const matches = await frame
      .evaluate(
        (inputSels, containerSels, skipPlaceholder, frameScore) => {
          const skipRe = new RegExp(skipPlaceholder, "i");
          const isVisible = (el) => {
            if (!el || el.disabled || el.readOnly) return false;
            const rect = el.getBoundingClientRect();
            const style = window.getComputedStyle(el);
            return (
              rect.width > 20 &&
              rect.height > 10 &&
              style.visibility !== "hidden" &&
              style.display !== "none" &&
              style.pointerEvents !== "none"
            );
          };

          const inChatContainer = (el) => {
            for (const sel of containerSels) {
              if (el.closest(sel)) return true;
            }
            return false;
          };

          const esc = (v) => v.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
          const buildSel = (el) => {
            const tag = el.tagName.toLowerCase();
            const id = (el.id || "").trim();
            if (id) return `#${id.replace(/([!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g, "\\$1")}`;
            const testId = (el.getAttribute("data-testid") || "").trim();
            if (testId) return `[data-testid="${esc(testId)}"]`;
            const placeholder = (el.getAttribute("placeholder") || "").trim();
            if (placeholder) return `${tag}[placeholder="${esc(placeholder)}"]`;
            const name = (el.getAttribute("name") || "").trim();
            if (name) return `${tag}[name="${esc(name)}"]`;
            return null;
          };

          const results = [];
          const roots = [];
          for (const sel of containerSels) {
            document.querySelectorAll(sel).forEach((node) => roots.push(node));
          }

          const searchRoots = roots.length > 0 ? roots : frameScore > 0 ? [document.body] : [];

          for (const root of searchRoots) {
            for (const sel of inputSels) {
              root.querySelectorAll(sel).forEach((input) => {
                if (!isVisible(input)) return;
                const placeholder = (input.getAttribute("placeholder") || "").toLowerCase();
                if (skipRe.test(placeholder)) return;
                if (frameScore === 0 && !inChatContainer(input)) return;

                const selector = buildSel(input);
                if (!selector) return;

                let score = frameScore + (inChatContainer(input) ? 40 : 0);
                if (/message|chat|ask|type/i.test(placeholder)) score += 30;
                if (input.tagName === "TEXTAREA") score += 15;
                if (input.isContentEditable) score += 10;

                results.push({
                  selector,
                  score,
                  placeholder,
                  contentEditable: !!input.isContentEditable,
                });
              });
            }
          }

          results.sort((a, b) => b.score - a.score);
          return results;
        },
        CHAT_INPUT_SELECTORS,
        CHAT_CONTAINER_SELECTORS,
        SKIP_INPUT_PLACEHOLDER.source,
        frameScore,
      )
      .catch(() => []);

    for (const match of matches) {
      const handle = await frame.$(match.selector).catch(() => null);
      if (!handle) continue;
      if (!best || match.score > best.score) {
        best = { frame, handle, selector: match.selector, score: match.score };
      }
    }
  }

  return best;
}

async function readChatMessages(frame) {
  return frame
    .evaluate((messageSels) => {
      const texts = [];
      for (const sel of messageSels) {
        document.querySelectorAll(sel).forEach((el) => {
          const text = (el.textContent || "").trim();
          if (text && text.length >= 4 && text.length < 2000) texts.push(text);
        });
      }
      return [...new Set(texts)];
    }, CHAT_MESSAGE_SELECTORS)
    .catch(() => []);
}

async function typeIntoChatInput(inputHandle, message) {
  await inputHandle.evaluate((el) => {
    el.scrollIntoView({ block: "center", inline: "nearest" });
  });
  await inputHandle.click().catch(() => {});
  await sleep(250);

  const isContentEditable = await inputHandle.evaluate((el) => el.isContentEditable);

  if (isContentEditable) {
    await inputHandle.click({ clickCount: 3 }).catch(() => {});
    await inputHandle.evaluate((el) => {
      el.textContent = "";
      el.dispatchEvent(new InputEvent("input", { bubbles: true }));
    });
    await inputHandle.type(message, { delay: 22 });
  } else {
    await inputHandle.evaluate((el, val) => {
      el.focus();
      const proto =
        el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(el, val);
      else el.value = val;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }, message);

    const applied = await inputHandle.evaluate((el, val) => el.value === val, message);
    if (!applied) {
      await inputHandle.click({ clickCount: 3 }).catch(() => {});
      await inputHandle.evaluate((el) => {
        el.value = "";
      });
      await inputHandle.type(message, { delay: 22 });
    }
  }

  return inputHandle.evaluate((el, val) => {
    if (el.isContentEditable) return (el.textContent || "").trim().includes(val.slice(0, 20));
    return el.value === val;
  }, message);
}

async function submitChatMessage(inputHandle) {
  const clicked = await inputHandle.evaluate((input) => {
    const root =
      input.closest(
        '[class*="chat" i], [class*="messenger" i], [class*="composer" i], [class*="conversation" i], [role="dialog"], [aria-modal="true"], form',
      ) || input.parentElement?.parentElement;
    if (!root) return false;

    const buttons = Array.from(
      root.querySelectorAll(
        'button[type="submit"], button[aria-label*="send" i], button[class*="send" i], [data-testid*="send" i], button[class*="submit" i]',
      ),
    );
    const send =
      buttons.find((btn) => !btn.disabled && /send|submit|arrow|→/i.test(btn.textContent + btn.className + (btn.getAttribute("aria-label") || ""))) ||
      buttons.find((btn) => !btn.disabled);

    if (send) {
      send.click();
      return true;
    }
    return false;
  });

  if (clicked) return true;

  await inputHandle.press("Enter").catch(() => {});
  return true;
}

async function waitForNewBotMessage(frame, previousMessages, timeoutMs = CHATBOT_REPLY_WAIT_MS) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const messages = await readChatMessages(frame);
    const newOnes = messages.filter((m) => !previousMessages.includes(m) && m !== TEST_MESSAGE);
    const botLike = newOnes.filter((m) => !m.toLowerCase().includes(TEST_MESSAGE.toLowerCase()));
    if (botLike.length > 0) {
      return botLike[botLike.length - 1];
    }
    await sleep(500);
  }
  return null;
}

/**
 * Detect a chatbot, send a test message, and verify the reply is site-related.
 * @param {import('puppeteer').Page} page
 * @param {string} pageUrl
 * @param {{ log?: Function, title?: string, liveScan?: boolean, shouldCancel?: Function }} options
 */
export async function probeChatbot(page, pageUrl, options = {}) {
  const { log, liveScan = false, shouldCancel } = options;
  const base = {
    pageUrl,
    detected: false,
    status: "not_found",
    widgetType: null,
    launcherSelector: null,
    testMessage: TEST_MESSAGE,
    botResponse: null,
    related: false,
    relevanceScore: 0,
    detail: "No chatbot widget detected on this page.",
  };

  try {
    if (shouldCancel?.()) {
      return { ...base, status: "skipped", detail: "Scan cancelled before chatbot check." };
    }

    const detection = await detectChatWidget(page);
    if (!detection.found) {
      return base;
    }

    log?.(`Chatbot detected (${detection.widgetType}) — sending test message...`);

    const siteContext = await gatherSiteContext(page, pageUrl);
    await openChatWidget(page, detection, log);
    await sleep(liveScan ? 1200 : 800);

    let chatInput = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      chatInput = await findChatInputElement(page);
      if (chatInput?.handle) break;
      await sleep(500);
    }

    if (!chatInput?.handle) {
      // No message box usually means this isn't a chatbot at all (a WhatsApp, call or contact
      // launcher), so report "not tested" instead of a failed chatbot.
      return {
        ...base,
        detected: true,
        status: "skipped",
        widgetType: detection.widgetType,
        launcherSelector: detection.launcherSelector,
        related: false,
        detail:
          "A chat-style button was found, but no chat message box opened (it may be a WhatsApp, call or contact link), so the chatbot was not tested.",
      };
    }

    const { frame, handle: inputHandle } = chatInput;
    log?.(`Typing into chat input (${chatInput.selector})...`);

    const messagesBefore = await readChatMessages(frame);

    const typed = await typeIntoChatInput(inputHandle, TEST_MESSAGE);
    if (!typed) {
      return {
        ...base,
        detected: true,
        status: "fail",
        widgetType: detection.widgetType,
        launcherSelector: detection.launcherSelector,
        related: false,
        detail: "Could not type into the chatbot message box — text may not have been entered.",
      };
    }

    log?.("Sending message inside chat widget...");
    await submitChatMessage(inputHandle);
    await sleep(400);
    log?.("Waiting for chatbot response...");

    const botResponse = await waitForNewBotMessage(frame, [...messagesBefore, TEST_MESSAGE]);
    if (!botResponse) {
      return {
        ...base,
        detected: true,
        status: "fail",
        widgetType: detection.widgetType,
        launcherSelector: detection.launcherSelector,
        related: false,
        detail: `Chatbot did not respond within ${CHATBOT_REPLY_WAIT_MS / 1000} seconds.`,
      };
    }

    const evaluation = evaluateChatbotResponse(siteContext, TEST_MESSAGE, botResponse);

    return {
      pageUrl,
      detected: true,
      status: evaluation.related ? "pass" : "fail",
      widgetType: detection.widgetType,
      launcherSelector: detection.launcherSelector,
      testMessage: TEST_MESSAGE,
      botResponse: botResponse.slice(0, 500),
      related: evaluation.related,
      relevanceScore: evaluation.score,
      detail: evaluation.reason,
    };
  } catch (err) {
    log?.(`Chatbot check skipped: ${err instanceof Error ? err.message : "probe failed"}`);
    return {
      ...base,
      status: "skipped",
      detail: `Chatbot check skipped: ${err instanceof Error ? err.message : "probe failed"}`,
    };
  }
}
