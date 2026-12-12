/**
 * Shared helpers for the schema engine.
 * Pure functions only — no chrome.* access here.
 */

export const PO = "http://www.productontology.org/doc/";

export function clone(value) {
  if (value === undefined) return value;
  return JSON.parse(JSON.stringify(value));
}

export function compact(list) {
  return (list || []).filter(
    (v) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && v.length === 0)
  );
}

export function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function titleCase(value) {
  return String(value || "")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

/** "example.com" or "https://example.com/" -> "https://example.com" */
export function originOf(domain) {
  const value = String(domain || "").trim();
  if (!value) return "";
  const withProtocol = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  try {
    return new URL(withProtocol).origin;
  } catch {
    return withProtocol.replace(/\/+$/, "");
  }
}

export function hostOf(domain) {
  const origin = originOf(domain);
  try {
    return new URL(origin).host;
  } catch {
    return String(domain || "");
  }
}

export function absolute(url, base) {
  if (!url) return "";
  try {
    return new URL(url, base || "https://example.com").href;
  } catch {
    return url;
  }
}

export function withoutTrailingSlash(url) {
  return String(url || "").replace(/\/+$/, "");
}

export function joinPath(origin, path) {
  const base = withoutTrailingSlash(origin);
  if (!path) return `${base}/`;
  if (/^https?:\/\//i.test(path)) return path;
  return `${base}/${String(path).replace(/^\/+/, "")}`;
}

export function toLines(value) {
  if (Array.isArray(value)) {
    return value.map((v) => String(v).trim()).filter(Boolean);
  }
  return String(value || "")
    .split(/\r?\n/)
    .map((v) => v.trim())
    .filter(Boolean);
}

export function toList(value) {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  return String(value || "")
    .split(/\r?\n|,/)
    .map((v) => v.trim())
    .filter(Boolean);
}

export function escapeHtml(value) {
  return String(value === undefined || value === null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function debounce(fn, wait = 180) {
  let timer = null;
  return function debounced(...args) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), wait);
  };
}

export function insertAfter(object, afterKey, key, value) {
  const next = {};
  let inserted = false;
  Object.keys(object).forEach((k) => {
    next[k] = object[k];
    if (k === afterKey) {
      next[key] = value;
      inserted = true;
    }
  });
  if (!inserted) next[key] = value;
  return next;
}

export function insertBefore(object, beforeKey, key, value) {
  const next = {};
  let inserted = false;
  Object.keys(object).forEach((k) => {
    if (k === beforeKey && !inserted) {
      next[key] = value;
      inserted = true;
    }
    next[k] = object[k];
  });
  if (!inserted) next[key] = value;
  return next;
}

export function deepMerge(base, override) {
  if (Array.isArray(base)) return Array.isArray(override) ? override : base;
  if (base && typeof base === "object") {
    const output = { ...base };
    if (override && typeof override === "object") {
      Object.keys(override).forEach((key) => {
        if (key in base) output[key] = deepMerge(base[key], override[key]);
        else output[key] = override[key];
      });
    }
    return output;
  }
  return override === undefined ? base : override;
}

export function getPath(object, path) {
  return String(path)
    .split(".")
    .reduce((acc, key) => (acc === undefined || acc === null ? acc : acc[key]), object);
}

export function setPath(object, path, value) {
  const parts = String(path).split(".");
  const last = parts.pop();
  const target = parts.reduce((acc, key) => {
    if (acc[key] === undefined || acc[key] === null) acc[key] = {};
    return acc[key];
  }, object);
  target[last] = value;
  return object;
}

export function unique(list) {
  return [...new Set((list || []).filter(Boolean))];
}

export function isoDuration(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (/^P/i.test(raw)) return raw.toUpperCase();
  const minutes = Number(raw);
  if (!Number.isFinite(minutes) || minutes <= 0) return "";
  const hours = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  if (hours && mins) return `PT${hours}H${mins}M`;
  if (hours) return `PT${hours}H`;
  return `PT${mins}M`;
}

export function isIsoDuration(value) {
  return /^P(?!$)(\d+Y)?(\d+M)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+S)?)?$/.test(String(value || ""));
}

export function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

export function addDaysDate(days) {
  const date = new Date();
  date.setDate(date.getDate() + Number(days || 0));
  return date.toISOString().slice(0, 10);
}

/** Minimal, dependency-free JSON syntax highlighting. */
export function highlightJson(json) {
  const escaped = escapeHtml(json);
  return escaped
    .replace(/(&quot;(?:\\.|[^&]|&(?!quot;))*?&quot;)(\s*:)/g, '<span class="tok-key">$1</span>$2')
    .replace(/:\s*(&quot;(?:\\.|[^&]|&(?!quot;))*?&quot;)/g, ': <span class="tok-str">$1</span>')
    .replace(/\b(true|false|null)\b/g, '<span class="tok-bool">$1</span>')
    .replace(/(:\s*)(-?\d+(?:\.\d+)?)/g, '$1<span class="tok-num">$2</span>');
}

export function plural(count, singular, pluralForm) {
  return `${count} ${count === 1 ? singular : pluralForm || `${singular}s`}`;
}
