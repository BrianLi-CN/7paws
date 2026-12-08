import { drawBearScene, drawSceneChair, scene, type Character, type HeadHitArea, type PawMotion, type Workstation } from "./yierbubu/bearScene";
import { characterSwitchMs, drawCharacterSwitch, loadSwitchArt, switchSpritesReady } from "./yierbubu/characterSwitch";
import { drawCheekPinchFrame } from "./yierbubu/cheekPinch";
import { clamp, smoothStep } from "./yierbubu/drawUtils";
import { drawEntrance, entranceMs } from "./yierbubu/entrance";
import { drawExit, exitMs, loadExitArt } from "./yierbubu/exit";
import { drawFishingFrame, fishingEntryFrame, fishingFrameMs } from "./yierbubu/fishing";
import { fishingChairMotion, fishingEnterMs, fishingHandoff } from "./yierbubu/fishingChairMotion";
import {
  bobaDurationMs, deskIdleEnterMs, deskIdleExitPoseAt, deskIdlePoseAt, idleDelayMs, shortIdleCooldownMs,
  shortIdleMaxMs, shortIdleMinMs, shortIdleTriggerChance, teaDurationMs, type DeskIdlePose, type IdleKind,
} from "./yierbubu/idleActions";
import { drawMakeupFrame } from "./yierbubu/makeup";
import { makeupDurationMs } from "./yierbubu/makeupMotion";
import { nosePickDurationMs } from "./yierbubu/nosePick";
import { drawStretchFrame, loadStretchArt, stretchFramesReady } from "./yierbubu/stretch";
import { stretchChairMotion, stretchDurationMs } from "./yierbubu/stretchMotion";
import { whistleDurationMs } from "./yierbubu/whistle";
import type { Facing } from "./yierbubu/keyboard";

type Point = { x: number; y: number };
type Rect = [number, number, number, number];
type Appearance = "yier" | "bubu";
type Hit = "head" | "cheek";
type Idle = { kind: IdleKind; since: number };
type IdleExit = { kind: "fishing"; at: number; elapsed: number } | { kind: "desk"; at: number; from: DeskIdlePose };

export interface BearFrame {
  at: number;
  dt: number;
  source: HTMLCanvasElement;
  paintDevice(part: "keyboard" | "mouse", paint: () => void): void;
  mouse: Point;
  mouseOnRight: boolean;
  left: PawMotion | null;
  right: PawMotion | null;
  facing: Facing;
  gaze?: Point;
  asleep: boolean;
  allowIdle: boolean;
  sweat: number;
}

const appearances: Record<Appearance, Character> = { yier: "一二", bubu: "布布" };
const shortActions = {
  tea: teaDurationMs, boba: bobaDurationMs, stretch: stretchDurationMs,
  whistle: whistleDurationMs, makeup: makeupDurationMs, nosePick: nosePickDurationMs,
};
type ShortAction = keyof typeof shortActions;
const shortKinds = Object.keys(shortActions) as ShortAction[];
const isShort = (kind: IdleKind): kind is ShortAction => Object.hasOwn(shortActions, kind);
const fishingExitMs = 1340;
const emptyGesture = { x: 0, y: 0, amount: 0, returning: false };

export class BearLayer {
  readonly canvas = document.createElement("canvas");
  private readonly ctx: CanvasRenderingContext2D;
  private readonly samples = document.createElement("canvas");
  private readonly sampleContext: CanvasRenderingContext2D;
  private character: Character | null = null;
  private requested: Character | null = null;
  private handoff: { to: Character; at: number } | null = null;
  private entranceAt: number | null = null;
  private exitAt: number | null = null;
  private idle: Idle | null = null;
  private idleExit: IdleExit | null = null;
  private shortAt = Infinity;
  private cooldownUntil = 0;
  private quietSince = 0;
  private nextLong: "phone" | "fishing" = "fishing";
  private hit: HeadHitArea | null = null;
  private gesture: { part: Hit; start: Point; offset: Point } | null = null;
  private rub = { ...emptyGesture };
  private pinch = { ...emptyGesture };
  private scale = 1;
  private offset: Point = { x: 0, y: 0 };

  constructor(host: HTMLElement, private readonly reducedMotion: boolean, private readonly preview: URLSearchParams) {
    this.ctx = this.canvas.getContext("2d")!;
    this.samples.width = 64;
    this.samples.height = 48;
    this.sampleContext = this.samples.getContext("2d", { willReadFrequently: true })!;
    this.canvas.className = "bear-layer";
    this.canvas.hidden = true;
    host.appendChild(this.canvas);
  }

