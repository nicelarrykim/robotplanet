import { GAME_CONSTANTS, WEAPONS } from './gameData.js';
import { hasLineOfSight, isTargetInVisionCone, updateVisionFovState } from './combatSystem.js';

/**
 * Fair, stealth-based enemy AI:
 *  - Base frontal FOV is 90 deg; widens to 120 deg when spotting player,
 *    and shrinks back to 90 deg 5 seconds after losing sight.
 *  - Turning its back means the player is NOT detected even at close range.
 *  - Tracks Last Known Position (LKP) when sight is lost, searches briefly, then patrols.
 */
export function createEnemyAI(stage) {
    let patrolX = 0;
    let patrolZ = 0;
    let patrolTimer = 0;

    let hasLastKnown = false;
    let lastKnownX = 0;
    let lastKnownZ = 0;
    let lkpSearchTimer = 0;
    let lkpSuppressShots = 0;
    let lkpSweepBaseDeg = 0;
    let lkpSweepSet = false;

    let aimX = 0;
    let aimZ = 0;
    let aimInitialized = false;

    let burstShotsLeft = 0;
    let burstPauseTimer = 0;
    let meleeWindup = 0;
    let retreatTimer = 0;
    let guardTimer = 0;
    let strafeSign = 1;
    let strafeTimer = 1.5;
    let sweepTime = 0;

    function pickPatrolPoint(biasCenter = false) {
        if (biasCenter) {
            patrolX = (Math.random() - 0.5) * stage.width * 0.32;
            patrolZ = (Math.random() - 0.5) * stage.depth * 0.45;
        } else {
            patrolX = (Math.random() - 0.5) * stage.width * 0.72;
            patrolZ = (Math.random() - 0.5) * stage.depth * 0.72;
        }
        patrolTimer = 2.0 + Math.random() * 1.6;
    }

    function reset() {
        pickPatrolPoint(true);
        hasLastKnown = false;
        lkpSearchTimer = 0;
        lkpSuppressShots = 0;
        lkpSweepSet = false;
        aimInitialized = false;
        burstShotsLeft = 2 + Math.floor(Math.random() * 2);
        burstPauseTimer = 0.4;
        meleeWindup = 0;
        retreatTimer = 0;
        guardTimer = 0;
        strafeTimer = 1.3 + Math.random();
        strafeSign = Math.random() < 0.5 ? -1 : 1;
        sweepTime = 0;
    }

    function steerAroundWalls(ex, ez, desiredX, desiredZ, walls) {
        const mag = Math.hypot(desiredX, desiredZ);
        if (mag < 1e-4) return [0, 0];
        const nx = desiredX / mag;
        const nz = desiredZ / mag;

        const probeDist = stage.cellSize * 1.35;
        if (hasLineOfSight(ex, ez, ex + nx * probeDist, ez + nz * probeDist, walls, stage)) {
            return [nx, nz];
        }

        const angles = [40, -40, 75, -75, 115, -115];
        const baseRad = Math.atan2(nx, nz);
        for (const deg of angles) {
            const a = baseRad + (deg * Math.PI) / 180;
            const tx = Math.sin(a);
            const tz = Math.cos(a);
            if (hasLineOfSight(ex, ez, ex + tx * probeDist, ez + tz * probeDist, walls, stage)) {
                return [tx, tz];
            }
        }
        return [nx, nz];
    }

    function rotateVec(x, z, deg) {
        const rad = (deg * Math.PI) / 180;
        const c = Math.cos(rad);
        const s = Math.sin(rad);
        return [x * c - z * s, x * s + z * c];
    }

    function update(dt, enemy, player, combat, walls) {
        const es = enemy.state;
        const ps = player.state;
        if (es.hp <= 0 || ps.hp <= 0) {
            return { dirX: 0, dirZ: 0, guardHeld: false, lookDir: null, seesPlayer: false, hasLastKnown: false };
        }

        const s = stage.cellSize;
        sweepTime += dt;
        if (burstPauseTimer > 0) burstPauseTimer = Math.max(0, burstPauseTimer - dt);
        if (retreatTimer > 0) retreatTimer = Math.max(0, retreatTimer - dt);

        strafeTimer -= dt;
        if (strafeTimer <= 0) {
            strafeSign = -strafeSign;
            strafeTimer = 1.2 + Math.random() * 1.4;
        }

        if (es.armor === 'camo' && es.camoCooldown <= 0 && !es.camoActive && Math.random() < dt * 0.35) {
            enemy.activateCamo();
        }

        const maxRange = s * GAME_CONSTANTS.VISION_RANGE_FACTOR;
        const playerCamoHidden = ps.camoActive && ps.camoSuccess;
        const seesPlayer = !playerCamoHidden && isTargetInVisionCone(enemy, player, walls, stage, es.visionFovDeg, maxRange);

        // Update 90 deg <-> 120 deg (5s hold) vision state
        updateVisionFovState(es, seesPlayer, dt);

        if (playerCamoHidden) {
            hasLastKnown = false;
            aimInitialized = false;
        } else if (seesPlayer) {
            hasLastKnown = true;
            lastKnownX = ps.x;
            lastKnownZ = ps.z;
            lkpSearchTimer = 1.4;
            lkpSuppressShots = 2;
            lkpSweepSet = false;

            if (!aimInitialized) {
                aimX = ps.x;
                aimZ = ps.z;
                aimInitialized = true;
            } else {
                const lagFactor = Math.min(1, dt * 4.2);
                aimX += (ps.x - aimX) * lagFactor;
                aimZ += (ps.z - aimZ) * lagFactor;
            }
        }

        // 1. Player NOT in frontal vision -> Investigate Last Known Position or Patrol
        if (!seesPlayer) {
            meleeWindup = 0;
            guardTimer = 0;

            if (hasLastKnown) {
                const dx = lastKnownX - es.x;
                const dz = lastKnownZ - es.z;
                const distLkp = Math.hypot(dx, dz) || 0.001;

                if (
                    es.weapon === 'gun' &&
                    es.ammo > 0 &&
                    lkpSuppressShots > 0 &&
                    burstPauseTimer <= 0 &&
                    distLkp > s * 1.6 &&
                    distLkp <= WEAPONS.gun.bulletRangeFactor * s * 0.9 &&
                    hasLineOfSight(es.x, es.z, lastKnownX, lastKnownZ, walls, stage)
                ) {
                    const [fx, fz] = enemy.getForwardVector();
                    const dot = (fx * dx + fz * dz) / distLkp;
                    if (dot > 0.92) {
                        const res = combat.tryAttack(enemy, player, walls);
                        if (res.fired) {
                            lkpSuppressShots -= 1;
                            if (lkpSuppressShots <= 0) burstPauseTimer = 0.85;
                        }
                    }
                }

                if (distLkp > s * 1.15) {
                    const [sx, sz] = steerAroundWalls(es.x, es.z, dx, dz, walls);
                    const [lx, lz] = rotateVec(sx, sz, Math.sin(sweepTime * 2.0) * 14);
                    return { dirX: sx, dirZ: sz, guardHeld: false, lookDir: [lx, lz], seesPlayer: false, hasLastKnown: true };
                }

                lkpSearchTimer -= dt;
                if (lkpSearchTimer > 0) {
                    if (!lkpSweepSet) {
                        lkpSweepBaseDeg = es.facingDeg;
                        lkpSweepSet = true;
                    }
                    const baseRad = (lkpSweepBaseDeg * Math.PI) / 180;
                    const [lx, lz] = rotateVec(Math.sin(baseRad), Math.cos(baseRad), Math.sin(sweepTime * 3.2) * 55);
                    return { dirX: 0, dirZ: 0, guardHeld: false, lookDir: [lx, lz], seesPlayer: false, hasLastKnown: true };
                }
                hasLastKnown = false;
                pickPatrolPoint(false);
            }

            if (es.weapon === 'gun' && es.ammo < 6 && es.reloadTimer <= 0) {
                combat.tryReload(enemy);
            }
            patrolTimer -= dt;
            if (patrolTimer <= 0 || Math.hypot(patrolX - es.x, patrolZ - es.z) < s * 1.1) {
                pickPatrolPoint(false);
            }
            const [pxDir, pzDir] = steerAroundWalls(es.x, es.z, patrolX - es.x, patrolZ - es.z, walls);
            const [lx, lz] = rotateVec(pxDir, pzDir, Math.sin(sweepTime * 1.6) * 16);
            return { dirX: pxDir, dirZ: pzDir, guardHeld: false, lookDir: [lx, lz], seesPlayer: false, hasLastKnown: false };
        }

        // 2. Player IS in frontal vision -> Balanced Combat
        const dx = aimX - es.x;
        const dz = aimZ - es.z;
        const distAim = Math.hypot(dx, dz) || 0.001;
        const toAimX = dx / distAim;
        const toAimZ = dz / distAim;
        const realDist = Math.hypot(ps.x - es.x, ps.z - es.z);

        let moveX = toAimX;
        let moveZ = toAimZ;
        let lookDir = [toAimX, toAimZ];
        let guardHeld = false;

        if (es.weapon === 'gun') {
            if (es.ammo <= 0 && es.reloadTimer <= 0) {
                combat.tryReload(enemy);
            }

            const idealMin = s * 7.2;
            const idealMax = s * 11.2;
            if (realDist > idealMax) {
                moveX = toAimX + (-toAimZ) * 0.35 * strafeSign;
                moveZ = toAimZ + toAimX * 0.35 * strafeSign;
            } else if (realDist < idealMin) {
                moveX = -toAimX * 0.8 + (-toAimZ) * 0.55 * strafeSign;
                moveZ = -toAimZ * 0.8 + toAimX * 0.55 * strafeSign;
            } else {
                moveX = (-toAimZ) * strafeSign * 0.8 + toAimX * 0.1;
                moveZ = toAimX * strafeSign * 0.8 + toAimZ * 0.1;
            }

            if (es.ammo > 0 && burstPauseTimer <= 0 && realDist <= WEAPONS.gun.bulletRangeFactor * s * 0.92) {
                const spreadDeg = (Math.random() - 0.5) * 14;
                const [aimSpreadX, aimSpreadZ] = rotateVec(toAimX, toAimZ, spreadDeg);
                lookDir = [aimSpreadX, aimSpreadZ];
                const [fx, fz] = enemy.getForwardVector();
                const aimDot = fx * aimSpreadX + fz * aimSpreadZ;

                if (aimDot >= 0.94) {
                    const res = combat.tryAttack(enemy, player, walls);
                    if (res.fired) {
                        burstShotsLeft -= 1;
                        if (burstShotsLeft <= 0) {
                            burstShotsLeft = 2 + Math.floor(Math.random() * 2);
                            burstPauseTimer = 0.75 + Math.random() * 0.4;
                        }
                    }
                }
            }
        } else if (es.weapon === 'sword') {
            if (guardTimer > 0) {
                guardTimer -= dt;
                guardHeld = true;
            } else if (retreatTimer > 0) {
                moveX = -toAimX * 0.65 + (-toAimZ) * 0.75 * strafeSign;
                moveZ = -toAimZ * 0.65 + toAimX * 0.75 * strafeSign;
                lookDir = null;
            } else if (ps.weapon === 'gun' && realDist > s * 4.0 && realDist < s * 12.0 && Math.random() < dt * 0.55) {
                guardTimer = 0.6;
                guardHeld = true;
            } else {
                const swordReach = WEAPONS.sword.rangeFactor * s * 0.95;
                if (realDist <= swordReach) {
                    meleeWindup += dt;
                    if (meleeWindup >= 0.22) {
                        const res = combat.tryAttack(enemy, player, walls);
                        if (res.fired) {
                            meleeWindup = 0;
                            retreatTimer = 0.65 + Math.random() * 0.35;
                        }
                    }
                    moveX = toAimX * 0.3;
                    moveZ = toAimZ * 0.3;
                } else {
                    meleeWindup = 0;
                    moveX = toAimX + (-toAimZ) * 0.25 * strafeSign;
                    moveZ = toAimZ + toAimX * 0.25 * strafeSign;
                }
            }
        } else if (es.weapon === 'bomb') {
            const throwReach = WEAPONS.bomb.throwDistFactor * s;
            if (realDist <= throwReach * 1.02 && realDist >= s * 2.8) {
                meleeWindup += dt;
                const [fx, fz] = enemy.getForwardVector();
                if (fx * toAimX + fz * toAimZ > 0.92 && meleeWindup >= 0.38) {
                    combat.tryAttack(enemy, player, walls);
                    meleeWindup = 0;
                    retreatTimer = 0.6;
                }
                moveX = toAimX * 0.25;
                moveZ = toAimZ * 0.25;
            } else {
                moveX = toAimX;
                moveZ = toAimZ;
            }
        } else {
            if (retreatTimer > 0) {
                moveX = -toAimX * 0.6 + (-toAimZ) * 0.8 * strafeSign;
                moveZ = -toAimZ * 0.6 + toAimX * 0.8 * strafeSign;
                lookDir = null;
            } else {
                const fistReach = WEAPONS.fist.rangeFactor * s * 0.95;
                if (realDist <= fistReach) {
                    meleeWindup += dt;
                    if (meleeWindup >= 0.20) {
                        const res = combat.tryAttack(enemy, player, walls);
                        if (res.fired) {
                            meleeWindup = 0;
                            retreatTimer = 0.6 + Math.random() * 0.3;
                        }
                    }
                    moveX = toAimX * 0.3;
                    moveZ = toAimZ * 0.3;
                } else {
                    meleeWindup = 0;
                    moveX = toAimX + (-toAimZ) * 0.25 * strafeSign;
                    moveZ = toAimZ + toAimX * 0.25 * strafeSign;
                }
            }
        }

        if (!guardHeld) {
            const [sx, sz] = steerAroundWalls(es.x, es.z, moveX, moveZ, walls);
            return { dirX: sx, dirZ: sz, guardHeld: false, lookDir, seesPlayer: true, hasLastKnown: true };
        }
        return { dirX: moveX, dirZ: moveZ, guardHeld: true, lookDir, seesPlayer: true, hasLastKnown: true };
    }

    return {
        reset,
        update
    };
}
