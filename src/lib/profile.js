/**
 * Business profile model: defaults, normalisation, entity helpers and
 * import from an existing JSON-LD block found on the page.
 */
import { PO, clone, compact, deepMerge, originOf, slugify, unique } from "./util.js";

export const SCHEMA_TYPES = [
  { id: "homepage", label: "Homepage", hint: "LocalBusiness + WebSite" },
  { id: "service", label: "Service", hint: "Service + provider" },
  { id: "location", label: "Location", hint: "LocalBusiness, city-scoped" },
  { id: "recipe", label: "Recipe", hint: "Recipe + HowToStep" },
  { id: "product", label: "Product", hint: "Product + Offer" },
];

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function newProfile(domain) {
  const host = String(domain || "").replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  return {
    id: host || "new-site",
    domain: host || "",
    label: host ? host.replace(/^www\./, "") : "New site",
    updatedAt: "",
    business: {
      type: "LocalBusiness",
      name: "",
      legalName: "",
      description: "",
      slogan: "",
      phone: "",
      email: "",
      priceRange: "",
      logo: "",
      image: "",
      address: { street: "", city: "", region: "", postal: "", country: "US" },
      geo: { lat: "", lng: "" },
      hasMap: "",
      kgmid: "",
      mapsCid: "",
      hours: [],
      foundingDate: "",
      knowsLanguage: "en-US",
      currenciesAccepted: "",
      paymentAccepted: "",
      founders: [],
      sameAs: [],
      award: "",
      credential: { name: "", category: "certification", url: "", recognizedBy: { name: "", url: "" } },
      rating: { enabled: false, ratingValue: "", reviewCount: "", bestRating: 5 },
      serviceArea: { postalCodes: [], cities: [] },
      offerCatalog: [],
      parentOrganization: { name: "", url: "", wikipedia: "" },
      alternateNames: [],
    },
    topics: { about: [], mentions: [] },
    topicRules: [],
    services: [],
    pages: {
      homePath: "/",
      areasPath: "/areas-we-serve/",
      areasLabel: "Areas We Serve",
      productsPath: "/collections/all",
      productsLabel: "Products",
      locationStripWords: [],
      searchUrl: "",
      termsUrl: "",
    },
    commerce: {
      currency: "USD",
      condition: "NewCondition",
      priceValidDays: 10,
      shipping: { min: "", max: "", currency: "", description: "", country: "" },
      handlingDays: 0,
      transitDays: [0, 3],
      returns: { method: "ReturnInStore", days: 30, country: "" },
    },
    recipe: {
      inLanguage: "en-US",
      defaultServings: 4,
      categoryRules: [],
      cuisineRules: [],
    },
    patterns: [],
  };
}

export function normaliseProfile(raw, domain) {
  const base = newProfile(domain || (raw && raw.domain) || "");
  if (!raw || typeof raw !== "object") return base;
  const merged = deepMerge(base, raw);
  merged.id = merged.id || (domain || "").replace(/^www\./, "");
  merged.domain = domain || merged.domain || "";
  if (!merged.label) merged.label = merged.domain;
  return merged;
}

/* ------------------------------------------------------------------ */
/* Entity helpers                                                      */
/* ------------------------------------------------------------------ */

export function wikiUrl(topic) {
  const value = String((topic && topic.wikipedia) || "").trim();
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) return value;
  return `https://en.wikipedia.org/wiki/${value}`;
}

export function wikidataUrl(topic) {
  const value = String((topic && topic.wikidata) || "").trim();
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) return value;
  return `https://www.wikidata.org/wiki/${value}`;
}

export function mapsUrl(city) {
  const explicit = String((city && city.maps) || "").trim();
  if (explicit) return explicit;
  if (!city || !city.name) return "";
  const region = city.region ? `, ${city.region}` : "";
  const country = city.country ? `, ${city.country}` : ", USA";
  return `https://www.google.com/maps/place/${encodeURIComponent(`${city.name}${region}${country}`)}`;
}

export function topicSameAs(topic) {
  return compact([wikiUrl(topic), wikidataUrl(topic)]);
}

