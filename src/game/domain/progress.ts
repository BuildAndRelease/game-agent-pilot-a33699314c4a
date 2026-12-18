import type { GameSaveData } from "../../platform/types";

export const MAX_LEADERBOARD_VALUE = 1_000_000;

export function shanghaiDateKey(now = Date.now()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(now));
}

function emptyDaily(now = Date.now()) {
  return {
    period_date: shanghaiDateKey(now),
    participated: false,
    completed_runs: 0,
    play_seconds: 0,
    primary_progress: 0,
  };
}

function normalizeScore(score: number): number {
  if (!Number.isFinite(score)) return 0;
  return Math.min(MAX_LEADERBOARD_VALUE, Math.max(0, Math.floor(score)));
}

function normalizeDuration(durationMS: number): number {
  if (!Number.isFinite(durationMS)) return 0;
  return Math.max(0, Math.round(durationMS));
}

export function createEmptyProgress(now = Date.now()): GameSaveData {
  return {
    state: { completed_runs: 0, total_stars: 0 },
    leaderboard: { eligible: true, value: 0, secondary_value: 0, achieved_at: "" },
    stats: { finished_run_count: 0, finished_duration_ms: 0 },
    last_run: {
      completed: false,
      value: 0,
      secondary_value: 0,
      achieved_at: "",
    },
    daily: emptyDaily(now),
  };
}

/**
 * Settle one finished snake run.
 *
 * `leaderboard.value` is the highest single-run score; `secondary_value` is
 * the duration of the run that reached that score (shorter wins ties).
 * `last_run` always records the most recent run. `state.total_stars` and
 * `daily.primary_progress` hold cumulative score.
 */
export function applyFinishedRun(
  current: GameSaveData,
  rawScore: number,
  rawDurationMS: number,
  now = Date.now(),
): GameSaveData {
  const score = normalizeScore(rawScore);
  const duration = normalizeDuration(rawDurationMS);
  const completed = current.state.completed_runs + 1;
  const previousBest = current.leaderboard;
  const hasPreviousScore = current.state.completed_runs > 0 && previousBest.eligible;
  const newBest =
    !hasPreviousScore ||
    score > previousBest.value ||
    (score === previousBest.value && duration < previousBest.secondary_value);
  const completedAt = new Date(now).toISOString();
  const daily =
    current.daily.period_date === shanghaiDateKey(now)
      ? current.daily
      : emptyDaily(now);
  return {
    state: {
      completed_runs: completed,
      total_stars: current.state.total_stars + score,
    },
    leaderboard: {
      eligible: true,
      value: newBest ? score : previousBest.value,
      secondary_value: newBest ? duration : previousBest.secondary_value,
      achieved_at: newBest ? completedAt : previousBest.achieved_at,
    },
    stats: {
      finished_run_count: current.stats.finished_run_count + 1,
      finished_duration_ms: current.stats.finished_duration_ms + duration,
    },
    last_run: {
      completed: true,
      value: score,
      secondary_value: duration,
      achieved_at: completedAt,
    },
    daily: {
      period_date: daily.period_date,
      participated: true,
      completed_runs: daily.completed_runs + 1,
      play_seconds: daily.play_seconds + Math.ceil(duration / 1000),
      primary_progress: daily.primary_progress + score,
    },
  };
}

export function averageRunSeconds(data: GameSaveData): number | null {
  if (data.stats.finished_run_count === 0) return null;
  return data.stats.finished_duration_ms / data.stats.finished_run_count / 1000;
}
