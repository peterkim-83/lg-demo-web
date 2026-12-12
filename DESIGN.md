---
name: "LG North America B2B A2UI Studio"
description: "Industrial Monograph design system for the UC7 North America commercial appliance procurement workspace."
colors:
  crimson-primary: "#A50034"
  crimson-deep: "#820029"
  crimson-tint: "#FDF2F4"
  graphite-rail: "#181B20"
  graphite-elevated: "#22262D"
  graphite-rule: "#2C313A"
  alabaster-ground: "#F6F5F2"
  stone-recessed: "#EFECE6"
  plate-white: "#FFFFFF"
  aluminum-rule: "#D6D4CE"
  aluminum-subtle: "#E5E3DC"
  aluminum-strong: "#B9B6AE"
  aluminum-control: "#87837A"
  ink-primary: "#141619"
  ink-secondary: "#3E434D"
  ink-muted: "#5C626E"
  rail-ink: "#ECEBE7"
  rail-muted: "#B2B8C2"
  forest-pass: "#0D6E52"
  forest-tint: "#EDF7F3"
  ochre-warn: "#B45309"
  ochre-tint: "#FEF6EC"
  cobalt-compare: "#1E40AF"
  cobalt-tint: "#EFF4FF"
typography:
  display:
    fontFamily: "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.015em"
  modal-icon:
    fontFamily: "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "0em"
  subhead:
    fontFamily: "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "-0.015em"
  title:
    fontFamily: "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-0.01em"
  body:
    fontFamily: "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "0em"
  body-compact:
    fontFamily: "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.45
    letterSpacing: "0em"
  label:
    fontFamily: "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "0.02em"
  mono:
    fontFamily: "'JetBrains Mono', ui-monospace, monospace"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "0em"
rounded:
  none: "0px"
  sm: "4px"
  md: "6px"
  lg: "8px"
  pill: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.crimson-primary}"
    textColor: "{colors.plate-white}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
    height: "36px"
  button-primary-hover:
    backgroundColor: "{colors.crimson-deep}"
  button-secondary:
    backgroundColor: "{colors.plate-white}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "8px 14px"
    height: "34px"
  button-secondary-hover:
    backgroundColor: "{colors.stone-recessed}"
  input-field:
    backgroundColor: "{colors.alabaster-ground}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
  spec-plate:
    backgroundColor: "{colors.plate-white}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.lg}"
    padding: "16px 20px"
  status-badge:
    backgroundColor: "{colors.stone-recessed}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "3px 8px"
---

# Design System: LG North America B2B A2UI Studio

## Overview

**Creative North Star: "The Architectural Spec Book"**

LG North America B2B A2UI Studio replaces generic cool-gray SaaS cards and pill clutter with the measured precision of a contemporary architectural and industrial appliance specification binder. Grounded in Ulm/Braun hardware monograph discipline yet kept approachable through warm chalk-alabaster surfaces, crisp pure-white specification plates, authentic product photography, and restrained LG Heritage Crimson accents, the workspace reads as an authoritative commercial desk rather than an internal prototype.

Every layout decision optimizes for desktop Operate efficiency: high numerical density separated by clean architectural hairline rules, unmoving tabular columns across multi-unit updates, and clear separation between executive decision surfaces and hidden engineering controls.

**Key Characteristics:**
- Warm chalk-alabaster canvas paired with pure-white specification plates and a deep anodized graphite host rail
- Single unified `IBM Plex Sans` interface typography with strict `tabular-nums` alignment and `12px` functional legibility floor
- Rule-divided inline specification rails replacing decorative pill badges, reserving colored tags solely for compliance, status, and numerical deltas
- Full host isolation inside `#view-uc7` so toggling back to UC1–UC6 restores the original portal shell completely

## Colors

A restrained architectural light palette anchored by warm neutral paper grounds, anodized graphite navigation, and disciplined LG Crimson limited to primary executive actions and active selection markers.

### Primary
- **Crimson Primary** (`#A50034`): Reserved exclusively for primary executive actions (Send, Configure Quote, Schedule Consultation) and the active left-rail accent bar.
- **Crimson Deep** (`#820029`): Hover and pressed state for primary Crimson actions.
- **Crimson Tint** (`#FDF2F4`): Subtle active-row or selected-control tint when paired with Crimson borders.

