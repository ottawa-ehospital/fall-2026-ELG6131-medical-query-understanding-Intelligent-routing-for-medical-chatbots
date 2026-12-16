import { describe, it, expect } from "vitest";
import {
  startDraft,
  editField,
  applyExtraction,
  fieldQuote,
  fieldValue,
  unresolvedFlags,
  FORM_TYPES,
  approveDraft,
  canApprove,
  isApproved,
} from "./orderDraft.js";
import { TEMPLATES } from "./templates.js";

const chart = {
  displayName: "Henry James Wilson",
  patientId: 42,
  demographics: {
    gender: "Male",
    dateOfBirth: "1966-04-02",
    healthNumber: "123456789-ABC",
    phone: "6131230006",
    address: "2779 Sarsfield Road, Ottawa, ON K0A 3E0",
  },
  allergies: [{ name: "Penicillin", severity: "Severe" }, { name: "Latex" }],
  prescriptions: [{ description: "Metformin", dose: "500 mg", frequency: "BID" }],
};
const clinician = { name: "Dr. Roe", address: "", licenseNumber: "LIC-10001" };

const heard = (value, quote = "q") => ({ value, quote });
const completed = () => {
  const draft = editField(startDraft("prescription", chart), "diagnosis", "Pharyngitis");
  return editField(draft, "medicine", "Amoxicillin");
};

const namesIn = (blocks) =>
  blocks.flatMap((b) => [
    ...(b.row || []).map((e) => (typeof e === "string" ? e : e.name)),
    ...namesIn(b.blocks || []),
    ...(b.columns || []).flatMap((c) => namesIn(c.blocks)),
  ]);

describe("templates", () => {
  it("offers the two eHospital forms", () => {
    expect(FORM_TYPES.map((t) => t.key)).toEqual(["prescription", "bloodTest"]);
  });

  it.each(Object.values(TEMPLATES))("lays out every field once: $key", (template) => {
    // Shown in the safety banner rather than on the form.
    const offForm = ["allergies", "currentMedications"];
    const expected = Object.keys(template.fields).filter((n) => !offForm.includes(n));
    expect(namesIn(template.layout).sort()).toEqual(expected.sort());
  });
});

describe("prescription draft", () => {
  it("pre-fills patient identity, allergies and current medications from the chart", () => {
    const draft = startDraft("prescription", chart);
    expect(fieldValue(draft, "patientName")).toBe("Henry James Wilson");
    expect(fieldValue(draft, "patientId")).toBe("42");
    expect(fieldValue(draft, "allergies")).toBe("Penicillin (Severe); Latex");
    expect(fieldValue(draft, "currentMedications")).toBe("Metformin 500 mg BID");
  });

  it("starts with Days as the duration unit and records the creation time", () => {
    const draft = startDraft("prescription", chart, null, new Date(2026, 10, 29, 11, 21));
    expect(fieldValue(draft, "durationUnit")).toBe("Days");
    expect(fieldValue(draft, "creationTime")).toBe("2026-11-29 11:21");
  });

  it("requires a diagnosis and a medicine", () => {
    expect(unresolvedFlags(startDraft("prescription", chart))).toEqual(["diagnosis", "medicine"]);
  });

  it("keeps the flag when a field holds only blank text", () => {
    const draft = editField(startDraft("prescription", chart), "medicine", "   ");
    expect(unresolvedFlags(draft)).toContain("medicine");
  });

  it("flags patient fields the chart cannot supply", () => {
    expect(unresolvedFlags(startDraft("prescription", null))).toContain("patientName");
  });
});

describe("laboratory requisition draft", () => {
  it("pre-fills the patient from the chart", () => {
    expect(startDraft("bloodTest", chart, clinician).values).toMatchObject({
      patientFirstName: "Henry",
      patientMiddleName: "James",
      patientLastName: "Wilson",
      healthNumber: "123456789-ABC",
      sex: "M",
      dateOfBirth: "1966-04-02",
      province: "ON",
      patientPhone: "6131230006",
      patientAddress: "2779 Sarsfield Road, Ottawa, ON K0A 3E0",
    });
  });

  it("pre-fills the requisitioning clinician and defaults to OHIP", () => {
    expect(startDraft("bloodTest", chart, clinician).values).toMatchObject({
      clinicianName: "Dr. Roe",
      cpsoNumber: "LIC-10001",
      payer: "ohip",
    });
  });

  it("is flagged until a test is selected", () => {
    let draft = startDraft("bloodTest", chart);
    expect(unresolvedFlags(draft)).toEqual(["orderables"]);
    draft = editField(draft, "cbc", "yes");
    expect(unresolvedFlags(draft)).toEqual([]);
    expect(unresolvedFlags(editField(draft, "cbc", ""))).toEqual(["orderables"]);
  });

  it("counts a test listed under Other Tests", () => {
    const draft = editField(startDraft("bloodTest", chart), "otherTests", "Ferritin");
    expect(canApprove(draft)).toBe(true);
  });

  it("does not count options that only qualify a test", () => {
    const draft = editField(startDraft("bloodTest", chart), "psaCoverage", "insured");
    expect(unresolvedFlags(draft)).toEqual(["orderables"]);
  });
});

