import { useId, useMemo, useState } from 'react';

import styles from './monitor-charts.module.css';

import { formatBytes } from '/@/renderer/features/system-monitor/utils/monitor-utils';
import { Group } from '/@/shared/components/group/group';
import { Text } from '/@/shared/components/text/text';

export type DonutSlice = {
    bytes: number;
    color: string;
    id: string;
    label: string;
};

export type HistorySeries = {
    color: string;
    key: string;
    label: string;
    value: (pointIndex: number) => number;
};

interface StorageDonutChartProps {
    onSelectCategory?: (id: string) => void;
    selectedId?: null | string;
    slices: DonutSlice[];
}

export const CHART_PALETTE = [
    '#fa2d48',
    '#3b82f6',
    '#10b981',
    '#f59e0b',
    '#a855f7',
    '#06b6d4',
    '#ec4899',
    '#84cc16',
    '#64748b',
];

export const StorageDonutChart = ({
    onSelectCategory,
    selectedId,
    slices,
}: StorageDonutChartProps) => {
    const [hoveredId, setHoveredId] = useState<null | string>(null);

    const { arcs, totalBytes } = useMemo(() => {
        const nonZero = slices.filter((s) => s.bytes > 0);
        const total = nonZero.reduce((sum, s) => sum + s.bytes, 0);
        const radius = 72;
        const circumference = 2 * Math.PI * radius;

        const { computed } = nonZero.reduce<{
            computed: Array<
                DonutSlice & {
                    circumference: number;
                    dashArray: string;
                    dashOffset: number;
                    percent: number;
                    radius: number;
                }
            >;
            offset: number;
        }>(
            (acc, slice) => {
                const fraction = total > 0 ? slice.bytes / total : 0;
                const dashLength = Math.max(fraction * circumference, 2);
                acc.computed.push({
                    ...slice,
                    circumference,
                    dashArray: `${dashLength} ${circumference}`,
                    dashOffset: -acc.offset,
                    percent: total > 0 ? (slice.bytes / total) * 100 : 0,
                    radius,
                });
                return {
                    computed: acc.computed,
                    offset: acc.offset + fraction * circumference,
                };
            },
            { computed: [], offset: 0 },
        );

        return { arcs: computed, totalBytes: total };
    }, [slices]);

    const activeId = hoveredId ?? selectedId ?? null;
    const activeArc = activeId ? arcs.find((a) => a.id === activeId) : null;

    return (
        <div className={styles.donutWrapper}>
            <div className={styles.donutSvgContainer}>
                <svg height="196" viewBox="0 0 196 196" width="196">
                    <circle
                        cx="98"
                        cy="98"
                        fill="none"
                        r="72"
                        stroke="rgba(255, 255, 255, 0.08)"
                        strokeWidth="22"
                    />
                    <g transform="rotate(-90 98 98)">
                        {arcs.map((arc) => {
                            const isActive = activeId === arc.id;
                            const isDimmed = Boolean(activeId && !isActive);
                            return (
                                <circle
                                    className={styles.donutSegment}
                                    cx="98"
                                    cy="98"
                                    fill="none"
                                    key={arc.id}
                                    onClick={() => onSelectCategory?.(arc.id)}
                                    onMouseEnter={() => setHoveredId(arc.id)}
                                    onMouseLeave={() => setHoveredId(null)}
                                    opacity={isDimmed ? 0.35 : 1}
                                    r={arc.radius}
                                    stroke={arc.color}
                                    strokeDasharray={arc.dashArray}
                                    strokeDashoffset={arc.dashOffset}
                                    strokeWidth={isActive ? 26 : 22}
                                />
                            );
                        })}
                    </g>
                </svg>
                <div className={styles.donutCenter}>
                    <div className={styles.donutCenterValue}>
                        {formatBytes(activeArc ? activeArc.bytes : totalBytes)}
                    </div>
                    <div className={styles.donutCenterLabel}>
                        {activeArc
                            ? `${activeArc.percent.toFixed(1)}% - ${activeArc.label}`
                            : 'Total Tracked'}
                    </div>
                </div>
            </div>

            <div className={styles.donutLegend}>
                {arcs.slice(0, 8).map((arc) => (
                    <button
                        className={styles.donutLegendRow}
                        data-active={activeId === arc.id}
                        key={arc.id}
                        onClick={() => onSelectCategory?.(arc.id)}
                        onMouseEnter={() => setHoveredId(arc.id)}
                        onMouseLeave={() => setHoveredId(null)}
                        type="button"
                    >
                        <span className={styles.donutLegendLeft}>
                            <span
                                className={styles.donutSwatch}
                                style={{ backgroundColor: arc.color }}
                            />
                            <Text lineClamp={1} size="xs">
                                {arc.label}
                            </Text>
                        </span>
                        <Group gap="xs" wrap="nowrap">
                            <Text isMuted size="xs">
                                {arc.percent.toFixed(1)}%
                            </Text>
                            <Text fw={600} size="xs">
                                {formatBytes(arc.bytes)}
                            </Text>
                        </Group>
                    </button>
                ))}
            </div>
        </div>
    );
};

