# Spark Edge Branding - AI Agent Usage Guide & Placement Plan

This document is the authoritative specification for AI coding agents and contributors working with Spark Edge brand assets.

The canonical brand mark is **locked** as **Spark Edge Ribbon v2.0 (A3 - True Ribbon Fold, R=20px, Symmetric Z-Fold)** and lives exclusively in `assets/branding/`. Machine-readable metadata and placement mappings are stored in `assets/branding/studio/brand-tokens.json`, and every SVG, PNG, and ICO file is generated deterministically by `assets/branding/studio/generate-assets.mjs`.

---

## 1. Non-Negotiable Rules for AI Agents

1. **Never redraw the logo from memory or approximate it with `<polyline>` / thick `<line>` strokes.** Always reference, copy, or import the generated files under `assets/branding/`.
2. **Never add a center star, spark dot, outer neon glow, or extra decorative lines.** The locked mark is strictly the uninterrupted folded S-ribbon with its permanent top-left diagonal glass refraction.
3. **Never distort aspect ratio or crop the squircle.** All icons use a `1:1` square `viewBox="0 0 512 512"`.
4. **Always honor reduced motion.** Every animated SVG (`boot`, `inference`, `ambient`) already embeds `@media (prefers-reduced-motion: reduce)`. When an application also has a manual "reduce motion" or battery-saver toggle (such as `.reduce-motion` in `tools/spark-ui`), swap to `spark-edge-static.svg` (or `svg/spark-edge-glyph.svg`) instead of relying only on CSS media queries.
5. **Avoid SVG `<defs>` ID collisions when inlining.** Prefer `<img src="...">` for SVG files (which isolates IDs automatically and preserves internal CSS animations). If you inline multiple copies of the same SVG into one HTML DOM, namespace all `id="..."` and `url(#...)` references uniquely per instance.
6. **Match the icon surface variant to its background:**
   - Use `spark-edge-static.svg` (`squircle-dark`) as the default app icon on both dark and light UI chrome, taskbars, and navbars.
   - Use `svg/spark-edge-app-light.svg` (`squircle-light`) only when explicitly showcasing a light-chassis app tile (always on a subtly tinted or bordered surface, never unbordered on pure `#FFFFFF`).
   - Use `svg/spark-edge-glyph.svg` on dark/colored backgrounds and `svg/spark-edge-glyph-light-surface.svg` on bright white/light backgrounds (higher cyan/violet contrast).
   - Use `svg/spark-edge-mono-1bit-light.svg` or `svg/spark-edge-mono-1bit-dark.svg` whenever opacity gradients are unsupported (Android Material You monochrome layer, single-color badges, stencils, laser/print).
7. **Regenerate, do not hand-edit generated files.** If a new raster size or export format is ever needed, extend `assets/branding/studio/generate-assets.mjs` and run:
   ```sh
   node assets/branding/studio/generate-assets.mjs
   ```

---

## 2. Locked Mark Geometry & Motion Summary

| Property | Locked Value |
| --- | --- |
| Design ID | `A3` - True Ribbon Fold, Symmetric Z-Fold |
| Canvas | `512 x 512` (`viewBox="0 0 512 512"`) |
| Container | Continuous superellipse squircle (`n = 4.67`, bounds `24..488`) |
| Ribbon width | Constant `64px` perpendicular width across all 3 planes |
| Fold geometry | Symmetric `+-22.5 deg` arms, vertical fold creases at `x = 138` and `x = 374`, corner radius `R = 20px`, free capsule tips `r = 32px` |
| Layering | Symmetric Z-Fold (Upper Cyan & Lower Violet in front; Sapphire-Indigo Conduit recessed behind with strictly clipped dual-layer crease shadows) |
| Signature lighting | Permanent top-left diagonal glass refraction facet in all modes (`static`, `boot`, `inference`, `ambient`) |
| Palette (Dark) | Chassis `#151D31 -> #0B101C -> #060810`; Upper `#C4F1FE -> #38BDF8 -> #0284C7`; Conduit `#0284C7 -> #2563EB -> #6D28D9`; Lower `#DDD6FE -> #A78BFA -> #6D28D9` |
| Palette (Light surface) | Upper `#7DD3FC -> #0EA5E9 -> #0369A1`; Lower `#B79FF8 -> #8B5CF6 -> #5B21B6` |

### Motion Modes