  setCharacter(value: Appearance | null, now: number) {
    const next = value ? appearances[value] : null;
    if (this.requested === next || this.exitAt !== null) return;
    this.requested = next;
    this.wake(now);
    this.hit = null;
    this.gesture = null;
    this.rub = { ...emptyGesture };
    this.pinch = { ...emptyGesture };
    this.canvas.hidden = !next;
    if (!next) {
      this.character = null;
      this.handoff = null;
      this.entranceAt = null;
      this.idleExit = null;
      this.ctx.resetTransform();
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      return;
    }
    loadExitArt();
    loadStretchArt();
    loadSwitchArt();
    if (!this.character || this.reducedMotion) {
      this.character = next;
      this.entranceAt = !this.reducedMotion && !this.preview.has("skipEntrance") ? now : null;
    } else {
      this.entranceAt = null;
    }
  }

  wake(now: number) {
    this.quietSince = now;
    this.shortAt = now + shortIdleMinMs + Math.random() * (shortIdleMaxMs - shortIdleMinMs);
    this.endIdle(now);
  }

  endIdle(now: number) {
    if (!this.idle || !this.character) return;
    const { kind, since } = this.idle;
    if (isShort(kind)) this.cooldownUntil = now + shortIdleCooldownMs;
    if (!this.reducedMotion) {
      if (kind === "fishing") this.idleExit = { kind, at: now, elapsed: now - since };
      else {
        const from = deskIdlePoseAt(kind, now - since, false, this.character);
        this.idleExit = from ? { kind: "desk", at: now, from } : null;
      }
    }
    this.idle = null;
  }

  playExit(now: number) {
    if (!this.character || this.reducedMotion) return 0;
    this.exitAt ??= now;
    return exitMs;
  }

  get animating() { return this.entranceAt !== null || this.handoff !== null || this.exitAt !== null; }

  get action() {
    if (this.exitAt !== null) return "exit";
    if (this.entranceAt !== null) return "entrance";
    return this.handoff ? "handoff" : this.idle?.kind ?? "";
  }

  private canvasPoint(clientX: number, clientY: number): Point {
    const bounds = this.canvas.getBoundingClientRect();
    return { x: (clientX - bounds.left) * this.canvas.width / bounds.width,
      y: (clientY - bounds.top) * this.canvas.height / bounds.height };
  }

  hitAt(clientX: number, clientY: number): Hit | null {
    if (!this.hit || this.canvas.hidden) return null;
    const { x, y } = this.canvasPoint(clientX, clientY);
    const { ctx } = this;
    ctx.save();
    ctx.setTransform(this.hit.transform);
    const result = this.hit.cheek && ctx.isPointInPath(this.hit.cheek, x, y) ? "cheek"
      : ctx.isPointInPath(this.hit.path, x, y) ? "head" : null;
    ctx.restore();
    return result;
  }

  pointerDown(part: Hit, clientX: number, clientY: number) {
    this.gesture = { part, start: this.canvasPoint(clientX, clientY), offset: { x: 0, y: 0 } };
  }

  pointerMove(clientX: number, clientY: number) {
    const gesture = this.gesture;
    if (!gesture) return;
    const point = this.canvasPoint(clientX, clientY);
    gesture.offset.x = clamp((point.x - gesture.start.x) / this.scale, -78, 78);
    gesture.offset.y = clamp((point.y - gesture.start.y) / this.scale, -78, 78);
  }

  releasePointer() {
    if (this.gesture?.part === "cheek") this.pinch.returning = true;
    this.gesture = null;
  }

  private updateGesture(part: Hit, state: typeof emptyGesture, dt: number) {
    const held = this.gesture?.part === part;
    const target = held ? this.gesture!.offset : { x: 0, y: 0 };
    const ease = this.reducedMotion ? 1 : 1 - Math.exp(-(held ? 24 : 17) * dt);
    const blend = (value: number, end: number, epsilon: number) =>
      Math.abs(end - value) < epsilon ? end : value + (end - value) * ease;
    state.x = blend(state.x, target.x, 0.1);
    state.y = blend(state.y, target.y, 0.1);
    if (part !== "cheek" || held || Math.hypot(state.x, state.y) < 10) {
      state.amount = blend(state.amount, Number(held), 0.005);
    }
    if (held || !state.amount) state.returning = false;
  }