describe("applying an extraction result", () => {
  it("fills stated values and keeps their source quote", () => {
    const draft = applyExtraction(startDraft("prescription", chart), {
      values: { medicine: heard("Amoxicillin", "I'm giving you amoxicillin") },
    });
    expect(fieldValue(draft, "medicine")).toBe("Amoxicillin");
    expect(fieldQuote(draft, "medicine")).toBe("I'm giving you amoxicillin");
    expect(unresolvedFlags(draft)).toEqual(["diagnosis"]);
  });

  it("matches dropdown values regardless of case and drops unknown ones", () => {
    const draft = applyExtraction(startDraft("prescription", chart), {
      values: { route: heard("oral"), doseUnit: heard("spoonfuls") },
    });
    expect(fieldValue(draft, "route")).toBe("Oral");
    expect(fieldValue(draft, "doseUnit")).toBe("");
  });

  it("ticks checkboxes and choices", () => {
    const draft = applyExtraction(startDraft("bloodTest", chart), {
      values: { cbc: heard(true), sodium: heard("no"), glucoseType: heard("fasting"), hepatitis: heard("acute") },
    });
    expect(fieldValue(draft, "cbc")).toBe("yes");
    expect(fieldValue(draft, "sodium")).toBe("");
    expect(fieldValue(draft, "glucoseType")).toBe("Fasting");
    expect(fieldValue(draft, "hepatitis")).toBe("acute");
  });

  it("never overwrites chart or manual fields, or invents fields", () => {
    const draft = applyExtraction(startDraft("bloodTest", chart), {
      values: { patientLastName: heard("Else"), signature: heard("Forged"), madeUp: heard("x") },
    });
    expect(fieldValue(draft, "patientLastName")).toBe("Wilson");
    expect(fieldValue(draft, "signature")).toBe("");
    expect(draft.values).not.toHaveProperty("madeUp");
  });

  it("ignores a result about a different medicine", () => {
    const draft = editField(startDraft("prescription", chart), "medicine", "Ibuprofen");
    const result = { values: { medicine: heard("Amoxicillin"), dose: heard("500") } };
    expect(applyExtraction(draft, result)).toBe(draft);
  });

  it("never overwrites what the doctor typed", () => {
    const draft = editField(startDraft("bloodTest", chart), "otherTests", "Ferritin");
    const filled = applyExtraction(draft, { values: { otherTests: heard("TSH"), cbc: heard("yes") } });
    expect(fieldValue(filled, "otherTests")).toBe("Ferritin");
    expect(fieldValue(filled, "cbc")).toBe("yes");
  });

  it("reads a singular duration unit", () => {
    const draft = applyExtraction(startDraft("prescription", chart), {
      values: { duration: heard("1"), durationUnit: heard("week") },
    });
    expect(fieldValue(draft, "durationUnit")).toBe("Weeks");
  });

  it("leaves the unit empty when a duration is heard without one", () => {
    const draft = applyExtraction(startDraft("prescription", chart), { values: { duration: heard("2") } });
    expect(fieldValue(draft, "durationUnit")).toBe("");
  });

  it("ignores blank extracted values", () => {
    const draft = applyExtraction(startDraft("prescription", chart), { values: { medicine: heard("  ") } });
    expect(unresolvedFlags(draft)).toContain("medicine");
  });

  it("drops the quote when the doctor edits the value", () => {
    let draft = applyExtraction(startDraft("prescription", chart), { values: { dose: heard("500") } });
    draft = editField(draft, "dose", "250");
    expect(fieldQuote(draft, "dose")).toBe("");
  });
});

describe("approve and send", () => {
  it("blocks approval while flags remain", () => {
    expect(isApproved(approveDraft(startDraft("prescription", chart)))).toBe(false);
  });

  it("revokes approval on any edit", () => {
    const approved = approveDraft(completed());
    expect(isApproved(approved)).toBe(true);
    expect(isApproved(editField(approved, "dose", "250"))).toBe(false);
    expect(isApproved(applyExtraction(approved, { values: { dose: heard("250") } }))).toBe(false);
    expect(isApproved(applyExtraction(approved, { values: {} }))).toBe(true);
  });
});
