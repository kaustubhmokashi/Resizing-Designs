# Adapt AI Pipeline

This prototype currently mocks the resize workflow. The requirements below define the real AI system needed to make Adapt production-capable.

## Product Goal

Given one uploaded image:

1. Separate the image into:
   - `background`
   - multiple `foreground` layers
2. Foreground layers may contain:
   - text
   - illustrations
   - products
   - people
   - logos
   - decorative elements
3. Fill blank background areas using generative AI so the background becomes a complete layer.
4. For every selected target size, automatically rearrange the same content to fit the new canvas.
5. Element sizes and positions may change, but the semantic content must stay the same.

## Required AI Stages

### 1. Asset Understanding

Input:
- one uploaded raster image
- target sizes selected by the user

Output:
- image metadata
- detected layout regions
- candidate layer list

Tasks:
- detect text regions
- detect subjects and objects
- detect logos / icons / illustrations
- estimate reading order and visual hierarchy
- classify likely background area vs movable content

### 2. Layer Separation

Output:
- one clean `background` plate
- `n` separate `foreground` layers with alpha

Requirements:
- preserve transparency per foreground layer
- split multiple foreground items separately, not as one flattened cutout
- keep text as its own layer when possible
- preserve z-order

Suggested layer schema:

```json
{
  "id": "layer_text_1",
  "type": "text",
  "label": "headline",
  "bbox": { "x": 84, "y": 920, "w": 620, "h": 160 },
  "zIndex": 3,
  "assetUrl": "/layers/layer_text_1.png",
  "maskUrl": "/masks/layer_text_1.png",
  "editableText": "NEW DROP OF THE YEAR"
}
```

### 3. Background Completion

Goal:
- remove all movable foreground layers from the source
- inpaint the missing regions
- produce a complete background plate for reuse across aspect ratios

Requirements:
- background should look continuous after content removal
- extended regions should preserve style, lighting, and perspective
- this layer becomes the base for every output size

### 4. Layout Generation Per Size

Input:
- separated layer stack
- completed background
- selected output size
- visual hierarchy metadata

Output:
- new positions and sizes for every layer

Rules:
- preserve all content across sizes
- allow scale changes
- avoid overlap unless intentionally preserved
- keep text readable
- honor safe margins
- favor center-weighted compositions unless the source strongly suggests another structure
- preserve relative hierarchy: headline > product > secondary detail

### 5. Review + Manual Adjustment

The worktable should operate on AI-generated layers, not a single flattened image.

Users should be able to:
- toggle visibility for each generated layer
- move and resize each layer independently
- edit extracted text layers
- accept AI layouts for all sizes
- override a single size manually if needed

## Backend Contract

### `POST /api/analyze`

Purpose:
- upload one source image
- run layer separation + background completion

Response:

```json
{
  "assetId": "asset_123",
  "source": {
    "width": 1600,
    "height": 900
  },
  "background": {
    "imageUrl": "/generated/asset_123/background.png"
  },
  "layers": [
    {
      "id": "layer_subject_1",
      "type": "photo",
      "label": "shoe",
      "bbox": { "x": 420, "y": 210, "w": 530, "h": 380 },
      "zIndex": 2,
      "imageUrl": "/generated/asset_123/layer_subject_1.png"
    },
    {
      "id": "layer_text_1",
      "type": "text",
      "label": "headline",
      "bbox": { "x": 160, "y": 640, "w": 700, "h": 150 },
      "zIndex": 3,
      "imageUrl": "/generated/asset_123/layer_text_1.png",
      "editableText": "NEW DROP."
    }
  ]
}
```

### `POST /api/layouts`

Purpose:
- generate AI layouts for all selected sizes

Request:

```json
{
  "assetId": "asset_123",
  "targets": [
    { "id": "ig-story", "width": 1080, "height": 1920 },
    { "id": "ig-square", "width": 1080, "height": 1080 },
    { "id": "x-header", "width": 1500, "height": 500 }
  ]
}
```

Response:

```json
{
  "layouts": [
    {
      "targetId": "ig-story",
      "background": {
        "crop": { "x": 0, "y": 0, "w": 1080, "h": 1920 }
      },
      "layers": [
        {
          "id": "layer_subject_1",
          "x": 120,
          "y": 540,
          "w": 840,
          "h": 620
        },
        {
          "id": "layer_text_1",
          "x": 96,
          "y": 1240,
          "w": 700,
          "h": 220
        }
      ]
    }
  ]
}
```

### `POST /api/render`

Purpose:
- render final JPG outputs from approved layouts

## Frontend Changes Needed

The current `index.html` assumes:
- one background
- one foreground
- one text layer

The real product should instead use:

```json
{
  "background": { "...": "..." },
  "foregroundLayers": [
    { "id": "layer_subject_1", "type": "photo" },
    { "id": "layer_text_1", "type": "text" },
    { "id": "layer_logo_1", "type": "illustration" }
  ]
}
```

That means the worktable needs:
- dynamic layer list rendering
- per-layer transforms
- AI-generated layout per selected size
- per-size override support

## What “Same Content” Means

Across all selected sizes:
- the same semantic elements should exist
- no element should disappear unless the user explicitly removes it
- only layout, crop strategy, and scale should change

## Recommended Build Order

1. Replace single-layer frontend state with dynamic layer arrays.
2. Add mock API adapters for `analyze`, `layouts`, and `render`.
3. Build the worktable UI around dynamic layers.
4. Connect a real segmentation + inpainting service.
5. Add AI layout generation per target size.
6. Add render/export pipeline.

## Current Status

Implemented:
- front-end workflow prototype
- format selection
- worktable editing UI
- output flow

Not yet implemented:
- real AI separation
- generative background fill
- multi-layer layer stack
- per-size AI rearrangement
- backend rendering pipeline
