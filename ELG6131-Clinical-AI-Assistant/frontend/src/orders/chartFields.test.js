import { describe, it, expect } from "vitest";
import { splitName } from "./chartFields.js";
import { startDraft, editField } from "./orderDraft.js";

describe("splitting a full name", () => {
  it.each([
    ["Henry James Wilson", "Henry", "James", "Wilson"],
    ["Larry Gonzalez", "Larry", "", "Gonzalez"],
    ["Anna Van Dyke", "Anna", "", "Van Dyke"],
    ["Maria Elena de la Cruz", "Maria", "Elena", "de la Cruz"],
    ["Jan van der Berg", "Jan", "", "van der Berg"],
    ["Robert Thomas II", "Robert", "", "Thomas II"],
    ["Van Morrison", "Van", "", "Morrison"],
    ["John Le", "John", "", "Le"],
    ["Cher", "Cher", "", ""],
  ])("%s", (name, first, middle, last) => {
    expect(splitName(name)).toEqual({ first, middle, last });
  });
});

describe("patient name on a laboratory requisition", () => {
  it("uses the chart's own name parts when it has them", () => {
    const chart = { displayName: "Ana Garcia Lopez", nameParts: { first: "Ana", middle: "", last: "Garcia Lopez" } };
    const draft = startDraft("bloodTest", chart);
    expect(draft.values.patientLastName).toBe("Garcia Lopez");
    expect(draft.hints).toEqual({});
  });

  it("asks the doctor to check a guessed split until the name is edited", () => {
    const draft = startDraft("bloodTest", { displayName: "Ana Garcia Lopez" });
    expect(draft.hints.patientLastName).toBeTruthy();
    expect(editField(draft, "patientLastName", "Garcia Lopez").hints).toEqual({});
  });

  it("needs no check for a two-word name", () => {
    expect(startDraft("bloodTest", { displayName: "Larry Gonzalez" }).hints).toEqual({});
  });
});
