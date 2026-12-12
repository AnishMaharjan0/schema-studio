/**
 * URL-pattern page-type detection.
 *
 * Order of trust:
 *   1. A saved pattern rule for this site (always wins).
 *   2. What the page itself declares (existing JSON-LD, OG type, price meta).
 *   3. URL structure (path segments, service/city slugs).
 *   4. Title / H1 wording.
 */
import { findCity, serviceForPath } from "./profile.js";
import { slugify } from "./util.js";

const TYPE_LABEL = {
  homepage: "Homepage",
  service: "Service page",
  location: "Location page",
  recipe: "Recipe page",
  product: "Product page",
};

export function detectPageType({ url, page, profile }) {
  const signals = [];
  const scores = { homepage: 0, service: 0, location: 0, recipe: 0, product: 0 };
  const add = (type, points, label) => {
    scores[type] += points;
    signals.push({ type, points, label });
  };

  let pathname = "/";
  let host = "";
  try {
    const parsed = new URL(url);
    pathname = parsed.pathname;
    host = parsed.host;
  } catch {
    pathname = "/";
  }

  const segments = pathname.split("/").filter(Boolean);
  const last = segments[segments.length - 1] || "";
  const ldTypes = (page && page.ldTypes) || [];
  const title = [page && page.metaTitle, page && page.title, page && (page.h1 || [])[0]]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  const ogType = String((page && page.ogType) || "").toLowerCase();
  const has = (type) => ldTypes.some((t) => String(t).toLowerCase() === type.toLowerCase());

  /* ---------- 1. Saved rules ---------- */
  const rule = matchRule(profile, url, pathname);
  if (rule) {
    const city = rule.type === "location" ? findCity(profile, [pathname, title]) : null;
    return {
      type: rule.type,
      label: TYPE_LABEL[rule.type] || rule.type,
      confidence: 100,
      source: "rule",
      city,
      signals: [{ type: rule.type, points: 100, label: `Saved rule: ${rule.label || rule.value}` }],
    };
  }

  /* ---------- 2. Page declarations ---------- */
  if (has("Product")) add("product", 50, "Page already declares Product schema");
  if (has("Recipe")) add("recipe", 50, "Page already declares Recipe schema");
  if (has("Service")) add("service", 40, "Page already declares Service schema");
  if (has("LocalBusiness") || has("Organization")) {
    if (segments.length === 0) add("homepage", 25, "Page declares LocalBusiness/Organization");
    else add("location", 12, "Page declares LocalBusiness/Organization");
  }
  if (ogType === "product" || ogType === "product.item") add("product", 35, "OG type is product");
  if (ogType === "article") add("recipe", 5, "OG type is article");
  if (ogType === "website" && segments.length === 0) add("homepage", 10, "OG type is website");

  if (page && page.price) add("product", 20, "Page exposes a product price");
  if (page && page.availability) add("product", 8, "Page exposes availability");
  if (page && page.recipe && page.recipe.ingredients && page.recipe.ingredients.length) {
    add("recipe", 30, "Page lists recipe ingredients");
  }

  /* ---------- 3. URL structure ---------- */
  if (pathname === "/" || pathname === "" || segments.length === 0) {
    add("homepage", 60, "URL is the site root");
  }

  const productHint = /\/(product|products|shop|store|item|p)\//i.test(pathname) || /^\/products?\//i.test(pathname);
  if (productHint) add("product", 30, "URL contains a product path");
  if (/\/collections?\//i.test(pathname)) add("product", 22, "URL is a collection/product path");

  if (/\/(recipe|recipes)\//i.test(pathname) || /^\/recipes?\//i.test(pathname)) add("recipe", 32, "URL contains a recipe path");
  if (/\/(blog|article|articles|post|journal)\//i.test(pathname)) add("recipe", 10, "URL is a blog/article path");

  if (/\/(areas?-we-serve|areas?|locations?|service-area|near)\//i.test(pathname)) add("location", 22, "URL is a location hub");
  if (/\/(services?|what-we-do|solutions)\//i.test(pathname)) add("service", 24, "URL contains a service path");

  if (segments.length === 1 && !productHint) {
    add("service", 26, "Single top-level path segment");
  }
  if (segments.length >= 2) add("location", 12, "Two or more path segments");

  /* ---------- 4. Wording ---------- */
  const city = findCity(profile, [pathname, title, last]);
  if (city) {
    add("location", 55, `URL or title names the city “${city.city || city.name}”`);
  }
  const service = serviceForPath(profile, pathname);
  if (service) add("service", 34, `Path matches the service “${service.name}”`);

  if (/\b(recipe|ingredients|how to make|instructions)\b/i.test(title)) add("recipe", 8, "Title reads like a recipe");
  if (/\b(buy|add to cart|in stock|sku|price)\b/i.test(title)) add("product", 6, "Title reads like a product");
  if (
    /\b(services?|company|contractor|installation|installing|repair|repairs|maintenance|consulting|agency|solutions|specialists?|cleaning|remodeling|plumbing|hvac|heating|air conditioning|roofing|landscaping|legal|accounting|marketing)\b/i.test(
      title
    )
  ) {
    add("service", 18, "Title reads like a service");
  }

  /* ---------- Decide ---------- */
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  let [winner, topScore] = ranked[0];

  if (!topScore) {
    winner = pathname === "/" ? "homepage" : segments.length <= 1 ? "service" : "location";
    signals.push({ type: winner, points: 0, label: "No strong signals — best guess from URL depth" });
    return {
      type: winner,
      label: TYPE_LABEL[winner],
      confidence: 35,
      source: "fallback",
      city,
      signals: signals.filter((s) => s.type === winner),
    };
  }

  // If a city matched, location wins outright: it is the strongest signal we have.
  if (city && scores.location >= 40) winner = "location";

  const winnerScore = scores[winner] || topScore;
  const runnerUp = ranked.find(([type]) => type !== winner);
  const gap = winnerScore - (runnerUp ? runnerUp[1] : 0);
  const confidence = Math.max(
    40,
    Math.min(98, Math.round(40 + winnerScore * 0.85 + Math.min(gap, 30) * 0.3))
  );

  return {
    type: winner,
    label: TYPE_LABEL[winner],
    confidence,
    source: "heuristic",
    city,
    service,
    host,
    signals: signals.filter((s) => s.type === winner).sort((a, b) => b.points - a.points),
  };
}

export function matchRule(profile, url, pathname) {
  const rules = (profile && profile.patterns) || [];
  const sorted = [...rules].sort((a, b) => (b.priority || 0) - (a.priority || 0));
  for (const rule of sorted) {
    if (!rule || !rule.type || !rule.value) continue;
    let target = "";
    try {
      const parsed = new URL(url);
      target = rule.match === "host" ? parsed.host : rule.match === "full" ? parsed.href : pathname;
    } catch {
      target = pathname;
    }
    const value = String(rule.value);
    let hit = false;
    if (rule.match === "equals") hit = target === value || target === value.replace(/\/$/, "");
    else if (rule.match === "startsWith") hit = target.startsWith(value);
    else if (rule.match === "contains") hit = target.includes(value);
    else if (rule.match === "regex") {
      try {
        hit = new RegExp(value, "i").test(target);
      } catch {
        hit = false;
      }
    }
    if (hit) return rule;
  }
  return null;
}

export function describePath(url) {
  try {
    const parsed = new URL(url);
    return parsed.pathname === "/" ? "site root" : `${parsed.pathname.split("/").filter(Boolean).length} path segment(s)`;
  } catch {
    return "unknown URL";
  }
}

export { TYPE_LABEL };
