import type { LineLayout } from './types';

import { clamp01, fogEasing, scrollEasing } from './math-and-timing';

export const SCROLL_TIME_OFFSET_MS = 500;
export const TARGET_RATIO = 0.37;
const EARLY_SCROLL_CONSIDER_MS = 540;
const ENDING_THRESHOLD_MS = 500;

export interface ScrollTarget {
    active: number[];
    anchor: number;
    overflows: boolean;
    scrollTop: number;
}

export function activeLineIndices(layouts: LineLayout[], scrollTime: number): number[] {
    const active: number[] = [];
    layouts.forEach(({ line }, index) => {
        if (
            scrollTime >= line.startMs - EARLY_SCROLL_CONSIDER_MS &&
            (scrollTime < line.nextStartMs || scrollTime < line.endMs)
        ) {
            active.push(index);
        }
    });
    return active.length > 0 || layouts.length === 0 ? active : [0];
}

export function maxScrollFor(layouts: LineLayout[], viewportHeight: number): number {
    const last = layouts[layouts.length - 1];
    if (!last) return 0;
    const content = last.top + last.height;
    const tail = 1 - TARGET_RATIO;
    const bottom = Math.max(
        last.top + last.height / 2 + viewportHeight * tail - content,
        viewportHeight - content,
        viewportHeight * tail - last.height / 2,
        0,
    );
    return Math.max(0, content + Math.ceil(bottom) - viewportHeight);
}

export function scrollTarget(
    layouts: LineLayout[],
    scrollTime: number,
    viewportHeight: number,
): ScrollTarget {
    const active = activeLineIndices(layouts, scrollTime);
    const sung = active.filter(
        (index, position) =>
            scrollTime < layouts[index].line.endMs - ENDING_THRESHOLD_MS ||
            position === active.length - 1,
    );
    const anchorIndex = findAnchor(layouts, sung, scrollTime);
    const first = layouts[sung[0]];
    const last = layouts[sung[sung.length - 1]];
    const anchor = layouts[anchorIndex];
    const centre =
        sung.reduce((total, index) => total + layouts[index].top + layouts[index].height / 2, 0) /
        sung.length;

    let scrollTop = centre - viewportHeight * TARGET_RATIO;
    scrollTop = Math.max(scrollTop, last.top + last.height - viewportHeight);
    scrollTop = Math.min(scrollTop, last.top);
    scrollTop = Math.min(scrollTop, first.top);
    scrollTop = Math.max(scrollTop, anchor.top + anchor.height - viewportHeight);
    scrollTop = Math.min(scrollTop, anchor.top);

    return {
        active,
        anchor: anchorIndex,
        overflows: last.top + last.height - first.top > viewportHeight,
        scrollTop,
    };
}

function findAnchor(layouts: LineLayout[], sung: number[], scrollTime: number): number {
    const running = sung.filter((index) => {
        const { line } = layouts[index];
        return line.startMs <= scrollTime && scrollTime < line.endMs;
    });
    const started = sung.filter((index) => layouts[index].line.startMs <= scrollTime);
    return running.at(-1) ?? started.at(-1) ?? sung[0];
}

// --- Wave-staggered scroll glides ---

const BASE_DURATION_MS = 750;
const MAX_DURATION_MS = 1900;
const WHEEL_SMOOTHING_MS = 70;
const MIN_GLIDE_PX = 2;

interface Glide {
    anchor: number;
    delta: number;
    startedAt: number;
}

export class ScrollMotion {
    position = 0;
    reducedMotion = false;
    private glides: Glide[] = [];
    private max = 0;
    private wheelTarget: null | number = null;

    atBottom(): boolean {
        return this.max <= 0 || this.position >= this.max - 4;
    }

    atTop(): boolean {
        return this.position <= 4;
    }

    glideTo(value: number, anchor: number, now: number) {
        const target = this.clamp(value);
        this.wheelTarget = null;
        const delta = target - this.position;
        if (this.reducedMotion || Math.abs(delta) <= MIN_GLIDE_PX) {
            this.position = target;
            return;
        }
        this.glides.push({ anchor, delta, startedAt: now });
        this.position = target;
    }

    isMoving(): boolean {
        return this.glides.length > 0 || this.isWheelMoving();
    }

    isWheelMoving(): boolean {
        return this.wheelTarget !== null && Math.abs(this.wheelTarget - this.position) >= 0.5;
    }

    jumpTo(value: number) {
        this.position = this.clamp(value);
        this.glides = [];
        this.wheelTarget = null;
    }

    offsetFor(index: number, now: number): number {
        let offset = 0;
        for (const glide of this.glides) {
            const progress = clamp01(
                (now - glide.startedAt) / glideDuration(index - glide.anchor, glide.delta),
            );
            offset += glide.delta * (1 - scrollEasing(progress));
        }
        return offset;
    }

    setMax(max: number) {
        this.max = Math.max(0, max);
        this.position = this.clamp(this.position);
        if (this.wheelTarget !== null) {
            this.wheelTarget = this.clamp(this.wheelTarget);
        }
    }

    step(now: number, elapsedMs: number) {
        this.glides = this.glides.filter((glide) => now - glide.startedAt < MAX_DURATION_MS);
        if (this.wheelTarget === null) return;
        const remaining = this.wheelTarget - this.position;
        if (Math.abs(remaining) < 0.5 || this.reducedMotion) {
            this.position = this.wheelTarget;
            return;
        }
        const factor = 1 - Math.exp(-elapsedMs / WHEEL_SMOOTHING_MS);
        this.position += remaining * factor;
    }

