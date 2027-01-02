import {
  Router,
  type Request,
  type Response,
  type NextFunction,
} from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import { Sentry } from "../instrument.js";
import { createError } from "../middleware/error-handler.js";
import { rateLimiter, strictRateLimiter } from "../middleware/security.js";

const router = Router();

// Product bindings: internal product key -> Dodo Payments product_id.
// Prices live only in the Dodo dashboard; this map binds each key to its
// product so a cheap product cannot be claimed as an expensive one.
const checkoutCatalog = {
  "ghid-saturn-in-berbec": {
    dodoProductId: "pdt_0NvPzTyjoSgOITbjZuMSx",
    tickets: false,
  },
  "astrograma-natala-si-karmica": {
    dodoProductId: "pdt_0NvPzV3KS9Wbgo6ruFcmA",
    tickets: false,
  },
  "astrograma-relationala": {
    dodoProductId: "pdt_0NvPzV68DvF2Cy9NvkSMk",
    tickets: false,
  },
  "astrograma-previzionala": {
    dodoProductId: "pdt_0NvPzV95nJqDVRRZDtV5z",
    tickets: false,
  },
  "eveniment-constelatii": {
    dodoProductId: "pdt_0NvPzUA8BuA9sri4cecFz",
    tickets: true,
  },
} as const;

type CheckoutProduct = keyof typeof checkoutCatalog;
const checkoutProducts = [
  "ghid-saturn-in-berbec",
  "astrograma-natala-si-karmica",
  "astrograma-relationala",
  "astrograma-previzionala",
  "eveniment-constelatii",
] as const satisfies readonly CheckoutProduct[];

// Dodo Payments API base URL — test.dodopayments.com for test keys
// (dodo_test_*), live.dodopayments.com for live keys (dodo_live_*).
const DODO_API_BASE =
  env.DODO_PAYMENTS_ENVIRONMENT === "live"
    ? "https://live.dodopayments.com"
    : "https://test.dodopayments.com";

const safeHttpUrl = z
  .string()
  .min(1)
  .max(2048)
  .refine(
    (v) => {
      try {
        const url = new URL(v);
        return (
          url.protocol === "https:" ||
          (url.protocol === "http:" &&
            (url.hostname === "localhost" || url.hostname === "127.0.0.1"))
        );
      } catch {
        return false;
      }
    },
    { message: "Must be a valid http(s) URL" },
  );

const ticketRulesRefine = (
  data: { product: CheckoutProduct; ticketCount: number; eventId?: string },
  ctx: z.RefinementCtx,
) => {
  const isTicketedProduct = checkoutCatalog[data.product].tickets;
  if (isTicketedProduct !== (data.eventId !== undefined)) {
    ctx.addIssue({
      code: "custom",
      message: isTicketedProduct ? "eventId is required" : "eventId is not allowed",
      path: ["eventId"],
    });
  }
  if (!isTicketedProduct && data.ticketCount !== 1) {
    ctx.addIssue({
      code: "custom",
      message: "ticketCount must be 1 for this product",
      path: ["ticketCount"],
    });
  }
};

export const createCheckoutSchema = z
  .object({
    product: z.enum(checkoutProducts),
    ticketCount: z.coerce
      .number()
      .int()
      .min(1, "ticketCount must be at least 1")
      .max(20, "ticketCount must be at most 20")
      .default(1),
    eventId: z
      .string()
      .min(1)
      .max(100)
      // Reject CR/LF and other control characters outright.
      .regex(/^[^\r\n\u0000-\u001f\u007f]*$/, "eventId contains invalid characters")
      .optional(),
    customerEmail: z.string().email().max(254).optional(),
    returnUrl: safeHttpUrl,
    cancelUrl: safeHttpUrl.optional(),
  })
  .superRefine(ticketRulesRefine);

export const verifyOrderSchema = z
  .object({
    orderId: z.string().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/),
    product: z.enum(checkoutProducts),
    ticketCount: z.coerce.number().int().min(1).max(20).default(1),
    eventId: z.string().min(1).max(100).optional(),
  })
  .superRefine(ticketRulesRefine);

/**
 * Create a Dodo Payments checkout session.
 * Returns the session id and hosted checkout URL for the overlay SDK.
 */
export async function createDodoCheckoutSession(input: {
  product: CheckoutProduct;
  ticketCount: number;
  eventId?: string;
  customerEmail?: string;
  returnUrl: string;
  cancelUrl?: string;
}): Promise<{ sessionId: string; checkoutUrl: string }> {
  const catalogEntry = checkoutCatalog[input.product];
  const quantity = catalogEntry.tickets ? input.ticketCount : 1;

  const response = await fetch(`${DODO_API_BASE}/checkouts`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.DODO_PAYMENTS_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      product_cart: [
        { product_id: catalogEntry.dodoProductId, quantity },
      ],
      billing_currency: "EUR",
      ...(input.customerEmail
        ? { customer: { email: input.customerEmail } }
        : {}),
      return_url: input.returnUrl,
      ...(input.cancelUrl ? { cancel_url: input.cancelUrl } : {}),
      metadata: {
        product: input.product,
        ticketCount: String(quantity),
        ...(input.eventId ? { eventId: input.eventId } : {}),
      },
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(
      `Dodo checkout session creation failed: ${response.status} - ${errorText}`,
    );
  }

  const data = (await response.json()) as {
    session_id?: unknown;
    checkout_url?: unknown;
  };
  if (
    typeof data.session_id !== "string" ||
    typeof data.checkout_url !== "string"
  ) {
    throw new Error("Dodo checkout session response is missing session_id or checkout_url");
  }
  return { sessionId: data.session_id, checkoutUrl: data.checkout_url };
}

