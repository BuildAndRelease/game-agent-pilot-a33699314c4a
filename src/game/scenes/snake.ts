import Phaser from "phaser";
import {
  DEFAULT_DIFFICULTY,
  DEFAULT_SNAKE_CONFIG,
  createInitialSnakeState,
  createInitialSnakeStateForDifficulty,
  directionFromDelta,
  isDifficulty,
  stepSnake,
  turn,
  type Difficulty,
  type Direction,
  type GridPoint,
  type SnakeState,
} from "../domain/snake";

export interface SnakeSceneCallbacks {
  onReady(): void;
  onProgress(
    score: number,
    length: number,
    elapsedMS: number,
    difficulty: Difficulty,
  ): void;
  onFinish(
    score: number,
    length: number,
    durationMS: number,
    difficulty: Difficulty,
  ): void;
  onPauseChange?(paused: boolean): void;
}

type SceneState = "ready" | "countdown" | "playing" | "paused" | "over";

const COLORS = {
  cream: 0xfff6e5,
  board: 0xfffdf8,
  boardEdge: 0xffc9de,
  checkerA: 0xfff1f7,
  checkerB: 0xeefaff,
  dot: 0xffe3bf,
  snakeOutline: 0x4d6b60,
  head: 0x7fdcae,
  body: [0x9be7c4, 0xa8dcff, 0xd6bcff, 0xffc4dc, 0xffe28f, 0xa9e8d0, 0xffb9a8],
  eyeWhite: 0xffffff,
  pupil: 0x33443d,
  cheek: 0xff9db8,
  overlay: 0x2c3e37,
  card: 0xfffdf8,
};

const DOT_PALETTE = [0xffd3e2, 0xc9eeff, 0xfff0b5, 0xd8f5d0];

const COUNTDOWN_TOTAL_MS = 2100;
const COUNTDOWN_STEP_MS = 700;

function lerp(from: number, to: number, alpha: number): number {
  return from + (to - from) * alpha;
}

class SnakeScene extends Phaser.Scene {
  private state: SceneState = "ready";
  private logic: SnakeState = createInitialSnakeState();
  private previousSnake: GridPoint[] = this.logic.snake.map((p) => ({ ...p }));
  private accumulator = 0;
  private elapsedMS = 0;
  private countdownRemaining = 0;
  private countdownLabel = "";
  private lastReportedScore = -1;
  private lastReportedLength = -1;

  private backgroundGfx?: Phaser.GameObjects.Graphics;
  private boardGfx?: Phaser.GameObjects.Graphics;
  private foodGfx?: Phaser.GameObjects.Graphics;
  private snakeGfx?: Phaser.GameObjects.Graphics;
  private overlayGfx?: Phaser.GameObjects.Graphics;
  private overlayText?: Phaser.GameObjects.Text;

  private board = { x: 0, y: 0, size: 0, cell: 0 };
  private swipeStart: { id: number; x: number; y: number } | null = null;
  private audio?: AudioContext;

  constructor(private readonly callbacks: SnakeSceneCallbacks) {
    super("snake");
  }

