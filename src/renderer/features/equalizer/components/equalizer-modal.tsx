import { closeModal, openModal } from '@mantine/modals';
import clsx from 'clsx';
import isElectron from 'is-electron';
import {
    type FormEvent,
    type KeyboardEvent,
    memo,
    type PointerEvent as ReactPointerEvent,
    useCallback,
    useContext,
    useEffect,
    useId,
    useMemo,
    useRef,
    useState,
} from 'react';
import { LuPlus, LuRotateCcw, LuSlidersVertical, LuX } from 'react-icons/lu';

import styles from './equalizer-modal.module.css';

import { WebAudioContext } from '/@/renderer/features/player/context/webaudio-context';
import {
    buildMpvAudioFilters,
    type CompressorSettings,
    type EqSettings as EqSettingsType,
} from '/@/renderer/features/settings/components/playback/mpv-audio-filters';
import {
    usePlaybackSettings,
    useSettingsStore,
    useSettingsStoreActions,
} from '/@/renderer/store/settings.store';
import { Slider } from '/@/shared/components/slider/slider';
import { PlayerType } from '/@/shared/types/types';

const EQUALIZER_MODAL_ID = 'ox-equalizer-modal';
const CUSTOM_PRESETS_KEY = 'echo_eq_custom_presets_v1';
const mpvPlayer = isElectron() ? window.api.mpvPlayer : null;

const EQ_MIN = -12;
const EQ_MAX = 12;
const EQ_STEP = 0.5;
const EQ_Q = 1.41;
const MIN_FREQ = 20;
const MAX_FREQ = 20000;
const SVG_W = 680;
const SVG_H = 148;
const PAD_L = 32;
const PAD_R = 14;
const PAD_T = 14;
const PAD_B = 22;
const PLOT_W = SVG_W - PAD_L - PAD_R;
const PLOT_H = SVG_H - PAD_T - PAD_B;
const CURVE_SAMPLES = 160;
const SMOOTH_TC_SEC = 0.015;

const BAND_LABELS = [
    '31.5',
    '63',
    '125',
    '250',
    '500',
    '1k',
    '2k',
    '3k',
    '4k',
    '6.3k',
    '10k',
    '16k',
];
const GRID_FREQS: Array<{ freq: number; label: string }> = [
    { freq: 31.5, label: '31' },
    { freq: 63, label: '63' },
    { freq: 125, label: '125' },
    { freq: 250, label: '250' },
    { freq: 500, label: '500' },
    { freq: 1000, label: '1k' },
    { freq: 2000, label: '2k' },
    { freq: 4000, label: '4k' },
    { freq: 8000, label: '8k' },
    { freq: 16000, label: '16k' },
];
const GRID_DBS = [12, 6, 0, -6, -12];

interface CustomPreset {
    gains: number[];
    name: string;
    preamp: number;
}

const BUILTIN_PRESETS: Record<string, number[]> = {
    Acoustic: [2, 2, 3, 2, 1, 0, 1, 2, 2, 2, 2, 1],
    'Bass Boost': [6, 5, 4, 2, 1, 0, 0, 0, 0, 0, 0, 0],
    'Bass Cut': [-6, -5, -4, -2, -1, 0, 0, 0, 0, 0, 0, 0],
    Classical: [0, 0, 0, 0, 0, 0, -1, -1, 0, 0, 0, -3],
    Electronic: [4, 3, 1, 0, -1, 0, 1, 0, 0, 2, 3, 4],
    Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    'Hip-Hop': [5, 4, 2, 1, 0, -1, 0, 1, 0, 1, 2, 3],
    Jazz: [2, 1, 0, 1, 2, 2, 1, 0, 0, 1, 2, 2],
    Loudness: [5, 3, 1, 0, -1, -2, -2, -1, 0, 1, 3, 6],
    Pop: [-1, 0, 2, 3, 3, 2, 0, -1, -1, 0, 0, 0],
    Rock: [3, 2, 1, 0, -1, 0, 1, 2, 2, 2, 3, 3],
    'Treble Boost': [0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6],
    'Treble Cut': [0, 0, 0, 0, 0, 0, -1, -2, -3, -4, -5, -6],
    'V-Shape': [5, 3, 1, 0, -1, -2, -2, -1, 0, 1, 3, 5],
    'Vocal Boost': [-1, 0, 1, 2, 3, 4, 4, 3, 2, 1, 0, -1],
};

