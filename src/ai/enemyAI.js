import { WEAPONS } from '../gameData.js';
import { getShoreZ } from '../stageConfig.js';
import { hasLineOfSight, pointHitsWall } from '../combatSystem.js';
import { findDetourPath, hasWalkableLine } from './navGraph.js';

export const AI_STATES = {
    POKE: 'POKE',
    COMMIT: 'COMMIT',
    FLANK: 'FLANK',
    RELOAD_COVER: 'RELOAD_COVER',
    RETREAT: 'RETREAT',
    SEEK_HEART: 'SEEK_HEART'
};

export const AI_PRESETS = {
    RUSHER: {
        id: 'RUSHER',
        minDistFactor: 1.6,
        maxDistFactor: 3.8,
        commitEnterDistFactor: 6.2,
        retreatHpRatio: 0.22,
        painThreshold: 34,
        painWindowSec: 0.85,
        reactionDelaySec: 0.22,
        aimNoiseDeg: 9.0,
        leadFactor: 0.55,
        dodgeChance: 0.45,
        dodgeCooldownSec: 0.55,
        preferCoverWhenBlocked: true,
        speedMult: { POKE: 0.92, COMMIT: 1.12, FLANK: 1.05, RELOAD_COVER: 1.00, RETREAT: 1.04, SEEK_HEART: 1.10 }
    },
    KITER: {
        id: 'KITER',
        minDistFactor: 5.5,
        maxDistFactor: 9.5,
        commitEnterDistFactor: 10.5,
        retreatHpRatio: 0.30,
        painThreshold: 26,
        painWindowSec: 0.85,
        reactionDelaySec: 0.24,
        aimNoiseDeg: 6.5,
        leadFactor: 0.80,
        dodgeChance: 0.65,
        dodgeCooldownSec: 0.48,
        preferCoverWhenBlocked: false,
        speedMult: { POKE: 0.90, COMMIT: 1.05, FLANK: 1.00, RELOAD_COVER: 1.02, RETREAT: 1.00, SEEK_HEART: 1.06 }
    },
    ARTILLERY: {
        id: 'ARTILLERY',
        minDistFactor: 7.5,
        maxDistFactor: 12.5,
        commitEnterDistFactor: 13.0,
        retreatHpRatio: 0.35,
        painThreshold: 20,
        painWindowSec: 0.90,
        reactionDelaySec: 0.30,
        aimNoiseDeg: 8.0,
        leadFactor: 0.90,
        dodgeChance: 0.60,
        dodgeCooldownSec: 0.50,
        preferCoverWhenBlocked: true,
        speedMult: { POKE: 0.88, COMMIT: 0.96, FLANK: 0.96, RELOAD_COVER: 1.02, RETREAT: 1.05, SEEK_HEART: 1.02 }
    }
};

function norm2D(x, z) {
    const len = Math.hypot(x, z);
    return len > 1e-5 ? [x / len, z / len, len] : [0, 0, 0];
}

function rotate2D(x, z, rad) {
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    return [x * c - z * s, x * s + z * c];
}

function clampToStage(x, z, radius, stage) {
    const margin = radius + stage.cellSize * 0.4;
    return [
        Math.max(-stage.halfW + margin, Math.min(stage.halfW - margin, x)),
        Math.max(-stage.halfD + margin, Math.min(stage.halfD - margin, z))
    ];
}

/**
 * Finds the nearest reachable ground point behind a wall that blocks player LOS.
 */
