---
name: Wren
description: Studio Dispatch — a light-only, balanced 3-column daylight studio desk of floating white field cards over warm mineral stone.
colors:
  brand: "#0e6b58"
  brand-ink: "#095243"
  brand-hover: "#0a5848"
  brand-tint: "#e5f3ee"
  brand-tint-hover: "#d7ece5"
  brand-ring: "#bcdfd4"
  poll-fill: "#d9ede6"
  selection: "#d4ebe3"
  ochre: "#a35e0b"
  ochre-ink: "#884d07"
  ochre-tint: "#fbf2e3"
  like: "#c82850"
  like-ink: "#ad1e42"
  like-tint: "#fcebf0"
  repost: "#0e7a56"
  repost-ink: "#0a6144"
  repost-tint: "#e5f5ee"
  danger: "#c93038"
  danger-ink: "#a8222a"
  danger-tint: "#fdecee"
  note-bg: "#eef4f2"
  note-border: "#cfe0da"
  note-ink: "#123c33"
  note-body: "#3c5f57"
  desk: "#f2f3ef"
  canvas: "#ffffff"
  wash: "#f6f7f4"
  sunken: "#e9ece6"
  soft: "#fafbf9"
  inverse: "#141718"
  ink: "#141718"
  ink-secondary: "#4b545c"
  ink-tertiary: "#606a73"
  ink-faint: "#8b949c"
  disabled-ink: "#5d6770"
  hairline: "#dfe3dc"
  hairline-soft: "#ecefe9"
  hairline-strong: "#c8cfc4"
  scrollbar: "#c4cbc1"
  scrollbar-hover: "#a5afa2"
  scrim: "rgb(20 23 24 / 0.4)"
typography:
  display:
    fontFamily: '"Schibsted Grotesk", ui-sans-serif, system-ui, -apple-system, sans-serif'
    fontSize: "2rem"
    fontWeight: 700
    lineHeight: 1.125
    letterSpacing: "-0.03em"
  headline:
    fontFamily: '"Schibsted Grotesk", ui-sans-serif, system-ui, -apple-system, sans-serif'
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.025em"
  title:
    fontFamily: '"Schibsted Grotesk", ui-sans-serif, system-ui, -apple-system, sans-serif'
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: 1.24
    letterSpacing: "-0.018em"
  body:
    fontFamily: '"Source Sans 3", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'
    fontSize: "0.96875rem"
    fontWeight: 400
    lineHeight: 1.54
    letterSpacing: "-0.002em"
  label:
    fontFamily: '"Source Sans 3", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "0"
  mono:
    fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.25
    letterSpacing: "0.005em"
    fontFeature: '"zero" 1, "tnum" 1'
rounded:
  xs: "5px"
  sm: "8px"
  md: "10px"
  lg: "14px"
  card: "15px"
  xl: "16px"
  2xl: "22px"
  pill: "9999px"
  circle: "50%"
spacing:
  unit: "4px"
  xs: "8px"
  sm: "12px"
  card-gap: "14px"
  md: "16px"
  card-pad-y: "18px"
  card-pad-x: "22px"
  col-gap: "28px"
  col-gap-lg: "32px"
  shell-pad-lg: "36px"