const DISABLED_COMPRESSOR: CompressorSettings = {
    attack: 20,
    enabled: false,
    knee: 0,
    makeup: 0,
    ratio: 1,
    release: 250,
    threshold: 0,
};

interface BandFaderProps {
    gain: number;
    label: string;
    onChangeEnd: (val: number) => void;
    onLiveChange: (val: number) => void;
}

function clampGain(val: number): number {
    const stepped = Math.round(val / EQ_STEP) * EQ_STEP;
    return Math.max(EQ_MIN, Math.min(EQ_MAX, stepped));
}

function dbToY(db: number): number {
    const clamped = Math.max(EQ_MIN - 2, Math.min(EQ_MAX + 2, db));
    const norm = (EQ_MAX - clamped) / (EQ_MAX - EQ_MIN);
    return PAD_T + norm * PLOT_H;
}

function formatDb(val: number): string {
    if (val === 0) return '0';
    return `${val > 0 ? '+' : ''}${Number.isInteger(val) ? val : val.toFixed(1)}`;
}

function freqToX(freq: number): number {
    const norm = Math.log10(freq / MIN_FREQ) / Math.log10(MAX_FREQ / MIN_FREQ);
    return PAD_L + norm * PLOT_W;
}

function peakingDbAtFreq(
    freq: number,
    centerFreq: number,
    gainDb: number,
    q: number,
    sampleRate: number,
): number {
    if (gainDb === 0) return 0;
    const a = Math.pow(10, gainDb / 40);
    const w0 = (2 * Math.PI * centerFreq) / sampleRate;
    const alpha = Math.sin(w0) / (2 * q);
    const cosW0 = Math.cos(w0);

    const b0 = 1 + alpha * a;
    const b1 = -2 * cosW0;
    const b2 = 1 - alpha * a;
    const a0 = 1 + alpha / a;
    const a1 = -2 * cosW0;
    const a2 = 1 - alpha / a;

    const w = (2 * Math.PI * freq) / sampleRate;
    const cosW = Math.cos(w);
    const sinW = Math.sin(w);
    const cos2W = Math.cos(2 * w);
    const sin2W = Math.sin(2 * w);

    const reN = b0 + b1 * cosW + b2 * cos2W;
    const imN = -(b1 * sinW + b2 * sin2W);
    const reD = a0 + a1 * cosW + a2 * cos2W;
    const imD = -(a1 * sinW + a2 * sin2W);

    const magSq = (reN * reN + imN * imN) / (reD * reD + imD * imD);
    return 10 * Math.log10(Math.max(magSq, 1e-12));
}

function readCustomPresets(): CustomPreset[] {
    try {
        const raw = localStorage.getItem(CUSTOM_PRESETS_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter(
            (item): item is CustomPreset =>
                typeof item?.name === 'string' &&
                Array.isArray(item?.gains) &&
                typeof item?.preamp === 'number',
        );
    } catch {
        return [];
    }
}

function writeCustomPresets(presets: CustomPreset[]): void {
    try {
        localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(presets));
    } catch {
        // Ignore storage unavailability
    }
}

