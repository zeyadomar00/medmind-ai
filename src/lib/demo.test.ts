import { describe, expect, it } from "vitest";
import { canResetDemo } from "./demo";

describe("demo UI gate (finding F1)", () => {
  it("never shows demo controls in a customer deployment", () => {
    for (const role of ["owner", "manager", "receptionist", "coordinator", "doctor", undefined]) {
      expect(canResetDemo(role, false, "django")).toBe(false);
    }
  });

  it("shows reset to owners and managers in a demo deployment", () => {
    expect(canResetDemo("owner", true, "django")).toBe(true);
    expect(canResetDemo("manager", true, "django")).toBe(true);
    expect(canResetDemo("receptionist", true, "django")).toBe(false);
  });

  it("lets anyone reset the in-browser mock demo", () => {
    expect(canResetDemo("doctor", true, "mock")).toBe(true);
  });
});