| Mode | File (Boxed / Glyph) | Loop | Behavior |
| --- | --- | --- | --- |
| Static | `spark-edge-static.svg` / `svg/spark-edge-glyph.svg` | None | Authoritative static mark. |
| Boot | `spark-edge-boot.svg` / `svg/spark-edge-boot-glyph.svg` (`-light-surface` for light themes) | Once (`2.59s`) | Continuous top-to-bottom ribbon unfolding around both vertical folds (`0.06s -> 1.22s`), followed by a single Inference optical flash (`1.24s -> 2.59s`), settling into the exact Static state. |
| Inference | `spark-edge-inference.svg` / `svg/spark-edge-inference-glyph.svg` | Infinite (`2.0s`) | Calm sequential optical light wave flowing down Upper Wing -> Middle Conduit -> Lower Wing with subtle wing breathing. |
| Ambient | `spark-edge-ambient.svg` / `svg/spark-edge-ambient-glyph.svg` (`-light-surface` for light themes) | Infinite (`3.4s`) | Clearly visible calm 3D levitation and wing breathing, subtle aura/facet pulse, plus interactive hover lift. |

---

## 3. Complete Placement Plan (Which Variation Goes Where)

Use this matrix to pick the exact asset for every product surface across Desktop, Web, Android, and Docs.

### A. Windows Desktop & Installer (`tools/sparkmoe/`, `packaging/windows/`)

| Surface | Recommended Asset | Size | Rationale |
| --- | --- | --- | --- |
| `SparkMoE.exe` embedded resource (`sparkmoe.rc.in`) | `assets/branding/spark-edge.ico` | Multi-res `16..256px` | Crisp dark squircle across Explorer, Start Menu, Alt-Tab, Taskbar, and Desktop shortcuts. |
| Inno Setup installer (`SparkMoE.iss`) | `assets/branding/spark-edge.ico` | Multi-res `16..256px` | Consistent installer & Add/Remove Programs identity. |
| Windows Notification Area (Tray) - Dark taskbar | `assets/branding/ico/spark-edge-tray-dark.ico` | `16, 24, 32, 48px` | Transparent glyph fills the full 16px cell without squircle padding, giving maximum tray legibility. Falls back cleanly to `spark-edge.ico` when using a single resource ID. |
| Windows Notification Area (Tray) - Light taskbar | `assets/branding/ico/spark-edge-tray-light.ico` | `16, 24, 32, 48px` | Deeper cyan/violet stops tuned specifically for bright Windows 11 light taskbars. |

### B. Desktop App UI (`tools/spark-ui/`)

| Surface | Recommended Asset | Size | Rationale |
| --- | --- | --- | --- |
| Browser / WebView2 tab favicon (idle) | `assets/branding/svg/spark-edge-favicon.svg` (copied to `tools/spark-ui/static/favicon.svg`) | `16..32px` | High-contrast dark squircle reads unmistakably in both light and dark browser tab strips. |
| Browser / WebView2 tab favicon (actively generating) | `assets/branding/svg/spark-edge-inference.svg` | `16..32px` | Subtle live streaming cue when an answer is generating in a background tab. |
| Window Titlebar (`Titlebar.svelte`) and the top of the first-run wizard | `svg/spark-edge-glyph.svg` (dark theme) / `svg/spark-edge-glyph-light-surface.svg` (light theme) through `BrandMark.svelte` | `24 x 24px` | The clean mark, with no tile or frame, as the user decided. The framed tile is only for Windows surfaces. |
| First-Run Onboarding welcome hero (`Onboarding.svelte`) | `svg/spark-edge-boot-glyph.svg` (dark theme) / `svg/spark-edge-boot-glyph-light-surface.svg` (light theme) | `168px` | Unfolds once when the wizard opens. `BrandMark.svelte` shows the still mark with less motion. The last step uses the ambient mark. |
| New chat (`NewChat.svelte`) | `svg/spark-edge-ambient-glyph.svg` (dark theme) / `svg/spark-edge-ambient-glyph-light-surface.svg` (light theme) | `132px` | The first thing the user sees: the mark floats calmly over the suggestions. |
| Settings -> About hero (`AboutPanel.svelte`) | `svg/spark-edge-ambient-glyph.svg` (dark theme) / `svg/spark-edge-ambient-glyph-light-surface.svg` (light theme) | `96 x 96px` | Calm 3D breath without a tile, and without looking like a loading spinner. |
| Chat streaming / model-loading indicator | `assets/branding/svg/spark-edge-inference-glyph.svg` | `20..36px` | Clean transparent mark with sequential optical flow while tokens stream or experts page in. |
| Error / Offline screen (`+error.svelte`, `ConnectionNotice.svelte`) | `svg/spark-edge-mono-light.svg` (dark theme) or `svg/spark-edge-mono-dark.svg` (light theme) | `72px` | Muted monochrome communicates inactive/disconnected state cleanly without clashing with error alerts. |

