import { describe, expect, it } from "vitest";
import { buildReport } from "./error-reporting";

describe("buildReport (browser error reports)", () => {
  it("keeps only the page path — no query string or fragment", () => {
    const r = buildReport("error", new Error("boom"), "https://app.example/patients/pt_1?phone=01012345678#notes");
    expect(r.url).toBe("/patients/pt_1");
    expect(r.message).toBe("Error: boom");
  });

  it("masks phone numbers and e-mails inside messages", () => {
    const r = buildReport("error", new Error("No patient +20 101 234 5678 for sara@example.com"), "https://app/x");
    expect(r.message).not.toMatch(/101|sara@/);
    expect(r.message).toContain("[number]");
    expect(r.message).toContain("[email]");
  });

  it("truncates long messages and handles non-Error values", () => {
    expect(buildReport("render", "x".repeat(1000), "/").message).toHaveLength(300);
    expect(buildReport("unhandledrejection", { weird: true }, "/").message).toBe("Unknown error");
  });
});
