import clsx from 'clsx';
import { type CSSProperties, memo, useEffect, useRef } from 'react';

import styles from './aurora-background.module.css';

const MAX_STOPS = 5;
const MAX_LAYERS = 3;
const INTRO_SECONDS = 2.4;

const VERTEX_SHADER = `#version 300 es
in vec2 aPosition;
void main() {
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;
uniform vec2 uResolution;
uniform float uTime;
uniform vec3 uStops[${MAX_STOPS}];
uniform int uStopCount;
uniform float uAmplitude;
uniform float uBlend;
uniform float uHeight;
uniform float uScale;
uniform float uGlow;
uniform float uBrightness;
uniform int uLayers;
uniform float uFlip;
uniform vec3 uPointer;
uniform float uReveal;
uniform float uOpacity;
uniform float uLightMode;
out vec4 outColor;

vec3 permute(vec3 x) {
  return mod(((x * 34.0) + 1.0) * x, 289.0);
}

float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

float smootherstep(float edge0, float edge1, float x) {
  float t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

vec3 oklabToLinear(vec3 c) {
  float l = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
  float m = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
  float s = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
  l = l * l * l;
  m = m * m * m;
  s = s * s * s;
  return vec3(
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  );
}

vec3 toSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

vec3 ramp(float t) {
  float x = clamp(t, 0.0, 1.0) * float(uStopCount - 1);
  int i = int(min(floor(x), float(uStopCount - 2)));
  float f = x - float(i);
  f = f * f * (3.0 - 2.0 * f);
  vec3 lch = mix(uStops[i], uStops[i + 1], f);
  lch.x = mix(lch.x, min(lch.x, 0.7), uLightMode);
  return toSrgb(oklabToLinear(vec3(lch.x, lch.y * cos(lch.z), lch.y * sin(lch.z))));
}

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  float y = 1.0 - frag.y / uResolution.y;
  y = mix(y, 1.0 - y, uFlip);
  float u = frag.x / uResolution.x;
  float X = (frag.x - uResolution.x * 0.5) / uResolution.y;
  float t = uTime;
  float reach = uPointer.z * exp(-pow((X - uPointer.x) / 0.38, 2.0));

  vec3 glow = vec3(0.0);
  float cover = 0.0;
  for (int k = 0; k < ${MAX_LAYERS}; k++) {
    if (k >= uLayers) break;
    float layer = float(k);
    float seed = layer * 13.7;
    float pace = t * (1.0 - layer * 0.18);
    float warp = snoise(vec2(X * 0.45 * uScale + pace * 0.02 + seed, pace * 0.05 + seed));
    float wave = snoise(vec2(X * 0.75 * uScale + warp * 0.35 - pace * 0.03 + seed, pace * 0.07 - seed)) * 0.72
      + snoise(vec2(X * 1.6 * uScale + warp * 0.5 + pace * 0.04 - seed, pace * 0.1 + seed * 0.5)) * 0.28;
    float hem = uHeight + layer * 0.07 + wave * 0.15 * uAmplitude;
    hem += reach * 0.08 * (layer < 0.5 ? 1.0 : 0.4);
    hem = mix(-0.25, hem, uReveal);

    float soft = (0.04 + uBlend * 0.16) * (1.0 + layer * 0.9);
    float rise = hem - y;
    float low = -soft - uGlow * 0.14;
    float high = 0.26 + soft * 0.6;
    float body = pow(smootherstep(low, high, rise), 1.5 + uGlow * 0.6);
    float lobes = 0.86 + 0.14 * snoise(vec2(X * 0.9 * uScale - pace * 0.025 + seed, y * 0.3 + pace * 0.04));
    float alpha = body * lobes * (layer < 0.5 ? 1.0 : 0.32 / layer);
    alpha = clamp(alpha * (1.0 + reach * 0.25 * smootherstep(0.9, 0.0, abs(y - hem))), 0.0, 1.0);

    vec3 tint = ramp(u + 0.05 * sin(pace * 0.08 + layer * 2.3) + layer * 0.1 + max(rise, 0.0) * 0.05);
    glow = 1.0 - (1.0 - glow) * (1.0 - tint * alpha);
    cover = 1.0 - (1.0 - cover) * (1.0 - alpha);
  }

  float fade = smootherstep(0.0, 0.7, uReveal) * uOpacity;
  float strength = clamp(uBrightness, 0.0, 2.0);
  glow *= fade * min(strength, 1.0);
  cover *= fade * min(strength, 1.0);
  glow = 1.0 - pow(1.0 - glow, vec3(max(strength, 1.0)));
  float dither = (hash(frag) - 0.5) / 255.0;

  if (uLightMode > 0.5) {
    vec3 tint = cover > 0.0001 ? glow / cover : vec3(0.0);
    cover *= smootherstep(0.0, 0.25, cover);
    float alpha = cover * 0.7;
    outColor = vec4(tint * alpha + dither, clamp(alpha + dither, 0.0, 1.0));
    return;
  }
  outColor = vec4(glow + dither, clamp(cover + dither, 0.0, 1.0));
}`;

