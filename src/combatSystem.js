import { GAME_CONSTANTS, WEAPONS } from './gameData.js';

export function segmentIntersectsAABB(x1, z1, x2, z2, minX, maxX, minZ, maxZ) {
    let t0 = 0;
    let t1 = 1;
    const dx = x2 - x1;
    const dz = z2 - z1;

    const checks = [
        [-dx, x1 - minX],
        [dx, maxX - x1],
        [-dz, z1 - minZ],
        [dz, maxZ - z1]
    ];

    for (const [p, q] of checks) {
        if (Math.abs(p) < 1e-8) {
            if (q < 0) return false;
        } else {
            const r = q / p;
            if (p < 0) {
                if (r > t1) return false;
                if (r > t0) t0 = r;
            } else {
                if (r < t0) return false;
                if (r < t1) t1 = r;
            }
        }
    }
    return t0 <= t1;
}

export function hasLineOfSight(x1, z1, x2, z2, walls, stage) {
    const cellHalf = stage.cellSize * 0.485;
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
 * Returns the closest hit distance along a ray (ox, oz) + t*(dx, dz) against all
 * wall cells and stage boundaries, clamped to maxDist.
 */
export function raycastWallsDistance(ox, oz, dx, dz, maxDist, walls, stage) {
    let minT = maxDist;

    // Stage outer boundary clip
    if (Math.abs(dx) > 1e-8) {
        const tx1 = (-stage.halfW - ox) / dx;
        const tx2 = (stage.halfW - ox) / dx;
        if (tx1 > 0 && tx1 < minT) minT = tx1;
        if (tx2 > 0 && tx2 < minT) minT = tx2;
    }
    if (Math.abs(dz) > 1e-8) {
        const tz1 = (-stage.halfD - oz) / dz;
        const tz2 = (stage.halfD - oz) / dz;
        if (tz1 > 0 && tz1 < minT) minT = tz1;
        if (tz2 > 0 && tz2 < minT) minT = tz2;
    }

    const cellHalf = stage.cellSize * 0.485;
    for (const wall of walls) {
        for (const c of wall.cells) {
            const minX = c.x - cellHalf;
            const maxX = c.x + cellHalf;
            const minZ = c.z - cellHalf;
            const maxZ = c.z + cellHalf;

            let t0 = 0;
            let t1 = minT;
            const checks = [
                [-dx, ox - minX],
                [dx, maxX - ox],
                [-dz, oz - minZ],
                [dz, maxZ - oz]
            ];
            let hit = true;
            for (const [p, q] of checks) {
                if (Math.abs(p) < 1e-8) {
                    if (q < 0) {
                        hit = false;
                        break;
                    }
                } else {
                    const r = q / p;
                    if (p < 0) {
                        if (r > t1) { hit = false; break; }
                        if (r > t0) t0 = r;
                    } else {
                        if (r < t0) { hit = false; break; }
                        if (r < t1) t1 = r;
                    }
                }
            }
            if (hit && t0 <= t1 && t0 >= 0 && t0 < minT) {
                minT = t0;
            }
        }
    }

    return minT;
}

/**
 * Multi-ray character visibility check (center + left/right shoulder offsets)
 * so peeking around wall corners feels natural without abrupt 1-pixel pop-in.
 */
export function hasCharacterLineOfSight(x1, z1, x2, z2, walls, stage, radius = 0) {
    if (hasLineOfSight(x1, z1, x2, z2, walls, stage)) {
        return true;
    }
    const dx = x2 - x1;
    const dz = z2 - z1;
    const dist = Math.hypot(dx, dz);
    if (dist < 1e-4 || radius <= 0) return false;

    const perpX = (-dz / dist) * radius * 0.55;
    const perpZ = (dx / dist) * radius * 0.55;
    return (
        hasLineOfSight(x1 + perpX, z1 + perpZ, x2 + perpX, z2 + perpZ, walls, stage) ||
        hasLineOfSight(x1 - perpX, z1 - perpZ, x2 - perpX, z2 - perpZ, walls, stage)
    );
}

/**
 * Shared detection rule used identically by both Player and Enemy:
 *  1) Successful Camouflage Armor hides the target (even inside proximity radius),
 *     until the target attacks (which breaks camouflage).
 *  2) If the target is currently attacking (attackRevealTimer > 0), immediately detected.
 *  3) Within 5x character width radius (unless blocked by a wall), unconditionally detected.
 *  4) Otherwise detected inside the viewer's frontal 90/120 deg vision cone + wall LoS.
 */
export function isTargetInVisionCone(viewer, target, walls, stage, fovDeg, maxRange) {
    const vs = viewer.state;
    const ts = target.state;

    if (ts.camoActive && ts.camoSuccess) {
        return false;
    }
    if (ts.attackRevealTimer > 0) {
        return true;
    }

    const dx = ts.x - vs.x;
    const dz = ts.z - vs.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 1e-4) return true;

    const proximityRadius = GAME_CONSTANTS.PROXIMITY_WIDTH_MULT * (2 * vs.radius);
    if (dist <= proximityRadius) {
        return hasCharacterLineOfSight(vs.x, vs.z, ts.x, ts.z, walls, stage, ts.radius);
    }

    if (dist > maxRange) return false;

    const [fx, fz] = viewer.getForwardVector();
    const dot = (fx * dx + fz * dz) / dist;
    const halfFovRad = ((fovDeg * 0.5) * Math.PI) / 180;
    if (dot < Math.cos(halfFovRad)) {
        return false;
    }

    return hasCharacterLineOfSight(vs.x, vs.z, ts.x, ts.z, walls, stage, ts.radius);
}