function findCoverAnchor(unitPos, playerPos, walls, stage, radius, preferFar = false, currentAnchor = null) {
    const wallCell = stage.wallCellSize || stage.cellSize;
    const offset = wallCell * 0.5 + radius + stage.cellSize * 0.60;
    const awayWeight = preferFar ? 0.70 : 0.25;
    let best = null;
    let bestScore = Infinity;

    for (const wall of walls) {
        for (let i = 0; i < wall.cells.length; i += 2) {
            const c = wall.cells[i];
            const [dx, dz] = norm2D(c.x - playerPos.x, c.z - playerPos.z);
            const [cx, cz] = clampToStage(c.x + dx * offset, c.z + dz * offset, radius, stage);

            if (pointHitsWall(cx, cz, walls, stage, radius * 0.85)) continue;
            if (hasLineOfSight(cx, cz, playerPos.x, playerPos.z, walls, stage)) continue;

            const distMe = Math.hypot(cx - unitPos.x, cz - unitPos.z);
            const distPlayer = Math.hypot(cx - playerPos.x, cz - playerPos.z);
            const score = distMe - distPlayer * awayWeight;
            if (score < bestScore) {
                bestScore = score;
                best = { x: cx, z: cz };
            }
        }
    }

    // Stickiness bonus: keep valid current cover anchor unless a clearly better spot exists
    if (
        currentAnchor &&
        !pointHitsWall(currentAnchor.x, currentAnchor.z, walls, stage, radius * 0.85) &&
        !hasLineOfSight(currentAnchor.x, currentAnchor.z, playerPos.x, playerPos.z, walls, stage)
    ) {
        const curScore =
            Math.hypot(currentAnchor.x - unitPos.x, currentAnchor.z - unitPos.z) -
            Math.hypot(currentAnchor.x - playerPos.x, currentAnchor.z - playerPos.z) * awayWeight;
        if (!best || bestScore >= curScore - stage.cellSize * 2.2) {
            return currentAnchor;
        }
    }

    if (best) return best;

    const [awayX, awayZ] = norm2D(unitPos.x - playerPos.x, unitPos.z - playerPos.z);
    const [fx, fz] = clampToStage(
        unitPos.x + awayX * stage.cellSize * 4.0,
        unitPos.z + awayZ * stage.cellSize * 4.0,
        radius,
        stage
    );
    return { x: fx, z: fz };
}

/**
 * Picks a valid, wall-free flanking anchor around the player.
 */
function findFlankAnchor(unitPos, playerPos, flankSide, preset, walls, stage, radius) {
    const s = stage.cellSize;
    const baseAngle = Math.atan2(unitPos.x - playerPos.x, unitPos.z - playerPos.z);
    const targetDist = ((preset.minDistFactor + preset.maxDistFactor) * 0.5) * s;
    const angleOffsets = [80, 105, 55, 130, -80, -105];
    const distScales = [0.85, 1.0, 0.68];

    for (const deg of angleOffsets) {
        const side = deg < 0 ? -1 : flankSide;
        const absDeg = Math.abs(deg);
        const rad = baseAngle + side * ((absDeg * Math.PI) / 180);
        for (const scale of distScales) {
            const [tx, tz] = clampToStage(
                playerPos.x + Math.sin(rad) * targetDist * scale,
                playerPos.z + Math.cos(rad) * targetDist * scale,
                radius,
                stage
            );
            if (!pointHitsWall(tx, tz, walls, stage, radius * 0.90)) {
                return { x: tx, z: tz };
            }
        }
    }

    const [tx, tz] = clampToStage(
        playerPos.x + Math.sin(baseAngle + flankSide * 1.4) * targetDist,
        playerPos.z + Math.cos(baseAngle + flankSide * 1.4) * targetDist,
        radius,
        stage
    );
    return { x: tx, z: tz };
}

/**
 * Steers around walls by sampling candidate angles when the direct vector is blocked.
 */
function steerAroundWalls(unitState, dirX, dirZ, strafeSign, walls, stage) {
    const s = stage.cellSize;
    const lookDist = unitState.radius + s * 0.95;
    const pad = unitState.radius * 0.6;

    const isClear = (vx, vz) => {
        const tx = unitState.x + vx * lookDist;
        const tz = unitState.z + vz * lookDist;
        if (Math.abs(tx) > stage.halfW - unitState.radius || Math.abs(tz) > stage.halfD - unitState.radius) {
            return false;
        }
        return (
            hasLineOfSight(unitState.x, unitState.z, tx, tz, walls, stage) &&
            !pointHitsWall(tx, tz, walls, stage, pad)
        );
    };

    if (isClear(dirX, dirZ)) {
        return [dirX, dirZ];
    }

    const anglesDeg = [35, 70, 105, 140];
    for (const deg of anglesDeg) {
        const rad = (deg * Math.PI) / 180;
        const [rx1, rz1] = rotate2D(dirX, dirZ, strafeSign * rad);
        if (isClear(rx1, rz1)) return [rx1, rz1];

        const [rx2, rz2] = rotate2D(dirX, dirZ, -strafeSign * rad);
        if (isClear(rx2, rz2)) return [rx2, rz2];
    }

    return [dirX, dirZ];
}

