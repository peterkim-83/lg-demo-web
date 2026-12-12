# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary users:** North America B2B commercial appliance partners — multifamily residential developers, hospitality and boutique hotel procurement teams, senior living and ADA housing operators, architects, and MEP engineers — evaluating LG Electronics commercial appliances through a partner portal demo.
- **Situation & job to be done:** Partners arrive with real project constraints (unit mix counts, architectural alcoves, ventless/no-duct retrofits, acoustic dBA caps, ADA compliance, competitor spec schedules, and budget ceilings) and need to move seamlessly from ambiguous project scoping to verified LG model selection, competitor crosswalk or value engineering, multi-unit BOM and USD volume/suite quoting, stakeholder export, and engineering consultation booking.
- **Secondary demo context:** LG North America B2B presenters demonstrating the partner experience in live or offline sessions, using foldable studio controls that stay tucked away during partner-facing walkthroughs.

## Product Purpose

LG North America B2B A2UI Studio (`#view-uc7` in `lg-demo-web`) demonstrates how B2B partners can resolve complex commercial appliance procurement decisions in a single conversational and adaptive UI workspace rather than navigating static catalogs and disconnected spreadsheets.

**Success means** proving to B2B stakeholders that verified catalog data paired with an adaptive decision workflow can translate complex real-world project constraints (MEP, clearances, ADA, competitor RFP value engineering, and multi-unit suite BOMs) into accurate, shareable USD quotes and consultation bookings with zero hallucination and natural decision momentum.

## Positioning

Unlike static B2B e-commerce catalogs or generic text-only chatbots, UC7 pairs a 3-tier grounded orchestration pipeline (`Decision-1` discrete triage, `gpt-5.4-mini` strict semantic slot extraction, and `gpt-6-luna` A2UI v1.0 streaming with deterministic fast-return boundaries) directly against verified Skulytics/SQLite appliance records (332 LG SKUs / 261 active and 195 competitor reference SKUs across 7 brands). Competitor specification deltas, multi-unit suite discounts, freight metrics, and energy TCO are computed deterministically, and the same A2UI v1.0 workflow runs with full parity in both Local Preset (offline) and Live OCI FastAPI modes.

## Operating Context

- **Host & scope boundary:** Lives as `#view-uc7` inside the `lg-demo-web` web application hosted on Firebase Hosting (`peter-demo-web`). Scope for this `PRODUCT.md` is strictly UC7; UC1–UC6, `public/style.css`, and `voice-poc` remain isolated and untouched.
- **Market, locale, and currency:** North America B2B only — `en-US` interface and `USD` pricing exclusively.
- **Target environment:** Desktop B2B workspaces and presentation displays (`1280×720`, `1440×900`, `1920×1080`).
- **Adaptive 10-stage decision flow:** `Concierge` → `Guided Intake (clarify)` / `Guided Narrowing (narrow)` / `Spec Trade-Off (tradeoff)` / `Catalog Scope (out_of_scope)` → `Product Discovery` / `Competitor Crosswalk` / `Spec Inspector` / `Comparison Matrix` / `Pareto Map` / `Suite Elevation` / `Unit-Mix Suite BOM` / `Multi-Brand RFP VE` → `USD Quote` → `Consultation Booking`.
- **Stakeholder artifacts & rituals:** Buyers export active workspace outputs directly as Gmail/Outlook-safe inline HTML email tables, structured plain text, or standalone print/PDF-ready `.html` Quick Pages, and schedule engineering consultations with explicit English date selection. Demo controls (`Local Preset` / `Live OCI FastAPI`, `Live Skulytics`, `</> Stream` protocol inspector) fold out of view for clean partner presentation.

## Capabilities and Constraints