interface DodoPayment {
  status?: unknown;
  metadata?: Record<string, unknown>;
}

interface DodoLineItem {
  product_id?: unknown;
  quantity?: unknown;
}

export async function isPaymentPaid(
  paymentId: string,
  product: CheckoutProduct,
  ticketCount: number,
  eventId?: string,
): Promise<boolean> {
  const headers = {
    Authorization: `Bearer ${env.DODO_PAYMENTS_API_KEY}`,
  };

  const paymentResponse = await fetch(
    `${DODO_API_BASE}/payments/${encodeURIComponent(paymentId)}`,
    { headers },
  );
  if (paymentResponse.status === 404) return false;
  if (!paymentResponse.ok) {
    throw new Error(`Dodo payment lookup failed: ${paymentResponse.status}`);
  }

  const payment = (await paymentResponse.json()) as DodoPayment;
  const expectedQuantity = checkoutCatalog[product].tickets
    ? ticketCount
    : 1;

  if (
    payment.status !== "succeeded" ||
    payment.metadata?.product !== product ||
    payment.metadata?.ticketCount !== String(expectedQuantity) ||
    (eventId !== undefined && payment.metadata?.eventId !== eventId)
  ) {
    return false;
  }

  // Defense in depth: confirm the paid line item is the bound Dodo product
  // with the expected quantity, so metadata alone cannot be forged.
  const lineItemsResponse = await fetch(
    `${DODO_API_BASE}/payments/${encodeURIComponent(paymentId)}/line-items`,
    { headers },
  );
  if (!lineItemsResponse.ok) {
    throw new Error(`Dodo line items lookup failed: ${lineItemsResponse.status}`);
  }
  const lineItemsPayload = (await lineItemsResponse.json()) as
    | DodoLineItem[]
    | { line_items?: DodoLineItem[]; items?: DodoLineItem[] };
  const lineItems: DodoLineItem[] = Array.isArray(lineItemsPayload)
    ? lineItemsPayload
    : (lineItemsPayload.line_items ?? lineItemsPayload.items ?? []);

  return lineItems.some(
    (item) =>
      item.product_id === checkoutCatalog[product].dodoProductId &&
      item.quantity === expectedQuantity,
  );
}

/**
 * POST /create-checkout
 *
 * Creates a Dodo Payments checkout session for the overlay SDK.
 * Prices are fixed in the Dodo dashboard; the client only picks a product.
 *
 * Strictly rate-limited: creating sessions triggers a Dodo API call,
 * so abusive hammering must back off well before the global limiter intervenes.
 */
router.post(
  "/create-checkout",
  strictRateLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    const SentryInstance = Sentry;

    try {
      const bodyResult = createCheckoutSchema.safeParse(req.body ?? {});
      if (!bodyResult.success) {
        throw createError(400, "Invalid checkout request body");
      }
      const { product, ticketCount, eventId, customerEmail, returnUrl, cancelUrl } =
        bodyResult.data;

      SentryInstance.setContext("checkout", {
        ticketCount,
        product,
        ...(eventId ? { eventId } : {}),
      });

      const session = await SentryInstance.startSpan(
        { op: "dodo.create-checkout", name: "create-checkout" },
        async () =>
          createDodoCheckoutSession({
            product,
            ticketCount,
            ...(eventId ? { eventId } : {}),
            ...(customerEmail ? { customerEmail } : {}),
            returnUrl,
            ...(cancelUrl ? { cancelUrl } : {}),
          }),
      );

      res.json(session);
    } catch (error) {
      console.error("Dodo checkout session creation error:", error);
      SentryInstance.captureException(error, {
        tags: { endpoint: "create-checkout" },
      });
      next(error);
    }
  },
);

/**
 * GET /checkout-session/:sessionId
 *
 * Proxies Dodo's "Get Checkout Session" so the frontend can poll a session's
 * payment outcome when the overlay's postMessage events are unreliable.
 */
router.get(
  "/checkout-session/:sessionId",
  rateLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const sessionId = z
        .string()
        .regex(/^cks_[A-Za-z0-9_-]{21}$/)
        .safeParse(req.params.sessionId);
      if (!sessionId.success) {
        throw createError(400, "Invalid checkout session id");
      }

      const response = await fetch(
        `${DODO_API_BASE}/checkouts/${encodeURIComponent(sessionId.data)}`,
        {
          headers: {
            Authorization: `Bearer ${env.DODO_PAYMENTS_API_KEY}`,
          },
        },
      );
      if (response.status === 404) {
        res.json({ paymentId: null, paymentStatus: null });
        return;
      }
      if (!response.ok) {
        throw new Error(`Dodo session lookup failed: ${response.status}`);
      }

      const data = (await response.json()) as {
        payment_id?: unknown;
        payment_status?: unknown;
      };
      res.json({
        paymentId:
          typeof data.payment_id === "string" ? data.payment_id : null,
        paymentStatus:
          typeof data.payment_status === "string"
            ? data.payment_status
            : null,
      });
    } catch (error) {
      console.error("Dodo session lookup error:", error);
      Sentry.captureException(error, {
        tags: { endpoint: "checkout-session" },
      });
      next(error);
    }
  },
);

router.post(
  "/verify-order",
  strictRateLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    const parsed = verifyOrderSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      next(createError(400, "Invalid payment verification request"));
      return;
    }

    try {
      const { orderId, product, ticketCount, eventId } = parsed.data;
      const verified = await isPaymentPaid(
        orderId,
        product,
        ticketCount,
        eventId,
      );
      res.json({ verified });
    } catch (error) {
      console.error("Dodo payment verification error:", error);
      Sentry.captureException(error, {
        tags: { endpoint: "verify-order" },
      });
      next(error);
    }
  },
);

export default router;
