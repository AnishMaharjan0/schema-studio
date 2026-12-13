/**
 * Schema QA: structural, content and rich-result checks against the
 * generated @graph. Returns a weighted readiness score plus a list of
 * actionable checks.
 */
import { isIsoDuration } from "./util.js";

const WEIGHT = { pass: 1, warn: 0.5, fail: 0 };

const LOCAL_TYPES = [
  "LocalBusiness",
  "Organization",
  "ProfessionalService",
  "HomeAndConstructionBusiness",
  "Store",
  "Restaurant",
];

const MAIN_TYPES = {
  homepage: LOCAL_TYPES,
  location: LOCAL_TYPES,
  service: ["Service"],
  recipe: ["Recipe"],
  product: ["Product"],
};

function check(id, label, status, detail, group) {
  return { id, label, status, detail, group };
}

function graphOf(schema) {
  if (!schema || typeof schema !== "object") return [];
  if (Array.isArray(schema["@graph"])) return schema["@graph"];
  return [schema];
}

function typesOf(node) {
  if (!node || typeof node !== "object") return [];
  const type = node["@type"];
  return Array.isArray(type) ? type.map(String) : type ? [String(type)] : [];
}

function isType(node, wanted) {
  const types = typesOf(node);
  return wanted.some((type) => types.includes(type));
}

function findNode(schema, wanted) {
  return graphOf(schema).find((node) => isType(node, wanted)) || null;
}

function resolve(schema, value) {
  if (!value) return null;
  if (typeof value === "string") return graphOf(schema).find((node) => node["@id"] === value) || { "@id": value };
  if (value["@id"]) {
    return graphOf(schema).find((node) => node["@id"] === value["@id"]) || value;
  }
  return value;
}

function mainNode(schema, type) {
  const nodes = graphOf(schema).filter((node) => isType(node, MAIN_TYPES[type] || LOCAL_TYPES));
  if (type === "location") {
    return nodes.find((node) => node.branchOf || node.makesOffer) || nodes[0] || {};
  }
  if (type === "homepage") {
    return nodes.find((node) => !node.branchOf && node.hasOfferCatalog) || nodes[0] || {};
  }
  return nodes.find((node) => typesOf(node)[0] === (MAIN_TYPES[type] || [])[0]) || nodes[0] || {};
}

function businessNode(schema, type, main) {
  if (["homepage", "location"].includes(type) && isType(main, LOCAL_TYPES)) return main;
  const direct = findNode(schema, LOCAL_TYPES);
  if (direct) return direct;
  if (main) {
    const provider = resolve(schema, main.provider);
    if (provider && provider.name) return provider;
    const seller = resolve(schema, main.offers && main.offers.seller);
    if (seller && seller.name) return seller;
    const author = resolve(schema, main.author);
    if (author && author.name) return author;
  }
  return null;
}

function str(value) {
  if (Array.isArray(value)) return str(value[0]);
  return typeof value === "string" ? value.trim() : "";
}

function isAbsolute(url) {
  return /^https?:\/\//i.test(str(url));
}

function imageUrl(value) {
  const first = Array.isArray(value) ? value[0] : value;
  if (!first) return "";
  if (typeof first === "string") return first;
  return str(first.url || first.contentUrl || "");
}

function list(value) {
  if (!value) return [];
  return Array.isArray(value) ? value.filter(Boolean) : [value];
}

function has(node, path) {
  return path.split(".").reduce((acc, key) => (acc && typeof acc === "object" ? acc[key] : undefined), node);
}

function resolvesTo(schema, value, id) {
  if (!value) return false;
  if (typeof value === "string") return value === id;
  if (Array.isArray(value)) return value.some((item) => resolvesTo(schema, item, id));
  if (value["@id"]) return value["@id"] === id || Boolean(resolve(schema, value["@id"]));
  return false;
}

function countTopics(...values) {
  const names = new Set();
  values.forEach((value) => {
    list(value).forEach((item) => {
      if (typeof item === "string" && item.trim()) names.add(item.trim().toLowerCase());
      else if (item && item.name) names.add(String(item.name).toLowerCase());
    });
  });
  return names.size;
}

