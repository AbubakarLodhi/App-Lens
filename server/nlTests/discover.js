/**
 * Looks at a site and proposes plain-English tests for its main user journeys
 * (sign in, sign up, search, navigation, contact form).
 */
import { launchBrowser, preparePage } from "../puppeteerUtils.js";
import { aiProvider, askClaude } from "../ai/claude.js";

const MAX_NAV_LINKS = 6;
const AUTH_LINK = /\b(log ?in|sign ?in|account|my account)\b/i;
const SIGNUP_LINK = /\b(sign ?up|register|create (an )?account|get started|join)\b/i;

/** Runs in the page: summarises forms, nav links and headings. */
function analyzePageInBrowser() {
  const clean = (t) => (t || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 1 && r.height > 1 && s.visibility !== "hidden" && s.display !== "none";
  };
  const labelOf = (el) => {
    const fromLabel = el.labels?.[0]?.innerText;
    return clean(fromLabel || el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.name || el.id || el.type);
  };

  const forms = [];
  const roots = [...document.querySelectorAll("form")];
  // Pages without <form> tags: treat the body as one form if it has a password field.
  if (!roots.length && document.querySelector("input[type=password]")) roots.push(document.body);
  for (const form of roots) {
    const fields = [...form.querySelectorAll("input, textarea, select")]
      .filter((el) => visible(el) && !["hidden", "submit", "button", "image", "reset"].includes(el.type))
      .map((el) => ({
        tag: el.tagName.toLowerCase(),
        type: (el.getAttribute("type") || el.tagName).toLowerCase(),
        label: labelOf(el),
        name: el.name || "",
        required: el.required,
      }));
    if (!fields.length) continue;
    const submit = [...form.querySelectorAll("button, input[type=submit], [role=button]")].find(visible);
    forms.push({
      fields,
      submit: submit ? clean(submit.innerText || submit.value || submit.getAttribute("aria-label")) : "",
      action: form.getAttribute?.("action") || "",
    });
  }

  const links = [];
  const seen = new Set();
  const navRoots = document.querySelectorAll("nav, header, [role=navigation]");
  const scope = navRoots.length ? [...navRoots] : [document.body];
  for (const root of scope) {
    for (const a of root.querySelectorAll("a[href]")) {
      const text = clean(a.innerText || a.getAttribute("aria-label"));
      if (!text || text.length > 40 || !visible(a)) continue;
      const href = a.href.split("#")[0];
      if (!/^https?:/.test(href) || seen.has(href)) continue;
      seen.add(href);
      links.push({ text, href, sameOrigin: new URL(href).origin === location.origin });
    }
  }
  const allLinks = [...document.querySelectorAll("a[href]")]
    .filter(visible)
    .map((a) => ({ text: clean(a.innerText || a.getAttribute("aria-label")), href: a.href.split("#")[0] }))
    .filter((l) => l.text && /^https?:/.test(l.href));

  return {
    url: location.href,
    title: document.title,
    h1: clean(document.querySelector("h1")?.innerText),
    forms,
    navLinks: links.slice(0, 20),
    allLinks: allLinks.slice(0, 80),
    hasSearch: Boolean(document.querySelector("input[type=search], input[name=q], input[name=search], [role=search] input")),
  };
}

async function visit(page, url) {
  await page.goto(url, { waitUntil: "networkidle2", timeout: 25000 }).catch(async () => {
    await page.goto(url, { waitUntil: "load", timeout: 25000 }).catch(() => {});
  });
  await new Promise((r) => setTimeout(r, 600));
  return page.evaluate(analyzePageInBrowser);
}

function fieldLabel(field) {
  return field.label || field.name || field.type;
}

function classifyForm(form) {
  const types = form.fields.map((f) => f.type);
  const passwords = types.filter((t) => t === "password").length;
  const text = `${form.submit} ${form.fields.map(fieldLabel).join(" ")}`.toLowerCase();
  if (passwords >= 2 || (passwords === 1 && SIGNUP_LINK.test(text))) return "signup";
  if (passwords === 1) return "login";
  if (form.fields.some((f) => f.type === "search" || /search/i.test(fieldLabel(f))) && form.fields.length <= 2) return "search";
  if (form.fields.some((f) => f.tag === "textarea") && form.fields.some((f) => f.type === "email" || /e-?mail/i.test(fieldLabel(f)))) {
    return "contact";
  }
  if (form.fields.length === 1 && (form.fields[0].type === "email" || /e-?mail/i.test(fieldLabel(form.fields[0])))) return "newsletter";
  return null;
}