const BandFader = memo(({ gain, label, onChangeEnd, onLiveChange }: BandFaderProps) => {
    const trackRef = useRef<HTMLDivElement | null>(null);
    const [dragging, setDragging] = useState(false);
    const latestRef = useRef(gain);
    latestRef.current = gain;

    const valueFromClientY = useCallback((clientY: number) => {
        const el = trackRef.current;
        if (!el) return latestRef.current;
        const rect = el.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
        return clampGain(EQ_MAX - ratio * (EQ_MAX - EQ_MIN));
    }, []);

    const handlePointerDown = useCallback(
        (e: ReactPointerEvent<HTMLDivElement>) => {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging(true);
            const next = valueFromClientY(e.clientY);
            latestRef.current = next;
            onLiveChange(next);
        },
        [onLiveChange, valueFromClientY],
    );

    const handlePointerMove = useCallback(
        (e: ReactPointerEvent<HTMLDivElement>) => {
            if (!dragging) return;
            const next = valueFromClientY(e.clientY);
            if (next !== latestRef.current) {
                latestRef.current = next;
                onLiveChange(next);
            }
        },
        [dragging, onLiveChange, valueFromClientY],
    );

    const handlePointerUp = useCallback(
        (e: ReactPointerEvent<HTMLDivElement>) => {
            if (!dragging) return;
            e.currentTarget.releasePointerCapture(e.pointerId);
            setDragging(false);
            onChangeEnd(latestRef.current);
        },
        [dragging, onChangeEnd],
    );

    const handleKeyDown = useCallback(
        (e: KeyboardEvent<HTMLDivElement>) => {
            const step = e.shiftKey ? 2 : EQ_STEP;
            let next: null | number = null;
            if (e.key === 'ArrowUp' || e.key === 'ArrowRight') next = clampGain(gain + step);
            else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') next = clampGain(gain - step);
            else if (e.key === 'Home') next = EQ_MAX;
            else if (e.key === 'End') next = EQ_MIN;
            else if (e.key === '0' || e.key === 'Backspace') next = 0;

            if (next !== null) {
                e.preventDefault();
                latestRef.current = next;
                onChangeEnd(next);
            }
        },
        [gain, onChangeEnd],
    );

    const handleDoubleClick = useCallback(() => {
        latestRef.current = 0;
        onChangeEnd(0);
    }, [onChangeEnd]);

    const pct = ((gain - EQ_MIN) / (EQ_MAX - EQ_MIN)) * 100;
    const fillBottom = Math.min(pct, 50);
    const fillHeight = Math.abs(pct - 50);

    return (
        <div className={styles.bandCol}>
            <span className={clsx(styles.bandDb, gain !== 0 && styles.bandDbActive)}>
                {formatDb(gain)}
            </span>
            <div
                aria-label={`${label} Hz gain`}
                aria-valuemax={EQ_MAX}
                aria-valuemin={EQ_MIN}
                aria-valuenow={gain}
                aria-valuetext={`${formatDb(gain)} dB`}
                className={styles.faderHit}
                onDoubleClick={handleDoubleClick}
                onKeyDown={handleKeyDown}
                onPointerCancel={handlePointerUp}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                role="slider"
                tabIndex={0}
            >
                <div className={styles.faderTrack} ref={trackRef}>
                    <div className={styles.faderZero} />
                    {fillHeight > 0 && (
                        <div
                            className={styles.faderFill}
                            style={{ bottom: `${fillBottom}%`, height: `${fillHeight}%` }}
                        />
                    )}
                    <div
                        className={clsx(styles.faderThumb, dragging && styles.faderThumbActive)}
                        style={{ bottom: `${pct}%` }}
                    />
                </div>
            </div>
            <span className={styles.bandFreq}>{label}</span>
        </div>
    );
});

BandFader.displayName = 'BandFader';

interface ResponseCurveProps {
    bands: Array<{ freq: number; gain: number }>;
    enabled: boolean;
    onBandChangeEnd: (index: number, gain: number) => void;
    onBandLiveChange: (index: number, gain: number) => void;
    preamp: number;
    sampleRate: number;
}

