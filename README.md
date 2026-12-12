# Schema Studio

A Chrome extension that reads the page you are on, detects which kind of page it is from the URL, and builds production-ready JSON-LD for **homepages, service pages, location pages, recipes and products** — using a business profile you fill in once per domain.

Every document is a linked `@graph`, not a single flat object: the business, WebSite, WebPage, breadcrumb, images, city, offers, FAQ and content node all reference each other by `@id`, so Google reads one entity instead of several disconnected ones.

No build step, no dependencies, no network calls. Load the folder unpacked and it runs.

---

## Install

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select this folder (`schema creator`).
4. Pin **Schema Studio** to the toolbar.

The toolbar popup and the full-tab workspace (`↗` icon in the header, or `app.html?full=1`) are the same app against the same saved data.

---

## Quick start

1. Open any page on your site and click the extension.
2. The **Generate** screen shows what was detected, how confident it is, and why.
3. If this domain has no profile yet, open **Business** and fill in the essentials: name, address, phone, logo, hours. This is saved per domain and reused by every page type.
4. The JSON-LD is already built. Edit the page title, description, image or keywords if the auto-fill is off — the preview updates as you type.
5. **Copy** copies a complete `<script type="application/ld+json">` block. **JSON** downloads the raw document. **Deploy…** opens WordPress PHP, Shopify Liquid and raw JSON snippets. **Inject (test)** writes the block into the live page so you can run it through Google's Rich Results Test without deploying.

---

## How the page type is detected

Detection runs in a fixed order, most trustworthy first:

1. **A saved rule** for this site — created in **Patterns**, always wins (100% confidence).
2. **What the page declares** — existing JSON-LD (`Product`, `Recipe`, `Service`, `Organization`), `og:type`, product price meta.
3. **URL structure** — `/products/…`, `/recipes/…`, `/areas-we-serve/<city>/`, `/services/…`, path depth.
4. **Wording** — the title and H1 ("buy", "ingredients", "installation in Durham").

Signals are scored and the winner is shown with its confidence and the signals that fired. Every result can be overridden with the **Page type** selector; the fields, schema and validation all follow the override.

---

## The five page types

Each builder mirrors one of the reference implementations this project was based on, then folds it into one `@graph`.

| Type | Emits | Pattern source |
| --- | --- | --- |
| **Homepage** | `LocalBusiness` + `WebSite` + `WebPage`, `identifier` (kgmid), `areaServed` with postal-code `GeoShape` + city entities, `hasOfferCatalog`, founders, credential, hours, `about` / `mentions` / `additionalType` topic graph | Optimum HR / Right Step Flooring homepage docs |
| **Service** | `Service` + provider `LocalBusiness` + `WebSite` + `WebPage` + `BreadcrumbList`, `alternateName` query variants, `areaServed`, `availableChannel`, `termsOfService`, topic graph, optional `FAQPage` | Payroll service page doc |
| **Location** | Branch `LocalBusiness` + parent business node + `City` (address + geo + `sameAs` + `hasMap`) + `WebSite` + `WebPage` + `BreadcrumbList`, `branchOf`, `makesOffer` → `Service`, hub-city → page-city alternate names, optional `FAQPage` | Right Step Flooring location doc |
| **Recipe** | `Recipe` + `HowToStep` / `HowToSection` nodes, ISO 8601 times with category fallbacks, ingredient list, `NutritionInformation`, `suitableForDiet`, author + publisher + `WebSite` + `WebPage` + breadcrumb, optional `FAQPage` | Dynamic Recipe doc |
| **Product** | `Product` + `Offer` (price, currency, availability, `priceValidUntil`), shipping/returns (when configured), first-class `color` / `material` / `size` / `pattern` / `weight`, `additionalProperty`, brand/SKU/MPN/GTIN, `ItemPage` + breadcrumb, optional `FAQPage` | Peter Augustus product doc |

### The shared `@graph`

- **One business node.** Pages reference `#business` instead of duplicating NAP, hours and `sameAs` five times.
- **`WebSite` + `WebPage`.** `publisher`, `isPartOf`, `mainEntity` and `breadcrumb` all resolve inside the same graph — no dangling `@id`s.
- **Images are `ImageObject`s** with `caption`, `width` and `height`, linked from the entity and as `primaryImageOfPage`.
- **`FAQPage` is a real node** linked from `WebPage.hasPart`, not a half-shaped object.
- **Breadcrumbs are complete lists** (Home → each ancestor path → the page), not a single crumb.
- **Location pages define both nodes**: the city branch and the main business it is `branchOf`, so `founder.worksFor`, `publisher` and `branchOf` never point at nothing.

### Details worth knowing

- **Ratings are opt-in.** No `aggregateRating` is ever fabricated. The Include aggregateRating checkbox is off by default, and validation fails a rating with no review count. Only enable it when the rating and count are visible on the page.
- **GTIN is validated.** Only 8, 12, 13 or 14 digits are emitted; anything else is dropped rather than shipping an invalid barcode.
- **Shipping/returns are honest.** `shippingDetails` appears only once shipping is configured in **Business → Commerce**. Returns default to a 30-day finite window.
- **Specs become real properties.** `Material: Solid walnut` becomes `material`; `Weight: 12 lb` becomes a `QuantitativeValue`. Anything schema.org has no field for stays as an `additionalProperty`.
- **Fix or omit.** Every value must be a real business fact. Empty fields are stripped from the output, never emitted as `""` or `undefined`.

