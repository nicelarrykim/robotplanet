import { segmentIntersectsAABB, pointHitsWall } from '../combatSystem.js';

/**
 * Swept-corridor visibility check: tests segment (x1,z1)->(x2,z2) against
 * wall cells inflated by `clearance` (Minkowski padding for robot radius).
 */
export function hasWalkableLine(x1, z1, x2, z2, walls, stage, clearance = 0) {
    const cellHalf = (stage.wallCellSize || stage.cellSize) * 0.485 + clearance;
    for (let w = 0; w < walls.length; w++) {
        const wall = walls[w];
        const b = wall.bounds;
        if (b && !segmentIntersectsAABB(
            x1, z1, x2, z2,
            b.minX - cellHalf, b.maxX + cellHalf,
            b.minZ - cellHalf, b.maxZ + cellHalf
        )) {
            continue;
        }
        const cells = wall.cells;
        for (let i = 0; i < cells.length; i++) {
            const c = cells[i];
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

    const nCount = nodes.length;
    return {
        nodes,
        adj,
        walls,
        stage,
        clearance,
        // Pre-allocated Dijkstra scratch buffers for zero per-call typed array churn
        scratch: {
            dist: new Float64Array(nCount),
            goalCost: new Float64Array(nCount),
            prev: new Int32Array(nCount),
            visited: new Uint8Array(nCount)
        }
    };
}

function fillVisibleCosts(graph, px, pz, strictClearance, targetCosts) {
    const { nodes, walls, stage } = graph;
    targetCosts.fill(Infinity);
    let count = 0;

    for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (hasWalkableLine(px, pz, n.x, n.z, walls, stage, strictClearance)) {
            targetCosts[i] = Math.hypot(n.x - px, n.z - pz);
            count++;
        }
    }
    if (count > 0) return count;

    for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (hasWalkableLine(px, pz, n.x, n.z, walls, stage, strictClearance * 0.25)) {
            targetCosts[i] = Math.hypot(n.x - px, n.z - pz);
            count++;
        }
    }
    if (count > 0) return count;

    for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (hasWalkableLine(px, pz, n.x, n.z, walls, stage, 0)) {
            targetCosts[i] = Math.hypot(n.x - px, n.z - pz);
            count++;
        }
    }
    return count;
}

/**
 * Finds the shortest corner-node detour path from (fromX, fromZ) to (toX, toZ).
 * Returns null if the direct corridor is unobstructed, or { nextPoint, waypoints } otherwise.
 */
export function findDetourPath(graph, fromX, fromZ, toX, toZ) {
    if (!graph || graph.nodes.length === 0) return null;

    const { nodes, adj, walls, stage, clearance, scratch } = graph;
    if (hasWalkableLine(fromX, fromZ, toX, toZ, walls, stage, clearance * 0.85)) {
        return null;
    }

    const { dist, goalCost, prev, visited } = scratch;
    if (fillVisibleCosts(graph, fromX, fromZ, clearance * 0.8, dist) === 0) return null;
    if (fillVisibleCosts(graph, toX, toZ, clearance * 0.8, goalCost) === 0) return null;

    const nCount = nodes.length;
    prev.fill(-1);
    visited.fill(0);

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

        const gCost = goalCost[u];
        if (gCost < Infinity && minD + gCost < bestTotalCost) {
            bestTotalCost = minD + gCost;
            bestGoalNode = u;
        }

        const edges = adj[u];
        for (let e = 0; e < edges.length; e++) {
            const edge = edges[e];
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
