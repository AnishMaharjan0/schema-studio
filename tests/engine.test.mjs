/**
 * Engine tests. Plain Node (no browser, no chrome.*):
 *   node tests/engine.test.mjs
 *
 * Covers the five builders, detection, validation and snippet exports.
 */
import assert from "node:assert/strict";
import { buildSchema } from "../src/lib/builders.js";
import { detectPageType } from "../src/lib/detect.js";
import { contextForManual, contextFromPage } from "../src/lib/page.js";
import { newProfile, normaliseProfile } from "../src/lib/profile.js";
import { liquidSnippet, phpSnippet, scriptTag } from "../src/lib/snippets.js";
import { validateSchema } from "../src/lib/validate.js";

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ok   ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.log(`  FAIL ${name}`);
    console.log(`       ${error.message.split("\n")[0]}`);
  }
}

/* ------------------------------------------------------------------ */
/* Fixture                                                             */
/* ------------------------------------------------------------------ */

function fixture() {
  const profile = newProfile("rightstepflooring.com");
  Object.assign(profile.business, {
    type: "HomeAndConstructionBusiness",
    name: "Right Step Flooring",
    legalName: "Right Step Flooring LLC",
    description:
      "Hardwood, LVP and tile flooring installation, refinishing and repair for homes across the Triangle.",
    slogan: "Flooring done right",
    phone: "+1-919-275-5663",
    email: "hello@rightstepflooring.com",
    priceRange: "$$",
    logo: "https://rightstepflooring.com/logo.png",
    image: "https://rightstepflooring.com/hero.jpg",
    address: {
      street: "123 Main St",
      city: "Hillsborough",
      region: "NC",
      postal: "27278",
      country: "US",
    },
    geo: { lat: "36.0754", lng: "-79.0997" },
    hasMap: "https://www.google.com/maps?cid=123",
    kgmid: "/g/11hf774gnt",
    foundingDate: "2014",
    sameAs: ["https://facebook.com/rightstep", "https://instagram.com/rightstep"],
    award: "Best of Hillsborough 2024",
    credential: {
      name: "NWFA Certified",
      category: "certification",
      url: "https://nwfa.org",
      recognizedBy: { name: "National Wood Flooring Association", url: "https://nwfa.org" },
    },
    rating: { enabled: true, ratingValue: "4.9", reviewCount: "212", bestRating: 5 },
    serviceArea: {
      postalCodes: ["27278", "27514"],
      cities: [
        {
          name: "Chapel Hill",
          city: "Chapel Hill",
          region: "NC",
          type: "City",
          wikipedia: "Chapel_Hill,_North_Carolina",
          wikidata: "Q1008927",
          lat: "35.9132",
          lng: "-79.0558",
        },
        {
          name: "Durham",
          city: "Durham",
          region: "NC",
          type: "City",
          wikipedia: "Durham,_North_Carolina",
          wikidata: "Q49229",
          lat: "35.9940",
          lng: "-78.8986",
        },
      ],
    },
    founders: [{ name: "Dana Reed", jobTitle: "Owner", sameAs: ["https://linkedin.com/in/danareed"] }],
    offerCatalog: [
      { name: "Hardwood Installation", url: "https://rightstepflooring.com/services/hardwood/", description: "Solid and engineered." },
      { name: "LVP Installation", url: "https://rightstepflooring.com/services/lvp/", description: "Waterproof planks." },
    ],
    alternateNames: ["flooring company hillsborough nc", "hardwood floor installer"],
    parentOrganization: { name: "Right Step Holdings", url: "https://rightstepholdings.com" },
  });
  profile.topics.about = [
    { name: "Hardwood flooring", wikipedia: "Hardwood", wikidata: "Q11457", po: "Hardwood" },
    { name: "Flooring", wikipedia: "Flooring", wikidata: "Q11462", po: "Flooring" },
    { name: "Floor installation", wikipedia: "Floor", wikidata: "Q11463", po: "Floor" },
  ];
  profile.topics.mentions = [{ name: "Renovation", wikipedia: "Renovation", wikidata: "Q2144402", po: "" }];
  profile.topicRules = [
    {
      match: ["walnut"],
      kind: "about",
      scope: "product",
      name: "Walnut",
      wikipedia: "Walnut",
      wikidata: "Q155235",
      po: "Walnut",
    },
  ];
  profile.services = [
    {
      name: "Hardwood Floor Installation",
      slug: "hardwood",
      url: "https://rightstepflooring.com/services/hardwood/",
      description: "Solid and engineered hardwood installation.",
      serviceType: "Hardwood installation",
      topicsAbout: [],
      topicsMentions: [],
      additionalTypes: [],
      alternateNames: ["hardwood floor installation hillsborough"],
    },
  ];
  profile.patterns = [{ match: "startsWith", value: "/flooring/", type: "location", priority: 30, label: "Flooring city pages" }];
  return profile;
}

