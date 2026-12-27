import { getShoreZ } from './stageConfig.js';
import { GAME_CONSTANTS, WEAPONS } from './gameData.js';

function createFlatRingMesh(pc, device, innerR, outerR, segments = 24) {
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
    mat.gloss = options.gloss ?? 0.22;
    if (options.emissive) mat.emissive = options.emissive;
    if (options.opacity !== undefined) {
        mat.opacity = options.opacity;
        mat.blendType = pc.BLEND_NORMAL;
        mat.depthWrite = options.depthWrite ?? false;
    }
    mat.update();
    return mat;
}

export function resolveCircleAABB(px, pz, radius, minX, maxX, minZ, maxZ) {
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
    return ((targetDeg - currentDeg + 540) % 360) - 180;
}

export function createRobotUnit(pc, app, stage, options = {}) {
    const isEnemy = Boolean(options.isEnemy);
    const device = app.graphicsDevice;
    const s = stage.cellSize;
    const radius = s * 0.36;

    const root = new pc.Entity(isEnemy ? 'EnemyRobot' : 'PlayerRobot');
    const visualPivot = new pc.Entity('RobotVisualPivot');
    root.addChild(visualPivot);

    // 1. Ground ring, water ripple ring, and optional blob shadow
    const ringColor = isEnemy ? new pc.Color(1.0, 0.32, 0.28) : new pc.Color(0.20, 0.92, 1.0);
    const ringMat = makeMat(pc, ringColor, {
        emissive: isEnemy ? new pc.Color(0.55, 0.14, 0.12) : new pc.Color(0.10, 0.50, 0.68),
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

    const waterRingMat = makeMat(pc, new pc.Color(0.85, 0.98, 1.0), {
        emissive: new pc.Color(0.35, 0.72, 0.85),
        opacity: 0.75,
        gloss: 0
    });
    const waterRingMesh = createFlatRingMesh(pc, device, s * 0.42, s * 0.52);
    const waterRingEntity = new pc.Entity('WaterWadeRing');
    waterRingEntity.setLocalPosition(0, 0.032, 0);
    waterRingEntity.addComponent('render', {
        meshInstances: [new pc.MeshInstance(waterRingMesh, waterRingMat)],
        castShadows: false,
        receiveShadows: false
    });
    waterRingEntity.enabled = false;
    root.addChild(waterRingEntity);

    let proximityRingEntity = null;
    if (!isEnemy) {
        const proxR = radius * 2 * GAME_CONSTANTS.PROXIMITY_WIDTH_MULT;
        const proxMat = makeMat(pc, new pc.Color(0.55, 0.94, 1.0), {
            emissive: new pc.Color(0.22, 0.52, 0.65),
            opacity: 0.22,
            gloss: 0
        });
        const proxMesh = createFlatRingMesh(pc, device, proxR - s * 0.045, proxR, 48);
        proximityRingEntity = new pc.Entity('ProximityDetectRing');
        proximityRingEntity.setLocalPosition(0, 0.022, 0);
        proximityRingEntity.addComponent('render', {
            meshInstances: [new pc.MeshInstance(proxMesh, proxMat)],
            castShadows: false,
            receiveShadows: false
        });
        root.addChild(proximityRingEntity);
    }

    const blobShadowMat = makeMat(pc, new pc.Color(0.18, 0.12, 0.06), {
        opacity: 0.34,
        gloss: 0
    });
    const shadowDisc = pc.Mesh.fromGeometry(device, new pc.CylinderGeometry({
        radius: s * 0.33,
        height: 0.01,
        capSegments: 16
    }));
    const shadowEntity = new pc.Entity('BlobShadow');
    shadowEntity.setLocalPosition(0, 0.018, 0);
    shadowEntity.addComponent('render', {
        meshInstances: [new pc.MeshInstance(shadowDisc, blobShadowMat)],
        castShadows: false,
        receiveShadows: false
    });
    shadowEntity.enabled = false;
    root.addChild(shadowEntity);

    // 2. Robot Materials (supports transparent camouflage tinting)
    const primaryColor = isEnemy ? new pc.Color(0.92, 0.28, 0.24) : new pc.Color(0.18, 0.62, 0.96);
    const secondaryColor = isEnemy ? new pc.Color(0.45, 0.16, 0.18) : new pc.Color(0.22, 0.30, 0.42);
    const metalColor = new pc.Color(0.72, 0.78, 0.84);
    const visorColor = isEnemy ? new pc.Color(1.0, 0.82, 0.22) : new pc.Color(0.28, 0.96, 1.0);

    const bodyMat = makeMat(pc, primaryColor, { gloss: 0.35 });
    const trimMat = makeMat(pc, secondaryColor, { gloss: 0.28 });
    const metalMat = makeMat(pc, metalColor, { gloss: 0.42 });
    const visorMat = makeMat(pc, visorColor, {
        emissive: isEnemy ? new pc.Color(0.65, 0.38, 0.05) : new pc.Color(0.10, 0.52, 0.68),
        gloss: 0.5
    });

    const bodyMaterials = [bodyMat, trimMat, metalMat, visorMat];
    const originalColors = [
        primaryColor.clone(),
        secondaryColor.clone(),
        metalColor.clone(),
        visorColor.clone()
    ];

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

    // Robot Chassis Geometry (local +Z is forward)
    const bodyBobGroup = new pc.Entity('RobotBodyBob');
    visualPivot.addChild(bodyBobGroup);

    const torsoMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(s * 0.24, s * 0.23, s * 0.18)
    }));
    const chestCoreMesh = pc.Mesh.fromGeometry(device, new pc.CylinderGeometry({
        radius: s * 0.085,
        height: s * 0.05,
        capSegments: 12
    }));
    const waistMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(s * 0.17, s * 0.07, s * 0.14)
    }));
    const headMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(s * 0.21, s * 0.17, s * 0.18)
    }));
    const visorMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(s * 0.16, s * 0.055, s * 0.03)
    }));
    const antennaRodMesh = pc.Mesh.fromGeometry(device, new pc.CylinderGeometry({
        radius: s * 0.025,
        height: s * 0.16,
        capSegments: 8
    }));
    const antennaTipMesh = pc.Mesh.fromGeometry(device, new pc.SphereGeometry({
        radius: s * 0.048,
        latitudeBands: 8,
        longitudeBands: 10
    }));
    const armMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(s * 0.075, s * 0.16, s * 0.075)
    }));
    const footMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(s * 0.095, s * 0.07, s * 0.13)
    }));

    addPart(bodyBobGroup, 'Waist', waistMesh, trimMat, [0, s * 0.23, 0]);
    addPart(bodyBobGroup, 'Torso', torsoMesh, bodyMat, [0, s * 0.49, 0]);
    const core = addPart(bodyBobGroup, 'ChestCore', chestCoreMesh, visorMat, [0, s * 0.50, s * 0.17], false);
    core.setLocalEulerAngles(90, 0, 0);

    addPart(bodyBobGroup, 'Head', headMesh, metalMat, [0, s * 0.87, 0]);
    addPart(bodyBobGroup, 'Visor', visorMesh, visorMat, [0, s * 0.88, s * 0.175], false);
    addPart(bodyBobGroup, 'AntennaRod', antennaRodMesh, trimMat, [0, s * 1.11, 0]);
    addPart(bodyBobGroup, 'AntennaTip', antennaTipMesh, visorMat, [0, s * 1.20, 0], false);

    const leftArm = addPart(bodyBobGroup, 'LeftArm', armMesh, metalMat, [-s * 0.32, s * 0.46, 0]);
    const rightArm = addPart(bodyBobGroup, 'RightArm', armMesh, metalMat, [s * 0.32, s * 0.46, 0]);

    const leftFoot = addPart(visualPivot, 'LeftFoot', footMesh, trimMat, [-s * 0.12, s * 0.07, 0]);
    const rightFoot = addPart(visualPivot, 'RightFoot', footMesh, trimMat, [s * 0.12, s * 0.07, 0]);

    // 3. Armor Attachment Visuals
    const underwaterPackGroup = new pc.Entity('ArmorUnderwater');
    const tankMesh = pc.Mesh.fromGeometry(device, new pc.CylinderGeometry({
        radius: s * 0.08,
        height: s * 0.30,
        capSegments: 10
    }));
    const aquaMat = makeMat(pc, new pc.Color(0.18, 0.88, 0.92), { gloss: 0.35 });
    addPart(underwaterPackGroup, 'TankL', tankMesh, aquaMat, [-s * 0.09, s * 0.52, -s * 0.22]);
    addPart(underwaterPackGroup, 'TankR', tankMesh, aquaMat, [s * 0.09, s * 0.52, -s * 0.22]);
    bodyBobGroup.addChild(underwaterPackGroup);

    const standardArmorGroup = new pc.Entity('ArmorStandard');
    const plateMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(s * 0.10, s * 0.09, s * 0.16)
    }));
    const steelArmorMat = makeMat(pc, new pc.Color(0.84, 0.88, 0.94), { gloss: 0.45 });
    addPart(standardArmorGroup, 'ShoulderL', plateMesh, steelArmorMat, [-s * 0.28, s * 0.66, 0]);
    addPart(standardArmorGroup, 'ShoulderR', plateMesh, steelArmorMat, [s * 0.28, s * 0.66, 0]);
    bodyBobGroup.addChild(standardArmorGroup);

    const camoArmorGroup = new pc.Entity('ArmorCamo');
    const camoMat = makeMat(pc, new pc.Color(0.45, 0.72, 0.38), { gloss: 0.2 });
    const camoShoulderMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(s * 0.08, s * 0.07, s * 0.14)
    }));
    addPart(camoArmorGroup, 'CamoPadL', camoShoulderMesh, camoMat, [-s * 0.27, s * 0.66, 0]);
    addPart(camoArmorGroup, 'CamoPadR', camoShoulderMesh, camoMat, [s * 0.27, s * 0.66, 0]);
    bodyBobGroup.addChild(camoArmorGroup);

    // 4. Equipped Weapon Visuals (attached to rightArm + front guard shield)
    const weaponMount = new pc.Entity('WeaponMount');
    weaponMount.setLocalPosition(0, -s * 0.06, s * 0.18);
    rightArm.addChild(weaponMount);

    const gunMat = makeMat(pc, new pc.Color(0.22, 0.25, 0.30), { gloss: 0.45 });
    const bladeMat = makeMat(pc, new pc.Color(0.86, 0.95, 1.0), {
        emissive: new pc.Color(0.22, 0.45, 0.62),
        gloss: 0.6
    });
    const bombMat = makeMat(pc, new pc.Color(0.20, 0.20, 0.24), { gloss: 0.35 });
    const fuseMat = makeMat(pc, new pc.Color(1.0, 0.36, 0.18), {
        emissive: new pc.Color(0.8, 0.25, 0.05),
        gloss: 0.2
    });

    const gunGroup = new pc.Entity('WeaponGun');
    const gunBarrel = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(s * 0.055, s * 0.065, s * 0.22)
    }));
    addPart(gunGroup, 'GunBarrel', gunBarrel, gunMat, [0, 0, s * 0.10]);
    weaponMount.addChild(gunGroup);

    const swordGroup = new pc.Entity('WeaponSword');
    const swordBlade = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(s * 0.035, s * 0.045, s * 0.32)
    }));
    addPart(swordGroup, 'SwordBlade', swordBlade, bladeMat, [0, 0, s * 0.24]);
    weaponMount.addChild(swordGroup);

    const bombGroup = new pc.Entity('WeaponBomb');
    const bombSphere = pc.Mesh.fromGeometry(device, new pc.SphereGeometry({
        radius: s * 0.15,
        latitudeBands: 10,
        longitudeBands: 12
    }));
    const fuseTip = pc.Mesh.fromGeometry(device, new pc.SphereGeometry({
        radius: s * 0.05,
        latitudeBands: 6,
        longitudeBands: 8
    }));
    addPart(bombGroup, 'BombBody', bombSphere, bombMat, [0, s * 0.04, s * 0.06]);
    addPart(bombGroup, 'BombFuse', fuseTip, fuseMat, [0, s * 0.19, s * 0.06], false);
    weaponMount.addChild(bombGroup);

    // Frontal guard energy shield (visible while holding N with Sword)
    const guardShieldMat = makeMat(pc, new pc.Color(0.42, 0.90, 1.0), {
        emissive: new pc.Color(0.18, 0.55, 0.85),
        opacity: 0.58,
        gloss: 0.3
    });
    const guardShieldMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(s * 0.44, s * 0.42, s * 0.05)
    }));
    const guardShieldEntity = new pc.Entity('SwordGuardShield');
    guardShieldEntity.setLocalPosition(0, s * 0.52, s * 0.48);
    guardShieldEntity.addComponent('render', {
        meshInstances: [new pc.MeshInstance(guardShieldMesh, guardShieldMat)],
        castShadows: false,
        receiveShadows: false
    });
    guardShieldEntity.enabled = false;
    visualPivot.addChild(guardShieldEntity);

    app.root.addChild(root);

    // 5. Unit Gameplay State
    const state = {
        isEnemy,
        x: 0,
        z: 0,
        facingDeg: isEnemy ? 90 : -90,
        walkPhase: 0,
        radius,
        hp: GAME_CONSTANTS.MAX_HP,
        maxHp: GAME_CONSTANTS.MAX_HP,
        weapon: 'fist',
        armor: 'none',
        ammo: 0,
        reloadTimer: 0,
        attackCooldown: 0,
        swingTimer: 0,
        guarding: false,
        inWater: false,
        currentSpeedStat: GAME_CONSTANTS.SPEED_LAND,
        camoActive: false,
        camoSuccess: false,
        camoTimer: 0,
        camoCooldown: 0,
        hitFlashTimer: 0,
        attackRevealTimer: 0,
        visionFovDeg: GAME_CONSTANTS.VISION_FOV_BASE_DEG,
        visionHoldTimer: 0
    };

    // Tracks recent diagonal key hold so releasing W+D unevenly stops facing diagonal
    let lastDiag = { dx: 0, dz: 0, until: 0 };

    function syncVisualEquipment() {
        gunGroup.enabled = state.weapon === 'gun';
        swordGroup.enabled = state.weapon === 'sword';
        bombGroup.enabled = state.weapon === 'bomb';

        underwaterPackGroup.enabled = state.armor === 'underwater';
        standardArmorGroup.enabled = state.armor === 'standard';
        camoArmorGroup.enabled = state.armor === 'camo';
        guardShieldEntity.enabled = state.guarding && state.weapon === 'sword';
    }

    function updateCamoAndHitMaterials() {
        const flashing = state.hitFlashTimer > 0;
        for (let i = 0; i < bodyMaterials.length; i++) {
            const mat = bodyMaterials[i];
            if (flashing) {
                mat.diffuse.set(1.0, 1.0, 1.0);
                mat.emissive.set(0.75, 0.30, 0.25);
            } else if (state.camoActive) {
                // Blend into sand/water environment without changing blendType (prevents shader recompile stalls)
                if (state.inWater) {
                    mat.diffuse.set(0.18, 0.66, 0.78);
                } else {
                    mat.diffuse.set(0.88, 0.75, 0.48);
                }
                mat.emissive.set(0.04, 0.06, 0.04);
            } else {
                const orig = originalColors[i];
                mat.diffuse.set(orig.r, orig.g, orig.b);
                if (mat === visorMat) {
                    mat.emissive.set(
                        isEnemy ? 0.65 : 0.10,
                        isEnemy ? 0.38 : 0.52,
                        isEnemy ? 0.05 : 0.68
                    );
                } else {
                    mat.emissive.set(0, 0, 0);
                }
            }
            mat.update();
        }
        ringEntity.enabled = isUnitVisible && !(state.camoActive && state.camoSuccess && isEnemy);
    }

    let isUnitVisible = true;
    let highQualityFlag = false;

    function setVisible(visible) {
        isUnitVisible = Boolean(visible);
        visualPivot.enabled = isUnitVisible;
        ringEntity.enabled = isUnitVisible && !(state.camoActive && state.camoSuccess && isEnemy);
        waterRingEntity.enabled = isUnitVisible && state.inWater;
        shadowEntity.enabled = isUnitVisible && highQualityFlag;
    }

    function syncTransform() {
        state.inWater = state.z > getShoreZ(state.x, stage);
        state.currentSpeedStat = (state.inWater && state.armor !== 'underwater')
            ? GAME_CONSTANTS.SPEED_WATER
            : GAME_CONSTANTS.SPEED_LAND;
        const yOffset = state.inWater ? -s * 0.10 : 0;
        root.setLocalPosition(state.x, yOffset, state.z);
        visualPivot.setLocalEulerAngles(0, state.facingDeg, 0);
        waterRingEntity.enabled = isUnitVisible && state.inWater;
    }

    function resetForBattle(spawnX, spawnZ, facingDeg, weaponId, armorId) {
        state.x = spawnX;
        state.z = spawnZ;
        state.facingDeg = facingDeg;
        state.walkPhase = 0;
        state.hp = GAME_CONSTANTS.MAX_HP;
        state.weapon = weaponId || 'fist';
        state.armor = armorId || 'none';
        state.ammo = state.weapon === 'gun' ? WEAPONS.gun.maxAmmo : 0;
        state.reloadTimer = 0;
        state.attackCooldown = 0;
        state.swingTimer = 0;
        state.guarding = false;
        state.camoActive = false;
        state.camoSuccess = false;
        state.camoTimer = 0;
        state.camoCooldown = 0;
        state.hitFlashTimer = 0;
        state.attackRevealTimer = 0;
        state.visionFovDeg = GAME_CONSTANTS.VISION_FOV_BASE_DEG;
        state.visionHoldTimer = 0;
        lastDiag = { dx: 0, dz: 0, until: 0 };

        isUnitVisible = true;
        setVisible(true);
        syncVisualEquipment();
        syncTransform();
        updateCamoAndHitMaterials();
    }

    function clampAndCollide(walls) {
        const cellHalf = stage.cellSize * 0.485;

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

            // Full water entry allowed: clamp only at outer stage borders
            state.x = Math.max(-stage.halfW + state.radius, Math.min(stage.halfW - state.radius, state.x));
            state.z = Math.max(-stage.halfD + state.radius, Math.min(stage.halfD - state.radius, state.z));
        }
    }

    function resolveFacingDirection(dirX, dirZ) {
        const now = performance.now();
        const ax = Math.sign(dirX);
        const az = Math.sign(dirZ);

        if (ax !== 0 && az !== 0) {
            lastDiag = { dx: ax, dz: az, until: now + 115 };
            return (Math.atan2(dirX, dirZ) * 180) / Math.PI;
        }

        // Preserve diagonal facing if one key released slightly before the other
        if (now <= lastDiag.until && ((ax !== 0 && ax === lastDiag.dx && az === 0) || (az !== 0 && az === lastDiag.dz && ax === 0))) {
            return (Math.atan2(lastDiag.dx, lastDiag.dz) * 180) / Math.PI;
        }

        return (Math.atan2(dirX, dirZ) * 180) / Math.PI;
    }

    function activateCamo() {
        if (state.armor !== 'camo' || state.camoCooldown > 0 || state.camoActive) {
            return null;
        }
        state.camoActive = true;
        state.camoTimer = GAME_CONSTANTS.CAMO_DURATION;
        state.camoCooldown = GAME_CONSTANTS.CAMO_COOLDOWN;
        state.camoSuccess = Math.random() < GAME_CONSTANTS.CAMO_SUCCESS_CHANCE;
        updateCamoAndHitMaterials();
        return state.camoSuccess;
    }

    function setQuality(highQuality) {
        highQualityFlag = Boolean(highQuality);
        shadowEntity.enabled = isUnitVisible && highQualityFlag;
        for (const part of shadowPartEntities) {
            part.render.castShadows = highQualityFlag;
            part.render.receiveShadows = highQualityFlag;
        }
        if (!highQuality) {
            bodyBobGroup.setLocalPosition(0, 0, 0);
            leftFoot.setLocalPosition(-s * 0.12, s * 0.07, 0);
            rightFoot.setLocalPosition(s * 0.12, s * 0.07, 0);
            leftArm.setLocalEulerAngles(0, 0, 0);
            rightArm.setLocalEulerAngles(0, 0, 0);
        }
    }

    function triggerHitFlash() {
        state.hitFlashTimer = 0.12;
        updateCamoAndHitMaterials();
    }

    function breakCamo() {
        if (!state.camoActive) return;
        state.camoActive = false;
        state.camoSuccess = false;
        state.camoTimer = 0;
        updateCamoAndHitMaterials();
    }

    function faceToward(tx, tz) {
        const dx = tx - state.x;
        const dz = tz - state.z;
        if (Math.hypot(dx, dz) < 1e-4) return;
        state.facingDeg = (Math.atan2(dx, dz) * 180) / Math.PI;
        visualPivot.setLocalEulerAngles(0, state.facingDeg, 0);
    }

    function getForwardVector() {
        const rad = (state.facingDeg * Math.PI) / 180;
        return [Math.sin(rad), Math.cos(rad)];
    }

    function update(dt, dirX, dirZ, guardHeld, walls, enableAnimations, lookDir = null) {
        // Timers
        if (state.attackCooldown > 0) state.attackCooldown = Math.max(0, state.attackCooldown - dt);
        if (state.swingTimer > 0) state.swingTimer = Math.max(0, state.swingTimer - dt);
        if (state.attackRevealTimer > 0) state.attackRevealTimer = Math.max(0, state.attackRevealTimer - dt);
        if (state.hitFlashTimer > 0) {
            state.hitFlashTimer = Math.max(0, state.hitFlashTimer - dt);
            if (state.hitFlashTimer === 0) updateCamoAndHitMaterials();
        }

        if (state.reloadTimer > 0) {
            state.reloadTimer -= dt;
            if (state.reloadTimer <= 0) {
                state.reloadTimer = 0;
                if (state.weapon === 'gun') {
                    state.ammo = WEAPONS.gun.maxAmmo;
                }
            }
        }

        if (state.camoCooldown > 0) {
            state.camoCooldown = Math.max(0, state.camoCooldown - dt);
        }
        if (state.camoActive) {
            state.camoTimer -= dt;
            if (state.camoTimer <= 0) {
                state.camoActive = false;
                state.camoSuccess = false;
                state.camoTimer = 0;
                updateCamoAndHitMaterials();
            }
        }

        // Sword guard: cannot move while guarding, can rotate with WASD
        const nextGuarding = Boolean(guardHeld && state.weapon === 'sword');
        if (nextGuarding !== state.guarding) {
            state.guarding = nextGuarding;
            guardShieldEntity.enabled = state.guarding;
        }

        // Water speed rule (10 on land, 8 in water unless Underwater Armor) - halved base speed
        const wasInWater = state.inWater;
        state.inWater = state.z > getShoreZ(state.x, stage);
        if (state.camoActive && state.inWater !== wasInWater) {
            updateCamoAndHitMaterials();
        }
        state.currentSpeedStat = (state.inWater && state.armor !== 'underwater')
            ? GAME_CONSTANTS.SPEED_WATER
            : GAME_CONSTANTS.SPEED_LAND;

        const worldSpeed = s * 0.31 * state.currentSpeedStat;
        const mag = Math.hypot(dirX, dirZ);
        const hasInput = mag > 0.01;
        const hasLookOverride = lookDir && Math.hypot(lookDir[0], lookDir[1]) > 0.01;

        if (hasLookOverride) {
            const targetDeg = (Math.atan2(lookDir[0], lookDir[1]) * 180) / Math.PI;
            if (enableAnimations) {
                const deltaDeg = shortestAngleDiff(state.facingDeg, targetDeg);
                state.facingDeg += deltaDeg * Math.min(1, dt * 14);
            } else {
                state.facingDeg = targetDeg;
            }
        } else if (hasInput) {
            const targetDeg = resolveFacingDirection(dirX, dirZ);
            if (enableAnimations) {
                const deltaDeg = shortestAngleDiff(state.facingDeg, targetDeg);
                state.facingDeg += deltaDeg * Math.min(1, dt * 18);
            } else {
                state.facingDeg = targetDeg;
            }
        }

        const actuallyMoving = hasInput && !state.guarding;
        if (actuallyMoving) {
            const nx = dirX / mag;
            const nz = dirZ / mag;

            state.x += nx * worldSpeed * dt;
            state.z += nz * worldSpeed * dt;
            clampAndCollide(walls);

            if (enableAnimations) {
                state.walkPhase += dt * 10;
                const swing = Math.sin(state.walkPhase);
                const bob = Math.abs(Math.cos(state.walkPhase)) * s * 0.045;

                bodyBobGroup.setLocalPosition(0, bob, 0);
                leftFoot.setLocalPosition(-s * 0.12, s * 0.07 + Math.max(0, swing) * s * 0.04, swing * s * 0.12);
                rightFoot.setLocalPosition(s * 0.12, s * 0.07 + Math.max(0, -swing) * s * 0.04, -swing * s * 0.12);
                leftArm.setLocalEulerAngles(-swing * 26, 0, 0);
            }
        } else if (enableAnimations) {
            bodyBobGroup.setLocalPosition(0, 0, 0);
            leftFoot.setLocalPosition(-s * 0.12, s * 0.07, 0);
            rightFoot.setLocalPosition(s * 0.12, s * 0.07, 0);
            leftArm.setLocalEulerAngles(0, 0, 0);
        }

        // Right arm weapon pose (guarding / melee swing / idle)
        if (state.guarding) {
            rightArm.setLocalEulerAngles(-55, 25, 0);
        } else if (state.swingTimer > 0) {
            const t = 1 - state.swingTimer / 0.18;
            rightArm.setLocalEulerAngles(-75 + t * 90, 0, 0);
        } else if (actuallyMoving && enableAnimations) {
            rightArm.setLocalEulerAngles(Math.sin(state.walkPhase) * 20, 0, 0);
        } else {
            rightArm.setLocalEulerAngles(0, 0, 0);
        }

        syncTransform();
    }

    return {
        entity: root,
        state,
        setVisible,
        syncVisualEquipment,
        syncTransform,
        clampAndCollide,
        resetForBattle,
        activateCamo,
        breakCamo,
        faceToward,
        triggerHitFlash,
        getForwardVector,
        setQuality,
        update
    };
}