function loginJourney(page, form) {
  const user = form.fields.find((f) => f.type === "email" || /user|e-?mail|login|phone/i.test(fieldLabel(f))) ?? form.fields.find((f) => f.type !== "password");
  const pass = form.fields.find((f) => f.type === "password");
  const submit = form.submit || "Sign in";
  const lines = [];
  if (user) lines.push(`Type {{email}} into ${fieldLabel(user)}`);
  lines.push(`Type {{password}} into ${fieldLabel(pass)}`);
  for (const f of form.fields) {
    if (f.type === "checkbox" && /remember|keep me/i.test(fieldLabel(f))) lines.push(`Tick ${fieldLabel(f)}`);
  }
  lines.push(`Click the ${submit} button`);
  lines.push(`Make sure the page does not show "Invalid"`);
  return {
    kind: "login",
    name: "Sign in with a valid account",
    startUrl: page.url,
    instructions: lines.join("\n"),
    variables: ["email", "password"],
    why: `Found a sign-in form on ${page.url}. Add a last line such as "Verify the page shows Dashboard" for a stronger check.`,
  };
}

function signupJourney(page, form) {
  const lines = [];
  let pwCount = 0;
  for (const f of form.fields) {
    const label = fieldLabel(f);
    if (f.type === "password") {
      lines.push(`Type {{newPassword}} into ${label}`);
      pwCount++;
    } else if (f.type === "email" || /e-?mail/i.test(label)) lines.push(`Type {{newEmail}} into ${label}`);
    else if (f.type === "checkbox") lines.push(`Tick ${label}`);
    else if (f.tag === "select") continue;
    else if (/name/i.test(label)) lines.push(`Type "Test User" into ${label}`);
  }
  if (!pwCount) return null;
  lines.push(`Verify the ${form.submit || "Sign up"} button is visible`);
  return {
    kind: "signup",
    name: "Sign-up form is usable",
    startUrl: page.url,
    instructions: lines.join("\n"),
    variables: ["newEmail", "newPassword"],
    why: `Found a registration form on ${page.url}. It fills the form but does not submit, so no real accounts are created.`,
  };
}

function searchJourney(page) {
  return {
    kind: "search",
    name: "Search returns results",
    startUrl: page.url,
    instructions: [`Type "test" into Search`, "Press Enter", `Verify the page shows "test"`].join("\n"),
    variables: [],
    why: "Found a search box.",
  };
}

function contactJourney(page, form) {
  const lines = [];
  for (const f of form.fields) {
    const label = fieldLabel(f);
    if (f.tag === "textarea") lines.push(`Type "This is an automated AppLens check" into ${label}`);
    else if (f.type === "email" || /e-?mail/i.test(label)) lines.push(`Type "qa@example.com" into ${label}`);
    else if (/name/i.test(label)) lines.push(`Type "AppLens QA" into ${label}`);
  }
  lines.push(`Verify the ${form.submit || "Send"} button is visible`);
  return {
    kind: "contact",
    name: "Contact form can be filled in",
    startUrl: page.url,
    instructions: lines.join("\n"),
    variables: [],
    why: `Found a contact form on ${page.url}. It is filled but not sent.`,
  };
}

function navJourney(start, destinations) {
  if (!destinations.length) return null;
  const lines = [];
  for (const d of destinations) {
    lines.push(`Click ${d.text}`);
    const path = new URL(d.href).pathname;
    if (path && path !== "/") lines.push(`Check that the URL contains ${path}`);
    if (d.h1) lines.push(`Verify the page shows "${d.h1}"`);
    lines.push(`Go to ${start.url}`);
  }
  return {
    kind: "navigation",
    name: "Main navigation links work",
    startUrl: start.url,
    instructions: lines.join("\n"),
    variables: [],
    why: `Checks ${destinations.length} menu link${destinations.length === 1 ? "" : "s"} open the right pages.`,
  };
}

