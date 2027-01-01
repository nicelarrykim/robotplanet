import { GAME_CONSTANTS } from './gameData.js';
import { getShoreZ } from './stageConfig.js';
import { pointHitsWall } from './combatSystem.js';

/**
 * Manages periodic Energy Heart spawns on the beach arena:
 *   - Spawns every 60s after battle start at a valid wall-free random point
 *   - Disappears after 10s if unclaimed
 *   - Restores +10 energy (capped at unit maxHp) to whichever unit touches it first
 */
export function createHeartSystem(pc, app, stage, callbacks = {}) {
    const s = stage.cellSize;
    const device = app.graphicsDevice;
    const pickupRadius = s * 0.55;

    const root = new pc.Entity('EnergyHeartPickup');
    const visualPivot = new pc.Entity('HeartVisualPivot');
    root.addChild(visualPivot);

    const makeMat = (color, emissive, opacity = 1) => {
        const mat = new pc.StandardMaterial();
        mat.diffuse = color;
        mat.emissive = emissive;
        mat.gloss = 0.35;
        if (opacity < 1) {
            mat.opacity = opacity;
            mat.blendType = pc.BLEND_NORMAL;
            mat.depthWrite = false;
        }
        mat.update();
        return mat;
    };

    const heartMat = makeMat(new pc.Color(1.0, 0.24, 0.52), new pc.Color(0.85, 0.12, 0.36));
    const coreMat = makeMat(new pc.Color(1.0, 0.92, 0.96), new pc.Color(0.95, 0.65, 0.80));
    const ringMat = makeMat(new pc.Color(1.0, 0.45, 0.72), new pc.Color(0.95, 0.25, 0.55), 0.78);

    // Stylized chunky heart composed of two upper lobes + diamond lower tip + bright core
    const lobeMesh = pc.Mesh.fromGeometry(device, new pc.SphereGeometry({
        radius: s * 0.26,
        latitudeBands: 10,
        longitudeBands: 12
    }));
    const tipMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(s * 0.24, s * 0.24, s * 0.15)
    }));
    const crossMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(s * 0.08, s * 0.20, s * 0.18)
    }));
    const ringMesh = pc.Mesh.fromGeometry(device, new pc.CylinderGeometry({
        radius: s * 0.52,
        height: 0.02,
        capSegments: 18
    }));

    const addPart = (parent, name, mesh, mat, pos, rot = null) => {
        const e = new pc.Entity(name);
        e.setLocalPosition(pos[0], pos[1], pos[2]);
        if (rot) e.setLocalEulerAngles(rot[0], rot[1], rot[2]);
        e.addComponent('render', {
            meshInstances: [new pc.MeshInstance(mesh, mat)],
            castShadows: false,
            receiveShadows: false
        });
        parent.addChild(e);
        return e;
    };

    addPart(visualPivot, 'HeartLobeL', lobeMesh, heartMat, [-s * 0.16, s * 0.78, 0]);
    addPart(visualPivot, 'HeartLobeR', lobeMesh, heartMat, [s * 0.16, s * 0.78, 0]);
    addPart(visualPivot, 'HeartLower', tipMesh, heartMat, [0, s * 0.58, 0], [0, 0, 45]);
    addPart(visualPivot, 'HeartPlusV', crossMesh, coreMat, [0, s * 0.68, 0]);
    addPart(visualPivot, 'HeartPlusH', crossMesh, coreMat, [0, s * 0.68, 0], [0, 0, 90]);

    const groundRing = addPart(root, 'HeartGroundRing', ringMesh, ringMat, [0, 0.03, 0]);
    root.enabled = false;
    app.root.addChild(root);

    const state = {
        active: false,
        x: 0,
        z: 0,
        lifeRemaining: 0,
        nextSpawnIn: GAME_CONSTANTS.HEART_SPAWN_INTERVAL,
        animTime: 0
    };

    function pickRandomSpawnPos(walls, units) {
        const marginX = s * 1.4;
        const marginZ = s * 1.4;
        const minX = -stage.halfW + marginX;
        const maxX = stage.halfW - marginX;
        const minZ = -stage.halfD + marginZ;
        const maxZ = stage.halfD - marginZ;

        let fallback = null;
        for (let attempt = 0; attempt < 64; attempt++) {
            const rx = minX + Math.random() * Math.max(1, maxX - minX);
            const rz = minZ + Math.random() * Math.max(1, maxZ - minZ);

            if (pointHitsWall(rx, rz, walls, stage, s * 0.85)) continue;

            // Prefer dry sand on first 45 tries so hearts are cleanly visible, allow shallow shore later
            if (attempt < 45 && rz > getShoreZ(rx, stage) - s * 0.4) continue;

            fallback = { x: rx, z: rz };

            let tooClose = false;
            for (const u of units) {
                if (!u || u.state.hp <= 0) continue;
                if (Math.hypot(rx - u.state.x, rz - u.state.z) < s * 2.5) {
                    tooClose = true;
                    break;
                }
            }
            if (!tooClose) {
                return fallback;
            }
        }

        return fallback || { x: 0, z: -stage.depth * 0.1 };
    }

    function spawnHeart(walls, units) {
        const pos = pickRandomSpawnPos(walls, units);
        state.active = true;
        state.x = pos.x;
        state.z = pos.z;
        state.lifeRemaining = GAME_CONSTANTS.HEART_LIFETIME;
        state.animTime = 0;
        root.setLocalPosition(state.x, 0, state.z);
        visualPivot.setLocalPosition(0, 0, 0);
        visualPivot.setLocalEulerAngles(0, 0, 0);
        visualPivot.enabled = true;
        groundRing.enabled = true;
        root.enabled = true;
        callbacks.onSpawn?.({ x: state.x, z: state.z });
    }

    function hideHeart() {
        state.active = false;
        state.lifeRemaining = 0;
        root.enabled = false;
    }

    function reset() {
        hideHeart();
        state.nextSpawnIn = GAME_CONSTANTS.HEART_SPAWN_INTERVAL;
        state.animTime = 0;
    }

    function update(dt, player, enemy, walls, highQuality) {
        const units = [player, enemy].filter((u) => u && u.state.hp > 0);

        if (!state.active) {
            state.nextSpawnIn -= dt;
            if (state.nextSpawnIn <= 0) {
                state.nextSpawnIn = GAME_CONSTANTS.HEART_SPAWN_INTERVAL;
                spawnHeart(walls, units);
            }
            return;
        }

        state.lifeRemaining -= dt;
        state.animTime += dt;

        if (highQuality) {
            const bobY = Math.sin(state.animTime * 3.5) * s * 0.12;
            visualPivot.setLocalPosition(0, bobY, 0);
            visualPivot.setLocalEulerAngles(0, state.animTime * 85, 0);
        }

        // Blink during the final 3 seconds before disappearing
        if (state.lifeRemaining <= 3.0) {
            const blinkOn = Math.sin(state.lifeRemaining * 16) > -0.2;
            visualPivot.enabled = blinkOn;
            groundRing.enabled = blinkOn;
        } else {
            visualPivot.enabled = true;
            groundRing.enabled = true;
        }

        // Check pickup (if both touch on the same frame, closer unit wins)
        let winner = null;
        let bestDist = Infinity;
        for (const u of units) {
            const d = Math.hypot(u.state.x - state.x, u.state.z - state.z);
            if (d <= u.state.radius + pickupRadius && d < bestDist) {
                bestDist = d;
                winner = u;
            }
        }

        if (winner) {
            const before = winner.state.hp;
            winner.state.hp = Math.min(winner.state.maxHp, winner.state.hp + GAME_CONSTANTS.HEART_HEAL_AMOUNT);
            const gained = winner.state.hp - before;
            const pos = { x: state.x, z: state.z };
            hideHeart();
            callbacks.onPickup?.(winner, gained, pos);
            return;
        }

        if (state.lifeRemaining <= 0) {
            const pos = { x: state.x, z: state.z };
            hideHeart();
            callbacks.onExpire?.(pos);
        }
    }

    return {
        state,
        reset,
        update,
        destroy: () => root.destroy(),
        getState: () => ({
            active: state.active,
            x: state.x,
            z: state.z,
            lifeRemaining: state.lifeRemaining,
            nextSpawnIn: state.nextSpawnIn
        })
    };
}
