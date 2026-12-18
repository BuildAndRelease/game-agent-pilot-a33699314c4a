import { describe, expect, it } from "vitest";
import {
  DEFAULT_DIFFICULTY,
  DEFAULT_SNAKE_CONFIG,
  DIFFICULTIES,
  DIFFICULTY_TUNING,
  createInitialSnakeState,
  createInitialSnakeStateForDifficulty,
  directionFromDelta,
  snakeConfigForDifficulty,
  stepSnake,
  turn,
  type Difficulty,
  type GridPoint,
  type SnakeConfig,
  type SnakeState,
} from "../src/game/domain/snake";

function withState(
  base: SnakeState,
  patch: Partial<SnakeState>,
): SnakeState {
  return { ...base, ...patch };
}

function isOnSnake(snake: readonly GridPoint[], point: GridPoint): boolean {
  return snake.some((segment) => segment.x === point.x && segment.y === point.y);
}

describe("snake rules", () => {
  it("creates a centered snake and places food off the snake", () => {
    const state = createInitialSnakeState({}, () => 0.42);
    expect(state.snake).toHaveLength(DEFAULT_SNAKE_CONFIG.initialLength);
    expect(state.direction).toBe("right");
    expect(state.alive).toBe(true);
    expect(state.score).toBe(0);
    expect(state.food).not.toBeNull();
    expect(isOnSnake(state.snake, state.food!)).toBe(false);
  });

  it("moves one cell per step without growing when not eating", () => {
    const base = createInitialSnakeState();
    const state = withState(base, { food: { x: 0, y: 0 } });
    const head = { ...state.snake[0] };
    const next = stepSnake(state, () => 0);
    expect(next.snake[0]).toEqual({ x: head.x + 1, y: head.y });
    expect(next.snake).toHaveLength(state.snake.length);
    expect(next.score).toBe(0);
    expect(next.alive).toBe(true);
    // Original state is untouched.
    expect(state.snake[0]).toEqual(head);
  });

  it("scores 10 points, grows one segment, and speeds up when eating", () => {
    const base = createInitialSnakeState();
    const head = base.snake[0];
    const state = withState(base, {
      food: { x: head.x + 1, y: head.y },
    });
    const next = stepSnake(state, () => 0);
    expect(next.score).toBe(10);
    expect(next.foodsEaten).toBe(1);
    expect(next.snake).toHaveLength(base.snake.length + 1);
    expect(next.snake[0]).toEqual({ x: head.x + 1, y: head.y });
    expect(next.stepMs).toBe(
      DEFAULT_SNAKE_CONFIG.baseStepMs - DEFAULT_SNAKE_CONFIG.speedUpPerFoodMs,
    );
    expect(next.food).not.toBeNull();
    expect(isOnSnake(next.snake, next.food!)).toBe(false);
  });

  it("caps speed at the configured minimum interval", () => {
    let state = createInitialSnakeState({
      cols: 200,
      rows: 5,
      initialLength: 1,
      baseStepMs: 200,
      minStepMs: 95,
      speedUpPerFoodMs: 10,
    });
    let expectedScore = 0;
    for (let index = 1; index <= 20; index += 1) {
      const head = state.snake[0];
      state = withState(state, {
        food: { x: head.x + 1, y: head.y },
      });
      state = stepSnake(state, () => 0);
      expectedScore += 10;
      expect(state.score).toBe(expectedScore);
      expect(state.snake).toHaveLength(1 + index);
      expect(state.stepMs).toBe(Math.max(95, 200 - 10 * index));
      expect(state.stepMs).toBeGreaterThanOrEqual(95);
    }
    expect(state.stepMs).toBe(95);
    expect(state.alive).toBe(true);
  });

  it("forbids a direct 180-degree reversal and redundant turns", () => {
    const state = createInitialSnakeState();
    expect(turn(state, "right")).toBe(state);
    expect(turn(state, "left")).toBe(state);
    const up = turn(state, "up");
    expect(up.turnQueue).toEqual(["up"]);
    expect(turn(up, "down").turnQueue).toEqual(["up"]);
    expect(turn(up, "up").turnQueue).toEqual(["up"]);
  });

  it("buffers up to two consecutive turns and applies one per step", () => {
    let state = createInitialSnakeState();
    state = withState(state, { food: { x: 0, y: 0 } });
    state = turn(state, "up");
    state = turn(state, "left");
    const ignored = turn(state, "down");
    expect(ignored).toBe(state);
    expect(state.turnQueue).toEqual(["up", "left"]);
    const head = { ...state.snake[0] };
    const first = stepSnake(state, () => 0);
    expect(first.direction).toBe("up");
    expect(first.snake[0]).toEqual({ x: head.x, y: head.y - 1 });
    expect(first.turnQueue).toEqual(["left"]);
    const second = stepSnake(first, () => 0);
    expect(second.direction).toBe("left");
    expect(second.snake[0]).toEqual({ x: head.x - 1, y: head.y - 1 });
    expect(second.turnQueue).toEqual([]);
  });

  it("ends the run when hitting a wall", () => {
    const base = createInitialSnakeState();
    const edgeX = base.config.cols - 1;
    const state = withState(base, {
      snake: [
        { x: edgeX, y: 5 },
        { x: edgeX - 1, y: 5 },
        { x: edgeX - 2, y: 5 },
      ],
      direction: "right",
      food: { x: 0, y: 0 },
    });
    const next = stepSnake(state, () => 0);
    expect(next.alive).toBe(false);
    expect(next.score).toBe(0);
    expect(next.snake).toEqual(state.snake);
  });

  it("ends the run when hitting its own body", () => {
    const base = createInitialSnakeState();
    const state = withState(base, {
      snake: [
        { x: 2, y: 2 },
        { x: 2, y: 3 },
        { x: 3, y: 3 },
        { x: 3, y: 2 },
        { x: 3, y: 1 },
      ],
      direction: "right",
      food: { x: 0, y: 0 },
    });
    const next = stepSnake(state, () => 0);
    expect(next.alive).toBe(false);
  });

  it("allows moving into the cell the tail is vacating", () => {
    const base = createInitialSnakeState();
    const state = withState(base, {
      snake: [
        { x: 2, y: 2 },
        { x: 2, y: 3 },
        { x: 3, y: 3 },
        { x: 3, y: 2 },
      ],
      direction: "right",
      food: { x: 0, y: 0 },
    });
    const next = stepSnake(state, () => 0);
    expect(next.alive).toBe(true);
    expect(next.snake[0]).toEqual({ x: 3, y: 2 });
  });

  it("ends the run when the head hits the tail while eating", () => {
    const base = createInitialSnakeState();
    const state = withState(base, {
      snake: [
        { x: 2, y: 2 },
        { x: 2, y: 3 },
        { x: 3, y: 3 },
        { x: 3, y: 2 },
      ],
      direction: "right",
      food: { x: 3, y: 2 },
    });
    const next = stepSnake(state, () => 0);
    expect(next.alive).toBe(false);
  });

  it("maps swipe deltas to directions with a threshold", () => {
    expect(directionFromDelta(4, 3)).toBeNull();
    expect(directionFromDelta(40, 5)).toBe("right");
    expect(directionFromDelta(-40, 5)).toBe("left");
    expect(directionFromDelta(5, 40)).toBe("down");
    expect(directionFromDelta(5, -40)).toBe("up");
  });

  it("keeps normal difficulty at the original pacing curve", () => {
    expect(DEFAULT_DIFFICULTY).toBe("normal");
    const normal = snakeConfigForDifficulty("normal");
    expect(normal.baseStepMs).toBe(200);
    expect(normal.minStepMs).toBe(95);
    expect(normal.speedUpPerFoodMs).toBe(7);
    expect(normal.pointsPerFood).toBe(10);
    expect(DEFAULT_SNAKE_CONFIG.baseStepMs).toBe(200);
    expect(DEFAULT_SNAKE_CONFIG.minStepMs).toBe(95);
  });

  it("orders difficulty pacing: easy slower, hard faster, same scoring", () => {
    const easy = DIFFICULTY_TUNING.easy;
    const normal = DIFFICULTY_TUNING.normal;
    const hard = DIFFICULTY_TUNING.hard;
    expect(easy.baseStepMs).toBeGreaterThan(normal.baseStepMs);
    expect(normal.baseStepMs).toBeGreaterThan(hard.baseStepMs);
    expect(easy.minStepMs).toBeGreaterThan(normal.minStepMs);
    expect(normal.minStepMs).toBeGreaterThan(hard.minStepMs);
    expect(easy.speedUpPerFoodMs).toBeLessThan(normal.speedUpPerFoodMs);
    expect(normal.speedUpPerFoodMs).toBeLessThan(hard.speedUpPerFoodMs);
    for (const difficulty of DIFFICULTIES) {
      const state = createInitialSnakeStateForDifficulty(difficulty);
      expect(state.difficulty).toBe(difficulty);
      expect(state.stepMs).toBe(DIFFICULTY_TUNING[difficulty].baseStepMs);
      expect(state.config.minStepMs).toBe(DIFFICULTY_TUNING[difficulty].minStepMs);
      expect(state.config.pointsPerFood).toBe(10);
      expect(state.config.cols).toBe(15);
      expect(state.config.rows).toBe(15);
    }
  });

  it("accelerates after each food toward the difficulty cap", () => {
    for (const difficulty of DIFFICULTIES) {
      const tuning = DIFFICULTY_TUNING[difficulty];
      const overrides: Partial<SnakeConfig> = {
        cols: 300,
        rows: 5,
        initialLength: 1,
      };
      let state = createInitialSnakeStateForDifficulty(
        difficulty,
        overrides,
        () => 0,
      );
      let previousStep = tuning.baseStepMs;
      let foodsEaten = 0;
      while (foodsEaten < 80) {
        const head = state.snake[0];
        state = withState(state, { food: { x: head.x + 1, y: head.y } });
        const before = state.stepMs;
        state = stepSnake(state, () => 0);
        foodsEaten += 1;
        expect(state.alive).toBe(true);
        expect(state.score).toBe(foodsEaten * 10);
        expect(state.snake).toHaveLength(1 + foodsEaten);
        expect(state.stepMs).toBe(
          Math.max(tuning.minStepMs, before - tuning.speedUpPerFoodMs),
        );
        expect(state.stepMs).toBeLessThanOrEqual(previousStep);
        expect(state.stepMs).toBeGreaterThanOrEqual(tuning.minStepMs);
        previousStep = state.stepMs;
      }
      expect(state.stepMs).toBe(tuning.minStepMs);
    }
  });

  it("reproduces identical runs for the same difficulty and random sequence", () => {
    const run = (difficulty: Difficulty) => {
      let seed = 12345;
      const random = () => {
        seed = (seed * 1664525 + 1013904223) % 4294967296;
        return seed / 4294967296;
      };
      let state = createInitialSnakeStateForDifficulty(difficulty, {}, random);
      for (let step = 0; step < 25 && state.alive; step += 1) {
        state = stepSnake(state, random);
      }
      return {
        snake: state.snake,
        food: state.food,
        score: state.score,
        stepMs: state.stepMs,
        alive: state.alive,
      };
    };
    for (const difficulty of DIFFICULTIES) {
      expect(run(difficulty)).toEqual(run(difficulty));
    }
    expect(run("hard").stepMs).toBeLessThan(run("normal").stepMs);
    expect(run("normal").stepMs).toBeLessThan(run("easy").stepMs);
  });
});