export function thingNode(topic, extraSameAs) {
  const sameAs = compact([...(topicSameAs(topic) || []), ...(extraSameAs || [])]);
  const node = { "@type": "Thing", name: topic.name };
  if (sameAs.length === 1) node.sameAs = sameAs[0];
  if (sameAs.length > 1) node.sameAs = sameAs;
  return node;
}

export function topicNodes(topics) {
  return (topics || []).filter((t) => t && t.name).map((t) => thingNode(t));
}

export function topicTypes(topics) {
  return compact(
    (topics || [])
      .filter((t) => t && (t.po || t.wikipedia))
      .map((t) => PO + String(t.po || t.wikipedia).replace(/^https?:\/\/en\.wikipedia\.org\/wiki\//, ""))
  );
}

/** City/topic entries always carry the geo and external references the docs use. */
export function cityNodes(cities) {
  return (cities || []).filter((c) => c && c.name).map((city) => {
    const node = {
      "@type": city.type || "City",
      name: city.name,
      sameAs: compact([wikiUrl(city), wikidataUrl(city)]),
      hasMap: mapsUrl(city) || undefined,
    };
    if (city.region && city.type !== "State") {
      node.address = {
        "@type": "PostalAddress",
        addressLocality: city.city || city.name,
        addressRegion: city.region,
        addressCountry: city.country || "US",
      };
    }
    if (city.lat && city.lng) {
      node.geo = {
        "@type": "GeoCoordinates",
        latitude: Number(city.lat),
        longitude: Number(city.lng),
      };
    }
    return node;
  });
}

/* ------------------------------------------------------------------ */
/* Topic rules — the "if title contains X add entity Y" pattern         */
/* ------------------------------------------------------------------ */

export function applyTopicRules(profile, title, scope) {
  const about = [];
  const types = [];
  const text = String(title || "").toLowerCase();
  (profile.topicRules || []).forEach((rule) => {
    if (!rule || !rule.name) return;
    if (rule.scope && rule.scope !== "all" && rule.scope !== scope) return;
    const matches = (rule.match || []).some((word) => word && text.includes(String(word).toLowerCase()));
    if (!matches) return;
    if ((rule.kind || "about") === "about") {
      about.push({ name: rule.name, wikipedia: rule.wikipedia, wikidata: rule.wikidata, po: rule.po });
    }
    if (rule.po || rule.wikipedia) types.push(PO + String(rule.po || rule.wikipedia));
  });
  return { about, types };
}

/* ------------------------------------------------------------------ */
/* Import from live JSON-LD                                            */
/* ------------------------------------------------------------------ */

export function flattenJsonLd(blocks) {
  const flat = [];
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    flat.push(node);
    Object.keys(node).forEach((key) => {
      if (key.startsWith("@")) return;
      walk(node[key]);
    });
  };
  (blocks || []).forEach(walk);
  return flat;
}

export function typeOfNode(node) {
  const t = node && node["@type"];
  if (!t) return "";
  return Array.isArray(t) ? t[0] : t;
}

function asName(value) {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return asName(value[0]);
  return value.name || "";
}

function asUrl(value) {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return asUrl(value[0]);
  return value.url || value.contentUrl || value["@id"] || "";
}

function asHours(list) {
  const rows = Array.isArray(list) ? list : [list];
  return rows
    .filter(Boolean)
    .map((row) => ({
      days: Array.isArray(row.dayOfWeek) ? row.dayOfWeek.map(String) : [String(row.dayOfWeek || "")].filter(Boolean),
      opens: String(row.opens || "").slice(0, 5),
      closes: String(row.closes || "").slice(0, 5),
    }))
    .filter((row) => row.days.length);
}

function topicFromNode(topic) {
  const urls = Array.isArray(topic.sameAs) ? topic.sameAs : [topic.sameAs || ""];
  const wiki = urls.find((url) => String(url).includes("wikipedia.org"));
  const wikidata = urls.find((url) => String(url).includes("wikidata.org"));
  return {
    name: asName(topic.name),
    wikipedia: wiki ? String(wiki).replace("https://en.wikipedia.org/wiki/", "") : "",
    wikidata: wikidata ? String(wikidata).replace("https://www.wikidata.org/wiki/", "") : "",
    po: "",
  };
}

/**
 * Reads an existing LocalBusiness / Organization block and returns a patch
 * for the profile. Only fills fields that are actually present.
 */
export function importProfileFromJsonLd(blocks, appUrl) {
  const flat = flattenJsonLd(blocks);
  const find = (types) => flat.find((n) => types.includes(typeOfNode(n)));
  const business =
    find(["LocalBusiness", "ProfessionalService", "HomeAndConstructionBusiness", "Store", "Restaurant", "Organization", "Corporation"]) ||
    null;
  const website = find(["WebSite"]) || null;
  const patch = { business: {}, topics: {} };

  if (business) {
    const b = business;
    patch.business.name = asName(b.name) || "";
    patch.business.legalName = asName(b.legalName) || "";
    patch.business.description = typeof b.description === "string" ? b.description : "";
    patch.business.slogan = typeof b.slogan === "string" ? b.slogan : "";
    patch.business.phone = String(b.telephone || "");
    patch.business.email = String(b.email || "");
    patch.business.priceRange = String(b.priceRange || "");
    patch.business.logo = asUrl(b.logo);
    patch.business.image = asUrl(b.image);
    if (b.address && typeof b.address === "object") {
      patch.business.address = {
        street: b.address.streetAddress || "",
        city: b.address.addressLocality || "",
        region: b.address.addressRegion || "",
        postal: String(b.address.postalCode || ""),
        country: b.address.addressCountry || "",
      };
    }
    if (b.geo) {
      patch.business.geo = { lat: String(b.geo.latitude || ""), lng: String(b.geo.longitude || "") };
    }
    patch.business.hasMap = asUrl(b.hasMap);
    const identifierValues = [];
    const identifiers = Array.isArray(b.identifier) ? b.identifier : [b.identifier];
    identifiers.filter(Boolean).forEach((identifier) => {
      if (typeof identifier === "string") {
        identifierValues.push(identifier);
        return;
      }
      const values = Array.isArray(identifier.value) ? identifier.value : [identifier.value];
      values.filter(Boolean).forEach((value) => {
        identifierValues.push(typeof value === "string" ? value : value.value || "");
      });
    });
    const kg = identifierValues.find((value) => String(value).includes("kgmid"));
    if (kg) patch.business.kgmid = String(kg).replace(/^.*kgmid=/, "");
    const cid = identifierValues.find((value) => String(value).includes("cid="));
    if (cid) patch.business.mapsCid = String(cid);
    if (Array.isArray(b.sameAs)) patch.business.sameAs = b.sameAs.map(String);
    else if (typeof b.sameAs === "string") patch.business.sameAs = [b.sameAs];
    patch.business.foundingDate = String(b.foundingDate || "");
    patch.business.knowsLanguage = String(b.knowsLanguage || "");
    patch.business.currenciesAccepted = String(b.currenciesAccepted || "");
    patch.business.paymentAccepted = String(b.paymentAccepted || "");
    if (b.openingHoursSpecification) patch.business.hours = asHours(b.openingHoursSpecification);
    if (b.founder) {
      const founders = Array.isArray(b.founder) ? b.founder : [b.founder];
      patch.business.founders = founders.filter(Boolean).map((f) => ({
        name: asName(f.name),
        jobTitle: String(f.jobTitle || ""),
        sameAs: Array.isArray(f.sameAs) ? f.sameAs.map(String) : [],
      }));
    }
    if (b.aggregateRating) {
      patch.business.rating = {
        enabled: true,
        ratingValue: String(b.aggregateRating.ratingValue || ""),
        reviewCount: String(b.aggregateRating.reviewCount || ""),
        bestRating: b.aggregateRating.bestRating || 5,
      };
    }
    if (b.areaServed) {
      const areas = Array.isArray(b.areaServed) ? b.areaServed : [b.areaServed];
      const cities = [];
      const postalCodes = [];
      areas.forEach((area) => {
        if (!area || typeof area !== "object") return;
        if (area.geo && area.geo.postalCode) {
          postalCodes.push(...area.geo.postalCode.map(String));
        }
        const places = area.containsPlace ? (Array.isArray(area.containsPlace) ? area.containsPlace : [area.containsPlace]) : [];
        places.forEach((place) => {
          if (!place || !place.name) return;
          const urls = Array.isArray(place.url) ? place.url : [place.url || ""];
          const wiki = urls.find((u) => String(u).includes("wikipedia.org"));
          const wikiData = urls.find((u) => String(u).includes("wikidata.org"));
          const maps = urls.find((u) => String(u).includes("google.com/maps"));
          cities.push({
            name: String(place.name).replace(/,?\s*(NC|CA|USA|US)$/i, ""),
            city: String(place.name).replace(/,?\s*(NC|CA|USA|US)$/i, ""),
            region: (place.address && place.address.addressRegion) || "",
            type: typeOfNode(place) || "City",
            wikipedia: wiki ? String(wiki).replace("https://en.wikipedia.org/wiki/", "") : "",
            wikidata: wikiData ? String(wikiData).replace("https://www.wikidata.org/wiki/", "") : "",
            maps: maps ? String(maps) : "",
            lat: place.geo ? String(place.geo.latitude || "") : "",
            lng: place.geo ? String(place.geo.longitude || "") : "",
          });
        });
      });
      if (cities.length) patch.business.serviceArea = { postalCodes: [...new Set(postalCodes)], cities };
    }
    if (b.hasOfferCatalog && Array.isArray(b.hasOfferCatalog.itemListElement)) {
      patch.business.offerCatalog = b.hasOfferCatalog.itemListElement.map((item) => ({
        name: asName(item.name),
        description: typeof item.description === "string" ? item.description : "",
        url: asUrl(item.url),
      }));
    }
  }

  if (website) {
    const about = website.about ? (Array.isArray(website.about) ? website.about : [website.about]) : [];
    const mentions = website.mentions ? (Array.isArray(website.mentions) ? website.mentions : [website.mentions]) : [];
    if (about.length && about[0] && about[0].name) patch.topics.about = about.map(topicFromNode);
    if (mentions.length && mentions[0] && mentions[0].name) patch.topics.mentions = mentions.map(topicFromNode);
    if (website.name) patch.siteName = String(website.name);
  }

  // A LocalBusiness that already lists what it does gives us the entity graph
  // even when the site never published a WebSite node.
  if (business && (!patch.topics.about || !patch.topics.about.length)) {
    const declared = []
      .concat(business.about || [])
      .concat(business.knowsAbout || [])
      .filter(Boolean);
    const topics = declared
      .map((node) => (typeof node === "string" ? { name: node } : node && node.name ? node : null))
      .filter(Boolean)
      .map(topicFromNode);
    if (topics.length) patch.topics.about = topics;
  }

  // Existing Recipe / Product blocks tell us what kind of site this is.
  const hasProduct = flat.some((n) => typeOfNode(n) === "Product");
  const hasRecipe = flat.some((n) => typeOfNode(n) === "Recipe");
  if (hasProduct) patch.kindHint = "ecommerce";
  else if (hasRecipe) patch.kindHint = "recipe";
  else if (business) patch.kindHint = "local";

  if (appUrl) patch.domain = new URL(appUrl).host;
  return patch;
}

function isFilled(value) {
  if (value === "" || value === null || value === undefined) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.values(value).some(isFilled);
  return true;
}

/**
 * Merge a patch into the profile.
 * `onlyEmpty` fills gaps without ever overwriting what the user already typed —
 * this is what the automatic page import uses on every scan.
 */
export function mergeProfilePatch(profile, patch, options = {}) {
  const onlyEmpty = Boolean(options.onlyEmpty);
  const merged = clone(profile);
  if (patch.business) {
    Object.keys(patch.business).forEach((key) => {
      const value = patch.business[key];
      if (!isFilled(value)) return;
      const current = merged.business[key];
      if (onlyEmpty && isFilled(current)) {
        if (
          current &&
          typeof current === "object" &&
          !Array.isArray(current) &&
          value &&
          typeof value === "object" &&
          !Array.isArray(value)
        ) {
          merged.business[key] = deepMerge(current, fillEmpty(value, current));
        }
        return;
      }
      merged.business[key] = deepMerge(current, value);
    });
  }
  if (patch.topics) {
    if (patch.topics.about && patch.topics.about.length && !(onlyEmpty && merged.topics.about.length)) {
      merged.topics.about = patch.topics.about;
    }
    if (patch.topics.mentions && patch.topics.mentions.length && !(onlyEmpty && merged.topics.mentions.length)) {
      merged.topics.mentions = patch.topics.mentions;
    }
  }
  if (patch.kindHint) merged.kindHint = patch.kindHint;
  if (patch.siteName && !merged.business.slogan) merged.business.slogan = patch.siteName;
  merged.domain = merged.domain || (patch.domain || "");
  return merged;
}

/** Deep-copy only the keys of `value` that are empty in `current`. */
function fillEmpty(value, current) {
  const output = {};
  Object.keys(value).forEach((key) => {
    const candidate = value[key];
    const existing = current ? current[key] : undefined;
    if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
      if (existing && typeof existing === "object" && !Array.isArray(existing)) {
        output[key] = fillEmpty(candidate, existing);
      } else if (!isFilled(existing)) {
        output[key] = candidate;
      }
      return;
    }
    if (!isFilled(existing)) output[key] = candidate;
  });
  return output;
}