### Neutral
- **Graphite Rail** (`#181B20`): Host navigation rail ground when UC7 is active, framing the studio without competing with light specification plates.
- **Graphite Elevated** (`#22262D`) & **Graphite Rule** (`#2C313A`): Active/hover states and 1px hairline dividers inside the collapsed host rail.
- **Alabaster Ground** (`#F6F5F2`): Primary warm workspace canvas providing glare-free contrast behind white specification plates.
- **Stone Recessed** (`#EFECE6`): Secondary control trays, filter utility strips, user chat bubbles, and folded admin bar ground.
- **Plate White** (`#FFFFFF`): Elevated specification sheets, comparison ledgers, copilot surface, and workspace header bar.
- **Aluminum Rule** (`#D6D4CE`), **Aluminum Subtle** (`#E5E3DC`), **Aluminum Strong** (`#B9B6AE`), & **Aluminum Control** (`#87837A`): Crisp 1px architectural hairlines separating data rows and cards, with `#87837A` (`3.75:1` on `#FFFFFF`) meeting WCAG 2.1 SC 1.4.11 on interactive inputs, steppers, and selects.
- **Ink Primary** (`#141619`), **Ink Secondary** (`#3E434D`), **Ink Muted** (`#5C626E`), **Rail Ink** (`#ECEBE7`), & **Rail Muted** (`#B2B8C2`): High-contrast neutral inks meeting WCAG 2.1 AA across both light plates and dark rail states.

### Semantic
- **Forest Pass** (`#0D6E52`) / **Forest Tint** (`#EDF7F3`): Verified compliance, clearance fit pass, volume discount savings, and favorable spec comparisons.
- **Ochre Warn** (`#B45309`) / **Ochre Tint** (`#FEF6EC`): Acoustic regressions (`+dBA`), cutout or functional mismatches, and trade-off cautions.
- **Cobalt Compare** (`#1E40AF`) / **Cobalt Tint** (`#EFF4FF`): Neutral benchmark comparison highlights, live AI pipeline progress, and assistant message badges.

### Named Rules

**The One-Accent Crimson Rule.** Never spend LG Crimson (`#A50034`) on decorative headers, passive badges, or background fills; if a partner scans a screen, Crimson marks only the active location and the single next decisive action.

**The Semantic Delta Rule.** Never color an acoustic increase (`+dBA`), wider footprint, or functional downgrade with favorable green or blue; regressions always render in Ochre Warn (`#B45309`) with explicit direction copy.

## Typography

**Body & Display Font:** `'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif`  
**Monospace Font:** `'JetBrains Mono', ui-monospace, monospace` (restricted strictly to SKU codes, dimensional readouts, and live protocol stream logs).

Using a single workhorse humanist sans across headings, controls, and dense tables removes typographic friction on high-density Operate surfaces, while universal `font-variant-numeric: tabular-nums` keeps USD totals, clearances, and dBA columns aligned across live updates.

### Hierarchy
- **Display** (`600`, `20px` / `1.25rem`, `1.2` line-height, `-0.02em` tracking): Workspace and surface section titles without uppercase kickers above them.
- **Modal Icon** (`600`, `18px` / `1.125rem`, `1` line-height): Compact close/action glyph scale (`×`) in the lightbox modal header.
- **Headline** (`600`, `17px` / `1.0625rem`, `1.25` line-height, `-0.015em` tracking): Major panel titles, comparison headers, and quote summary totals.
- **Subhead** (`600`, `16px` / `1rem`, `1.3` line-height, `-0.015em` tracking): Custom Lit panel headers (`ComparisonMatrix`, `UnitMixSuiteMatrix`, `RfpSubstitutionBoard`, `SuiteElevationBoard`).
- **Title** (`600`, `15px` / `0.9375rem`, `1.35` line-height, `-0.01em` tracking): Product model headers, typology headers, and copilot rail title.
- **Body** (`400`, `14px` / `0.875rem`, `1.5` line-height, `0em` tracking): Assistant replies, technical descriptions, and table cell values.
- **Body Compact** (`400`, `13px` / `0.8125rem`, `1.45` line-height): High-density copilot composer input, prompt chips, and rail navigation labels.
- **Label** (`600`, `12px` / `0.75rem`, `1.35` line-height, `0.02em` tracking): Minimum functional UI text floor across buttons, status tags, form labels, and table column headers.
- **Mono** (`500`, `12px` / `0.75rem`, `1.4` line-height): SKU identifiers, dimensions, and protocol stream lines.

## Layout

Desktop-first Operate topology targeting `1440×900` primary viewports (`1280×720` to `1920×1080`) with zero horizontal overflow:

- **Collapsed Host Rail (`64px` fixed on `body.uc7-active`):** Anchors global LGE demo navigation in a compact graphite strip that expands as a `248px` overlay on hover or keyboard focus without displacing `#main-content`, and reverts 100% when switching to UC1–UC6.
- **Slim Copilot Rail (`340px` default, `304px` at `<=1360px` or open Inspector):** Grounded top header (`Procurement Copilot`), streamlined chat scroll region without duplicate starter walls, grouped prompt drawer (`4` B2B categories), and compact composer dock.
- **Main Decision Canvas (`minmax(0, 1fr)`, `~1,036px` at `1440px`):** Led by one `48px` workspace utility bar (`#uc7-streamBanner`) integrating workspace identity, turn stage tag, inline pipeline phases, block count, `Email` / `HTML` export triggers, and the `Studio Controls` toggle (`#uc7-adminBar` folded by default). Content scrolls smoothly inside `.uc7-surface-scroll` capped at `1,380px` (`1,080px` with inspector open).

