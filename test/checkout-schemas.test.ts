import { describe, it } from "node:test";
import assert from "node:assert/strict";
import "./setup-env.js";

import {
  createCheckoutSchema,
  verifyOrderSchema,
} from "../src/routes/checkout.js";

const validCreate = {
  product: "ghid-saturn-in-berbec",
  returnUrl: "https://astrolumina.ro/book",
};

describe("createCheckoutSchema", () => {
  it("accepts a valid minimal payload", () => {
    const res = createCheckoutSchema.safeParse(validCreate);
    assert.equal(res.success, true);
    if (res.success) {
      assert.equal(res.data.product, "ghid-saturn-in-berbec");
      assert.equal(res.data.ticketCount, 1);
    }
  });

  it("rejects an unknown product", () => {
    assert.equal(
      createCheckoutSchema.safeParse({ ...validCreate, product: "unknown" })
        .success,
      false,
    );
    assert.equal(
      createCheckoutSchema.safeParse({ ...validCreate, product: "" }).success,
      false,
    );
  });

  it("requires a valid https returnUrl", () => {
    assert.equal(
      createCheckoutSchema.safeParse({ product: "ghid-saturn-in-berbec" })
        .success,
      false,
    );
    assert.equal(
      createCheckoutSchema.safeParse({
        ...validCreate,
        returnUrl: "not-a-url",
      }).success,
      false,
    );
    assert.equal(
      createCheckoutSchema.safeParse({
        ...validCreate,
        returnUrl: "javascript:alert(1)",
      }).success,
      false,
    );
    assert.equal(
      createCheckoutSchema.safeParse({
        ...validCreate,
        returnUrl: "http://localhost:8080/book",
      }).success,
      true,
    );
  });

  it("accepts an optional valid cancelUrl and customerEmail", () => {
    const res = createCheckoutSchema.safeParse({
      ...validCreate,
      cancelUrl: "https://astrolumina.ro/cancel",
      customerEmail: "client@example.com",
    });
    assert.equal(res.success, true);
    assert.equal(
      createCheckoutSchema.safeParse({
        ...validCreate,
        customerEmail: "not-an-email",
      }).success,
      false,
    );
  });

  it("defaults ticketCount to 1 and enforces 1-20", () => {
    const res = createCheckoutSchema.safeParse({
      product: "eveniment-constelatii",
      eventId: "evt-1",
      returnUrl: "https://astrolumina.ro/e",
    });
    assert.equal(res.success, true);
    if (res.success) assert.equal(res.data.ticketCount, 1);

    for (const tc of [0, 21, -1]) {
      assert.equal(
        createCheckoutSchema.safeParse({
          product: "eveniment-constelatii",
          eventId: "evt-1",
          ticketCount: tc,
          returnUrl: "https://astrolumina.ro/e",
        }).success,
        false,
        `ticketCount ${tc} should be rejected`,
      );
    }
  });

  it("requires eventId only for the ticketed product", () => {
    assert.equal(
      createCheckoutSchema.safeParse({
        product: "eveniment-constelatii",
        returnUrl: "https://astrolumina.ro/e",
      }).success,
      false,
    );
    assert.equal(
      createCheckoutSchema.safeParse({
        ...validCreate,
        eventId: "evt-1",
      }).success,
      false,
    );
    assert.equal(
      createCheckoutSchema.safeParse({
        product: "eveniment-constelatii",
        eventId: "evt-1",
        ticketCount: 3,
        returnUrl: "https://astrolumina.ro/e",
      }).success,
      true,
    );
  });

  it("rejects eventId containing control characters", () => {
    for (const bad of ["ev\r\nX", "ev\rX", "ev\nX", "ev\tX", "ev\x00X", "ev\x1fX", "ev\x7fX"]) {
      assert.equal(
        createCheckoutSchema.safeParse({
          product: "eveniment-constelatii",
          eventId: bad,
          returnUrl: "https://astrolumina.ro/e",
        }).success,
        false,
        `eventId ${JSON.stringify(bad)} should be rejected`,
      );
    }
  });

  it("rejects eventId longer than 100 chars", () => {
    assert.equal(
      createCheckoutSchema.safeParse({
        product: "eveniment-constelatii",
        eventId: "a".repeat(101),
        returnUrl: "https://astrolumina.ro/e",
      }).success,
      false,
    );
    assert.equal(
      createCheckoutSchema.safeParse({
        product: "eveniment-constelatii",
        eventId: "a".repeat(100),
        returnUrl: "https://astrolumina.ro/e",
      }).success,
      true,
    );
  });

  it("ignores unknown fields", () => {
    const res = createCheckoutSchema.safeParse({
      ...validCreate,
      amount: 1,
      extra: true,
    });
    assert.equal(res.success, true);
  });
});

describe("verifyOrderSchema", () => {
  const validVerify = {
    orderId: "pay_abc123_XYZ",
    product: "ghid-saturn-in-berbec",
  };

  it("accepts a valid payload", () => {
    const res = verifyOrderSchema.safeParse(validVerify);
    assert.equal(res.success, true);
    if (res.success) assert.equal(res.data.ticketCount, 1);
  });

  it("rejects missing or malformed orderId", () => {
    assert.equal(verifyOrderSchema.safeParse({ product: "ghid-saturn-in-berbec" }).success, false);
    assert.equal(verifyOrderSchema.safeParse({ ...validVerify, orderId: "" }).success, false);
    assert.equal(verifyOrderSchema.safeParse({ ...validVerify, orderId: "bad id!" }).success, false);
    assert.equal(verifyOrderSchema.safeParse({ ...validVerify, orderId: "a".repeat(101) }).success, false);
  });

  it("rejects unknown product", () => {
    assert.equal(
      verifyOrderSchema.safeParse({ ...validVerify, product: "nope" }).success,
      false,
    );
  });

  it("enforces the same ticket/eventId rules", () => {
    assert.equal(
      verifyOrderSchema.safeParse({
        orderId: "pay_1",
        product: "eveniment-constelatii",
        ticketCount: 2,
      }).success,
      false,
    );
    assert.equal(
      verifyOrderSchema.safeParse({
        orderId: "pay_1",
        product: "eveniment-constelatii",
        eventId: "evt-1",
        ticketCount: 2,
      }).success,
      true,
    );
    assert.equal(
      verifyOrderSchema.safeParse({
        ...validVerify,
        ticketCount: 2,
      }).success,
      false,
    );
  });
});