/* ------------------------------------------------------------------ */
/* Automatic profile fill from the scanned page                        */
/* ------------------------------------------------------------------ */

function cleanPhone(value) {
  return String(value || "")
    .replace(/^tel:/i, "")
    .replace(/[^\d+().\-\s]/g, "")
    .trim();
}

/**
 * Everything we can learn about the business from one page: structured data
 * first, then the contact details and social profiles the page actually links.
 */
export function profilePatchFromPage(page) {
  const p = page || {};
  const patch = importProfileFromJsonLd(p.ldBlocks || [], p.url || "");
  patch.business = patch.business || {};

  const business = patch.business;
  const phone = cleanPhone((p.tel || [])[0]);
  if (!business.phone && phone) business.phone = phone;

  const email = String((p.emails || [])[0] || "").replace(/^mailto:/i, "").split("?")[0];
  if (!business.email && email) business.email = email;

  if (!business.logo && p.logo) business.logo = p.logo;
  if (!business.image && p.ogImage) business.image = p.ogImage;
  if (!business.name && p.siteName) business.name = p.siteName;
  if (!business.description && p.description) business.description = p.description;

  const social = (p.social || []).filter(Boolean);
  if (social.length) business.sameAs = unique([...(business.sameAs || []), ...social]);

  return patch;
}

