import { describe, it } from "node:test";
import assert from "node:assert/strict";
import "./setup-env.js";
import type { RequestInfo, URL, RequestInit } from "node:url";

const mockFetch = (() => {
  let impl:
    | ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response>)
    | null = null;
  return {
    set: (
      fn: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
    ) => {
      impl = fn;
    },
    clear: () => {
      impl = null;
    },
    calls: [] as Array<[RequestInfo | URL, RequestInit?]>,
    invoke: async (input: RequestInfo | URL, init?: RequestInit) => {
      if (impl) {
        mockFetch.calls.push([input, init]);
        return impl(input, init);
      }
      throw new Error("fetch not mocked");
    },
  };
})();

;(globalThis as { fetch?: typeof fetch }).fetch = mockFetch.invoke.bind(
  mockFetch,
);

import {
  createCheckoutSchema,
  verifyOrderSchema,
  createDodoCheckoutSession,
  isPaymentPaid,
} from "../src/routes/checkout.js";

function mockResponse(ok: boolean, data: unknown, status = 200) {
  return {
    ok,
    status,
    json: async () => data,
    text: async () => JSON.stringify(data),
  } as Response;
}

describe("createDodoCheckoutSession", () => {
  it("posts product_cart with bound product_id and metadata to test host", async () => {
    mockFetch.set(async () =>
      mockResponse(true, {
        session_id: "cks_123",
        checkout_url: "https://test.checkout.dodopayments.com/session/cks_123",
      }),
    );
    mockFetch.calls = [];

    const result = await createDodoCheckoutSession({
      product: "ghid-saturn-in-berbec",
      ticketCount: 1,
      customerEmail: "client@example.com",
      returnUrl: "https://astrolumina.ro/book",
    });

    assert.equal(result.sessionId, "cks_123");
    const [url, init] = mockFetch.calls[0];
    assert.equal(url, "https://test.dodopayments.com/checkouts");
    assert.equal(init?.method, "POST");
    assert.equal(
      (init?.headers as Record<string, string>).Authorization,
      "Bearer dodo_test_dummy",
    );
    const body = JSON.parse(init!.body as string);
    assert.deepEqual(body.product_cart, [
      { product_id: "pdt_0NvPzTyjoSgOITbjZuMSx", quantity: 1 },
    ]);
    assert.equal(body.billing_currency, "EUR");
    assert.equal(body.return_url, "https://astrolumina.ro/book");
    assert.deepEqual(body.customer, { email: "client@example.com" });
    assert.equal(body.metadata.product, "ghid-saturn-in-berbec");
    assert.equal(body.metadata.ticketCount, "1");
    mockFetch.clear();
  });

  it("uses ticketCount as quantity and adds eventId for the event product", async () => {
    mockFetch.set(async () =>
      mockResponse(true, {
        session_id: "cks_456",
        checkout_url: "https://test.checkout.dodopayments.com/session/cks_456",
      }),
    );
    mockFetch.calls = [];

    await createDodoCheckoutSession({
      product: "eveniment-constelatii",
      ticketCount: 3,
      eventId: "evt-9",
      returnUrl: "https://astrolumina.ro/event",
    });

    const [, init] = mockFetch.calls[0];
    const body = JSON.parse(init!.body as string);
    assert.deepEqual(body.product_cart, [
      { product_id: "pdt_0NvPzUA8BuA9sri4cecFz", quantity: 3 },
    ]);
    assert.equal(body.metadata.ticketCount, "3");
    assert.equal(body.metadata.eventId, "evt-9");
    assert.equal(body.customer, undefined);
    mockFetch.clear();
  });

  it("throws when Dodo returns a non-ok response", async () => {
    mockFetch.set(async () => mockResponse(false, { error: "bad key" }, 401));
    await assert.rejects(
      createDodoCheckoutSession({
        product: "ghid-saturn-in-berbec",
        ticketCount: 1,
        returnUrl: "https://astrolumina.ro/book",
      }),
      /Dodo checkout session creation failed: 401/,
    );
    mockFetch.clear();
  });

  it("throws when the response lacks session_id or checkout_url", async () => {
    mockFetch.set(async () => mockResponse(true, { session_id: "cks_only" }));
    await assert.rejects(
      createDodoCheckoutSession({
        product: "ghid-saturn-in-berbec",
        ticketCount: 1,
        returnUrl: "https://astrolumina.ro/book",
      }),
      /missing session_id or checkout_url/,
    );
    mockFetch.clear();
  });
});

