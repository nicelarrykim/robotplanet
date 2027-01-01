import { WEAPONS } from './gameData.js';

export function segmentIntersectsAABB(x1, z1, x2, z2, minX, maxX, minZ, maxZ) {
    let t0 = 0;
    let t1 = 1;
    const dx = x2 - x1;
    const dz = z2 - z1;

    if (dx > -1e-8 && dx < 1e-8) {
        if (x1 < minX || x1 > maxX) return false;
    } else {
        const invDx = 1 / dx;
        let r0 = (minX - x1) * invDx;
        let r1 = (maxX - x1) * invDx;
        if (r0 > r1) {
            const tmp = r0;
            r0 = r1;
            r1 = tmp;
        }
        if (r0 > t0) t0 = r0;
        if (r1 < t1) t1 = r1;
        if (t0 > t1) return false;
    }

    if (dz > -1e-8 && dz < 1e-8) {
        if (z1 < minZ || z1 > maxZ) return false;
    } else {
        const invDz = 1 / dz;
        let r0 = (minZ - z1) * invDz;
        let r1 = (maxZ - z1) * invDz;
        if (r0 > r1) {
            const tmp = r0;
            r0 = r1;
            r1 = tmp;
        }
        if (r0 > t0) t0 = r0;
        if (r1 < t1) t1 = r1;
        if (t0 > t1) return false;
    }

    return true;
}

