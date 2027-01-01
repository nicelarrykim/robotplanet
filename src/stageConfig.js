/**
 * Stage geometry, natural shoreline, organic center path, and wall shape definitions.
 * World coordinates:
 *   x in [-width / 2, +width / 2]   (left to right)
 *   z in [-depth / 2, +depth / 2]   (top sand -> bottom ocean)
 */

function computeStageMetrics(viewportAspect) {
    const clampedAspect = Math.max(1.15, Math.min(2.15, viewportAspect || 1920 / 1200));
    const depth = 24;
    const width = Math.round(depth * clampedAspect * 10) / 10;

    // Center path width is 1/20 of stage width
    const pathWidth = width / 20;

    // Grid cell size scaled cleanly across aspect ratios; wallCellSize packs 2x-longer walls with wide gaps
    const cellSize = width / 30;
    const wallCellSize = cellSize * 0.48;
    const wallHeight = cellSize * 1.15;

    return {
        width,
        depth,
        halfW: width * 0.5,
        halfD: depth * 0.5,
        pathWidth,
        pathHalfW: pathWidth * 0.5,
        cellSize,
        wallCellSize,
        wallHeight,
        oceanRatio: 0.20, // Bottom 1/5 of stage height
        surroundScaleX: 1.55,
        surroundScaleZ: 1.65
    };
}

export function createStageConfig(viewportAspect = 1920 / 1200) {
    return computeStageMetrics(viewportAspect);
}

export function updateStageConfig(stage, viewportAspect) {
    return Object.assign(stage, computeStageMetrics(viewportAspect));
}

/**
 * Normalized V (0 = top edge, 1 = bottom edge) of the natural shoreline
 * for normalized U (0 = left edge, 1 = right edge).
 * Averages to 0.80 so the ocean occupies ~1/5 of stage height at the bottom.
 */
export function getShoreV(u) {
    return (
        0.80 +
        0.020 * Math.sin(u * Math.PI * 2.0 + 0.45) +
        0.010 * Math.sin(u * Math.PI * 5.0 - 0.80) +
        0.004 * Math.cos(u * Math.PI * 9.0 + 1.35)
    );
}

/**
 * World Z coordinate of the shoreline for world X.
 */
export function getShoreZ(x, stage) {
    const u = x / stage.width + 0.5;
    return (getShoreV(u) - 0.5) * stage.depth;
}

/**
 * Normalized U center of the vertical road for normalized V in [0, 1].
 * Gently meanders around 0.5 for a natural hand-crafted look.
 */
export function getPathCenterU(v) {
    return (
        0.5 +
        0.007 * Math.sin(v * Math.PI * 2.4 + 0.35) +
        0.0035 * Math.sin(v * Math.PI * 6.2 - 0.6)
    );
}

/**
 * Normalized U half-width of the vertical road at normalized V.
 * Averages to (1 / 20) / 2 = 0.025 (total width = 1/20 of stage width).
 */
export function getPathHalfWidthU(v) {
    return 0.025 * (
        1.0 +
        0.13 * Math.sin(v * Math.PI * 8.5 + 1.1) +
        0.07 * Math.cos(v * Math.PI * 16.0 - 0.4)
    );
}

function makeLine(len) {
    return Array.from({ length: len }, (_, i) => [i, 0]);
}

function makeBend1(legA, legB) {
    const cells = [];
    for (let i = 0; i < legA; i++) cells.push([i, 0]);
    for (let i = 1; i <= legB; i++) cells.push([legA - 1, i]);
    return cells;
}

function makeZBend(legA, legB, legC) {
    const cells = [];
    for (let i = 0; i < legA; i++) cells.push([i, 0]);
    for (let i = 1; i <= legB; i++) cells.push([legA - 1, i]);
    for (let i = 1; i <= legC; i++) cells.push([legA - 1 + i, legB]);
    return cells;
}

function makeUBend(widthSegs, sideSegs) {
    const cells = [];
    for (let i = 0; i < sideSegs; i++) cells.push([0, i]);
    for (let i = 0; i < widthSegs; i++) cells.push([i, sideSegs]);
    for (let i = 0; i < sideSegs; i++) cells.push([widthSegs - 1, sideSegs - 1 - i]);
    return cells;
}

/**
 * Modular grid templates (wallCellSize = 0.48 * cellSize) at ~2/3 length:
 *   - straight : 1자벽 (10..13 subcells)
 *   - bend1    : 한번 꺽인벽 (L / ㄱ shape)
 *   - bend2    : 두번 꺽인벽 (Z / ㄹ / ㄷ shape)
 */
export const WALL_TEMPLATES = {
    straight: [
        makeLine(10),
        makeLine(11),
        makeLine(13)
    ],
    bend1: [
        makeBend1(7, 5),
        makeBend1(8, 5),
        makeBend1(6, 5)
    ],
    bend2: [
        makeZBend(5, 3, 4),
        makeZBend(4, 4, 4),
        makeUBend(6, 3)
    ]
};
