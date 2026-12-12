/**
 * Schema Studio — application shell.
 * One UI, used both as the toolbar popup and as a full-page tab (?full=1).
 */
import {
  escapeHtml as esc,
  highlightJson,
  setPath,
  slugify,
  titleCase,
  toList,
} from "../lib/util.js";
import {
  SCHEMA_TYPES,
  deriveLocationName,
  importProfileFromJsonLd,
  mergeProfilePatch,
  newProfile,
  normaliseProfile,
  serviceForPath,
} from "../lib/profile.js";
import { contextForManual, contextFromPage, extractPageData } from "../lib/page.js";
import { detectPageType, TYPE_LABEL } from "../lib/detect.js";
import { buildSchema } from "../lib/builders.js";
import { scoreTone, validateSchema } from "../lib/validate.js";
import { download, liquidSnippet, phpSnippet, prettyJson, scriptTag } from "../lib/snippets.js";
import { loadStore, removeProfile, saveProfile, storageMode } from "../lib/storage.js";

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

const state = {
  view: "generate",
  store: null,
  profile: null,
  profileKey: "",
  page: null,
  tab: { id: null, url: "", title: "" },
  detection: null,
  type: "homepage",
  ctx: null,
  out: { schema: null, json: "", validation: null },
  outTab: "json",
  manualMode: false,
  manualUrl: "",
  scanError: "",
  deployFormat: "php",
  savedAt: "",
  saving: false,
};

const fullMode = new URLSearchParams(location.search).get("full") === "1";
const requestedView = new URLSearchParams(location.search).get("view");
const VIEWS = ["generate", "profile", "topics", "patterns"];

/* ------------------------------------------------------------------ */
/* Icons                                                               */
/* ------------------------------------------------------------------ */