function pageContext(profile, overrides) {
  return {
    ...contextFromPage(
      {
        url: "https://rightstepflooring.com/",
        canonical: "https://rightstepflooring.com/",
        title: "Right Step Flooring | Hardwood & LVP Installation",
        description:
          "Hardwood, LVP and tile flooring installation, refinishing and repair for homes across the Triangle.",
        h1: ["Right Step Flooring"],
        keywords: ["flooring company hillsborough nc"],
        image: { url: "https://rightstepflooring.com/hero.jpg", alt: "Hardwood floor", width: 1600, height: 1200 },
      },
      profile
    ),
    ...overrides,
  };
}

/* ------------------------------------------------------------------ */
/* Tests                                                               */
/* ------------------------------------------------------------------ */

console.log("\nSchema Studio engine tests\n");

const profile = fixture();
const graph = (schema) => schema["@graph"] || [];
const typeList = (node) => (Array.isArray(node?.["@type"]) ? node["@type"] : node?.["@type"] ? [node["@type"]] : []);
const findNode = (schema, type) => graph(schema).find((node) => typeList(node).includes(type));
const findById = (schema, id) => graph(schema).find((node) => node["@id"] === id);
const resolveRef = (schema, value) => (value && value["@id"] ? findById(schema, value["@id"]) || value : value);
const assertNode = (schema, type) => {
  assert.equal(schema["@context"], "https://schema.org");
  assert.ok(Array.isArray(schema["@graph"]) && schema["@graph"].length >= 3, "missing @graph");
  if (type) assert.ok(graph(schema).some((node) => typeList(node).includes(type)), `missing ${type}`);
  assert.doesNotThrow(() => JSON.stringify(schema));
  assert.ok(!JSON.stringify(schema).includes("undefined"));
  assert.ok(!JSON.stringify(schema).includes("[object Object]"));
};

test("homepage: LocalBusiness + WebSite + WebPage graph", () => {
  const ctx = pageContext(profile, { includeRating: false });
  const schema = buildSchema("homepage", normaliseProfile(profile), ctx);
  assertNode(schema);
  const business = findNode(schema, "HomeAndConstructionBusiness");
  const website = findNode(schema, "WebSite");
  const webpage = findNode(schema, "WebPage");
  assert.ok(business && website && webpage, "missing core nodes");
  assert.equal(webpage.mainEntity["@id"], business["@id"]);
  assert.equal(webpage.isPartOf["@id"], website["@id"]);
  assert.equal(business.identifier.propertyID, "kgmid");
  assert.ok(business.hasOfferCatalog.itemListElement.length === 2);
  const shape = business.areaServed.find((area) => area["@type"] === "GeoShape");
  assert.ok(shape.postalCode.length === 2);
  assert.ok(business.founder[0].name === "Dana Reed");
  assert.equal(business.aggregateRating, undefined, "rating must stay off by default");
});

test("homepage: rating only appears when explicitly enabled", () => {
  const ctx = pageContext(profile, { includeRating: true });
  const schema = buildSchema("homepage", normaliseProfile(profile), ctx);
  const business = findNode(schema, "HomeAndConstructionBusiness");
  assert.equal(business.aggregateRating.ratingValue, 4.9);
  assert.equal(business.aggregateRating.reviewCount, 212);
});

test("service: Service with resolved provider, breadcrumb and about graph", () => {
  const ctx = pageContext(profile, {
    url: "https://rightstepflooring.com/services/hardwood/",
    seoTitle: "Hardwood Floor Installation in Hillsborough, NC",
    h1: "Hardwood Floor Installation",
    serviceSlug: "hardwood",
  });
  const service = profile.services[0];
  const schema = buildSchema("service", normaliseProfile(profile), ctx, service);
  assertNode(schema, "Service");
  const main = findNode(schema, "Service");
  assert.equal(main.name, "Hardwood Floor Installation");
  assert.ok(resolveRef(schema, main.provider).name);
  const webpage = findNode(schema, "WebPage");
  const breadcrumb = findNode(schema, "BreadcrumbList");
  assert.equal(webpage.mainEntity["@id"], main["@id"]);
  assert.ok(breadcrumb.itemListElement.length >= 3);
  assert.ok(main.about.length >= 3);
  assert.ok(main.alternateName.includes("hardwood floor installation hillsborough"));
});