> **Important distinction inside `tools/spark-ui`:** Keep `Hive.svelte` / `ExpertHive.svelte` strictly for **live MoE expert telemetry visualizations** (showing actual routed expert counts per layer in Activity / Model loading). Use the **A3 Ribbon Mark** for **brand identity** (App Icon, Titlebar, Onboarding, About, Favicon, Installer, Website).

### C. Marketing Website (`website/`)

| Surface | Recommended Asset | Size | Rationale |
| --- | --- | --- | --- |
| `<link rel="icon">` (`website/src/app.html`) | `branding/spark-edge-static.svg` + `branding/spark-edge.ico` | `16..32px` | Crisp vector favicon with universal `.ico` fallback. |
| Sticky Navbar (`Navbar.svelte`) | `branding/spark-edge-static.svg` (or `branding/spark-edge-ambient.svg` for subtle hover lift) | `34 x 34px` | Calm, crisp anchor next to the `Spark Edge` wordmark in both dark and light themes. |
| Landing Page Hero Emblem (`+page.svelte`) | `branding/spark-edge-boot.svg` on first paint (or `branding/spark-edge-ambient.svg` for continuous calm presence) | `64..88px` | **Do not** use `spark-edge-inference.svg` in the static hero header unless demonstrating active generation; `boot` or `ambient` feels far more confident and flagship-grade. |
| Live Chat / Desktop Window interactive demos (`DesktopWindowDemo.svelte`) | `branding/spark-edge-inference.svg` (when simulating generation) / `branding/spark-edge-static.svg` (when idle) | `22..28px` | Accurately mirrors real desktop runtime behavior. |
| Footer (`Footer.svelte`) | `branding/spark-edge-static.svg` | `34 x 34px` | Static, grounded, zero CPU/GPU overhead offscreen. |
| OpenGraph / Social share / Press kit | `assets/branding/png/spark-edge-1024.png` or `png/spark-edge-glyph-512.png` | `512..1024px` | High-resolution lossless raster for social cards and GitHub releases. |

### D. Android Mobile Edition (`Spark Edge for Android`) & PWA

| Surface | Recommended Asset | Rationale |
| --- | --- | --- |
| Adaptive Icon Foreground (`ic_launcher_foreground`) | `svg/spark-edge-android-foreground.svg` or `png/spark-edge-android-foreground-512.png` | Scaled to exact Android `66%` (`72dp / 108dp`) safe zone so circle, squircle, and teardrop launcher masks never clip the ribbon. |
| Adaptive Icon Background (`ic_launcher_background`) | Solid `#0B101C` (or radial `#151D31 -> #060810`) | Matches desktop obsidian chassis seamlessly. |
| Android 13+ Material You Monochrome (`ic_launcher_monochrome`) | `svg/spark-edge-android-monochrome.svg` or `png/spark-edge-android-monochrome-512.png` | Pure 1-bit white cutout with 14px fold knockouts; Android tints it cleanly to any dynamic wallpaper accent color. |
| Legacy Android circular icon / Store avatar | `svg/spark-edge-circle-dark.svg` | Full-bleed obsidian circle with subtle specular rim. |
| PWA Manifest (`manifest.webmanifest`) | `png/spark-edge-192.png`, `png/spark-edge-512.png`, `png/spark-edge-maskable-512.png` (`purpose: "maskable"`) | Meets W3C maskable 80% safe-zone requirement with zero white edges. |
| iOS / Apple Touch Icon | `png/spark-edge-180.png` | Exact `180 x 180` PNG for iOS home screen bookmarks. |

### E. Docs, GitHub, Presentations & Print

