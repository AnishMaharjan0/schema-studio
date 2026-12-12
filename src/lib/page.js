/**
 * Page extraction. `extractPageData` is injected into the active tab with
 * chrome.scripting.executeScript — it must stay fully self-contained.
 */
import { absolute, toList } from "./util.js";

/* eslint-disable no-undef */
export function extractPageData() {
  const meta = {};
  document.querySelectorAll("meta").forEach((el) => {
    const key = (el.getAttribute("name") || el.getAttribute("property") || "").toLowerCase();
    if (key) meta[key] = (el.getAttribute("content") || "").trim();
  });

  const linkHref = (rel) => {
    const el = document.querySelector(`link[rel="${rel}"]`);
    return el ? el.getAttribute("href") || "" : "";
  };

  const clean = (value) =>
    String(value || "")
      .replace(/\s+/g, " ")
      .trim();

  const textOf = (el) => (el ? clean(el.textContent) : "");
  const h1 = [...document.querySelectorAll("h1")].map(textOf).filter(Boolean);
  const h2 = [...document.querySelectorAll("h2")].map(textOf).filter(Boolean).slice(0, 15);

  /* ---------- Existing JSON-LD ---------- */
  const blocks = [];
  document.querySelectorAll('script[type="application/ld+json"]').forEach((script) => {
    const raw = script.textContent || "";
    if (!raw.trim()) return;
    try {
      blocks.push(JSON.parse(raw));
    } catch (error) {
      try {
        const stripped = raw
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
        blocks.push(JSON.parse(stripped));
      } catch (ignored) {
        /* malformed block: skip */
      }
    }
  });

  const flat = [];
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    flat.push(node);
    Object.keys(node).forEach((key) => {
      if (key.charAt(0) === "@") return;
      walk(node[key]);
    });
  };
  blocks.forEach(walk);

  const ldTypes = [];
  flat.forEach((node) => {
    const type = node["@type"];
    if (Array.isArray(type)) type.forEach((t) => ldTypes.push(String(t)));
    else if (type) ldTypes.push(String(type));
  });
  const uniqueTypes = [...new Set(ldTypes)];
  const nodeOfType = (wanted) =>
    flat.find((node) => {
      const type = node["@type"];
      return Array.isArray(type) ? type.includes(wanted) : type === wanted;
    }) || null;

  const ldProduct = nodeOfType("Product");
  const ldRecipe = nodeOfType("Recipe");
  const ldBusiness =
    nodeOfType("LocalBusiness") || nodeOfType("Organization") || nodeOfType("ProfessionalService") || null;

  /* ---------- Images ---------- */
  let best = null;
  document.querySelectorAll("img").forEach((img) => {
    const src = img.currentSrc || img.src;
    if (!src || src.indexOf("data:") === 0) return;
    const width = img.naturalWidth || img.width || 0;
    const height = img.naturalHeight || img.height || 0;
    const area = width * height;
    if (!best || area > best.area || (area === 0 && best.area === 0)) {
      best = { url: src, width, height, alt: clean(img.getAttribute("alt")), area };
    }
  });

  const ogImage = meta["og:image"] || meta["og:image:secure_url"] || meta["twitter:image"] || "";
  const ogImageWidth = Number(meta["og:image:width"] || 0);
  const ogImageHeight = Number(meta["og:image:height"] || 0);

  /* ---------- Breadcrumb trail from JSON-LD ---------- */
  let breadcrumbs = [];
  flat.forEach((node) => {
    if (node["@type"] !== "BreadcrumbList" || !Array.isArray(node.itemListElement)) return;
    if (breadcrumbs.length) return;
    breadcrumbs = node.itemListElement.map((item) => ({
      name: clean(item.name || item.item?.name),
      url: typeof item.item === "string" ? item.item : item.item?.["@id"] || "",
    }));
  });

  /* ---------- Recipe ---------- */
  const stepText = (value) => {
    if (!value) return [];
    if (typeof value === "string") return clean(value).split(/(?:\r?\n)+/).map(clean).filter(Boolean);
    if (!Array.isArray(value)) return [];
    const output = [];
    value.forEach((step) => {
      if (!step) return;
      if (typeof step === "string") return output.push(clean(step));
      const type = String(step["@type"] || "");
      if (type === "HowToSection" && Array.isArray(step.itemListElement)) {
        step.itemListElement.forEach((child) => output.push(clean(child.text || child.name || "")));
        return;
      }
      output.push(clean(step.text || step.name || ""));
    });
    return output.filter(Boolean);
  };

  const propertyLines = (value) => {
    const rows = Array.isArray(value) ? value : value ? [value] : [];
    return rows
      .map((row) => {
        if (!row) return "";
        if (typeof row === "string") return clean(row);
        const name = clean(row.name || row.propertyID || "");
        const val = clean(row.value || row.unitText || "");
        return name && val ? `${name}: ${val}` : "";
      })
      .filter(Boolean);
  };

  const nutritionLines = (value) => {
    if (!value || typeof value !== "object") return [];
    const labels = {
      calories: "Calories",
      proteinContent: "Protein",
      carbohydrateContent: "Carbohydrates",
      fatContent: "Fat",
      saturatedFatContent: "Saturated fat",
      fiberContent: "Fiber",
      sugarContent: "Sugar",
      sodiumContent: "Sodium",
      cholesterolContent: "Cholesterol",
      servingSize: "Serving size",
    };
    return Object.keys(labels)
      .filter((key) => value[key])
      .map((key) => `${labels[key]}: ${clean(value[key])}`);
  };

  const recipe = ldRecipe
    ? {
        name: clean(ldRecipe.name),
        description: clean(ldRecipe.description),
        image: typeof ldRecipe.image === "string" ? ldRecipe.image : ldRecipe.image?.url || "",
        prepTime: ldRecipe.prepTime || "",
        cookTime: ldRecipe.cookTime || "",
        totalTime: ldRecipe.totalTime || "",
        yield: ldRecipe.recipeYield || "",
        category: ldRecipe.recipeCategory || "",
        cuisine: ldRecipe.recipeCuisine || "",
        ingredients: Array.isArray(ldRecipe.recipeIngredient) ? ldRecipe.recipeIngredient.map(clean) : [],
        instructions: stepText(ldRecipe.recipeInstructions),
        nutrition: nutritionLines(ldRecipe.nutrition).join("\n"),
        suitableForDiet: Array.isArray(ldRecipe.suitableForDiet)
          ? ldRecipe.suitableForDiet.map((diet) => String(diet).split("/").pop()).join(", ")
          : String(ldRecipe.suitableForDiet || "").split("/").pop(),
        published: ldRecipe.datePublished || "",
        modified: ldRecipe.dateModified || "",
        ratingValue: ldRecipe.aggregateRating?.ratingValue || "",
        reviewCount: ldRecipe.aggregateRating?.reviewCount || "",
      }
    : null;

  /* ---------- Product ---------- */
  const offer = ldProduct && ldProduct.offers ? (Array.isArray(ldProduct.offers) ? ldProduct.offers[0] : ldProduct.offers) : null;
  const product = ldProduct
    ? {
        name: clean(ldProduct.name),
        description: clean(ldProduct.description),
        sku: ldProduct.sku || "",
        mpn: ldProduct.mpn || "",
        gtin:
          ldProduct.gtin ||
          ldProduct.gtin13 ||
          ldProduct.gtin12 ||
          ldProduct.gtin8 ||
          ldProduct.gtin14 ||
          "",
        brand: typeof ldProduct.brand === "string" ? ldProduct.brand : ldProduct.brand?.name || "",
        category: clean(ldProduct.category || ""),
        specs: propertyLines(ldProduct.additionalProperty),
        price: offer?.price || offer?.lowPrice || "",
        currency: offer?.priceCurrency || "",
        availability: offer?.availability || "",
        ratingValue: ldProduct.aggregateRating?.ratingValue || "",
        reviewCount: ldProduct.aggregateRating?.reviewCount || "",
      }
    : null;

  /* ---------- FAQ ---------- */
  const faqNode = nodeOfType("FAQPage");
  const faqs =
    faqNode && Array.isArray(faqNode.mainEntity)
      ? faqNode.mainEntity.map((q) => ({
          q: clean(q.name),
          a: clean(q.acceptedAnswer?.text || ""),
        }))
      : [];

  /* ---------- Microdata fallback (recipes published without JSON-LD) ---------- */
  const microIngredients = [...document.querySelectorAll('[itemprop="recipeIngredient"], [itemprop="ingredients"]')]
    .map(textOf)
    .filter(Boolean);
  const microInstructions = [...document.querySelectorAll('[itemprop="recipeInstructions"] li, [itemprop="recipeInstructions"] p')]
    .map(textOf)
    .filter(Boolean);

  const priceMeta = meta["product:price:amount"] || meta["og:price:amount"] || "";
  const availabilityMeta = meta["product:availability"] || "";

  /* ---------- Contact details the page actually links ---------- */
  const tel = [...document.querySelectorAll('a[href^="tel:"]')]
    .map((a) => a.getAttribute("href") || "")
    .filter(Boolean);
  const emails = [...document.querySelectorAll('a[href^="mailto:"]')]
    .map((a) => a.getAttribute("href") || "")
    .filter(Boolean);

  const socialHosts = [
    "facebook.com",
    "instagram.com",
    "linkedin.com",
    "youtube.com",
    "twitter.com",
    "x.com",
    "tiktok.com",
    "pinterest.com",
    "yelp.com",
    "bbb.org",
    "g.page",
  ];
  const isShareLink = (href) => /sharer|share\?|\/share|intent\/(tweet|post)|addtoany|sharethis/i.test(href);
  const social = [...new Set(
    [...document.querySelectorAll("a[href]")]
      .map((a) => a.href)
      .filter((href) => href && !isShareLink(href) && socialHosts.some((host) => {
        try {
          const parsed = new URL(href);
          const name = parsed.hostname.replace(/^www\./, "");
          return name === host || name.endsWith(`.${host}`);
        } catch {
          return false;
        }
      }))
  )].slice(0, 12);

  /* ---------- Logo & address fallbacks ---------- */
  const logoImg = document.querySelector(
    'header img[src*="logo" i], img[alt*="logo" i], img[class*="logo" i], img[id*="logo" i], a[class*="logo" i] img'
  );
  const logo = logoImg ? logoImg.currentSrc || logoImg.src || "" : "";
  const addressEl = document.querySelector("address");
  const addressText = clean(addressEl ? addressEl.textContent : "");

  return {
    url: location.href,
    origin: location.origin,
    path: location.pathname,
    lang: document.documentElement.lang || "",
    title: clean(document.title),
    metaTitle: clean(meta["og:title"] || meta["twitter:title"] || document.title),
    description: clean(meta["description"] || ""),
    ogDescription: clean(meta["og:description"] || ""),
    canonical: linkHref("canonical"),
    keywords: (meta["keywords"] || "").split(",").map(clean).filter(Boolean),
    h1,
    h2,
    siteName: clean(meta["og:site_name"] || ""),
    ogType: meta["og:type"] || "",
    published: meta["article:published_time"] || "",
    modified: meta["article:modified_time"] || "",
    image: best,
    ogImage,
    ogImageWidth,
    ogImageHeight,
    ldBlocks: blocks,
    ldTypes: uniqueTypes,
    breadcrumbs,
    tel,
    emails,
    social,
    logo,
    addressText,
    businessNode: ldBusiness
      ? {
          name: clean(ldBusiness.name),
          telephone: String(ldBusiness.telephone || ""),
          priceRange: String(ldBusiness.priceRange || ""),
        }
      : null,
    product: product || (priceMeta ? { name: clean(document.title), price: priceMeta, availability: availabilityMeta } : null),
    recipe: recipe || (microIngredients.length
      ? { ingredients: microIngredients, instructions: microInstructions, name: clean(document.title) }
      : null),
    faqs,
    metaPrice: priceMeta,
    metaAvailability: availabilityMeta,
    wordCount: clean(document.body ? document.body.innerText : "").split(/\s+/).filter(Boolean).length,
  };
}
/* eslint-enable no-undef */