const JOURNEY_SCHEMA = {
  type: "object",
  properties: {
    journeys: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          startUrl: { type: "string" },
          instructions: { type: "string", description: "One plain-English step per line." },
          variables: { type: "array", items: { type: "string" } },
          why: { type: "string" },
        },
        required: ["name", "startUrl", "instructions", "variables", "why"],
      },
    },
  },
  required: ["journeys"],
};

async function journeysWithAi(pages, ruleJourneys) {
  const data = await askClaude({
    system:
      "You design end-to-end smoke tests for websites. Propose 3-7 high-value user journeys as plain-English tests for AppLens. " +
      "One step per line, using visible labels from the page data. Use {{email}}, {{password}}, {{newEmail}}, {{newPassword}} variables for credentials. " +
      "Never submit forms that send messages, payments or orders; fill them and check the submit button is visible instead. " +
      "End each journey with a verification step (Verify the page shows ..., Check that the URL contains ...).",
    prompt: [
      "Pages analysed (JSON):",
      JSON.stringify(pages, null, 1).slice(0, 18000),
      "",
      "Draft journeys from simple rules (improve or replace them):",
      JSON.stringify(ruleJourneys, null, 1).slice(0, 6000),
    ].join("\n"),
    schema: JOURNEY_SCHEMA,
    timeoutMs: 150_000,
  });
  return (data.journeys ?? []).slice(0, 8).map((j) => ({ ...j, kind: "ai", variables: j.variables ?? [] }));
}

/** @returns {{ journeys: object[], source: "ai"|"rules", warning?: string, pages: number }} */
export async function discoverJourneys(startUrl, { useAi = true } = {}) {
  const browser = await launchBrowser();
  const pages = [];
  try {
    const page = await browser.newPage();
    await preparePage(page);
    const home = await visit(page, startUrl);
    pages.push(home);

    // Follow sign-in / sign-up links to find their forms.
    const origin = new URL(home.url).origin;
    const sameOrigin = home.allLinks.filter((l) => l.href.startsWith(origin));
    const authLink = sameOrigin.find((l) => AUTH_LINK.test(l.text));
    const signupLink = sameOrigin.find((l) => SIGNUP_LINK.test(l.text));
    for (const link of [authLink, signupLink]) {
      if (link && !pages.some((p) => p.url === link.href)) pages.push(await visit(page, link.href));
    }

    // Visit a few nav destinations to learn their headings.
    const navTargets = home.navLinks
      .filter((l) => l.sameOrigin && l.href !== home.url && !AUTH_LINK.test(l.text) && !SIGNUP_LINK.test(l.text))
      .slice(0, MAX_NAV_LINKS);
    const destinations = [];
    for (const l of navTargets) {
      const info = await visit(page, l.href);
      destinations.push({ text: l.text, href: l.href, h1: info.h1 });
    }

    const journeys = [];
    const kinds = new Set();
    for (const p of pages) {
      for (const form of p.forms) {
        const kind = classifyForm(form);
        if (!kind || kinds.has(kind)) continue;
        const j =
          kind === "login" ? loginJourney(p, form)
            : kind === "signup" ? signupJourney(p, form)
              : kind === "search" ? searchJourney(p)
                : kind === "contact" ? contactJourney(p, form)
                  : null;
        if (j) {
          journeys.push(j);
          kinds.add(kind);
        }
      }
      if (p.hasSearch && !kinds.has("search")) {
        journeys.push(searchJourney(p));
        kinds.add("search");
      }
    }
    const nav = navJourney(home, destinations);
    if (nav) journeys.push(nav);

    if (useAi && aiProvider() !== "off") {
      try {
        const ai = await journeysWithAi(
          pages.map(({ allLinks, ...p }) => ({ ...p, links: allLinks.slice(0, 30) })),
          journeys,
        );
        if (ai.length) return { journeys: ai, source: "ai", pages: pages.length };
      } catch (err) {
        return {
          journeys,
          source: "rules",
          pages: pages.length,
          warning: `AI discovery unavailable (${err instanceof Error ? err.message : err}). Showing rule-based suggestions.`,
        };
      }
    }
    return { journeys, source: "rules", pages: pages.length };
  } finally {
    await browser.close().catch(() => {});
  }
}