components:
  button-primary:
    backgroundColor: "{colors.brand}"
    textColor: "{colors.canvas}"
    rounded: "9px"
    padding: "0 16px"
    height: "34px"
  button-primary-hover:
    backgroundColor: "{colors.brand-hover}"
    textColor: "{colors.canvas}"
  button-ghost:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "36px"
  button-ghost-hover:
    backgroundColor: "{colors.wash}"
    textColor: "{colors.ink}"
  nav-segmented:
    backgroundColor: "{colors.desk}"
    textColor: "{colors.ink-secondary}"
    rounded: "11px"
    padding: "4px"
  nav-segmented-active:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "0 14px"
    height: "32px"
  input-search:
    backgroundColor: "{colors.desk}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "0 10px"
    height: "36px"
  input-search-focus:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
  chip-topic-brand:
    backgroundColor: "{colors.brand-tint}"
    textColor: "{colors.brand-ink}"
    rounded: "{rounded.pill}"
    padding: "2px 10px"
  chip-topic-ochre:
    backgroundColor: "{colors.ochre-tint}"
    textColor: "{colors.ochre-ink}"
    rounded: "{rounded.pill}"
    padding: "2px 10px"
  chip-topic-neutral:
    backgroundColor: "{colors.desk}"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.pill}"
    padding: "2px 10px"
  action-pill:
    backgroundColor: "{colors.desk}"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.sm}"
    padding: "0 9px"
    height: "31px"
  action-pill-like-active:
    backgroundColor: "{colors.like-tint}"
    textColor: "{colors.like-ink}"
  action-pill-repost-active:
    backgroundColor: "{colors.repost-tint}"
    textColor: "{colors.repost-ink}"
  action-pill-bookmark-active:
    backgroundColor: "{colors.brand-tint}"
    textColor: "{colors.brand-ink}"
  field-card:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
    padding: "18px 22px"
  poll-card:
    backgroundColor: "{colors.soft}"
    textColor: "{colors.ink}"
    rounded: "12px"
    padding: "12px"
  modal:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    rounded: "{rounded.xl}"
    width: "600px"
  toast:
    backgroundColor: "{colors.inverse}"
    textColor: "{colors.canvas}"
    rounded: "{rounded.md}"
    padding: "12px 16px"
---

# Design System: Wren

## Overview

**Creative North Star: "Studio Dispatch"**

Wren is a light-only daylight studio desk for builders, engineers, and designers. Its spatial model pairs a warm mineral-stone ground with softly elevated white field cards topped by a single translucent masthead, giving a live social stream the calm readability of index cards laid out on an editorial workbench. Rather than boxing the timeline inside vertical borders or crowding the viewport with heavy side panels, the layout lets open stone desk frame a centered card stream flanked by unboxed navigation and discovery slips.

Color is used with restraint. Deep charcoal ink carries the reading experience, verdigris forest-pine marks primary publish actions and live brand indicators, and warm ochre highlights curated topic categories and quotes without competing for dominance. Engagement feedback stays quiet at rest inside mineral-stone pills and reveals semantic tints—rose-crimson for likes, emerald for reposts, pine for bookmarks—only on interaction or active state.

Every interaction is designed to feel immediate and web-native: optimistic engagement updates, keyboard-first traversal with visible card focus rings, tactile micro-animations with full reduced-motion fallbacks, and deterministic geometric squircle avatars that give every participant an unmistakable silhouette without visual clutter.

**Key Characteristics:**
- Light-theme-only (`color-scheme: light`); no dark mode or dark media queries anywhere in the system.
- Floating white field cards (`15px` radius, hairline edge, whisper shadow) resting on a mineral paper desk.
- Balanced 3-column desktop shell (`224px` left slip / `680px` centered stream / `256px` right rail) beneath a single `60px` translucent top masthead.
- Top-header post anatomy with squircle geometric avatars (`24%` corner radius), hairline header rule, full-width reading measure, and right-aligned reaction pills.
- Three-voice typography pairing Schibsted Grotesk (structure and names), Source Sans 3 (body prose and UI), and JetBrains Mono (handles, timestamps, keyboard hints, and tabular counts).

## Colors

The palette is built on warm-cool mineral neutrals that keep long reading sessions glare-free, anchored by a single verdigris forest-pine brand accent and a small set of high-contrast semantic action tints.

### Primary
- **Verdigris Forest-Pine (`brand`)**: Primary brand mark, active icons, caret, verified account badges, active focus outlines, and filled submit buttons (`6.3:1` contrast with white text).
- **Deep Pine Ink (`brand-ink`)**: Text links, hashtags, mentions, active topic labels, and accented counters (`8.6:1` on white).
- **Pine Hover (`brand-hover`)**: Hover state for filled primary buttons.
- **Pine Mist Tint (`brand-tint` / `brand-tint-hover` / `brand-ring`)**: Soft wash for active bookmarks, engineering/science/cities topic chips, live new-posts banners, poll hover states, and focused-card halos.
- **Poll Fill & Selection (`poll-fill` / `selection`)**: Progress bars inside revealed polls and browser text-selection highlight.

