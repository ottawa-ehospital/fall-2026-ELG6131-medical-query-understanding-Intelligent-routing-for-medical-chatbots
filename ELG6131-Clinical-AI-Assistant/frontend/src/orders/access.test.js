import { describe, it, expect } from "vitest";
import { canUseOrders } from "./access.js";

describe("canUseOrders", () => {
  it("allows a Doctor login", () => {
    expect(canUseOrders({ type: "Doctor", id: 1 })).toBe(true);
  });

  it("blocks a Patient login", () => {
    expect(canUseOrders({ type: "Patient", id: 2 })).toBe(false);
  });
});

describe("canUseOrders without a login", () => {
  it("allows a missing login while the dashboard is reachable unauthenticated", () => {
    expect(canUseOrders(null)).toBe(true);
  });
});
