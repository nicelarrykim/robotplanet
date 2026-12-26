import { getShoreZ } from './stageConfig.js';

function createFlatRingMesh(pc, device, innerR, outerR, segments = 28) {
    const positions = [];
    const normals = [];
    const uvs = [];
    const indices = [];

    for (let i = 0; i <= segments; i++) {
        const t = i / segments;
        const a = t * Math.PI * 2;
        const cos = Math.cos(a);
        const sin = Math.sin(a);

        positions.push(cos * innerR, 0, sin * innerR);
        positions.push(cos * outerR, 0, sin * outerR);
        normals.push(0, 1, 0, 0, 1, 0);
        uvs.push(t, 0, t, 1);
    }

    for (let i = 0; i < segments; i++) {
        const idx = i * 2;
        indices.push(idx, idx + 1, idx + 3, idx, idx + 3, idx + 2);
    }

    const mesh = new pc.Mesh(device);
    mesh.setPositions(new Float32Array(positions));
    mesh.setNormals(new Float32Array(normals));
    mesh.setUvs(0, new Float32Array(uvs));
    mesh.setIndices(new Uint16Array(indices));
    mesh.update();
    return mesh;
}

function makeMat(pc, color, options = {}) {
    const mat = new pc.StandardMaterial();
    mat.diffuse = color;
    mat.gloss = options.gloss ?? 0.2;
    if (options.emissive) mat.emissive = options.emissive;
    if (options.opacity !== undefined) {
        mat.opacity = options.opacity;
        mat.blendType = pc.BLEND_NORMAL;
        mat.depthWrite = false;
    }
    mat.update();
    return mat;
}

function resolveCircleAABB(px, pz, radius, minX, maxX, minZ, maxZ) {
    const closestX = Math.max(minX, Math.min(px, maxX));
    const closestZ = Math.max(minZ, Math.min(pz, maxZ));
    const dx = px - closestX;
    const dz = pz - closestZ;
    const distSq = dx * dx + dz * dz;

    if (distSq >= radius * radius) {
        return [px, pz, false];
    }

    if (distSq > 1e-8) {
        const dist = Math.sqrt(distSq);
        const push = radius - dist;
        return [px + (dx / dist) * push, pz + (dz / dist) * push, true];
    }

    // Center is inside the box; push out via shortest axis
    const leftPen = px - minX;
    const rightPen = maxX - px;
    const topPen = pz - minZ;
    const botPen = maxZ - pz;
    const minPen = Math.min(leftPen, rightPen, topPen, botPen);

    if (minPen === leftPen) return [minX - radius, pz, true];
    if (minPen === rightPen) return [maxX + radius, pz, true];
    if (minPen === topPen) return [px, minZ - radius, true];
    return [px, maxZ + radius, true];
}

function shortestAngleDiff(currentDeg, targetDeg) {
    let diff = ((targetDeg - currentDeg + 540) % 360) - 180;
    return diff;
}