const svg = (paths, box = 20) =>
  `<svg viewBox="0 0 ${box} ${box}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;

const ICON = {
  generate: svg('<path d="M4 5h12M4 10h8M4 15h12"/><circle cx="15.5" cy="10.5" r="2.5"/>'),
  profile: svg('<path d="M3 18h14"/><path d="M5 18V9l5-4 5 4v9"/><path d="M8 18v-4h4v4"/>'),
  topics: svg('<circle cx="10" cy="10" r="2.2"/><circle cx="4" cy="4.5" r="1.6"/><circle cx="16" cy="4.5" r="1.6"/><circle cx="4" cy="15.5" r="1.6"/><circle cx="16" cy="15.5" r="1.6"/><path d="M5.4 5.5 8.4 8.6M14.6 5.5 11.6 8.6M5.4 14.5 8.4 11.4M14.6 14.5 11.6 11.4"/>'),
  patterns: svg('<path d="M3 6h6l2 3h6"/><path d="M3 14h4l2-3"/><circle cx="3" cy="6" r="1.4"/><circle cx="17" cy="9" r="1.4"/>'),
  home: svg('<path d="M3 9.5 10 4l7 5.5V16a1 1 0 0 1-1 1h-3v-5H7v5H4a1 1 0 0 1-1-1z"/>'),
  service: svg('<path d="M10 3v3M10 14v3M3 10h3M14 10h3"/><circle cx="10" cy="10" r="3.4"/>'),
  location: svg('<path d="M10 17s5-4.6 5-8a5 5 0 1 0-10 0c0 3.4 5 8 5 8z"/><circle cx="10" cy="9" r="1.8"/>'),
  recipe: svg('<path d="M6 3v6a2 2 0 0 0 4 0V3"/><path d="M8 9v8"/><path d="M14 3c-1.4 1.2-2 2.6-2 4.5 0 1.2.7 2 2 2.5V17"/>'),
  product: svg('<path d="M3 6.5 10 3l7 3.5v7L10 17l-7-3.5z"/><path d="M3 6.5 10 10l7-3.5M10 10v7"/>'),
  copy: svg('<rect x="7" y="7" width="9" height="9" rx="1.6"/><path d="M13 7V4.6A1.6 1.6 0 0 0 11.4 3H4.6A1.6 1.6 0 0 0 3 4.6v6.8A1.6 1.6 0 0 0 4.6 13H7"/>'),
  download: svg('<path d="M10 3v9"/><path d="m6.5 9 3.5 3.5L13.5 9"/><path d="M4 15v1.5A1.5 1.5 0 0 0 5.5 18h9a1.5 1.5 0 0 0 1.5-1.5V15"/>'),
  wand: svg('<path d="m4 16 9-9 3 3-9 9z"/><path d="M12.5 4.5 13 3M16 6l1.5-.5M15 3l.5 1.5"/>'),
  check: svg('<path d="m4 10.5 4 4 8-9"/>'),
  warn: svg('<path d="M10 3 2.8 16h14.4z"/><path d="M10 8v3.5M10 14v.5"/>'),
  x: svg('<path d="m5 5 10 10M15 5 5 15"/>'),
  plus: svg('<path d="M10 4v12M4 10h12"/>'),
  refresh: svg('<path d="M16 10a6 6 0 1 1-1.8-4.3"/><path d="M16 3v4h-4"/>'),
  info: svg('<circle cx="10" cy="10" r="7"/><path d="M10 9v4.5M10 6.5v.5"/>'),
  external: svg('<path d="M8 4H4v12h12v-4"/><path d="M11 3h6v6"/><path d="m17 3-7 7"/>'),
  code: svg('<path d="m7 6-4 4 4 4M13 6l4 4-4 4"/>'),
  sparkle: svg('<path d="M10 3v3M10 14v3M3 10h3M14 10h3"/><path d="m5 5 2 2M13 13l2 2M15 5l-2 2M7 13l-2 2"/>'),
};

/* ------------------------------------------------------------------ */
/* Tiny helpers                                                        */
/* ------------------------------------------------------------------ */

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function icon(name, cls = "") {
  return `<span class="ico ${cls}">${ICON[name] || ICON.info}</span>`;
}

let toastTimer = null;
function toast(message, tone = "") {
  const wrap = $("#toastWrap");
  if (!wrap) return;
  const node = document.createElement("div");
  node.className = `toast ${tone}`;
  node.innerHTML = `${tone === "bad" ? ICON.warn : ICON.check}<span>${esc(message)}</span>`;
  wrap.appendChild(node);
  setTimeout(() => {
    node.style.opacity = "0";
    node.style.transform = "translateY(4px)";
    node.style.transition = "all .2s";
    setTimeout(() => node.remove(), 220);
  }, 2200);
}

async function copyText(text, label = "Copied") {
  try {
    await navigator.clipboard.writeText(text);
    toast(label, "good");
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
    toast(label, "good");
  }
}

const hostKey = (host) => String(host || "").replace(/^www\./i, "");

function profileForHost(host) {
  const key = hostKey(host);
  const stored = state.store.profiles[key] || state.store.profiles[host] || null;
  const profile = normaliseProfile(stored, host);
  profile.domain = profile.domain || host;
  profile.id = key;
  return profile;
}

/* ------------------------------------------------------------------ */
/* Scanning                                                            */
/* ------------------------------------------------------------------ */

const isHttp = (url) => /^https?:\/\//i.test(String(url || ""));

async function resolveTargetTab() {
  if (typeof chrome === "undefined" || !chrome.tabs) return null;
  const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (active && isHttp(active.url)) return active;

  const stored = await new Promise((resolve) => {
    chrome.storage.local.get("schemaStudio.lastTab", (data) => resolve(data["schemaStudio.lastTab"] || null));
  });
  if (stored && stored.id) {
    try {
      const tab = await chrome.tabs.get(stored.id);
      if (tab && isHttp(tab.url)) return tab;
    } catch {
      /* tab closed */
    }
  }
  const tabs = await chrome.tabs.query({});
  return tabs.find((tab) => isHttp(tab.url) && tab.active) || tabs.find((tab) => isHttp(tab.url)) || null;
}

async function rememberTab(tab) {
  if (typeof chrome === "undefined" || !chrome.storage) return;
  chrome.storage.local.set({ "schemaStudio.lastTab": { id: tab.id, url: tab.url } });
}

async function scanTab() {
  if (!state.tab.id) return;
  state.scanError = "";
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: state.tab.id },
      func: extractPageData,
    });
    const page = results && results[0] ? results[0].result : null;
    if (!page) throw new Error("The page returned no data.");
    state.page = page;
    state.manualMode = false;
    state.tab.url = page.url;
    await rememberTab(state.tab);
    hydrateFromContext();
  } catch (error) {
    state.page = null;
    state.scanError = /cannot be scripted|Cannot access|chrome:\/\//i.test(String(error))
      ? "This page can’t be read by an extension (browser page, the Web Store, or a PDF). Paste the URL to build manually."
      : String(error.message || error);
    hydrateFromContext();
  }
}

function hydrateFromContext() {
  const url = (state.page && state.page.url) || state.tab.url || state.manualUrl || "";
  if (!url) {
    state.profile = newProfile("");
    state.ctx = contextForManual("https://example.com/", state.profile);
    state.detection = null;
    return;
  }
  let host = "";
  try {
    host = new URL(url).host;
  } catch {
    host = "";
  }
  state.profileKey = hostKey(host);
  state.profile = profileForHost(host);
  state.ctx = contextFromPage(state.page, state.profile);

  state.detection = detectPageType({
    url,
    page: state.page,
    profile: state.profile,
  });
  state.type = state.detection.type;
  applyDetectedDefaults();
  buildOutput();
}

function applyDetectedDefaults() {
  const ctx = state.ctx;
  const detection = state.detection;
  const profile = state.profile;
  if (!ctx) return;

  if (detection && detection.city) {
    ctx.cityKey = detection.city.name || detection.city.city || "";
    const city = detection.city;
    ctx.locationName = `${city.city || city.name}${city.region ? `, ${city.region}` : ""}`;
  }

  if (detection && detection.service) {
    ctx.serviceSlug = detection.service.slug || slugify(detection.service.name);
  } else if (state.type === "service" && (profile.services || []).length === 1) {
    ctx.serviceSlug = profile.services[0].slug || slugify(profile.services[0].name);
  }

  if (state.type === "location" && !ctx.locationName) {
    const parent = (profile.pages && profile.pages.areasPath) || "/areas-we-serve/";
    let segment = "";
    try {
      const parts = new URL(ctx.url).pathname.split("/").filter(Boolean);
      segment = decodeURIComponent(parts[parts.length - 1] || "");
    } catch {
      segment = "";
    }
    if (segment && !ctx.url.replace(/\/$/, "").endsWith(parent.replace(/\/$/, ""))) {
      const region = profile.business.address.region;
      const cleaned = segment
        .replace(new RegExp(`-${String(region || "").toLowerCase()}$`, "i"), "")
        .replace(/_/g, "-");
      ctx.locationName = titleCase(cleaned);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Output                                                              */
/* ------------------------------------------------------------------ */

function buildOutput() {
  if (!state.profile || !state.ctx) return;
  let service = null;
  if (state.type === "service") {
    const services = state.profile.services || [];
    service =
      services.find((s) => (s.slug || slugify(s.name)) === state.ctx.serviceSlug) ||
      serviceForPath(state.profile, state.ctx.url) ||
      null;
  }
  const schema = buildSchema(state.type, state.profile, state.ctx, service);
  const validation = validateSchema(schema, state.type, state.ctx);
  state.out = { schema, json: prettyJson(schema), validation };
}

function refreshOutput() {
  buildOutput();
  renderOutput();
  renderDetectSummary();
}

/* ------------------------------------------------------------------ */
/* Rendering: shell                                                    */
/* ------------------------------------------------------------------ */

function renderRail() {
  const counts = {
    topics: (state.profile?.topics?.about?.length || 0) + (state.profile?.topics?.mentions?.length || 0),
    patterns: state.profile?.patterns?.length || 0,
    profile: state.profile?.business?.name ? 1 : 0,
  };
  const items = [
    { id: "generate", label: "Generate", icon: "generate" },
  ];
  const setup = [
    { id: "profile", label: "Business", icon: "profile", count: counts.profile ? "" : "!" },
    { id: "topics", label: "Entities", icon: "topics", count: counts.topics || "" },
    { id: "patterns", label: "Patterns", icon: "patterns", count: counts.patterns || "" },
  ];
  $("#rail").innerHTML = `
    <div class="rail-label">Workspace</div>
    ${items
      .map(
        (item) => `<button class="rail-item ${state.view === item.id ? "active" : ""}" data-go="${item.id}">
          ${ICON[item.icon]}<span>${item.label}</span>
        </button>`
      )
      .join("")}
    <div class="rail-label">Site setup</div>
    ${setup
      .map(
        (item) => `<button class="rail-item ${state.view === item.id ? "active" : ""}" data-go="${item.id}">
          ${ICON[item.icon]}<span>${item.label}</span>
          ${item.count ? `<span class="count">${item.count}</span>` : ""}
        </button>`
      )
      .join("")}
    <div class="rail-foot">
      <div class="truncate"><b>${esc(state.profile?.business?.name || "No business yet")}</b></div>
      <div class="truncate">${esc(state.profile?.domain || "—")}</div>
      <div>${state.savedAt ? esc(state.savedAt) : storageMode() === "extension" ? "Auto-save on" : "Local preview"}</div>
    </div>
  `;
}

function render() {
  renderRail();
  updateUrlChip();
  const main = $("#main");
  const scroll = main.scrollTop;
  if (state.view === "generate") main.innerHTML = viewGenerate();
  else if (state.view === "profile") main.innerHTML = viewProfile();
  else if (state.view === "topics") main.innerHTML = viewTopics();
  else main.innerHTML = viewPatterns();
  main.scrollTop = state.view === "generate" ? scroll : 0;
  if (state.view === "generate") renderOutput();
}

function updateUrlChip() {
  const url = state.ctx?.url || state.tab.url || "";
  const dot = $("#urlDot");
  $("#urlText").textContent = url ? url.replace(/^https?:\/\//, "") : "No page connected";
  $("#urlText").title = url;
  dot.className = `url-dot ${isHttp(url) ? "ok" : url ? "off" : ""}`;
}

/* ------------------------------------------------------------------ */
/* Render: generate                                                    */
/* ------------------------------------------------------------------ */

function viewGenerate() {
  if (!state.ctx) {
    return `<div class="empty">
      <div class="icon">${ICON.wand}</div>
      <h3>Connecting to the page…</h3>
      <p>If this stays empty, open a normal website tab and hit refresh.</p>
      <div class="row" style="justify-content:center;margin-top:12px">
        <button class="btn primary" data-action="rescan">Try again</button>
      </div>
    </div>`;
  }

  return `
    ${state.manualMode || state.scanError ? manualNotice() : ""}
    ${detectCard()}
    ${!state.profile.business.name ? setupNotice() : ""}
    ${formCard()}
    ${outputCard()}
  `;
}

function manualNotice() {
  return `<div class="notice">
    ${ICON.info}
    <div class="grow">
      <b>This page can’t be scanned.</b> ${esc(state.scanError || "Extension pages cannot read themselves.")}
      <div class="row" style="margin-top:8px">
        <input id="manualUrl" type="url" placeholder="https://example.com/services/payroll/" value="${esc(state.manualUrl || state.ctx.url || "")}" style="max-width:330px" />
        <button class="btn sm primary" data-action="use-url">Use URL</button>
      </div>
    </div>
  </div>`;
}

function detectCard() {
  const detection = state.detection;
  const type = state.type;
  const confidence = detection ? detection.confidence : 40;
  const signals = (detection?.signals || []).slice(0, 5);
  const city = state.ctx?.cityKey;
  const reasons = [];
  if (state.detection?.source === "rule") reasons.push("matched a saved rule");
  if (city && type === "location") reasons.push(`city “${city}”`);
  if (detection?.service && type === "service") reasons.push(`service “${detection.service.name}”`);

  return `<div class="detect" id="detectCard">
    <div class="type-badge">${ICON[type] || ICON.generate}<span>${esc(TYPE_LABEL[type] || type)}</span></div>
    <div>
      <h2>
        ${esc(TYPE_LABEL[type] || type)}
        <span class="pill" data-type="${type}">${esc(type)}</span>
      </h2>
      <p class="reason">Detected from ${esc(reasons.length ? reasons.join(" · ") : "URL structure and page signals")}.</p>
      <div class="signals">
        ${signals.map((s) => `<span class="signal">${esc(s.label)}</span>`).join("") || `<span class="signal">Manual override</span>`}
      </div>
    </div>
    <div class="confidence">
      <div class="num">${confidence}<small>%</small></div>
      <div class="bar"><i style="width:${confidence}%"></i></div>
      <div class="label">Confidence</div>
    </div>
  </div>`;
}

function setupNotice() {
  return `<div class="notice info">
    ${ICON.info}
    <div class="grow">
      <b>Business profile is empty.</b> Fill name, address, phone and logo once — every page on this site then builds itself.
      ${state.page?.ldTypes?.length ? " You can also import the schema already live on this page." : ""}
      <div class="row" style="margin-top:8px">
        <button class="btn sm" data-go="profile">Open business profile</button>
        ${state.page?.ldTypes?.length ? `<button class="btn sm primary" data-action="import-page">Import from this page</button>` : ""}
      </div>
    </div>
  </div>`;
}

function typeSelector() {
  return `<div class="field">
    <label>Page type</label>
    <select data-action="set-type">
      ${SCHEMA_TYPES.map(
        (type) => `<option value="${type.id}" ${state.type === type.id ? "selected" : ""}>${type.label} — ${type.hint}</option>`
      ).join("")}
    </select>
    <div class="help">Override the detection if the URL pattern is unusual.</div>
  </div>`;
}

function fieldBlock(label, input, opts = {}) {
  return `<div class="field ${opts.span ? `span-${opts.span}` : ""}">
    <label>${label}${opts.req ? ' <span class="req">*</span>' : ""}${opts.chip || ""}</label>
    ${input}
    ${opts.help ? `<div class="help">${opts.help}</div>` : ""}
  </div>`;
}

function txt(bind, value, opts = {}) {
  const scope = opts.scope || "ctx";
  const datatype = opts.datatype ? ` data-type="${opts.datatype}"` : "";
  return `<input type="${opts.type || "text"}" data-bind="${bind}" data-scope="${scope}"${datatype} value="${esc(value ?? "")}" placeholder="${esc(opts.ph || "")}" ${opts.raw || ""} />`;
}

function area(bind, value, opts = {}) {
  const scope = opts.scope || "ctx";
  const datatype = opts.datatype ? ` data-type="${opts.datatype}"` : "";
  return `<textarea data-bind="${bind}" data-scope="${scope}"${datatype} rows="${opts.rows || 3}" placeholder="${esc(opts.ph || "")}">${esc(value ?? "")}</textarea>`;
}

function selectField(bind, value, options, opts = {}) {
  const scope = opts.scope || "ctx";
  return `<select data-bind="${bind}" data-scope="${scope}" data-type="${opts.datatype || "string"}">
    ${options
      .map((opt) => {
        const optionValue = typeof opt === "string" ? opt : opt.value;
        const label = typeof opt === "string" ? opt : opt.label;
        return `<option value="${esc(optionValue)}" ${String(value) === String(optionValue) ? "selected" : ""}>${esc(label)}</option>`;
      })
      .join("")}
  </select>`;
}

function formCard() {
  const ctx = state.ctx;
  const profile = state.profile;
  const type = state.type;
  const imageSource = ctx.image ? (ctx.image.startsWith(profile.domain || "___") ? "profile" : "page") : "profile";

  const pageFields = `
    <div class="grid two">
      ${fieldBlock("SEO title", txt("seoTitle", ctx.seoTitle, { ph: "Page title as rendered" }), {
        span: 2,
        chip: '<span class="chip page">page</span>',
        req: true,
      })}
      ${fieldBlock("Meta description", area("seoDescription", ctx.seoDescription, { rows: 2, ph: "The SEO meta description" }), {
        span: 2,
        chip: '<span class="chip page">page</span>',
      })}
      ${fieldBlock("Canonical URL", txt("url", ctx.url, { type: "url" }), {
        span: 2,
        chip: '<span class="chip page">page</span>',
        req: true,
      })}
      ${fieldBlock("Image URL", txt("image", ctx.image, { type: "url", ph: "https://…" }), {
        chip: `<span class="chip ${imageSource}">${imageSource}</span>`,
        help: "Featured image; falls back to the profile image.",
      })}
      ${fieldBlock("Image alt", txt("imageAlt", ctx.imageAlt, { ph: "H1 fallback" }), {})}
      ${fieldBlock("Width", txt("imageWidth", ctx.imageWidth || "", { type: "number" }), { help: "Default 1200" })}
      ${fieldBlock("Height", txt("imageHeight", ctx.imageHeight || "", { type: "number" }), { help: "Default 1200" })}
      ${fieldBlock(
        "Keyword variants (alternateName)",
        area("keywords", toList(ctx.keywords).join("\n"), { rows: 3, datatype: "lines", ph: "One per line — pulled from meta keywords or the profile" }),
        { span: 2, help: "Your query variants. Location pages swap the hub city for the page city automatically." }
      )}
    </div>`;

  let specifics = "";

  if (type === "service") {
    const services = profile.services || [];
    specifics = `<div class="divider"></div>
      <div class="section-title">Service details</div>
      <div class="grid two">
        ${fieldBlock(
          "Service",
          services.length
            ? selectField("serviceSlug", ctx.serviceSlug, [
                { value: "", label: "— none / generic —" },
                ...services.map((s) => ({ value: s.slug || slugify(s.name), label: s.name })),
              ])
            : txt("h1", ctx.h1, { ph: "Payroll" }),
          {
            help: services.length
              ? "Drives the name, description and topic graph. Edit services in Business."
              : "No services saved yet — this value becomes the Service name.",
            span: 1,
          }
        )}
        ${fieldBlock("H1 on page", txt("h1", ctx.h1), { help: "Used as the service name when no service is selected." })}
        ${fieldBlock("FAQs (Q &gt; A per line)", area("faqs", ctx.faqs, { rows: 4, datatype: "lines", ph: "How long does install take? > Most rooms are a single day." }), {
          span: 2,
          help: "Adds an FAQPage node and links it from the WebPage.",
        })}
      </div>`;
  }

  if (type === "location") {
    const cities = profile.business.serviceArea.cities || [];
    const derived = deriveLocationName(profile, ctx);
    specifics = `<div class="divider"></div>
      <div class="section-title">Location details</div>
      <div class="grid two">
        ${fieldBlock(
          "City",
          cities.length
            ? selectField("cityKey", ctx.cityKey, [
                { value: "", label: "— derive from URL —" },
                ...cities.map((c) => ({ value: c.name, label: `${c.city || c.name}${c.region ? `, ${c.region}` : ""}` })),
              ])
            : txt("locationName", ctx.locationName, { ph: "Hillsborough" }),
          {
            help: cities.length
              ? `${cities.length} cities saved. The city adds its Wikipedia/Wikidata entity and geo.`
              : "Add cities in Business → Service area for entity + geo enrichment.",
          }
        )}
        ${fieldBlock("Location label", txt("locationName", ctx.locationName, { ph: "Hillsborough, NC" }), {
          help: "Shown in areaServed, breadcrumb-free labels and alt names.",
        })}
        <div class="field span-2">
          <div class="notice info" style="margin:0">
            ${ICON.info}
            <div>Resolved: <b>${esc(derived.label || "—")}</b>${derived.geo ? ` · ${derived.geo.lat}, ${derived.geo.lng}` : " · no coordinates"}</div>
          </div>
        </div>
        ${fieldBlock("FAQs (Q &gt; A per line)", area("faqs", ctx.faqs, { rows: 4, datatype: "lines", ph: "Do you serve this city? > Yes, same-week estimates across the area." }), {
          span: 2,
          help: "Adds an FAQPage node and links it from the WebPage.",
        })}
      </div>`;
  }

  if (type === "recipe") {
    specifics = `<div class="divider"></div>
      <div class="section-title">Recipe details</div>
      <div class="grid three">
        ${fieldBlock("Recipe name", txt("recipeName", ctx.recipeName), { span: 3, chip: '<span class="chip page">page</span>' })}
        ${fieldBlock("Prep time", txt("prepTime", ctx.prepTime, { ph: "PT25M" }), { help: "ISO 8601 — falls back by category." })}
        ${fieldBlock("Cook time", txt("cookTime", ctx.cookTime, { ph: "PT45M" }), {})}
        ${fieldBlock("Total time", txt("totalTime", ctx.totalTime, { ph: "PT1H10M" }), {})}
        ${fieldBlock("Servings", txt("servings", ctx.servings, { ph: "4" }), {})}
        ${fieldBlock("Category", txt("recipeCategory", ctx.recipeCategory, { ph: "Main Course" }), {})}
        ${fieldBlock("Cuisine", txt("recipeCuisine", ctx.recipeCuisine, { ph: "Australian" }), {})}
        ${fieldBlock("Published", txt("published", ctx.published, { type: "date" }), {})}
        ${fieldBlock("Modified", txt("modified", ctx.modified, { type: "date" }), {})}
        ${fieldBlock("Rating value", txt("ratingValue", ctx.ratingValue, { type: "number" }), { help: "Only if reviews are visible on the page." })}
        ${fieldBlock("Review count", txt("reviewCount", ctx.reviewCount, { type: "number" }), {})}
        ${fieldBlock("Yield (optional)", txt("recipeYield", ctx.recipeYield || "", { ph: "4 Servings" }), {})}
        ${fieldBlock("Nutrition (per serving)", area("nutrition", ctx.nutrition, { rows: 4, datatype: "lines", ph: "Calories: 320\nProtein: 12 g\nFat: 18 g" }), {
          span: 3,
          help: "One “Name: value” per line — becomes NutritionInformation.",
        })}
        ${fieldBlock("Suitable for diet", txt("suitableForDiet", ctx.suitableForDiet, { ph: "Vegetarian, GlutenFree" }), {
          span: 3,
          help: "Comma separated. Recognises Vegetarian, Vegan, GlutenFree, DairyFree, LowCalorie, Halal, Kosher, Paleo, Keto and more.",
        })}
        ${fieldBlock("Ingredients (one per line)", area("ingredients", ctx.ingredients, { rows: 6, datatype: "lines" }), {
          span: 3,
          help: "Lines starting with “--” become group labels and are skipped.",
        })}
        ${fieldBlock("Instructions (one step per line)", area("instructions", ctx.instructions, { rows: 6, datatype: "lines" }), {
          span: 3,
          help: "Each line becomes a HowToStep with name, text, URL anchor and image.",
        })}
      </div>`;
  }

  if (type === "product") {
    specifics = `<div class="divider"></div>
      <div class="section-title">Product details</div>
      <div class="grid three">
        ${fieldBlock("Product name", txt("productName", ctx.productName), { span: 3, chip: '<span class="chip page">page</span>' })}
        ${fieldBlock("Price", txt("price", ctx.price, { type: "number" }), { chip: '<span class="chip page">page</span>' })}
        ${fieldBlock("Currency", txt("currency", ctx.currency, { ph: "USD" }), {})}
        ${fieldBlock(
          "Availability",
          selectField("availability", ctx.availability, [
            { value: "", label: "InStock (default)" },
            { value: "https://schema.org/InStock", label: "InStock" },
            { value: "https://schema.org/OutOfStock", label: "OutOfStock" },
            { value: "https://schema.org/PreOrder", label: "PreOrder" },
            { value: "https://schema.org/BackOrder", label: "BackOrder" },
          ]),
          {}
        )}
        ${fieldBlock("SKU", txt("sku", ctx.sku), {})}
        ${fieldBlock("MPN", txt("mpn", ctx.mpn), {})}
        ${fieldBlock("GTIN / barcode", txt("gtin", ctx.gtin), { help: "Only 8, 12, 13 or 14 digits are emitted." })}
        ${fieldBlock("Brand", txt("brand", ctx.brand), { span: 3 })}
        ${fieldBlock("Category", txt("category", ctx.category, { ph: "Hardwood flooring" }), { span: 3 })}
        ${fieldBlock("Specifications (Name: Value per line)", area("specs", ctx.specs, { rows: 4, datatype: "lines", ph: "Material: Solid walnut\nThickness: 3/4 in\nFinish: Matte" }), {
          span: 3,
          help: "Becomes additionalProperty PropertyValue rows.",
        })}
        ${fieldBlock("FAQs (Q &gt; A per line)", area("faqs", ctx.faqs, { rows: 4, datatype: "lines", ph: "Is it fresh? > Cut to order each morning." }), {
          span: 3,
          help: "Adds an FAQPage node to the graph.",
        })}
      </div>`;
  }

  if (type === "homepage") {
    specifics = `<div class="divider"></div>
      <div class="notice info" style="margin:0">
        ${ICON.info}
        <div>Homepage schema is driven by the <b>business profile</b>: address, geo, hours, founders, service area, services and <code>sameAs</code>. Everything below only overrides the title, description, image and keywords.</div>
      </div>`;
  }

  return `<div class="card">
    <div class="card-head">
      <div>
        <h2>Page details</h2>
        <p>Auto-filled from the live page — edit anything before exporting.</p>
      </div>
      <div class="spacer"></div>
      ${typeSelector()}
    </div>
    <div class="card-body">
      ${pageFields}
      ${specifics}
      <div class="divider"></div>
      <div class="row wrap">
        <label class="check-row" style="flex:1 1 320px">
          <input type="checkbox" data-bind="includeRating" data-scope="ctx" data-type="bool" ${ctx.includeRating ? "checked" : ""} />
          <span>Include <b>aggregateRating</b> — only switch this on when the rating and review count are visible on this page (Google’s review-snippet policy).</span>
        </label>
        <button class="btn sm" data-action="refresh-preview">${ICON.refresh} Refresh preview</button>
      </div>
    </div>
  </div>`;
}

/* ------------------------------------------------------------------ */
/* Render: output                                                      */
/* ------------------------------------------------------------------ */

function outputCard() {
  const validation = state.out.validation;
  const tone = validation ? scoreTone(validation.score) : "bad";
  const badgeTone = validation && validation.failed ? "bad" : validation && validation.warned ? "warn" : "";
  return `<div class="output" id="outputCard">
    <div class="output-head">
      <div class="titles">
        <h2>Generated JSON-LD</h2>
        <p id="outputSubtitle">${esc(outputSubtitle())}</p>
      </div>
      <div class="output-actions">
        <button class="btn sm" data-action="copy">${ICON.copy} Copy</button>
        <button class="btn sm" data-action="download">${ICON.download} JSON</button>
        <button class="btn sm" data-action="inject" ${state.tab.id ? "" : "disabled"}>${ICON.wand} Inject (test)</button>
        <button class="btn sm primary" data-action="deploy">${ICON.code} Deploy…</button>
      </div>
    </div>
    <div class="tabs">
      <button class="tab ${state.outTab === "json" ? "active" : ""}" data-outtab="json">JSON-LD</button>
      <button class="tab ${state.outTab === "validation" ? "active" : ""}" data-outtab="validation">
        Validation <span class="badge ${badgeTone}">${validation ? validation.score : 0}</span>
      </button>
    </div>
    <div id="outBody"></div>
  </div>`;
}

function outputSubtitle() {
  const bytes = new Blob([state.out.json || ""]).size;
  const nodes = (state.out.schema && state.out.schema["@graph"]) || [];
  const lines = (state.out.json || "").split("\n").length;
  return `${state.type} · ${nodes.length} linked nodes · ${lines} lines · ${(bytes / 1024).toFixed(1)} KB · copy includes the <script> wrapper`;
}

function renderOutput() {
  const body = $("#outBody");
  if (!body) return;
  const subtitle = $("#outputSubtitle");
  if (subtitle) subtitle.textContent = outputSubtitle();
  const badge = $(".tabs .badge");
  if (badge && state.out.validation) {
    badge.textContent = state.out.validation.score;
    badge.className = `badge ${state.out.validation.failed ? "bad" : state.out.validation.warned ? "warn" : ""}`;
  }
  $$(".tabs .tab").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.outtab === state.outTab);
  });
  body.innerHTML = state.outTab === "json" ? jsonPanel() : validationPanel();
}

function jsonPanel() {
  const nodes = (state.out.schema && state.out.schema["@graph"]) || [];
  const types = nodes.map((node) => (Array.isArray(node["@type"]) ? node["@type"][0] : node["@type"])).filter(Boolean);
  const strip = types.length
    ? `<div class="node-strip">
        ${types.map((type) => `<span class="chip node">${esc(type)}</span>`).join("")}
        <span class="node-count">${types.length} linked nodes · every reference resolves</span>
      </div>`
    : "";
  return `${strip}<div class="code-wrap"><pre class="code">${highlightJson(state.out.json || "{}")}</pre></div>`;
}

function validationPanel() {
  const v = state.out.validation;
  if (!v) return `<div class="empty"><p>Nothing to validate yet.</p></div>`;
  const tone = scoreTone(v.score);
  const groups = [];
  v.checks.forEach((check) => {
    if (!groups.includes(check.group)) groups.push(check.group);
  });
  return `<div class="validation">
    <div class="validation-head">
      <div class="ring" data-tone="${tone}" style="--pct:${v.score}"><span>${v.score}</span></div>
      <div class="summary">
        <h3>${v.score >= 85 ? "Ready to ship" : v.score >= 65 ? "Nearly there" : "Needs attention"}</h3>
        <p>${v.passed} passed · ${v.warned} warnings · ${v.failed} blocking</p>
      </div>
      <div class="tally">
        <span class="t pass">${v.passed} pass</span>
        <span class="t warn">${v.warned} warn</span>
        <span class="t fail">${v.failed} fail</span>
      </div>
    </div>
    ${groups
      .map(
        (group) => `<div class="check-group">${esc(group)}</div>
        <div class="check-list">
          ${v.checks
            .filter((check) => check.group === group)
            .map(
              (check) => `<div class="check-item">
                <span class="check-icon ${check.status}">${check.status === "pass" ? "✓" : check.status === "warn" ? "!" : "×"}</span>
                <div class="check-body">
                  <b>${esc(check.label)}</b>
                  <span>${esc(check.detail)}</span>
                </div>
              </div>`
            )
            .join("")}
        </div>`
      )
      .join("")}
  </div>`;
}

function renderDetectSummary() {
  const card = $("#detectCard");
  if (!card) return;
  const holder = document.createElement("div");
  holder.innerHTML = detectCard();
  card.replaceWith(holder.firstElementChild);
}

/* ------------------------------------------------------------------ */
/* Render: business profile                                            */
/* ------------------------------------------------------------------ */

function viewProfile() {
  const p = state.profile;
  if (!p) return `<div class="empty"><p>No profile loaded.</p></div>`;
  const b = p.business;
  const cities = b.serviceArea.cities || [];
  const founders = b.founders || [];
  const hours = b.hours || [];
  const offers = b.offerCatalog || [];

  return `
    <div class="page-head">
      <div>
        <h1>Business profile</h1>
        <p>Saved once per domain and reused by every page type. Changes auto-save.</p>
      </div>
      <div class="row">
        <button class="btn sm" data-action="import-page" ${state.page ? "" : "disabled"}>Import from page</button>
        <button class="btn sm primary" data-action="save-profile">Save</button>
      </div>
    </div>

    ${state.savedAt ? `<div class="row tiny muted" style="margin:-6px 0 10px">${ICON.check} ${esc(state.savedAt)}</div>` : ""}

    <div class="card">
      <div class="card-head"><div><h2>Identity</h2><p>The entity every page points back to.</p></div></div>
      <div class="card-body">
        <div class="grid two">
          ${fieldBlock("Business name", txt("business.name", b.name, { scope: "profile" }), { req: true })}
          ${fieldBlock("Legal name", txt("business.legalName", b.legalName, { scope: "profile" }))}
          ${fieldBlock("Schema type", selectField("business.type", b.type, [
            "LocalBusiness", "ProfessionalService", "HomeAndConstructionBusiness", "Store", "Restaurant", "Organization",
          ], { scope: "profile" }), {})}
          ${fieldBlock("Slogan", txt("business.slogan", b.slogan, { scope: "profile" }))}
          ${fieldBlock("Description", area("business.description", b.description, { scope: "profile", rows: 3 }), { span: 2 })}
          ${fieldBlock("Telephone", txt("business.phone", b.phone, { scope: "profile", ph: "+1 919 275 5663" }), {})}
          ${fieldBlock("Email", txt("business.email", b.email, { scope: "profile", type: "email" }), {})}
          ${fieldBlock("Price range", txt("business.priceRange", b.priceRange, { scope: "profile", ph: "$$" }), {})}
          ${fieldBlock("Language", txt("business.knowsLanguage", b.knowsLanguage, { scope: "profile", ph: "en-US" }), {})}
          ${fieldBlock("Logo URL", txt("business.logo", b.logo, { scope: "profile", type: "url" }), {})}
          ${fieldBlock("Image URL", txt("business.image", b.image, { scope: "profile", type: "url" }), {})}
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><div><h2>Address, geo &amp; identifiers</h2><p>NAP consistency is the backbone of local rich results.</p></div></div>
      <div class="card-body">
        <div class="grid three">
          ${fieldBlock("Street", txt("business.address.street", b.address.street, { scope: "profile" }), { span: 2 })}
          ${fieldBlock("City", txt("business.address.city", b.address.city, { scope: "profile" }), {})}
          ${fieldBlock("Region / state", txt("business.address.region", b.address.region, { scope: "profile", ph: "NC" }), {})}
          ${fieldBlock("Postal code", txt("business.address.postal", b.address.postal, { scope: "profile" }), {})}
          ${fieldBlock("Country", txt("business.address.country", b.address.country, { scope: "profile", ph: "US" }), {})}
          ${fieldBlock("Latitude", txt("business.geo.lat", b.geo.lat, { scope: "profile" }), {})}
          ${fieldBlock("Longitude", txt("business.geo.lng", b.geo.lng, { scope: "profile" }), {})}
          ${fieldBlock("Google Maps URL", txt("business.hasMap", b.hasMap, { scope: "profile", type: "url" }), { span: 2 })}
          ${fieldBlock("Google kgmid", txt("business.kgmid", b.kgmid, { scope: "profile", ph: "/g/11hf774gnt" }), { help: "Knowledge panel id — becomes identifier." })}
          ${fieldBlock("Maps CID", txt("business.mapsCid", b.mapsCid, { scope: "profile", ph: "3873477363673885672" }), { help: "Added to location-page identifiers." })}
        </div>
        <div class="divider"></div>
        <div class="grid two">
          ${fieldBlock("Founded", txt("business.foundingDate", b.foundingDate, { scope: "profile", ph: "2018" }), {})}
          ${fieldBlock("Award (optional)", txt("business.award", b.award, { scope: "profile" }), {})}
          ${fieldBlock("Currencies accepted", txt("business.currenciesAccepted", b.currenciesAccepted, { scope: "profile", ph: "USD" }), {})}
          ${fieldBlock("Payment accepted", txt("business.paymentAccepted", b.paymentAccepted, { scope: "profile", ph: "Cash, Credit Card" }), {})}
        </div>
        <div class="divider"></div>
        <div class="section-title">Credential</div>
        <div class="grid two">
          ${fieldBlock("Credential name", txt("business.credential.name", b.credential.name, { scope: "profile", ph: "IRS Certified PEO" }), {})}
          ${fieldBlock("Category", txt("business.credential.category", b.credential.category, { scope: "profile", ph: "certification" }), {})}
          ${fieldBlock("Credential URL", txt("business.credential.url", b.credential.url, { scope: "profile", type: "url" }), {})}
          ${fieldBlock("Recognised by", txt("business.credential.recognizedBy.name", b.credential.recognizedBy.name, { scope: "profile", ph: "Internal Revenue Service" }), {})}
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div><h2>Opening hours</h2><p>One row per opening block.</p></div>
        <div class="spacer"></div>
        <button class="btn sm" data-action="add-hours">${ICON.plus} Add block</button>
      </div>
      <div class="card-body">
        <div class="editor">
          ${hours.length ? hours.map((row, index) => hoursRow(row, index)).join("") : `<div class="editor-empty">No hours yet.</div>`}
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div><h2>Founders / owners</h2><p>People behind the business — each needs a verifiable profile URL.</p></div>
        <div class="spacer"></div>
        <button class="btn sm" data-action="add-founders">${ICON.plus} Add person</button>
      </div>
      <div class="card-body">
        <div class="editor">
          ${founders.length ? founders.map((row, index) => founderRow(row, index)).join("") : `<div class="editor-empty">No founders added.</div>`}
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div><h2>Service area</h2><p>Cities drive location-page entities, geo and alternate names.</p></div>
        <div class="spacer"></div>
        <button class="btn sm" data-action="add-cities">${ICON.plus} Add city</button>
      </div>
      <div class="card-body">
        ${fieldBlock(
          "Postal codes (comma separated)",
          txt("business.serviceArea.postalCodes", (b.serviceArea.postalCodes || []).join(", "), {
            scope: "profile",
            datatype: "list",
          }),
          { help: "Rendered as an AdministrativeArea → GeoShape.postalCode." }
        )}
        <div class="section-title" style="margin-top:14px">Cities</div>
        <div class="editor">
          ${cities.length ? cities.map((row, index) => cityRow(row, index)).join("") : `<div class="editor-empty">No cities yet. Add the cities you build pages for.</div>`}
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div><h2>Services</h2><p>Used by homepage offer catalog and service pages.</p></div>
        <div class="spacer"></div>
        <button class="btn sm" data-action="add-services">${ICON.plus} Add service</button>
      </div>
      <div class="card-body">
        <div class="editor">
          ${(p.services || []).length
            ? p.services.map((row, index) => serviceRow(row, index)).join("")
            : `<div class="editor-empty">No services yet.</div>`}
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div><h2>Offer catalog (homepage)</h2><p>Appears as hasOfferCatalog on the homepage.</p></div>
        <div class="spacer"></div>
        <button class="btn sm" data-action="add-offers">${ICON.plus} Add offer</button>
      </div>
      <div class="card-body">
        <div class="editor">
          ${offers.length ? offers.map((row, index) => offerRow(row, index)).join("") : `<div class="editor-empty">No offers yet.</div>`}
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><div><h2>Trust signals</h2><p>sameAs, ratings and review policy.</p></div></div>
      <div class="card-body">
        <div class="grid two">
          ${fieldBlock("sameAs profiles (one per line)", area("business.sameAs", (b.sameAs || []).join("\n"), { scope: "profile", rows: 4, datatype: "lines" }), {
            span: 2,
            help: "Facebook, Instagram, LinkedIn, Yelp, BBB, GBP share links…",
          })}
        </div>
        <div class="divider"></div>
        <div class="row wrap" style="gap:14px">
          <label class="check-row">
            <input type="checkbox" data-bind="business.rating.enabled" data-scope="profile" data-type="bool" ${b.rating.enabled ? "checked" : ""} />
            <span>Business has a visible rating on the site</span>
          </label>
          ${fieldBlock("Rating value", txt("business.rating.ratingValue", b.rating.ratingValue, { scope: "profile", type: "number" }), {})}
          ${fieldBlock("Review count", txt("business.rating.reviewCount", b.rating.reviewCount, { scope: "profile", type: "number" }), {})}
        </div>
        <div class="notice" style="margin:10px 0 0">
          ${ICON.warn}
          <div>The builder still ships <b>no rating</b> unless “Include aggregateRating” is ticked on the page. Ratings without visible reviews can trigger a manual action.</div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><div><h2>Commerce defaults</h2><p>Used by product offers: shipping, returns and validity.</p></div></div>
      <div class="card-body">
        <div class="grid three">
          ${fieldBlock("Currency", txt("commerce.currency", p.commerce.currency, { scope: "profile", ph: "USD" }), {})}
          ${fieldBlock("Item condition", txt("commerce.condition", p.commerce.condition, { scope: "profile", ph: "NewCondition" }), {})}
          ${fieldBlock("Price valid (days)", txt("commerce.priceValidDays", p.commerce.priceValidDays, { scope: "profile", type: "number" }), {})}
          ${fieldBlock("Shipping min", txt("commerce.shipping.min", p.commerce.shipping.min, { scope: "profile", type: "number" }), {})}
          ${fieldBlock("Shipping max", txt("commerce.shipping.max", p.commerce.shipping.max, { scope: "profile", type: "number" }), {})}
          ${fieldBlock("Shipping note", txt("commerce.shipping.description", p.commerce.shipping.description, { scope: "profile", ph: "Free over $200" }), {})}
          ${fieldBlock("Handling days", txt("commerce.handlingDays", p.commerce.handlingDays, { scope: "profile", type: "number" }), {})}
          ${fieldBlock("Transit min", txt("commerce.transitDays.0", (p.commerce.transitDays || [0, 3])[0], { scope: "profile", type: "number" }), {})}
          ${fieldBlock("Transit max", txt("commerce.transitDays.1", (p.commerce.transitDays || [0, 3])[1], { scope: "profile", type: "number" }), {})}
          ${fieldBlock("Return days", txt("commerce.returns.days", p.commerce.returns.days, { scope: "profile", type: "number" }), {})}
          ${fieldBlock("Return method", selectField("commerce.returns.method", p.commerce.returns.method, [
            "ReturnInStore", "ReturnByMail", "ReturnAtKiosk",
          ], { scope: "profile" }), {})}
          ${fieldBlock("Return country", txt("commerce.returns.country", p.commerce.returns.country, { scope: "profile", ph: "US" }), {})}
        </div>
        <div class="divider"></div>
        <div class="section-title">Recipe defaults</div>
        <div class="grid three">
          ${fieldBlock("Recipe language", txt("recipe.inLanguage", p.recipe.inLanguage, { scope: "profile", ph: "en-US" }), {})}
          ${fieldBlock("Default servings", txt("recipe.defaultServings", p.recipe.defaultServings, { scope: "profile", type: "number" }), {})}
          ${fieldBlock("Parent organisation", txt("business.parentOrganization.name", b.parentOrganization.name, { scope: "profile" }), { help: "Products: manufacturer + country of origin." })}
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><div><h2>Backup &amp; restore</h2><p>Profiles live in this browser only.</p></div></div>
      <div class="card-body">
        <div class="grid two">
          <div class="field span-2">
            <label>Export / import JSON</label>
            <textarea id="profileIO" rows="5" placeholder="Paste a profile JSON here to merge…"></textarea>
            <div class="help">Export copies every profile. Import merges the pasted object into this one.</div>
          </div>
        </div>
        <div class="row wrap" style="margin-top:8px">
          <button class="btn sm" data-action="export-profile">${ICON.download} Export JSON</button>
          <button class="btn sm" data-action="import-json">${ICON.wand} Import pasted JSON</button>
          <button class="btn sm danger right" data-action="delete-profile">Delete this profile</button>
        </div>
      </div>
    </div>
  `;
}

function hoursRow(row, index) {
  return `<div class="editor-row" style="grid-template-columns:1.6fr .7fr .7fr 24px">
    <input data-scope="profile" data-bind="business.hours.${index}.days" data-type="days" value="${esc((row.days || []).join(", "))}" placeholder="Monday, Tuesday…" />
    <input data-scope="profile" data-bind="business.hours.${index}.opens" value="${esc(row.opens || "")}" placeholder="08:00" />
    <input data-scope="profile" data-bind="business.hours.${index}.closes" value="${esc(row.closes || "")}" placeholder="17:00" />
    <button class="row-del" data-action="remove-hours" data-index="${index}" title="Remove">×</button>
  </div>`;
}

function founderRow(row, index) {
  return `<div class="editor-card">
    <div class="row" style="gap:6px">
      <input data-scope="profile" data-bind="business.founders.${index}.name" value="${esc(row.name || "")}" placeholder="Name" class="grow" />
      <input data-scope="profile" data-bind="business.founders.${index}.jobTitle" value="${esc(row.jobTitle || "")}" placeholder="Job title" class="grow" />
      <button class="row-del" data-action="remove-founders" data-index="${index}" title="Remove">×</button>
    </div>
    <input data-scope="profile" data-bind="business.founders.${index}.sameAs" data-type="lines" value="${esc((row.sameAs || []).join("\n"))}" placeholder="Profile URLs, one per line" />
  </div>`;
}

function cityRow(row, index) {
  return `<div class="editor-card">
    <div class="row" style="gap:6px">
      <span class="tiny muted grow">City ${index + 1}</span>
      <button class="row-del" data-action="remove-cities" data-index="${index}" title="Remove">×</button>
    </div>
    <div class="grid" style="grid-template-columns:1.3fr .5fr 1fr">
      <input data-scope="profile" data-bind="business.serviceArea.cities.${index}.name" value="${esc(row.name || "")}" placeholder="City (Hillsborough)" />
      <input data-scope="profile" data-bind="business.serviceArea.cities.${index}.region" value="${esc(row.region || "")}" placeholder="NC" />
      <select data-scope="profile" data-bind="business.serviceArea.cities.${index}.type">
        ${["City", "AdministrativeArea", "State"].map((t) => `<option value="${t}" ${row.type === t ? "selected" : ""}>${t}</option>`).join("")}
      </select>
    </div>
    <div class="grid" style="grid-template-columns:1.5fr 1fr .55fr .55fr">
      <input data-scope="profile" data-bind="business.serviceArea.cities.${index}.wikipedia" value="${esc(row.wikipedia || "")}" placeholder="Wikipedia title" />
      <input data-scope="profile" data-bind="business.serviceArea.cities.${index}.wikidata" value="${esc(row.wikidata || "")}" placeholder="Q1008927" />
      <input data-scope="profile" data-bind="business.serviceArea.cities.${index}.lat" value="${esc(row.lat || "")}" placeholder="Lat" />
      <input data-scope="profile" data-bind="business.serviceArea.cities.${index}.lng" value="${esc(row.lng || "")}" placeholder="Lng" />
    </div>
  </div>`;
}

function serviceRow(row, index) {
  return `<div class="editor-row" style="grid-template-columns:1fr 1fr 24px">
    <input data-scope="profile" data-bind="services.${index}.name" value="${esc(row.name || "")}" placeholder="Service name" />
    <input data-scope="profile" data-bind="services.${index}.url" value="${esc(row.url || "")}" placeholder="https://site.com/service/" />
    <button class="row-del" data-action="remove-services" data-index="${index}" title="Remove">×</button>
    <input style="grid-column: span 2" data-scope="profile" data-bind="services.${index}.description" value="${esc(row.description || "")}" placeholder="One-line description" />
    <input data-scope="profile" data-bind="services.${index}.slug" value="${esc(row.slug || "")}" placeholder="slug" />
  </div>`;
}

function offerRow(row, index) {
  return `<div class="editor-row" style="grid-template-columns:1.2fr 1.2fr 24px">
    <input data-scope="profile" data-bind="business.offerCatalog.${index}.name" value="${esc(row.name || "")}" placeholder="Service name" />
    <input data-scope="profile" data-bind="business.offerCatalog.${index}.url" value="${esc(row.url || "")}" placeholder="https://site.com/service/" />
    <button class="row-del" data-action="remove-offers" data-index="${index}" title="Remove">×</button>
    <input style="grid-column: span 3" data-scope="profile" data-bind="business.offerCatalog.${index}.description" value="${esc(row.description || "")}" placeholder="Description" />
  </div>`;
}

/* ------------------------------------------------------------------ */
/* Render: entities                                                    */
/* ------------------------------------------------------------------ */

function viewTopics() {
  const p = state.profile;
  const about = p.topics.about || [];
  const mentions = p.topics.mentions || [];
  const rules = p.topicRules || [];

  return `
    <div class="page-head">
      <div>
        <h1>Entity graph</h1>
        <p>Your <code>about</code> / <code>mentions</code> topics and the keyword rules that add entities per product or page title.</p>
      </div>
      <button class="btn sm primary" data-action="save-profile">Save</button>
    </div>

    <div class="notice info">
      ${ICON.info}
      <div>Each topic becomes a <b>Thing</b> with <code>sameAs</code> links to Wikipedia and Wikidata, and a matching ProductOntology <code>additionalType</code>. Keep the two in sync — that parallel list is what the reference docs do.</div>
    </div>

    <div class="card">
      <div class="card-head">
        <div><h2>about</h2><p>What the page is about — 4 to 8 topics.</p></div>
        <div class="spacer"></div>
        <button class="btn sm" data-action="add-about">${ICON.plus} Add topic</button>
      </div>
      <div class="card-body">
        <div class="editor">
          ${about.length ? about.map((row, index) => topicRow("about", row, index)).join("") : `<div class="editor-empty">No topics yet.</div>`}
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div><h2>mentions</h2><p>Peripheral entities — related concepts, not the page subject.</p></div>
        <div class="spacer"></div>
        <button class="btn sm" data-action="add-mentions">${ICON.plus} Add mention</button>
      </div>
      <div class="card-body">
        <div class="editor">
          ${mentions.length ? mentions.map((row, index) => topicRow("mentions", row, index)).join("") : `<div class="editor-empty">No mentions yet.</div>`}
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div><h2>Keyword rules</h2><p>“If the title contains X, add entity Y” — the pattern used in the product and location docs.</p></div>
        <div class="spacer"></div>
        <button class="btn sm" data-action="add-rules">${ICON.plus} Add rule</button>
      </div>
      <div class="card-body">
        <div class="editor">
          ${rules.length ? rules.map((row, index) => ruleRow(row, index)).join("") : `<div class="editor-empty">No rules yet — add one for each cut, material or city variant.</div>`}
        </div>
      </div>
    </div>
  `;
}

function topicRow(kind, row, index) {
  return `<div class="editor-row" style="grid-template-columns:1.1fr 1.3fr .9fr 1.1fr 24px">
    <input data-scope="profile" data-bind="topics.${kind}.${index}.name" value="${esc(row.name || "")}" placeholder="Name" />
    <input data-scope="profile" data-bind="topics.${kind}.${index}.wikipedia" value="${esc(row.wikipedia || "")}" placeholder="Wikipedia title" />
    <input data-scope="profile" data-bind="topics.${kind}.${index}.wikidata" value="${esc(row.wikidata || "")}" placeholder="Q123" />
    <input data-scope="profile" data-bind="topics.${kind}.${index}.po" value="${esc(row.po || "")}" placeholder="ProductOntology slug" />
    <button class="row-del" data-action="remove-${kind}" data-index="${index}" title="Remove">×</button>
  </div>`;
}

function ruleRow(row, index) {
  return `<div class="editor-card">
    <div class="row" style="gap:6px">
      <span class="tiny muted grow">Rule ${index + 1}</span>
      <button class="row-del" data-action="remove-rules" data-index="${index}" title="Remove">×</button>
    </div>
    <div class="grid" style="grid-template-columns:1.3fr .8fr .8fr 1fr">
      <input data-scope="profile" data-bind="topicRules.${index}.match" data-type="list" value="${esc((row.match || []).join(", "))}" placeholder="wagyu, angus" />
      <select data-scope="profile" data-bind="topicRules.${index}.kind">
        <option value="about" ${row.kind !== "mention" ? "selected" : ""}>about</option>
        <option value="mention" ${row.kind === "mention" ? "selected" : ""}>mention</option>
      </select>
      <select data-scope="profile" data-bind="topicRules.${index}.scope">
        ${["all", "product", "recipe", "service", "location"].map((s) => `<option value="${s}" ${row.scope === s ? "selected" : ""}>${s}</option>`).join("")}
      </select>
      <input data-scope="profile" data-bind="topicRules.${index}.name" value="${esc(row.name || "")}" placeholder="Entity name" />
    </div>
    <div class="grid" style="grid-template-columns:1.4fr .8fr 1fr">
      <input data-scope="profile" data-bind="topicRules.${index}.wikipedia" value="${esc(row.wikipedia || "")}" placeholder="Wikipedia title (Wagyu)" />
      <input data-scope="profile" data-bind="topicRules.${index}.wikidata" value="${esc(row.wikidata || "")}" placeholder="Q193423" />
      <input data-scope="profile" data-bind="topicRules.${index}.po" value="${esc(row.po || "")}" placeholder="ProductOntology slug" />
    </div>
  </div>`;
}

/* ------------------------------------------------------------------ */
/* Render: patterns                                                    */
/* ------------------------------------------------------------------ */

function viewPatterns() {
  const p = state.profile;
  const rules = p.patterns || [];
  const detection = state.detection;
  let path = "/";
  try {
    path = new URL(state.ctx?.url || state.tab.url || "https://x/").pathname;
  } catch {
    path = "/";
  }

  return `
    <div class="page-head">
      <div>
        <h1>URL patterns</h1>
        <p>Rules run before heuristics. First match wins — highest priority first.</p>
      </div>
      <button class="btn sm primary" data-action="save-profile">Save</button>
    </div>

    <div class="card">
      <div class="card-head"><div><h2>How detection works</h2><p>Most specific signal wins.</p></div></div>
      <div class="card-body">
        <ol style="margin:0;padding-left:18px;font-size:11.5px;line-height:1.9;color:var(--ink-2)">
          <li><b>Saved rule</b> for this site — always wins.</li>
          <li><b>What the page declares</b> — existing JSON-LD, OG type, price meta.</li>
          <li><b>URL structure</b> — product / recipe / location / service segments, city slugs.</li>
          <li><b>Wording</b> — title and H1.</li>
        </ol>
        <div class="divider"></div>
        <div class="row wrap">
          <span class="pill" data-type="${state.type}">Current: ${esc(TYPE_LABEL[state.type])}</span>
          <span class="tiny muted">${esc(state.ctx?.url || "—")}</span>
          ${detection ? `<span class="tiny muted">· ${detection.confidence}% confidence</span>` : ""}
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div><h2>Rules</h2><p>Match against the path, host or full URL.</p></div>
        <div class="spacer"></div>
        <button class="btn sm" data-action="rule-from-url">${ICON.plus} From current URL</button>
      </div>
      <div class="card-body">
        <div class="editor">
          ${rules.length ? rules.map((row, index) => patternRow(row, index)).join("") : `<div class="editor-empty">No rules yet. Add one when a URL pattern is ambiguous.</div>`}
        </div>
        <div class="row" style="margin-top:10px">
          <button class="btn sm" data-action="add-patterns">${ICON.plus} Add empty rule</button>
          <span class="tiny muted">Example: starts with <code>/flooring/</code> → Location page.</span>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><div><h2>Test a URL</h2><p>Check the rule result before saving.</p></div></div>
      <div class="card-body">
        <div class="row">
          <input id="testUrl" type="url" value="${esc(state.ctx?.url || "")}" placeholder="https://example.com/flooring/hillsborough-nc/" class="grow" />
          <button class="btn sm" data-action="test-url">Test</button>
        </div>
        <div id="testResult" class="tiny muted" style="margin-top:8px">Runs against the saved profile in memory.</div>
      </div>
    </div>
  `;
}

function patternRow(row, index) {
  return `<div class="editor-row" style="grid-template-columns:1fr .8fr 1.1fr .9fr .5fr 24px">
    <input data-scope="profile" data-bind="patterns.${index}.label" value="${esc(row.label || "")}" placeholder="Label (optional)" />
    <select data-scope="profile" data-bind="patterns.${index}.match">
      ${[
        ["startsWith", "starts with"],
        ["contains", "contains"],
        ["equals", "equals"],
        ["regex", "regex"],
        ["host", "host"],
      ].map(([value, label]) => `<option value="${value}" ${row.match === value ? "selected" : ""}>${label}</option>`).join("")}
    </select>
    <input data-scope="profile" data-bind="patterns.${index}.value" value="${esc(row.value || "")}" placeholder="/flooring/" />
    <select data-scope="profile" data-bind="patterns.${index}.type">
      ${SCHEMA_TYPES.map((t) => `<option value="${t.id}" ${row.type === t.id ? "selected" : ""}>${t.label}</option>`).join("")}
    </select>
    <input data-scope="profile" data-bind="patterns.${index}.priority" data-type="number" value="${esc(row.priority ?? 10)}" placeholder="10" />
    <button class="row-del" data-action="remove-patterns" data-index="${index}" title="Remove">×</button>
  </div>`;
}

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */

let saveTimer = null;
function queueSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persistProfile, 900);
}

async function persistProfile() {
  if (!state.profile) return;
  state.saving = true;
  const key = state.profileKey || hostKey(state.profile.domain);
  state.profile.id = key;
  state.store.profiles[key] = await saveProfile(state.profile, key);
  state.saving = false;
  state.savedAt = "Saved just now";
  renderRail();
}

function currentEditorList(action) {
  const map = {
    "add-cities": ["business.serviceArea.cities", () => ({ name: "", city: "", region: state.profile.business.address.region || "", type: "City", wikipedia: "", wikidata: "", maps: "", lat: "", lng: "" })],
    "add-founders": ["business.founders", () => ({ name: "", jobTitle: "", sameAs: [] })],
    "add-hours": ["business.hours", () => ({ days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], opens: "08:00", closes: "17:00" })],
    "add-offers": ["business.offerCatalog", () => ({ name: "", description: "", url: "" })],
    "add-services": ["services", () => ({ name: "", slug: "", description: "", url: "", topicsAbout: [], topicsMentions: [], additionalTypes: [], alternateNames: [] })],
    "add-about": ["topics.about", () => ({ name: "", wikipedia: "", wikidata: "", po: "" })],
    "add-mentions": ["topics.mentions", () => ({ name: "", wikipedia: "", wikidata: "", po: "" })],
    "add-rules": ["topicRules", () => ({ match: [], kind: "about", scope: "all", name: "", wikipedia: "", wikidata: "", po: "" })],
    "add-patterns": ["patterns", () => ({ label: "", match: "startsWith", value: "", type: "service", priority: 10 })],
  };
  return map[action] || null;
}

function listAt(path) {
  const parts = path.split(".");
  let target = state.profile;
  for (const part of parts.slice(0, -1)) {
    if (!target[part]) target[part] = {};
    target = target[part];
  }
  const last = parts[parts.length - 1];
  if (!Array.isArray(target[last])) target[last] = [];
  return target[last];
}

async function onAction(action, el) {
  switch (action) {
    case "rescan": {
      const tab = await resolveTargetTab();
      if (tab) {
        state.tab = { id: tab.id, url: tab.url, title: tab.title };
        await scanTab();
        state.view = "generate";
        render();
        toast("Page re-scanned", "good");
      } else {
        toast("No website tab found", "bad");
      }
      break;
    }
    case "open-full": {
      if (typeof chrome !== "undefined" && chrome.tabs) {
        const url = chrome.runtime.getURL("app.html?full=1");
        chrome.tabs.create({ url });
      }
      break;
    }
    case "use-url": {
      const input = $("#manualUrl");
      const value = input ? input.value.trim() : "";
      if (!/^https?:\/\//.test(value)) return toast("Enter a full https:// URL", "bad");
      state.manualUrl = value;
      state.manualMode = true;
      state.page = null;
      state.tab = { id: null, url: value, title: "" };
      state.ctx = contextForManual(value, state.profile);
      state.detection = detectPageType({ url: value, page: null, profile: state.profile });
      state.type = state.detection.type;
      applyDetectedDefaults();
      buildOutput();
      render();
      break;
    }
    case "set-type": {
      state.type = el.value;
      applyDetectedDefaults();
      buildOutput();
      render();
      break;
    }
    case "copy": {
      await copyText(scriptTag(state.out.schema), "JSON-LD copied with <script> wrapper");
      break;
    }
    case "download": {
      const name = `${state.profile.domain.replace(/[^a-z0-9.-]/gi, "")}-${state.type}.jsonld`;
      download(name, state.out.json);
      toast("Downloaded", "good");
      break;
    }
    case "inject": {
      if (!state.tab.id) return toast("Open a live page to inject", "bad");
      try {
        await chrome.scripting.executeScript({
          target: { tabId: state.tab.id },
          args: [state.out.json],
          func: (json) => {
            document.querySelectorAll('script[data-schema-studio="test"]').forEach((node) => node.remove());
            const script = document.createElement("script");
            script.type = "application/ld+json";
            script.setAttribute("data-schema-studio", "test");
            script.textContent = json;
            document.head.appendChild(script);
          },
        });
        toast("Injected into the page — reload to remove", "good");
      } catch (error) {
        toast(`Injection blocked: ${error.message}`, "bad");
      }
      break;
    }
    case "deploy": {
      openDeploy();
      break;
    }
    case "refresh-preview": {
      refreshOutput();
      toast("Preview refreshed");
      break;
    }
    case "save-profile": {
      clearTimeout(saveTimer);
      await persistProfile();
      toast("Profile saved", "good");
      break;
    }
    case "import-page": {
      if (!state.page) return toast("Nothing scanned yet", "bad");
      const patch = importProfileFromJsonLd(state.page.ldBlocks, state.page.url);
      const filled = Object.values(patch.business || {}).filter((v) => (Array.isArray(v) ? v.length : v)).length;
      if (!filled && !patch.topics.about?.length) return toast("No LocalBusiness or WebSite schema found on this page", "bad");
      state.profile = mergeProfilePatch(state.profile, patch);
      await persistProfile();
      hydrateFromContext();
      render();
      toast(`Imported ${filled} business fields from the live page`, "good");
      break;
    }
    case "export-profile": {
      const payload = JSON.stringify(state.store.profiles, null, 2);
      await copyText(payload, "All profiles copied as JSON");
      download("schema-studio-profiles.json", payload);
      break;
    }
    case "import-json": {
      const field = $("#profileIO");
      const raw = field ? field.value.trim() : "";
      if (!raw) return toast("Paste a profile JSON first", "bad");
      try {
        const parsed = JSON.parse(raw);
        const candidate = parsed.business ? parsed : Object.values(parsed)[0];
        state.profile = normaliseProfile(candidate, state.profile.domain);
        await persistProfile();
        render();
        toast("Profile imported", "good");
      } catch {
        toast("That is not valid JSON", "bad");
      }
      break;
    }
    case "delete-profile": {
      const key = state.profileKey;
      await removeProfile(key);
      state.store.profiles[key] = undefined;
      delete state.store.profiles[key];
      state.profile = newProfile(state.profile.domain);
      hydrateFromContext();
      render();
      toast("Profile deleted");
      break;
    }
    case "rule-from-url": {
      let path = "/";
      try {
        path = new URL(state.ctx?.url || state.tab.url).pathname;
      } catch {
        path = "/";
      }
      const list = listAt("patterns");
      list.push({
        label: "",
        match: "startsWith",
        value: path.replace(/[^/]+\/?$/, "") || "/",
        type: state.type,
        priority: 20,
      });
      queueSave();
      render();
      toast("Rule added from the current path");
      break;
    }
    case "test-url": {
      const input = $("#testUrl");
      const url = input?.value.trim();
      if (!url) return;
      const result = detectPageType({ url, page: null, profile: state.profile });
      const el = $("#testResult");
      if (el) {
        el.innerHTML = `<span class="pill" data-type="${result.type}">${esc(result.label)}</span>
          <span class="muted" style="margin-left:6px">${result.confidence}% · ${esc(result.signals.map((s) => s.label).join(" · ") || "no signals")}</span>`;
      }
      break;
    }
    default: {
      const add = currentEditorList(action);
      if (add) {
        listAt(add[0]).push(add[1]());
        queueSave();
        render();
        return;
      }
      if (action.startsWith("remove-")) {
        const listName = action.replace("remove-", "");
        const index = Number(el.dataset.index);
        const paths = {
          cities: "business.serviceArea.cities",
          founders: "business.founders",
          hours: "business.hours",
          offers: "business.offerCatalog",
          services: "services",
          about: "topics.about",
          mentions: "topics.mentions",
          rules: "topicRules",
          patterns: "patterns",
        };
        const path = paths[listName];
        if (path) {
          const list = listAt(path);
          list.splice(index, 1);
          queueSave();
          render();
        }
        return;
      }
      if (action === "go") return;
    }
  }
}

/* ------------------------------------------------------------------ */
/* Deploy dialog                                                       */
/* ------------------------------------------------------------------ */

function openDeploy() {
  let dialog = $("#deployDialog");
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "deployDialog";
    dialog.className = "modal";
    document.body.appendChild(dialog);
  }
  const type = state.type;
  const ctx = state.ctx;
  const snippets = {
    php: phpSnippet(state.out.schema, type, ctx),
    liquid: liquidSnippet(state.out.schema, type, ctx),
    json: scriptTag(state.out.schema),
  };
  const active = state.deployFormat || "php";
  dialog.innerHTML = `
    <div class="modal-head">
      <div>
        <h2>Deploy</h2>
        <p>${esc(TYPE_LABEL[type])} · ${esc(ctx.url)}</p>
      </div>
      <button class="icon-btn" data-action="close-deploy" title="Close">${ICON.x}</button>
    </div>
    <div class="modal-tabs">
      ${[["php", "WordPress PHP"], ["liquid", "Shopify Liquid"], ["json", "JSON-LD"]]
        .map(([id, label]) => `<button class="tab ${active === id ? "active" : ""}" data-deploy="${id}">${label}</button>`)
        .join("")}
    </div>
    <div class="modal-body">
      <pre class="code modal-code">${esc(snippets[active])}</pre>
      <p class="tiny muted" style="margin:8px 2px 0">
        Static snapshot — swap the SEO title, meta description and image for the CMS values at render time to make it dynamic.
      </p>
    </div>
    <div class="modal-foot">
      <a class="btn sm" href="https://search.google.com/test/rich-results?url=${encodeURIComponent(ctx.url || "")}" target="_blank" rel="noreferrer">${ICON.external} Rich Results Test</a>
      <a class="btn sm" href="https://validator.schema.org/#url=${encodeURIComponent(ctx.url || "")}" target="_blank" rel="noreferrer">${ICON.external} Schema validator</a>
      <div class="right row">
        <button class="btn sm" data-action="close-deploy">Close</button>
        <button class="btn sm primary" data-action="copy-snippet" data-format="${active}">${ICON.copy} Copy snippet</button>
      </div>
    </div>
  `;
  dialog.showModal();
}

/* ------------------------------------------------------------------ */
/* Input binding                                                       */
/* ------------------------------------------------------------------ */

function readValue(el) {
  const type = el.dataset.type || (el.type === "checkbox" ? "bool" : "string");
  if (type === "bool") return el.checked;
  const value = el.value;
  if (type === "list") return value.split(",").map((v) => v.trim()).filter(Boolean);
  if (type === "lines") return value.split(/\r?\n/).map((v) => v.trim()).filter(Boolean);
  if (type === "days") return value.split(",").map((v) => v.trim()).filter(Boolean);
  if (type === "number") return value === "" ? "" : Number(value);
  return value;
}

function onBind(el) {
  const scope = el.dataset.scope || "ctx";
  const target = scope === "profile" ? state.profile : state.ctx;
  if (!target) return;
  const value = readValue(el);
  setPath(target, el.dataset.bind, value);

  if (scope === "profile") {
    queueSave();
  }
  scheduleRefresh();
}

let refreshTimer = null;
function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshOutput();
  }, 160);
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

function renderDeploy() {
  const dialog = $("#deployDialog");
  if (!dialog) return;
  const active = state.deployFormat;
  const snippets = {
    php: phpSnippet(state.out.schema, state.type, state.ctx),
    liquid: liquidSnippet(state.out.schema, state.type, state.ctx),
    json: scriptTag(state.out.schema),
  };
  $$(".modal-tabs .tab", dialog).forEach((tab) => tab.classList.toggle("active", tab.dataset.deploy === active));
  const code = $(".modal-code", dialog);
  if (code) code.textContent = snippets[active];
  const copy = $('[data-action="copy-snippet"]', dialog);
  if (copy) copy.dataset.format = active;
}

async function boot() {
  document.body.classList.toggle("full", fullMode);
  state.store = await loadStore();
  if (VIEWS.includes(requestedView)) state.view = requestedView;

  if (typeof chrome === "undefined" || !chrome.tabs) {
    state.manualMode = true;
    state.scanError = "Running outside the extension — paste a URL to build.";
    const fallback = newProfile("example.com");
    state.profile = fallback;
    state.profileKey = "example.com";
    state.ctx = contextForManual("https://example.com/", fallback);
    state.detection = detectPageType({ url: "https://example.com/", page: null, profile: fallback });
    state.type = state.detection.type;
    buildOutput();
    render();
    return;
  }

  const tab = await resolveTargetTab();
  if (tab) {
    state.tab = { id: tab.id, url: tab.url, title: tab.title };
    await scanTab();
    if (!VIEWS.includes(requestedView)) state.view = "generate";
    render();
  } else {
    state.manualMode = true;
    state.profile = newProfile("");
    state.profileKey = "";
    state.ctx = contextForManual("https://example.com/", state.profile);
    state.detection = null;
    buildOutput();
    render();
  }
}

/* ---- global listeners ---- */

document.addEventListener("click", (event) => {
  const go = event.target.closest("[data-go]");
  if (go) {
    state.view = go.dataset.go;
    render();
    return;
  }
  const outTab = event.target.closest("[data-outtab]");
  if (outTab) {
    state.outTab = outTab.dataset.outtab;
    renderOutput();
    return;
  }
  const deployTab = event.target.closest("[data-deploy]");
  if (deployTab) {
    state.deployFormat = deployTab.dataset.deploy;
    renderDeploy();
    return;
  }
  const actionEl = event.target.closest("[data-action]");
  if (!actionEl) return;

  if (actionEl.dataset.action === "close-deploy") {
    const dialog = $("#deployDialog");
    if (dialog) dialog.close();
    return;
  }
  if (actionEl.dataset.action === "copy-snippet") {
    const format = actionEl.dataset.format || state.deployFormat;
    const text =
      format === "php"
        ? phpSnippet(state.out.schema, state.type, state.ctx)
        : format === "liquid"
        ? liquidSnippet(state.out.schema, state.type, state.ctx)
        : scriptTag(state.out.schema);
    copyText(text, "Snippet copied");
    return;
  }
  onAction(actionEl.dataset.action, actionEl);
});

document.addEventListener("input", (event) => {
  const el = event.target;
  if (el.matches("[data-bind][data-action]")) return;
  if (el.matches("[data-bind]")) onBind(el);
  if (el.id === "manualUrl") state.manualUrl = el.value;
});

document.addEventListener("change", (event) => {
  const el = event.target;
  if (el.matches("[data-bind]")) onBind(el);
  if (el.matches('[data-action="set-type"]')) onAction("set-type", el);
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    const dialog = $("#deployDialog");
    if (dialog && dialog.open) dialog.close();
  }
});

boot();
