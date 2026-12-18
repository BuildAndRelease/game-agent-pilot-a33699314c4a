import { describe, expect, it } from "vitest";
import {
  applyFinishedRun,
  averageRunSeconds,
  createEmptyProgress,
} from "../src/game/domain/progress";

describe("progress rules", () => {
  it("settles a run by real score and keeps the best score monotonic", () => {
    const first = applyFinishedRun(createEmptyProgress(), 20, 12_500);
    const second = applyFinishedRun(first, 10, 8_000);
    expect(first.leaderboard.value).toBe(20);
    expect(first.leaderboard.secondary_value).toBe(12_500);
    expect(first.leaderboard.achieved_at).toEqual(expect.any(String));
    expect(first.state.total_stars).toBe(20);
    expect(second.leaderboard.value).toBe(20);
    expect(second.leaderboard.secondary_value).toBe(12_500);
    expect(second.leaderboard.achieved_at).toBe(first.leaderboard.achieved_at);
    expect(second.state.completed_runs).toBe(2);
    expect(second.state.total_stars).toBe(30);
    expect(second.stats.finished_run_count).toBe(2);
    expect(second.stats.finished_duration_ms).toBe(20_500);
    expect(second.last_run).toEqual({
      completed: true,
      value: 10,
      secondary_value: 8_000,
      achieved_at: expect.any(String),
    });
    expect(averageRunSeconds(second)).toBe(10.25);
  });

  it("prefers the shorter duration when two runs reach the same best score", () => {
    const start = Date.parse("2026-12-09T01:00:00Z");
    const first = applyFinishedRun(createEmptyProgress(start), 50, 9_000, start);
    const slower = applyFinishedRun(first, 50, 12_000, start + 60_000);
    expect(slower.leaderboard.value).toBe(50);
    expect(slower.leaderboard.secondary_value).toBe(9_000);
    expect(slower.leaderboard.achieved_at).toBe("2026-12-09T01:00:00.000Z");
    expect(slower.last_run.secondary_value).toBe(12_000);

    const faster = applyFinishedRun(slower, 50, 6_500, start + 120_000);
    expect(faster.leaderboard.value).toBe(50);
    expect(faster.leaderboard.secondary_value).toBe(6_500);
    expect(faster.leaderboard.achieved_at).toBe("2026-12-09T01:02:00.000Z");
    expect(faster.last_run).toEqual({
      completed: true,
      value: 50,
      secondary_value: 6_500,
      achieved_at: "2026-12-09T01:02:00.000Z",
    });
  });

  it("records the latest completed run even when it does not beat the lifetime best", () => {
    const current = createEmptyProgress(Date.parse("2026-12-09T01:00:00Z"));
    current.state.completed_runs = 1;
    current.leaderboard = {
      eligible: true,
      value: 190,
      secondary_value: 50,
      achieved_at: "2026-12-08T01:00:00Z",
    };
    const next = applyFinishedRun(current, 30, 8_000, Date.parse("2026-12-09T02:00:00Z"));
    expect(next.leaderboard.value).toBe(190);
    expect(next.leaderboard.secondary_value).toBe(50);
    expect(next.leaderboard.achieved_at).toBe("2026-12-08T01:00:00Z");
    expect(next.last_run).toEqual({
      completed: true,
      value: 30,
      secondary_value: 8_000,
      achieved_at: "2026-12-09T02:00:00.000Z",
    });
  });

  it("accumulates daily score and resets on the next Shanghai day", () => {
    const dayOne = Date.parse("2026-12-08T01:00:00Z");
    const first = applyFinishedRun(createEmptyProgress(dayOne), 20, 12_500, dayOne);
    expect(first.daily).toEqual({
      period_date: "2026-12-08",
      participated: true,
      completed_runs: 1,
      play_seconds: 13,
      primary_progress: 20,
    });
    const sameDay = applyFinishedRun(first, 40, 4_000, Date.parse("2026-12-08T03:00:00Z"));
    expect(sameDay.daily).toEqual({
      period_date: "2026-12-08",
      participated: true,
      completed_runs: 2,
      play_seconds: 17,
      primary_progress: 60,
    });
    expect(sameDay.state.total_stars).toBe(60);
    const nextDay = applyFinishedRun(sameDay, 10, 3_000, Date.parse("2026-12-09T01:00:00Z"));
    expect(nextDay.daily).toEqual({
      period_date: "2026-12-09",
      participated: true,
      completed_runs: 1,
      play_seconds: 3,
      primary_progress: 10,
    });
    expect(nextDay.state.total_stars).toBe(70);
  });

  it("normalizes invalid scores and durations", () => {
    const result = applyFinishedRun(createEmptyProgress(), -50, Number.NaN);
    expect(result.leaderboard.value).toBe(0);
    expect(result.leaderboard.secondary_value).toBe(0);
    expect(result.last_run.value).toBe(0);
    expect(result.state.total_stars).toBe(0);
  });

  it("does not mutate the previous snapshot", () => {
    const current = createEmptyProgress();
    const next = applyFinishedRun(current, 10, 4_000);
    expect(current.state.completed_runs).toBe(0);
    expect(current.state.total_stars).toBe(0);
    expect(current.leaderboard.value).toBe(0);
    expect(next.state.completed_runs).toBe(1);
    expect(next.state.total_stars).toBe(10);
  });
});
