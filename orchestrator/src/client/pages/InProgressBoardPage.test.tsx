import type { JobListItem, StageEvent } from "@shared/types";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { celebrateOffer } from "@/client/lib/celebrate";
import { queryKeys } from "@/client/lib/queryKeys";
import * as api from "../api";
import * as core from "../api/core";
import { renderWithQueryClient } from "../test/renderWithQueryClient";
import { InProgressBoardPage } from "./InProgressBoardPage";

const render = (ui: Parameters<typeof renderWithQueryClient>[0]) =>
  renderWithQueryClient(ui);

vi.mock("../api", () => ({
  getJobs: vi.fn(),
  getBoardStages: vi.fn(),
  transitionJobStage: vi.fn(),
  updateJobStageEvent: vi.fn(),
  getAuthScopedStorageKey: (key: string) => key,
}));

vi.mock("@/client/lib/celebrate", () => ({
  celebrateOffer: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

const makeJob = (overrides: Partial<JobListItem>): JobListItem => ({
  id: "job-1",
  source: "manual",
  sourceJobId: null,
  title: "Backend Engineer",
  employer: "Acme",
  jobUrl: "https://example.com/jobs/1",
  applicationLink: null,
  datePosted: null,
  deadline: null,
  salary: null,
  location: null,
  status: "in_progress",
  outcome: null,
  closedAt: null,
  suitabilityScore: null,
  sponsorMatchScore: null,
  appliedDuplicateMatch: null,
  jobType: null,
  jobFunction: null,
  pdfRegenerating: false,
  pdfFreshness: "missing",
  salaryMinAmount: null,
  salaryMaxAmount: null,
  salaryCurrency: null,
  discoveredAt: "2026-01-01T00:00:00.000Z",
  readyAt: null,
  appliedAt: null,
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

const makeEvent = (overrides: Partial<StageEvent>): StageEvent => ({
  id: "evt-1",
  applicationId: "job-1",
  title: "Recruiter Screen",
  groupId: null,
  fromStage: "applied",
  toStage: "recruiter_screen",
  occurredAt: 1_700_000_000,
  metadata: null,
  outcome: null,
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();

  vi.mocked(api.getJobs).mockResolvedValue({
    jobs: [makeJob({})],
    total: 1,
    byStatus: {
      discovered: 0,
      processing: 0,
      ready: 0,
      applied: 0,
      in_progress: 1,
      skipped: 0,
      expired: 0,
    },
    revision: "r1",
  } as Awaited<ReturnType<typeof api.getJobs>>);
  vi.mocked(api.getBoardStages).mockResolvedValue({
    "job-1": {
      stage: "recruiter_screen",
      latestEventAt: makeEvent({}).occurredAt,
      pending: false,
    },
  });
  vi.mocked(api.transitionJobStage).mockResolvedValue(
    makeEvent({ toStage: "offer", title: "Offer" }),
  );
});

describe("InProgressBoardPage", () => {
  it("moves a company up after adding a less advanced vacancy without changing the displayed stage", async () => {
    const jobs = [
      makeJob({
        id: "one",
        employer: "Альфа",
        title: "A SDK",
        updatedAt: "2026-01-03T08:00:00Z",
      }),
      makeJob({
        id: "two",
        employer: "Бета",
        title: "B SDK",
        updatedAt: "2026-01-03T09:00:00Z",
      }),
    ];
    vi.mocked(api.getJobs).mockResolvedValue({ jobs, total: 2 } as Awaited<
      ReturnType<typeof api.getJobs>
    >);
    vi.mocked(api.getBoardStages).mockResolvedValue({});
    const { queryClient } = render(
      <MemoryRouter>
        <InProgressBoardPage />
      </MemoryRouter>,
    );
    await screen.findByText("A SDK");
    const order = () =>
      screen
        .getAllByRole("link", { name: / SDK/ })
        .map((a) => a.getAttribute("href"));
    expect(order()).toEqual(["/job/two", "/job/one"]);
    const key = queryKeys.jobs.inProgressBoard();
    queryClient.setQueryData(key, [
      ...queryClient.getQueryData<unknown[]>(key)!,
      {
        job: makeJob({
          id: "third",
          employer: "Альфа",
          title: "Upcoming",
          updatedAt: "2026-01-03T09:00:01Z",
        }),
        stage: "created",
        latestEventAt: null,
      },
    ]);
    await waitFor(() => expect(order()).toEqual(["/job/one", "/job/two"]));
    expect(screen.queryByText("Upcoming")).not.toBeInTheDocument();
  });

  it("indexes a newly saved employer while a local search is already active", async () => {
    const { queryClient } = render(
      <MemoryRouter>
        <InProgressBoardPage />
      </MemoryRouter>,
    );
    const input = await screen.findByRole("searchbox", {
      name: "Поиск по компании",
    });
    const key = queryKeys.jobs.inProgressBoard();
    await waitFor(() =>
      expect(queryClient.getQueryState(key)?.status).toBe("success"),
    );
    fireEvent.change(input, { target: { value: "zhuravl-902" } });
    expect(screen.getByText("Компания не найдена")).toBeInTheDocument();
    const original = queryClient.getQueryData<unknown[]>(key)!;
    const job = makeJob({
      id: "new-902",
      employer: "Журавль 902",
      title: "New position 902",
    });
    queryClient.setQueryData(key, [
      ...original,
      { job, stage: "created", latestEventAt: null },
    ]);
    expect(await screen.findByText("New position 902")).toBeInTheDocument();
    expect(input).toHaveValue("zhuravl-902");
    queryClient.setQueryData(key, original);
    expect(await screen.findByText("Компания не найдена")).toBeInTheDocument();
  });
  it("searches saved company groups across tabs without making requests and restores the original tab", async () => {
    const jobs = [
      makeJob({ id: "job-1", employer: "Сбер", title: "Mobile SDK" }),
      makeJob({ id: "job-2", employer: "Сбер. IT", title: "Android Core" }),
      makeJob({ id: "job-3", employer: "EPAM", title: "Compose" }),
    ];
    vi.mocked(api.getJobs).mockResolvedValue({ jobs, total: 3 } as Awaited<
      ReturnType<typeof api.getJobs>
    >);
    vi.mocked(api.getBoardStages).mockResolvedValue({});
    const rows = jobs.map((j, i) => ({
      id: j.id,
      name: j.employer,
      companyId: i === 2 ? "epam" : "sber",
      key: j.employer,
      bucket: i === 2 ? "empty" : "board",
      stage: "applied",
    }));
    const spy = vi
      .spyOn(core, "fetchApi")
      .mockImplementation(async (path) =>
        path === "/interviews/watch" ? rows : [],
      );
    try {
      render(
        <MemoryRouter>
          <InProgressBoardPage />
        </MemoryRouter>,
      );
      const input = await screen.findByRole("searchbox", {
        name: "Поиск по компании",
      });
      await screen.findByRole("button", { name: /^Нет вакансий\s*1$/ });
      await waitFor(() =>
        expect(
          spy.mock.calls.some(
            ([path, options]) =>
              path === "/interviews/watch" && options?.method === "POST",
          ),
        ).toBe(true),
      );
      const before = [
        spy.mock.calls.length,
        vi.mocked(api.getJobs).mock.calls.length,
        vi.mocked(api.getBoardStages).mock.calls.length,
      ];
      fireEvent.change(input, { target: { value: "  еПам " } });
      expect(screen.getByText("Compose")).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Открыть детали: Compose" }),
      ).toHaveClass("absolute", "inset-0");
      expect(screen.queryByText("Mobile SDK")).not.toBeInTheDocument();
      fireEvent.change(input, { target: { value: "sberbank" } });
      expect(
        screen.getByRole("button", { name: /^Все\s*1$/ }),
      ).toBeInTheDocument();
      expect(screen.getByText("Mobile SDK")).toBeInTheDocument();
      expect(screen.queryByText("Compose")).not.toBeInTheDocument();
      fireEvent.change(input, { target: { value: "нет такой компании" } });
      expect(screen.getByText("Компания не найдена")).toBeInTheDocument();
      fireEvent.keyDown(input, { key: "Escape" });
      expect(input).toHaveValue("");
      expect(
        screen.getByRole("button", { name: "Все отклики компании: 2" }),
      ).toBeInTheDocument();
      expect([
        spy.mock.calls.length,
        vi.mocked(api.getJobs).mock.calls.length,
        vi.mocked(api.getBoardStages).mock.calls.length,
      ]).toEqual(before);
    } finally {
      spy.mockRestore();
    }
  });
  it("shows a frozen employer only in the freeze subtab even with a previous matching flag", async () => {
    const jobs = [
      makeJob({ id: "job-1", employer: "VK", title: "VK Android" }),
    ];
    vi.mocked(api.getJobs).mockResolvedValue({ jobs, total: 1 } as Awaited<
      ReturnType<typeof api.getJobs>
    >);
    vi.mocked(api.getBoardStages).mockResolvedValue({
      "job-1": {
        stage: "technical_interview",
        latestEventAt: 1,
        pending: false,
      },
    });
    const rows = [
      {
        id: "job-1",
        name: "VK",
        key: "vk",
        companyId: "vk",
        bucket: "matching",
        stage: "technical_interview",
        mode: "matching",
        hold: {
          job: "job-1",
          stage: "technical_interview",
          until: "2027-05-17",
        },
      },
    ];
    const spy = vi
      .spyOn(core, "fetchApi")
      .mockImplementation(async (path) =>
        path === "/interviews/watch" ? rows : [],
      );
    try {
      render(
        <MemoryRouter>
          <InProgressBoardPage />
        </MemoryRouter>,
      );
      const freeze = await screen.findByRole("button", { name: /^Фриз\s*1$/ });
      fireEvent.click(
        screen.getByRole("button", { name: /^Ищем позицию\s*0$/ }),
      );
      expect(screen.queryByText("VK Android")).not.toBeInTheDocument();
      fireEvent.click(freeze);
      expect(await screen.findByText("VK Android")).toBeInTheDocument();
    } finally {
      spy.mockRestore();
    }
  });
  it("keeps personal rejections visible on the board and in the freeze filter even without a date", async () => {
    const jobs = [
      makeJob({ id: "job-1", employer: "Банк", title: "Отказ SDK" }),
      makeJob({ id: "job-2", employer: "Банк", title: "Другая позиция" }),
      makeJob({ id: "job-3", employer: "Банк 2", title: "Отказ Mobile" }),
    ];
    vi.mocked(api.getJobs).mockResolvedValue({ jobs, total: 3 } as Awaited<
      ReturnType<typeof api.getJobs>
    >);
    const stages = {
      "job-1": { stage: "closed" as const, latestEventAt: 1, pending: false },
      "job-2": { stage: "applied" as const, latestEventAt: 2, pending: false },
      "job-3": { stage: "closed" as const, latestEventAt: 3, pending: false },
    };
    vi.mocked(api.getBoardStages).mockResolvedValue(stages);
    const rows = jobs.map((j, i) => ({
      id: j.id,
      name: j.employer,
      companyId: j.employer,
      key: j.employer,
      bucket: "board",
      stage: i === 1 ? "applied" : "closed",
      category: i === 1 ? null : "personal",
      hold: {
        job: i === 2 ? "job-3" : "job-1",
        stage: "technical_interview",
        until: i === 2 ? null : "2027-02-21",
      },
    }));
    const spy = vi
      .spyOn(core, "fetchApi")
      .mockImplementation(async (path) =>
        path === "/interviews/watch" ? rows : [],
      );
    try {
      render(
        <MemoryRouter>
          <InProgressBoardPage />
        </MemoryRouter>,
      );
      const tab = await screen.findByRole("button", { name: /^Фриз\s*2$/ });
      expect(screen.getByText("Отказ SDK")).toBeInTheDocument();
      expect(screen.getByText("Отказ Mobile")).toBeInTheDocument();
      expect(screen.queryByText("Другая позиция")).not.toBeInTheDocument();
      fireEvent.click(tab);
      expect(await screen.findByText(/Фриз до 21.02.2027/)).toBeInTheDocument();
      expect(screen.getByText(/уточнить дату отказа/)).toBeInTheDocument();
    } finally {
      spy.mockRestore();
    }
  });
  it("shows a single company across stages with every individual job accessible", async () => {
    const jobs = [
      makeJob({ id: "job-1", employer: "Сбер", title: "Mobile SDK" }),
      makeJob({ id: "job-2", employer: "Сбер. IT", title: "Android Core" }),
      makeJob({ id: "job-3", employer: "СберЗдоровье", title: "Medical" }),
    ];
    vi.mocked(api.getJobs).mockResolvedValue({ jobs, total: 3 } as Awaited<
      ReturnType<typeof api.getJobs>
    >);
    render(
      <MemoryRouter>
        <InProgressBoardPage />
      </MemoryRouter>,
    );
    const count = await screen.findByRole("button", {
      name: "Все отклики компании: 2",
    });
    expect(screen.getByText("Medical")).toBeInTheDocument();
    expect(screen.queryByText("Android Core")).not.toBeInTheDocument();
    fireEvent.click(count);
    const box = await screen.findByRole("dialog");
    expect(within(box).getByText("Android Core")).toBeInTheDocument();
    expect(
      within(box)
        .getAllByRole("link")
        .map((a) => a.getAttribute("href")),
    ).toEqual(["/job/job-1", "/job/job-2"]);
    expect(within(box).queryByText("Medical")).not.toBeInTheDocument();
  });
  it("loads in-progress jobs and renders cards", async () => {
    render(
      <MemoryRouter>
        <InProgressBoardPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(api.getJobs).toHaveBeenCalledWith({
        statuses: ["applied", "in_progress"],
        view: "list",
      });
    });

    expect(await screen.findByText("Backend Engineer")).toBeInTheDocument();
  });

  it("shows cards even when no stage events are present", async () => {
    vi.mocked(api.getBoardStages).mockResolvedValue({});

    render(
      <MemoryRouter>
        <InProgressBoardPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText("Backend Engineer")).toBeInTheDocument();
  });

  it("keeps an applied job with no stage events in the Applied lane, not Recruiter Screen (#714)", async () => {
    vi.mocked(api.getJobs).mockResolvedValue({
      jobs: [makeJob({ status: "applied" })],
      total: 1,
      byStatus: {
        discovered: 0,
        processing: 0,
        ready: 0,
        applied: 1,
        in_progress: 0,
        skipped: 0,
        expired: 0,
      },
      revision: "r1",
    } as Awaited<ReturnType<typeof api.getJobs>>);
    vi.mocked(api.getBoardStages).mockResolvedValue({});

    render(
      <MemoryRouter>
        <InProgressBoardPage />
      </MemoryRouter>,
    );

    const appliedLane = await screen.findByRole("region", {
      name: "Отклик lane",
    });
    expect(
      within(appliedLane).getByText("Backend Engineer"),
    ).toBeInTheDocument();

    const recruiterScreenLane = screen.getByRole("region", {
      name: "HR call lane",
    });
    expect(
      within(recruiterScreenLane).queryByText("Backend Engineer"),
    ).not.toBeInTheDocument();
  });

  it("shows the salary and a contact shortcut only for a saved channel", async () => {
    vi.mocked(api.getBoardStages).mockResolvedValue({
      "job-1": {
        stage: "applied",
        pending: false,
        latestEventAt: null,
        pay: "250 000 ₽",
        contact: { tg: "@example_hr" },
      },
    });
    render(
      <MemoryRouter>
        <InProgressBoardPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText("250 000 ₽")).toBeInTheDocument();
    expect(screen.queryByText("Откликнуться")).toBeNull();
    expect(screen.getByText("Детали")).toBeInTheDocument();
    expect(screen.getByText("Контакты")).toBeInTheDocument();
  });
  it("offers a plan for a new job under an already applied company", async () => {
    vi.mocked(api.getJobs).mockResolvedValue({
      total: 2,
      jobs: [
        makeJob({ id: "old", appliedAt: "2026-03-01" }),
        makeJob({ id: "fresh", jobUrl: "https://example.com/jobs/2" }),
      ],
    } as Awaited<ReturnType<typeof api.getJobs>>);
    vi.mocked(api.getBoardStages).mockResolvedValue({
      old: { stage: "applied", pending: false, latestEventAt: null },
      fresh: { stage: "created", pending: false, latestEventAt: null },
    });
    render(
      <MemoryRouter>
        <InProgressBoardPage />
      </MemoryRouter>,
    );
    expect(await screen.findAllByText("Откликнуться")).toHaveLength(1);
  });
  it("shows seven equal lanes and opens quick add", async () => {
    render(
      <MemoryRouter>
        <InProgressBoardPage />
      </MemoryRouter>,
    );
    await screen.findByText("Backend Engineer");
    expect(screen.getAllByRole("region")).toHaveLength(7);
    fireEvent.click(screen.getByText("Add"));
    expect(await screen.findByText("Новый собес")).toBeInTheDocument();
  });
  it("suggests the previous stage but lets the user cancel or change it", async () => {
    render(
      <MemoryRouter>
        <InProgressBoardPage />
      </MemoryRouter>,
    );
    const card = await screen.findByRole("link", { name: /Backend Engineer/i });
    const lane = screen.getByRole("region", { name: "Отказ lane" });
    function drop() {
      fireEvent.dragStart(card, { dataTransfer: { effectAllowed: "move" } });
      fireEvent.dragOver(lane);
      fireEvent.drop(lane);
    }
    drop();
    expect(screen.getByRole("button", { name: "HR call" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("textbox")).toHaveValue("");
    fireEvent.click(screen.getByText("Отмена"));
    expect(api.transitionJobStage).not.toHaveBeenCalled();
    drop();
    fireEvent.click(screen.getByRole("button", { name: "Техэтап" }));
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Compose" },
    });
    fireEvent.click(screen.getByText("Сохранить отказ"));
    await waitFor(() =>
      expect(api.transitionJobStage).toHaveBeenCalledWith(
        "job-1",
        expect.objectContaining({
          toStage: "closed",
          outcome: "rejected",
          metadata: expect.objectContaining({
            note: "Compose",
            rejectionStage: "technical_interview",
          }),
        }),
      ),
    );
  });
  it("transitions a job stage when dropped into another lane", async () => {
    render(
      <MemoryRouter>
        <InProgressBoardPage />
      </MemoryRouter>,
    );

    const card = await screen.findByRole("link", { name: /Backend Engineer/i });
    const offerHeader = await screen.findByText("Оффер");
    const offerLane = offerHeader.closest("section");

    if (!offerLane) {
      throw new Error("Offer lane section not found");
    }

    fireEvent.dragStart(card, {
      dataTransfer: {
        effectAllowed: "move",
      },
    });
    fireEvent.dragOver(offerLane);
    fireEvent.drop(offerLane);

    await waitFor(() => {
      expect(api.transitionJobStage).toHaveBeenCalledWith("job-1", {
        toStage: "offer",
        metadata: {
          actor: "user",
          eventType: "status_update",
          eventLabel: "Moved to Offer",
          reasonCode: "in_progress_board_drag",
        },
      });
    });

    expect(celebrateOffer).toHaveBeenCalled();
  });

  it("surfaces load errors", async () => {
    vi.mocked(api.getJobs).mockRejectedValue(new Error("Failed to load board"));

    render(
      <MemoryRouter>
        <InProgressBoardPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Failed to load board");
    });
  });

  it("opens the job through the full card link without an event menu", async () => {
    render(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<InProgressBoardPage />} />
          <Route path="/job/job-1" element={<p>Job opened</p>} />
        </Routes>
      </MemoryRouter>,
    );
    const link = await screen.findByRole("link", { name: /Backend Engineer/i });
    expect(link).toHaveClass("absolute", "inset-0");
    expect(link).toHaveAttribute("draggable", "false");
    expect(screen.queryByText("Добавить событие")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Actions for/i }),
    ).not.toBeInTheDocument();
    fireEvent.click(link);
    expect(await screen.findByText("Job opened")).toBeInTheDocument();
  });
});
