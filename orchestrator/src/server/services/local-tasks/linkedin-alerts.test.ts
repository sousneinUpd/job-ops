import { expect, it } from "vitest";
import { alertLinks } from "./linkedin-alerts";

it("extracts canonical vacancy links only and drops recipient tracking", () => {
  const links = alertLinks(
    '<a href="https://www.linkedin.com/comm/jobs/view/123?trk=private">Senior Android</a><a href="https://linkedin.com/jobs/view/123">Android developer</a><a href="https://evil.test/jobs/view/456">Kotlin</a><a href="https://www.linkedin.com.evil.test/jobs/view/456">Android</a>',
  );
  expect(links).toHaveLength(1);
  expect(links[0]).toMatchObject({
    url: "https://www.linkedin.com/jobs/view/123",
    description: "",
    category: "review",
  });
  expect(JSON.stringify(links)).not.toContain("private");
});
