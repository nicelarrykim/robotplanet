import { WEAPONS } from './gameData.js';
import { hasLineOfSight } from './combatSystem.js';

/**
 * AI controller for the enemy robot.
 * Respects player's Camouflage Armor (50% hidden -> patrols without chasing/attacking)
 * and uses weapon-specific tactics + wall avoidance steering.
 */
export function createEnemyAI(stage) {
    let wanderTargetX = 0;
    let wanderTargetZ = 0;
    let wanderTimer = 0;
    let guardTimer = 0;
    let strafeSign = 1;
    let strafeTimer = 1.5;

    function pickWanderPoint() {
        wanderTargetX = (Math.random() - 0.5) * stage.width * 0.72;
        wanderTargetZ = (Math.random() - 0.5) * stage.depth * 0.75;
        wanderTimer = 1.6 + Math.random() * 1.6;
    }

    function reset() {
        pickWanderPoint();
        guardTimer = 0;
        strafeTimer = 1.2 + Math.random();
        strafeSign = Math.random() < 0.5 ? -1 : 1;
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

        // Test angled feelers to smoothly walk around 1자 / 꺾인 walls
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

    function update(dt, enemy, player, combat, walls) {
        const es = enemy.state;
        const ps = player.state;
        if (es.hp <= 0 || ps.hp <= 0) {
            return { dirX: 0, dirZ: 0, guardHeld: false };
        }

        // Enemy randomly uses camo armor if equipped and cooled down
        if (es.armor === 'camo' && es.camoCooldown <= 0 && !es.camoActive && Math.random() < dt * 0.4) {
            enemy.activateCamo();
        }

        // Check if player successfully camouflaged -> enemy cannot see player!
        const playerHidden = ps.camoActive && ps.camoSuccess;
        if (playerHidden) {
            wanderTimer -= dt;
            if (wanderTimer <= 0 || Math.hypot(wanderTargetX - es.x, wanderTargetZ - es.z) < stage.cellSize) {
                pickWanderPoint();
            }
            const [wx, wz] = steerAroundWalls(es.x, es.z, wanderTargetX - es.x, wanderTargetZ - es.z, walls);
            return { dirX: wx, dirZ: wz, guardHeld: false };
        }

        // Combat steering toward player
        const s = stage.cellSize;
        const dx = ps.x - es.x;
        const dz = ps.z - es.z;
        const dist = Math.hypot(dx, dz) || 0.001;
        const toPlayerX = dx / dist;
        const toPlayerZ = dz / dist;
        const los = hasLineOfSight(es.x, es.z, ps.x, ps.z, walls, stage);

        strafeTimer -= dt;
        if (strafeTimer <= 0) {
            strafeSign = -strafeSign;
            strafeTimer = 1.1 + Math.random() * 1.4;
        }

        let moveX = toPlayerX;
        let moveZ = toPlayerZ;
        let guardHeld = false;

        if (es.weapon === 'gun') {
            if (es.ammo <= 0 && es.reloadTimer <= 0) {
                combat.tryReload(enemy);
            }

            const idealMin = s * 6.5;
            const idealMax = s * 10.5;
            if (!los || dist > idealMax) {
                moveX = toPlayerX + (-toPlayerZ) * 0.25 * strafeSign;
                moveZ = toPlayerZ + toPlayerX * 0.25 * strafeSign;
            } else if (dist < idealMin) {
                moveX = -toPlayerX * 0.7 + (-toPlayerZ) * 0.65 * strafeSign;
                moveZ = -toPlayerZ * 0.7 + toPlayerX * 0.65 * strafeSign;
            } else {
                // Strafe while firing
                moveX = (-toPlayerZ) * strafeSign * 0.7 + toPlayerX * 0.15;
                moveZ = toPlayerX * strafeSign * 0.7 + toPlayerZ * 0.15;
            }

            // Face player & shoot when aligned and clear LOS
            const [fx, fz] = enemy.getForwardVector();
            const aimDot = fx * toPlayerX + fz * toPlayerZ;
            if (los && dist <= WEAPONS.gun.bulletRangeFactor * s * 0.92 && es.ammo > 0) {
                // Turn toward player to fire accurately
                if (aimDot < 0.92) {
                    moveX = toPlayerX * 0.25;
                    moveZ = toPlayerZ * 0.25;
                } else {
                    combat.tryAttack(enemy, player, walls);
                }
            }
        } else if (es.weapon === 'sword') {
            if (guardTimer > 0) {
                guardTimer -= dt;
                guardHeld = true;
                // Face player while guarding
                moveX = toPlayerX;
                moveZ = toPlayerZ;
            } else {
                // Occasionally raise sword guard when player has gun and is shooting at medium range
                if (ps.weapon === 'gun' && los && dist > s * 3.5 && dist < s * 12 && Math.random() < dt * 0.65) {
                    guardTimer = 0.55;
                    guardHeld = true;
                    moveX = toPlayerX;
                    moveZ = toPlayerZ;
                } else {
                    moveX = toPlayerX;
                    moveZ = toPlayerZ;
                    if (dist <= WEAPONS.sword.rangeFactor * s * 0.95 && los) {
                        combat.tryAttack(enemy, player, walls);
                    }
                }
            }
        } else if (es.weapon === 'bomb') {
            const throwReach = WEAPONS.bomb.throwDistFactor * s;
            if (los && dist <= throwReach * 1.05 && dist >= s * 2.5) {
                const [fx, fz] = enemy.getForwardVector();
                if (fx * toPlayerX + fz * toPlayerZ > 0.90) {
                    combat.tryAttack(enemy, player, walls);
                }
            }
            moveX = toPlayerX;
            moveZ = toPlayerZ;
        } else {
            // Fist melee chase
            moveX = toPlayerX;
            moveZ = toPlayerZ;
            if (dist <= WEAPONS.fist.rangeFactor * s * 0.95 && los) {
                combat.tryAttack(enemy, player, walls);
            }
        }

        if (!guardHeld) {
            const [sx, sz] = steerAroundWalls(es.x, es.z, moveX, moveZ, walls);
            return { dirX: sx, dirZ: sz, guardHeld: false };
        }
        return { dirX: moveX, dirZ: moveZ, guardHeld: true };
    }

    return {
        reset,
        update
    };
}