### Secondary
- **Warm Ochre (`ochre` / `ochre-ink` / `ochre-tint`)**: Secondary editorial highlight used for quote indicators, character-limit warnings (`<= 20` remaining), gold organization verification badges, and AI/markets/humor topic chips (`6.2:1` ink contrast).

### Tertiary
- **Rose-Crimson Like (`like` / `like-ink` / `like-tint`)**: Heart burst animation, active like pill fill, and active like counter (`6.5:1` on white).
- **Emerald Repost (`repost` / `repost-ink` / `repost-tint`)**: Active repost pill fill, repost eyebrow icon, and success status.
- **Crimson Danger (`danger` / `danger-ink` / `danger-tint`)**: Destructive menu actions (Delete post, Sign out), unfollow hover state, character-limit overflow, and inline form errors.
- **Community Note Sage (`note-bg` / `note-border` / `note-ink` / `note-body`)**: Tinted inset panel for contextual community notes inside posts.

### Neutral
- **Mineral Paper Desk (`desk`)**: Primary page ground behind all floating field cards, reaction pills at rest, segmented nav track, and inline search well.
- **Pure Canvas (`canvas`)**: Floating field cards, modals, popovers, active segmented nav pill, and translucent top masthead (`rgba(255, 255, 255, 0.9)`).
- **Gentle Wash (`wash`)**: Subtle hover fill for menu items, ghost buttons, and link cards.
- **Sunken Stone (`sunken`)**: Keyboard shortcut reference card, disabled surfaces, media grid troughs, and shimmer skeletons.
- **Soft Paper (`soft`)**: Inset surfaces inside field cards—code snippets, quoted posts, poll containers, and hidden-post undo banners.
- **Charcoal Ink Ramp (`ink` / `ink-secondary` / `ink-tertiary` / `ink-faint` / `disabled-ink`)**: `ink` (`17.9:1` on white) for prose and headings; `ink-secondary` (`7.7:1`) for handles, icons, and secondary copy; `ink-tertiary` (`>= 4.7:1` across canvas, desk, and sunken) for timestamps and muted metadata; `ink-faint` reserved strictly for non-text decorative accents.
- **Mineral Hairlines (`hairline` / `hairline-soft` / `hairline-strong`)**: `hairline` frames cards and the masthead divider; `hairline-soft` separates internal card headers and footers; `hairline-strong` marks input borders, card hover edges, and thread connectors.
- **Inverse & Scrim (`inverse` / `scrim`)**: `inverse` carries floating status toasts with white copy; `scrim` dims the viewport behind modals.

### Named Rules
**The Daylight-Only Rule.** Wren declares `color-scheme: light` at the document root and ships zero dark themes or `prefers-color-scheme: dark` overrides. Every contrast ratio is engineered exclusively for mineral-stone and white daylight surfaces.

**The Single Solid CTA Rule.** Filled Verdigris Forest-Pine (`brand`) is reserved for primary commit actions (such as the Composer `Post` button, empty-state/error primary CTAs, and mobile floating compose). Secondary triggers—including the masthead `+ New post` and right-rail `Follow`—use white ghost surfaces so the inline composer stays the unmistakable primary action.

**The Quiet-At-Rest Reaction Rule.** Engagement pills rest in neutral `desk` stone with `ink-secondary` icons and counters; rose-crimson, emerald, and pine appear only on hover or when the viewer has actively engaged.

## Typography

**Display Font:** Schibsted Grotesk (variable woff2, weights `400–900`, system sans fallback)
**Body Font:** Source Sans 3 (variable woff2, weights `200–900`, system sans fallback)
**Label/Mono Font:** JetBrains Mono (variable woff2, weights `100–800`, system monospace fallback; slashed zero `"zero" 1` and tabular numerals `"tnum" 1`)

**Character:** Schibsted Grotesk brings crisp geometric authority to page titles, wordmarks, author names, and action buttons; Source Sans 3 delivers effortless long-scan legibility in post prose; JetBrains Mono turns handles, relative timestamps, keyboard shortcuts, and live counters into compact, aligned technical metadata.