export interface AuroraBackgroundProps {
    amplitude?: number;
    blend?: number;
    brightness?: number;
    className?: string;
    colorStops?: string[];
    direction?: 'bottom' | 'top';
    dpr?: number;
    glow?: number;
    height?: number;
    intro?: boolean;
    layers?: number;
    lightMode?: boolean;
    mouseInteraction?: boolean;
    opacity?: number;
    paused?: boolean;
    scale?: number;
    speed?: number;
    style?: CSSProperties;
    time?: number;
}

const DEFAULT_STOPS: [string, string, string] = ['#423a78', '#423a78', '#423a78'];

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

interface LinkedProgram {
    program: WebGLProgram;
    uniforms: Record<string, null | WebGLUniformLocation>;
}

function compileShader(
    gl: WebGL2RenderingContext,
    type: number,
    source: string,
): null | WebGLShader {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
    gl.deleteShader(shader);
    return null;
}

function linkAuroraProgram(gl: WebGL2RenderingContext): LinkedProgram | null {
    const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fragment = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    const program = gl.createProgram();
    if (!vertex || !fragment || !program) return null;

    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.bindAttribLocation(program, 0, 'aPosition');
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        gl.deleteProgram(program);
        return null;
    }

    const uniforms: Record<string, null | WebGLUniformLocation> = {};
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < count; i += 1) {
        const info = gl.getActiveUniform(program, i);
        if (info) {
            uniforms[info.name.replace('[0]', '')] = gl.getUniformLocation(program, info.name);
        }
    }

    return { program, uniforms };
}

function parseColorFast(
    value: string,
    cache: Map<string, [number, number, number]>,
    getProbe: () => CanvasRenderingContext2D | null,
): [number, number, number] {
    const cached = cache.get(value);
    if (cached) return cached;

    const trimmed = value.trim();
    if (trimmed.startsWith('#')) {
        const hex = trimmed.slice(1);
        if (hex.length === 3 || hex.length === 4) {
            const parsed: [number, number, number] = [
                parseInt(hex[0] + hex[0], 16) / 255,
                parseInt(hex[1] + hex[1], 16) / 255,
                parseInt(hex[2] + hex[2], 16) / 255,
            ];
            cache.set(value, parsed);
            return parsed;
        }
        if (hex.length === 6 || hex.length === 8) {
            const parsed: [number, number, number] = [
                parseInt(hex.slice(0, 2), 16) / 255,
                parseInt(hex.slice(2, 4), 16) / 255,
                parseInt(hex.slice(4, 6), 16) / 255,
            ];
            cache.set(value, parsed);
            return parsed;
        }
    }

    const rgbMatch = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (rgbMatch) {
        const parsed: [number, number, number] = [
            Number(rgbMatch[1]) / 255,
            Number(rgbMatch[2]) / 255,
            Number(rgbMatch[3]) / 255,
        ];
        cache.set(value, parsed);
        return parsed;
    }

    let rgb: [number, number, number] = [1, 1, 1];
    const probe = getProbe();
    if (probe) {
        probe.clearRect(0, 0, 1, 1);
        probe.fillStyle = '#ffffff';
        probe.fillStyle = value;
        probe.fillRect(0, 0, 1, 1);
        const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
        rgb = [r / 255, g / 255, b / 255];
    }
    cache.set(value, rgb);
    return rgb;
}

function rgbTupleToOklch([rNorm, gNorm, bNorm]: [number, number, number]): [
    number,
    number,
    number,
] {
    const r = toLinearChannel(rNorm);
    const g = toLinearChannel(gNorm);
    const b = toLinearChannel(bNorm);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const labL = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
    const labA = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    const labB = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    return [labL, Math.hypot(labA, labB), Math.atan2(labB, labA)];
}