  private idlePoses(frame: BearFrame, character: Character) {
    const now = frame.at;
    if (this.idle && (isShort(this.idle.kind) && now - this.idle.since >= shortActions[this.idle.kind]
      || this.idle.kind === "sleep" && !frame.asleep
      || this.idle.kind !== "sleep" && frame.asleep)) this.endIdle(now);
    const preview = this.preview.get("pose");
    if (!this.idle && !this.idleExit && !this.handoff && this.requested === character) {
      const allowed = shortKinds.filter(kind => kind === "makeup" ? character === "一二"
        : kind === "nosePick" ? character === "布布" : kind !== "stretch" || stretchFramesReady());
      if (preview === "fishing" || preview === "phone" || preview === "sleep" || allowed.includes(preview as ShortAction)) {
        this.idle = { kind: preview as IdleKind, since: now - (Number(this.preview.get("poseMs")) || 1800) };
      } else if (frame.asleep) {
        this.idle = { kind: "sleep", since: now };
      } else if (frame.allowIdle && now - this.quietSince >= idleDelayMs) {
        this.idle = { kind: this.nextLong, since: now };
        this.nextLong = this.nextLong === "phone" ? "fishing" : "phone";
      } else if (frame.allowIdle && now >= Math.max(this.shortAt, this.cooldownUntil)) {
        this.shortAt = Infinity;
        if (Math.random() < shortIdleTriggerChance) {
          const lottery = allowed.flatMap(kind => kind === "whistle" ? [kind] : [kind, kind]);
          this.idle = { kind: lottery[Math.floor(Math.random() * lottery.length)], since: now };
        }
      }
    }
    if (this.idle?.kind === "fishing") {
      const elapsed = now - this.idle.since;
      return { amount: this.reducedMotion ? 1 : clamp(elapsed / fishingEnterMs), elapsed, desk: null };
    }
    if (this.idleExit?.kind === "fishing") {
      const { elapsed, at } = this.idleExit;
      const amount = clamp(elapsed / fishingEnterMs) * (1 - clamp((now - at) / fishingExitMs));
      if (amount > 0) return { amount, elapsed, desk: null };
      this.idleExit = null;
    }
    let desk = this.idle ? deskIdlePoseAt(this.idle.kind as DeskIdlePose["kind"],
      this.reducedMotion ? deskIdleEnterMs[this.idle.kind] : now - this.idle.since, this.reducedMotion, character) : null;
    if (this.idleExit?.kind === "desk") {
      desk = deskIdleExitPoseAt(this.idleExit.from, now - this.idleExit.at);
      if (!desk) this.idleExit = null;
    }
    return { amount: 0, elapsed: 0, desk };
  }