### Named Rules

**The 64px Host Isolation Rule.** All global shell compression rules live strictly under `body.uc7-active` inside `uc7-a2ui.css` so leaving UC7 restores the `260px` light host sidebar and `40px` main padding identically.

**The Unmoving-Column Ledger Rule.** Tables, VE rows, and comparison matrices lock column proportions and right-align numeric margins so live unit or SKU swaps never shift layout geometry or clip at `1440px`.

## Elevation & Depth

Surfaces rely on crisp `1px` architectural hairline borders (`#D6D4CE`) and tonal contrast between `#F6F5F2` alabaster ground and `#FFFFFF` plates rather than heavy drop shadows. Subtle elevation (`0 4px 14px rgba(20, 22, 25, 0.12)`) is reserved exclusively for floating overlays (`#uc7-scrollBottomBtn`, hover-expanded rail overlay, calendar popover, and `#uc7-imageModal` lightbox backdrop `rgba(20, 22, 25, 0.56)`).

## Shapes

Controlled architectural precision: `8px` (`--uc7-radius-lg`) on primary specification plates and modals, `6px` (`--uc7-radius-md`) on buttons, inputs, and interactive tiles, and `4px` (`--uc7-radius-sm`) on sharp status and stage tags. Full pill radii (`9999px`) are retired from workspace headers, cards, and attribute lists to eliminate "pill wallpaper" clutter, retained only where circular hit targets (`#uc7-scrollBottomBtn`) or status dots demand them.

## Components

- **Primary Button (`button-primary`):** Solid LG Crimson (`#A50034`) fill, `#FFFFFF` `12px` semibold label, `6px` radius, `36px` height, `8px 16px` padding; hover shifts to `#820029`, focus shows a `2px solid #A50034` offset ring, disabled lowers opacity to `0.5` with `not-allowed` cursor.
- **Secondary & Utility Buttons (`button-secondary`):** Pure white (`#FFFFFF`) plate with `1px solid #D6D4CE` hairline, `#141619` label, `6px` radius, `34px` height; hover shifts to recessed stone (`#EFECE6`) with `#B9B6AE` border.
- **Text Inputs & Composer (`input-field`):** Alabaster (`#F6F5F2`) ground with `1px solid #B9B6AE` border and `6px` radius; focus lifts to `#FFFFFF` with `#A50034` border and `2px` soft crimson halo; error states highlight in `#B45309` or `#DC2626`.
- **Specification Plate (`spec-plate`):** Pure white (`#FFFFFF`) card with `1px solid #D6D4CE` border, `8px` radius, `16px 20px` padding, zero shadow, and zero nested cards inside cards.
- **Calibrated Status Tag (`status-badge`):** Compact `4px` radius tag (`12px` semibold, `3px 8px` padding) strictly for stage, compliance (`ADA`, `ENERGY STAR`), or numerical deltas—never for passive dimensions.
- **Host Rail Item:** `44px` height inside `#181B20` rail; default muted rail ink (`#9CA3AF`), hover `#22262D` + `#FFFFFF`, active UC7 item marked with `#22262D` fill and `3px` left Crimson bar.

## Do's and Don'ts

### Do:
- **Do** enforce a `12px` minimum font size across all functional workspace labels, status lines, stage indicators, and buttons.
- **Do** separate passive appliance specs (`23.63" W · PrintProof Stainless · Induction`) using clean middle-dot inline text rails rather than pill containers.
- **Do** keep `Studio Controls` (`#uc7-adminBar`) folded by default and hide `Live Skulytics` in Local Preset mode so partners see a clean commercial portal first.
- **Do** provide visible `2px solid #A50034` `:focus-visible` outlines and modal focus trapping/restoration across both host and Shadow-DOM elements.

### Don't:
- **Don't** place kickers or eyebrows above headings, `border-left: 4px solid` side-tab bars on rounded callouts, or `1px dashed` wireframe borders on filter strips.
- **Don't** mix `Plus Jakarta Sans`, `Inter`, or `Arial` into `#view-uc7` UI controls or exports.
- **Don't** repeat stage badges inside `#uc7-streamText` or duplicate Concierge workflow tiles as redundant starter cards in the chat rail.
- **Don't** leak UC7 rail/theme overrides outside `body.uc7-active` or modify `UC1–UC6` layout when UC7 is inactive.
