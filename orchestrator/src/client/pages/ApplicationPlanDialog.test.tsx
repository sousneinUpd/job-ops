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