/**
 * Transitions vision FOV between 90 deg (base) and 120 deg (alert):
 * widens immediately on detection, and narrows back to 90 deg 5s after losing sight.
 */
export function updateVisionFovState(state, seesTarget, dt) {
    if (seesTarget) {
        state.visionFovDeg = GAME_CONSTANTS.VISION_FOV_ALERT_DEG;
        state.visionHoldTimer = GAME_CONSTANTS.VISION_ALERT_HOLD_SEC;
    } else if (state.visionHoldTimer > 0) {
        state.visionHoldTimer = Math.max(0, state.visionHoldTimer - dt);
        state.visionFovDeg = state.visionHoldTimer > 0
            ? GAME_CONSTANTS.VISION_FOV_ALERT_DEG
            : GAME_CONSTANTS.VISION_FOV_BASE_DEG;
    } else {
        state.visionFovDeg = GAME_CONSTANTS.VISION_FOV_BASE_DEG;
    }
}

function pointHitsWall(x, z, walls, stage, pad = 0) {
    const cellHalf = stage.cellSize * 0.485 + pad;
    for (const wall of walls) {
        for (const c of wall.cells) {
            if (x >= c.x - cellHalf && x <= c.x + cellHalf && z >= c.z - cellHalf && z <= c.z + cellHalf) {
                return true;
            }
        }
    }
    return false;
}

