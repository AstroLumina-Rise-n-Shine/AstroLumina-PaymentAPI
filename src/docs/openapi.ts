import { z } from "zod";
import { env } from "../config/env.js";
import { checkoutBodySchema } from "../routes/checkout.js";

type JsonSchema = Record<string, unknown>;
type JsonObject = Record<string, unknown>;

/**
 * Convert a Zod request schema to a JSON Schema suitable for OpenAPI 3.1.
 * `io: "input"` keeps refinements, coercions and transforms on the request
 * side; the `$schema` marker is removed because OpenAPI documents carry the
 * dialect at the document root.
 */
export function toJsonSchema(schema: z.ZodType): JsonSchema {
  const json = z.toJSONSchema(schema, {
    io: "input",
    unrepresentable: "any",
  }) as JsonSchema;
  delete json["$schema"];
  return json;
}

const errorResponse = {
  description: "Error",
  content: {
    "application/json": {
      schema: {
        type: "object",
        properties: { error: { type: "string" } },
        required: ["error"],
      },
    },
  },
};

const textOk = (description: string) => ({
  description,
  content: {
    "text/plain": { schema: { type: "string" } },
  },
});

const jsonBody = (schema: z.ZodType) => ({
  required: true,
  content: { "application/json": { schema: toJsonSchema(schema) } },
});

const createOrderResponse = {
  description: "Revolut Pay order created",
  content: {
    "application/json": {
      schema: {
        type: "object",
        properties: {
          token: {
            type: "string",
            description: "Order publicId used by the Revolut Pay widget",
          },
        },
        required: ["token"],
      },
    },
  },
};

const healthResponse = {
  description: "Service health",
  content: {
    "application/json": {
      schema: {
        type: "object",
        properties: {
          status: { type: "string" },
          uptime: { type: "number" },
          timestamp: { type: "string", format: "date-time" },
          node: { type: "string" },
          memory: {
            type: "object",
            properties: {
              rss: { type: "string" },
              heapUsed: { type: "string" },
            },
            required: ["rss", "heapUsed"],
          },
          environment: { type: "string" },
        },
        required: [
          "status",
          "uptime",
          "timestamp",
          "node",
          "memory",
          "environment",
        ],
      },
    },
  },
};

export function buildOpenApiDocument(): JsonObject {
  return {
    openapi: "3.1.0",
    info: {
      title: "AstroLumina Payment API",
      version: "1.0.0",
      description:
        "Stateless Revolut Pay order creation for AstroLumina. Docs are available only outside production.",
    },
    servers: [
      {
        url: `http://localhost:${env.PAYMENT_API_SERVER_PORT}`,
        description: "Local",
      },
      {
        url: "https://staging.k8s.astrolumina.ro/api/payment",
        description: "Staging",
      },
    ],
    tags: [
      { name: "Checkout", description: "Revolut Pay orders" },
      { name: "Health", description: "Service health" },
    ],
    paths: {
      "/create-order": {
        post: {
          tags: ["Checkout"],
          summary: "Create a Revolut Pay order",
          description:
            "Creates an order with the Revolut Merchant API and returns the token used by the Revolut Pay widget. Amount and currency come from the frontend product catalog.",
          requestBody: jsonBody(checkoutBodySchema),
          responses: {
            "200": createOrderResponse,
            "400": errorResponse,
            "429": { description: "Rate limit exceeded" },
            "500": errorResponse,
          },
        },
      },
      "/health": {
        get: {
          tags: ["Health"],
          summary: "Service health",
          responses: { "200": healthResponse },
        },
      },
      "/": {
        get: {
          tags: ["Health"],
          summary: "Liveness probe",
          responses: { "200": textOk("API is up and running") },
        },
      },
    },
  };
}