/* ------------------------------------------------------------------ */
/* Extraction -> editable page context                                 */
/* ------------------------------------------------------------------ */

export function contextFromPage(page, profile) {
  const p = page || {};
  const images = {
    url: (p.image && p.image.url) || p.ogImage || "",
    alt: (p.image && p.image.alt) || (p.h1 || [])[0] || p.metaTitle || "",
    width: (p.image && p.image.width) || p.ogImageWidth || 0,
    height: (p.image && p.image.height) || p.ogImageHeight || 0,
  };

  const recipe = p.recipe || {};
  const product = p.product || {};

  return {
    url: p.canonical || p.url || "",
    seoTitle: p.title || p.metaTitle || "",
    seoDescription: p.description || p.ogDescription || "",
    image: images.url,
    imageAlt: images.alt,
    imageWidth: images.width || 0,
    imageHeight: images.height || 0,
    keywords: (p.keywords || []).length ? p.keywords : profile.business.alternateNames || [],
    h1: (p.h1 || [])[0] || "",

    productName: product.name || (p.h1 || [])[0] || p.title || "",
    price: product.price || p.metaPrice || "",
    currency: product.currency || profile.commerce.currency || "",
    availability: product.availability || p.metaAvailability || "",
    sku: product.sku || "",
    mpn: product.mpn || "",
    gtin: product.gtin || "",
    brand: product.brand || profile.business.name || "",
    category: product.category || "",
    specs: (product.specs || []).join("\n"),

    recipeName: recipe.name || (p.h1 || [])[0] || p.title || "",
    prepTime: recipe.prepTime || "",
    cookTime: recipe.cookTime || "",
    totalTime: recipe.totalTime || "",
    servings: recipe.yield || "",
    recipeYield: recipe.yield || "",
    recipeCategory: recipe.category || "",
    recipeCuisine: recipe.cuisine || "",
    ingredients: (recipe.ingredients || []).join("\n"),
    instructions: (recipe.instructions || []).join("\n"),
    nutrition: recipe.nutrition || "",
    suitableForDiet: recipe.suitableForDiet || "",
    published: recipe.published || p.published || "",
    modified: recipe.modified || p.modified || "",
    ratingValue: recipe.ratingValue || product.ratingValue || "",
    reviewCount: recipe.reviewCount || product.reviewCount || "",

    faqs: (p.faqs || []).map((f) => `${f.q} > ${f.a}`).join("\n"),

    serviceSlug: "",
    cityKey: "",
    locationName: "",
  };
}

export function contextForManual(url, profile) {
  let path = "/";
  try {
    path = new URL(url).pathname;
  } catch {
    path = "/";
  }
  const guessTitle = path === "/" ? "Homepage" : path;
  return {
    ...contextFromPage({}, profile),
    url,
    seoTitle: guessTitle,
    h1: guessTitle,
  };
}

export function keywordList(context) {
  return toList(context.keywords);
}

export function absoluteImage(context, fallbackBase) {
  return absolute(context.image, fallbackBase);
}
