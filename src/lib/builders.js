/**
 * Schema builders. Each builder mirrors one of the patterns in the
 * reference docs (homepage / service / location / recipe / product) but
 * emits them as a linked schema.org @graph, so every node points at the
 * others by @id instead of duplicating half-shaped objects.
 *
 * Every builder is pure: (profile, ctx) -> JSON-LD @graph.
 */
import {
  absolute,
  addDaysDate,
  compact,
  isoDuration,
  joinPath,
  originOf,
  slugify,
  titleCase,
  toLines,
  toList,
  unique,
} from "./util.js";
import {
  applyTopicRules,
  deriveLocationName,
  mapsUrl,
  topicNodes,
  topicTypes,
  wikiUrl,
  wikidataUrl,
} from "./profile.js";

const SCHEMA = "https://schema.org";
const DEFAULT_LANG = "en-US";

/* ------------------------------------------------------------------ */
/* Ids and URLs                                                        */
/* ------------------------------------------------------------------ */

function site(profile) {
  return originOf(profile.domain);
}

function rootUrl(profile) {
  const base = site(profile);
  return base ? `${base}/` : "";
}

function pageBase(ctx) {
  return String((ctx && ctx.url) || "").split("#")[0];
}

function fragment(ctx, name) {
  return `${pageBase(ctx)}#${name}`;
}

const ids = {
  business: (profile) => `${site(profile)}/#business`,
  website: (profile) => `${site(profile)}/#website`,
  organization: (profile) => `${site(profile)}/#organization`,
  webpage: (ctx) => fragment(ctx, "webpage"),
  breadcrumb: (ctx) => fragment(ctx, "breadcrumb"),
  faq: (ctx) => fragment(ctx, "faq"),
  service: (ctx) => fragment(ctx, "service"),
  product: (ctx) => fragment(ctx, "product"),
  offer: (ctx) => fragment(ctx, "offer"),
  recipe: (ctx) => fragment(ctx, "recipe"),
  city: (ctx) => fragment(ctx, "city"),
  primaryImage: (ctx) => fragment(ctx, "primaryimage"),
};