  draw(frame: BearFrame): boolean {
    if (!this.character || this.canvas.hidden) return false;
    const { ctx, canvas } = this;
    const { source, facing, at } = frame;
    if (canvas.width !== source.width) canvas.width = source.width;
    if (canvas.height !== source.height) canvas.height = source.height;
    const { width, height } = canvas;
    this.scale = Math.min(width / scene.width, height / scene.height);
    this.offset.x = (width - scene.width * this.scale) / 2 - 10 * this.scale;
    this.offset.y = (height - scene.height * this.scale) / 2 - 5 * this.scale;
    ctx.resetTransform();
    ctx.clearRect(0, 0, width, height);
    ctx.setTransform(this.scale, 0, 0, this.scale, this.offset.x, this.offset.y);
    const fromStage = ({ x, y }: Point): Point => ({
      x: (x * width - this.offset.x) / this.scale,
      y: (y * height - this.offset.y) / this.scale,
    });
    const paw = (motion: PawMotion | null): PawMotion | null =>
      motion && { ...motion, aim: fromStage(motion.aim) };
    const workstation: Workstation = {
      mouse: fromStage(frame.mouse),
      mouseOnRight: frame.mouseOnRight,
      paint: (target, part) => {
        const paint = () => target.drawImage(source, -this.offset.x / this.scale, -this.offset.y / this.scale,
          width / this.scale, height / this.scale);
        if (part) frame.paintDevice(part, paint);
        else paint();
      },
    };

    this.hit = null;
    if (this.exitAt !== null) {
      if (at - this.exitAt < exitMs) drawExit(ctx, at - this.exitAt, this.character, workstation);
      return at - this.exitAt < exitMs;
    }
    if (this.entranceAt !== null) {
      if (at - this.entranceAt < entranceMs) {
        drawEntrance(ctx, at - this.entranceAt, this.character, workstation);
        return true;
      }
      this.entranceAt = null;
    }
    if (this.handoff && at - this.handoff.at >= characterSwitchMs) {
      this.character = this.handoff.to;
      this.handoff = null;
    }
    const animation = this.idlePoses(frame, this.character);
    if (!this.handoff && this.requested && this.requested !== this.character && !this.idleExit) {
      if (switchSpritesReady()) this.handoff = { to: this.requested, at };
      else this.character = this.requested;
    }
    if (this.handoff) {
      drawCharacterSwitch(ctx, at - this.handoff.at, this.character, this.handoff.to, facing, workstation);
      return true;
    }

    this.updateGesture("head", this.rub, frame.dt);
    this.updateGesture("cheek", this.pinch, frame.dt);
    const { desk, amount, elapsed } = animation;
    const left = paw(frame.left), right = paw(frame.right);
    const sweat = frame.sweat > 0 ? { elapsedMs: at, opacity: frame.sweat } : null;
    if (this.pinch.amount > 0) {
      this.hit = drawCheekPinchFrame(ctx, workstation, this.character, this.pinch, this.reducedMotion);
    } else if (desk?.kind === "makeup") {
      this.hit = drawMakeupFrame(ctx, workstation, desk.pose);
    } else if (desk?.kind === "stretch" && desk.pose.artwork && stretchFramesReady()) {
      this.hit = drawStretchFrame(ctx, workstation, this.character, desk.pose.artwork, stretchChairMotion(desk.pose.chairMs));
    } else if (amount >= fishingHandoff) {
      const time = fishingEntryFrame * fishingFrameMs + 62 + Math.max(0, elapsed - fishingEnterMs * fishingHandoff);
      drawSceneChair(ctx, this.character, { swivel: 1 });
      this.hit = drawFishingFrame(ctx, this.character, this.reducedMotion ? 0 : time, smoothStep((amount - 0.82) / 0.18));
      if (this.idleExit?.kind === "fishing") {
        const exitFrom = clamp(this.idleExit.elapsed / fishingEnterMs);
        if (amount < exitFrom && exitFrom > fishingHandoff) {
          ctx.save();
          ctx.globalAlpha = smoothStep((exitFrom - amount) / (exitFrom - fishingHandoff));
          this.hit = drawFishingFrame(ctx, this.character, fishingEntryFrame * fishingFrameMs, 0);
          ctx.restore();
        }
      }
    } else {
      const chair = amount ? fishingChairMotion(amount) : desk?.kind === "stretch" ? stretchChairMotion(desk.pose.chairMs) : undefined;
      const pose = desk?.kind === "stretch" ? null : desk;
      this.hit = drawBearScene(ctx, left, right, workstation, this.character, facing, this.rub, sweat, chair, 1, pose, false, frame.gaze);
    }
    return !!(animation.amount || this.idleExit || this.rub.amount || this.pinch.amount || desk && desk.kind !== "sleep");
  }

  hitRegions(): Rect[] {
    const { width, height } = this.samples;
    const sample = this.sampleContext;
    sample.clearRect(0, 0, width, height);
    sample.drawImage(this.canvas, 0, 0, width, height);
    const data = sample.getImageData(0, 0, width, height).data;
    // Coalesce visible pixels into strips while keeping disconnected gaps such as the mouse clear.
    const regions: Rect[] = [];
    for (let y = 0; y < height; y += 8) {
      let start = -1, low = height, high = -1;
      for (let x = 0; x <= width; x++) {
        let filled = false;
        if (x < width) for (let row = y; row < y + 8; row++) {
          if (data[(row * width + x) * 4 + 3] < 32) continue;
          filled = true;
          low = Math.min(low, row);
          high = Math.max(high, row);
        }
        if (filled && start === -1) start = x;
        if (!filled && start !== -1) {
          regions.push([start / width, low / height, (x - start) / width, (high + 1 - low) / height]);
          start = -1;
          low = height;
          high = -1;
        }
      }
    }
    while (regions.length > 8) {
      let best = Infinity, pair: [number, number] = [0, 1], merged = regions[0];
      for (let i = 0; i < regions.length; i++) for (let j = i + 1; j < regions.length; j++) {
        const a = regions[i], b = regions[j];
        const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]);
        const w = Math.max(a[0] + a[2], b[0] + b[2]) - x;
        const h = Math.max(a[1] + a[3], b[1] + b[3]) - y;
        const cost = w * h - a[2] * a[3] - b[2] * b[3];
        if (cost < best) { best = cost; pair = [i, j]; merged = [x, y, w, h]; }
      }
      regions[pair[0]] = merged;
      regions.splice(pair[1], 1);
    }
    return regions;
  }

  destroy() { this.canvas.remove(); }
}