describe("isPaymentPaid", () => {
  const paidPayment = {
    status: "succeeded",
    metadata: {
      product: "ghid-saturn-in-berbec",
      ticketCount: "1",
    },
  };
  const paidLineItems = {
    line_items: [
      { product_id: "pdt_0NvPzTyjoSgOITbjZuMSx", quantity: 1 },
    ],
  };

  function mockPaidFetch() {
    mockFetch.set(async (input) => {
      const url = String(input);
      if (url.endsWith("/line-items")) return mockResponse(true, paidLineItems);
      return mockResponse(true, paidPayment);
    });
    mockFetch.calls = [];
  }

  it("returns true for a succeeded payment with matching metadata and line items", async () => {
    mockPaidFetch();
    assert.equal(
      await isPaymentPaid("pay_abc", "ghid-saturn-in-berbec", 1),
      true,
    );
    mockFetch.clear();
  });

  it("returns false for a 404 payment", async () => {
    mockFetch.set(async () => mockResponse(false, {}, 404));
    assert.equal(
      await isPaymentPaid("pay_missing", "ghid-saturn-in-berbec", 1),
      false,
    );
    mockFetch.clear();
  });

  it("returns false when status is not succeeded", async () => {
    mockFetch.set(async (input) => {
      const url = String(input);
      if (url.endsWith("/line-items")) return mockResponse(true, paidLineItems);
      return mockResponse(true, { ...paidPayment, status: "processing" });
    });
    assert.equal(
      await isPaymentPaid("pay_abc", "ghid-saturn-in-berbec", 1),
      false,
    );
    mockFetch.clear();
  });

  it("returns false when metadata product does not match", async () => {
    mockFetch.set(async (input) => {
      const url = String(input);
      if (url.endsWith("/line-items")) return mockResponse(true, paidLineItems);
      return mockResponse(true, {
        ...paidPayment,
        metadata: { product: "astrograma-relationala", ticketCount: "1" },
      });
    });
    assert.equal(
      await isPaymentPaid("pay_abc", "ghid-saturn-in-berbec", 1),
      false,
    );
    mockFetch.clear();
  });

  it("returns false when the line item is a different product", async () => {
    mockFetch.set(async (input) => {
      const url = String(input);
      if (url.endsWith("/line-items")) {
        return mockResponse(true, {
          line_items: [
            { product_id: "pdt_0NvPzV3KS9Wbgo6ruFcmA", quantity: 1 },
          ],
        });
      }
      return mockResponse(true, paidPayment);
    });
    assert.equal(
      await isPaymentPaid("pay_abc", "ghid-saturn-in-berbec", 1),
      false,
    );
    mockFetch.clear();
  });

  it("verifies ticketed payments against quantity and eventId", async () => {
    mockFetch.set(async (input) => {
      const url = String(input);
      if (url.endsWith("/line-items")) {
        return mockResponse(true, {
          line_items: [
            { product_id: "pdt_0NvPzUA8BuA9sri4cecFz", quantity: 3 },
          ],
        });
      }
      return mockResponse(true, {
        status: "succeeded",
        metadata: {
          product: "eveniment-constelatii",
          ticketCount: "3",
          eventId: "evt-9",
        },
      });
    });
    mockFetch.calls = [];
    assert.equal(
      await isPaymentPaid("pay_evt", "eveniment-constelatii", 3, "evt-9"),
      true,
    );
    assert.equal(
      await isPaymentPaid("pay_evt", "eveniment-constelatii", 3, "evt-other"),
      false,
    );
    mockFetch.clear();
  });
});

describe("checkout schemas", () => {
  it("createCheckoutSchema ignores client-supplied amount/currency", () => {
    const res = createCheckoutSchema.safeParse({
      product: "ghid-saturn-in-berbec",
      returnUrl: "https://astrolumina.ro/book",
      amount: 1,
      currency: "USD",
    });
    assert.equal(res.success, true);
    if (res.success) {
      assert.equal("amount" in res.data, false);
      assert.equal("currency" in res.data, false);
    }
  });

  it("verifyOrderSchema accepts Dodo payment ids", () => {
    const res = verifyOrderSchema.safeParse({
      orderId: "pay_2xK9mQwErTy",
      product: "astrograma-natala-si-karmica",
    });
    assert.equal(res.success, true);
  });
});