| Surface | Recommended Asset | Rationale |
| --- | --- | --- |
| GitHub README / Docs on dark background | `assets/branding/svg/spark-edge-glyph.svg` or `spark-edge-static.svg` | Clean transparent mark or full app tile. |
| GitHub README / Docs on light background | `assets/branding/svg/spark-edge-glyph-light-surface.svg` or `svg/spark-edge-app-light.svg` | Higher cyan/violet contrast prevents washed-out tips on white paper/docs. |
| Single-color watermark / monochrome docs / print | `assets/branding/svg/spark-edge-mono-1bit-dark.svg` (light bg) / `spark-edge-mono-1bit-light.svg` (dark bg) | Zero transparency gradients; crisp fold separation even in pure 1-bit black & white. |

---

## 4. Complete Asset Directory Tree (`assets/branding/`)

```text
assets/branding/
|- README.md                                  # Quick overview & pointer to this guide
|- AGENT_GUIDE.md                             # This specification for AI agents & engineers
|- spark-edge-static.svg                      # Root alias -> svg/spark-edge-app-dark.svg
|- spark-edge-boot.svg                        # Root alias -> svg/spark-edge-boot.svg
|- spark-edge-inference.svg                   # Root alias -> svg/spark-edge-inference.svg
|- spark-edge-ambient.svg                     # Root alias -> svg/spark-edge-ambient.svg
|- spark-edge.png                             # Root alias -> png/spark-edge-512.png
|- spark-edge.ico                             # Root alias -> ico/spark-edge.ico (16..256px)
|- SparkMoE.png                               # Legacy filename alias -> png/spark-edge-512.png
|- SparkMoE.ico                               # Legacy filename alias -> ico/spark-edge.ico
|- svg/
|  |- spark-edge-app-dark.svg                 # Master static dark squircle icon
|  |- spark-edge-app-light.svg                # Master static light porcelain squircle icon
|  |- spark-edge-circle-dark.svg              # Circular dark app icon / avatar
|  |- spark-edge-favicon.svg                  # Browser tab favicon
|  |- spark-edge-maskable.svg                 # PWA full-bleed maskable vector
|  |- spark-edge-android-foreground.svg       # Android adaptive foreground (66% safe zone)
|  |- spark-edge-android-monochrome.svg       # Android Material You 1-bit monochrome layer
|  |- spark-edge-glyph.svg                    # Transparent S-ribbon mark (dark/general surfaces)
|  |- spark-edge-glyph-light-surface.svg      # Transparent S-ribbon mark (high-contrast light surfaces)
|  |- spark-edge-mono-light.svg               # Tonal white monochrome mark
|  |- spark-edge-mono-dark.svg                # Tonal obsidian monochrome mark
|  |- spark-edge-mono-1bit-light.svg          # Pure 1-bit white cutout mark
|  |- spark-edge-mono-1bit-dark.svg           # Pure 1-bit obsidian cutout mark
|  |- spark-edge-boot.svg                     # Animated: continuous ribbon unfold -> 1x flash (boxed)
|  |- spark-edge-boot-glyph.svg               # Animated: continuous ribbon unfold -> 1x flash (glyph)
|  |- spark-edge-boot-glyph-light-surface.svg   # The same, for light surfaces
|  |- spark-edge-inference.svg                # Animated: optical flow streaming loop (boxed)
|  |- spark-edge-inference-glyph.svg          # Animated: optical flow streaming loop (glyph)
|  |- spark-edge-ambient.svg                  # Animated: calm 3D breath + hover (boxed)
|  |- spark-edge-ambient-glyph.svg            # Animated: calm 3D breath + hover (glyph)
|  `- spark-edge-ambient-glyph-light-surface.svg # The same, for light surfaces
|- png/
|  |- spark-edge-{16,24,32,48,64,128,180,192,256,512,1024}.png
|  |- spark-edge-light-512.png
|  |- spark-edge-glyph-512.png
|  |- spark-edge-maskable-512.png
|  |- spark-edge-android-foreground-512.png
|  `- spark-edge-android-monochrome-512.png
|- ico/
|  |- spark-edge.ico                          # Multi-res Windows app icon (16..256px)
|  |- spark-edge-tray-dark.ico                # Transparent glyph tray icon for dark taskbar
|  `- spark-edge-tray-light.ico               # Transparent glyph tray icon for light taskbar
`- studio/
   |- generate-assets.mjs                     # Deterministic source generator for the entire pack
   `- brand-tokens.json                       # Machine-readable palette, geometry, and placement map
```
