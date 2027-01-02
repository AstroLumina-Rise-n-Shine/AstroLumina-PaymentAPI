import { describe, it } from "node:test";
import assert from "node:assert/strict";
import "./setup-env-process.js";

import {
  createCheckoutSchema,
  verifyOrderSchema,
} from "../src/routes/checkout.js";

const RETURN_URL = "https://astrolumina.ro/booking";

describe("createCheckoutSchema", () => {
  it("accepts every catalog product", () => {
    for (const product of [
      "ghid-saturn-in-berbec",
      "astrograma-natala-si-karmica",
      "astrograma-relationala",
      "astrograma-previzionala",
    ]) {
      const res = createCheckoutSchema.safeParse({ product, returnUrl: RETURN_URL });
      assert.equal(res.success, true, product);
    }
  });

  it("coerces ticketCount from strings", () => {
    const res = createCheckoutSchema.safeParse({
      product: "eveniment-constelatii",
      eventId: "evt-1",
      ticketCount: "4",
      returnUrl: RETURN_URL,
    });
    assert.equal(res.success, true);
    if (res.success) assert.equal(res.data.ticketCount, 4);
  });

  it("rejects ticketCount above 20 for the event product", () => {
    assert.equal(
      createCheckoutSchema.safeParse({
        product: "eveniment-constelatii",
        eventId: "evt-1",
        ticketCount: 21,
        returnUrl: RETURN_URL,
      }).success,
      false,
    );
  });

  it("rejects non-integer ticketCount", () => {
    assert.equal(
      createCheckoutSchema.safeParse({
        product: "eveniment-constelatii",
        eventId: "evt-1",
        ticketCount: 2.5,
        returnUrl: RETURN_URL,
      }).success,
      false,
    );
  });

  it("rejects ticketCount other than 1 for non-ticketed products", () => {
    assert.equal(
      createCheckoutSchema.safeParse({
        product: "ghid-saturn-in-berbec",
        ticketCount: 2,
        returnUrl: RETURN_URL,
      }).success,
      false,
    );
  });

  it("rejects returnUrl with non-http protocols", () => {
    for (const bad of [
      "ftp://astrolumina.ro/x",
      "file:///etc/passwd",
      "data:text/html,x",
      "//astrolumina.ro/path",
    ]) {
      assert.equal(
        createCheckoutSchema.safeParse({
          product: "ghid-saturn-in-berbec",
          returnUrl: bad,
        }).success,
        false,
        bad,
      );
    }
  });

  it("rejects returnUrl longer than 2048 chars", () => {
    assert.equal(
      createCheckoutSchema.safeParse({
        product: "ghid-saturn-in-berbec",
        returnUrl: `https://astrolumina.ro/${"a".repeat(2048)}`,
      }).success,
      false,
    );
  });

  it("rejects invalid customerEmail", () => {
    assert.equal(
      createCheckoutSchema.safeParse({
        product: "ghid-saturn-in-berbec",
        customerEmail: "not-an-email",
        returnUrl: RETURN_URL,
      }).success,
      false,
    );
  });

  it("rejects invalid cancelUrl", () => {
    assert.equal(
      createCheckoutSchema.safeParse({
        product: "ghid-saturn-in-berbec",
        cancelUrl: "notaurl",
        returnUrl: RETURN_URL,
      }).success,
      false,
    );
  });
});

describe("verifyOrderSchema", () => {
  it("requires orderId matching the allowed charset", () => {
    assert.equal(
      verifyOrderSchema.safeParse({
        orderId: "pay_abc-DEF_123",
        product: "ghid-saturn-in-berbec",
      }).success,
      true,
    );
    for (const bad of ["pay id", "pay/id", "pay.id", "pay+id"]) {
      assert.equal(
        verifyOrderSchema.safeParse({
          orderId: bad,
          product: "ghid-saturn-in-berbec",
        }).success,
        false,
        bad,
      );
    }
  });

  it("rejects missing product", () => {
    assert.equal(
      verifyOrderSchema.safeParse({ orderId: "pay_abc" }).success,
      false,
    );
  });

  it("rejects ticketCount above 20", () => {
    assert.equal(
      verifyOrderSchema.safeParse({
        orderId: "pay_abc",
        product: "eveniment-constelatii",
        eventId: "evt-1",
        ticketCount: 25,
      }).success,
      false,
    );
  });
});
