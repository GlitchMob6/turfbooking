import { describe, it, expect } from "vitest";
import { normalizeIndianPhone, usernameSchema } from "@/lib/validation";

describe("Input validation", () => {
  it("normalizes Indian mobile numbers cleanly to E.164", () => {
    expect(normalizeIndianPhone("9876543210")).toBe("+919876543210");
    expect(normalizeIndianPhone("+91 98765 43210")).toBe("+919876543210");
    expect(normalizeIndianPhone("919876543210")).toBe("+919876543210");
    expect(normalizeIndianPhone("09876543210")).toBe("+919876543210");
    expect(normalizeIndianPhone("1234567890")).toBeNull();
    expect(normalizeIndianPhone("98765")).toBeNull();
  });

  it("validates player display usernames", () => {
    expect(usernameSchema.safeParse("Virat").success).toBe(true);
    expect(usernameSchema.safeParse("Super Kings XI").success).toBe(true);
    expect(usernameSchema.safeParse("A").success).toBe(false);
    expect(usernameSchema.safeParse("<script>").success).toBe(false);
  });
});
