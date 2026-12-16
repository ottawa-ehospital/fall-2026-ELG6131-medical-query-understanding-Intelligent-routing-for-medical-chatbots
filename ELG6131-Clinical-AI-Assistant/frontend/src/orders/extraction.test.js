import { describe, it, expect, vi, beforeEach } from "vitest";
import { extractOrder, autofillAvailability } from "./extraction.js";

global.fetch = vi.fn();

const mockExtraction = (data) => {
  global.fetch.mockResolvedValueOnce({
    ok: true,
    json: async () => data,
  });
};

const mockError = () => {
  global.fetch.mockResolvedValueOnce({
    ok: false,
    json: async () => ({ error: "API error" }),
  });
};

describe("extractOrder (LLM-based via API)", () => {
  beforeEach(() => {
    global.fetch.mockClear();
  });

  describe("API Integration", () => {
    it("calls the backend API with correct parameters", async () => {
      mockExtraction({ values: {} });
      await extractOrder("Doctor: test", "prescription");

      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining("/extract-order"),
        expect.objectContaining({
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ transcript: "Doctor: test", formType: "prescription" }),
        })
      );
    });
  });

  describe("Edge Cases", () => {
    it("returns empty extraction for empty transcript", async () => {
      const result = await extractOrder("", "prescription");
      expect(result).toEqual({ orders: [] });
    });

    it("returns empty extraction for whitespace-only transcript", async () => {
      const result = await extractOrder("   \n\n  ", "bloodTest");
      expect(result).toEqual({ orders: [] });
    });
  });

  describe("Error Handling", () => {
    it("throws the backend's error", async () => {
      mockError();
      await expect(extractOrder("Doctor: test", "prescription")).rejects.toThrow("API error");
    });

    it("throws the status when the error body is not JSON", async () => {
      global.fetch.mockResolvedValueOnce({
        ok: false,
        status: 502,
        json: async () => {
          throw new SyntaxError("Unexpected token <");
        },
      });
      await expect(extractOrder("Doctor: test", "prescription")).rejects.toThrow("502");
    });

    it("throws on network errors", async () => {
      global.fetch.mockRejectedValueOnce(new Error("Network error"));
      await expect(extractOrder("Doctor: test", "prescription")).rejects.toThrow("Network error");
    });
  });

  it("names the medicines to skip when there are some", async () => {
    mockExtraction({ values: {} });
    await extractOrder("Doctor: test", "prescription", ["Amoxicillin"]);
    expect(JSON.parse(global.fetch.mock.calls[0][1].body).exclude).toEqual(["Amoxicillin"]);
  });

  it("returns the extracted values", async () => {
    const values = { medicine: { value: "amoxicillin", quote: "amoxicillin 500 mg" } };
    mockExtraction({ values });
    expect(await extractOrder("Doctor: amoxicillin 500 mg", "prescription")).toEqual({ values });
  });
});

describe("autofillAvailability", () => {
  it("disables when no transcript", () => {
    const result = autofillAvailability("");
    expect(result.enabled).toBe(false);
    expect(result.reason).toMatch(/Passive Listen/);
  });

  it("disables for whitespace-only input", () => {
    const result = autofillAvailability("  \n  ");
    expect(result.enabled).toBe(false);
  });

  it("enables when transcript exists", () => {
    const result = autofillAvailability("Doctor: hello");
    expect(result.enabled).toBe(true);
    expect(result.reason).toBe("");
  });
});

describe("autofillAvailability and the recorded patient", () => {
  const check = (recordedFor, orderFor) => autofillAvailability("Doctor: hi", { recordedFor, orderFor });

  it("allows a recording made for the order's patient", () => {
    expect(check("7", "7").enabled).toBe(true);
    expect(check("007", "7").enabled).toBe(true);
    expect(check("", "").enabled).toBe(true);
  });

  it("blocks another patient's recording", () => {
    const result = check("1", "2");
    expect(result).toMatchObject({ enabled: false, assignable: false });
    expect(result.reason).toContain("patient ID 1");
  });

  it("blocks a patient's recording on an order without a patient", () => {
    expect(check("1", "").enabled).toBe(false);
  });

  it("lets the doctor claim a recording made without a Patient ID", () => {
    expect(check("", "2")).toMatchObject({ enabled: false, assignable: true });
  });
});
