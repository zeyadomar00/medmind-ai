import { describe, expect, it } from "vitest";
import { matchIntent } from "./engine";

describe("AI analyst intent matching (Arabic and English)", () => {
  it.each([
    ["Which marketing channel brings the most leads?", "best_channel"],
    ["أنهي قناة تسويق أحسن؟", "best_channel"],
    ["Which leads need follow-up?", "followup_leads"],
    ["مين محتاجين متابعة؟", "followup_leads"],
  ])("%s → %s", (q, intent) => {
    expect(matchIntent(q)).toBe(intent);
  });

  it("returns unknown for questions it can't place (the server analyst handles those)", () => {
    expect(matchIntent("tell me a joke")).toBe("unknown");
  });
});