### Hierarchy
- **Display** (`700`, `2rem`, line-height `1.125`, tracking `-0.03em`): Top-level hero display scale (`--text-3xl`); the masthead and sign-in wordmark pair Schibsted Grotesk `800` at `20px–24px` (`-0.035em`).
- **Headline** (`700`, `1.5rem`, line-height `1.2`, tracking `-0.025em`): Primary view headings (`h1`, sign-in headline at `26px` / `1.18`).
- **Title** (`700`, `1.25rem`, line-height `1.24`, tracking `-0.018em`): Section headings (`h2`, modal headers at `18px`), author display names (`15px`), and rail card headlines (`13.5px–14px`).
- **Body** (`400`, `0.96875rem` base / `16px` post prose, line-height `1.54–1.56`, tracking `-0.002em`): Post content (capped at `62ch–64ch` measure with `text-wrap: pretty`), quoted posts (`14.5px`), and descriptions.
- **Label** (`600`, `0.875rem` / `14px` nav & menus, `12px–13.5px` chips & compact buttons, line-height `1.3`): Navigation tabs, topic pills, composer tool buttons, and menu items.
- **Mono** (`500`, `0.75rem` / `12px` reaction counts, `11.5px` handles & timestamps, `10.5px` `<kbd>` & unread badges, `13px` code blocks, line-height `1.25`, `tnum`): Handles (`@user`), relative times (`12m`), tabular odometer counters, unread counts, keyboard shortcut legends, and code snippets.

### Named Rules
**The Tabular Counter Rule.** Every numeric counter, timestamp, vote percentage, and odometer digit uses `font-variant-numeric: tabular-nums` in JetBrains Mono so live SSE engagement updates never cause horizontal layout jitter.

**The Three-Voice Split Rule.** Headings and author names use Schibsted Grotesk; readable sentences use Source Sans 3; machine-structured metadata (`@handles`, timestamps, counts, code, shortcut keys) uses JetBrains Mono. Never mix fonts within a single metadata run.

## Layout

Wren uses a single full-width sticky masthead (`60px` height) above a centered, balanced 3-column studio desk capped at `1280px` (`--shell-max`). Columns sit directly on the mineral-stone desk with generous horizontal gutters (`28px` at `md/lg`, `32px` at `lg+`) and outer page padding (`12px` mobile, `20px` small tablet, `36px` desktop).

- **Desktop (`>= 1280px` / `xl`):** Full 3-column desk — sticky `224px` left Topics/Pulse/Shortcuts slip (`top: 84px`), centered `680px` fluid-up-to-max main field-card stream (`14px` vertical stack gap), and sticky `256px` unboxed right rail (Active topics + People to follow).
- **Medium Desktop (`1024px–1279px` / `lg`):** 2-column desk — the left slip hides (live new-posts banner moves inline above the feed via `NewPostsPill`), leaving the `680px` centered stream and `256px` right rail, with inline search active in the masthead.
- **Tablet (`768px–1023px` / `md`):** Single centered `680px` stream beneath the top masthead with centered segmented pill navigation, compact search icon button, and ghost `+ New post` button.
- **Mobile (`< 768px`):** Single-column stream with simplified top masthead (brand mark left, search button + avatar right), fixed `56px` bottom tab bar (`Home · Explore · Notifications · Bookmarks · Profile` with safe-area bottom inset), and a `52px` floating pine compose button anchored above the bottom bar.

Spacing runs on a `4px` base unit (`--spacing: 0.25rem`). Field cards use `20px 16px` padding on mobile expanding to `22px 18px` on `sm+`, separated by `14px` vertical gaps (`gap-3.5`). Feed items apply `content-visibility: auto` with `contain-intrinsic-size: auto 220px` for smooth scrolling on long streams.

### Named Rules
**The Unboxed Rails Rule.** Flanking columns (`LeftDeskSlip` and `RightRail`) sit directly on the mineral `desk` surface without white card wrappers; only the active topic selection item and the central stream's content cards lift onto `canvas` white.

**The Centered Reading Measure Rule.** The primary feed never exceeds `680px` (`--feed-width`) and post prose caps at `62ch` (`--measure: 64ch`) so line lengths stay comfortable on wide monitors.

## Elevation & Depth