- **In-scope catalog (4 LG commercial appliance categories only):**
  - Cooking (`86` active SKUs: 30"/36" induction, gas, dual-fuel, built-in/slide-in, hoods, microwaves)
  - Washers & Dryers (`99` active SKUs: including 17 ventless/heat-pump models, 24" compact, 27" stack, WashTower, ADA)
  - Refrigeration (`55` active SKUs: including 36" counter-depth/zero-clearance, 90° door-swing clearances, ADA, kWh/yr)
  - Dishwashers (`21` active SKUs: including `<=42 dBA` quiet models, QuadWash/TrueSteam, ADA)
- **Out-of-scope guard:** TVs (OLED/QNED/Commercial Displays), HVAC (PTAC/VRF), vacuums, laptops (`gram`), monitors, and small countertop appliances are outside catalog scope and must be deterministically deflected (or transparently disclosed in mixed requests) without LLM fabrication.
- **Deterministic commercial math:** Volume discount tiers (`5–9` units: 5%, `10–19`: 10%, `20–49`: 15%, `50+`: 18%) plus `+2%` multi-category suite discount (up to 20% total), installation options (`drop_ship`, `standard`, `white_glove`), warranty plans (`1yr`, `3yr`, `5yr`), optional site survey, `8.25%` tax, street-price savings (`retail_low_usd`), shipping weight/cubic-feet freight, and annual energy TCO (`$0.16/kWh`).
- **Technical & protocol constraints:** A2UI v1.0 (`@a2ui/web_core` + `@a2ui/lit`) with `lgB2bCatalog` (16 custom Shadow-DOM Lit components) under `STRICT_VALIDATION`; cache-first write-through SQLite persistence (`dataRetentionTtlSeconds=0`, upsert-only); Firebase Auth Bearer authentication for Live OCI FastAPI; zero client secret exposure; `#view-uc7` / `public/uc7-a2ui.css` isolation; quantitative multi-viewport Shadow-DOM audit gate (`.agents/skills/uc7-design-audit/SKILL.md`).
- **Explicitly undecided / deferred scope:** Tablet and mobile partner responsiveness is not currently required beyond desktop (`1280–1920`). Direct ERP/order placement and full Salesforce CRM write-back beyond consultation booking and the separate `salesforce-app/` prototype remain out of scope for the current demo.

## Brand Commitments

- **Product & brand identity:** **LG North America B2B A2UI Studio** (LG North America Commercial Desk).
- **Official LG B2B brand voice:** Authoritative, commercially dependable, technically exact, calm, and restrained — free of consumer hype, novelty tone, or unsubstantiated claims.
- **Data honesty commitment:** Never fabricate SKUs, dimensions, acoustic ratings, energy figures, rebates, or certifications; surface exact catalog values, explicit trade-off explanations, or scope boundaries instead.

## Evidence on Hand

- **Verified catalog & pricing data:** `public/uc7-a2ui-presets.mjs`, `scripts/sync_skulytics_sqlite.py`, and OCI SQLite master (`/data/uc7-a2ui/skulytics.db`) containing 332 LG SKUs (261 Active Non-Part), 195 competitor reference SKUs across 7 brands (GE, GE Profile, Samsung, Bosch, Whirlpool, Frigidaire, KitchenAid), and 2026 ThinQ promotional rebates.
- **Validated demo workflows:** 14 B2B preset scenarios (`UC7_PRESET_PROMPTS` in `public/uc7-a2ui-presets.mjs`) spanning guided hotel scoping, no-duct ventless retrofit, 36" counter-depth alcove fit, ADA quiet dishwashers, 30" all-electric induction, gallery & 2026 rebate inspection, Bosch crosswalk, 20-unit USD quote/freight, 3-model spec comparison, engineering consultation booking, 90-unit multi-family suite BOM, 40-unit multi-brand RFP VE, dishwasher price-vs-dBA Pareto map, and 4-piece kitchen elevation & finish harmony.
- **Live codebase & verification suite:** `public/index.html` (`#view-uc7`), `public/uc7-a2ui.css`, `public/uc7-a2ui-catalog.mjs`, `public/uc7-a2ui-demo.mjs`, `public/uc7-a2ui-export.mjs`, `server/uc7_a2ui.py`, `docs/uc7-a2ui-architecture.md`, `docs/uc7-a2ui-design-spec.md`, `.agents/skills/uc7-design-audit/SKILL.md`, `tests/test_uc7_a2ui.py`, and `tests/uc7-a2ui-demo.test.mjs`.
- **Absences not to fabricate:** No real customer testimonials, partner logos, published client case studies, live warehouse inventory/lead-time feeds, or third-party analyst quotes exist in the repository — never invent them.

## Product Principles

1. **Business-grade stability without dated stiffness:** Deliver the trustworthy composure expected of an LG enterprise partner portal while eliminating clunky, legacy B2B catalog friction.
2. **Natural, coherent decision momentum:** Guide buyers fluidly from open project requirements through narrowing, trade-off analysis, and side-by-side validation to actionable quotes and exports with zero dead ends.
3. **High information density with crisp restraint:** Commercial buyers decide on exact engineering and financial numbers; present rich specifications, comparisons, and totals cleanly and compactly without clutter or missing-data artifacts.
4. **Grounded truth over generative improvisation:** Anchor every recommendation, competitor delta, rebate, and quote to verified catalog records and deterministic formulas; disclose conflicts and scope boundaries transparently.
5. **Partner-first focus with dual-mode parity:** Keep internal demo and protocol tooling out of the partner's primary decision path while guaranteeing consistent behavior across offline Local Preset and Live OCI FastAPI sessions.

## Accessibility & Inclusion

- **Target standard:** WCAG 2.1 AA across both the host workspace shell and Shadow-DOM custom A2UI components (keyboard accessibility, semantic landmarks, ARIA live announcements for streaming turns and modals, compliant contrast, and predictable focus management).
- **Domain accessibility:** First-class discovery, filtering, and verification of ADA-compliant commercial appliances for senior living and accessible multifamily projects.
- **Locale & numeric clarity:** Consistent `en-US` controls (including custom English date picking independent of browser locale) and clearly unit-labeled specifications and USD figures for rapid technical scanning.
