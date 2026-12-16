import { describe, it, expect } from "vitest";
import { destinationsFor } from "./destinations.js";

const all = [
  { id: 1, kind: "pharmacy", name: "Pharmacy A" },
  { id: 1, kind: "lab", name: "Lab A" },
];

describe("destinationsFor", () => {
  it("offers only pharmacies for a prescription", () => {
    expect(destinationsFor(all, "prescription").map((d) => d.name)).toEqual(["Pharmacy A"]);
  });

  it("offers only labs for a laboratory requisition", () => {
    expect(destinationsFor(all, "bloodTest").map((d) => d.name)).toEqual(["Lab A"]);
  });

  it("offers nothing before destinations have loaded", () => {
    expect(destinationsFor([], "prescription")).toEqual([]);
  });
});