export function createPlayerCharacter(pc, app, stage) {
    const device = app.graphicsDevice;
    const s = stage.cellSize;
    const radius = s * 0.36;
    const speed = s * 5.4;

    const root = new pc.Entity('PlayerCharacter');
    const visualPivot = new pc.Entity('PlayerVisualPivot');
    root.addChild(visualPivot);

    // 1. Brawl-style ground indicator ring & soft blob shadow (toggled by quality mode)
    const ringMat = makeMat(pc, new pc.Color(0.22, 0.92, 1.0), {
        emissive: new pc.Color(0.12, 0.55, 0.72),
        opacity: 0.85,
        gloss: 0
    });
    const ringMesh = createFlatRingMesh(pc, device, s * 0.34, s * 0.44);
    const ringEntity = new pc.Entity('FootRing');
    ringEntity.setLocalPosition(0, 0.026, 0);
    ringEntity.addComponent('render', {
        meshInstances: [new pc.MeshInstance(ringMesh, ringMat)],
        castShadows: false,
        receiveShadows: false
    });
    root.addChild(ringEntity);

    const blobShadowMat = makeMat(pc, new pc.Color(0.18, 0.12, 0.06), {
        opacity: 0.34,
        gloss: 0
    });
    const shadowDisc = pc.Mesh.fromGeometry(device, new pc.CylinderGeometry({
        radius: s * 0.33,
        height: 0.01,
        capSegments: 18
    }));
    const shadowEntity = new pc.Entity('BlobShadow');
    shadowEntity.setLocalPosition(0, 0.018, 0);
    shadowEntity.addComponent('render', {
        meshInstances: [new pc.MeshInstance(shadowDisc, blobShadowMat)],
        castShadows: false,
        receiveShadows: false
    });
    root.addChild(shadowEntity);

    // 2. Stylized Beach Brawler Parts (local +Z is forward)
    const jacketMat = makeMat(pc, new pc.Color(0.15, 0.62, 0.96), { gloss: 0.25 });
    const skinMat = makeMat(pc, new pc.Color(1.0, 0.82, 0.66), { gloss: 0.15 });
    const hatMat = makeMat(pc, new pc.Color(1.0, 0.38, 0.28), { gloss: 0.25 });
    const trimMat = makeMat(pc, new pc.Color(1.0, 0.84, 0.25), { gloss: 0.3 });
    const darkMat = makeMat(pc, new pc.Color(0.14, 0.16, 0.22), { gloss: 0.2 });

    const shadowPartEntities = [];
    const addPart = (parent, name, mesh, mat, pos, canCastShadow = true) => {
        const e = new pc.Entity(name);
        e.setLocalPosition(pos[0], pos[1], pos[2]);
        e.addComponent('render', {
            meshInstances: [new pc.MeshInstance(mesh, mat)],
            castShadows: false,
            receiveShadows: false
        });
        if (canCastShadow) {
            shadowPartEntities.push(e);
        }
        parent.addChild(e);
        return e;
    };

    const torsoMesh = pc.Mesh.fromGeometry(device, new pc.CylinderGeometry({
        radius: s * 0.24,
        height: s * 0.46,
        capSegments: 14
    }));
    const headMesh = pc.Mesh.fromGeometry(device, new pc.SphereGeometry({
        radius: s * 0.24,
        latitudeBands: 12,
        longitudeBands: 16
    }));
    const capTopMesh = pc.Mesh.fromGeometry(device, new pc.CylinderGeometry({
        radius: s * 0.245,
        height: s * 0.11,
        capSegments: 14
    }));
    const brimMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(s * 0.19, s * 0.03, s * 0.14)
    }));
    const eyeMesh = pc.Mesh.fromGeometry(device, new pc.SphereGeometry({
        radius: s * 0.038,
        latitudeBands: 8,
        longitudeBands: 10
    }));
    const limbMesh = pc.Mesh.fromGeometry(device, new pc.CylinderGeometry({
        radius: s * 0.085,
        height: s * 0.24,
        capSegments: 10
    }));
    const footMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(s * 0.09, s * 0.06, s * 0.12)
    }));
    const beltMesh = pc.Mesh.fromGeometry(device, new pc.CylinderGeometry({
        radius: s * 0.252,
        height: s * 0.08,
        capSegments: 14
    }));

    const bodyBobGroup = new pc.Entity('BodyBobGroup');
    visualPivot.addChild(bodyBobGroup);

    addPart(bodyBobGroup, 'Torso', torsoMesh, jacketMat, [0, s * 0.42, 0]);
    addPart(bodyBobGroup, 'Belt', beltMesh, trimMat, [0, s * 0.26, 0]);
    addPart(bodyBobGroup, 'Head', headMesh, skinMat, [0, s * 0.80, 0]);
    addPart(bodyBobGroup, 'CapDome', capTopMesh, hatMat, [0, s * 0.96, 0]);
    addPart(bodyBobGroup, 'CapBrim', brimMesh, hatMat, [0, s * 0.92, s * 0.20]);
    addPart(bodyBobGroup, 'EyeL', eyeMesh, darkMat, [-s * 0.085, s * 0.80, s * 0.21], false);
    addPart(bodyBobGroup, 'EyeR', eyeMesh, darkMat, [s * 0.085, s * 0.80, s * 0.21], false);

    const leftArm = addPart(bodyBobGroup, 'LeftArm', limbMesh, skinMat, [-s * 0.30, s * 0.45, 0]);
    const rightArm = addPart(bodyBobGroup, 'RightArm', limbMesh, skinMat, [s * 0.30, s * 0.45, 0]);

    const leftFoot = addPart(visualPivot, 'LeftFoot', footMesh, darkMat, [-s * 0.12, s * 0.08, 0]);
    const rightFoot = addPart(visualPivot, 'RightFoot', footMesh, darkMat, [s * 0.12, s * 0.08, 0]);

    app.root.addChild(root);

    const state = {
        x: 0,
        z: stage.depth * 0.10,
        facingDeg: 0,
        walkPhase: 0,
        radius,
        speed
    };
    root.setLocalPosition(state.x, 0, state.z);

    function clampAndCollide(walls) {
        const cellHalf = stage.cellSize * 0.485;

        // Two solver passes ensure smooth corner sliding against L/Z bent walls
        for (let pass = 0; pass < 2; pass++) {
            for (const wall of walls) {
                for (const c of wall.cells) {
                    const [nx, nz] = resolveCircleAABB(
                        state.x,
                        state.z,
                        state.radius,
                        c.x - cellHalf,
                        c.x + cellHalf,
                        c.z - cellHalf,
                        c.z + cellHalf
                    );
                    state.x = nx;
                    state.z = nz;
                }
            }

            // Stage borders & shoreline limit (allow wading slightly onto wet edge)
            state.x = Math.max(-stage.halfW + state.radius, Math.min(stage.halfW - state.radius, state.x));
            state.z = Math.max(-stage.halfD + state.radius, state.z);

            const maxShoreZ = Math.min(stage.halfD - state.radius, getShoreZ(state.x, stage) + state.radius * 0.15);
            if (state.z > maxShoreZ) {
                state.z = maxShoreZ;
            }
        }
    }

    function ensureClearOfWalls(walls) {
        const oldX = state.x;
        const oldZ = state.z;
        clampAndCollide(walls);

        // If trapped inside a large newly spawned wall, reset cleanly to center path
        for (const wall of walls) {
            const cellHalf = stage.cellSize * 0.485;
            for (const c of wall.cells) {
                const [, , hit] = resolveCircleAABB(
                    state.x, state.z, state.radius * 0.8,
                    c.x - cellHalf, c.x + cellHalf, c.z - cellHalf, c.z + cellHalf
                );
                if (hit) {
                    state.x = 0;
                    state.z = stage.depth * 0.10;
                    root.setLocalPosition(state.x, 0, state.z);
                    return;
                }
            }
        }

        if (state.x !== oldX || state.z !== oldZ) {
            root.setLocalPosition(state.x, 0, state.z);
        }
    }

    function setQuality(highQuality) {
        shadowEntity.enabled = highQuality;
        for (const part of shadowPartEntities) {
            part.render.castShadows = highQuality;
            part.render.receiveShadows = highQuality;
        }
        if (!highQuality) {
            bodyBobGroup.setLocalPosition(0, 0, 0);
            leftFoot.setLocalPosition(-s * 0.12, s * 0.08, 0);
            rightFoot.setLocalPosition(s * 0.12, s * 0.08, 0);
            leftArm.setLocalEulerAngles(0, 0, 0);
            rightArm.setLocalEulerAngles(0, 0, 0);
        }
    }

    function update(dt, dirX, dirZ, walls, enableAnimations) {
        const mag = Math.hypot(dirX, dirZ);
        const moving = mag > 0.01;

        if (moving) {
            const nx = dirX / mag;
            const nz = dirZ / mag;

            state.x += nx * state.speed * dt;
            state.z += nz * state.speed * dt;

            clampAndCollide(walls);

            const targetDeg = (Math.atan2(nx, nz) * 180) / Math.PI;
            if (enableAnimations) {
                const deltaDeg = shortestAngleDiff(state.facingDeg, targetDeg);
                state.facingDeg += deltaDeg * Math.min(1, dt * 16);

                state.walkPhase += dt * 14;
                const swing = Math.sin(state.walkPhase);
                const bob = Math.abs(Math.cos(state.walkPhase)) * s * 0.045;

                bodyBobGroup.setLocalPosition(0, bob, 0);
                leftFoot.setLocalPosition(-s * 0.12, s * 0.08 + Math.max(0, swing) * s * 0.04, swing * s * 0.12);
                rightFoot.setLocalPosition(s * 0.12, s * 0.08 + Math.max(0, -swing) * s * 0.04, -swing * s * 0.12);
                leftArm.setLocalEulerAngles(-swing * 28, 0, 0);
                rightArm.setLocalEulerAngles(swing * 28, 0, 0);
            } else {
                state.facingDeg = targetDeg;
            }
        } else if (enableAnimations) {
            bodyBobGroup.setLocalPosition(0, 0, 0);
            leftFoot.setLocalPosition(-s * 0.12, s * 0.08, 0);
            rightFoot.setLocalPosition(s * 0.12, s * 0.08, 0);
            leftArm.setLocalEulerAngles(0, 0, 0);
            rightArm.setLocalEulerAngles(0, 0, 0);
        }

        root.setLocalPosition(state.x, 0, state.z);
        visualPivot.setLocalEulerAngles(0, state.facingDeg, 0);
    }

    return {
        entity: root,
        state,
        update,
        setQuality,
        ensureClearOfWalls
    };
}