function absoluteUrl(url, profile) {
  if (!url) return "";
  if (/^https?:\/\//i.test(url)) return url;
  const base = site(profile);
  return base ? absolute(url, base) : String(url);
}

function lang(profile) {
  return (profile.business && profile.business.knowsLanguage) || DEFAULT_LANG;
}

/* ------------------------------------------------------------------ */
/* Small node helpers                                                  */
/* ------------------------------------------------------------------ */

function addressNode(address) {
  if (!address) return null;
  const node = {
    "@type": "PostalAddress",
    streetAddress: address.street,
    addressLocality: address.city,
    addressRegion: address.region,
    postalCode: address.postal,
    addressCountry: address.country,
  };
  Object.keys(node).forEach((key) => {
    if (node[key] === "" || node[key] === undefined) delete node[key];
  });
  return Object.keys(node).length > 1 ? node : null;
}

function geoNode(geo) {
  if (!geo || geo.lat === "" || geo.lng === "" || geo.lat === undefined || geo.lng === undefined) return null;
  const latitude = Number(geo.lat);
  const longitude = Number(geo.lng);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return { "@type": "GeoCoordinates", latitude, longitude };
}

function hoursSpec(hours) {
  const rows = (hours || []).filter((row) => row && row.days && row.days.length);
  if (!rows.length) return null;
  const nodes = rows
    .map((row) =>
      cleanup({
        "@type": "OpeningHoursSpecification",
        dayOfWeek: row.days,
        opens: row.opens,
        closes: row.closes,
      })
    )
    .filter((node) => node.opens && node.closes);
  if (!nodes.length) return null;
  return nodes.length === 1 ? nodes[0] : nodes;
}

function founderNodes(founders, profile) {
  const rows = (founders || []).filter((person) => person && person.name);
  if (!rows.length) return null;
  return rows.map((person) => {
    const node = {
      "@type": "Person",
      name: person.name,
      jobTitle: person.jobTitle,
      description: person.description,
      worksFor: { "@id": ids.business(profile) },
      sameAs: person.sameAs && person.sameAs.length ? person.sameAs : undefined,
    };
    return cleanup(node);
  });
}

function ratingNode(rating, name) {
  if (!rating) return null;
  const value = Number(rating.ratingValue);
  const count = Number(rating.reviewCount);
  if (!Number.isFinite(value) || value <= 0) return null;
  if (!Number.isFinite(count) || count <= 0) return null;
  return cleanup({
    "@type": "AggregateRating",
    name,
    ratingValue: value,
    bestRating: Number(rating.bestRating || 5),
    worstRating: 1,
    reviewCount: count,
  });
}

function identifierNode(profile) {
  const b = profile.business;
  const out = [];
  if (b.kgmid) {
    const value = /^https?:\/\//i.test(b.kgmid) ? b.kgmid : `https://www.google.com/search?kgmid=${b.kgmid}`;
    out.push({ "@type": "PropertyValue", propertyID: "kgmid", value });
  }
  if (b.mapsCid) {
    const value = /^https?:\/\//i.test(b.mapsCid) ? b.mapsCid : `https://www.google.com/maps?cid=${b.mapsCid}`;
    out.push({ "@type": "PropertyValue", propertyID: "googleMapsCid", value });
  }
  return out.length === 0 ? null : out.length === 1 ? out[0] : out;
}

function imageNode(url, options = {}) {
  if (!url) return null;
  const base = options.base || "";
  const full = /^https?:\/\//i.test(url) ? url : base ? absolute(url, base) : String(url);
  const node = {
    "@type": "ImageObject",
    url: full,
    contentUrl: full,
  };
  if (options.id) node["@id"] = options.id;
  const caption = options.caption || options.alt || "";
  if (caption) {
    node.caption = caption;
    node.name = caption;
  }
  if (Number(options.width)) node.width = Number(options.width);
  if (Number(options.height)) node.height = Number(options.height);
  return cleanup(node);
}

function logoNode(profile) {
  const b = profile.business;
  if (!b.logo) return null;
  return imageNode(b.logo, { base: site(profile), caption: b.name ? `${b.name} logo` : "" });
}

function pageImage(ctx, profile, options = {}) {
  const url = ctx.image || profile.business.image || profile.business.logo;
  if (!url) return null;
  return imageNode(url, {
    base: site(profile),
    caption: ctx.imageAlt || options.caption || ctx.seoTitle || ctx.h1 || profile.business.name,
    width: ctx.imageWidth,
    height: ctx.imageHeight,
    id: options.id,
  });
}

function pageImages(ctx, profile) {
  const urls = unique([
    ctx.image,
    profile.business.image,
    !ctx.image && !profile.business.image ? profile.business.logo : "",
  ]).filter(Boolean);
  const nodes = urls.map((url) =>
    imageNode(url, {
      base: site(profile),
      caption: ctx.imageAlt || ctx.seoTitle || ctx.h1 || profile.business.name,
      width: url === ctx.image ? ctx.imageWidth : 0,
      height: url === ctx.image ? ctx.imageHeight : 0,
    })
  );
  return nodes.length ? nodes : undefined;
}

/** Product / recipe images must show the item, so never pad with a site hero. */
function contentImages(ctx, profile) {
  const url = ctx.image || profile.business.image || profile.business.logo;
  if (!url) return undefined;
  return [
    imageNode(url, {
      base: site(profile),
      caption: ctx.imageAlt || ctx.seoTitle || ctx.h1 || profile.business.name,
      width: url === ctx.image ? ctx.imageWidth : 0,
      height: url === ctx.image ? ctx.imageHeight : 0,
    }),
  ];
}

function firstImage(images) {
  if (!images) return undefined;
  return Array.isArray(images) ? images[0] : images;
}

function sameAsList(profile) {
  return unique((profile.business.sameAs || []).map((url) => String(url || "").trim()).filter(Boolean));
}

function credentialNode(profile) {
  const credential = profile.business.credential;
  if (!credential || !credential.name) return null;
  return cleanup({
    "@type": "EducationalOccupationalCredential",
    name: credential.name,
    credentialCategory: credential.category,
    url: credential.url ? absoluteUrl(credential.url, profile) : undefined,
    recognizedBy:
      credential.recognizedBy && credential.recognizedBy.name
        ? cleanup({
            "@type": "Organization",
            name: credential.recognizedBy.name,
            url: credential.recognizedBy.url ? absoluteUrl(credential.recognizedBy.url, profile) : undefined,
          })
        : undefined,
  });
}

function parentOrganizationNode(profile) {
  const parent = profile.business.parentOrganization;
  if (!parent || !parent.name) return null;
  return cleanup({
    "@type": "Organization",
    name: parent.name,
    url: parent.url ? absoluteUrl(parent.url, profile) : undefined,
    sameAs: parent.wikipedia ? [wikiUrl(parent)] : undefined,
  });
}

function contactPointNode(profile) {
  const b = profile.business;
  if (!b.phone && !b.email) return null;
  const areas = serviceAreaNodes(profile);
  return cleanup({
    "@type": "ContactPoint",
    contactType: "customer service",
    telephone: b.phone,
    email: b.email,
    areaServed: areas ? (areas.length === 1 ? areas[0] : areas) : undefined,
    availableLanguage: b.knowsLanguage ? [b.knowsLanguage] : undefined,
  });
}

function knowsAboutNames(profile) {
  return unique([
    ...(profile.topics.about || []).map((topic) => topic && topic.name),
    ...(profile.topics.mentions || []).map((topic) => topic && topic.name),
    ...(profile.services || []).map((service) => service && service.name),
    ...(profile.business.offerCatalog || []).map((offer) => offer && offer.name),
  ]);
}

/* ------------------------------------------------------------------ */
/* Areas, topics and offers                                            */
/* ------------------------------------------------------------------ */

function cityAreaNodes(cities) {
  return (cities || [])
    .filter((city) => city && city.name)
    .map((city) =>
      cleanup({
        "@type": city.type || "City",
        name: city.name,
        address: city.region
          ? {
              "@type": "PostalAddress",
              addressLocality: city.city || city.name,
              addressRegion: city.region,
              addressCountry: city.country || "US",
            }
          : undefined,
        geo:
          city.lat && city.lng
            ? { "@type": "GeoCoordinates", latitude: Number(city.lat), longitude: Number(city.lng) }
            : undefined,
        sameAs: compact([wikiUrl(city), wikidataUrl(city)]),
        hasMap: city.maps || mapsUrl(city) || undefined,
        containedInPlace:
          city.region && city.type !== "State"
            ? { "@type": "AdministrativeArea", name: `${city.region}${city.country ? `, ${city.country}` : ""}` }
            : undefined,
      })
    );
}

function serviceAreaNodes(profile) {
  const area = profile.business.serviceArea || {};
  const cities = cityAreaNodes(area.cities || []);
  const postal = (area.postalCodes || []).map((code) => String(code || "").trim()).filter(Boolean);
  const nodes = [];
  if (postal.length) {
    nodes.push(
      cleanup({
        "@type": "GeoShape",
        postalCode: postal,
        addressCountry: profile.business.address.country || "US",
      })
    );
  }
  nodes.push(...cities);
  return nodes.length ? nodes : null;
}

function mergeTopics(profile, ctx, scope) {
  const title = ctx.seoTitle || ctx.h1 || ctx.recipeName || ctx.productName || ctx.serviceType || "";
  const rules = applyTopicRules(profile, title, scope);
  return {
    about: [...(profile.topics.about || []), ...(rules.about || [])],
    mentions: [...(profile.topics.mentions || [])],
    types: rules.types || [],
  };
}

function topicNames(topics) {
  return unique((topics || []).map((topic) => topic && topic.name));
}

function keywordList(ctx, profile, extra, options = {}) {
  const list = unique([
    ...toList(ctx.keywords),
    ...(extra || []),
  ]);
  if (list.length) return list;
  return options.business === false ? [] : unique(profile.business.alternateNames || []);
}

function offerCatalogNode(profile, options = {}) {
  const b = profile.business;
  const rows = (b.offerCatalog && b.offerCatalog.length ? b.offerCatalog : profile.services || []).filter(
    (row) => row && row.name
  );
  if (!rows.length) return null;
  return cleanup({
    "@type": "OfferCatalog",
    name: options.name || `${b.name || "Business"} services`,
    itemListElement: rows.map((row, index) =>
      cleanup({
        "@type": "Offer",
        position: index + 1,
        name: row.name,
        description: row.description,
        url: row.url ? absoluteUrl(row.url, profile) : undefined,
        itemOffered: {
          "@type": "Service",
          name: row.name,
          description: row.description,
          serviceType: row.serviceType || row.name,
          ...(row.url ? { url: absoluteUrl(row.url, profile) } : {}),
        },
      })
    ),
  });
}

function serviceChannelNode(profile, ctx) {
  const b = profile.business;
  return cleanup({
    "@type": "ServiceChannel",
    serviceUrl: ctx.url,
    servicePhone: b.phone
      ? { "@type": "ContactPoint", telephone: b.phone, contactType: "customer service" }
      : undefined,
    serviceLocation:
      b.address && b.address.city
        ? { "@type": "Place", name: b.name, address: addressNode(b.address) }
        : undefined,
    availableLanguage: b.knowsLanguage || undefined,
  });
}

/* ------------------------------------------------------------------ */
/* Shared site / page nodes                                            */
/* ------------------------------------------------------------------ */

function searchAction(profile) {
  const pattern = String(profile.pages.searchUrl || "").trim();
  if (!pattern) return null;
  const url = /^https?:\/\//i.test(pattern)
    ? pattern
    : `${rootUrl(profile)}${pattern.replace(/^\/+/, "")}`;
  return {
    "@type": "SearchAction",
    target: { "@type": "EntryPoint", urlTemplate: url },
    "query-input": "required name=search_term_string",
  };
}

function webSiteNode(profile, options = {}) {
  const b = profile.business;
  const node = {
    "@type": "WebSite",
    "@id": ids.website(profile),
    url: rootUrl(profile),
    name: options.name || b.name || b.slogan || b.domain,
    description: options.description || b.description || undefined,
    inLanguage: lang(profile),
    publisher: b.name ? { "@id": ids.business(profile) } : undefined,
    potentialAction: searchAction(profile),
    about: options.about,
    mentions: options.mentions,
    copyrightYear: options.copyrightYear,
    copyrightHolder: b.name ? { "@id": ids.business(profile) } : undefined,
  };
  return cleanup(node);
}

function webPageNode(profile, ctx, options = {}) {
  const node = {
    "@type": options.type || "WebPage",
    "@id": ids.webpage(ctx),
    url: ctx.url,
    name: options.name || ctx.seoTitle || profile.business.name,
    description: options.description !== undefined ? options.description : ctx.seoDescription || undefined,
    inLanguage: lang(profile),
    isPartOf: { "@id": ids.website(profile) },
    mainEntity: options.mainEntity,
    about: options.about,
    primaryImageOfPage: options.image || undefined,
    datePublished: ctx.published || undefined,
    dateModified: ctx.modified || ctx.published || undefined,
    breadcrumb: options.breadcrumb ? { "@id": ids.breadcrumb(ctx) } : undefined,
    hasPart: options.hasPart,
    additionalType: options.additionalType,
    potentialAction: options.potentialAction,
  };
  return cleanup(node);
}

function breadcrumbNode(ctx, items) {
  const list = (items || []).filter((item) => item && item.name && item.url);
  if (list.length < 2) return null;
  return cleanup({
    "@type": "BreadcrumbList",
    "@id": ids.breadcrumb(ctx),
    itemListElement: list.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  });
}

function parseFaqs(value) {
  return toLines(value)
    .map((line) => {
      const index = line.indexOf(">");
      if (index < 0) return null;
      const question = line.slice(0, index).replace(/^\s*q:\s*/i, "").trim();
      const answer = line.slice(index + 1).replace(/^\s*a:\s*/i, "").trim();
      return question && answer
        ? { "@type": "Question", name: question, acceptedAnswer: { "@type": "Answer", text: answer } }
        : null;
    })
    .filter(Boolean);
}

function faqPageNode(ctx) {
  const questions = parseFaqs(ctx.faqs);
  if (!questions.length) return null;
  return cleanup({
    "@type": "FAQPage",
    "@id": ids.faq(ctx),
    mainEntity: questions,
  });
}

function breadcrumbItems(ctx, profile, leafName) {
  const parents = pathParents(ctx.url, profile);
  return [
    { name: "Home", url: rootUrl(profile) },
    ...parents,
    { name: leafName || ctx.seoTitle, url: ctx.url },
  ];
}

/** Home -> each ancestor path segment -> current page. */
export function pathParents(url, profile) {
  const base = site(profile);
  let segments = [];
  try {
    segments = new URL(url).pathname.split("/").filter(Boolean);
  } catch {
    segments = [];
  }
  if (!segments.length) return [];
  const areasSlug = String(profile.pages.areasPath || "").replace(/^\/|\/$/g, "");
  const parents = [];
  let cursor = "";
  segments.slice(0, -1).forEach((segment) => {
    cursor += `/${segment}`;
    const isAreas = areasSlug && segment === areasSlug;
    parents.push({
      name: isAreas ? profile.pages.areasLabel : titleCase(decodeURIComponent(segment)),
      url: `${base}${cursor}/`,
    });
  });
  if (!parents.length && profile.pages.areasPath) {
    parents.push({ name: profile.pages.areasLabel, url: joinPath(base, profile.pages.areasPath) });
  }
  return parents;
}

/* ------------------------------------------------------------------ */
/* Business node                                                       */
/* ------------------------------------------------------------------ */

function businessNode(profile, ctx, options = {}) {
  const b = profile.business;
  const description =
    options.description !== undefined
      ? options.description
      : (ctx && ctx.seoDescription) || b.description;
  const node = {
    "@type": options.type || b.type || "LocalBusiness",
    "@id": options.id || ids.business(profile),
    name: options.name || b.name,
    legalName: b.legalName || undefined,
    alternateName: options.alternateName,
    description,
    url: options.url || rootUrl(profile),
    telephone: b.phone,
    email: b.email,
    slogan: b.slogan,
    priceRange: b.priceRange,
    currenciesAccepted: b.currenciesAccepted,
    paymentAccepted: b.paymentAccepted,
    identifier: identifierNode(profile),
    logo: logoNode(profile),
    image: options.image || pageImages({}, profile),
    address: addressNode(options.address || b.address),
    geo: geoNode(options.geo || b.geo),
    hasMap: options.hasMap || b.hasMap || undefined,
    branchOf: options.branchOf,
    parentOrganization: options.parentOrganization === null ? null : parentOrganizationNode(profile),
    sameAs: sameAsList(profile),
    knowsAbout: unique([...knowsAboutNames(profile), ...(options.knowsAbout || [])]).slice(0, 30),
    knowsLanguage: b.knowsLanguage || DEFAULT_LANG,
    openingHoursSpecification: hoursSpec(b.hours),
    founder: founderNodes(b.founders, profile),
    foundingDate: b.foundingDate,
    award: b.award,
    hasCredential: credentialNode(profile),
    areaServed: options.areaServed,
    makesOffer: options.makesOffer,
    hasOfferCatalog: options.hasOfferCatalog,
    about: options.about,
    mentions: options.mentions,
    contactPoint: contactPointNode(profile),
    aggregateRating: options.includeRating ? ratingNode(b.rating, options.ratingName || b.name) : undefined,
    additionalType: options.additionalType,
    mainEntityOfPage: options.mainEntityOfPage,
    subjectOf: options.subjectOf,
  };
  return cleanup(node);
}

/* ------------------------------------------------------------------ */
/* 1. Homepage — LocalBusiness + WebSite + WebPage                     */
/* ------------------------------------------------------------------ */

export function buildHomepage(profile, ctx) {
  const b = profile.business;
  const topics = mergeTopics(profile, ctx, "homepage");
  const about = unique(topics.about);
  const businessId = ids.business(profile);
  const primaryImage = pageImage(ctx, profile, { id: ids.primaryImage(ctx) });

  const website = webSiteNode(profile, {
    about: about.length ? topicNodes(about) : undefined,
    mentions: topics.mentions.length ? topicNodes(topics.mentions) : undefined,
  });

  const business = businessNode(profile, ctx, {
    includeRating: ctx.includeRating,
    ratingName: b.name,
    alternateName: keywordList(ctx, profile),
    mainEntityOfPage: { "@id": ids.webpage(ctx) },
    areaServed: serviceAreaNodes(profile),
    hasOfferCatalog: offerCatalogNode(profile),
    about: about.length ? topicNodes(about) : undefined,
    mentions: topics.mentions.length ? topicNodes(topics.mentions) : undefined,
    additionalType: unique([...topicTypes(about), ...topics.types]),
    image: pageImages(ctx, profile),
  });

  const webpage = webPageNode(profile, ctx, {
    description: ctx.seoDescription || b.description,
    mainEntity: { "@id": businessId },
    about: { "@id": businessId },
    image: primaryImage,
    additionalType: unique([...topicTypes(about), ...topics.types]),
  });

  const faq = faqPageNode(ctx);
  if (faq) webpage.hasPart = [{ "@id": faq["@id"] }];

  return compact([business, website, webpage, faq]);
}

/* ------------------------------------------------------------------ */
/* 2. Service — Service + provider                                     */
/* ------------------------------------------------------------------ */

function relatedServices(profile, currentName) {
  const rows = (profile.services || [])
    .filter((service) => service && service.name && service.name !== currentName)
    .slice(0, 6);
  if (!rows.length) return null;
  return rows.map((service) =>
    cleanup({
      "@type": "Service",
      name: service.name,
      serviceType: service.serviceType || service.name,
      url: service.url ? absoluteUrl(service.url, profile) : undefined,
    })
  );
}

export function buildService(profile, ctx, service) {
  const b = profile.business;
  const svc = service || {};
  const topics = mergeTopics(profile, ctx, "service");
  const about = unique([...topics.about, ...(svc.topicsAbout || [])]);
  const mentions = unique([...topics.mentions, ...(svc.topicsMentions || [])]);
  const primaryImage = pageImage(ctx, profile, { id: ids.primaryImage(ctx) });

  let pathSlug = "";
  try {
    pathSlug = new URL(ctx.url || rootUrl(profile) || "https://example.com/").pathname.split("/").filter(Boolean).pop() || "";
  } catch {
    pathSlug = "";
  }
  const serviceName =
    String(svc.name || "").trim() ||
    String(ctx.serviceName || "").trim() ||
    String(ctx.h1 || "").trim() ||
    titleCase(pathSlug.replace(/-/g, " "));

  const crumbs = breadcrumbItems(ctx, profile, ctx.seoTitle || serviceName);
  const related = relatedServices(profile, serviceName);

  const serviceNode = cleanup({
    "@type": "Service",
    "@id": ids.service(ctx),
    name: serviceName,
    alternateName: keywordList(ctx, profile, svc.alternateNames || []),
    description: ctx.seoDescription || svc.description || `${b.name} provides ${serviceName.toLowerCase()}${b.address.city ? ` in ${b.address.city}, ${b.address.region}` : ""}.`,
    url: ctx.url,
    image: pageImages(ctx, profile),
    serviceType: svc.serviceType || serviceName,
    category: svc.category,
    provider: { "@id": ids.business(profile) },
    areaServed: serviceAreaNodes(profile) || undefined,
    availableChannel: serviceChannelNode(profile, ctx),
    offers: svc.offers,
    hasOfferCatalog: offerCatalogNode(profile, { name: `${b.name} services` }),
    termsOfService: profile.pages.termsUrl ? absoluteUrl(profile.pages.termsUrl, profile) : undefined,
    brand: b.name ? { "@id": ids.business(profile) } : undefined,
    isRelatedTo: related,
    about: topicNodes(about),
    mentions: topicNodes(mentions),
    additionalType: unique([...topicTypes(about), ...topics.types, ...(svc.additionalTypes || [])]),
    mainEntityOfPage: { "@id": ids.webpage(ctx) },
    aggregateRating: ctx.includeRating ? ratingNode(b.rating, serviceName) : undefined,
  });

  const provider = businessNode(profile, null, {
    id: ids.business(profile),
    url: rootUrl(profile),
    description: b.description,
    image: pageImages({}, profile),
  });

  const webpage = webPageNode(profile, ctx, {
    name: ctx.seoTitle || serviceName,
    description: ctx.seoDescription || serviceNode.description,
    mainEntity: { "@id": ids.service(ctx) },
    about: { "@id": ids.service(ctx) },
    image: primaryImage,
    breadcrumb: true,
    additionalType: unique([...topicTypes(about), ...topics.types]),
  });

  const breadcrumb = breadcrumbNode(ctx, crumbs);
  const website = webSiteNode(profile);
  const faq = faqPageNode(ctx);
  if (faq) webpage.hasPart = [{ "@id": faq["@id"] }];

  return compact([serviceNode, provider, website, webpage, breadcrumb, faq]);
}

/* ------------------------------------------------------------------ */
/* 3. Location — city-scoped LocalBusiness                             */
/* ------------------------------------------------------------------ */

function matchCity(profile, ctx, location) {
  const cities = profile.business.serviceArea.cities || [];
  const wanted = String(ctx.cityKey || location.name || "").toLowerCase();
  return (
    cities.find(
      (city) =>
        String(city.name || "").toLowerCase() === wanted ||
        String(city.city || "").toLowerCase() === wanted
    ) || null
  );
}

function locationAltNames(profile, ctx, locality, region) {
  const explicit = keywordList(ctx, profile);
  const hub = String(profile.business.address.city || "").toLowerCase();
  const target = `${locality}${region ? ` ${region}` : ""}`.trim();
  const swapped = explicit
    .map((keyword) => {
      if (!hub || !target) return keyword;
      return keyword
        .replace(new RegExp(`${profile.business.address.city}\\s*,?\\s*${profile.business.address.region}`, "gi"), target)
        .replace(new RegExp(`\\b${profile.business.address.city}\\b`, "gi"), locality);
    })
    .filter(Boolean);
  const label = profile.services[0]?.name || profile.business.slogan || profile.business.name;
  const fallbacks = locality
    ? [
        `${label} in ${locality}${region ? ` ${region}` : ""}`,
        `${profile.business.name} ${locality}${region ? ` ${region}` : ""}`,
        `${label} near ${locality}`,
      ]
    : [];
  return unique([...swapped, ...fallbacks]).slice(0, 16);
}

function locationOffers(profile, ctx, businessId, cityId, locality) {
  const b = profile.business;
  const rows = (profile.services || []).filter((service) => service && service.name).slice(0, 8);
  const services = rows.length
    ? rows
    : [
        {
          name: b.slogan || `${b.name} services`,
          description: b.description,
          serviceType: b.slogan || b.name,
          url: rootUrl(profile),
        },
      ];
  return services.map((service, index) => {
    const slug = slugify(service.name) || `service-${index + 1}`;
    return cleanup({
      "@type": "Offer",
      "@id": fragment(ctx, `offer-${slug}`),
      itemOffered: cleanup({
        "@type": "Service",
        "@id": fragment(ctx, `service-${slug}`),
        name: service.name,
        description: service.description,
        serviceType: service.serviceType || service.name,
        url: service.url ? absoluteUrl(service.url, profile) : undefined,
        provider: { "@id": businessId },
        areaServed: { "@id": cityId },
        aggregateRating: ctx.includeRating ? ratingNode(b.rating, service.name) : undefined,
      }),
      areaServed: { "@id": cityId },
      description: locality ? `${service.name} in ${locality}` : undefined,
    });
  });
}

export function buildLocation(profile, ctx) {
  const b = profile.business;
  const topics = mergeTopics(profile, ctx, "location");
  const location = deriveLocationName(profile, ctx);
  const city = matchCity(profile, ctx, location);
  const locality = location.name || b.address.city;
  const region = location.region || b.address.region;
  const country = (city && city.country) || b.address.country || "US";
  const label = locality ? `${locality}${region ? `, ${region}` : ""}` : "";

  const cityId = ids.city(ctx);
  const businessId = fragment(ctx, "business");

  const cityEntity = locality
    ? cleanup({
        "@type": (city && city.type) || "City",
        "@id": cityId,
        name: label,
        address: {
          "@type": "PostalAddress",
          addressLocality: locality,
          addressRegion: region,
          addressCountry: country,
        },
        geo: location.geo
          ? { "@type": "GeoCoordinates", latitude: Number(location.geo.lat), longitude: Number(location.geo.lng) }
          : undefined,
        containedInPlace: region ? { "@type": "AdministrativeArea", name: region } : undefined,
        sameAs: compact([city ? wikiUrl(city) : "", city ? wikidataUrl(city) : ""]),
        hasMap: (city && (city.maps || mapsUrl(city))) || (locality ? mapsUrl({ name: locality, region, country }) : undefined),
      })
    : null;

  const offers = locationOffers(profile, ctx, businessId, cityId, locality);
  const altNames = locationAltNames(profile, ctx, locality, region);
  const about = unique([...topics.about]);

  const business = businessNode(profile, ctx, {
    id: businessId,
    name: locality ? `${b.name} – ${locality}` : b.name,
    url: ctx.url,
    alternateName: altNames,
    description:
      ctx.seoDescription ||
      `${b.name} provides ${(profile.services[0]?.name || b.slogan || "services").toLowerCase()} in ${label || locality || "the local area"}.`,
    image: pageImages(ctx, profile),
    hasMap: cityEntity && cityEntity.hasMap ? cityEntity.hasMap : b.hasMap,
    areaServed: { "@id": cityId },
    makesOffer: offers,
    about: about.length ? topicNodes(about) : undefined,
    mentions: topics.mentions.length ? topicNodes(topics.mentions) : undefined,
    branchOf: b.name
      ? { "@type": b.type || "LocalBusiness", "@id": ids.business(profile), name: b.name, url: rootUrl(profile) }
      : undefined,
    parentOrganization: null,
    includeRating: ctx.includeRating,
    ratingName: `${b.name} ${locality}`,
    mainEntityOfPage: { "@id": ids.webpage(ctx) },
    knowsAbout: topicNames(about),
    additionalType: unique([...topicTypes(about), ...topics.types]),
  });

  const webpage = webPageNode(profile, ctx, {
    name: ctx.seoTitle || `Services in ${label}`,
    description: ctx.seoDescription || business.description,
    mainEntity: { "@id": businessId },
    about: compact([cityEntity ? { "@id": cityId } : null, { "@id": businessId }]),
    image: pageImage(ctx, profile, { id: ids.primaryImage(ctx) }),
    breadcrumb: true,
  });

  // The branch points back at the main business, so that node has to exist
  // in the graph too or branchOf / publisher / founder.worksFor dangle.
  const parent = businessNode(profile, null, {
    id: ids.business(profile),
    url: rootUrl(profile),
    name: b.name,
    description: b.description,
    image: pageImages({}, profile),
    hasOfferCatalog: offerCatalogNode(profile),
    parentOrganization: null,
  });

  const breadcrumb = breadcrumbNode(
    ctx,
    breadcrumbItems(ctx, profile, ctx.seoTitle || (label ? `Flooring in ${label}` : "Location"))
  );
  const website = webSiteNode(profile);
  const faq = faqPageNode(ctx);
  if (faq) webpage.hasPart = [{ "@id": faq["@id"] }];

  return compact([business, parent, cityEntity, website, webpage, breadcrumb, faq]);
}

/* ------------------------------------------------------------------ */
/* 4. Recipe — Recipe + HowToStep                                      */
/* ------------------------------------------------------------------ */

const CATEGORY_RULES = [
  [["salad"], "Salad"],
  [["burger", "sandwich"], "Burger"],
  [["pasta", "spaghetti"], "Pasta"],
  [["toast", "bites", "dip", "sliders", "bruschetta", "poppers", "spread"], "Appetizer"],
  [["breakfast", "muffin", "waffle", "frittata"], "Breakfast"],
  [["casserole", "pot pie"], "Casserole"],
  [["soup", "chili", "stew"], "Soup"],
  [["biscuit"], "Baked Goods"],
];

const CUISINE_RULES = [
  [["taco", "jalapeno"], "Mexican"],
  [["shakshuka", "bruschetta", "caprese", "mediterranean", "olive", "shawarma"], "Mediterranean"],
  [["sushi", "teriyaki", "japanese"], "Japanese"],
  [["curry", "indian"], "Indian"],
  [["korean"], "Korean"],
  [["thai"], "Thai"],
  [["stroganoff", "russian"], "Russian"],
  [["stir fry", "chinese"], "Chinese"],
  [["wellington", "british"], "British"],
];

const TIME_BY_CATEGORY = {
  Salad: ["PT15M", "PT0M"],
  Soup: ["PT20M", "PT1H"],
  Breakfast: ["PT10M", "PT15M"],
  Appetizer: ["PT20M", "PT15M"],
  Pasta: ["PT15M", "PT20M"],
  Burger: ["PT15M", "PT15M"],
  Casserole: ["PT25M", "PT50M"],
  "Baked Goods": ["PT20M", "PT25M"],
};

function matchRuleList(text, rules) {
  const lower = String(text || "").toLowerCase();
  const hit = rules.find(([words]) => words.some((word) => lower.includes(word)));
  return hit ? hit[1] : "";
}

function categoryFallback(profile, title) {
  if (profile.recipe.categoryRules && profile.recipe.categoryRules.length) {
    const custom = profile.recipe.categoryRules.find(
      (rule) => rule.words && rule.words.some((word) => String(title).toLowerCase().includes(String(word).toLowerCase()))
    );
    if (custom && custom.value) return custom.value;
  }
  return matchRuleList(title, CATEGORY_RULES) || "Main Course";
}

function cuisineFallback(profile, title) {
  if (profile.recipe.cuisineRules && profile.recipe.cuisineRules.length) {
    const custom = profile.recipe.cuisineRules.find(
      (rule) => rule.words && rule.words.some((word) => String(title).toLowerCase().includes(String(word).toLowerCase()))
    );
    if (custom && custom.value) return custom.value;
  }
  return matchRuleList(title, CUISINE_RULES) || "";
}

const DIETS = {
  vegetarian: "VegetarianDiet",
  vegan: "VeganDiet",
  glutenfree: "GlutenFreeDiet",
  gluten: "GlutenFreeDiet",
  dairyfree: "DairyFreeDiet",
  dairy: "DairyFreeDiet",
  lowcalorie: "LowCalorieDiet",
  lowfat: "LowFatDiet",
  lowsodium: "LowSodiumDiet",
  lowsugar: "LowSugarDiet",
  halal: "HalalDiet",
  kosher: "KosherDiet",
  paleo: "PaleoDiet",
  ketogenic: "KetogenicDiet",
  keto: "KetogenicDiet",
  pescatarian: "PescatarianDiet",
};

function dietNodes(value) {
  const rows = toList(value);
  if (!rows.length) return null;
  const urls = unique(
    rows
      .map((row) => DIETS[String(row).toLowerCase().replace(/[^a-z]/g, "")] || "")
      .filter(Boolean)
      .map((name) => `${SCHEMA}/${name}`)
  );
  return urls.length ? (urls.length === 1 ? urls[0] : urls) : null;
}

function nutritionNode(value) {
  const rows = toLines(value);
  if (!rows.length) return null;
  const map = {
    calories: "calories",
    "calories per serving": "calories",
    protein: "proteinContent",
    carbohydrate: "carbohydrateContent",
    carbohydrates: "carbohydrateContent",
    carbs: "carbohydrateContent",
    fat: "fatContent",
    "saturated fat": "saturatedFatContent",
    "trans fat": "transFatContent",
    "unsaturated fat": "unsaturatedFatContent",
    fiber: "fiberContent",
    sugar: "sugarContent",
    sodium: "sodiumContent",
    cholesterol: "cholesterolContent",
    serving: "servingSize",
    "serving size": "servingSize",
  };
  const node = { "@type": "NutritionInformation" };
  rows.forEach((row) => {
    const index = row.indexOf(":");
    if (index < 0) return;
    const key = map[row.slice(0, index).trim().toLowerCase()];
    const val = row.slice(index + 1).trim();
    if (key && val) node[key] = val;
  });
  return Object.keys(node).length > 1 ? node : null;
}

function stepName(text) {
  const value = String(text || "").trim();
  return value.length > 60 ? `${value.slice(0, 57).trimEnd()}…` : value;
}

function instructionNodes(steps, ctx, image) {
  if (!steps.length) return null;
  const sections = [];
  let current = null;
  steps.forEach((line) => {
    const heading = line.match(/^(?:##|--)\s*(.+)$/);
    if (heading) {
      current = { name: heading[1], steps: [] };
      sections.push(current);
      return;
    }
    if (!current) {
      current = { name: "", steps: [] };
      sections.push(current);
    }
    current.steps.push(line);
  });

  let position = 1;
  const output = [];
  sections.forEach((section) => {
    const items = section.steps.map((step) =>
      cleanup({
        "@type": "HowToStep",
        position: position++,
        name: stepName(step),
        text: step,
        url: `${pageBase(ctx)}#step-${position - 1}`,
        image: image ? [image] : undefined,
      })
    );
    if (!items.length) return;
    if (section.name) {
      output.push({ "@type": "HowToSection", name: section.name, itemListElement: items });
    } else {
      output.push(...items);
    }
  });
  return output.length ? output : null;
}

export function buildRecipe(profile, ctx) {
  const b = profile.business;
  const name = ctx.recipeName || ctx.h1 || ctx.seoTitle || "Recipe";
  const title = `${name} ${ctx.seoTitle || ""}`;
  const category = ctx.recipeCategory || categoryFallback(profile, title);
  const cuisine = ctx.recipeCuisine || cuisineFallback(profile, title);
  const timeDefaults = TIME_BY_CATEGORY[category] || ["PT30M", "PT45M"];

  const prepTime = isoDuration(ctx.prepTime) || timeDefaults[0];
  const cookTime = isoDuration(ctx.cookTime) || timeDefaults[1];
  const totalTime = isoDuration(ctx.totalTime) || cookTime;

  const servings = String(ctx.servings || ctx.recipeYield || profile.recipe.defaultServings || 4).trim();
  const image = pageImage(ctx, profile, { id: ids.primaryImage(ctx) });
  const ingredients = toLines(ctx.ingredients);
  const steps = toLines(ctx.instructions);
  const instructions =
    instructionNodes(steps, ctx, image) ||
    (ctx.seoDescription || name
      ? [
          {
            "@type": "HowToStep",
            position: 1,
            name: name,
            text: ctx.seoDescription || name,
            url: ctx.url,
            image: image ? [image] : undefined,
          },
        ]
      : null);

  const keywords = keywordList(ctx, profile);
  const recipe = cleanup({
    "@type": "Recipe",
    "@id": ids.recipe(ctx),
    name,
    alternateName: keywordList(ctx, profile, [], { business: false }),
    url: ctx.url,
    description: ctx.seoDescription || "",
    image: contentImages(ctx, profile),
    author: b.name ? { "@id": ids.business(profile) } : undefined,
    publisher: b.name ? { "@id": ids.business(profile) } : undefined,
    datePublished: ctx.published || undefined,
    dateModified: ctx.modified || ctx.published || undefined,
    prepTime,
    cookTime,
    totalTime,
    recipeYield: /serv/i.test(servings) ? servings : `${servings} Servings`,
    recipeCategory: category || undefined,
    recipeCuisine: cuisine || undefined,
    recipeIngredient: ingredients,
    recipeInstructions: instructions,
    nutrition: nutritionNode(ctx.nutrition),
    suitableForDiet: dietNodes(ctx.suitableForDiet),
    keywords: keywords.length ? keywords.join(", ") : name,
    inLanguage: profile.recipe.inLanguage || lang(profile),
    isPartOf: { "@id": ids.website(profile) },
    mainEntityOfPage: { "@id": ids.webpage(ctx) },
    aggregateRating: ctx.includeRating
      ? ratingNode(b.rating, name) ||
        ratingNode({ ratingValue: ctx.ratingValue, reviewCount: ctx.reviewCount, bestRating: 5 }, name)
      : undefined,
  });

  const business = businessNode(profile, null, {
    id: ids.business(profile),
    url: rootUrl(profile),
    description: b.description,
    image: pageImages({}, profile),
  });

  const webpage = webPageNode(profile, ctx, {
    name: ctx.seoTitle || name,
    description: ctx.seoDescription || recipe.description,
    mainEntity: { "@id": ids.recipe(ctx) },
    about: { "@id": ids.recipe(ctx) },
    image,
    breadcrumb: true,
  });

  const breadcrumb = breadcrumbNode(ctx, breadcrumbItems(ctx, profile, ctx.seoTitle || name));
  const website = webSiteNode(profile);
  const faq = faqPageNode(ctx);
  if (faq) webpage.hasPart = [{ "@id": faq["@id"] }];

  return compact([recipe, business, website, webpage, breadcrumb, faq]);
}

/* ------------------------------------------------------------------ */
/* 5. Product — Product + Offer                                        */
/* ------------------------------------------------------------------ */

const GTIN_LENGTHS = [8, 12, 13, 14];

function priceValue(value) {
  if (value === "" || value === null || value === undefined) return undefined;
  const number = Number(String(value).replace(/[^0-9.]/g, ""));
  return Number.isFinite(number) && number > 0 ? number : undefined;
}

function brandNode(ctx, profile) {
  const name = String(ctx.brand || profile.business.name || "").trim();
  if (!name) return null;
  if (profile.business.name && name.toLowerCase() === String(profile.business.name).toLowerCase()) {
    return { "@id": ids.business(profile) };
  }
  return { "@type": "Brand", name };
}

const PRODUCT_SPEC_FIELDS = {
  color: "color",
  colour: "color",
  material: "material",
  size: "size",
  pattern: "pattern",
  weight: "weight",
  "item weight": "weight",
  "shipping weight": "weight",
};

const WEIGHT_UNITS = {
  g: "g",
  gram: "g",
  grams: "g",
  kg: "kg",
  kilogram: "kg",
  kilograms: "kg",
  oz: "oz",
  ounce: "oz",
  ounces: "oz",
  lb: "lb",
  lbs: "lb",
  pound: "lb",
  pounds: "lb",
};

function weightNode(value) {
  const match = String(value || "").match(/^([\d.]+)\s*([a-zA-Z]+)?$/);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const unit = match[2] ? WEIGHT_UNITS[match[2].toLowerCase()] : "";
  return cleanup({
    "@type": "QuantitativeValue",
    value: amount,
    unitText: unit || undefined,
  });
}

/**
 * "Name: Value" lines become Product properties where schema.org has one
 * (color, material, size, pattern, weight) and additionalProperty rows
 * everywhere else. This is what the reference product doc does with the
 * Shopify variant fields.
 */
function productSpecs(value) {
  const rows = toLines(value);
  if (!rows.length) return { fields: {}, additionalProperty: undefined };
  const fields = {};
  const extra = [];
  rows.forEach((row) => {
    const index = row.indexOf(":");
    if (index < 0) return;
    const name = row.slice(0, index).trim();
    const val = row.slice(index + 1).trim();
    if (!name || !val) return;
    const field = PRODUCT_SPEC_FIELDS[name.toLowerCase()];
    if (field === "weight") {
      const node = weightNode(val);
      if (node) {
        fields.weight = node;
        return;
      }
    } else if (field && !fields[field]) {
      fields[field] = val;
      return;
    }
    extra.push(cleanup({ "@type": "PropertyValue", name, value: val }));
  });
  return { fields, additionalProperty: extra.length ? extra : undefined };
}

function shippingNode(profile) {
  const commerce = profile.commerce || {};
  const shipping = commerce.shipping || {};
  const minRaw = String(shipping.min === undefined || shipping.min === null ? "" : shipping.min).trim();
  const maxRaw = String(shipping.max === undefined || shipping.max === null ? "" : shipping.max).trim();
  if (!minRaw && !maxRaw) return null;
  const min = Number(minRaw || 0);
  const max = Number(maxRaw || min);
  const businessAddress = profile.business.address || {};
  const handling = Number(commerce.handlingDays || 0);
  const transit = Array.isArray(commerce.transitDays) ? commerce.transitDays : [0, 3];

  return cleanup({
    "@type": "OfferShippingDetails",
    shippingRate: cleanup({
      "@type": "MonetaryAmount",
      currency: shipping.currency || commerce.currency || "USD",
      minValue: min,
      maxValue: Number.isFinite(max) && max >= min ? max : min,
      description: shipping.description || undefined,
    }),
    shippingOrigin: addressNode(businessAddress) || undefined,
    shippingDestination: {
      "@type": "DefinedRegion",
      addressCountry: shipping.country || businessAddress.country || "US",
    },
    deliveryTime: {
      "@type": "ShippingDeliveryTime",
      handlingTime: {
        "@type": "QuantitativeValue",
        minValue: handling,
        maxValue: handling,
        unitCode: "DAY",
      },
      transitTime: {
        "@type": "QuantitativeValue",
        minValue: Number(transit[0] || 0),
        maxValue: Number(transit[1] || transit[0] || 0),
        unitCode: "DAY",
      },
    },
  });
}

function returnPolicyNode(profile) {
  const commerce = profile.commerce || {};
  const returns = commerce.returns || {};
  if (!returns || !returns.days) return null;
  return cleanup({
    "@type": "MerchantReturnPolicy",
    applicableCountry: returns.country || profile.business.address.country || "US",
    returnPolicyCategory: `${SCHEMA}/MerchantReturnFiniteReturnWindow`,
    merchantReturnDays: Number(returns.days),
    returnMethod: `${SCHEMA}/${returns.method || "ReturnInStore"}`,
    returnFees: `${SCHEMA}/${returns.fees || "FreeReturn"}`,
    merchantReturnLink: profile.pages.termsUrl ? absoluteUrl(profile.pages.termsUrl, profile) : undefined,
  });
}

function offerNode(profile, ctx, name) {
  const commerce = profile.commerce || {};
  const price = priceValue(ctx.price);
  const node = {
    "@type": "Offer",
    "@id": ids.offer(ctx),
    name,
    url: ctx.url,
    price,
    priceCurrency: ctx.currency || commerce.currency || "USD",
    priceValidUntil: price !== undefined ? addDaysDate(commerce.priceValidDays || 10) : undefined,
    availability: normalizeAvailability(ctx.availability),
    itemCondition: `${SCHEMA}/${commerce.condition || "NewCondition"}`,
    seller: { "@id": ids.business(profile) },
    shippingDetails: shippingNode(profile),
    hasMerchantReturnPolicy: returnPolicyNode(profile),
  };
  return cleanup(node);
}

export function buildProduct(profile, ctx) {
  const b = profile.business;
  const name = ctx.productName || ctx.h1 || ctx.seoTitle || "Product";
  const topics = mergeTopics(profile, ctx, "product");
  const gtin = String(ctx.gtin || "").replace(/\D/g, "");
  const gtinValid = GTIN_LENGTHS.includes(gtin.length);
  const primaryImage = pageImage(ctx, profile, { id: ids.primaryImage(ctx) });
  const specs = productSpecs(ctx.specs);

  const product = cleanup({
    "@type": "Product",
    "@id": ids.product(ctx),
    name,
    alternateName: keywordList(ctx, profile, [], { business: false }),
    description: ctx.seoDescription || "",
    image: contentImages(ctx, profile),
    sku: String(ctx.sku || "").trim() || undefined,
    mpn: String(ctx.mpn || "").trim() || String(ctx.sku || "").trim() || undefined,
    gtin: gtinValid ? gtin : undefined,
    brand: brandNode(ctx, profile),
    category: ctx.category || undefined,
    ...specs.fields,
    additionalProperty: specs.additionalProperty,
    additionalType: unique([...topicTypes(topics.about), ...topics.types]),
    offers: { "@id": ids.offer(ctx) },
    aggregateRating: ctx.includeRating
      ? ratingNode(b.rating, name) || ratingNode({ ratingValue: ctx.ratingValue, reviewCount: ctx.reviewCount }, name)
      : undefined,
    mainEntityOfPage: { "@id": ids.webpage(ctx) },
  });

  if (b.parentOrganization && b.parentOrganization.name) {
    product.manufacturer = {
      "@type": "Organization",
      name: b.parentOrganization.name,
      url: b.parentOrganization.url ? absoluteUrl(b.parentOrganization.url, profile) : undefined,
    };
    product.countryOfOrigin = {
      "@type": "Country",
      name: b.address.country || "US",
    };
  }

  const seller = businessNode(profile, null, {
    id: ids.business(profile),
    url: rootUrl(profile),
    description: b.description,
    image: pageImages({}, profile),
    hasOfferCatalog: offerCatalogNode(profile),
  });

  const webpage = webPageNode(profile, ctx, {
    type: "ItemPage",
    name: ctx.seoTitle || name,
    description: ctx.seoDescription || product.description,
    mainEntity: { "@id": ids.product(ctx) },
    about: [{ "@id": ids.product(ctx) }, ...topicNodes(topics.about)],
    image: primaryImage,
    breadcrumb: true,
  });

  const breadcrumb = breadcrumbNode(ctx, breadcrumbItems(ctx, profile, ctx.seoTitle || name));
  const website = webSiteNode(profile);
  const offer = offerNode(profile, ctx, name);
  const faq = faqPageNode(ctx);
  if (faq) webpage.hasPart = [{ "@id": faq["@id"] }];

  return compact([product, offer, seller, website, webpage, breadcrumb, faq]);
}

/* ------------------------------------------------------------------ */

const AVAILABILITY_MAP = {
  instock: "InStock",
  "in stock": "InStock",
  available: "InStock",
  outofstock: "OutOfStock",
  "out of stock": "OutOfStock",
  soldout: "OutOfStock",
  preorder: "PreOrder",
  backorder: "BackOrder",
  discontinued: "Discontinued",
};

export function normalizeAvailability(value) {
  const raw = String(value || "").trim();
  if (!raw) return `${SCHEMA}/InStock`;
  if (/^https?:\/\//.test(raw)) return raw;
  const key = raw.toLowerCase().replace(/[^a-z]/g, "");
  return `${SCHEMA}/${AVAILABILITY_MAP[key] || "InStock"}`;
}

export function cleanup(node) {
  if (Array.isArray(node)) {
    return node
      .map((item) => cleanup(item))
      .filter((item) => item !== undefined && item !== null && item !== "");
  }
  if (!node || typeof node !== "object") return node;
  const output = {};
  Object.keys(node).forEach((key) => {
    const value = cleanup(node[key]);
    if (value === undefined || value === null || value === "") return;
    if (Array.isArray(value) && value.length === 0) return;
    if (typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0) return;
    output[key] = value;
  });
  return output;
}

export const BUILDERS = {
  homepage: buildHomepage,
  service: buildService,
  location: buildLocation,
  recipe: buildRecipe,
  product: buildProduct,
};

export function buildSchema(type, profile, ctx, extra) {
  const builder = BUILDERS[type] || buildHomepage;
  const nodes = builder(profile, ctx, extra).filter(Boolean);
  return cleanup({ "@context": SCHEMA, "@graph": nodes });
}