export function createCombatSystem(pc, app, stage, onFloatingEvent) {
    const device = app.graphicsDevice;
    const s = stage.cellSize;
    const fxRoot = new pc.Entity('CombatFXRoot');
    app.root.addChild(fxRoot);

    const makeMat = (color, emissive, opacity = 1) => {
        const mat = new pc.StandardMaterial();
        mat.diffuse = color;
        mat.emissive = emissive;
        mat.gloss = 0.1;
        if (opacity < 1) {
            mat.opacity = opacity;
            mat.blendType = pc.BLEND_NORMAL;
            mat.depthWrite = false;
        }
        mat.update();
        return mat;
    };

    const playerBulletMat = makeMat(new pc.Color(0.3, 0.95, 1.0), new pc.Color(0.2, 0.85, 1.0));
    const enemyBulletMat = makeMat(new pc.Color(1.0, 0.42, 0.28), new pc.Color(0.95, 0.28, 0.15));
    const bombProjMat = makeMat(new pc.Color(0.22, 0.22, 0.26), new pc.Color(0.85, 0.25, 0.05));
    const explosionMat = makeMat(new pc.Color(1.0, 0.62, 0.18), new pc.Color(1.0, 0.45, 0.10), 0.72);
    const slashMat = makeMat(new pc.Color(0.9, 0.98, 1.0), new pc.Color(0.55, 0.88, 1.0), 0.75);
    const blockSparkMat = makeMat(new pc.Color(0.45, 0.95, 1.0), new pc.Color(0.35, 0.90, 1.0), 0.85);

    const bulletMesh = pc.Mesh.fromGeometry(device, new pc.SphereGeometry({
        radius: s * 0.13,
        latitudeBands: 8,
        longitudeBands: 10
    }));
    const bombMesh = pc.Mesh.fromGeometry(device, new pc.SphereGeometry({
        radius: s * 0.18,
        latitudeBands: 10,
        longitudeBands: 12
    }));
    const fxSphereMesh = pc.Mesh.fromGeometry(device, new pc.SphereGeometry({
        radius: 1.0,
        latitudeBands: 10,
        longitudeBands: 14
    }));
    const slashMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(s * 0.55, s * 0.05, s * 0.22)
    }));

    // Keep persistent GPU buffers alive even when pools are empty
    for (const m of [bulletMesh, bombMesh, fxSphereMesh, slashMesh]) {
        if (typeof m.incRefCount === 'function') {
            m.incRefCount();
        }
    }

    const bullets = [];
    const bombs = [];
    const bursts = [];

    // Reusable entity pools (avoids entity.destroy() refCount drops & GC spikes)
    const bulletPool = { player: [], enemy: [] };
    const bombPool = [];
    const sphereBurstPool = new Map();
    const slashPool = [];

    function acquireBulletEntity(isEnemy) {
        const key = isEnemy ? 'enemy' : 'player';
        const pool = bulletPool[key];
        if (pool.length > 0) {
            const ent = pool.pop();
            ent.enabled = true;
            return ent;
        }
        const ent = new pc.Entity(isEnemy ? 'EnemyBullet' : 'PlayerBullet');
        ent.addComponent('render', {
            meshInstances: [new pc.MeshInstance(bulletMesh, isEnemy ? enemyBulletMat : playerBulletMat)],
            castShadows: false,
            receiveShadows: false
        });
        fxRoot.addChild(ent);
        return ent;
    }

    function releaseBulletEntity(ent, isEnemy) {
        ent.enabled = false;
        bulletPool[isEnemy ? 'enemy' : 'player'].push(ent);
    }

    function acquireBombEntity() {
        if (bombPool.length > 0) {
            const ent = bombPool.pop();
            ent.enabled = true;
            return ent;
        }
        const ent = new pc.Entity('ThrownBomb');
        ent.addComponent('render', {
            meshInstances: [new pc.MeshInstance(bombMesh, bombProjMat)],
            castShadows: false,
            receiveShadows: false
        });
        fxRoot.addChild(ent);
        return ent;
    }

    function acquireBurstEntity(isSlash, mat) {
        if (isSlash) {
            if (slashPool.length > 0) {
                const ent = slashPool.pop();
                ent.enabled = true;
                return ent;
            }
            const ent = new pc.Entity('MeleeSlash');
            ent.addComponent('render', {
                meshInstances: [new pc.MeshInstance(slashMesh, slashMat)],
                castShadows: false,
                receiveShadows: false
            });
            fxRoot.addChild(ent);
            return ent;
        }

        let pool = sphereBurstPool.get(mat);
        if (!pool) {
            pool = [];
            sphereBurstPool.set(mat, pool);
        }
        if (pool.length > 0) {
            const ent = pool.pop();
            ent.enabled = true;
            return ent;
        }
        const ent = new pc.Entity('CombatBurst');
        ent.addComponent('render', {
            meshInstances: [new pc.MeshInstance(fxSphereMesh, mat)],
            castShadows: false,
            receiveShadows: false
        });
        fxRoot.addChild(ent);
        return ent;
    }

    function releaseBurst(fx) {
        fx.entity.enabled = false;
        if (fx.isSlash) {
            slashPool.push(fx.entity);
        } else {
            let pool = sphereBurstPool.get(fx.mat);
            if (!pool) {
                pool = [];
                sphereBurstPool.set(fx.mat, pool);
            }
            pool.push(fx.entity);
        }
    }

    function emitEvent(x, z, text, kind) {
        if (onFloatingEvent) {
            onFloatingEvent(x, z, text, kind);
        }
    }

    function spawnBurst(x, y, z, startScale, endScale, duration, mat) {
        const entity = acquireBurstEntity(false, mat);
        entity.setLocalPosition(x, y, z);
        entity.setLocalScale(startScale, startScale, startScale);
        bursts.push({ entity, mat, isSlash: false, startScale, endScale, age: 0, duration });
    }

    function applyDamage(target, baseDamage) {
        const absorbed = target.state.armor === 'standard' ? 2 : 0;
        const dmg = Math.max(0, baseDamage - absorbed);
        target.state.hp = Math.max(0, target.state.hp - dmg);
        target.triggerHitFlash();
        const label = absorbed > 0 ? `-${dmg} (갑옷 -${absorbed})` : `-${dmg}`;
        emitEvent(target.state.x, target.state.z, label, target.state.isEnemy ? 'hit-enemy' : 'hit-player');
        return dmg;
    }

    function tryReload(unit) {
        if (unit.state.weapon !== 'gun') return false;
        if (unit.state.reloadTimer > 0) return false;
        if (unit.state.ammo >= WEAPONS.gun.maxAmmo) return false;
        unit.state.reloadTimer = WEAPONS.gun.reloadTime;
        emitEvent(unit.state.x, unit.state.z, '재장전 중...', 'info');
        return true;
    }

    function onAttackFired(attacker, defender) {
        attacker.breakCamo();
        attacker.state.attackRevealTimer = GAME_CONSTANTS.ATTACK_REVEAL_SEC;
        if (defender && defender.state.hp > 0) {
            defender.faceToward(attacker.state.x, attacker.state.z);
            updateVisionFovState(defender.state, true, 0);
        }
    }

    function tryAttack(attacker, defender, walls) {
        const st = attacker.state;
        if (st.hp <= 0 || st.attackCooldown > 0 || st.reloadTimer > 0 || st.guarding) {
            return { fired: false, reason: 'busy' };
        }

        const weapon = WEAPONS[st.weapon] || WEAPONS.fist;
        const [fx, fz] = attacker.getForwardVector();

        if (weapon.id === 'gun') {
            if (st.ammo <= 0) {
                emitEvent(st.x, st.z, '탄약 부족! (N 재장전)', 'warn');
                st.attackCooldown = 0.25;
                return { fired: false, reason: 'empty' };
            }
            st.ammo -= 1;
            st.attackCooldown = weapon.cooldown;

            let shootX = fx;
            let shootZ = fz;

            // 8-direction keyboard aim assist: if enemy is within +-20 deg with clear LoS, fire straight at enemy
            if (!st.isEnemy && defender && defender.state.hp > 0 && !(defender.state.camoActive && defender.state.camoSuccess)) {
                const dx = defender.state.x - st.x;
                const dz = defender.state.z - st.z;
                const dist = Math.hypot(dx, dz);
                if (dist > 1e-4 && dist <= weapon.bulletRangeFactor * s * 1.05) {
                    const dot = (fx * dx + fz * dz) / dist;
                    const cosAssist = Math.cos((GAME_CONSTANTS.PLAYER_AIM_ASSIST_DEG * Math.PI) / 180);
                    if (dot >= cosAssist && hasLineOfSight(st.x, st.z, defender.state.x, defender.state.z, walls, stage)) {
                        shootX = dx / dist;
                        shootZ = dz / dist;
                    }
                }
            }

            const spawnX = st.x + shootX * (st.radius + s * 0.14);
            const spawnZ = st.z + shootZ * (st.radius + s * 0.14);
            const bEntity = acquireBulletEntity(st.isEnemy);
            bEntity.setLocalPosition(spawnX, s * 0.52, spawnZ);

            const bSpeed = weapon.bulletSpeedFactor * s;
            bullets.push({
                entity: bEntity,
                ownerIsEnemy: st.isEnemy,
                x: spawnX,
                z: spawnZ,
                vx: shootX * bSpeed,
                vz: shootZ * bSpeed,
                traveled: 0,
                maxDist: weapon.bulletRangeFactor * s,
                damage: weapon.damage
            });
            onAttackFired(attacker, defender);
            return { fired: true, weapon: 'gun' };
        }

        if (weapon.id === 'sword' || weapon.id === 'fist') {
            st.attackCooldown = weapon.cooldown;
            st.swingTimer = 0.18;

            const slashEnt = acquireBurstEntity(true, slashMat);
            slashEnt.setLocalPosition(st.x + fx * s * 0.65, s * 0.48, st.z + fz * s * 0.65);
            slashEnt.setLocalEulerAngles(0, st.facingDeg, 0);
            const scale = weapon.id === 'sword' ? 1.15 : 0.72;
            slashEnt.setLocalScale(scale, 1, scale);
            bursts.push({ entity: slashEnt, mat: slashMat, isSlash: true, startScale: scale, endScale: scale * 1.2, age: 0, duration: 0.13, keepScaleY: true });

            if (defender && defender.state.hp > 0) {
                const dx = defender.state.x - st.x;
                const dz = defender.state.z - st.z;
                const dist = Math.hypot(dx, dz);
                const maxReach = weapon.rangeFactor * s + defender.state.radius;
                if (dist <= maxReach) {
                    const cosHalf = Math.cos(((weapon.arcDeg * 0.5) * Math.PI) / 180);
                    const dot = dist < 1e-4 ? 1 : (dx / dist) * fx + (dz / dist) * fz;
                    if (dot >= cosHalf && hasLineOfSight(st.x, st.z, defender.state.x, defender.state.z, walls, stage)) {
                        applyDamage(defender, weapon.damage);
                    }
                }
            }
            onAttackFired(attacker, defender);
            return { fired: true, weapon: weapon.id };
        }

        if (weapon.id === 'bomb') {
            const startX = st.x + fx * s * 0.35;
            const startZ = st.z + fz * s * 0.35;
            const targetDist = weapon.throwDistFactor * s;
            const endX = Math.max(-stage.halfW + s * 0.4, Math.min(stage.halfW - s * 0.4, st.x + fx * targetDist));
            const endZ = Math.max(-stage.halfD + s * 0.4, Math.min(stage.halfD - s * 0.4, st.z + fz * targetDist));

            const bombEnt = acquireBombEntity();
            bombEnt.setLocalPosition(startX, s * 0.6, startZ);

            bombs.push({
                entity: bombEnt,
                ownerIsEnemy: st.isEnemy,
                startX,
                startZ,
                endX,
                endZ,
                age: 0,
                duration: weapon.flightTime,
                radius: weapon.explosionRadiusFactor * s,
                damage: weapon.damage
            });

            st.weapon = 'fist';
            st.attackCooldown = 0.25;
            attacker.syncVisualEquipment();
            emitEvent(st.x, st.z, '폭탄 투척! (주먹 전환)', 'info');
            onAttackFired(attacker, defender);
            return { fired: true, weapon: 'bomb' };
        }

        return { fired: false };
    }

    function clearAll() {
        for (const b of bullets) releaseBulletEntity(b.entity, b.ownerIsEnemy);
        for (const bm of bombs) {
            bm.entity.enabled = false;
            bombPool.push(bm.entity);
        }
        for (const fx of bursts) releaseBurst(fx);
        bullets.length = 0;
        bombs.length = 0;
        bursts.length = 0;
    }

    function update(dt, player, enemy, walls) {
        // 1. Update bullets
        for (let i = bullets.length - 1; i >= 0; i--) {
            const b = bullets[i];
            const stepX = b.vx * dt;
            const stepZ = b.vz * dt;
            b.x += stepX;
            b.z += stepZ;
            b.traveled += Math.hypot(stepX, stepZ);
            b.entity.setLocalPosition(b.x, s * 0.52, b.z);

            let remove = false;
            if (
                b.traveled >= b.maxDist ||
                Math.abs(b.x) > stage.halfW ||
                Math.abs(b.z) > stage.halfD ||
                pointHitsWall(b.x, b.z, walls, stage, s * 0.05)
            ) {
                spawnBurst(b.x, s * 0.5, b.z, s * 0.12, s * 0.28, 0.12, slashMat);
                remove = true;
            } else {
                const target = b.ownerIsEnemy ? player : enemy;
                if (target && target.state.hp > 0) {
                    const dist = Math.hypot(b.x - target.state.x, b.z - target.state.z);
                    if (dist <= target.state.radius + s * 0.14) {
                        let blocked = false;
                        if (target.state.guarding && target.state.weapon === 'sword') {
                            const [tx, tz] = target.getForwardVector();
                            const bMag = Math.hypot(b.vx, b.vz) || 1;
                            const dot = (-b.vx / bMag) * tx + (-b.vz / bMag) * tz;
                            if (dot >= Math.cos((70 * Math.PI) / 180)) {
                                blocked = true;
                            }
                        }

                        if (blocked) {
                            spawnBurst(b.x, s * 0.55, b.z, s * 0.16, s * 0.45, 0.16, blockSparkMat);
                            emitEvent(target.state.x, target.state.z, '총알 방어!', 'block');
                        } else {
                            applyDamage(target, b.damage);
                        }
                        remove = true;
                    }
                }
            }

            if (remove) {
                releaseBulletEntity(b.entity, b.ownerIsEnemy);
                bullets.splice(i, 1);
            }
        }

        // 2. Update arcing bombs
        for (let i = bombs.length - 1; i >= 0; i--) {
            const bm = bombs[i];
            bm.age += dt;
            const t = Math.min(1, bm.age / bm.duration);
            const curX = bm.startX + (bm.endX - bm.startX) * t;
            const curZ = bm.startZ + (bm.endZ - bm.startZ) * t;
            const arcY = s * 0.6 + Math.sin(t * Math.PI) * s * 2.1;
            bm.entity.setLocalPosition(curX, arcY, curZ);

            const hitWallEarly = t > 0.15 && t < 0.96 && pointHitsWall(curX, curZ, walls, stage, s * 0.08);
            if (t >= 1 || hitWallEarly) {
                spawnBurst(curX, s * 0.4, curZ, s * 0.35, bm.radius, 0.34, explosionMat);

                const victim = bm.ownerIsEnemy ? player : enemy;
                if (victim && victim.state.hp > 0) {
                    const dist = Math.hypot(victim.state.x - curX, victim.state.z - curZ);
                    if (dist <= bm.radius + victim.state.radius * 0.5) {
                        applyDamage(victim, bm.damage);
                    }
                }

                bm.entity.enabled = false;
                bombPool.push(bm.entity);
                bombs.splice(i, 1);
            }
        }

        // 3. Update visual bursts
        for (let i = bursts.length - 1; i >= 0; i--) {
            const fx = bursts[i];
            fx.age += dt;
            const t = Math.min(1, fx.age / fx.duration);
            const sc = fx.startScale + (fx.endScale - fx.startScale) * t;
            fx.entity.setLocalScale(sc, fx.keepScaleY ? 1 : sc, sc);
            if (t >= 1) {
                releaseBurst(fx);
                bursts.splice(i, 1);
            }
        }
    }

    return {
        tryAttack,
        tryReload,
        clearAll,
        update
    };
}
