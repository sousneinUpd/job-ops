import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fetchApi } from "../api/core";
import { VacancyQuestions } from "./VacancyQuestions";

vi.mock("../api/core", () => ({ fetchApi: vi.fn() }));

describe("VacancyQuestions", () => {
  it("generates editable answers and keeps edits when collapsed", async () => {
    vi.mocked(fetchApi).mockResolvedValueOnce({ answer: "Первый ответ" });
    render(<VacancyQuestions id="job" cvId="cv" />);
    const toggle = screen.getByRole("button", { name: "Вопросы работодателя" });
    fireEvent.click(toggle);
    fireEvent.change(screen.getByLabelText("Вопросы и варианты ответов"), {
      target: { value: "Опыт? Да / Нет" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Сгенерировать ответы" }),
    );
    await waitFor(() =>
      expect(fetchApi).toHaveBeenCalledWith("/local-agents/plans/questions", {
        method: "POST",
        body: JSON.stringify({
          id: "job",
          cvId: "cv",
          questions: "Опыт? Да / Нет",
        }),
      }),
    );
    const answer = await screen.findByLabelText("Ответы");
    fireEvent.change(answer, { target: { value: "Правка" } });
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    expect((screen.getByLabelText("Ответы") as HTMLTextAreaElement).value).toBe(
      "Правка",
    );
  });

  it("shows errors without clearing questions", async () => {
    vi.mocked(fetchApi).mockRejectedValueOnce(new Error("Ошибка"));
    render(<VacancyQuestions id="job" cvId="cv" />);
    fireEvent.click(
      screen.getByRole("button", { name: "Вопросы работодателя" }),
    );
    fireEvent.change(screen.getByLabelText("Вопросы и варианты ответов"), {
      target: { value: "Вопрос?" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Сгенерировать ответы" }),
    );
    expect((await screen.findByRole("alert")).textContent).toBe("Ошибка");
    expect(
      (
        screen.getByLabelText(
          "Вопросы и варианты ответов",
        ) as HTMLTextAreaElement
      ).value,
    ).toBe("Вопрос?");
  });
});
