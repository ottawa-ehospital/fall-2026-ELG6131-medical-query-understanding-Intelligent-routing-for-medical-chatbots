import { describe, it, expect } from "vitest";
import { sessionLock, samePatient } from "./sessionPatient.js";

describe("sessionLock", () => {
  it("shows a session to its own patient", () => {
    expect(sessionLock("1", "1")).toBeNull();
    expect(sessionLock("007", "7")).toBeNull();
    expect(sessionLock("", "")).toBeNull();
  });

  it("has nothing to hide when there is no session", () => {
    expect(sessionLock(null, "2")).toBeNull();
  });

  it("hides a session from another patient, or when the ID is cleared", () => {
    expect(sessionLock("1", "2")).toBe("other");
    expect(sessionLock("1", "12")).toBe("other");
    expect(sessionLock("1", "")).toBe("other");
  });

  it("asks for confirmation of a session started without a Patient ID", () => {
    expect(sessionLock("", "2")).toBe("unassigned");
  });

  it("does not treat a missing ID as patient zero", () => {
    expect(samePatient("", 0)).toBe(false);
  });
});