interface PerformanceHistoryChartProps {
    formatValue: (val: number) => string;
    series: HistorySeries[];
    timestamps: number[];
    title: string;
}

export const PerformanceHistoryChart = ({
    formatValue,
    series,
    timestamps,
    title,
}: PerformanceHistoryChartProps) => {
    const gradPrefix = useId().replace(/:/g, '');
    const [hoverIdx, setHoverIdx] = useState<null | number>(null);

    const width = 520;
    const height = 160;
    const padLeft = 56;
    const padRight = 14;
    const padTop = 12;
    const padBottom = 24;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const { maxVal, paths, stepX } = useMemo(() => {
        const count = timestamps.length;
        let max = 1;
        for (const s of series) {
            for (let i = 0; i < count; i++) {
                const v = s.value(i);
                if (v > max) max = v;
            }
        }
        // Add 12% headroom so peak strokes never touch top border
        const paddedMax = max * 1.12;
        const sx = count > 1 ? plotW / (count - 1) : plotW;

        const built = series.map((s) => {
            if (count === 0)
                return { areaD: '', lineD: '', points: [] as { x: number; y: number }[] };
            const pts: { x: number; y: number }[] = [];
            for (let i = 0; i < count; i++) {
                const x = padLeft + (count === 1 ? plotW / 2 : i * sx);
                const ratio = paddedMax > 0 ? Math.max(0, Math.min(1, s.value(i) / paddedMax)) : 0;
                const y = padTop + plotH * (1 - ratio);
                pts.push({ x, y });
            }
            const lineD = pts
                .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
                .join(' ');
            const last = pts[pts.length - 1];
            const first = pts[0];
            const baseY = padTop + plotH;
            const areaD = `${lineD} L ${last.x.toFixed(1)} ${baseY} L ${first.x.toFixed(1)} ${baseY} Z`;
            return { areaD, lineD, points: pts };
        });

        return { maxVal: paddedMax, paths: built, stepX: sx };
    }, [plotH, plotW, series, timestamps.length]);

    const formatClock = (ts: number) => {
        const d = new Date(ts);
        return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    };

    const gridTicks = [0, 0.5, 1];
    const activeIdx =
        hoverIdx !== null && hoverIdx >= 0 && hoverIdx < timestamps.length
            ? hoverIdx
            : timestamps.length - 1;

    return (
        <div className={styles.chartCard}>
            <div className={styles.chartHeader}>
                <Text fw={600} size="sm">
                    {title}
                </Text>
                <Group gap="sm">
                    {series.map((s) => {
                        const val =
                            timestamps.length > 0 && activeIdx >= 0 ? s.value(activeIdx) : 0;
                        return (
                            <Group gap={5} key={s.key} wrap="nowrap">
                                <span
                                    className={styles.donutSwatch}
                                    style={{ backgroundColor: s.color }}
                                />
                                <Text isMuted size="xs">
                                    {s.label}:{' '}
                                    <Text component="span" fw={600} size="xs">
                                        {formatValue(val)}
                                    </Text>
                                </Text>
                            </Group>
                        );
                    })}
                </Group>
            </div>

            {timestamps.length === 0 ? (
                <Text isMuted py="md" size="xs" ta="center">
                    Collecting samples...
                </Text>
            ) : (
                <svg
                    className={styles.chartSvg}
                    onMouseLeave={() => setHoverIdx(null)}
                    onMouseMove={(e) => {
                        if (timestamps.length <= 1) {
                            setHoverIdx(0);
                            return;
                        }
                        const rect = e.currentTarget.getBoundingClientRect();
                        const relX = ((e.clientX - rect.left) / rect.width) * width - padLeft;
                        const clamped = Math.max(0, Math.min(plotW, relX));
                        setHoverIdx(Math.round(clamped / stepX));
                    }}
                    viewBox={`0 0 ${width} ${height}`}
                >
                    <defs>
                        {series.map((s) => (
                            <linearGradient
                                id={`${gradPrefix}-${s.key}`}
                                key={s.key}
                                x1="0"
                                x2="0"
                                y1="0"
                                y2="1"
                            >
                                <stop offset="0%" stopColor={s.color} stopOpacity="0.24" />
                                <stop offset="100%" stopColor={s.color} stopOpacity="0.01" />
                            </linearGradient>
                        ))}
                    </defs>

                    {gridTicks.map((ratio) => {
                        const y = padTop + plotH * (1 - ratio);
                        const tickVal = maxVal * ratio;
                        return (
                            <g key={ratio}>
                                <line
                                    stroke="rgba(255, 255, 255, 0.08)"
                                    strokeDasharray="3 3"
                                    x1={padLeft}
                                    x2={padLeft + plotW}
                                    y1={y}
                                    y2={y}
                                />
                                <text
                                    fill="rgba(255, 255, 255, 0.5)"
                                    fontSize="10"
                                    textAnchor="end"
                                    x={padLeft - 8}
                                    y={y + 3}
                                >
                                    {formatValue(tickVal)}
                                </text>
                            </g>
                        );
                    })}

                    {series.map((s, idx) => {
                        const p = paths[idx];
                        if (!p.lineD) return null;
                        return (
                            <g key={s.key}>
                                <path d={p.areaD} fill={`url(#${gradPrefix}-${s.key})`} />
                                <path
                                    d={p.lineD}
                                    fill="none"
                                    stroke={s.color}
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    strokeWidth="2"
                                />
                            </g>
                        );
                    })}

                    {hoverIdx !== null && activeIdx >= 0 && paths[0]?.points[activeIdx] ? (
                        <line
                            stroke="rgba(255, 255, 255, 0.25)"
                            strokeWidth="1"
                            x1={paths[0].points[activeIdx].x}
                            x2={paths[0].points[activeIdx].x}
                            y1={padTop}
                            y2={padTop + plotH}
                        />
                    ) : null}

                    {timestamps.length > 0 ? (
                        <>
                            <text
                                fill="rgba(255, 255, 255, 0.45)"
                                fontSize="10"
                                textAnchor="start"
                                x={padLeft}
                                y={height - 4}
                            >
                                {formatClock(timestamps[0])}
                            </text>
                            <text
                                fill="rgba(255, 255, 255, 0.45)"
                                fontSize="10"
                                textAnchor="end"
                                x={padLeft + plotW}
                                y={height - 4}
                            >
                                {formatClock(timestamps[timestamps.length - 1])}
                            </text>
                        </>
                    ) : null}
                </svg>
            )}
        </div>
    );
};