Wren uses a **hybrid tonal-layering and whisper-shadow model**. Primary hierarchy comes from surface contrast (`canvas` white cards over `desk` mineral stone, with `soft` inset panels inside cards) reinforced by `1px` `hairline` borders. Shadows are deliberately quiet and structural—never heavy drop shadows at rest—stepping up smoothly across five clear elevation tiers:

- **Tier 0 — Mineral Desk (`desk`)**: Flat ground with zero shadow.
- **Tier 1 — Field Card (`--shadow-card`)**: `0 1px 2px rgb(20 23 24 / 0.035), 0 4px 12px rgb(20 23 24 / 0.015)` paired with a `1px` `hairline` border; hover deepens the border to `hairline-strong` without lifting the card.
- **Tier 1b — Focused Card (`--shadow-card-focus`)**: `0 0 0 2px #e5f3ee, 0 2px 8px rgb(14 107 88 / 0.06)` with `brand-ring` border when targeted via `J`/`K` keyboard navigation.
- **Tier 2 — Translucent Masthead (`z-30`)**: `rgba(255, 255, 255, 0.9)` with `backdrop-filter: blur(12px) saturate(160%)` and a `1px` bottom `hairline`.
- **Tier 3 — Popovers & Hover Cards (`--shadow-popover`, `--shadow-hover-card`, `z-40`)**: Crisp hairline ring (`0 0 0 1px rgb(20 23 24 / 0.06)`) plus diffused lift (`0 8px 24px` for menus, `0 12px 32px` for profile hover cards).
- **Tier 4 — Modals & Toasts (`--shadow-modal` at `z-60`, `--shadow-toast` at `z-80`)**: Scrimmed modal dialogs (`0 16px 44px rgb(20 23 24 / 0.16)`) and inverse dark toasts (`0 4px 16px rgb(20 23 24 / 0.14)`). Floating mobile compose uses `--shadow-pill` (`0 2px 10px rgb(14 107 88 / 0.22)`).

### Named Rules
**The Whisper-Shadow Rule.** Cards rely on crisp `1px` mineral hairlines and tonal contrast against the stone desk first; card shadows stay below `4%` opacity so the feed never looks muddy or over-elevated.

## Shapes

Wren avoids sharp `0px` corners and avoids pill-everything monotony by pairing **moderately rounded rectangular containers** with **squircle avatars** and **selective pills** for lightweight tags:

- **Field Cards:** `15px` radius (`--radius-card` / `.field-card`), giving posts and the inline composer a tactile index-card silhouette.
- **Modals & Dialogs:** `16px` (`--radius-xl`).
- **Inset Attachments:** `12px` for polls, media grids, community notes, and popovers; `11px` for quoted posts and the segmented nav track; `10px` (`--radius-md`) for code cards, search inputs, toasts, and ghost masthead buttons.
- **Controls & Reaction Pills:** `8px–9px` (`--radius-sm` to `9px`) for `.act` reaction pills, composer `Post` button, follow buttons, topic rows, and active segmented nav tabs.
- **Keycaps & Micro Badges:** `5px` (`--radius-xs`) for `<kbd>` hints and media `ALT` badges.
- **Pills (`9999px`):** Reserved strictly for topic chips, unread notification counters, and circular progress/avatar-dot indicators.
- **Squircle Avatars (`24%` radius):** Every user avatar—whether a deterministic geometric SVG (`rx="23"` on a `96×96` viewBox) or a loaded photo—is clipped to a `24%` squircle with a subtle `rgb(20 23 24 / 0.11)` inset border, distinguishing Wren's identity silhouette from circular-avatar social feeds.

### Named Rules
**The Squircle Identity Rule.** All user avatars render at `border-radius: 24%` (never `50%` circles) with deterministic geometric fallback artwork when no profile photo is present.

## Components

Every component prioritizes quiet structure at rest, immediate tactile feedback on interaction, and `2px` solid pine `:focus-visible` rings (`2px` offset) for keyboard users.

