# Spark Edge Branding

Canonical brand asset pack for **Spark Edge** (locked mark: **A3 True Ribbon Fold, R=20px, Symmetric Z-Fold**).

For complete AI-agent instructions, design laws, and the surface-by-surface placement plan across Desktop (`tools/spark-ui`, `tools/sparkmoe`), Website (`website/`), Android, PWA, and Docs, read **[AGENT_GUIDE.md](AGENT_GUIDE.md)** and **[studio/brand-tokens.json](studio/brand-tokens.json)**.

## Primary Assets (Root Aliases)

- `spark-edge-static.svg` - Master dark squircle static app icon (used when idle or under `prefers-reduced-motion`).
- `spark-edge-boot.svg` - Startup animation: continuous top-to-bottom ribbon unfolding around both folds, followed by one Inference optical flash.
- `spark-edge-inference.svg` - Active generation loop: sequential optical flow along the ribbon (chat tabs, streaming indicators).
- `spark-edge-ambient.svg` - Calm 3D floating breath with interactive hover lift (About screen, website hero).
- `spark-edge.png` - `512 x 512` high-DPI PNG master (also aliased as `SparkMoE.png`).
- `spark-edge.ico` - Multi-resolution Windows icon embedding `16, 24, 32, 48, 64, 128, 256` px frames for `SparkMoE.exe`, shortcuts, window titlebar, and Inno Setup (also aliased as `SparkMoE.ico`).

## Subfolders

- `svg/` - Complete vector suite: dark/light squircles, circular icon, favicon, maskable, Android adaptive layers, transparent glyphs, tonal & 1-bit monochrome marks, and boxed/glyph animated variants.
- `png/` - Native 1:1 raster pack from `16px` to `1024px`, plus light, glyph, PWA maskable, and Android adaptive foreground/monochrome layers.
- `ico/` - Windows multi-resolution app icon plus dedicated dark-taskbar and light-taskbar tray `.ico` variants.
- `studio/` - Deterministic asset generator (`generate-assets.mjs`) and machine-readable spec (`brand-tokens.json`).

## Regenerating Assets

Do not hand-edit generated SVG/PNG/ICO outputs. Regenerate the full pack from the repository root with:

```sh
node assets/branding/studio/generate-assets.mjs
```