    wheel(delta: number) {
        this.wheelTarget = this.clamp((this.wheelTarget ?? this.position) + delta);
    }

    private clamp(value: number): number {
        return Math.max(0, Math.min(this.max, value));
    }
}

export function glideDuration(relativeIndex: number, delta: number): number {
    const distance = Math.abs(relativeIndex);
    const above = (relativeIndex < 0 && delta >= 0) || (relativeIndex > 0 && delta < 0);
    if (above) return BASE_DURATION_MS + Math.min(distance, 6) * 20;
    return BASE_DURATION_MS + Math.log(distance + 2) * 80 + (distance + 1) * 20;
}

// --- Auto-follow planner ---

const TIME_JUMP_MS = 500;

export interface ScrollDecision {
    anchor: number;
    scrollTop: number;
}

export class ScrollFollower {
    private committed: number[] = [];
    private forced = true;
    private lastTimeMs = Number.NaN;
    private pinned: null | number = null;

    apply(
        motion: ScrollMotion,
        layouts: LineLayout[],
        timeMs: number,
        viewportHeight: number,
        pinnedTop: boolean,
        now: null | number,
    ) {
        const decision = this.decide(layouts, timeMs, viewportHeight);
        if (!decision) return;
        const target = pinnedTop ? 0 : decision.scrollTop;
        if (now === null) motion.jumpTo(target);
        else motion.glideTo(target, decision.anchor, now);
    }

    decide(layouts: LineLayout[], timeMs: number, viewportHeight: number): null | ScrollDecision {
        if (layouts.length === 0) return null;
        const scrollTime = timeMs + SCROLL_TIME_OFFSET_MS;
        const jumped =
            Number.isNaN(this.lastTimeMs) || Math.abs(timeMs - this.lastTimeMs) > TIME_JUMP_MS;
        this.lastTimeMs = timeMs;

        const target = scrollTarget(layouts, scrollTime, viewportHeight);
        const entered = target.active.some(
            (index) => !this.committed.includes(index) && scrollTime >= layouts[index].line.startMs,
        );
        const pinnedEnded =
            this.pinned !== null &&
            this.pinned !== target.anchor &&
            (!target.active.includes(this.pinned) || scrollTime >= layouts[this.pinned].line.endMs);

        if (!this.forced && !jumped && !entered && !pinnedEnded) return null;

        this.forced = false;
        this.committed = target.active;
        this.pinned = target.overflows ? target.anchor : null;

        return {
            anchor: target.active[target.active.length - 1] ?? 0,
            scrollTop: target.scrollTop,
        };
    }

    reset() {
        this.committed = [];
        this.pinned = null;
        this.forced = true;
    }
}

// --- Edge fog mask ---

const FOG_TOP = 0.22;
const FOG_BOTTOM = 0.26;
const FOG_TRANSITION_MS = 450;

interface FogTween {
    from: number;
    startedAt: number;
    to: number;
}

export class EdgeFog {
    enabled = true;
    private bottom: FogTween = { from: FOG_BOTTOM, startedAt: 0, to: FOG_BOTTOM };
    private edges = '';
    private top: FogTween = { from: 0, startedAt: 0, to: 0 };

    draw(ctx: CanvasRenderingContext2D, width: number, height: number, now: number) {
        if (!this.enabled) return;
        const top = tweenValue(this.top, now) * height;
        const bottom = tweenValue(this.bottom, now) * height;
        ctx.save();
        ctx.globalCompositeOperation = 'destination-out';
        if (top > 0.5) {
            const gradient = ctx.createLinearGradient(0, 0, 0, top);
            gradient.addColorStop(0, 'rgba(0, 0, 0, 1)');
            gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
            ctx.fillStyle = gradient;
            ctx.fillRect(0, 0, width, top);
        }
        if (bottom > 0.5) {
            const gradient = ctx.createLinearGradient(0, height - bottom, 0, height);
            gradient.addColorStop(0, 'rgba(0, 0, 0, 0)');
            gradient.addColorStop(1, 'rgba(0, 0, 0, 1)');
            ctx.fillStyle = gradient;
            ctx.fillRect(0, height - bottom, width, bottom);
        }
        ctx.restore();
    }

    insets(height: number, now: number): { bottom: number; top: number } {
        if (!this.enabled) return { bottom: 0, top: 0 };
        return {
            bottom: tweenValue(this.bottom, now) * height,
            top: tweenValue(this.top, now) * height,
        };
    }

    isMoving(now: number): boolean {
        return (
            now - this.top.startedAt < FOG_TRANSITION_MS ||
            now - this.bottom.startedAt < FOG_TRANSITION_MS
        );
    }

    track(atTop: boolean, atBottom: boolean, now: number): boolean {
        this.top = this.retarget(this.top, atTop ? 0 : FOG_TOP, now);
        this.bottom = this.retarget(this.bottom, atBottom ? 0 : FOG_BOTTOM, now);
        const edges = `${atTop}:${atBottom}`;
        if (edges === this.edges) return false;
        this.edges = edges;
        return true;
    }

    private retarget(tween: FogTween, to: number, now: number): FogTween {
        if (tween.to === to) return tween;
        return { from: tweenValue(tween, now), startedAt: now, to };
    }
}

function tweenValue(tween: FogTween, now: number): number {
    const progress = clamp01((now - tween.startedAt) / FOG_TRANSITION_MS);
    return tween.from + (tween.to - tween.from) * fogEasing(progress);
}