  create() {
    this.backgroundGfx = this.add.graphics().setDepth(0);
    this.boardGfx = this.add.graphics().setDepth(1);
    this.foodGfx = this.add.graphics().setDepth(3);
    this.snakeGfx = this.add.graphics().setDepth(4);
    this.overlayGfx = this.add.graphics().setDepth(8);
    this.overlayText = this.add
      .text(0, 0, "", {
        fontFamily:
          '"Arial Rounded MT Bold", "PingFang SC", "Microsoft YaHei", sans-serif',
        fontSize: "64px",
        fontStyle: "bold",
        color: "#4d6b60",
        stroke: "#ffffff",
        strokeThickness: 10,
        align: "center",
      })
      .setOrigin(0.5)
      .setDepth(9);

    this.tweens.add({
      targets: this.foodGfx,
      scaleX: 1.1,
      scaleY: 1.1,
      duration: 520,
      yoyo: true,
      repeat: -1,
      ease: "Sine.easeInOut",
    });

    this.scale.on(Phaser.Scale.Events.RESIZE, this.handleResize, this);
    this.input.on("pointerdown", this.handlePointerDown, this);
    this.input.on("pointerup", this.handlePointerUp, this);
    this.input.on("pointerupoutside", this.handlePointerUp, this);
    window.addEventListener("keydown", this.handleKeyDown);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, this.handleResize, this);
      this.input.off("pointerdown", this.handlePointerDown, this);
      this.input.off("pointerup", this.handlePointerUp, this);
      this.input.off("pointerupoutside", this.handlePointerUp, this);
      window.removeEventListener("keydown", this.handleKeyDown);
    });

    this.layout();
    this.drawStatic();
    this.drawFood();
    this.renderSnake(1);
    this.callbacks.onProgress(
      0,
      this.logic.snake.length,
      0,
      this.logic.difficulty,
    );
    this.callbacks.onReady();
  }

  private handleResize() {
    this.layout();
    this.drawStatic();
    this.drawFood();
    this.renderSnake(this.interpolationAlpha());
    this.drawOverlay();
  }

  private layout() {
    const width = Math.max(1, this.scale.width);
    const height = Math.max(1, this.scale.height);
    const compact = height < 520;
    const topInset = compact
      ? 96
      : Math.min(170, Math.max(140, height * 0.17));
    const bottomInset = compact ? 74 : Math.min(140, Math.max(108, height * 0.13));
    const sideInset = Math.max(10, Math.min(26, width * 0.04));
    const availableW = Math.max(50, width - sideInset * 2);
    const availableH = Math.max(50, height - topInset - bottomInset);
    const { cols, rows } = this.logic.config;
    const cell = Math.max(
      8,
      Math.floor(Math.min(availableW / cols, availableH / rows)),
    );
    const size = cell * cols;
    // Extra height difference is absorbed by centering the square board.
    const boardSize = Math.min(size, cell * rows);
    const x = Math.round((width - boardSize) / 2);
    const y = Math.round(
      topInset + Math.max(0, (availableH - boardSize) / 2),
    );
    this.board = { x, y, size: boardSize, cell };
    if (this.overlayText) {
      this.overlayText.setPosition(width / 2, height / 2);
    }
  }

  private cellCenter(point: GridPoint): { x: number; y: number } {
    const { x, y, cell } = this.board;
    return {
      x: x + point.x * cell + cell / 2,
      y: y + point.y * cell + cell / 2,
    };
  }

  private drawStatic() {
    const width = Math.max(1, this.scale.width);
    const height = Math.max(1, this.scale.height);
    const bg = this.backgroundGfx;
    const boardGfx = this.boardGfx;
    if (!bg || !boardGfx) return;

    bg.clear();
    bg.fillStyle(COLORS.cream, 1);
    bg.fillRect(0, 0, width, height);
    const spacing = 46;
    let index = 0;
    for (let y = spacing / 2; y < height + spacing; y += spacing) {
      for (let x = spacing / 2; x < width + spacing; x += spacing) {
        const ox = (index % 2) * (spacing / 2);
        bg.fillStyle(DOT_PALETTE[index % DOT_PALETTE.length], 0.55);
        bg.fillCircle(x + ox, y, 5);
        index += 1;
      }
    }

    const { x, y, size, cell } = this.board;
    const { cols, rows } = this.logic.config;
    boardGfx.clear();
    boardGfx.fillStyle(0xe9c9b0, 0.28);
    boardGfx.fillRoundedRect(x + 3, y + 7, size, size, Math.max(12, cell));
    boardGfx.fillStyle(COLORS.board, 1);
    boardGfx.fillRoundedRect(x, y, size, size, Math.max(12, cell));
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const isEven = (col + row) % 2 === 0;
        boardGfx.fillStyle(isEven ? COLORS.checkerA : COLORS.checkerB, 1);
        const px = x + col * cell + 1;
        const py = y + row * cell + 1;
        boardGfx.fillRoundedRect(
          px,
          py,
          Math.max(1, cell - 2),
          Math.max(1, cell - 2),
          Math.max(2, cell * 0.22),
        );
      }
    }
    boardGfx.lineStyle(Math.max(3, cell * 0.12), COLORS.boardEdge, 1);
    boardGfx.strokeRoundedRect(x, y, size, size, Math.max(12, cell));
  }

  private drawFood() {
    const gfx = this.foodGfx;
    if (!gfx) return;
    gfx.clear();
    const food = this.logic.food;
    if (!food) {
      gfx.setVisible(false);
      return;
    }
    const { x, y } = this.cellCenter(food);
    gfx.setPosition(x, y);
    gfx.setVisible(true);
    const r = Math.max(4, this.board.cell * 0.36);
    const kind = (food.x * 3 + food.y * 5 + this.logic.foodsEaten) % 4;
    if (kind === 0) {
      // Apple
      gfx.fillStyle(0xff8ea6, 1);
      gfx.fillCircle(0, r * 0.12, r * 1.02);
      gfx.fillStyle(0xffffff, 0.35);
      gfx.fillCircle(-r * 0.34, -r * 0.24, r * 0.24);
      gfx.lineStyle(Math.max(1.5, r * 0.16), 0x9a6a4f, 1);
      gfx.lineBetween(0, -r * 0.85, r * 0.12, -r * 1.28);
      gfx.fillStyle(0x8fd694, 1);
      gfx.fillEllipse(r * 0.42, -r * 1.06, r * 0.62, r * 0.34);
    } else if (kind === 1) {
      // Strawberry
      gfx.fillStyle(0xff7d92, 1);
      gfx.fillCircle(-r * 0.42, -r * 0.1, r * 0.74);
      gfx.fillCircle(r * 0.42, -r * 0.1, r * 0.74);
      gfx.fillTriangle(-r * 0.92, r * 0.02, r * 0.92, r * 0.02, 0, r * 1.24);
      gfx.fillStyle(0x8fd694, 1);
      gfx.fillEllipse(0, -r * 0.82, r * 1.02, r * 0.4);
      gfx.fillStyle(0xfff6d5, 1);
      gfx.fillCircle(-r * 0.3, r * 0.1, r * 0.1);
      gfx.fillCircle(r * 0.28, r * 0.24, r * 0.1);
      gfx.fillCircle(0, r * 0.6, r * 0.1);
    } else if (kind === 2) {
      // Orange
      gfx.fillStyle(0xffb64d, 1);
      gfx.fillCircle(0, r * 0.08, r);
      gfx.lineStyle(Math.max(1, r * 0.1), 0xffe0a3, 0.9);
      gfx.beginPath();
      gfx.arc(0, r * 0.08, r * 0.62, -1.1, 1.1);
      gfx.strokePath();
      gfx.fillStyle(0x8fd694, 1);
      gfx.fillEllipse(r * 0.3, -r * 0.92, r * 0.66, r * 0.34);
      gfx.lineStyle(Math.max(1.5, r * 0.14), 0x9a6a4f, 1);
      gfx.lineBetween(0, -r * 0.82, -r * 0.06, -r * 1.12);
    } else {
      // Wrapped candy
      gfx.fillStyle(0xffa1d2, 1);
      gfx.fillTriangle(-r * 0.62, 0, -r * 1.18, -r * 0.6, -r * 1.18, r * 0.6);
      gfx.fillTriangle(r * 0.62, 0, r * 1.18, -r * 0.6, r * 1.18, r * 0.6);
      gfx.fillStyle(0xff8cc7, 1);
      gfx.fillCircle(0, 0, r * 0.82);
      gfx.lineStyle(Math.max(1.5, r * 0.18), 0xfff0f8, 0.95);
      gfx.beginPath();
      gfx.arc(0, 0, r * 0.44, -1.4, 1.7);
      gfx.strokePath();
    }
  }

  private interpolationAlpha(): number {
    if (this.state !== "playing" && this.state !== "paused") return 1;
    if (this.logic.stepMs <= 0) return 1;
    return Math.min(1, Math.max(0, this.accumulator / this.logic.stepMs));
  }

  private renderSnake(alpha: number) {
    const gfx = this.snakeGfx;
    if (!gfx) return;
    gfx.clear();
    const { cell } = this.board;
    const snake = this.logic.snake;
    for (let index = snake.length - 1; index >= 0; index -= 1) {
      const target = snake[index];
      const from =
        this.previousSnake[index] ??
        this.previousSnake[this.previousSnake.length - 1] ??
        target;
      const gridX = lerp(from.x, target.x, alpha);
      const gridY = lerp(from.y, target.y, alpha);
      const cx = this.board.x + gridX * cell + cell / 2;
      const cy = this.board.y + gridY * cell + cell / 2;
      const isHead = index === 0;
      const radius = cell * (isHead ? 0.48 : 0.42);
      const color = isHead
        ? COLORS.head
        : COLORS.body[(index - 1) % COLORS.body.length];
      gfx.fillStyle(color, 1);
      gfx.fillCircle(cx, cy, radius);
      gfx.lineStyle(Math.max(1, cell * 0.06), COLORS.snakeOutline, 0.28);
      gfx.strokeCircle(cx, cy, radius);
      gfx.fillStyle(0xffffff, 0.34);
      gfx.fillCircle(cx - radius * 0.3, cy - radius * 0.32, radius * 0.22);
      if (isHead) this.drawFace(gfx, cx, cy, radius);
    }
  }

  private drawFace(
    gfx: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    radius: number,
  ) {
    const vector =
      this.logic.direction === "up"
        ? { x: 0, y: -1 }
        : this.logic.direction === "down"
          ? { x: 0, y: 1 }
          : this.logic.direction === "left"
            ? { x: -1, y: 0 }
            : { x: 1, y: 0 };
    const perp = { x: -vector.y, y: vector.x };
    const eyeOffsetForward = radius * 0.18;
    const eyeOffsetSide = radius * 0.4;
    const eyeRadius = radius * 0.26;
    const pupilRadius = radius * 0.14;
    for (const side of [-1, 1]) {
      const ex =
        cx + vector.x * eyeOffsetForward + perp.x * eyeOffsetSide * side;
      const ey =
        cy + vector.y * eyeOffsetForward + perp.y * eyeOffsetSide * side;
      gfx.fillStyle(COLORS.eyeWhite, 1);
      gfx.fillCircle(ex, ey, eyeRadius);
      gfx.fillStyle(COLORS.pupil, 1);
      gfx.fillCircle(
        ex + vector.x * eyeRadius * 0.32,
        ey + vector.y * eyeRadius * 0.32,
        pupilRadius,
      );
      gfx.fillStyle(0xffffff, 0.95);
      gfx.fillCircle(
        ex + vector.x * eyeRadius * 0.32 - pupilRadius * 0.3,
        ey + vector.y * eyeRadius * 0.32 - pupilRadius * 0.3,
        pupilRadius * 0.36,
      );
    }
    // Rosy cheeks behind the eyes.
    for (const side of [-1, 1]) {
      const cheekX =
        cx - vector.x * radius * 0.16 + perp.x * radius * 0.68 * side;
      const cheekY =
        cy - vector.y * radius * 0.16 + perp.y * radius * 0.68 * side;
      gfx.fillStyle(COLORS.cheek, 0.55);
      gfx.fillCircle(cheekX, cheekY, radius * 0.16);
    }
    // Smiling mouth in the facing direction.
    const baseAngle = Math.atan2(vector.y, vector.x);
    gfx.lineStyle(Math.max(1.2, radius * 0.12), COLORS.pupil, 0.85);
    gfx.beginPath();
    gfx.arc(
      cx - vector.x * radius * 0.05,
      cy - vector.y * radius * 0.05,
      radius * 0.42,
      baseAngle - 0.72,
      baseAngle + 0.72,
    );
    gfx.strokePath();
  }

  private drawOverlay() {
    const gfx = this.overlayGfx;
    const text = this.overlayText;
    if (!gfx || !text) return;
    const width = Math.max(1, this.scale.width);
    const height = Math.max(1, this.scale.height);
    gfx.clear();
    if (this.state === "countdown") {
      text.setVisible(true).setText(this.countdownLabel);
      text.setStyle({
        fontFamily:
          '"Arial Rounded MT Bold", "PingFang SC", "Microsoft YaHei", sans-serif',
        fontSize: `${Math.round(Math.min(width, height) * 0.2)}px`,
        fontStyle: "bold",
        color: "#ff7fa2",
        stroke: "#ffffff",
        strokeThickness: Math.max(6, Math.round(Math.min(width, height) * 0.02)),
        align: "center",
      });
      return;
    }
    if (this.state === "paused") {
      gfx.fillStyle(COLORS.overlay, 0.42);
      gfx.fillRect(0, 0, width, height);
      const cardW = Math.min(320, width * 0.78);
      const cardH = Math.min(180, height * 0.32);
      gfx.fillStyle(COLORS.card, 0.96);
      gfx.fillRoundedRect(
        (width - cardW) / 2,
        (height - cardH) / 2,
        cardW,
        cardH,
        24,
      );
      gfx.lineStyle(4, COLORS.boardEdge, 1);
      gfx.strokeRoundedRect(
        (width - cardW) / 2,
        (height - cardH) / 2,
        cardW,
        cardH,
        24,
      );
      text.setVisible(true).setText("暂停中\n点「继续」接着玩");
      text.setStyle({
        fontFamily:
          '"Arial Rounded MT Bold", "PingFang SC", "Microsoft YaHei", sans-serif',
        fontSize: `${Math.round(Math.min(width, height) * 0.055)}px`,
        fontStyle: "bold",
        color: "#4d6b60",
        stroke: "#ffffff",
        strokeThickness: 0,
        align: "center",
        lineSpacing: 10,
      });
      return;
    }
    if (this.state === "over") {
      gfx.fillStyle(COLORS.overlay, 0.34);
      gfx.fillRect(0, 0, width, height);
    }
    text.setVisible(false).setText("");
  }

  private spawnEatEffect(point: GridPoint) {
    const { x, y } = this.cellCenter(point);
    const count = 12;
    for (let i = 0; i < count; i += 1) {
      const color = COLORS.body[i % COLORS.body.length];
      const particle = this.add.circle(x, y, 3 + (i % 3), color, 1).setDepth(6);
      const angle = (Math.PI * 2 * i) / count + this.logic.foodsEaten * 0.5;
      const distance = 22 + (i % 4) * 9;
      this.tweens.add({
        targets: particle,
        x: x + Math.cos(angle) * distance,
        y: y + Math.sin(angle) * distance,
        scale: 0.25,
        alpha: 0,
        duration: 380 + (i % 3) * 60,
        ease: "Cubic.easeOut",
        onComplete: () => particle.destroy(),
      });
    }
    const popup = this.add
      .text(x, y - 6, `+${this.logic.config.pointsPerFood}`, {
        fontFamily:
          '"Arial Rounded MT Bold", "PingFang SC", "Microsoft YaHei", sans-serif',
        fontSize: `${Math.max(16, Math.round(this.board.cell * 0.72))}px`,
        fontStyle: "bold",
        color: "#ff6f95",
        stroke: "#ffffff",
        strokeThickness: 4,
      })
      .setOrigin(0.5)
      .setDepth(7);
    this.tweens.add({
      targets: popup,
      y: y - 44,
      alpha: 0,
      duration: 620,
      ease: "Cubic.easeOut",
      onComplete: () => popup.destroy(),
    });
  }

  private spawnCrashEffect() {
    const head = this.logic.snake[0];
    if (!head) return;
    const { x, y } = this.cellCenter(head);
    for (let i = 0; i < 8; i += 1) {
      const particle = this.add
        .circle(x, y, 4, i % 2 === 0 ? 0xff9fb2 : 0xffe28f, 1)
        .setDepth(6);
      const angle = (Math.PI * 2 * i) / 8;
      this.tweens.add({
        targets: particle,
        x: x + Math.cos(angle) * 34,
        y: y + Math.sin(angle) * 34,
        alpha: 0,
        scale: 0.3,
        duration: 420,
        ease: "Cubic.easeOut",
        onComplete: () => particle.destroy(),
      });
    }
  }

  private ensureAudio() {
    try {
      if (!this.audio) {
        const Ctor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (Ctor) this.audio = new Ctor();
      }
      if (this.audio?.state === "suspended") void this.audio.resume();
    } catch {
      // Audio is a progressive enhancement.
    }
  }

  private beep(
    frequency: number,
    duration: number,
    startOffset = 0,
    type: OscillatorType = "sine",
    volume = 0.05,
  ) {
    const audio = this.audio;
    if (!audio) return;
    try {
      const start = audio.currentTime + startOffset;
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(volume, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start(start);
      oscillator.stop(start + duration + 0.03);
    } catch {
      // Ignore audio failures.
    }
  }

  private handlePointerDown(pointer: Phaser.Input.Pointer) {
    this.swipeStart = { id: pointer.id, x: pointer.x, y: pointer.y };
  }

  private handlePointerUp(pointer: Phaser.Input.Pointer) {
    const start = this.swipeStart;
    this.swipeStart = null;
    if (!start || start.id !== pointer.id) return;
    const direction = directionFromDelta(pointer.x - start.x, pointer.y - start.y);
    if (direction) this.turn(direction);
  }

  private handleKeyDown = (event: KeyboardEvent) => {
    if (document.body.dataset.screen !== "game") return;
    const key = event.key.toLowerCase();
    const map: Record<string, Direction> = {
      arrowup: "up",
      w: "up",
      arrowdown: "down",
      s: "down",
      arrowleft: "left",
      a: "left",
      arrowright: "right",
      d: "right",
    };
    const direction = map[key];
    if (direction) {
      event.preventDefault();
      if (!event.repeat) this.turn(direction);
      return;
    }
    if (key === " " || key === "p" || key === "escape") {
      if (this.state === "playing" || this.state === "paused") {
        event.preventDefault();
        this.togglePause();
      }
    }
  };

  private reportProgress(force = false) {
    const score = this.logic.score;
    const length = this.logic.snake.length;
    if (
      force ||
      score !== this.lastReportedScore ||
      length !== this.lastReportedLength
    ) {
      this.lastReportedScore = score;
      this.lastReportedLength = length;
      this.callbacks.onProgress(
        score,
        length,
        Math.round(this.elapsedMS),
        this.logic.difficulty,
      );
    }
  }

  begin(difficulty: Difficulty = DEFAULT_DIFFICULTY) {
    if (this.state === "playing" || this.state === "paused" || this.state === "countdown") {
      return;
    }
    this.ensureAudio();
    const level = isDifficulty(difficulty) ? difficulty : DEFAULT_DIFFICULTY;
    this.logic = createInitialSnakeStateForDifficulty(level);
    this.previousSnake = this.logic.snake.map((p) => ({ ...p }));
    this.accumulator = 0;
    this.elapsedMS = 0;
    this.countdownRemaining = COUNTDOWN_TOTAL_MS;
    this.countdownLabel = "3";
    this.lastReportedScore = -1;
    this.lastReportedLength = -1;
    this.swipeStart = null;
    this.state = "countdown";
    this.callbacks.onPauseChange?.(false);
    this.drawFood();
    this.renderSnake(1);
    this.drawOverlay();
    this.reportProgress(true);
    this.beep(660, 0.08, 0, "triangle", 0.04);
  }

  turn(direction: Direction) {
    if (this.state !== "playing" && this.state !== "countdown") return;
    this.logic = turn(this.logic, direction);
  }

  pause() {
    if (this.state !== "playing") return;
    this.state = "paused";
    this.drawOverlay();
    this.callbacks.onPauseChange?.(true);
  }

  resume() {
    if (this.state !== "paused") return;
    this.state = "playing";
    this.ensureAudio();
    this.drawOverlay();
    this.callbacks.onPauseChange?.(false);
  }

  togglePause(): boolean {
    if (this.state === "playing") {
      this.pause();
      return true;
    }
    if (this.state === "paused") {
      this.resume();
      return false;
    }
    return false;
  }

  private finish() {
    this.state = "over";
    this.previousSnake = this.logic.snake.map((p) => ({ ...p }));
    this.renderSnake(1);
    this.drawOverlay();
    this.spawnCrashEffect();
    this.beep(392, 0.16, 0, "triangle", 0.05);
    this.beep(294, 0.22, 0.14, "triangle", 0.05);
    this.callbacks.onFinish(
      this.logic.score,
      this.logic.snake.length,
      Math.max(0, Math.round(this.elapsedMS)),
      this.logic.difficulty,
    );
  }

  update(_time: number, rawDelta: number) {
    const delta = Math.min(Math.max(0, rawDelta), 250);
    if (this.state === "countdown") {
      this.countdownRemaining -= delta;
      if (this.countdownRemaining <= 0) {
        this.state = "playing";
        this.countdownLabel = "";
        this.drawOverlay();
        this.beep(880, 0.12, 0, "triangle", 0.05);
      } else {
        const value = Math.ceil(this.countdownRemaining / COUNTDOWN_STEP_MS);
        const label = String(Math.min(3, Math.max(1, value)));
        if (label !== this.countdownLabel) {
          this.countdownLabel = label;
          this.drawOverlay();
          this.beep(520, 0.07, 0, "triangle", 0.035);
        }
      }
      this.renderSnake(1);
      return;
    }
    if (this.state !== "playing") return;

    this.elapsedMS += delta;
    this.accumulator += delta;
    let guard = 0;
    while (
      this.state === "playing" &&
      this.logic.alive &&
      this.accumulator >= this.logic.stepMs &&
      guard < 8
    ) {
      guard += 1;
      const before = this.logic;
      this.previousSnake = before.snake.map((p) => ({ ...p }));
      this.accumulator -= before.stepMs;
      const next = stepSnake(before);
      this.logic = next;
      if (next.score !== before.score) {
        if (before.food) this.spawnEatEffect(before.food);
        this.drawFood();
        this.beep(740, 0.09, 0, "triangle", 0.05);
        this.beep(988, 0.1, 0.07, "triangle", 0.045);
        this.reportProgress();
      }
      if (!next.alive) {
        this.finish();
        return;
      }
    }
    this.renderSnake(this.interpolationAlpha());
    this.reportProgress();
  }
}

export class SnakeGame {
  private readonly game: Phaser.Game;
  private readonly scene: SnakeScene;

  constructor(parent: HTMLElement, callbacks: SnakeSceneCallbacks) {
    this.scene = new SnakeScene(callbacks);
    this.game = new Phaser.Game({
      type: Phaser.AUTO,
      parent,
      width: Math.max(1, parent.clientWidth),
      height: Math.max(1, parent.clientHeight),
      backgroundColor: "#fff6e5",
      scene: [this.scene],
      scale: {
        mode: Phaser.Scale.RESIZE,
        autoCenter: Phaser.Scale.NO_CENTER,
      },
      render: { antialias: true, pixelArt: false },
    });
  }

  begin(difficulty: Difficulty = DEFAULT_DIFFICULTY) {
    this.scene.begin(difficulty);
  }

  pause() {
    this.scene.pause();
  }

  resume() {
    this.scene.resume();
  }

  togglePause(): boolean {
    return this.scene.togglePause();
  }

  turn(direction: Direction) {
    this.scene.turn(direction);
  }

  destroy() {
    this.game.destroy(true);
  }
}

export { DEFAULT_SNAKE_CONFIG };
