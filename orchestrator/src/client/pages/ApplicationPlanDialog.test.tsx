import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { fetchApi } from "../api/core";
import { renderWithQueryClient } from "../test/renderWithQueryClient";
import { ApplicationPlanDialog } from "./ApplicationPlanDialog";

vi.mock("../api/core", () => ({ fetchApi: vi.fn() }));

it("previews edited selections without sending and clears the result on edits", async () => {
  const row = {
    id: "1",
    title: "Android",
    company: "Acme",
    draft: "Hello",
    channels: { email: "hr@example.com" },
    market: "ru",
    warning: "",
  };
  const api = vi.mocked(fetchApi);
  api.mockImplementation(async (path) => {
    if (path === "/local-agents/plans/options") return [row];
    if (path === "/local-agents/cvs") return [];
    if (path === "/local-agents/plans/preview")
      return { rows: [{ ...row, cv: null, issues: ["Нет резюме"] }] };
    throw Error("Unexpected request");
  });
  renderWithQueryClient(<ApplicationPlanDialog ids={["1"]} close={() => {}} />);
  const draft = await screen.findByLabelText("Текст: Android");
  fireEvent.change(draft, { target: { value: "Edited" } });
  fireEvent.click(screen.getByText("Проверить без отправки"));
  expect(await screen.findByText("Нет резюме")).toBeTruthy();
  const call = api.mock.calls.find(
    ([path]) => path === "/local-agents/plans/preview",
  );
  expect(JSON.parse(String(call?.[1]?.body))).toEqual({
    mode: "manual",
    market: "ru",
    language: "ru",
    items: [{ id: "1", draft: "Edited", channels: ["email"] }],
  });
  fireEvent.change(draft, { target: { value: "Again" } });
  await waitFor(() => expect(screen.queryByText("Нет резюме")).toBeNull());
});

it("requires explicit approval after preview and keeps the selected manual channels", async () => {
  const api = vi.mocked(fetchApi);
  api.mockClear();
  const row = {
    id: "42",
    company: "Example",
    market: "ru",
    title: "Mobile",
    draft: "Hello",
    channels: { email: "hr@example.org", hh: "https://hh.ru/vacancy/1" },
    warning: "",
  };
  const cv = { id: "v", title: "CV", version: 1, market: "ru", language: "ru" };
  api.mockImplementation(async (path) => {
    if (path.endsWith("options")) return [row];
    if (path.endsWith("cvs")) return [cv];
    if (path.endsWith("preview"))
      return {
        review: "token",
        rows: [
          {
            ...row,
            cv,
            issues: ["Нет свежего подтверждения, что вакансия открыта."],
          },
        ],
      };
    if (path.endsWith("dispatch"))
      return {
        rows: [
          {
            ...row,
            cv,
            status: { email: "sent", hh: "manual" },
            note: "Accepted",
          },
        ],
      };
    throw Error("Unexpected request");
  });
  const confirm = vi
    .spyOn(window, "confirm")
    .mockReturnValueOnce(false)
    .mockReturnValueOnce(true);
  try {
    renderWithQueryClient(
      <ApplicationPlanDialog ids={["42"]} close={() => {}} />,
    );
    await screen.findByLabelText("Текст: Mobile");
    fireEvent.click(screen.getByText("Проверить без отправки"));
    const send = await screen.findByRole("button", {
      name: /Отправить через Gmail/,
    });
    expect(send).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/Я проверил/));
    fireEvent.click(send);
    expect(api.mock.calls.some(([p]) => p.endsWith("dispatch"))).toBe(false);
    fireEvent.click(send);
    expect(await screen.findByText("Accepted")).toBeTruthy();
    expect(screen.getByText("Подтвердить отправку")).toBeTruthy();
    expect(api.mock.calls.filter(([p]) => p.endsWith("dispatch"))).toHaveLength(
      1,
    );
  } finally {
    confirm.mockRestore();
  }
});

it("uses the saved base even when the vacancy is unverified and the model is offline", async () => {
  const row = {
    id: "1",
    title: "Senior Android Developer (Kotlin) · Jobs_IT",
    company: "Example",
    market: "ru",
    description: "Ищем опыт Compose",
    warning: "Нет свежего подтверждения",
    channels: { telegram: "@example" },
    draft: "",
  };
  vi.mocked(fetchApi).mockImplementation(async (path) => {
    if (path.endsWith("/background"))
      return {
        ru: "Привет!\nРаботал с Java.\nПисал тесты.\nРазработал UI на Compose.",
      };
    if (path.endsWith("/options")) return [row];
    if (path.endsWith("/cvs")) return [];
    throw Error("offline");
  });
  renderWithQueryClient(<ApplicationPlanDialog ids={["1"]} close={() => {}} />);
  await screen.findByText("Общее сопроводительное · RU");
  fireEvent.click(await screen.findByText("Создать сопроводительное"));
  const field = screen.getByLabelText(
    "Текст: Senior Android Developer (Kotlin) · Jobs_IT",
  ) as HTMLTextAreaElement;
  await waitFor(() =>
    expect(field.value).toContain("Разработал UI на Compose."),
  );
  expect(field.value).toContain(
    "Заинтересовала ваша вакансия Senior Android Developer.",
  );
  expect(field.value).not.toMatch(
    /Откликаюсь на вакансию|Jobs_IT|Kotlin|Example/,
  );
  expect(field.value).toContain("Привет!");
  expect(field.value).not.toContain("Java");
});