---

## Business profile

Saved once per domain in `chrome.storage.local` and shared by every page type:

- **Identity** — name, legal name, schema type, slogan, description, phone, email, price range, language, logo, image
- **Address, geo & identifiers** — full NAP, coordinates, Google Maps URL, kgmid, Maps CID, founding date, award, credential
- **Opening hours / founders / service area** — one row per block, city entity with Wikipedia, Wikidata, lat/lng
- **Services** — name, slug, URL, description (drives service pages and the homepage offer catalog)
- **Offer catalog** — homepage `hasOfferCatalog` rows
- **Trust signals** — `sameAs` profiles, rating policy
- **Commerce** — currency, condition, price validity, shipping, handling/transit days, returns
- **Backup** — export every profile as JSON, import one back

**Import from page** reads the `LocalBusiness` / `Organization` / `WebSite` JSON-LD already on the live page and fills the profile from it — useful for migrating an existing site.

---

## Entities and keyword rules

**Entities** holds your `about` and `mentions` topics. Each becomes a `Thing` with `sameAs` links to Wikipedia and Wikidata plus a matching ProductOntology `additionalType` — the parallel list the reference docs use.

**Keyword rules** reproduce the conditional pattern from the docs: *if the title contains X, add entity Y* (scope: all / product / recipe / service / location). The product doc's walnut/angus/ribeye cut rules are exactly this.

---

## Patterns

Rules match the path, host or full URL (starts with, contains, equals, regex), run highest-priority first, and override every heuristic. **From current URL** adds a rule for the current path prefix; the **Test a URL** box runs detection against the saved profile without leaving the page.

---

## Validation

The **Validation** tab scores the generated document 0–100 and lists every check with a fix. Groups:

- **Structure** — valid JSON, `@context`, linked `@graph`, `@type`, absolute canonical URL, `WebPage` URL, `WebSite`, `mainEntityOfPage`, breadcrumb resolution, crawlable image, logo `ImageObject`, `primaryImageOfPage`
- **Content** — name, description length, keyword variants, entity graph (`about` / `knowsAbout`), `sameAs`, `ContactPoint`, Google identifier
- **Rich results** — rating verifiability and visibility
- **Type specific** — NAP/geo/hours/area/catalog (local), provider/area/channel (service), city/offers/hierarchy (location), ingredients/steps/times/author/yield/nutrition/diet (recipe), price/currency/availability/GTIN/SKU/brand/merchant/specs (product)

Anything red is worth fixing before shipping; amber items are judgement calls.

---

## Deploy

**Deploy…** produces:

- **WordPress PHP** — a `wp_head` hook with the correct guard (`is_front_page`, `is_product`, `is_singular('post')` or an exact-URL match), ready for a child theme or WPCode.
- **Shopify Liquid** — guarded by `request.page_type`, ready for `theme.liquid`.
- **JSON-LD** — the raw `<script>` block.

The exports embed the current snapshot. The UI tells you which keys to swap for live CMS values (SEO title, meta description, featured image) to make them dynamic — exactly the fallback strategy the reference docs use.

---

## Permissions and privacy

- `storage` — saves profiles in your browser.
- `scripting`, `tabs`, `activeTab`, host access — needed to read the current page and to inject a test block.
- Nothing is uploaded. There is no analytics, no remote config and no API key.

---

## Development

Vanilla ES modules, no bundler. Everything runs as-is.

```
node tests/engine.test.mjs   # builders, detection, validation, snippets (no browser)
node tests/ui.smoke.mjs      # optional: headless Chrome drives the real UI
```

The engine test needs only Node 18+. The UI smoke test serves the folder locally, launches headless Chrome through the DevTools protocol, clicks through every view, edits the profile, switches page type and opens the deploy dialog — and fails on any page exception. Set `CHROME_PATH` if Chrome is not in a standard location.

### File map

```
manifest.json          MV3 manifest
app.html               app shell (popup + full tab)
styles.css             interface
src/lib/util.js        shared pure helpers
src/lib/profile.js     profile model, entity helpers, JSON-LD import
src/lib/detect.js      URL-pattern detection and scoring
src/lib/page.js        in-page extractor + page → context mapping
src/lib/builders.js    the five schema builders
src/lib/validate.js    checks and readiness score
src/lib/snippets.js    JSON-LD / PHP / Liquid exports
src/lib/storage.js     chrome.storage (localStorage fallback)
src/ui/app.js          views, bindings, actions
tests/                 engine + browser smoke tests
icons/                 toolbar icons
```

`extractPageData` in `src/lib/page.js` is serialised and injected into the tab by Chrome. Keep it self-contained — no imports, no outer variables.

---

## Known limitations

- The profile is keyed by host, so `www.` and bare domains share one profile but subdomains do not.
- Recipes/products rely on the title, H1 and existing markup; pages that render content client-side may still need manual entry (the form is always editable).
- Snippets are static snapshots. For a fully dynamic build, wire the marked keys to your CMS at render time.
- Injection is for testing only — it is removed on reload and never persisted.
