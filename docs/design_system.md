---
name: "LAPICIDA — Stonemason Workshop"
description: "A calm, modern medieval stonemason's workshop design system for the LAPICIDA batch printing Windows desktop application."
---

## Overview

LAPICIDA treats every file in a print batch as a rough-hewn stone block, cut and dressed to its exact paper size, orientation, and copy count before leaving the workshop. The interface pairs warm limestone and parchment surfaces with deep basalt-slate structural anchors and burnished bronze accents, evoking engraved lapidary craft inside a dense, data-heavy Windows desktop utility.

## Colors

The palette is anchored in warm mineral tones: limestone (`#E9E2D4`) as the main workspace ground, parchment (`#F5F0E6`) for panels and dialogs, and basalt slate (`#2F2C29`) for the title bar and log console. Burnished bronze (`#A8702A`, hover `#8C5B1F`) marks primary actions and active states, while verdigris (`#5E7F5A`), ochre (`#C48A1A`), and terracotta (`#A4442F`) carry semantic status only.

```yaml
colors:
  bronze: "#A8702A"
  bronze-hover: "#8C5B1F"
  limestone: "#E9E2D4"
  parchment: "#F5F0E6"
  slate: "#2F2C29"
  on-slate: "#F5F0E6"
  granite: "#6E675E"
  ink: "#1F1C1A"
  verdigris: "#5E7F5A"
  ochre: "#C48A1A"
  ochre-tint: "#F4EAD2"
  ochre-ink: "#6E4A08"
  rule-tint: "#E3E7EA"
  rule-ink: "#394B59"
  terracotta: "#A4442F"
  stone-canvas: "#5A5650"
  cream-logo: "#F2EBDD"
  light:
    primary: "#8C5B1F"
    on-primary: "#FFFFFF"
    surface: "#E9E2D4"
    on-surface: "#1F1C1A"
    surface-container: "#F5F0E6"
    on-surface-variant: "#6B645C"
    outline: "#6E675E"
    outline-variant: "#CFC7B6"
    error: "#A4442F"
    on-error: "#FFFFFF"
```

## Typography

Headings, section labels, and the **LAPICIDA** wordmark use **Cinzel** in Roman inscriptional capitals. All UI controls, table cells, and labels use **Inter** at a crisp 13 px desktop baseline. Numeric columns, page counts, and console logs use **JetBrains Mono** with tabular numerals.

Use inline Lucide-style `<svg>` icons (`stroke="currentColor"`, `stroke-width="1.75"`, `fill="none"`) across all toolbars, buttons, and status indicators rather than icon fonts.

```yaml
typography:
  display-md:
    fontFamily: "Cinzel"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 34px
    letterSpacing: 2px
  headline-md:
    fontFamily: "Cinzel"
    fontSize: 18px
    fontWeight: 700
    lineHeight: 24px
    letterSpacing: 1px
  title-md:
    fontFamily: "Cinzel"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0.8px
  title-sm:
    fontFamily: "Cinzel"
    fontSize: 11px
    fontWeight: 700
    lineHeight: 16px
    letterSpacing: 1.2px
  body-md:
    fontFamily: "Inter"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Inter"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
    letterSpacing: 0px
  label-md:
    fontFamily: "Inter"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0px
  label-sm:
    fontFamily: "Inter"
    fontSize: 11px
    fontWeight: 600
    lineHeight: 14px
    letterSpacing: 0.2px
  mono-sm:
    fontFamily: "JetBrains Mono"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 17px
    letterSpacing: 0px
  mono-xs:
    fontFamily: "JetBrains Mono"
    fontSize: 11px
    fontWeight: 400
    lineHeight: 15px
    letterSpacing: 0px
```

## Layout & Spacing

Designed for a dense, data-heavy 1440×900 Windows desktop application. The main workspace uses a split grid: a flexible left column for the file queue table and console log, paired with a fixed 340 px scrollable parchment settings sidebar on the right. No mobile patterns or collapsing drawers are used.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  panel-pad: 14px
```

## Elevation & Depth

Surfaces look carved into stone rather than floating above it. Cards, tables, and form panels use crisp `1px` weathered-granite borders (`#6E675E` or `#CFC7B6`) paired with a subtle chiselled inset shadow (`inset 0 1px 0 rgba(255,255,255,0.65), inset 0 -1px 2px rgba(47,44,41,0.08)`). Modal dialogs sit over a dimmed backdrop with a firm 1px slate border and a restrained drop shadow.

## Shapes

All controls, inputs, buttons, and panels share a disciplined `6px` corner radius (`DEFAULT`), with `4px` for compact pills and checkboxes and `9999px` for status dots.

```yaml
rounded:
  sm: 4px
  DEFAULT: 6px
  md: 6px
  lg: 8px
  full: 9999px
```

## Motion & Micro-interaction

Interactions are crisp and mechanical, matching a precision workshop tool. Button hover and focus transitions complete in 100 ms; dialogs appear in 150 ms with no decorative looping animations.

```yaml
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
```

## Voice & Content Strategy

Copy is plain-spoken, terse, and workshop-accurate. Labels name the concrete action (`Add Files`, `Edit Selected…`, `Save & Apply`, `OK, continue`), and status lines report exact counts and printer states using tabular figures.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Modal** → `@components/modal.html` — `modal-standard`, `modal-alert`, `modal-drawer`
- **Table** → `@components/table.html` — `table-standard`, `table-interactive`, `table-selectable`