### Buttons
- **Character:** Crisp, compact, and decisive—built for high-frequency actions without bloated padding.
- **Primary (`Post` / submit):** `9px` radius (`10px` on standalone views), `34px` height, `0 16px` padding, Schibsted Grotesk `13.5px` bold white text on `brand` (`#0e6b58`), subtle pine shadow, darkening to `brand-hover` (`#0a5848`) on hover and pressing to `scale(0.97)`. Disabled state drops to `55%` opacity with no shadow.
- **Ghost (`+ New post`, `Follow`, `Load more`):** `8px–10px` radius, `28px–36px` height, white `canvas` fill with `1px` `hairline` border and `ink` label; hovers to `wash` with `hairline-strong` border.
- **Tool Buttons (Composer attachments):** `8px` radius, `32px` height, `desk` fill with `ink-secondary` icon + label; toggles to `brand-tint` / `brand-ink` when active.
- **Following Toggle:** Active state uses `brand-tint` + `brand-ring` + `brand-ink`, shifting to `danger-tint` / `danger` / `danger-ink` on hover to signal unfollow cleanly.

### Chips
- **Character:** Compact topic markers and live-stream banners that classify without shouting.
- **Topic Chips:** `9999px` pill radius, `2px 10px` padding, `12px` semibold Source Sans 3. Grouped by domain tone: `ochre-tint` / `ochre-ink` (AI, Markets, Humor), `brand-tint` / `brand-ink` (Engineering, Science, Cities), and `desk` / `ink-secondary` (all other topics).
- **Live New-Posts Banner:** `12px` radius, `brand-tint` background with `brand-ring` border, pulsing pine status dot (`0 0 0 3px rgb(14 107 88 / 0.18)` halo), optional overlapping `20px` squircle author avatars, and right-aligned monospace `SHOW` cue.

### Cards / Containers
- **Character:** Tactile white field cards resting directly on mineral stone.
- **Field Card (`.field-card`):** `15px` radius, `canvas` background, `1px` `hairline` border, `--shadow-card`, `18px 22px` desktop padding (`14px 16px` compact/mobile). Interactive cards shift border to `hairline-strong` on hover and apply `--shadow-card-focus` + `brand-ring` border when keyboard-focused.
- **Post Card Anatomy:** Top author header separated by a `1px` `hairline-soft` rule (squircle `32px` avatar, Schibsted Grotesk `15px` bold name, verified badge, JetBrains Mono `@handle · 12m`, right-aligned topic chip + overflow menu button); full-width Source Sans 3 `16px` prose (`max-w-[62ch]`, clamped past `480` chars with `Show more`); optional inset attachments (quoted post in `soft` with `11px` radius, code card in `code-bg` with `10px` radius, poll in `soft` with `12px` radius, media grid in `sunken` with `12px` radius, community note in `note-bg` with `12px` radius); footer pairing social context (`desk` badge or reply/view count) left with the reaction rail right.

### Inputs / Fields
- **Character:** Recessed into the stone desk at rest, lifting cleanly into pure white when active.
- **Masthead Search:** `10px` radius, `36px` height (`200px–230px` wide on `lg+`), `desk` fill, `1px` `hairline` border, leading `15px` search icon, and trailing `/` `<kbd>` cap (`5px` radius, white fill). Focus switches fill to `canvas`, border to `brand`, and adds a `2px` `brand-tint` ring.
- **Composer Textarea:** Borderless auto-sizing (`field-sizing: content`, `maxHeight: 320px`) `16px` Source Sans 3 field beside a `34px` squircle avatar; expands inline on focus to reveal topic selector pills, thread-segment connector (`2px` `hairline-strong` vertical bar), attachment builders, and a `30px` circular SVG character ring (pine -> ochre at `<= 20` -> danger at `<= 0`).
- **Form Fields (Poll options, code filename):** `8px` (`--radius-sm`) radius, `32px–36px` height, `canvas` fill, `1px` `hairline-strong` border, shifting to `brand` border + `brand-tint` ring on focus.

