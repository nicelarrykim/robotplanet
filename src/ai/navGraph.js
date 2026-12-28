import { segmentIntersectsAABB, pointHitsWall } from '../combatSystem.js';

/**
 * Swept-corridor visibility check: tests segment (x1,z1)->(x2,z2) against
 * wall cells inflated by `clearance` (Minkowski padding for robot radius).
 */
export function hasWalkableLine(x1, z1, x2, z2, walls, stage, clearance = 0) {
    const cellHalf = (stage.wallCellSize || stage.cellSize) * 0.485 + clearance;
    for (const wall of walls) {
        for (const c of wall.cells) {
            if (segmentIntersectsAABB(
                x1, z1, x2, z2,
                c.x - cellHalf, c.x + cellHalf,
                c.z - cellHalf, c.z + cellHalf
            )) {
                return false;
            }
        }
    }
    return true;
}

/**
 * Builds a Visibility Corner Graph from the generated walls once per layout:
 *   1. Detects every convex 90-degree outer wall vertex (2x2 occupancy === 1)
 *   2. Offsets corner waypoints diagonally outward past robot clearance
 *   3. Connects mutually unobstructed corner nodes for fast detour pathing
 */
export function buildWallNavGraph(walls, stage, clearance) {
    const s = stage.cellSize;
    const step = stage.wallCellSize || s;
    const wallCells = new Set();
    const cellKey = (gx, gz) => `${gx},${gz}`;

    for (const wall of walls) {
        for (const c of wall.cells) {
            wallCells.add(cellKey(c.gx, c.gz));
        }
    }

    const offset = clearance + s * 0.34;
    const stageMargin = clearance + s * 0.35;
    const seenVertices = new Set();
    const nodes = [];

    for (const wall of walls) {
        for (const c of wall.cells) {
            for (let sx = 0; sx <= 1; sx++) {
                for (let sz = 0; sz <= 1; sz++) {
                    const vx = c.gx + sx;
                    const vz = c.gz + sz;
                    const vKey = cellKey(vx, vz);
                    if (seenVertices.has(vKey)) continue;
                    seenVertices.add(vKey);

                    const tl = wallCells.has(cellKey(vx - 1, vz - 1)) ? 1 : 0;
                    const tr = wallCells.has(cellKey(vx, vz - 1)) ? 1 : 0;
                    const bl = wallCells.has(cellKey(vx - 1, vz)) ? 1 : 0;
                    const br = wallCells.has(cellKey(vx, vz)) ? 1 : 0;

                    if (tl + tr + bl + br !== 1) continue;

                    // Push diagonally outward from the single occupied corner cell
                    const dirX = (tl || bl) ? 1 : -1;
                    const dirZ = (tl || tr) ? 1 : -1;

                    const cornerWorldX = -stage.halfW + vx * step;
                    const cornerWorldZ = -stage.halfD + vz * step;
                    const wx = cornerWorldX + dirX * offset;
                    const wz = cornerWorldZ + dirZ * offset;

                    if (
                        Math.abs(wx) > stage.halfW - stageMargin ||
                        Math.abs(wz) > stage.halfD - stageMargin
                    ) {
                        continue;
                    }
                    if (pointHitsWall(wx, wz, walls, stage, clearance * 0.9)) {
                        continue;
                    }

                    nodes.push({ id: nodes.length, x: wx, z: wz });
                }
            }
        }
    }

    const adj = Array.from({ length: nodes.length }, () => []);
    for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
            const a = nodes[i];
            const b = nodes[j];
            if (hasWalkableLine(a.x, a.z, b.x, b.z, walls, stage, clearance * 0.85)) {
                const dist = Math.hypot(b.x - a.x, b.z - a.z);
                adj[i].push({ to: j, cost: dist });
                adj[j].push({ to: i, cost: dist });
            }
        }
    }

    return {
        nodes,
        adj,
        walls,
        stage,
        clearance
    };
}

