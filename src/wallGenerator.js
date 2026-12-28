import { WALL_TEMPLATES, getShoreZ, getPathCenterU, getPathHalfWidthU } from './stageConfig.js';

function shuffle(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

function rotateAndNormalize(cells, rot, mirrorX) {
    const transformed = cells.map(([x, z]) => {
        const sx = mirrorX ? -x : x;
        let rx = sx;
        let rz = z;
        if (rot === 1) {
            rx = -z;
            rz = sx;
        } else if (rot === 2) {
            rx = -sx;
            rz = -z;
        } else if (rot === 3) {
            rx = z;
            rz = -sx;
        }
        return [rx, rz];
    });

    let minX = Infinity;
    let minZ = Infinity;
    for (const [x, z] of transformed) {
        if (x < minX) minX = x;
        if (z < minZ) minZ = z;
    }
    return transformed.map(([x, z]) => [x - minX, z - minZ]);
}

function keyOf(gx, gz) {
    return `${gx},${gz}`;
}

/**
 * Checks whether placing a wall at (originGx, originGz) stays cleanly inside
 * the designated side's dry sand zone, clear of the center path, clear of
 * the ocean shoreline, and separated by at least 1 grid cell from other walls.
 */
function canPlaceWall(placedCells, occupied, side, stage, gridCols, gridRows, originX, originZ) {
    const s = stage.cellSize;
    const step = stage.wallCellSize || s;
    const minPlayX = -stage.halfW + s * 0.55;
    const maxPlayX = stage.halfW - s * 0.55;
    const minPlayZ = -stage.halfD + s * 0.55;
    const spawnLeftX = -stage.halfW + s * 1.8;
    const spawnRightX = stage.halfW - s * 1.8;
    const spawnClearR = s * 1.9;

    for (const [lx, lz] of placedCells) {
        const gx = originX + lx;
        const gz = originZ + lz;
        if (gx < 1 || gx >= gridCols - 1 || gz < 1 || gz >= gridRows - 1) {
            return false;
        }
        if (occupied[gz * gridCols + gx]) {
            return false;
        }

        const cx = -stage.halfW + (gx + 0.5) * step;
        const cz = -stage.halfD + (gz + 0.5) * step;

        // Keep strictly inside outer stage margins
        if (cx - step * 0.5 < minPlayX || cx + step * 0.5 > maxPlayX || cz - step * 0.5 < minPlayZ) {
            return false;
        }

        // Keep strictly above the natural curved shoreline (dry sand only)
        const shoreZ = getShoreZ(cx, stage);
        if (cz + step * 0.5 > shoreZ - s * 0.85) {
            return false;
        }

        // Keep player (right) and enemy (left) spawn zones clear
        if (Math.hypot(cx - spawnRightX, cz) < spawnClearR || Math.hypot(cx - spawnLeftX, cz) < spawnClearR) {
            return false;
        }

        // Keep strictly on left or right side of the organic center path
        const vNorm = cz / stage.depth + 0.5;
        const pathCenterX = (getPathCenterU(vNorm) - 0.5) * stage.width;
        const pathHalfWorld = getPathHalfWidthU(vNorm) * stage.width;
        const clearance = pathHalfWorld + s * 0.72;

        if (side === 'left' && cx + step * 0.5 > pathCenterX - clearance) {
            return false;
        }
        if (side === 'right' && cx - step * 0.5 < pathCenterX + clearance) {
            return false;
        }
    }

    return true;
}

/**
 * Generates 5 walls on the left of the center path and 5 walls on the right,
 * guaranteeing that straight (1자), 1-bend (한번 꺽인), and 2-bend (두번 꺽인)
 * wall archetypes all appear on both sides.
 */
export function generateWallLayouts(stage) {
    const s = stage.cellSize;
    const step = stage.wallCellSize || s;
    const gridCols = Math.round(stage.width / step);
    const gridRows = Math.floor((stage.depth * (1 - stage.oceanRatio)) / step);

    const buildSidePlan = () => {
        // Guarantee all 3 archetypes (straight, bend1, bend2) appear on each side without overpacking 3+ bend2s
        const extras = ['straight', 'bend1'];
        const plan = [
            'bend2',
            'bend1',
            'straight',
            extras[Math.floor(Math.random() * extras.length)],
            Math.random() < 0.35 ? 'bend2' : extras[Math.floor(Math.random() * extras.length)]
        ];
        const weight = { bend2: 3, bend1: 2, straight: 1 };
        return shuffle(plan).sort((a, b) => weight[b] - weight[a]);
    };

    for (let attempt = 0; attempt < 60; attempt++) {
        const padCells = attempt < 45 ? 3 : 2;
        const occupied = new Uint8Array(gridCols * gridRows);
        const walls = [];
        let failed = false;

        for (const side of ['left', 'right']) {
            const types = buildSidePlan();
            const gxStart = side === 'left' ? 1 : Math.floor(gridCols * 0.5) + 2;
            const gxEnd = side === 'left' ? Math.floor(gridCols * 0.5) - 2 : gridCols - 2;

            const candidateOrigins = [];
            for (let gx = gxStart; gx < gxEnd; gx++) {
                for (let gz = 1; gz < gridRows - 1; gz++) {
                    candidateOrigins.push([gx, gz]);
                }
            }

            for (let wIdx = 0; wIdx < types.length; wIdx++) {
                const wallType = types[wIdx];
                const templateList = shuffle(WALL_TEMPLATES[wallType]);
                const shuffledOrigins = shuffle(candidateOrigins);

                let placed = null;

                for (const template of templateList) {
                    const rots = shuffle([0, 1, 2, 3]);
                    for (const rot of rots) {
                        const mirror = Math.random() < 0.5;
                        const variant = rotateAndNormalize(template, rot, mirror);

                        for (const [ox, oz] of shuffledOrigins) {
                            if (canPlaceWall(variant, occupied, side, stage, gridCols, gridRows, ox, oz)) {
                                const worldCells = variant.map(([lx, lz]) => ({
                                    gx: ox + lx,
                                    gz: oz + lz,
                                    x: -stage.halfW + (ox + lx + 0.5) * step,
                                    z: -stage.halfD + (oz + lz + 0.5) * step
                                }));

                                for (const c of worldCells) {
                                    for (let dx = -padCells; dx <= padCells; dx++) {
                                        for (let dz = -padCells; dz <= padCells; dz++) {
                                            const nx = c.gx + dx;
                                            const nz = c.gz + dz;
                                            if (nx >= 0 && nx < gridCols && nz >= 0 && nz < gridRows) {
                                                occupied[nz * gridCols + nx] = 1;
                                            }
                                        }
                                    }
                                }

                                let minX = Infinity;
                                let maxX = -Infinity;
                                let minZ = Infinity;
                                let maxZ = -Infinity;
                                for (const c of worldCells) {
                                    if (c.x < minX) minX = c.x;
                                    if (c.x > maxX) maxX = c.x;
                                    if (c.z < minZ) minZ = c.z;
                                    if (c.z > maxZ) maxZ = c.z;
                                }

                                placed = {
                                    side,
                                    type: wallType,
                                    style: (walls.length + wIdx) % 2 === 0 ? 'sandstone' : 'driftwood',
                                    bounds: { minX, maxX, minZ, maxZ },
                                    cells: worldCells
                                };
                                break;
                            }
                        }
                        if (placed) break;
                    }
                    if (placed) break;
                }

                if (!placed) {
                    failed = true;
                    break;
                }
                walls.push(placed);
            }

            if (failed) break;
        }

        if (!failed && walls.length === 10) {
            return walls;
        }
    }

    return [];
}

function pushQuad(positions, normals, uvs, indices, p0, p1, p2, p3, n, uScale = 1, vScale = 1) {
    const base = positions.length / 3;
    positions.push(
        p0[0], p0[1], p0[2],
        p1[0], p1[1], p1[2],
        p2[0], p2[1], p2[2],
        p3[0], p3[1], p3[2]
    );
    for (let i = 0; i < 4; i++) {
        normals.push(n[0], n[1], n[2]);
    }
    uvs.push(
        0, 0,
        uScale, 0,
        uScale, vScale,
        0, vScale
    );
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/**
 * Creates a watertight merged PlayCanvas Mesh for a multi-cell wall
 * (removing internal shared faces to prevent Z-fighting at bends and corners),
 * plus a stylized slightly-raised top cap and a ground contact shadow skirt.
 */
function buildMergedWallMeshes(pc, device, wall, stage) {
    const cellSet = new Set(wall.cells.map((c) => keyOf(c.gx, c.gz)));
    const wallCell = stage.wallCellSize || stage.cellSize;
    const half = wallCell * 0.485;
    const hBody = stage.wallHeight * 0.84;
    const hCap = stage.wallHeight;
    const capExpand = wallCell * 0.03;

    const bodyPos = [];
    const bodyNorm = [];
    const bodyUv = [];
    const bodyIdx = [];

    const capPos = [];
    const capNorm = [];
    const capUv = [];
    const capIdx = [];

    const shadowPos = [];
    const shadowNorm = [];
    const shadowUv = [];
    const shadowIdx = [];

    for (const c of wall.cells) {
        const hasLeft = cellSet.has(keyOf(c.gx - 1, c.gz));
        const hasRight = cellSet.has(keyOf(c.gx + 1, c.gz));
        const hasBack = cellSet.has(keyOf(c.gx, c.gz - 1));
        const hasFront = cellSet.has(keyOf(c.gx, c.gz + 1));

        const x0 = c.x - (hasLeft ? wallCell * 0.5 : half);
        const x1 = c.x + (hasRight ? wallCell * 0.5 : half);
        const z0 = c.z - (hasBack ? wallCell * 0.5 : half);
        const z1 = c.z + (hasFront ? wallCell * 0.5 : half);

        // Main wall body (only exposed exterior sides)
        if (!hasFront) {
            pushQuad(bodyPos, bodyNorm, bodyUv, bodyIdx,
                [x0, 0, z1], [x1, 0, z1], [x1, hBody, z1], [x0, hBody, z1], [0, 0, 1]);
        }
        if (!hasBack) {
            pushQuad(bodyPos, bodyNorm, bodyUv, bodyIdx,
                [x1, 0, z0], [x0, 0, z0], [x0, hBody, z0], [x1, hBody, z0], [0, 0, -1]);
        }
        if (!hasRight) {
            pushQuad(bodyPos, bodyNorm, bodyUv, bodyIdx,
                [x1, 0, z1], [x1, 0, z0], [x1, hBody, z0], [x1, hBody, z1], [1, 0, 0]);
        }
        if (!hasLeft) {
            pushQuad(bodyPos, bodyNorm, bodyUv, bodyIdx,
                [x0, 0, z0], [x0, 0, z1], [x0, hBody, z1], [x0, hBody, z0], [-1, 0, 0]);
        }

        // Stylized overhanging top cap (gives crisp Brawl Stars silhouette from diagonal top-down)
        const cx0 = c.x - (hasLeft ? wallCell * 0.5 : half + capExpand);
        const cx1 = c.x + (hasRight ? wallCell * 0.5 : half + capExpand);
        const cz0 = c.z - (hasBack ? wallCell * 0.5 : half + capExpand);
        const cz1 = c.z + (hasFront ? wallCell * 0.5 : half + capExpand);

        // Cap top
        pushQuad(capPos, capNorm, capUv, capIdx,
            [cx0, hCap, cz1], [cx1, hCap, cz1], [cx1, hCap, cz0], [cx0, hCap, cz0], [0, 1, 0]);

        // Cap outer rim sides
        if (!hasFront) {
            pushQuad(capPos, capNorm, capUv, capIdx,
                [cx0, hBody, cz1], [cx1, hBody, cz1], [cx1, hCap, cz1], [cx0, hCap, cz1], [0, 0, 1], 1, 0.2);
        }
        if (!hasBack) {
            pushQuad(capPos, capNorm, capUv, capIdx,
                [cx1, hBody, cz0], [cx0, hBody, cz0], [cx0, hCap, cz0], [cx1, hCap, cz0], [0, 0, -1], 1, 0.2);
        }
        if (!hasRight) {
            pushQuad(capPos, capNorm, capUv, capIdx,
                [cx1, hBody, cz1], [cx1, hBody, cz0], [cx1, hCap, cz0], [cx1, hCap, cz1], [1, 0, 0], 1, 0.2);
        }
        if (!hasLeft) {
            pushQuad(capPos, capNorm, capUv, capIdx,
                [cx0, hBody, cz0], [cx0, hBody, cz1], [cx0, hCap, cz1], [cx0, hCap, cz0], [-1, 0, 0], 1, 0.2);
        }

        const pad = wallCell * 0.11;
        const sx0 = c.x - (hasLeft ? wallCell * 0.5 : half + pad);
        const sx1 = c.x + (hasRight ? wallCell * 0.5 : half + pad);
        const sz0 = c.z - (hasBack ? wallCell * 0.5 : half + pad);
        const sz1 = c.z + (hasFront ? wallCell * 0.5 : half + pad);
        pushQuad(shadowPos, shadowNorm, shadowUv, shadowIdx,
            [sx0, 0.014, sz1], [sx1, 0.014, sz1], [sx1, 0.014, sz0], [sx0, 0.014, sz0], [0, 1, 0]);
    }

    const toMesh = (pos, norm, uv, idx) => {
        const mesh = new pc.Mesh(device);
        mesh.setPositions(new Float32Array(pos));
        mesh.setNormals(new Float32Array(norm));
        mesh.setUvs(0, new Float32Array(uv));
        mesh.setIndices(new Uint16Array(idx));
        mesh.update();
        return mesh;
    };

    return {
        bodyMesh: toMesh(bodyPos, bodyNorm, bodyUv, bodyIdx),
        capMesh: toMesh(capPos, capNorm, capUv, capIdx),
        shadowMesh: toMesh(shadowPos, shadowNorm, shadowUv, shadowIdx)
    };
}

/**
 * Spawns all 10 wall entities under a container entity using shared materials
 * for minimal draw calls and instant regeneration.
 */
export function buildWallEntities(pc, app, containerEntity, walls, stage, materials, highQuality) {
    const createdMeshes = [];
    const shadowEntities = [];

    for (let i = 0; i < walls.length; i++) {
        const wall = walls[i];
        const { bodyMesh, capMesh, shadowMesh } = buildMergedWallMeshes(pc, app.graphicsDevice, wall, stage);
        createdMeshes.push(bodyMesh, capMesh, shadowMesh);

        const bodyMat = wall.style === 'sandstone' ? materials.sandstoneBody : materials.driftwoodBody;
        const capMat = wall.style === 'sandstone' ? materials.sandstoneCap : materials.driftwoodCap;

        const wallEntity = new pc.Entity(`Wall_${wall.side}_${wall.type}_${i}`);
        const bodyMI = new pc.MeshInstance(bodyMesh, bodyMat);
        const capMI = new pc.MeshInstance(capMesh, capMat);

        wallEntity.addComponent('render', {
            meshInstances: [bodyMI, capMI],
            castShadows: highQuality,
            receiveShadows: highQuality
        });

        const shadowEntity = new pc.Entity(`WallShadow_${i}`);
        shadowEntity.addComponent('render', {
            meshInstances: [new pc.MeshInstance(shadowMesh, materials.contactShadow)],
            castShadows: false,
            receiveShadows: false
        });
        shadowEntity.enabled = highQuality;
        wallEntity.addChild(shadowEntity);
        shadowEntities.push(shadowEntity);

        containerEntity.addChild(wallEntity);
    }

    return { createdMeshes, shadowEntities };
}
