export type Direction = "up" | "down" | "left" | "right";

export interface GridPoint {
  x: number;
  y: number;
}

export type Difficulty = "easy" | "normal" | "hard";

export const DEFAULT_DIFFICULTY: Difficulty = "normal";

export const DIFFICULTIES: readonly Difficulty[] = ["easy", "normal", "hard"];

export interface DifficultyTuning {
  label: string;
  description: string;
  baseStepMs: number;
  minStepMs: number;
  speedUpPerFoodMs: number;
  pointsPerFood: number;
}

export interface SnakeConfig {
  cols: number;
  rows: number;
  initialLength: number;
  baseStepMs: number;
  minStepMs: number;
  speedUpPerFoodMs: number;
  pointsPerFood: number;
  maxQueuedTurns: number;
}

/**
 * Difficulty only changes pacing: starting speed, acceleration per food and
 * the slowest step interval. Grid size, scoring, and collision rules are shared.
 */
export const DIFFICULTY_TUNING: Readonly<Record<Difficulty, DifficultyTuning>> = {
  easy: {
    label: "简单",
    description: "更慢更稳",
    baseStepMs: 270,
    minStepMs: 145,
    speedUpPerFoodMs: 5,
    pointsPerFood: 10,
  },
  normal: {
    label: "普通",
    description: "标准节奏",
    baseStepMs: 200,
    minStepMs: 95,
    speedUpPerFoodMs: 7,
    pointsPerFood: 10,
  },
  hard: {
    label: "困难",
    description: "极速挑战",
    baseStepMs: 145,
    minStepMs: 70,
    speedUpPerFoodMs: 9,
    pointsPerFood: 10,
  },
};

export const DEFAULT_SNAKE_CONFIG: Readonly<SnakeConfig> = {
  cols: 15,
  rows: 15,
  initialLength: 3,
  ...DIFFICULTY_TUNING.normal,
  maxQueuedTurns: 2,
};

export function isDifficulty(value: unknown): value is Difficulty {
  return value === "easy" || value === "normal" || value === "hard";
}

export function snakeConfigForDifficulty(
  difficulty: Difficulty,
  overrides: Partial<SnakeConfig> = {},
): SnakeConfig {
  const tuning = DIFFICULTY_TUNING[difficulty] ?? DIFFICULTY_TUNING.normal;
  return {
    ...DEFAULT_SNAKE_CONFIG,
    baseStepMs: tuning.baseStepMs,
    minStepMs: tuning.minStepMs,
    speedUpPerFoodMs: tuning.speedUpPerFoodMs,
    pointsPerFood: tuning.pointsPerFood,
    ...overrides,
  };
}

export const DIRECTION_VECTORS: Record<Direction, GridPoint> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

export const OPPOSITE_DIRECTION: Record<Direction, Direction> = {
  up: "down",
  down: "up",
  left: "right",
  right: "left",
};

export interface SnakeState {
  config: SnakeConfig;
  difficulty: Difficulty;
  /** Head is index 0; the tail is the last element. */
  snake: GridPoint[];
  direction: Direction;
  /** Buffered turns applied one per step, oldest first. */
  turnQueue: Direction[];
  food: GridPoint | null;
  score: number;
  foodsEaten: number;
  stepMs: number;
  alive: boolean;
}

export type RandomSource = () => number;

function randomIndex(length: number, random: RandomSource): number {
  const value = Number(random());
  const safe = Number.isFinite(value) ? Math.min(Math.max(value, 0), 0.999999999) : 0;
  return Math.floor(safe * length);
}

export function placeFood(
  snake: readonly GridPoint[],
  config: Pick<SnakeConfig, "cols" | "rows">,
  random: RandomSource = Math.random,
): GridPoint | null {
  const occupied = new Set(snake.map((segment) => `${segment.x},${segment.y}`));
  const free: GridPoint[] = [];
  for (let y = 0; y < config.rows; y += 1) {
    for (let x = 0; x < config.cols; x += 1) {
      if (!occupied.has(`${x},${y}`)) free.push({ x, y });
    }
  }
  if (free.length === 0) return null;
  return free[randomIndex(free.length, random)];
}

