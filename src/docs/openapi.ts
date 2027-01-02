import { z } from "zod";
import { env } from "../config/env.js";
import {
  createCheckoutSchema,
  verifyOrderSchema,
} from "../routes/checkout.js";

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

const createCheckoutResponse = {
  description: "Dodo Payments checkout session created",
  content: {
    "application/json": {
      schema: {
        type: "object",
        properties: {
          sessionId: {
            type: "string",
            description: "Dodo checkout session id (cks_...)",
          },
          checkoutUrl: {
            type: "string",
            description: "Hosted checkout URL used by the overlay SDK",
          },
        },
        required: ["sessionId", "checkoutUrl"],
      },
    },
  },
};

const verifyOrderResponse = {
  description: "Payment verification result",
  content: {
    "application/json": {
      schema: {
        type: "object",
        properties: {
          verified: {
            type: "boolean",
            description: "True when the payment succeeded for the given product",
          },
        },
        required: ["verified"],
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
        "Dodo Payments checkout sessions and payment verification for AstroLumina. Docs are available only outside production.",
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
      { name: "Checkout", description: "Dodo Payments checkout" },
      { name: "Health", description: "Service health" },
    ],
    paths: {
      "/create-checkout": {
        post: {
          tags: ["Checkout"],
          summary: "Create a Dodo Payments checkout session",
          description:
            "Creates a Dodo Payments checkout session for the overlay SDK. Prices are fixed in the Dodo dashboard; the client only selects a product.",
          requestBody: jsonBody(createCheckoutSchema),
          responses: {
            "200": createCheckoutResponse,
            "400": errorResponse,
            "429": { description: "Rate limit exceeded" },
            "500": errorResponse,
          },
        },
      },
      "/verify-order": {
        post: {
          tags: ["Checkout"],
          summary: "Verify a Dodo payment",
          description:
            "Checks a Dodo payment by id: status, metadata and purchased line items must match the requested product.",
          requestBody: jsonBody(verifyOrderSchema),
          responses: {
            "200": verifyOrderResponse,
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