/* ------------------------------------------------------------------ */
/* Location helpers                                                    */
/* ------------------------------------------------------------------ */

export function findCity(profile, hints) {
  const cities = (profile.business.serviceArea && profile.business.serviceArea.cities) || [];
  if (!cities.length) return null;
  const text = Array.isArray(hints) ? hints.filter(Boolean).join(" ").toLowerCase() : String(hints || "").toLowerCase();
  if (!text) return null;
  let match = null;
  cities.forEach((city) => {
    const name = String(city.name || city.city || "").toLowerCase();
    if (name && new RegExp(`(^|[^a-z])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z]|$)`).test(text)) {
      if (!match || name.length > match.name.length) match = city;
    }
  });
  return match;
}

export function serviceForPath(profile, pathname) {
  const services = profile.services || [];
  if (!services.length) return null;
  const path = String(pathname || "").toLowerCase();
  const segments = path.split("/").filter(Boolean);
  return (
    services.find((service) => {
      const slug = slugify(service.slug || service.name);
      return slug && (path.includes(`/${slug}`) || segments[0] === slug);
    }) || null
  );
}

export function deriveLocationName(profile, ctx) {
  const city = ctx.cityKey ? ((profile.business.serviceArea.cities || []).find((c) => (c.name || c.city) === ctx.cityKey) || null) : null;
  if (city) {
    return {
      name: city.city || city.name,
      label: `${city.city || city.name}${city.region ? `, ${city.region}` : ""}`,
      region: city.region || profile.business.address.region || "",
      geo: city.lat && city.lng ? { lat: city.lat, lng: city.lng } : null,
      source: "profile",
    };
  }
  const raw = String(ctx.locationName || "").trim();
  if (!raw) return { name: "", label: "", region: profile.business.address.region || "", geo: null, source: "none" };
  return {
    name: raw.replace(/,?\s*[A-Z]{2}$/, ""),
    label: raw,
    region: profile.business.address.region || "",
    geo: null,
    source: "manual",
  };
}

export function originOfProfile(profile) {
  return originOf(profile.domain);
}
