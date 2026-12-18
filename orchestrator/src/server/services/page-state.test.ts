import { expect, it } from "vitest";
import { pageState } from "./page-state";

it.each([
  "",
  "<header>Сайт</header><main>Данные не были загружены</main><footer>Контакты</footer>",
  '<div id="root"></div><script src="bundle.js"></script>',
  "<main>Загрузка…</main>",
  "<main>Loading...</main>",
  '<main aria-busy="true">Android</main>',
])("detects an unfinished page %s", (html) =>
  expect(pageState(html)).toBe("loading"));
it.each([
  "<main>Проверка браузера</main>",
  "<title>Just a moment...</title>",
  "Verify you are human",
])("stops at a challenge %s", (html) =>
  expect(pageState(html)).toBe("blocked"));
it("keeps a job posting in a script even before rendering", () => {
  const json = JSON.stringify({
    "@graph": [
      {
        "@type": "JobPosting",
        description:
          "Develop and maintain Android applications with Kotlin and Compose.",
      },
    ],
  });
  expect(
    pageState(
      '<script type="application/ld+json">' +
        json +
        "</script><main>Loading...</main>",
    ),
  ).toBe("ready");
});
it("does not mistake a skill for an access challenge", () =>
  expect(pageState("<main>Android developer working on CAPTCHA</main>")).toBe(
    "ready",
  ));
