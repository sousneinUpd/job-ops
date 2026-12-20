import { describe, expect, it } from "vitest";
import { recipientReview, sameRecipient } from "./recipient-review";

describe("recipient review", () => {
  it("uses card contacts and warns about conflicting notes", () => {
    const result = recipientReview(
      { mail: "new@example.com", tg: "@new_hr", name: "Recruiter" },
      "old@example.com\nTelegram: @old_hr",
    );
    expect(result).toMatchObject({
      email: "new@example.com",
      telegram: "new_hr",
      name: "Recruiter",
      differs: true,
    });
  });

  it("never restores deleted card contacts from notes", () => {
    expect(
      recipientReview({ mail: "", tg: "" }, "old@example.com"),
    ).toMatchObject({ email: "", telegram: "", differs: true });
  });

  it("compares recipients without case or surrounding whitespace", () => {
    expect(sameRecipient(" HR@example.com ", "hr@example.com")).toBe(true);
    expect(sameRecipient("", "hr@example.com")).toBe(false);
  });
});