function toLinearChannel(c: number): number {
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function writeUnwrappedOklchStops(
    stops: string[],
    out: Float32Array,
    cache: Map<string, [number, number, number]>,
    getProbe: () => CanvasRenderingContext2D | null,
): void {
    const parsed: [number, number, number][] = stops.map((s) =>
        rgbTupleToOklch(parseColorFast(s, cache, getProbe)),
    );
    const knownIdx = parsed.findIndex((stop) => stop[1] > 0.02);
    let previousHue = knownIdx === -1 ? 0 : parsed[knownIdx][2];

    for (let i = 0; i < parsed.length && i < MAX_STOPS; i += 1) {
        const [l, c, rawH] = parsed[i];
        let hue = c > 0.02 ? rawH : previousHue;
        while (hue - previousHue > Math.PI) hue -= Math.PI * 2;
        while (hue - previousHue < -Math.PI) hue += Math.PI * 2;
        previousHue = hue;

        const base = i * 3;
        out[base] = l;
        out[base + 1] = c;
        out[base + 2] = hue;
    }
}

export const AuroraBackground = memo(
    ({
        amplitude = 1,
        blend = 0.5,
        brightness = 1,
        className = '',
        colorStops = DEFAULT_STOPS,
        direction = 'top',
        dpr,
        glow = 0.6,
        height = 0.45,
        intro = true,
        layers = 1,
        lightMode = false,
        mouseInteraction = true,
        opacity = 1,
        paused = false,
        scale = 1,
        speed = 1,
        style,
        time,
    }: AuroraBackgroundProps) => {
        const containerRef = useRef<HTMLDivElement | null>(null);
        const canvasRef = useRef<HTMLCanvasElement | null>(null);
        const wakeRef = useRef<(() => void) | null>(null);

        const cleanStops = (Array.isArray(colorStops) ? colorStops : [])
            .filter(Boolean)
            .map(String)
            .slice(0, MAX_STOPS);
        const normalizedStops =
            cleanStops.length >= 2
                ? cleanStops
                : cleanStops.length === 1
                  ? [cleanStops[0], cleanStops[0]]
                  : ['#423a78', '#423a78'];

        const stopsKey = normalizedStops.join('|');
        const settings = {
            amplitude: Math.max(0, amplitude),
            blend: clamp(blend, 0, 1),
            brightness: Math.max(0, brightness),
            dpr,
            flip: direction === 'bottom' ? 1 : 0,
            glow: Math.max(0, glow),
            height: clamp(height, 0, 1),
            intro,
            layers: clamp(Math.round(layers), 1, MAX_LAYERS),
            lightMode,
            mouseInteraction,
            opacity: clamp(opacity, 0, 1),
            paused,
            scale: Math.max(0.1, scale),
            speed,
            stops: normalizedStops,
            stopsKey,
            time,
        };
        const settingsRef = useRef(settings);
        settingsRef.current = settings;

        useEffect(() => {
            const container = containerRef.current;
            const canvas = canvasRef.current;
            const gl = canvas?.getContext('webgl2', {
                alpha: true,
                antialias: false,
                depth: false,
                powerPreference: 'low-power',
                premultipliedAlpha: true,
                stencil: false,
            });
            if (!container || !canvas || !gl) return undefined;

            const linked = linkAuroraProgram(gl);
            if (!linked) return undefined;
            const u = linked.uniforms;

            const buffer = gl.createBuffer();
            const vao = gl.createVertexArray();
            gl.bindVertexArray(vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
            gl.bufferData(
                gl.ARRAY_BUFFER,
                new Float32Array([-1, -1, 3, -1, -1, 3]),
                gl.STATIC_DRAW,
            );
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

            let probeCtx: CanvasRenderingContext2D | null = null;
            const getProbe = () => {
                if (!probeCtx) {
                    probeCtx = document
                        .createElement('canvas')
                        .getContext('2d', { willReadFrequently: true });
                }
                return probeCtx;
            };

            const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
            const colorCache = new Map<string, [number, number, number]>();
            const currentPalette = new Float32Array(MAX_STOPS * 3);
            const targetPalette = new Float32Array(MAX_STOPS * 3);
            let lastStopsKey = '';
            let hasInitializedPalette = false;
            let paletteTransitioning = false;

            const syncTargetPalette = () => {
                const s = settingsRef.current;
                if (s.stopsKey === lastStopsKey) return;
                lastStopsKey = s.stopsKey;
                writeUnwrappedOklchStops(s.stops, targetPalette, colorCache, getProbe);

                if (!hasInitializedPalette || reduce) {
                    currentPalette.set(targetPalette);
                    hasInitializedPalette = true;
                    paletteTransitioning = false;
                } else {
                    // Align hue unwrap shortest path per stop against live palette for zero rainbow flash
                    for (let i = 0; i < s.stops.length; i += 1) {
                        const hueIdx = i * 3 + 2;
                        let targetHue = targetPalette[hueIdx];
                        const curHue = currentPalette[hueIdx];
                        while (targetHue - curHue > Math.PI) targetHue -= Math.PI * 2;
                        while (targetHue - curHue < -Math.PI) targetHue += Math.PI * 2;
                        targetPalette[hueIdx] = targetHue;
                    }
                    paletteTransitioning = true;
                }
            };

            syncTargetPalette();

            const view = { height: 1, width: 1 };
            const pointer = {
                clientX: 0,
                clientY: 0,
                dirty: false,
                inside: false,
                targetX: 0,
                targetY: 0.5,
            };
            const state = {
                clock: 0,
                px: 0,
                py: 0.5,
                reach: 0,
                reveal: settingsRef.current.intro && !reduce ? 0 : 1,
            };

            let raf = 0;
            let last = 0;
            let lastDrawMs = 0;
            let visible = true;

            const render = () => {
                const s = settingsRef.current;
                gl.viewport(0, 0, canvas.width, canvas.height);
                gl.useProgram(linked.program);
                gl.bindVertexArray(vao);
                gl.uniform2f(u.uResolution, canvas.width, canvas.height);
                gl.uniform1f(u.uTime, s.time !== undefined ? s.time * s.speed * 0.1 : state.clock);
                gl.uniform3fv(u.uStops, currentPalette);
                gl.uniform1i(u.uStopCount, s.stops.length);
                gl.uniform1f(u.uAmplitude, s.amplitude);
                gl.uniform1f(u.uBlend, s.blend);
                gl.uniform1f(u.uHeight, s.height);
                gl.uniform1f(u.uScale, s.scale);
                gl.uniform1f(u.uGlow, s.glow);
                gl.uniform1f(u.uBrightness, s.brightness);
                gl.uniform1i(u.uLayers, s.layers);
                gl.uniform1f(u.uFlip, s.flip);
                gl.uniform3f(u.uPointer, state.px, state.py, state.reach);
                gl.uniform1f(u.uReveal, 1 - Math.pow(1 - state.reveal, 3));
                gl.uniform1f(u.uOpacity, s.opacity);
                gl.uniform1f(u.uLightMode, s.lightMode ? 1 : 0);
                gl.drawArrays(gl.TRIANGLES, 0, 3);
            };

            const frame = (now: number) => {
                raf = 0;
                if (!visible || document.hidden) return;
                const s = settingsRef.current;

                // Cap ambient aurora redraw cadence (~36fps) so active scrolling keeps GPU headroom
                if (!paletteTransitioning && lastDrawMs && now - lastDrawMs < 26 && !s.paused) {
                    raf = requestAnimationFrame(frame);
                    return;
                }
                lastDrawMs = now;

                const dt = last ? clamp((now - last) / 1000, 0.0005, 0.08) : 1 / 60;
                last = now;

                syncTargetPalette();

                if (paletteTransitioning) {
                    const colorAlpha = 1 - Math.exp(-dt * 4.5);
                    let maxDiff = 0;
                    const activeLen = Math.min(MAX_STOPS, s.stops.length) * 3;
                    for (let i = 0; i < activeLen; i += 1) {
                        const diff = targetPalette[i] - currentPalette[i];
                        currentPalette[i] += diff * colorAlpha;
                        if (Math.abs(diff) > maxDiff) maxDiff = Math.abs(diff);
                    }
                    if (maxDiff < 0.001) {
                        currentPalette.set(targetPalette);
                        paletteTransitioning = false;
                    }
                }

                if (s.paused) {
                    state.reveal = 1;
                    render();
                    last = 0;
                    return;
                }

                const motion = reduce ? 0 : 1;
                state.clock += dt * s.speed * motion;

                if (s.mouseInteraction && pointer.dirty && !reduce) {
                    pointer.dirty = false;
                    const rect = container.getBoundingClientRect();
                    const localX = pointer.clientX - rect.left;
                    const localY = pointer.clientY - rect.top;
                    const wasInside = pointer.inside;
                    pointer.inside =
                        localX >= 0 && localY >= 0 && localX <= rect.width && localY <= rect.height;

                    if (pointer.inside) {
                        const tx = (localX - rect.width / 2) / Math.max(1, rect.height);
                        const ty = s.flip
                            ? 1 - localY / Math.max(1, rect.height)
                            : localY / Math.max(1, rect.height);
                        pointer.targetX = tx;
                        pointer.targetY = ty;
                        if (!wasInside) {
                            state.px = tx;
                            state.py = ty;
                        } else {
                            const follow = 1 - Math.exp(-dt / 0.6);
                            state.px += (tx - state.px) * follow;
                            state.py += (ty - state.py) * follow;
                        }
                    }
                } else if (s.mouseInteraction && pointer.inside && !reduce) {
                    const follow = 1 - Math.exp(-dt / 0.6);
                    state.px += (pointer.targetX - state.px) * follow;
                    state.py += (pointer.targetY - state.py) * follow;
                }

                const engaged = s.mouseInteraction && pointer.inside && !reduce;
                state.reach +=
                    ((engaged ? 1 : 0) - state.reach) * (1 - Math.exp(-dt / (engaged ? 0.9 : 1.4)));

                if (!s.intro || reduce) {
                    state.reveal = 1;
                } else if (state.reveal < 1) {
                    state.reveal = Math.min(1, state.reveal + dt / INTRO_SECONDS);
                }

                render();
                raf = requestAnimationFrame(frame);
            };

            const wake = () => {
                if (!raf && visible && !document.hidden) {
                    raf = requestAnimationFrame(frame);
                }
            };

            const resize = () => {
                const s = settingsRef.current;
                const width = Math.max(1, container.clientWidth);
                const heightPx = Math.max(1, container.clientHeight);
                const ratio = Math.min(s.dpr || window.devicePixelRatio || 1, 2);
                view.width = width;
                view.height = heightPx;
                canvas.width = Math.max(1, Math.round(width * ratio));
                canvas.height = Math.max(1, Math.round(heightPx * ratio));
                render();
                wake();
            };

            const onPointerMove = (event: PointerEvent) => {
                const s = settingsRef.current;
                if (!s.mouseInteraction || s.paused || !visible || document.hidden) return;
                pointer.clientX = event.clientX;
                pointer.clientY = event.clientY;
                pointer.dirty = true;
                wake();
            };

            const onPointerUp = (event: PointerEvent) => {
                if (event.pointerType !== 'mouse') {
                    pointer.inside = false;
                    pointer.dirty = false;
                }
            };

            const onPointerLeave = () => {
                pointer.inside = false;
                pointer.dirty = false;
            };

            const onVisibility = () => {
                last = 0;
                wake();
            };

            const resizeObserver = new ResizeObserver(resize);
            resizeObserver.observe(container);
            const intersection = new IntersectionObserver((entries) => {
                visible = entries.some((entry) => entry.isIntersecting);
                if (visible) {
                    last = 0;
                    wake();
                }
            });
            intersection.observe(container);

            window.addEventListener('pointermove', onPointerMove, { passive: true });
            window.addEventListener('pointerdown', onPointerMove, { passive: true });
            window.addEventListener('pointerup', onPointerUp, { passive: true });
            window.addEventListener('pointercancel', onPointerUp, { passive: true });
            document.documentElement.addEventListener('pointerleave', onPointerLeave);
            document.addEventListener('visibilitychange', onVisibility);
            resize();

            let lastDpr = settingsRef.current.dpr;
            wakeRef.current = () => {
                const s = settingsRef.current;
                syncTargetPalette();
                if (s.dpr !== lastDpr) {
                    lastDpr = s.dpr;
                    resize();
                    return;
                }
                if (!raf) render();
                wake();
            };

            return () => {
                cancelAnimationFrame(raf);
                wakeRef.current = null;
                resizeObserver.disconnect();
                intersection.disconnect();
                window.removeEventListener('pointermove', onPointerMove);
                window.removeEventListener('pointerdown', onPointerMove);
                window.removeEventListener('pointerup', onPointerUp);
                window.removeEventListener('pointercancel', onPointerUp);
                document.documentElement.removeEventListener('pointerleave', onPointerLeave);
                document.removeEventListener('visibilitychange', onVisibility);
                gl.deleteProgram(linked.program);
                gl.deleteBuffer(buffer);
                gl.deleteVertexArray(vao);
                if (!canvas.isConnected) {
                    gl.getExtension('WEBGL_lose_context')?.loseContext();
                }
            };
        }, []);

        useEffect(() => {
            wakeRef.current?.();
        }, [
            amplitude,
            blend,
            brightness,
            direction,
            dpr,
            glow,
            height,
            intro,
            layers,
            lightMode,
            mouseInteraction,
            opacity,
            paused,
            scale,
            speed,
            stopsKey,
            time,
        ]);

        return (
            <div
                className={clsx(styles.auroraContainer, className)}
                ref={containerRef}
                style={style}
            >
                <canvas aria-hidden="true" className={styles.auroraCanvas} ref={canvasRef} />
            </div>
        );
    },
);

AuroraBackground.displayName = 'AuroraBackground';