export function createEnemyController(unit, presetName = 'KITER', stage) {
    const preset = AI_PRESETS[presetName] || AI_PRESETS.KITER;
    const s = stage.cellSize;

    const controller = {
        unit,
        preset,
        state: AI_STATES.POKE,
        role: 'ENGAGER',
        hasAttackToken: true,
        flankSide: 1,
        flankAngleDeg: 85,
        strafeSign: 1,
        strafeFlipTimer: 1.4,
        anchor: null,

        targetHistory: [],
        lastHp: unit.state.hp,
        damageLog: [],
        simTime: 0,
        retreatHoldTimer: 0,

        dodgeTimer: 0,
        dodgeVec: [0, 0],
        dodgeCooldown: 0,
        lastPos: { x: unit.state.x, z: unit.state.z },
        stuckTimer: 0,
        coverCooldownTimer: 0,
        pathCooldownTimer: 0,
        cachedGoal: null,
        cachedWaypoints: null,
        inCoverHold: false,
        smoothMove: [0, 0],
        aimNoiseTimer: 0,
        targetAimNoiseDeg: 0,
        currentAimNoiseDeg: 0,

        debug: {
            state: AI_STATES.POKE,
            role: 'ENGAGER',
            hasAttackToken: true,
            losClear: true,
            anchor: null,
            waypoints: null,
            moveVec: [0, 0],
            dodgeVec: [0, 0],
            sepVec: [0, 0],
            aimPoint: { x: 0, z: 0 }
        }
    };

    function reset() {
        controller.state = AI_STATES.POKE;
        controller.role = 'ENGAGER';
        controller.hasAttackToken = true;
        controller.flankSide = 1;
        controller.strafeSign = Math.random() < 0.5 ? 1 : -1;
        controller.strafeFlipTimer = 1.2 + Math.random() * 1.1;
        controller.anchor = null;
        controller.targetHistory.length = 0;
        controller.damageLog.length = 0;
        controller.lastHp = unit.state.hp;
        controller.simTime = 0;
        controller.retreatHoldTimer = 0;
        controller.dodgeTimer = 0;
        controller.dodgeVec = [0, 0];
        controller.dodgeCooldown = 0;
        controller.lastPos = { x: unit.state.x, z: unit.state.z };
        controller.stuckTimer = 0;
        controller.coverCooldownTimer = 0;
        controller.pathCooldownTimer = 0;
        controller.cachedGoal = null;
        controller.cachedWaypoints = null;
        controller.inCoverHold = false;
        controller.smoothMove[0] = 0;
        controller.smoothMove[1] = 0;
        controller.aimNoiseTimer = 0;
        controller.targetAimNoiseDeg = 0;
        controller.currentAimNoiseDeg = 0;
        controller.debug.anchor = null;
        controller.debug.waypoints = null;
        controller.debug.moveVec = [0, 0];
        controller.debug.dodgeVec = [0, 0];
        controller.debug.sepVec = [0, 0];
        controller.debug.aimPoint = { x: 0, z: 0 };
    }

    function sampleDelayedPlayer(playerState) {
        controller.targetHistory.push({
            t: controller.simTime,
            x: playerState.x,
            z: playerState.z
        });

        const cutoff = controller.simTime - preset.reactionDelaySec;
        while (controller.targetHistory.length > 2 && controller.targetHistory[1].t <= cutoff) {
            controller.targetHistory.shift();
        }

        const delayed = controller.targetHistory[0];
        const next = controller.targetHistory[Math.min(1, controller.targetHistory.length - 1)];
        const dtSpan = Math.max(0.016, next.t - delayed.t);
        const vx = next === delayed ? 0 : (next.x - delayed.x) / dtSpan;
        const vz = next === delayed ? 0 : (next.z - delayed.z) / dtSpan;

        return { x: delayed.x, z: delayed.z, vx, vz };
    }

    function updatePainAndStuck(dt) {
        const curHp = unit.state.hp;
        if (curHp < controller.lastHp) {
            controller.damageLog.push({ t: controller.simTime, dmg: controller.lastHp - curHp });
        }
        controller.lastHp = curHp;

        const minT = controller.simTime - preset.painWindowSec;
        while (controller.damageLog.length > 0 && controller.damageLog[0].t < minT) {
            controller.damageLog.shift();
        }

        const moved = Math.hypot(unit.state.x - controller.lastPos.x, unit.state.z - controller.lastPos.z);
        controller.lastPos.x = unit.state.x;
        controller.lastPos.z = unit.state.z;
        if (controller.inCoverHold) {
            controller.stuckTimer = 0;
        } else {
            controller.stuckTimer = moved < s * 0.03 ? controller.stuckTimer + dt : 0;
        }

        if (controller.stuckTimer > 0.45) {
            controller.strafeSign *= -1;
            controller.flankSide *= -1;
            controller.anchor = null;
            controller.stuckTimer = 0;
        }
    }

    function getRecentPressure() {
        let sum = 0;
        for (const entry of controller.damageLog) {
            sum += entry.dmg;
        }
        return sum;
    }

    function shouldSeekHeart(playerState, heartState) {
        if (!heartState || !heartState.active) return false;
        const st = unit.state;
        const distAi = Math.hypot(heartState.x - st.x, heartState.z - st.z);
        const distPlayer = Math.hypot(heartState.x - playerState.x, heartState.z - playerState.z);

        // If already at max HP and player is closer to the heart, let combat stay priority
        if (st.hp >= st.maxHp && distAi > distPlayer + s * 1.5) {
            return false;
        }
        // Avoid suicidal rush when critically hurt and player is camping right on the heart
        if (st.hp / st.maxHp <= 0.35 && distPlayer < s * 2.5 && distAi > distPlayer + s * 3.0) {
            return false;
        }
        return true;
    }

    function updateFSM(dt, playerState, losClear, heartState) {
        const st = unit.state;
        const dist = Math.hypot(playerState.x - st.x, playerState.z - st.z);
        const hpRatio = st.hp / st.maxHp;
        const pressure = getRecentPressure();
        const prevState = controller.state;

        if (controller.retreatHoldTimer > 0) {
            controller.retreatHoldTimer = Math.max(0, controller.retreatHoldTimer - dt);
        }

        let nextState = AI_STATES.POKE;

        if (pressure >= preset.painThreshold || controller.retreatHoldTimer > 0) {
            if (prevState !== AI_STATES.RETREAT && pressure >= preset.painThreshold) {
                controller.retreatHoldTimer = 0.85;
            }
            nextState = AI_STATES.RETREAT;
        } else if (shouldSeekHeart(playerState, heartState)) {
            nextState = AI_STATES.SEEK_HEART;
        } else if (hpRatio <= preset.retreatHpRatio) {
            nextState = AI_STATES.RETREAT;
        } else if (st.weapon === 'gun' && (st.ammo <= 0 || st.reloadTimer > 0)) {
            nextState = AI_STATES.RELOAD_COVER;
        } else if (!controller.hasAttackToken && controller.role === 'FLANKER') {
            nextState = AI_STATES.FLANK;
        } else if (!losClear && !preset.preferCoverWhenBlocked) {
            nextState = AI_STATES.FLANK;
        } else if (controller.hasAttackToken && losClear && dist <= preset.commitEnterDistFactor * s) {
            nextState = AI_STATES.COMMIT;
        }

        if (nextState !== prevState) {
            controller.anchor = null;
            controller.coverCooldownTimer = 0;
            controller.pathCooldownTimer = 0;
            controller.cachedWaypoints = null;
            controller.cachedGoal = null;
            controller.inCoverHold = false;
        }
        controller.state = nextState;
    }

    function computeMoveVector(dt, delayedPlayer, allies, activeBullets, walls, navGraph, heartState, losClear) {
        const st = unit.state;
        const [toPx, toPz, dist] = norm2D(delayedPlayer.x - st.x, delayedPlayer.z - st.z);
        const perpX = -toPz * controller.strafeSign;
        const perpZ = toPx * controller.strafeSign;

        controller.strafeFlipTimer -= dt;
        if (controller.strafeFlipTimer <= 0) {
            controller.strafeFlipTimer = 1.1 + Math.random() * 1.4;
            controller.strafeSign *= -1;
        }
        if (controller.coverCooldownTimer > 0) controller.coverCooldownTimer = Math.max(0, controller.coverCooldownTimer - dt);
        if (controller.pathCooldownTimer > 0) controller.pathCooldownTimer = Math.max(0, controller.pathCooldownTimer - dt);

        let desiredX = 0;
        let desiredZ = 0;
        let navGoal = null;
        let heartDist = Infinity;

        if (controller.state === AI_STATES.SEEK_HEART && heartState && heartState.active) {
            controller.inCoverHold = false;
            controller.anchor = { x: heartState.x, z: heartState.z };
            navGoal = controller.anchor;
            const [hx, hz, hd] = norm2D(heartState.x - st.x, heartState.z - st.z);
            heartDist = hd;
            desiredX = hx;
            desiredZ = hz;
        } else if (controller.state === AI_STATES.RETREAT || controller.state === AI_STATES.RELOAD_COVER) {
            const preferFar = controller.state === AI_STATES.RETREAT;
            const anchorDist = controller.anchor ? Math.hypot(controller.anchor.x - st.x, controller.anchor.z - st.z) : Infinity;
            const anchorExposed =
                controller.anchor &&
                hasLineOfSight(controller.anchor.x, controller.anchor.z, delayedPlayer.x, delayedPlayer.z, walls, stage);
            const wantsRefresh =
                !controller.anchor ||
                (controller.coverCooldownTimer <= 0 &&
                    (anchorExposed || (anchorDist < s * 0.65 && (losClear || dist < s * 5.0))));
            if (wantsRefresh) {
                const nextAnchor = findCoverAnchor(
                    st,
                    delayedPlayer,
                    walls,
                    stage,
                    st.radius,
                    preferFar,
                    controller.anchor
                );
                if (nextAnchor !== controller.anchor) {
                    controller.anchor = nextAnchor;
                    controller.inCoverHold = false;
                }
                controller.coverCooldownTimer = 0.25;
            }

            const [ax, az, aDist] = norm2D(controller.anchor.x - st.x, controller.anchor.z - st.z);
            // Cover arrival hysteresis: hold calm cover once inside 0.55*s until drifting past 1.15*s or exposed
            if (aDist < s * 0.55 && !losClear) {
                controller.inCoverHold = true;
            } else if (aDist > s * 1.15 || losClear || anchorExposed) {
                controller.inCoverHold = false;
            }

            if (controller.inCoverHold) {
                desiredX = 0;
                desiredZ = 0;
                navGoal = null;
            } else if (aDist < s * 0.65 && losClear) {
                desiredX = -toPx * 0.65 + perpX * 0.35;
                desiredZ = -toPz * 0.65 + perpZ * 0.35;
                navGoal = null;
            } else {
                navGoal = controller.anchor;
                desiredX = ax;
                desiredZ = az;
            }
        } else if (controller.state === AI_STATES.FLANK) {
            controller.inCoverHold = false;
            const needNewFlank =
                !controller.anchor ||
                Math.hypot(controller.anchor.x - st.x, controller.anchor.z - st.z) < s * 0.75 ||
                Math.hypot(controller.anchor.x - delayedPlayer.x, controller.anchor.z - delayedPlayer.z) > preset.maxDistFactor * s * 1.35;
            if (needNewFlank) {
                controller.anchor = findFlankAnchor(
                    st,
                    delayedPlayer,
                    controller.flankSide,
                    preset,
                    walls,
                    stage,
                    st.radius
                );
            }
            navGoal = controller.anchor;
            const [fx, fz] = norm2D(controller.anchor.x - st.x, controller.anchor.z - st.z);
            desiredX = fx;
            desiredZ = fz;
        } else {
            controller.inCoverHold = false;
            controller.anchor = null;
            const minD = (controller.role === 'SKIRMISHER' ? preset.maxDistFactor * 0.9 : preset.minDistFactor) * s;
            const maxD = (controller.role === 'SKIRMISHER' ? preset.maxDistFactor * 1.25 : preset.maxDistFactor) * s;

            if (dist < minD) {
                desiredX = -toPx * 0.78 + perpX * 0.62;
                desiredZ = -toPz * 0.78 + perpZ * 0.62;
            } else if (dist > maxD) {
                navGoal = { x: delayedPlayer.x, z: delayedPlayer.z };
                desiredX = toPx * 0.80 + perpX * 0.45;
                desiredZ = toPz * 0.80 + perpZ * 0.45;
            } else {
                desiredX = perpX;
                desiredZ = perpZ;
            }
        }

        // Visibility Corner Graph detour cached at 0.20s intervals to prevent per-frame pathfinding spikes
        if (!navGoal || !navGraph) {
            controller.cachedWaypoints = null;
            controller.cachedGoal = null;
        } else {
            const goalMoved =
                !controller.cachedGoal ||
                Math.hypot(navGoal.x - controller.cachedGoal.x, navGoal.z - controller.cachedGoal.z) > s * 1.2;

            if (goalMoved || controller.pathCooldownTimer <= 0) {
                const detour = findDetourPath(navGraph, st.x, st.z, navGoal.x, navGoal.z);
                controller.cachedWaypoints = detour ? detour.waypoints : null;
                controller.cachedGoal = { x: navGoal.x, z: navGoal.z };
                controller.pathCooldownTimer = 0.20;
            } else if (controller.cachedWaypoints && controller.cachedWaypoints.length > 0) {
                // Skip reached corner nodes immediately between refreshes
                while (
                    controller.cachedWaypoints.length > 0 &&
                    Math.hypot(controller.cachedWaypoints[0].x - st.x, controller.cachedWaypoints[0].z - st.z) < s * 0.50
                ) {
                    controller.cachedWaypoints.shift();
                }
                if (hasWalkableLine(st.x, st.z, navGoal.x, navGoal.z, walls, stage, navGraph.clearance * 0.85)) {
                    controller.cachedWaypoints = null;
                }
            }

            if (controller.cachedWaypoints && controller.cachedWaypoints.length > 0) {
                const wp = controller.cachedWaypoints[0];
                const [wx, wz] = norm2D(wp.x - st.x, wp.z - st.z);
                desiredX = wx;
                desiredZ = wz;
            }
        }
        controller.debug.waypoints = controller.cachedWaypoints;

        // While seeking the heart, weave laterally and keep spacing from the player instead of running face-first
        if (controller.state === AI_STATES.SEEK_HEART && heartDist > s * 1.6 && dist < preset.maxDistFactor * s * 0.95) {
            const latSign = (perpX * desiredX + perpZ * desiredZ) >= 0 ? 1 : -1;
            const evadeLatX = perpX * latSign * 0.55;
            const evadeLatZ = perpZ * latSign * 0.55;
            const tooClose = dist < preset.minDistFactor * s ? 0.48 : 0.15;
            desiredX += evadeLatX - toPx * tooClose;
            desiredZ += evadeLatZ - toPz * tooClose;
        }

        // Mild shore avoidance unless wearing Underwater Armor or actively retreating
        if (st.armor !== 'underwater' && controller.state !== AI_STATES.RETREAT) {
            const shoreZ = getShoreZ(st.x, stage);
            if (st.z > shoreZ - s * 0.4) {
                desiredZ -= 0.65;
            }
        }

        // Projectile dodge vector (probability + cooldown gated so dodge feels human)
        controller.dodgeCooldown = Math.max(0, controller.dodgeCooldown - dt);
        if (controller.dodgeTimer > 0) {
            controller.dodgeTimer = Math.max(0, controller.dodgeTimer - dt);
        } else {
            controller.dodgeVec = [0, 0];
            if (controller.dodgeCooldown <= 0) {
                for (const b of activeBullets) {
                    if (b.ownerIsEnemy) continue;
                    const relX = st.x - b.x;
                    const relZ = st.z - b.z;
                    const bDist = Math.hypot(relX, relZ);
                    if (bDist > s * 5.2) continue;

                    const [bvx, bvz] = norm2D(b.vx, b.vz);
                    const proj = relX * bvx + relZ * bvz;
                    if (proj <= 0) continue;

                    const lateral = relX * (-bvz) + relZ * bvx;
                    if (Math.abs(lateral) < st.radius + s * 0.9) {
                        controller.dodgeCooldown = preset.dodgeCooldownSec;
                        if (Math.random() < preset.dodgeChance) {
                            const sign = lateral >= 0 ? 1 : -1;
                            controller.dodgeVec = [-bvz * sign * 1.25, bvx * sign * 1.25];
                            controller.dodgeTimer = 0.24;
                        }
                        break;
                    }
                }
            }
        }

        // Ally separation vector (1:N anti-overlap)
        let sepX = 0;
        let sepZ = 0;
        const sepDist = st.radius * 2.8;
        for (const other of allies) {
            if (!other || other === controller || other.unit.state.hp <= 0) continue;
            const dx = st.x - other.unit.state.x;
            const dz = st.z - other.unit.state.z;
            const d = Math.hypot(dx, dz);
            if (d > 1e-4 && d < sepDist) {
                const push = (sepDist - d) / sepDist;
                sepX += (dx / d) * push * 1.4;
                sepZ += (dz / d) * push * 1.4;
            }
        }

        const [rawX, rawZ, rawMag] = norm2D(
            desiredX + controller.dodgeVec[0] + sepX,
            desiredZ + controller.dodgeVec[1] + sepZ
        );

        let targetX = 0;
        let targetZ = 0;
        if (rawMag > 1e-4) {
            const [steeredX, steeredZ] = steerAroundWalls(st, rawX, rawZ, controller.strafeSign, walls, stage);
            targetX = steeredX;
            targetZ = steeredZ;
        }

        // Smooth velocity direction to eliminate rapid corner/dodge snapping jitter
        let mx = 0;
        let mz = 0;
        if (targetX === 0 && targetZ === 0) {
            controller.smoothMove[0] = 0;
            controller.smoothMove[1] = 0;
        } else {
            const blend = Math.min(1, dt * 11);
            controller.smoothMove[0] += (targetX - controller.smoothMove[0]) * blend;
            controller.smoothMove[1] += (targetZ - controller.smoothMove[1]) * blend;
            const [sx, sz, sMag] = norm2D(controller.smoothMove[0], controller.smoothMove[1]);
            mx = sMag > 0.05 ? sx : targetX;
            mz = sMag > 0.05 ? sz : targetZ;
        }

        controller.debug.moveVec = [mx, mz];
        controller.debug.dodgeVec = controller.dodgeVec;
        controller.debug.sepVec = [sepX, sepZ];

        const speedScale = preset.speedMult[controller.state] ?? 1.0;
        return { dirX: mx, dirZ: mz, speedScale };
    }

    function computeAimPoint(dt, delayedPlayer) {
        const st = unit.state;
        const weapon = WEAPONS[st.weapon] || WEAPONS.gun;
        const bSpeed = (weapon.bulletSpeedFactor || 14.5) * s * (st.isEnemy ? 0.5 : 1.0);
        const dist = Math.hypot(delayedPlayer.x - st.x, delayedPlayer.z - st.z);
        const tHit = (dist / Math.max(1, bSpeed)) * preset.leadFactor;

        let aimX = delayedPlayer.x + delayedPlayer.vx * tHit;
        let aimZ = delayedPlayer.z + delayedPlayer.vz * tHit;

        // Refresh aim error periodically (0.30s) and interpolate smoothly instead of jittering every frame
        controller.aimNoiseTimer -= dt;
        if (controller.aimNoiseTimer <= 0) {
            controller.aimNoiseTimer = 0.28 + Math.random() * 0.14;
            controller.targetAimNoiseDeg = (Math.random() * 2 - 1) * preset.aimNoiseDeg;
        }
        controller.currentAimNoiseDeg += (controller.targetAimNoiseDeg - controller.currentAimNoiseDeg) * Math.min(1, dt * 10);

        const [nx, nz, aLen] = norm2D(aimX - st.x, aimZ - st.z);
        const safeLen = Math.max(aLen, s * 1.2);
        const noiseRad = (controller.currentAimNoiseDeg * Math.PI) / 180;
        const cosN = Math.cos(noiseRad);
        const sinN = Math.sin(noiseRad);
        aimX = st.x + (nx * cosN - nz * sinN) * safeLen;
        aimZ = st.z + (nx * sinN + nz * cosN) * safeLen;

        controller.debug.aimPoint = { x: aimX, z: aimZ };
        return controller.debug.aimPoint;
    }

    function update(dt, player, allies, combat, walls, activeBullets, enableAnimations, navGraph = null, heartState = null) {
        const st = unit.state;
        if (st.hp <= 0) return;
        controller.simTime += dt;

        updatePainAndStuck(dt);
        const delayedPlayer = sampleDelayedPlayer(player.state);
        const losClear = hasLineOfSight(st.x, st.z, player.state.x, player.state.z, walls, stage);
        updateFSM(dt, player.state, losClear, heartState);

        if (
            (controller.state === AI_STATES.RELOAD_COVER ||
                controller.state === AI_STATES.SEEK_HEART ||
                controller.state === AI_STATES.RETREAT) &&
            st.weapon === 'gun' &&
            st.reloadTimer <= 0 &&
            st.ammo <= 0
        ) {
            combat.tryReload(unit);
        } else if (
            controller.state === AI_STATES.RELOAD_COVER &&
            st.weapon === 'gun' &&
            st.reloadTimer <= 0 &&
            st.ammo < WEAPONS.gun.maxAmmo
        ) {
            combat.tryReload(unit);
        }

        const { dirX, dirZ, speedScale } = computeMoveVector(
            dt,
            delayedPlayer,
            allies,
            activeBullets,
            walls,
            navGraph,
            heartState,
            losClear
        );
        const aimPoint = computeAimPoint(dt, delayedPlayer);

        unit.update(dt, dirX, dirZ, aimPoint, walls, false, enableAnimations, speedScale);

        const distToPlayer = Math.hypot(player.state.x - st.x, player.state.z - st.z);
        const maxShootRange = ((WEAPONS[st.weapon]?.bulletRangeFactor) || 16.0) * s;

        if (
            (controller.state === AI_STATES.COMMIT ||
                controller.state === AI_STATES.POKE ||
                controller.state === AI_STATES.FLANK ||
                controller.state === AI_STATES.SEEK_HEART ||
                controller.state === AI_STATES.RETREAT) &&
            st.attackCooldown <= 0 &&
            st.reloadTimer <= 0 &&
            losClear &&
            distToPlayer <= maxShootRange
        ) {
            combat.tryAttack(unit, player, walls);
        }

        controller.debug.state = controller.state;
        controller.debug.role = controller.role;
        controller.debug.hasAttackToken = controller.hasAttackToken;
        controller.debug.losClear = losClear;
        controller.debug.anchor = controller.anchor;
    }

    controller.reset = reset;
    controller.update = update;
    return controller;
}