function collectVisibleNodes(graph, px, pz, strictClearance) {
    const { nodes, walls, stage } = graph;
    const out = [];
    for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (hasWalkableLine(px, pz, n.x, n.z, walls, stage, strictClearance)) {
            out.push({ id: i, cost: Math.hypot(n.x - px, n.z - pz) });
        }
    }
    if (out.length > 0) return out;

    // Fallback when unit/anchor is pressed right against a wall surface
    for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (hasWalkableLine(px, pz, n.x, n.z, walls, stage, strictClearance * 0.25)) {
            out.push({ id: i, cost: Math.hypot(n.x - px, n.z - pz) });
        }
    }
    if (out.length > 0) return out;

    // Last-resort unpadded LOS
    for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (hasWalkableLine(px, pz, n.x, n.z, walls, stage, 0)) {
            out.push({ id: i, cost: Math.hypot(n.x - px, n.z - pz) });
        }
    }
    return out;
}

/**
 * Finds the shortest corner-node detour path from (fromX, fromZ) to (toX, toZ).
 * Returns null if the direct corridor is unobstructed, or { nextPoint, waypoints } otherwise.
 */
export function findDetourPath(graph, fromX, fromZ, toX, toZ) {
    if (!graph || graph.nodes.length === 0) return null;

    const { nodes, adj, walls, stage, clearance } = graph;
    if (hasWalkableLine(fromX, fromZ, toX, toZ, walls, stage, clearance * 0.85)) {
        return null;
    }

    const startEdges = collectVisibleNodes(graph, fromX, fromZ, clearance * 0.8);
    const goalEdges = collectVisibleNodes(graph, toX, toZ, clearance * 0.8);
    if (startEdges.length === 0 || goalEdges.length === 0) {
        return null;
    }

    const goalCostMap = new Map();
    for (const ge of goalEdges) {
        goalCostMap.set(ge.id, ge.cost);
    }

    const nCount = nodes.length;
    const dist = new Float64Array(nCount);
    const prev = new Int32Array(nCount);
    const visited = new Uint8Array(nCount);
    dist.fill(Infinity);
    prev.fill(-1);

    for (const se of startEdges) {
        if (se.cost < dist[se.id]) {
            dist[se.id] = se.cost;
        }
    }

    let bestGoalNode = -1;
    let bestTotalCost = Infinity;

    for (let iter = 0; iter < nCount; iter++) {
        let u = -1;
        let minD = Infinity;
        for (let i = 0; i < nCount; i++) {
            if (!visited[i] && dist[i] < minD) {
                minD = dist[i];
                u = i;
            }
        }
        if (u === -1 || minD >= bestTotalCost) break;
        visited[u] = 1;

        const gCost = goalCostMap.get(u);
        if (gCost !== undefined && minD + gCost < bestTotalCost) {
            bestTotalCost = minD + gCost;
            bestGoalNode = u;
        }

        for (const edge of adj[u]) {
            if (visited[edge.to]) continue;
            const nd = minD + edge.cost;
            if (nd < dist[edge.to]) {
                dist[edge.to] = nd;
                prev[edge.to] = u;
            }
        }
    }

    if (bestGoalNode === -1) return null;

    const waypoints = [];
    let cur = bestGoalNode;
    while (cur !== -1) {
        waypoints.push({ x: nodes[cur].x, z: nodes[cur].z });
        cur = prev[cur];
    }
    waypoints.reverse();

    // Skip waypoint 0 if we've already practically reached it and waypoint 1 is directly clear
    if (
        waypoints.length > 1 &&
        Math.hypot(waypoints[0].x - fromX, waypoints[0].z - fromZ) < stage.cellSize * 0.45 &&
        hasWalkableLine(fromX, fromZ, waypoints[1].x, waypoints[1].z, walls, stage, clearance * 0.8)
    ) {
        waypoints.shift();
    }

    return {
        nextPoint: waypoints[0],
        waypoints
    };
}