export function createInitialSnakeStateForDifficulty(
  difficulty: Difficulty = DEFAULT_DIFFICULTY,
  overrides: Partial<SnakeConfig> = {},
  random: RandomSource = Math.random,
): SnakeState {
  const safeDifficulty = isDifficulty(difficulty) ? difficulty : DEFAULT_DIFFICULTY;
  const config = snakeConfigForDifficulty(safeDifficulty, overrides);
  const headX = Math.floor(config.cols / 2);
  const headY = Math.floor(config.rows / 2);
  const snake: GridPoint[] = [];
  for (let index = 0; index < config.initialLength; index += 1) {
    snake.push({
      x: Math.max(0, headX - index),
      y: headY,
    });
  }
  return {
    config,
    difficulty: safeDifficulty,
    snake,
    direction: "right",
    turnQueue: [],
    food: placeFood(snake, config, random),
    score: 0,
    foodsEaten: 0,
    stepMs: config.baseStepMs,
    alive: true,
  };
}

export function createInitialSnakeState(
  overrides: Partial<SnakeConfig> = {},
  random: RandomSource = Math.random,
): SnakeState {
  return createInitialSnakeStateForDifficulty(DEFAULT_DIFFICULTY, overrides, random);
}

/**
 * Queue a direction change. A direct 180-degree reversal (relative to the
 * last queued or active direction) and redundant same-direction inputs are
 * ignored. Up to `maxQueuedTurns` turns are buffered so quick double taps work.
 */
export function turn(state: SnakeState, direction: Direction): SnakeState {
  if (!state.alive) return state;
  if (state.turnQueue.length >= state.config.maxQueuedTurns) return state;
  const reference = state.turnQueue[state.turnQueue.length - 1] ?? state.direction;
  if (direction === reference || direction === OPPOSITE_DIRECTION[reference]) {
    return state;
  }
  return {
    ...state,
    turnQueue: [...state.turnQueue, direction],
  };
}

/** Advance the snake by exactly one grid cell. Pure: never mutates `state`. */
export function stepSnake(
  state: SnakeState,
  random: RandomSource = Math.random,
): SnakeState {
  if (!state.alive) return state;
  const direction = state.turnQueue[0] ?? state.direction;
  const turnQueue = state.turnQueue.slice(1);
  const vector = DIRECTION_VECTORS[direction];
  const head = state.snake[0];
  const nextHead: GridPoint = { x: head.x + vector.x, y: head.y + vector.y };

  if (
    nextHead.x < 0 ||
    nextHead.y < 0 ||
    nextHead.x >= state.config.cols ||
    nextHead.y >= state.config.rows
  ) {
    return {
      ...state,
      direction,
      turnQueue,
      alive: false,
    };
  }

  const willEat =
    state.food !== null &&
    nextHead.x === state.food.x &&
    nextHead.y === state.food.y;

  // The tail vacates its cell unless the snake is growing this step.
  const blockingBody = willEat
    ? state.snake
    : state.snake.slice(0, Math.max(0, state.snake.length - 1));
  if (blockingBody.some((segment) => segment.x === nextHead.x && segment.y === nextHead.y)) {
    return {
      ...state,
      direction,
      turnQueue,
      alive: false,
    };
  }

  if (willEat) {
    const snake = [nextHead, ...state.snake];
    return {
      ...state,
      direction,
      turnQueue,
      snake,
      score: state.score + state.config.pointsPerFood,
      foodsEaten: state.foodsEaten + 1,
      stepMs: Math.max(
        state.config.minStepMs,
        state.stepMs - state.config.speedUpPerFoodMs,
      ),
      food: placeFood(snake, state.config, random),
    };
  }

  return {
    ...state,
    direction,
    turnQueue,
    snake: [nextHead, ...state.snake.slice(0, -1)],
  };
}

export function directionFromDelta(
  dx: number,
  dy: number,
  threshold = 24,
): Direction | null {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < threshold) return null;
  if (Math.abs(dx) >= Math.abs(dy)) return dx > 0 ? "right" : "left";
  return dy > 0 ? "down" : "up";
}