const ResponseCurve = memo(
    ({
        bands,
        enabled,
        onBandChangeEnd,
        onBandLiveChange,
        preamp,
        sampleRate,
    }: ResponseCurveProps) => {
        const gradientId = useId();
        const svgRef = useRef<null | SVGSVGElement>(null);
        const [activeNode, setActiveNode] = useState<null | number>(null);
        const latestGainRef = useRef(0);

        const { areaPath, preampPath, strokePath } = useMemo(() => {
            const pts: Array<[number, number]> = [];
            const prePts: Array<[number, number]> = [];
            for (let i = 0; i <= CURVE_SAMPLES; i++) {
                const t = i / CURVE_SAMPLES;
                const freq = MIN_FREQ * Math.pow(MAX_FREQ / MIN_FREQ, t);
                let totalDb = 0;
                for (const band of bands) {
                    totalDb += peakingDbAtFreq(freq, band.freq, band.gain, EQ_Q, sampleRate);
                }
                const x = freqToX(freq);
                pts.push([x, dbToY(totalDb)]);
                prePts.push([x, dbToY(totalDb + preamp)]);
            }

            const line = pts
                .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
                .join(' ');
            const preLine = prePts
                .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
                .join(' ');
            const zeroY = dbToY(0).toFixed(1);
            const area = `${line} L${freqToX(MAX_FREQ).toFixed(1)},${zeroY} L${freqToX(MIN_FREQ).toFixed(1)},${zeroY} Z`;
            return { areaPath: area, preampPath: preLine, strokePath: line };
        }, [bands, preamp, sampleRate]);

        const gainFromEvent = useCallback((e: ReactPointerEvent<SVGCircleElement>) => {
            const svg = svgRef.current;
            if (!svg) return latestGainRef.current;
            const rect = svg.getBoundingClientRect();
            const svgY = ((e.clientY - rect.top) / rect.height) * SVG_H;
            const norm = Math.max(0, Math.min(1, (svgY - PAD_T) / PLOT_H));
            return clampGain(EQ_MAX - norm * (EQ_MAX - EQ_MIN));
        }, []);

        return (
            <div className={styles.graphCard}>
                <svg
                    aria-label="Equalizer frequency response curve"
                    className={clsx(styles.graphSvg, !enabled && styles.graphSvgDisabled)}
                    ref={svgRef}
                    viewBox={`0 0 ${SVG_W} ${SVG_H}`}
                >
                    <defs>
                        <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
                            <stop
                                offset="0%"
                                stopColor="var(--theme-colors-primary, #ff2957)"
                                stopOpacity="0.34"
                            />
                            <stop
                                offset="100%"
                                stopColor="var(--theme-colors-primary, #ff2957)"
                                stopOpacity="0.03"
                            />
                        </linearGradient>
                    </defs>

                    {GRID_DBS.map((db) => {
                        const y = dbToY(db);
                        return (
                            <g key={db}>
                                <line
                                    className={
                                        db === 0 ? styles.graphZeroLine : styles.graphGridLine
                                    }
                                    x1={PAD_L}
                                    x2={SVG_W - PAD_R}
                                    y1={y}
                                    y2={y}
                                />
                                <text
                                    className={styles.graphLabel}
                                    dominantBaseline="middle"
                                    textAnchor="end"
                                    x={PAD_L - 6}
                                    y={y}
                                >
                                    {db > 0 ? `+${db}` : db}
                                </text>
                            </g>
                        );
                    })}

                    {GRID_FREQS.map(({ freq, label }) => {
                        const x = freqToX(freq);
                        return (
                            <g key={freq}>
                                <line
                                    className={styles.graphGridLine}
                                    x1={x}
                                    x2={x}
                                    y1={PAD_T}
                                    y2={SVG_H - PAD_B}
                                />
                                <text
                                    className={styles.graphLabel}
                                    textAnchor="middle"
                                    x={x}
                                    y={SVG_H - 6}
                                >
                                    {label}
                                </text>
                            </g>
                        );
                    })}

                    <path d={areaPath} fill={`url(#${gradientId})`} />
                    {preamp !== 0 && <path className={styles.graphCurvePreamp} d={preampPath} />}
                    <path className={styles.graphCurveStroke} d={strokePath} />

                    {bands.map((band, i) => (
                        <circle
                            className={clsx(
                                styles.graphNode,
                                activeNode === i && styles.graphNodeActive,
                            )}
                            cx={freqToX(band.freq)}
                            cy={dbToY(band.gain)}
                            key={band.freq}
                            onDoubleClick={() => onBandChangeEnd(i, 0)}
                            onPointerCancel={(e) => {
                                if (activeNode !== i) return;
                                e.currentTarget.releasePointerCapture(e.pointerId);
                                setActiveNode(null);
                                onBandChangeEnd(i, latestGainRef.current);
                            }}
                            onPointerDown={(e) => {
                                e.preventDefault();
                                e.currentTarget.setPointerCapture(e.pointerId);
                                setActiveNode(i);
                                const next = gainFromEvent(e);
                                latestGainRef.current = next;
                                onBandLiveChange(i, next);
                            }}
                            onPointerMove={(e) => {
                                if (activeNode !== i) return;
                                const next = gainFromEvent(e);
                                if (next !== latestGainRef.current) {
                                    latestGainRef.current = next;
                                    onBandLiveChange(i, next);
                                }
                            }}
                            onPointerUp={(e) => {
                                if (activeNode !== i) return;
                                e.currentTarget.releasePointerCapture(e.pointerId);
                                setActiveNode(null);
                                onBandChangeEnd(i, latestGainRef.current);
                            }}
                            r={activeNode === i ? 6 : 4.5}
                        />
                    ))}
                </svg>
            </div>
        );
    },
);

ResponseCurve.displayName = 'ResponseCurve';