test("location: city resolved from profile adds entity, geo and offers", () => {
  const ctx = pageContext(profile, {
    url: "https://rightstepflooring.com/areas-we-serve/chapel-hill-nc/",
    seoTitle: "Flooring Installation in Chapel Hill, NC",
    cityKey: "Chapel Hill",
    locationName: "Chapel Hill, NC",
  });
  const schema = buildSchema("location", normaliseProfile(profile), ctx);
  assertNode(schema, "HomeAndConstructionBusiness");
  const main = findNode(schema, "HomeAndConstructionBusiness");
  const city = findById(schema, main.areaServed["@id"]);
  assert.equal(city["@type"], "City");
  assert.equal(city.address.addressLocality, "Chapel Hill");
  assert.ok(city.geo.latitude);
  assert.equal(main.makesOffer[0].itemOffered["@type"], "Service");
  assert.ok(main.branchOf["@id"]);
  assert.ok(main.alternateName.some((name) => /Chapel Hill/i.test(name)));
  const breadcrumb = findNode(schema, "BreadcrumbList");
  assert.ok(breadcrumb.itemListElement.length >= 3);
});

test("recipe: HowToStep nodes, ISO durations and no fabricated rating", () => {
  const ctx = pageContext(profile, {
    url: "https://rightstepflooring.com/recipes/walnut-toast/",
    seoTitle: "Walnut and Ricotta Toast",
    recipeName: "Walnut and Ricotta Toast",
    ingredients: "Sourdough\nRicotta\nWalnuts\nHoney",
    instructions: "Toast the bread.\nSpread the ricotta.\nTop with walnuts and honey.",
    servings: "2",
    nutrition: "Calories: 320\nProtein: 12 g",
    suitableForDiet: "Vegetarian",
    includeRating: false,
  });
  const schema = buildSchema("recipe", normaliseProfile(profile), ctx);
  assertNode(schema, "Recipe");
  const main = findNode(schema, "Recipe");
  assert.equal(main.recipeInstructions.length, 3);
  assert.ok(main.recipeInstructions.every((step) => step["@type"] === "HowToStep"));
  assert.match(main.prepTime, /^PT/);
  assert.match(main.totalTime, /^PT/);
  assert.equal(main.recipeYield, "2 Servings");
  assert.equal(main.aggregateRating, undefined);
  assert.ok(main.recipeCategory);
  assert.equal(main.nutrition.calories, "320");
  assert.match(String(main.suitableForDiet), /VegetarianDiet/);
});

test("product: offer, shipping, returns and title-driven topic rule", () => {
  const configured = normaliseProfile(profile);
  configured.commerce.shipping = {
    min: 0,
    max: 15,
    currency: "USD",
    description: "Calculated at checkout",
    country: "US",
  };
  const ctx = pageContext(configured, {
    url: "https://rightstepflooring.com/products/walnut-plank/",
    seoTitle: "Walnut Plank Flooring",
    productName: "Walnut Plank Flooring",
    price: "9.75",
    currency: "USD",
    sku: "WP-100",
    gtin: "0123456789012",
    category: "Hardwood flooring",
    specs: "Material: Solid walnut\nThickness: 3/4 in",
    faqs: "Is it solid wood? > Yes, 3/4 inch solid walnut.",
    includeRating: true,
  });
  const schema = buildSchema("product", configured, ctx);
  assertNode(schema, "Product");
  const main = findNode(schema, "Product");
  const offer = resolveRef(schema, main.offers);
  assert.equal(offer.price, 9.75);
  assert.equal(main.gtin, "0123456789012");
  assert.ok(offer.shippingDetails);
  assert.ok(offer.hasMerchantReturnPolicy);
  const webpage = findNode(schema, "ItemPage");
  const faq = findById(schema, webpage.hasPart[0]["@id"]);
  assert.equal(faq["@type"], "FAQPage");
  assert.equal(faq.mainEntity.length, 1);
  assert.ok(webpage.about.some((topic) => topic.name === "Walnut"));
  assert.equal(main.material, "Solid walnut");
  assert.ok(main.additionalProperty.length === 1);
  assert.ok(main.manufacturer.name === "Right Step Holdings");
});

test("product: shipping is omitted until it is configured", () => {
  const ctx = pageContext(profile, {
    url: "https://rightstepflooring.com/products/oak/",
    productName: "Oak Plank",
    price: "7.10",
  });
  const schema = buildSchema("product", normaliseProfile(profile), ctx);
  const main = findNode(schema, "Product");
  const offer = resolveRef(schema, main.offers);
  assert.equal(offer.shippingDetails, undefined);
});