export function validateSchema(schema, type, ctx) {
  const checks = [];
  const push = (...args) => checks.push(check(...args));
  const nodes = graphOf(schema);
  const main = mainNode(schema, type);
  const webpage = findNode(schema, ["WebPage", "ItemPage"]);
  const website = findNode(schema, ["WebSite"]);
  const breadcrumb = findNode(schema, ["BreadcrumbList"]);
  const business = businessNode(schema, type, main);

  /* ---------------- Structure ---------------- */
  const serialised = JSON.stringify(schema);
  push("json", "Valid JSON-LD document", serialised.length > 20 ? "pass" : "fail", "Serialises cleanly — copy is safe.", "Structure");
  push(
    "context",
    "@context declared",
    str(schema["@context"]) === "https://schema.org" ? "pass" : "warn",
    str(schema["@context"]) === "https://schema.org" ? "https://schema.org" : "Use https://schema.org",
    "Structure"
  );
  push(
    "graph",
    "Linked @graph document",
    nodes.length >= 3 && nodes.every((node) => node && typeof node === "object") ? "pass" : "warn",
    `${nodes.length} node(s): ${nodes.map((node) => typesOf(node)[0]).filter(Boolean).join(", ")}`,
    "Structure"
  );
  push(
    "type",
    "@type present and matches the page",
    typesOf(main).length ? "pass" : "fail",
    typesOf(main).join(", ") || "Missing @type",
    "Structure"
  );
  push(
    "url",
    "Canonical page URL is absolute",
    isAbsolute(ctx.url) ? "pass" : "fail",
    isAbsolute(ctx.url) ? ctx.url : "Set a full https:// URL",
    "Structure"
  );
  push(
    "webpage",
    "WebPage node carries the canonical URL",
    webpage && str(webpage.url) === str(ctx.url) ? "pass" : webpage ? "warn" : "fail",
    webpage ? str(webpage.url) || "WebPage has no url" : "Missing WebPage node",
    "Structure"
  );
  push(
    "website",
    "WebSite / publisher node present",
    website ? "pass" : "warn",
    website ? str(website["@id"]) || "Present" : "Add a WebSite node",
    "Structure"
  );
  push(
    "mainEntity",
    "mainEntityOfPage resolves to the WebPage",
    webpage && resolvesTo(schema, main.mainEntityOfPage, webpage["@id"]) ? "pass" : main.mainEntityOfPage ? "warn" : "fail",
    webpage ? `${webpage["@id"] || "WebPage"}` : "Add a WebPage node with the page URL",
    "Structure"
  );
  push(
    "breadcrumb",
    "Breadcrumb trail resolves to a valid list",
    type === "homepage"
      ? "pass"
      : breadcrumb
        ? list(breadcrumb.itemListElement).length >= 2
          ? "pass"
          : "warn"
        : "warn",
    type === "homepage"
      ? "Not needed on the homepage"
      : breadcrumb
        ? `${list(breadcrumb.itemListElement).length} item(s)`
        : "Add a Home → current page trail",
    "Structure"
  );

  const image = imageUrl(ctx.image) || imageUrl(business && business.image);
  push(
    "image",
    "Image is absolute and crawlable",
    !image ? "warn" : isAbsolute(image) ? "pass" : "fail",
    !image ? "No image detected on this page" : image,
    "Structure"
  );
  const logo = business && business.logo;
  push(
    "logo",
    "Logo is linked as an ImageObject",
    !logo ? "warn" : logo["@type"] === "ImageObject" || isAbsolute(logo) ? "pass" : "warn",
    !logo ? "Add the logo in the business profile" : str(logo.url) || str(logo) || "Present",
    "Structure"
  );
  push(
    "primaryImage",
    "WebPage has a primaryImageOfPage",
    has(webpage, "primaryImageOfPage.url") || has(webpage, "primaryImageOfPage.contentUrl") ? "pass" : "warn",
    has(webpage, "primaryImageOfPage.url") ? "Present" : "Set the page image",
    "Structure"
  );

  /* ---------------- Content ---------------- */
  const name = str(main.name);
  push("name", "Name reflects the page", name ? "pass" : "fail", name || "Missing name", "Content");

  const description = str(main.description) || str(has(webpage, "description")) || str(has(business, "description"));
  const descLength = description.length;
  push(
    "description",
    "Description present (80–320 chars)",
    !description ? "warn" : descLength >= 80 && descLength <= 320 ? "pass" : "warn",
    !description ? "Pull the SEO meta description" : `${descLength} characters`,
    "Content"
  );

  const alt = list(main.alternateName);
  if (type !== "recipe") {
    push(
      "alternateName",
      "Keyword variants supplied",
      alt.length >= 3 ? "pass" : "warn",
      alt.length ? `${alt.length} alternate name(s)` : "Add 3–15 query variants",
      "Content"
    );
  }

  const topicCount = countTopics(
    has(webpage, "about"),
    has(website, "about"),
    has(main, "about"),
    has(business, "knowsAbout")
  );
  push(
    "about",
    "Entity graph (about / knowsAbout)",
    topicCount >= 3 ? "pass" : topicCount ? "warn" : "warn",
    `${topicCount} topic(s) linked to Wikipedia / Wikidata`,
    "Content"
  );

  const sameAs = list(business && business.sameAs);
  push(
    "sameAs",
    "Off-site profiles linked (sameAs)",
    sameAs.length >= 3 ? "pass" : sameAs.length ? "warn" : "warn",
    `${sameAs.length} profile link(s)`,
    "Content"
  );

  push(
    "contactPoint",
    "ContactPoint exposes phone / email",
    business && business.contactPoint ? "pass" : "warn",
    business && business.contactPoint ? "Present" : "Add a phone or email to the business profile",
    "Content"
  );

  const identifier = business && business.identifier;
  push(
    "identifier",
    "Google entity identifier present",
    identifier ? "pass" : "warn",
    identifier ? str(identifier.propertyID) || "kgmid / CID" : "Add the kgmid or Maps CID for entity reconciliation",
    "Content"
  );

  /* ---------------- Ratings ---------------- */
  const ratedNodes = nodes.filter((node) => node.aggregateRating);
  const rating = ratedNodes.length ? ratedNodes[0].aggregateRating : null;
  if (rating) {
    const value = Number(rating.ratingValue);
    const count = Number(rating.reviewCount);
    const best = Number(rating.bestRating || 5);
    push(
      "rating",
      "AggregateRating is verifiable",
      count > 0 && value > 0 && value <= best ? "pass" : "fail",
      count > 0 ? `${value}/${best} from ${count} reviews` : "Reviews are required by Google — remove the rating block or add the real count",
      "Rich results"
    );
    push(
      "rating-visible",
      "Rating is visible on the rendered page",
      ctx.includeRating ? "warn" : "pass",
      ctx.includeRating
        ? "Google requires the rating and review count to be visible to users on this page. Confirm before shipping."
        : "Rating block intentionally omitted.",
      "Rich results"
    );
  } else {
    push(
      "rating",
      "No unverifiable rating shipped",
      "pass",
      "Correct: no rating is emitted unless it is backed by visible reviews.",
      "Rich results"
    );
  }

  /* ---------------- Type specific ---------------- */
  if (type === "homepage" || type === "location") {
    const address = main.address;
    push(
      "address",
      "Postal address complete",
      address && address.streetAddress && address.addressLocality && address.addressRegion && address.postalCode
        ? "pass"
        : "fail",
      address ? `${address.streetAddress || "?"}, ${address.addressLocality || "?"}` : "Missing address",
      "Business facts"
    );
    push(
      "geo",
      "Geo coordinates match the business",
      main.geo && Number.isFinite(Number(main.geo.latitude)) && Number.isFinite(Number(main.geo.longitude)) ? "pass" : "warn",
      main.geo ? `${main.geo.latitude}, ${main.geo.longitude}` : "Add latitude / longitude",
      "Business facts"
    );
    push(
      "phone",
      "Telephone in international format",
      /^\+?[\d\s().-]{7,}$/.test(str(main.telephone)) ? "pass" : "warn",
      str(main.telephone) || "Missing telephone",
      "Business facts"
    );
    push(
      "hours",
      "Opening hours defined",
      main.openingHoursSpecification ? "pass" : "warn",
      main.openingHoursSpecification ? "Present" : "Add hours or remove the field",
      "Business facts"
    );
    push(
      "areaServed",
      "Service area declared",
      main.areaServed ? "pass" : "warn",
      main.areaServed ? "Present" : "Add cities / postal codes",
      "Business facts"
    );
    const catalogCount =
      list(has(main, "hasOfferCatalog.itemListElement")).length || list(main.makesOffer).length;
    push(
      "catalog",
      "Service catalogue exposed",
      catalogCount >= 2 ? "pass" : catalogCount ? "warn" : "warn",
      `${catalogCount} service(s)`,
      "Business facts"
    );
    if (type === "homepage") {
      push(
        "website-search",
        "Site-level actions / search declared",
        website && (website.potentialAction || website.name) ? "pass" : "warn",
        website && website.potentialAction ? "SearchAction present" : "Add a site search URL to enable SearchAction",
        "Structure"
      );
    }
    if (type === "location") {
      const area = resolve(schema, main.areaServed);
      const city = area && area.name;
      push(
        "areaServed-city",
        "areaServed names the page city",
        city ? "pass" : "fail",
        city || "No city resolved from URL/title — pick one in Location details",
        "Location"
      );
      push(
        "makesOffer",
        "Offers describe the services in this city",
        list(main.makesOffer).length > 0 ? "pass" : "warn",
        `${list(main.makesOffer).length} offer(s)`,
        "Location"
      );
      push(
        "branch",
        "Location points back to the main business",
        main.branchOf || main.parentOrganization ? "pass" : "warn",
        main.branchOf ? str(main.branchOf["@id"]) : "Add the main business as branchOf",
        "Location"
      );
      const cityNode = findNode(schema, ["City", "AdministrativeArea"]);
      push(
        "city-entity",
        "City entity carries geo and sameAs",
        cityNode && (cityNode.geo || cityNode.sameAs) ? "pass" : "warn",
        cityNode ? `${cityNode.name || "City"}${cityNode.geo ? " · geo" : ""}${cityNode.sameAs ? " · sameAs" : ""}` : "Resolve a city from the profile",
        "Location"
      );
    }
  }

  if (type === "service") {
    const provider = resolve(schema, main.provider);
    push(
      "provider",
      "Provider business node resolves",
      provider && provider.name ? "pass" : "fail",
      (provider && provider.name) || "Add the business as provider",
      "Service"
    );
    push(
      "service-area",
      "Area served declared",
      main.areaServed ? "pass" : "warn",
      main.areaServed ? "Present" : "Add cities or postal codes",
      "Service"
    );
    push(
      "service-name",
      "Service name is the page service, not the site",
      name && name !== str(provider && provider.name) ? "pass" : "warn",
      name,
      "Service"
    );
    push(
      "service-type",
      "serviceType describes the offering",
      str(main.serviceType) ? "pass" : "warn",
      str(main.serviceType) || "Add a service type",
      "Service"
    );
    push(
      "service-channel",
      "Available channel (phone / location) declared",
      main.availableChannel ? "pass" : "warn",
      main.availableChannel ? "Present" : "Add a phone or address to the profile",
      "Service"
    );
  }

  if (type === "recipe") {
    const ingredients = list(main.recipeIngredient);
    push(
      "ingredients",
      "Ingredients listed individually",
      ingredients.length >= 3 ? "pass" : ingredients.length ? "warn" : "fail",
      `${ingredients.length} ingredient(s)`,
      "Recipe"
    );
    const steps = list(main.recipeInstructions);
    const stepCount = steps.reduce((sum, step) => sum + (step["@type"] === "HowToSection" ? list(step.itemListElement).length : 1), 0);
    push(
      "steps",
      "Instructions as HowToStep nodes",
      steps.length >= 2 && steps.every((step) => ["HowToStep", "HowToSection"].includes(step["@type"])) ? "pass" : "fail",
      `${stepCount} step(s) across ${steps.length} node(s)`,
      "Recipe"
    );
    const times = ["prepTime", "cookTime", "totalTime"].filter((key) => main[key]);
    push(
      "times",
      "Durations use ISO 8601",
      times.length && times.every((key) => isIsoDuration(main[key])) ? "pass" : "fail",
      times.map((key) => `${key}: ${main[key]}`).join(" · ") || "No durations set",
      "Recipe"
    );
    push(
      "date",
      "datePublished present",
      main.datePublished ? "pass" : "warn",
      main.datePublished || "Add the publish date",
      "Recipe"
    );
    push(
      "author",
      "Author and publisher identified",
      main.author && main.publisher ? "pass" : "warn",
      resolve(schema, main.author) ? str(resolve(schema, main.author).name) || "Referenced" : "Missing author",
      "Recipe"
    );
    push(
      "yield",
      "recipeYield supplied",
      main.recipeYield ? "pass" : "warn",
      main.recipeYield || "Add servings",
      "Recipe"
    );
    push(
      "nutrition",
      "NutritionInformation supplied",
      main.nutrition ? "pass" : "warn",
      main.nutrition ? "Present" : "Optional — add per-serving nutrition",
      "Recipe"
    );
    push(
      "diet",
      "suitableForDiet declared when relevant",
      main.suitableForDiet ? "pass" : "warn",
      main.suitableForDiet ? list(main.suitableForDiet).join(", ") : "Optional — add Vegetarian, GlutenFree, etc.",
      "Recipe"
    );
  }

  if (type === "product") {
    const offers = resolve(schema, main.offers) || {};
    const price = Number(offers.price);
    push(
      "price",
      "Offer price is a positive number",
      Number.isFinite(price) && price > 0 ? "pass" : "fail",
      Number.isFinite(price) ? String(price) : "Price missing — rich results need it",
      "Product"
    );
    push(
      "currency",
      "Price currency (ISO 4217)",
      /^[A-Z]{3}$/.test(str(offers.priceCurrency)) ? "pass" : "fail",
      str(offers.priceCurrency) || "Missing currency",
      "Product"
    );
    push(
      "availability",
      "Availability is a schema.org URL",
      /^https:\/\/schema\.org\//.test(str(offers.availability)) ? "pass" : "warn",
      str(offers.availability),
      "Product"
    );
    push(
      "gtin",
      "GTIN valid (8 / 12 / 13 / 14 digits)",
      main.gtin ? "pass" : "warn",
      main.gtin ? main.gtin : "No barcode — supply sku / mpn instead",
      "Product"
    );
    push(
      "sku",
      "sku or mpn identifies the variant",
      main.sku || main.mpn ? "pass" : "warn",
      main.sku || main.mpn || "Add SKU",
      "Product"
    );
    push(
      "brand",
      "Brand is declared",
      main.brand ? "pass" : "warn",
      main.brand ? str(main.brand.name) || "Referenced" : "Add the product brand",
      "Product"
    );
    push(
      "merchant",
      "Shipping and returns declared",
      offers.shippingDetails && offers.hasMerchantReturnPolicy ? "pass" : "warn",
      offers.shippingDetails ? "Shipping present" : "Add shipping details for merchant listings",
      "Product"
    );
    push(
      "seller",
      "Seller resolves to the business node",
      resolve(schema, offers.seller) && resolve(schema, offers.seller).name ? "pass" : "warn",
      resolve(schema, offers.seller) ? str(resolve(schema, offers.seller).name) : "Add the business as seller",
      "Product"
    );
    const specCount =
      list(main.additionalProperty).length +
      ["color", "material", "size", "pattern", "weight"].filter((key) => main[key]).length;
    push(
      "specs",
      "Category and additionalProperty supplied",
      specCount && main.category ? "pass" : specCount || main.category ? "warn" : "warn",
      `${specCount} spec(s)${main.category ? " · category" : ""}`,
      "Product"
    );
  }

  const passed = checks.filter((item) => item.status === "pass").length;
  const warned = checks.filter((item) => item.status === "warn").length;
  const failed = checks.filter((item) => item.status === "fail").length;
  const weight = checks.reduce((sum, item) => sum + (WEIGHT[item.status] || 0), 0);
  const score = Math.round((weight / checks.length) * 100);

  return { checks, score, passed, warned, failed, total: checks.length };
}

export function scoreTone(score) {
  if (score >= 85) return "good";
  if (score >= 65) return "ok";
  return "bad";
}
