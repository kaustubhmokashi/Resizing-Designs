import { createServer } from "node:http";
import { stat } from "node:fs/promises";
import { createReadStream, existsSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

import { analyzeSchema, layoutSchema } from "./schemas.mjs";

const rootDir = normalize(join(fileURLToPath(new URL("..", import.meta.url))));
const port = Number(process.env.PORT || 3000);
const openRouterApiKey = process.env.OPENROUTER_API_KEY || "";
const openRouterAnalyzeModel =
  process.env.OPENROUTER_ANALYZE_MODEL || "qwen/qwen2.5-vl-32b-instruct:free";
const openRouterLayoutModel = process.env.OPENROUTER_LAYOUT_MODEL || process.env.OPENROUTER_MODEL || "openrouter/free";
const assets = new Map();

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp"
};

function sendJson(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload, null, 2));
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

function coerceNumber(value, fallback = 0) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function coercePercent(value, fallback = 0) {
  const numeric = coerceNumber(value, fallback);
  return Math.max(0, Math.min(100, Number(numeric.toFixed(2))));
}

function normalizeLayerType(value) {
  const validTypes = new Set(["text", "photo", "illustration", "logo", "shape"]);
  return validTypes.has(value) ? value : "photo";
}

function sanitizeId(value, fallback) {
  const source = String(value || fallback).trim().toLowerCase();
  const cleaned = source.replace(/[^a-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
  return cleaned || fallback;
}

function parseJsonText(rawText) {
  const text = String(rawText || "").trim();
  if (!text) throw new Error("Model returned an empty response");
  try {
    return JSON.parse(text);
  } catch {
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) return JSON.parse(fenced[1]);
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(text.slice(start, end + 1));
    throw new Error("Model did not return valid JSON");
  }
}

async function createOpenRouterCompletion({ messages, schema, model }) {
  if (!openRouterApiKey) {
    throw new Error("Missing OPENROUTER_API_KEY");
  }

  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${openRouterApiKey}`,
      "HTTP-Referer": "http://localhost:3000",
      "X-Title": "Adapt Resizing Prototype"
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.2,
      response_format: {
        type: "json_schema",
        json_schema: schema
      }
    })
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`OpenRouter error: ${response.status} ${errorText}`);
  }

  return response.json();
}

function extractCompletionText(response) {
  const content = response.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part?.type === "text") return part.text || "";
        return "";
      })
      .join("")
      .trim();
  }
  throw new Error("OpenRouter returned no message content");
}

function normalizeAnalyzeResponse(raw, sourceName, imageUrl) {
  const layers = Array.isArray(raw?.layers) ? raw.layers : [];
  const normalizedLayers = layers.map((layer, index) => ({
    id: sanitizeId(layer?.id, `layer_${index + 1}`),
    type: normalizeLayerType(layer?.type),
    label: String(layer?.label || `Layer ${index + 1}`),
    editable_text:
      layer?.editable_text === null || layer?.editable_text === undefined
        ? null
        : String(layer.editable_text),
    bbox: {
      x: coercePercent(layer?.bbox?.x, 0),
      y: coercePercent(layer?.bbox?.y, 0),
      w: coercePercent(layer?.bbox?.w, 100),
      h: coercePercent(layer?.bbox?.h, 100)
    },
    z_index: Math.max(1, Math.round(coerceNumber(layer?.z_index, index + 1)))
  }));

  const assetId = randomUUID();
  const asset = {
    assetId,
    sourceName,
    sourceUrl: imageUrl,
    analysis: {
      summary: String(raw?.summary || "Uploaded image prepared for adaptive layouts."),
      background_description: String(
        raw?.background_description || "A reconstructed background plate derived from the uploaded image."
      ),
      layers: normalizedLayers
    },
    background: {
      imageUrl
    },
    layers: [
      {
        id: "layer_source_full",
        type: "full_image",
        label: "uploaded image",
        editableText: null,
        bbox: { x: 0, y: 0, w: 100, h: 100 },
        zIndex: 0,
        imageUrl
      },
      ...normalizedLayers.map((layer) => ({
        id: layer.id,
        type: layer.type,
        label: layer.label,
        editableText: layer.editable_text,
        bbox: layer.bbox,
        zIndex: layer.z_index,
        imageUrl
      }))
    ]
  };

  assets.set(assetId, asset);
  return asset;
}

function normalizeLayoutsResponse(raw, asset, targets) {
  const rawLayouts = Array.isArray(raw?.layouts) ? raw.layouts : [];

  return {
    layouts: targets.map((target) => {
      const match = rawLayouts.find((layout) => layout?.target_id === target.id) || {};
      const rawLayers = Array.isArray(match.layers) ? match.layers : [];

      return {
        target_id: target.id,
        rationale: String(match.rationale || `Balanced layout for ${target.name}.`),
        background: {
          visible: match.background?.visible !== false
        },
        layers: asset.layers.map((layer) => {
          const generated = rawLayers.find((entry) => entry?.id === layer.id);
          const fallback = {
            id: layer.id,
            visible: true,
            x: layer.type === "text" ? 8 : layer.type === "full_image" ? 20 : 16,
            y: layer.type === "text" ? 76 : 20,
            w: layer.type === "text" ? 84 : layer.type === "full_image" ? 60 : 68,
            h: layer.type === "text" ? 16 : layer.type === "full_image" ? 58 : 52,
            text_size: layer.type === "text" ? 12 : null
          };
          const resolved = generated || fallback;
          return {
            id: layer.id,
            visible: resolved.visible !== false,
            x: coercePercent(resolved.x, fallback.x),
            y: coercePercent(resolved.y, fallback.y),
            w: coercePercent(resolved.w, fallback.w),
            h: coercePercent(resolved.h, fallback.h),
            text_size:
              layer.type === "text"
                ? Math.max(8, coerceNumber(resolved.text_size, 12))
                : null
          };
        })
      };
    })
  };
}

async function analyzeWithOpenRouter({ imageUrl, sourceName }) {
  const response = await createOpenRouterCompletion({
    model: openRouterAnalyzeModel,
    schema: analyzeSchema,
    messages: [
      {
        role: "system",
        content:
          "You analyze uploaded design images for adaptive resizing. Return only valid JSON that matches the provided schema. Only include genuinely visible and meaningful layers."
      },
      {
        role: "user",
        content: [
          {
            type: "text",
            text:
              "Analyze this design image. Identify the major foreground layers that should be independently repositioned across sizes. Use bbox values as percentages from 0 to 100. If text exists, include it as a text layer with editable_text."
          },
          {
            type: "image_url",
            image_url: {
              url: imageUrl
            }
          }
        ]
      }
    ]
  });

  return normalizeAnalyzeResponse(parseJsonText(extractCompletionText(response)), sourceName, imageUrl);
}

async function generateLayoutsWithOpenRouter({ assetId, targets }) {
  const asset = assets.get(assetId);
  if (!asset) throw new Error("Unknown assetId");

  const response = await createOpenRouterCompletion({
    model: openRouterLayoutModel,
    schema: layoutSchema,
    messages: [
      {
        role: "system",
        content:
          "You generate adaptive layout plans for multiple aspect ratios. Preserve the same semantic content across all sizes. Return only valid JSON matching the schema. Use percentages from 0 to 100."
      },
      {
        role: "user",
        content:
          `Asset summary: ${asset.analysis.summary}\n` +
          `Background: ${asset.analysis.background_description}\n` +
          `Layers: ${JSON.stringify(asset.layers.map((layer) => ({
            id: layer.id,
            type: layer.type,
            label: layer.label,
            editableText: layer.editableText,
            bbox: layer.bbox
          })))}\n` +
          `Targets: ${JSON.stringify(targets)}\n` +
          "Include every existing layer id in every target layout. Keep the uploaded full-image layer visible unless there is a strong reason to hide it."
      }
    ]
  });

  return normalizeLayoutsResponse(parseJsonText(extractCompletionText(response)), asset, targets);
}

async function handleApi(req, res) {
  try {
    if (req.method === "POST" && req.url === "/api/analyze") {
      const body = await readJsonBody(req);
      if (!body.imageUrl) return sendJson(res, 400, { error: "imageUrl is required" });
      const asset = await analyzeWithOpenRouter(body);
      return sendJson(res, 200, asset);
    }

    if (req.method === "POST" && req.url === "/api/layouts") {
      const body = await readJsonBody(req);
      if (!body.assetId || !Array.isArray(body.targets)) {
        return sendJson(res, 400, { error: "assetId and targets are required" });
      }
      const layouts = await generateLayoutsWithOpenRouter(body);
      return sendJson(res, 200, layouts);
    }

    if (req.method === "POST" && req.url === "/api/render") {
      const body = await readJsonBody(req);
      return sendJson(res, 501, {
        error: "Not implemented yet",
        message: "Use this route to composite the AI-approved layers into final JPG/PNG outputs.",
        received: body
      });
    }

    return false;
  } catch (error) {
    console.error("[adapt-api-error]", error);
    return sendJson(res, 500, { error: error.message });
  }
}

async function handleStatic(req, res) {
  const urlPath = req.url === "/" ? "/index.html" : req.url.split("?")[0];
  const filePath = normalize(join(rootDir, urlPath));
  if (!filePath.startsWith(rootDir) || !existsSync(filePath)) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }

  const fileStat = await stat(filePath);
  if (fileStat.isDirectory()) {
    const indexFile = join(filePath, "index.html");
    if (!existsSync(indexFile)) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    createReadStream(indexFile).pipe(res);
    return;
  }

  res.writeHead(200, { "Content-Type": contentTypes[extname(filePath)] || "application/octet-stream" });
  createReadStream(filePath).pipe(res);
}

const server = createServer(async (req, res) => {
  const handled = await handleApi(req, res);
  if (handled !== false) return;
  await handleStatic(req, res);
});

server.listen(port, () => {
  console.log(`Adapt server running at http://localhost:${port}`);
});