test("product: invalid GTIN is dropped, never emitted", () => {
  const ctx = pageContext(profile, {
    url: "https://rightstepflooring.com/products/oak/",
    productName: "Oak Plank",
    price: "7.10",
    gtin: "12345",
  });
  const schema = buildSchema("product", normaliseProfile(profile), ctx);
  const main = findNode(schema, "Product");
  assert.equal(main.gtin, undefined);
});

test("detection: root URL is a homepage", () => {
  const result = detectPageType({ url: "https://rightstepflooring.com/", page: null, profile });
  assert.equal(result.type, "homepage");
});

test("detection: saved rule outranks heuristics", () => {
  const result = detectPageType({
    url: "https://rightstepflooring.com/flooring/durham/",
    page: null,
    profile,
  });
  assert.equal(result.type, "location");
  assert.equal(result.source, "rule");
  assert.equal(result.confidence, 100);
});

test("detection: city in the URL wins", () => {
  const result = detectPageType({
    url: "https://rightstepflooring.com/areas-we-serve/durham-nc/",
    page: null,
    profile,
  });
  assert.equal(result.type, "location");
});

test("detection: product signals beat a generic page", () => {
  const result = detectPageType({
    url: "https://rightstepflooring.com/products/walnut-plank/",
    page: { ogType: "product", price: "9.75", ldTypes: ["Product"] },
    profile,
  });
  assert.equal(result.type, "product");
});

test("detection: service path matches a saved service", () => {
  const result = detectPageType({
    url: "https://rightstepflooring.com/services/hardwood/",
    page: null,
    profile,
  });
  assert.equal(result.type, "service");
});

test("validation: complete homepage scores well", () => {
  const ctx = pageContext(profile, { includeRating: false });
  const schema = buildSchema("homepage", normaliseProfile(profile), ctx);
  const report = validateSchema(schema, "homepage", ctx);
  assert.ok(report.total > 10);
  assert.ok(report.score >= 80, `expected >= 80, got ${report.score}`);
  assert.equal(report.failed, 0, report.checks.filter((c) => c.status === "fail").map((c) => c.label).join(", "));
});

test("validation: product without a price fails", () => {
  const ctx = pageContext(profile, {
    url: "https://rightstepflooring.com/products/oak/",
    productName: "Oak Plank",
    price: "",
  });
  const schema = buildSchema("product", normaliseProfile(profile), ctx);
  const report = validateSchema(schema, "product", ctx);
  const price = report.checks.find((c) => c.id === "price");
  assert.equal(price.status, "fail");
});

test("snippets: PHP, Liquid and JSON export all embed the schema", () => {
  const ctx = pageContext(profile, {});
  const schema = buildSchema("homepage", normaliseProfile(profile), ctx);
  const php = phpSnippet(schema, "homepage", ctx);
  const liquid = liquidSnippet(schema, "homepage", ctx);
  const json = scriptTag(schema);
  assert.match(php, /add_action\( 'wp_head'/);
  assert.match(php, /is_front_page/);
  assert.match(liquid, /application\/ld\+json/);
  assert.match(json, /^<script type="application\/ld\+json">/);
  assert.ok(php.includes('"@type": "HomeAndConstructionBusiness"'));
});

test("manual context: URL-only build still produces valid schema", () => {
  const blank = newProfile("example.com");
  const ctx = contextForManual("https://example.com/services/consulting/", blank);
  const schema = buildSchema("service", blank, ctx, null);
  const main = findNode(schema, "Service");
  assert.ok(main);
  assert.ok(main.name);
  assert.doesNotThrow(() => JSON.stringify(schema));
});

test("empty profile: no crash and no undefined keys", () => {
  ["homepage", "service", "location", "recipe", "product"].forEach((type) => {
    const blank = newProfile("example.com");
    const ctx = contextForManual("https://example.com/", blank);
    const schema = buildSchema(type, blank, ctx, null);
    assert.ok(Array.isArray(schema["@graph"]), `${type} has no @graph`);
    assert.ok(schema["@graph"].length >= 3, `${type} graph too small`);
    assert.ok(!JSON.stringify(schema).includes("undefined"), `${type} leaks undefined`);
  });
});

/* ------------------------------------------------------------------ */

console.log(`\n${passed} passed, ${failures.length} failed\n`);
if (failures.length) {
  failures.forEach(({ name, error }) => {
    console.log(`\n${name}\n${error.stack}\n`);
  });
  process.exit(1);
}
