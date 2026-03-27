export const analyzeSchema = {
  name: "image_layer_analysis",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      summary: { type: "string" },
      background_description: { type: "string" },
      layers: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            id: { type: "string" },
            type: { type: "string", enum: ["text", "photo", "illustration", "logo", "shape"] },
            label: { type: "string" },
            editable_text: { type: ["string", "null"] },
            bbox: {
              type: "object",
              additionalProperties: false,
              properties: {
                x: { type: "number" },
                y: { type: "number" },
                w: { type: "number" },
                h: { type: "number" }
              },
              required: ["x", "y", "w", "h"]
            },
            z_index: { type: "integer" }
          },
          required: ["id", "type", "label", "editable_text", "bbox", "z_index"]
        }
      }
    },
    required: ["summary", "background_description", "layers"]
  }
};

export const layoutSchema = {
  name: "layout_generation",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      layouts: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            target_id: { type: "string" },
            rationale: { type: "string" },
            background: {
              type: "object",
              additionalProperties: false,
              properties: {
                visible: { type: "boolean" }
              },
              required: ["visible"]
            },
            layers: {
              type: "array",
              items: {
                type: "object",
                additionalProperties: false,
                properties: {
                  id: { type: "string" },
                  visible: { type: "boolean" },
                  x: { type: "number" },
                  y: { type: "number" },
                  w: { type: "number" },
                  h: { type: "number" },
                  text_size: { type: ["number", "null"] }
                },
                required: ["id", "visible", "x", "y", "w", "h", "text_size"]
              }
            }
          },
          required: ["target_id", "rationale", "background", "layers"]
        }
      }
    },
    required: ["layouts"]
  }
};