export function hasLineOfSight(x1, z1, x2, z2, walls, stage) {
    const cellHalf = (stage.wallCellSize || stage.cellSize) * 0.485;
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

export function pointHitsWall(x, z, walls, stage, pad = 0) {
    const cellHalf = (stage.wallCellSize || stage.cellSize) * 0.485 + pad;
    for (let w = 0; w < walls.length; w++) {
        const wall = walls[w];
        const b = wall.bounds;
        if (b && (x < b.minX - cellHalf || x > b.maxX + cellHalf || z < b.minZ - cellHalf || z > b.maxZ + cellHalf)) {
            continue;
        }
        const cells = wall.cells;
        for (let i = 0; i < cells.length; i++) {
            const c = cells[i];
            if (x >= c.x - cellHalf && x <= c.x + cellHalf && z >= c.z - cellHalf && z <= c.z + cellHalf) {
                return true;
            }
        }
    }
    return false;
}

export function createCombatSystem(pc, app, stage, onFloatingEvent, callbacks = {}) {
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
    const muzzleFlashMat = makeMat(new pc.Color(1.0, 0.96, 0.65), new pc.Color(1.0, 0.72, 0.15), 0.92);
    const slashMat = makeMat(new pc.Color(0.9, 0.98, 1.0), new pc.Color(0.55, 0.88, 1.0), 0.75);
    const blockSparkMat = makeMat(new pc.Color(0.45, 0.95, 1.0), new pc.Color(0.35, 0.90, 1.0), 0.85);

    const bulletMesh = pc.Mesh.fromGeometry(device, new pc.SphereGeometry({
        radius: s * 0.12,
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
    const muzzleFlareMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(s * 0.12, s * 0.12, s * 0.42)
    }));

    for (const m of [bulletMesh, bombMesh, fxSphereMesh, slashMesh, muzzleFlareMesh]) {
        if (typeof m.incRefCount === 'function') {
            m.incRefCount();
        }
    }

    const bullets = [];
    const bombs = [];
    const bursts = [];

    const bulletPool = { player: [], enemy: [] };
    const bombPool = [];
    const sphereBurstPool = new Map();
    const slashPool = [];
    const flarePool = [];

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

    function acquireBurstEntity(kind, mat) {
        if (kind === 'slash' || kind === 'flare') {
            const pool = kind === 'flare' ? flarePool : slashPool;
            if (pool.length > 0) {
                const ent = pool.pop();
                ent.enabled = true;
                return ent;
            }
            const ent = new pc.Entity(kind === 'flare' ? 'MuzzleFlare' : 'MeleeSlash');
            ent.addComponent('render', {
                meshInstances: [new pc.MeshInstance(kind === 'flare' ? muzzleFlareMesh : slashMesh, mat)],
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
        if (fx.kind === 'flare') {
            flarePool.push(fx.entity);
        } else if (fx.kind === 'slash') {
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
        const entity = acquireBurstEntity('sphere', mat);
        entity.setLocalPosition(x, y, z);
        entity.setLocalScale(startScale, startScale, startScale);
        bursts.push({ entity, mat, kind: 'sphere', startScale, endScale, age: 0, duration });
    }

    function spawnMuzzleFlash(x, y, z, fx, fz, facingDeg) {
        spawnBurst(x, y, z, s * 0.24, s * 0.56, 0.085, muzzleFlashMat);
        const flareEnt = acquireBurstEntity('flare', muzzleFlashMat);
        flareEnt.setLocalPosition(x + fx * s * 0.22, y, z + fz * s * 0.22);
        flareEnt.setLocalEulerAngles(0, facingDeg, 0);
        flareEnt.setLocalScale(1.0, 1.0, 1.0);
        bursts.push({
            entity: flareEnt,
            mat: muzzleFlashMat,
            kind: 'flare',
            startScale: 1.0,
            endScale: 0.25,
            age: 0,
            duration: 0.075
        });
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
        callbacks.onReloadStart?.(unit);
        return true;
    }

    function tryAttack(attacker, defender, walls) {
        const st = attacker.state;
        if (st.hp <= 0 || st.attackCooldown > 0 || st.reloadTimer > 0 || st.guarding) {
            return { fired: false, reason: 'busy' };
        }

        const weapon = WEAPONS[st.weapon] || WEAPONS.gun;
        if (weapon.disabled) {
            return { fired: false, reason: 'disabled' };
        }
        const [fx, fz] = attacker.getForwardVector();

        if (weapon.id === 'gun') {
            if (st.ammo <= 0) {
                emitEvent(st.x, st.z, '장전 필요! (우클릭)', 'warn');
                st.attackCooldown = 0.25;
                callbacks.onGunEmpty?.(attacker);
                return { fired: false, reason: 'empty' };
            }
            st.ammo -= 1;
            st.attackCooldown = weapon.cooldown;

            const bulletY = s * 0.46;
            const muzzleDist = st.radius + s * 0.20;
            const desiredX = st.x + fx * muzzleDist;
            const desiredZ = st.z + fz * muzzleDist;
            const muzzleClear = hasLineOfSight(st.x, st.z, desiredX, desiredZ, walls, stage) &&
                !pointHitsWall(desiredX, desiredZ, walls, stage, s * 0.05);

            attacker.breakCamo();
            attacker.triggerRecoil?.();
            spawnMuzzleFlash(desiredX, bulletY, desiredZ, fx, fz, st.facingDeg);
            callbacks.onGunFired?.(attacker, st.ammo === 0);

            if (!muzzleClear) {
                spawnBurst(desiredX, bulletY, desiredZ, s * 0.22, s * 0.55, 0.14, slashMat);
                return { fired: true, weapon: 'gun', ammoEmptyNow: st.ammo === 0 };
            }

            const bEntity = acquireBulletEntity(st.isEnemy);
            bEntity.setLocalPosition(desiredX, bulletY, desiredZ);

            const bSpeed = weapon.bulletSpeedFactor * s * (st.isEnemy ? 0.5 : 1.0);
            bullets.push({
                entity: bEntity,
                ownerIsEnemy: st.isEnemy,
                x: desiredX,
                y: bulletY,
                z: desiredZ,
                vx: fx * bSpeed,
                vz: fz * bSpeed,
                traveled: 0,
                maxDist: weapon.bulletRangeFactor * s,
                damage: weapon.damage
            });
            return { fired: true, weapon: 'gun', ammoEmptyNow: st.ammo === 0 };
        }

        if (weapon.id === 'sword' || weapon.id === 'fist') {
            st.attackCooldown = weapon.cooldown;
            st.swingTimer = 0.18;

            const slashEnt = acquireBurstEntity('slash', slashMat);
            slashEnt.setLocalPosition(st.x + fx * s * 0.65, s * 0.48, st.z + fz * s * 0.65);
            slashEnt.setLocalEulerAngles(0, st.facingDeg, 0);
            const scale = weapon.id === 'sword' ? 1.15 : 0.72;
            slashEnt.setLocalScale(scale, 1, scale);
            bursts.push({ entity: slashEnt, mat: slashMat, kind: 'slash', startScale: scale, endScale: scale * 1.2, age: 0, duration: 0.13, keepScaleY: true });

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
            attacker.breakCamo();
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
            attacker.breakCamo();
            emitEvent(st.x, st.z, '폭탄 투척! (주먹 전환)', 'info');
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
        for (let i = bullets.length - 1; i >= 0; i--) {
            const b = bullets[i];
            const prevX = b.x;
            const prevZ = b.z;
            const stepX = b.vx * dt;
            const stepZ = b.vz * dt;
            b.x += stepX;
            b.z += stepZ;
            b.traveled += Math.hypot(stepX, stepZ);
            b.entity.setLocalPosition(b.x, b.y, b.z);

            let remove = false;
            if (
                b.traveled >= b.maxDist ||
                Math.abs(b.x) > stage.halfW ||
                Math.abs(b.z) > stage.halfD ||
                !hasLineOfSight(prevX, prevZ, b.x, b.z, walls, stage) ||
                pointHitsWall(b.x, b.z, walls, stage, s * 0.05)
            ) {
                spawnBurst(b.x, b.y, b.z, s * 0.22, s * 0.52, 0.12, slashMat);
                remove = true;
            } else {
                const target = b.ownerIsEnemy ? player : enemy;
                if (target && target.state.hp > 0) {
                    const dist = Math.hypot(b.x - target.state.x, b.z - target.state.z);
                    if (dist <= target.state.radius + s * 0.12) {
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
                            spawnBurst(b.x, b.y, b.z, s * 0.24, s * 0.65, 0.16, blockSparkMat);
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
        getActiveBullets: () => bullets,
        clearAll,
        update,
        destroy: () => fxRoot.destroy()
    };
}