### Navigation
- **Character:** Single-deck masthead navigation that stays visually lighter than the content stream.
- **Top Masthead (`TopMasthead`):** Sticky `60px` translucent white bar (`blur(12px) saturate(160%)`) in a 3-zone grid: pine gradient brand tile (`30px`, `8px` radius, `linear-gradient(160deg, #117C66 0%, #0B5949 100%)`) + `Wren` display wordmark left; centered `desk`-filled segmented pill track (`11px` radius, `4px` padding) containing `Home`, `Explore`, `Notifications` (with pine pill unread badge), and `Bookmarks` (`32px` active white pill with whisper shadow); search, ghost `+ New post`, and `34px` squircle account menu right.
- **Left Desk Slip (`LeftDeskSlip`):** Sticky `224px` (`xl+`) unboxed rail with optional live-post pill, `Topics` list (colored `6px` dot + label + tabular post count; active row lifts to `canvas` with `hairline` border), and a sunken-stone monospace keyboard shortcut cheat sheet (`J/K`, `L`, `R`, `T`, `B`, `N`).
- **Mobile Bottom Bar (`< md`):** Fixed `56px` `canvas` bar with `hairline` top border, `22px` icons, `10px` labels (`brand` / `brand-ink` active), unread pill badge, and floating `52px` pine compose button (`15px` radius).

### Signature Component: Tactile Reaction Rail & Odometer
- **Character:** Unified mineral-stone action pills with physics-driven micro-feedback and zero layout shift.
- **Action Pill (`.act`):** `31px` height (`32px` on `<= 480px`, `40px` min-height on coarse touch pointers), `8px` radius, `0 9px` padding, `desk` background, `16px` inline SVG icon (`1.75px` stroke, round caps/joins, `filled` toggle), and JetBrains Mono `12px` tabular count.
- **Micro-Motion:** Liking triggers a `320ms` exponential heart pop (`wren-heart-pop`) with an expanding ring and 6 radial `2px` burst particles; reposting triggers a `320ms` `180deg` spin (`wren-repost-spin`) on the rotation-symmetric repost icon; numeric changes roll vertically inside `.odo` (`15px` masked digit tracks, `320ms` `--ease-expo`). All animations and transitions collapse to `1ms` / `none` under `prefers-reduced-motion: reduce`.

### Signature Component: Poll Attachment
- **Character:** Structured, quiet voting inside a `soft` inset container.
- **Anatomy:** `12px` padding, `12px` radius, `hairline` border. Options render as full-width `38px` min-height `canvas` buttons (`9px` radius, `6px` vertical gap) that tint to `brand-tint` on hover. Once voted or ended, `.poll__bar` reveals via staggered `scaleX` (`480ms` `--ease-expo-soft`, `40ms` per option delay) in `poll-fill` (`#d9ede6`) with bold leading label and JetBrains Mono `brand-ink` percentage.

## Do's and Don'ts

### Do:
- **Do** keep every surface on the light daylight palette (`desk` `#f2f3ef` ground, `canvas` `#ffffff` cards, `soft` `#fafbf9` insets) and preserve `color-scheme: light`.
- **Do** reserve filled Verdigris Forest-Pine (`#0e6b58`) for primary commit buttons, brand marks, active indicators, and unread badges so the inline Composer remains the clearest CTA on screen.
- **Do** render every avatar as a `24%` squircle using the deterministic geometric `Avatar` component when no photo is available.
- **Do** keep the flanking left and right rails unboxed directly on the mineral desk rather than wrapping them in white cards.
- **Do** use JetBrains Mono with `tabular-nums` for handles, timestamps, badges, keyboard hints, and live engagement counters.
- **Do** pair color changes with shape or fill changes on toggles (`filled` SVG icons, border shifts, font-weight changes) and preserve `:focus-visible` pine rings and `prefers-reduced-motion: reduce` fallbacks.
- **Do** use inline `24×24` SVGs with `1.75px` stroke (`Icons.tsx`) for all UI icons.

### Don't:
- **Don't** add dark mode, dark themes, or `prefers-color-scheme: dark` media queries.
- **Don't** box the center feed inside full-height vertical `border-x` timeline walls or add a full-height left icon rail; maintain the floating `15px` field-card stream beneath the top masthead.
- **Don't** style avatars as `50%` circles or use generic letter-initials circles.
- **Don't** color reaction pills aggressively at rest; keep `.act` controls in neutral `desk` stone until hovered or activated.
- **Don't** stack heavy shadows on cards or use pure `#000000` ink (`#141718` is the darkest neutral).
- **Don't** use `ink-faint` (`#8b949c`) for readable text or interactive labels; it is strictly decorative.
- **Don't** reference legacy `--cobalt-*` compatibility aliases in new code; always use the semantic `--color-brand*` tokens.