export const EqualizerModal = () => {
    const settings = usePlaybackSettings();
    const { setSettings } = useSettingsStoreActions();
    const webAudioContext = useContext(WebAudioContext);
    const webAudioRef = useRef(webAudioContext);
    webAudioRef.current = webAudioContext;

    const [draftEq, setDraftEq] = useState<EqSettingsType>(settings.equalizer);
    const [customPresets, setCustomPresets] = useState<CustomPreset[]>(() => readCustomPresets());
    const [savingPreset, setSavingPreset] = useState(false);
    const [presetNameDraft, setPresetNameDraft] = useState('');

    useEffect(() => {
        setDraftEq(settings.equalizer);
    }, [settings.equalizer]);

    const applyFilters = useCallback(
        (eq: EqSettingsType) => {
            if (settings.type === PlayerType.LOCAL) {
                const filterStr = buildMpvAudioFilters(eq, DISABLED_COMPRESSOR);
                mpvPlayer?.setProperties({ af: filterStr });
                return;
            }

            const webAudio = webAudioRef.current.webAudio;
            const dsp = webAudio?.dsp;
            const ctx = webAudio?.context;
            if (!dsp || !ctx) return;

            const now = ctx.currentTime;
            const preampTarget = eq.enabled ? Math.pow(10, eq.preamp / 20) : 1;
            dsp.preampGain.gain.setTargetAtTime(preampTarget, now, SMOOTH_TC_SEC);

            dsp.eqFilters.forEach((filter, i) => {
                const band = eq.bands[i];
                if (band) {
                    filter.gain.setTargetAtTime(eq.enabled ? band.gain : 0, now, SMOOTH_TC_SEC);
                }
            });

            dsp.compressor.threshold.setTargetAtTime(0, now, SMOOTH_TC_SEC);
            dsp.compressor.ratio.setTargetAtTime(1, now, SMOOTH_TC_SEC);
            dsp.compressor.attack.setTargetAtTime(0, now, SMOOTH_TC_SEC);
            dsp.compressor.release.setTargetAtTime(0.25, now, SMOOTH_TC_SEC);
            dsp.compressor.knee.setTargetAtTime(0, now, SMOOTH_TC_SEC);
        },
        [settings.type],
    );

    useEffect(() => {
        applyFilters(settings.equalizer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [settings.type]);

    const commitEq = useCallback(
        (next: EqSettingsType) => {
            setDraftEq(next);
            setSettings({ playback: { equalizer: next } });
            applyFilters(next);
        },
        [applyFilters, setSettings],
    );

    const handleToggleEnabled = useCallback(() => {
        commitEq({ ...draftEq, enabled: !draftEq.enabled });
    }, [commitEq, draftEq]);

    const handleBandLiveChange = useCallback(
        (index: number, gain: number) => {
            setDraftEq((prev) => {
                const bands = prev.bands.map((b, i) => (i === index ? { ...b, gain } : b));
                const next = { ...prev, bands };
                applyFilters(next);
                return next;
            });
        },
        [applyFilters],
    );

    const handleBandChangeEnd = useCallback(
        (index: number, gain: number) => {
            const bands = draftEq.bands.map((b, i) => (i === index ? { ...b, gain } : b));
            commitEq({ ...draftEq, bands });
        },
        [commitEq, draftEq],
    );

    const handlePreampLive = useCallback(
        (preamp: number) => {
            setDraftEq((prev) => {
                const next = { ...prev, preamp };
                applyFilters(next);
                return next;
            });
        },
        [applyFilters],
    );

    const handlePreampEnd = useCallback(
        (preamp: number) => {
            commitEq({ ...draftEq, preamp });
        },
        [commitEq, draftEq],
    );

    const handleApplyPreset = useCallback(
        (gains: number[], preamp = 0) => {
            const bands = draftEq.bands.map((b, i) => ({ ...b, gain: gains[i] ?? 0 }));
            commitEq({ ...draftEq, bands, enabled: true, preamp });
        },
        [commitEq, draftEq],
    );

    const handleReset = useCallback(() => {
        const bands = draftEq.bands.map((b) => ({ ...b, gain: 0 }));
        commitEq({ ...draftEq, bands, preamp: 0 });
    }, [commitEq, draftEq]);

    const maxPositiveBoost = useMemo(
        () => Math.max(0, ...draftEq.bands.map((b) => b.gain)),
        [draftEq.bands],
    );
    const estimatedPeakDb = maxPositiveBoost + draftEq.preamp;
    const isClippingRisk = draftEq.enabled && estimatedPeakDb > 0.5;
    const autoPreampValue = -Math.min(12, Math.ceil(maxPositiveBoost / EQ_STEP) * EQ_STEP);

    const handleAutoPreamp = useCallback(() => {
        commitEq({ ...draftEq, preamp: autoPreampValue });
    }, [autoPreampValue, commitEq, draftEq]);

    const handleSaveCustomPreset = useCallback(
        (e: FormEvent) => {
            e.preventDefault();
            const name = presetNameDraft.trim();
            if (!name) return;
            const nextPreset: CustomPreset = {
                gains: draftEq.bands.map((b) => b.gain),
                name,
                preamp: draftEq.preamp,
            };
            const updated = [...customPresets.filter((p) => p.name !== name), nextPreset];
            setCustomPresets(updated);
            writeCustomPresets(updated);
            setPresetNameDraft('');
            setSavingPreset(false);
        },
        [customPresets, draftEq.bands, draftEq.preamp, presetNameDraft],
    );

    const handleDeleteCustomPreset = useCallback(
        (name: string) => {
            const updated = customPresets.filter((p) => p.name !== name);
            setCustomPresets(updated);
            writeCustomPresets(updated);
        },
        [customPresets],
    );

    const activePresetName = useMemo(() => {
        const customMatch = customPresets.find(
            (p) =>
                p.preamp === draftEq.preamp &&
                draftEq.bands.every((b, i) => b.gain === (p.gains[i] ?? 0)),
        );
        if (customMatch) return `custom:${customMatch.name}`;
        if (draftEq.preamp !== 0) return null;
        const builtinMatch = Object.entries(BUILTIN_PRESETS).find(([, gains]) =>
            draftEq.bands.every((b, i) => b.gain === (gains[i] ?? 0)),
        );
        return builtinMatch ? `builtin:${builtinMatch[0]}` : null;
    }, [customPresets, draftEq.bands, draftEq.preamp]);

    const sampleRate = webAudioContext.webAudio?.context?.sampleRate || 48000;
    const engineLabel = settings.type === PlayerType.LOCAL ? 'MPV' : 'Web Audio';

    return (
        <div className={styles.root}>
            <div className={styles.header}>
                <div className={styles.headerLeft}>
                    <div className={styles.iconBadge}>
                        <LuSlidersVertical size={18} />
                    </div>
                    <div className={styles.titleBlock}>
                        <div className={styles.titleRow}>
                            <h2 className={styles.title}>Equalizer</h2>
                            <span className={styles.engineBadge}>{engineLabel}</span>
                        </div>
                        <p className={styles.subtitle}>
                            12-band parametric EQ - double-click any slider to reset it to 0 dB
                        </p>
                    </div>
                </div>
                <div className={styles.headerActions}>
                    <button
                        aria-pressed={draftEq.enabled}
                        className={clsx(styles.powerBtn, draftEq.enabled && styles.powerBtnOn)}
                        onClick={handleToggleEnabled}
                        type="button"
                    >
                        <span className={styles.powerDot} />
                        <span>{draftEq.enabled ? 'On' : 'Off'}</span>
                    </button>
                    <button
                        aria-label="Close equalizer"
                        className={styles.closeBtn}
                        onClick={() => closeModal(EQUALIZER_MODAL_ID)}
                        type="button"
                    >
                        <LuX size={16} />
                    </button>
                </div>
            </div>

            <ResponseCurve
                bands={draftEq.bands}
                enabled={draftEq.enabled}
                onBandChangeEnd={handleBandChangeEnd}
                onBandLiveChange={handleBandLiveChange}
                preamp={draftEq.preamp}
                sampleRate={sampleRate}
            />

            <div className={clsx(styles.fadersCard, !draftEq.enabled && styles.fadersCardDisabled)}>
                <div className={styles.fadersGrid}>
                    {draftEq.bands.map((band, i) => (
                        <BandFader
                            gain={band.gain}
                            key={band.freq}
                            label={BAND_LABELS[i] ?? String(band.freq)}
                            onChangeEnd={(v) => handleBandChangeEnd(i, v)}
                            onLiveChange={(v) => handleBandLiveChange(i, v)}
                        />
                    ))}
                </div>
            </div>

            <div className={styles.controlsBar}>
                <div className={styles.preampGroup}>
                    <span className={styles.preampLabel}>Preamp</span>
                    <Slider
                        className={styles.preampSlider}
                        label={(v) => `${formatDb(v)} dB`}
                        max={EQ_MAX}
                        min={EQ_MIN}
                        onChange={handlePreampLive}
                        onChangeEnd={handlePreampEnd}
                        step={EQ_STEP}
                        value={draftEq.preamp}
                    />
                    <span className={styles.preampValue}>{formatDb(draftEq.preamp)} dB</span>
                    {isClippingRisk && (
                        <span className={styles.peakPill}>
                            Peak +{estimatedPeakDb.toFixed(1)} dB
                        </span>
                    )}
                </div>
                <div className={styles.barActions}>
                    {isClippingRisk && (
                        <button
                            className={styles.ghostBtn}
                            onClick={handleAutoPreamp}
                            title="Lower preamp automatically to avoid clipping"
                            type="button"
                        >
                            Auto headroom ({formatDb(autoPreampValue)} dB)
                        </button>
                    )}
                    <button className={styles.ghostBtn} onClick={handleReset} type="button">
                        <LuRotateCcw size={13} />
                        <span>Flat</span>
                    </button>
                </div>
            </div>

            <div className={styles.presetsSection}>
                <div className={styles.presetsHeader}>
                    <span className={styles.presetsTitle}>Presets</span>
                    {savingPreset ? (
                        <form className={styles.saveForm} onSubmit={handleSaveCustomPreset}>
                            <input
                                autoFocus
                                className={styles.saveInput}
                                maxLength={24}
                                onChange={(e) => setPresetNameDraft(e.currentTarget.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Escape') {
                                        setSavingPreset(false);
                                        setPresetNameDraft('');
                                    }
                                }}
                                placeholder="Preset name"
                                type="text"
                                value={presetNameDraft}
                            />
                            <button className={styles.ghostBtn} type="submit">
                                Save
                            </button>
                        </form>
                    ) : (
                        <button
                            className={styles.ghostBtn}
                            onClick={() => setSavingPreset(true)}
                            type="button"
                        >
                            <LuPlus size={13} />
                            <span>Save preset</span>
                        </button>
                    )}
                </div>
                <div className={styles.presetsGrid}>
                    {customPresets.map((preset) => (
                        <div
                            className={clsx(
                                styles.presetChip,
                                activePresetName === `custom:${preset.name}` &&
                                    styles.presetChipActive,
                            )}
                            key={`custom-${preset.name}`}
                            onClick={() => handleApplyPreset(preset.gains, preset.preamp)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    handleApplyPreset(preset.gains, preset.preamp);
                                }
                            }}
                            role="button"
                            tabIndex={0}
                        >
                            <span>{preset.name}</span>
                            <button
                                aria-label={`Delete ${preset.name}`}
                                className={styles.presetDelete}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteCustomPreset(preset.name);
                                }}
                                type="button"
                            >
                                <LuX size={11} />
                            </button>
                        </div>
                    ))}
                    {Object.entries(BUILTIN_PRESETS).map(([name, gains]) => (
                        <button
                            className={clsx(
                                styles.presetChip,
                                activePresetName === `builtin:${name}` && styles.presetChipActive,
                            )}
                            key={name}
                            onClick={() => handleApplyPreset(gains, 0)}
                            type="button"
                        >
                            {name}
                        </button>
                    ))}
                </div>
            </div>
        </div>
    );
};

export function openEqualizerModal(): void {
    openModal({
        centered: true,
        children: <EqualizerModal />,
        modalId: EQUALIZER_MODAL_ID,
        overlayProps: {
            backgroundOpacity: 0.65,
            blur: (useSettingsStore.getState().general.visualEffects ?? true) ? 6 : 0,
        },
        size: 'min(760px, calc(100vw - 32px))',
        styles: {
            body: {
                padding: 0,
            },
            content: {
                border: '1px solid color-mix(in srgb, var(--theme-colors-foreground) 12%, transparent)',
                borderRadius: '22px',
                boxShadow: '0 28px 72px rgb(0 0 0 / 58%)',
                overflow: 'hidden',
            },
            header: {
                display: 'none',
            },
        },
        transitionProps: {
            transition: 'pop',
        },
        withCloseButton: false,
    });
}
