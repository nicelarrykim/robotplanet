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

function createForwardChevronMesh(pc, device, innerZ, tipZ, halfWidth) {
    const mesh = new pc.Mesh(device);
    mesh.setPositions(new Float32Array([
        -halfWidth, 0, innerZ,
        halfWidth, 0, innerZ,
        0, 0, tipZ
    ]));
    mesh.setNormals(new Float32Array([
        0, 1, 0,
        0, 1, 0,
        0, 1, 0
    ]));
    mesh.setUvs(0, new Float32Array([
        0, 0,
        1, 0,
        0.5, 1
    ]));
    mesh.setIndices(new Uint16Array([0, 2, 1]));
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

function resolveCircleAABB(cx, cz, radius, minX, maxX, minZ, maxZ) {
    const closestX = Math.max(minX, Math.min(cx, maxX));
    const closestZ = Math.max(minZ, Math.min(cz, maxZ));
    const dx = cx - closestX;
    const dz = cz - closestZ;
    const distSq = dx * dx + dz * dz;

    if (distSq >= radius * radius) {
        return [cx, cz];
    }

    if (distSq > 1e-8) {
        const dist = Math.sqrt(distSq);
        const push = radius - dist;
        return [cx + (dx / dist) * push, cz + (dz / dist) * push];
    }

    const leftPen = cx - minX;
    const rightPen = maxX - cx;
    const topPen = cz - minZ;
    const bottomPen = maxZ - cz;
    const minPen = Math.min(leftPen, rightPen, topPen, bottomPen);

    if (minPen === leftPen) return [minX - radius, cz];
    if (minPen === rightPen) return [maxX + radius, cz];
    if (minPen === topPen) return [cx, minZ - radius];
    return [cx, maxZ + radius];
}

export function resolveUnitSeparation(unitA, unitB, walls, stage) {
    if (!unitA || !unitB || unitA.state.hp <= 0 || unitB.state.hp <= 0) return;

    const dx = unitB.state.x - unitA.state.x;
    const dz = unitB.state.z - unitA.state.z;
    const minDist = unitA.state.radius + unitB.state.radius + stage.cellSize * 0.08;
    const distSq = dx * dx + dz * dz;

    if (distSq >= minDist * minDist) return;

    let nx = 1;
    let nz = 0;
    let dist = 0;
    if (distSq > 1e-8) {
        dist = Math.sqrt(distSq);
        nx = dx / dist;
        nz = dz / dist;
    }

    const push = (minDist - dist) * 0.5;
    unitA.state.x -= nx * push;
    unitA.state.z -= nz * push;
    unitB.state.x += nx * push;
    unitB.state.z += nz * push;

    unitA.clampAndCollide(walls);
    unitB.clampAndCollide(walls);
    unitA.syncTransform();
    unitB.syncTransform();
}

export function createRobotUnit(pc, app, stage, options = {}) {
    const isEnemy = Boolean(options.isEnemy);
    const device = app.graphicsDevice;
    const s = stage.cellSize;
    const UNIT_SCALE = 1.0;
    const vs = s * UNIT_SCALE;
    const radius = vs * 0.30;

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
    const ringMesh = createFlatRingMesh(pc, device, vs * 0.34, vs * 0.44);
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
    const waterRingMesh = createFlatRingMesh(pc, device, vs * 0.42, vs * 0.52);
    const waterRingEntity = new pc.Entity('WaterWadeRing');
    waterRingEntity.setLocalPosition(0, 0.032, 0);
    waterRingEntity.addComponent('render', {
        meshInstances: [new pc.MeshInstance(waterRingMesh, waterRingMat)],
        castShadows: false,
        receiveShadows: false
    });
    waterRingEntity.enabled = false;
    root.addChild(waterRingEntity);

    const blobShadowMat = makeMat(pc, new pc.Color(0.18, 0.12, 0.06), {
        opacity: 0.34,
        gloss: 0
    });
    const shadowDisc = pc.Mesh.fromGeometry(device, new pc.CylinderGeometry({
        radius: vs * 0.33,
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

    // Forward direction chevron rotating with robot facing
    const chevronMat = makeMat(pc, ringColor, {
        emissive: isEnemy ? new pc.Color(0.85, 0.25, 0.18) : new pc.Color(0.25, 0.85, 1.0),
        opacity: 0.92,
        gloss: 0
    });
    const chevronMesh = createForwardChevronMesh(pc, device, vs * 0.45, vs * 0.72, vs * 0.18);
    const chevronEntity = new pc.Entity('ForwardChevron');
    chevronEntity.setLocalPosition(0, 0.030, 0);
    chevronEntity.addComponent('render', {
        meshInstances: [new pc.MeshInstance(chevronMesh, chevronMat)],
        castShadows: false,
        receiveShadows: false
    });
    visualPivot.addChild(chevronEntity);

    // 2. Robot Materials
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

    const bodyBobGroup = new pc.Entity('RobotBodyBob');
    const bodyGroup = new pc.Entity('RobotBody');
    visualPivot.addChild(bodyBobGroup);
    bodyBobGroup.addChild(bodyGroup);

    const torsoMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(vs * 0.24, vs * 0.23, vs * 0.18)
    }));
    const chestCoreMesh = pc.Mesh.fromGeometry(device, new pc.CylinderGeometry({
        radius: vs * 0.085,
        height: vs * 0.05,
        capSegments: 12
    }));
    const waistMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(vs * 0.17, vs * 0.07, vs * 0.14)
    }));
    const headMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(vs * 0.21, vs * 0.17, vs * 0.18)
    }));
    const visorMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(vs * 0.16, vs * 0.055, vs * 0.03)
    }));
    const antennaRodMesh = pc.Mesh.fromGeometry(device, new pc.CylinderGeometry({
        radius: vs * 0.025,
        height: vs * 0.16,
        capSegments: 8
    }));
    const antennaTipMesh = pc.Mesh.fromGeometry(device, new pc.SphereGeometry({
        radius: vs * 0.048,
        latitudeBands: 8,
        longitudeBands: 10
    }));
    const armMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(vs * 0.075, vs * 0.16, vs * 0.075)
    }));
    const footMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(vs * 0.095, vs * 0.07, vs * 0.13)
    }));

    addPart(bodyGroup, 'Waist', waistMesh, trimMat, [0, vs * 0.23, 0]);
    addPart(bodyGroup, 'Torso', torsoMesh, bodyMat, [0, vs * 0.49, 0]);
    const core = addPart(bodyGroup, 'ChestCore', chestCoreMesh, visorMat, [0, vs * 0.50, vs * 0.17], false);
    core.setLocalEulerAngles(90, 0, 0);

    addPart(bodyGroup, 'Head', headMesh, metalMat, [0, vs * 0.87, 0]);
    addPart(bodyGroup, 'Visor', visorMesh, visorMat, [0, vs * 0.88, vs * 0.175], false);
    addPart(bodyGroup, 'AntennaRod', antennaRodMesh, trimMat, [0, vs * 1.11, 0]);
    addPart(bodyGroup, 'AntennaTip', antennaTipMesh, visorMat, [0, vs * 1.20, 0], false);

    const leftArm = addPart(bodyGroup, 'LeftArm', armMesh, metalMat, [-vs * 0.32, vs * 0.46, 0]);
    const rightArm = addPart(bodyGroup, 'RightArm', armMesh, metalMat, [vs * 0.32, vs * 0.46, 0]);

    const leftFoot = addPart(visualPivot, 'LeftFoot', footMesh, trimMat, [-vs * 0.12, vs * 0.07, 0]);
    const rightFoot = addPart(visualPivot, 'RightFoot', footMesh, trimMat, [vs * 0.12, vs * 0.07, 0]);

    // 3. Armor Visuals
    const underwaterPackGroup = new pc.Entity('ArmorUnderwater');
    const tankMesh = pc.Mesh.fromGeometry(device, new pc.CylinderGeometry({
        radius: vs * 0.08,
        height: vs * 0.30,
        capSegments: 10
    }));
    const aquaMat = makeMat(pc, new pc.Color(0.18, 0.88, 0.92), { gloss: 0.35 });
    addPart(underwaterPackGroup, 'TankL', tankMesh, aquaMat, [-vs * 0.09, vs * 0.52, -vs * 0.22]);
    addPart(underwaterPackGroup, 'TankR', tankMesh, aquaMat, [vs * 0.09, vs * 0.52, -vs * 0.22]);
    bodyGroup.addChild(underwaterPackGroup);

    const standardArmorGroup = new pc.Entity('ArmorStandard');
    const plateMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(vs * 0.10, vs * 0.09, vs * 0.16)
    }));
    const steelArmorMat = makeMat(pc, new pc.Color(0.84, 0.88, 0.94), { gloss: 0.45 });
    addPart(standardArmorGroup, 'ShoulderL', plateMesh, steelArmorMat, [-vs * 0.28, vs * 0.66, 0]);
    addPart(standardArmorGroup, 'ShoulderR', plateMesh, steelArmorMat, [vs * 0.28, vs * 0.66, 0]);
    bodyGroup.addChild(standardArmorGroup);

    const camoArmorGroup = new pc.Entity('ArmorCamo');
    const camoMat = makeMat(pc, new pc.Color(0.45, 0.72, 0.38), { gloss: 0.2 });
    const camoShoulderMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(vs * 0.08, vs * 0.07, vs * 0.14)
    }));
    addPart(camoArmorGroup, 'CamoPadL', camoShoulderMesh, camoMat, [-vs * 0.27, vs * 0.66, 0]);
    addPart(camoArmorGroup, 'CamoPadR', camoShoulderMesh, camoMat, [vs * 0.27, vs * 0.66, 0]);
    bodyGroup.addChild(camoArmorGroup);

    // 4. Weapon Visuals
    const weaponMount = new pc.Entity('WeaponMount');
    weaponMount.setLocalPosition(0, -vs * 0.16, 0);
    rightArm.addChild(weaponMount);

    const gunMat = makeMat(pc, new pc.Color(0.18, 0.22, 0.28), { gloss: 0.45 });
    const barrelTipColor = isEnemy ? new pc.Color(1.0, 0.38, 0.24) : new pc.Color(0.24, 0.95, 1.0);
    const barrelTipMat = makeMat(pc, barrelTipColor, {
        emissive: isEnemy ? new pc.Color(0.85, 0.22, 0.10) : new pc.Color(0.15, 0.75, 0.95),
        gloss: 0.5
    });
    const bladeMat = makeMat(pc, new pc.Color(0.86, 0.95, 1.0), {
        emissive: new pc.Color(0.22, 0.45, 0.62),
        gloss: 0.6
    });
    const bombMat = makeMat(pc, new pc.Color(0.20, 0.20, 0.24), { gloss: 0.35 });
    const fuseMat = makeMat(pc, new pc.Color(1.0, 0.36, 0.18), {
        emissive: new pc.Color(0.8, 0.25, 0.05),
        gloss: 0.2
    });

    // GunGroup counter-rotates +90 deg on X so when rightArm aims at -90 deg, +Z aligns cleanly forward
    const gunGroup = new pc.Entity('WeaponGun');
    gunGroup.setLocalEulerAngles(90, 0, 0);
    const gunBodyMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(vs * 0.065, vs * 0.075, vs * 0.16)
    }));
    const gunBarrelMesh = pc.Mesh.fromGeometry(device, new pc.CylinderGeometry({
        radius: vs * 0.044,
        height: vs * 0.34,
        capSegments: 10
    }));
    const muzzleTipMesh = pc.Mesh.fromGeometry(device, new pc.SphereGeometry({
        radius: vs * 0.068,
        latitudeBands: 8,
        longitudeBands: 10
    }));
    addPart(gunGroup, 'GunBody', gunBodyMesh, gunMat, [0, 0, vs * 0.12]);
    const barrelPart = addPart(gunGroup, 'GunBarrel', gunBarrelMesh, metalMat, [0, vs * 0.015, vs * 0.34]);
    barrelPart.setLocalEulerAngles(90, 0, 0);
    addPart(gunGroup, 'GunMuzzleTip', muzzleTipMesh, barrelTipMat, [0, vs * 0.015, vs * 0.52], false);
    weaponMount.addChild(gunGroup);

    const swordGroup = new pc.Entity('WeaponSword');
    const swordBlade = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(vs * 0.035, vs * 0.045, vs * 0.32)
    }));
    addPart(swordGroup, 'SwordBlade', swordBlade, bladeMat, [0, 0, vs * 0.24]);
    weaponMount.addChild(swordGroup);

    const bombGroup = new pc.Entity('WeaponBomb');
    const bombSphere = pc.Mesh.fromGeometry(device, new pc.SphereGeometry({
        radius: vs * 0.15,
        latitudeBands: 10,
        longitudeBands: 12
    }));
    const fuseTip = pc.Mesh.fromGeometry(device, new pc.SphereGeometry({
        radius: vs * 0.05,
        latitudeBands: 6,
        longitudeBands: 8
    }));
    addPart(bombGroup, 'BombBody', bombSphere, bombMat, [0, vs * 0.04, vs * 0.06]);
    addPart(bombGroup, 'BombFuse', fuseTip, fuseMat, [0, vs * 0.19, vs * 0.06], false);
    weaponMount.addChild(bombGroup);

    const guardShieldMat = makeMat(pc, new pc.Color(0.42, 0.90, 1.0), {
        emissive: new pc.Color(0.18, 0.55, 0.85),
        opacity: 0.58,
        gloss: 0.3
    });
    const guardShieldMesh = pc.Mesh.fromGeometry(device, new pc.BoxGeometry({
        halfExtents: new pc.Vec3(vs * 0.44, vs * 0.42, vs * 0.05)
    }));
    const guardShieldEntity = new pc.Entity('SwordGuardShield');
    guardShieldEntity.setLocalPosition(0, vs * 0.52, vs * 0.48);
    guardShieldEntity.addComponent('render', {
        meshInstances: [new pc.MeshInstance(guardShieldMesh, guardShieldMat)],
        castShadows: false,
        receiveShadows: false
    });
    guardShieldEntity.enabled = false;
    visualPivot.addChild(guardShieldEntity);

    app.root.addChild(root);

    const state = {
        isEnemy,
        x: 0,
        z: 0,
        facingDeg: isEnemy ? 90 : -90,
        walkPhase: 0,
        radius,
        visualScale: UNIT_SCALE,
        visualHeight: vs * 1.25,
        hp: GAME_CONSTANTS.MAX_HP,
        maxHp: GAME_CONSTANTS.MAX_HP,
        weapon: 'gun',
        armor: 'none',
        ammo: WEAPONS.gun.maxAmmo,
        reloadTimer: 0,
        attackCooldown: 0,
        swingTimer: 0,
        recoilTimer: 0,
        guarding: false,
        inWater: false,
        currentSpeedStat: GAME_CONSTANTS.SPEED_LAND,
        camoActive: false,
        camoSuccess: false,
        camoTimer: 0,
        camoCooldown: 0,
        hitFlashTimer: 0
    };

    let isUnitVisible = true;
    let highQualityFlag = false;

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
        ringEntity.enabled = isUnitVisible;
    }

    function setVisible(visible) {
        isUnitVisible = Boolean(visible);
        visualPivot.enabled = isUnitVisible;
        ringEntity.enabled = isUnitVisible;
        waterRingEntity.enabled = isUnitVisible && state.inWater;
        shadowEntity.enabled = isUnitVisible && highQualityFlag;
    }

    function syncTransform() {
        state.inWater = state.z > getShoreZ(state.x, stage);
        state.currentSpeedStat = (state.inWater && state.armor !== 'underwater')
            ? GAME_CONSTANTS.SPEED_WATER
            : GAME_CONSTANTS.SPEED_LAND;
        const yOffset = state.inWater ? -vs * 0.08 : 0;
        root.setLocalPosition(state.x, yOffset, state.z);
        visualPivot.setLocalEulerAngles(0, state.facingDeg, 0);
        waterRingEntity.enabled = isUnitVisible && state.inWater;
    }

    function clampAndCollide(walls) {
        const wallHalf = (stage.wallCellSize || stage.cellSize) * 0.485;
        const boundPad = wallHalf + state.radius;

        for (let pass = 0; pass < 2; pass++) {
            for (let w = 0; w < walls.length; w++) {
                const wall = walls[w];
                const b = wall.bounds;
                if (b && (state.x < b.minX - boundPad || state.x > b.maxX + boundPad || state.z < b.minZ - boundPad || state.z > b.maxZ + boundPad)) {
                    continue;
                }
                const cells = wall.cells;
                for (let i = 0; i < cells.length; i++) {
                    const c = cells[i];
                    const [nx, nz] = resolveCircleAABB(
                        state.x,
                        state.z,
                        state.radius,
                        c.x - wallHalf,
                        c.x + wallHalf,
                        c.z - wallHalf,
                        c.z + wallHalf
                    );
                    state.x = nx;
                    state.z = nz;
                }
            }
        }

        const margin = state.radius + s * 0.15;
        state.x = Math.max(-stage.halfW + margin, Math.min(stage.halfW - margin, state.x));
        state.z = Math.max(-stage.halfD + margin, Math.min(stage.halfD - margin, state.z));
    }

    function resetForBattle(spawnX, spawnZ, facingDeg, weaponId, armorId) {
        state.x = spawnX;
        state.z = spawnZ;
        state.facingDeg = facingDeg;
        state.walkPhase = 0;
        state.hp = GAME_CONSTANTS.MAX_HP;
        state.weapon = weaponId || 'gun';
        state.armor = armorId || 'none';
        state.ammo = state.weapon === 'gun' ? WEAPONS.gun.maxAmmo : 0;
        state.reloadTimer = 0;
        state.attackCooldown = 0;
        state.swingTimer = 0;
        state.recoilTimer = 0;
        state.guarding = false;
        state.camoActive = false;
        state.camoSuccess = false;
        state.camoTimer = 0;
        state.camoCooldown = 0;
        state.hitFlashTimer = 0;

        bodyBobGroup.setLocalPosition(0, 0, 0);
        leftFoot.setLocalPosition(-vs * 0.12, vs * 0.07, 0);
        rightFoot.setLocalPosition(vs * 0.12, vs * 0.07, 0);
        leftArm.setLocalEulerAngles(0, 0, 0);
        rightArm.setLocalEulerAngles(0, 0, 0);

        setVisible(true);
        syncVisualEquipment();
        syncTransform();
        updateCamoAndHitMaterials();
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

    function breakCamo() {
        if (!state.camoActive) return;
        state.camoActive = false;
        state.camoSuccess = false;
        state.camoTimer = 0;
        updateCamoAndHitMaterials();
    }

    function triggerHitFlash() {
        state.hitFlashTimer = 0.12;
        updateCamoAndHitMaterials();
    }

    function triggerRecoil() {
        state.recoilTimer = 0.085;
    }

    function getForwardVector() {
        const rad = (state.facingDeg * Math.PI) / 180;
        return [Math.sin(rad), Math.cos(rad)];
    }

    function setQuality(highQuality) {
        highQualityFlag = Boolean(highQuality);
        shadowEntity.enabled = isUnitVisible && highQualityFlag;
        for (const part of shadowPartEntities) {
            part.render.castShadows = highQualityFlag;
            part.render.receiveShadows = highQualityFlag;
        }
    }

    function update(dt, dirX = 0, dirZ = 0, aimWorld = null, walls = [], guardHeld = false, enableAnimations = true, speedScale = 1.0) {
        if (state.attackCooldown > 0) state.attackCooldown = Math.max(0, state.attackCooldown - dt);
        if (state.swingTimer > 0) state.swingTimer = Math.max(0, state.swingTimer - dt);
        if (state.recoilTimer > 0) state.recoilTimer = Math.max(0, state.recoilTimer - dt);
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

        const wasInWater = state.inWater;
        state.inWater = state.z > getShoreZ(state.x, stage);
        if (state.camoActive && state.inWater !== wasInWater) {
            updateCamoAndHitMaterials();
        }
        state.currentSpeedStat = (state.inWater && state.armor !== 'underwater')
            ? GAME_CONSTANTS.SPEED_WATER
            : GAME_CONSTANTS.SPEED_LAND;

        const roleSpeedMult = isEnemy ? 0.5 : 1.0;
        const worldSpeed = s * 0.6975 * state.currentSpeedStat * speedScale * roleSpeedMult;
        const mag = Math.hypot(dirX, dirZ);
        const hasMove = mag > 0.01;

        if (hasMove) {
            const nx = dirX / mag;
            const nz = dirZ / mag;
            state.x += nx * worldSpeed * dt;
            state.z += nz * worldSpeed * dt;
            clampAndCollide(walls);

            if (enableAnimations) {
                state.walkPhase += dt * 10;
                const swing = Math.sin(state.walkPhase);
                const bob = Math.abs(Math.cos(state.walkPhase)) * vs * 0.045;
                bodyBobGroup.setLocalPosition(0, bob, 0);
                leftFoot.setLocalPosition(-vs * 0.12, vs * 0.07 + Math.max(0, swing) * vs * 0.04, swing * vs * 0.12);
                rightFoot.setLocalPosition(vs * 0.12, vs * 0.07 + Math.max(0, -swing) * vs * 0.04, -swing * vs * 0.12);
                leftArm.setLocalEulerAngles(-swing * 26, 0, 0);
            }
        } else if (enableAnimations) {
            bodyBobGroup.setLocalPosition(0, 0, 0);
            leftFoot.setLocalPosition(-vs * 0.12, vs * 0.07, 0);
            rightFoot.setLocalPosition(vs * 0.12, vs * 0.07, 0);
            leftArm.setLocalEulerAngles(0, 0, 0);
        }

        // Character faces directly toward mouse aim world point
        if (aimWorld) {
            const dx = aimWorld.x - state.x;
            const dz = aimWorld.z - state.z;
            if (dx * dx + dz * dz > 1e-6) {
                state.facingDeg = (Math.atan2(dx, dz) * 180) / Math.PI;
            }
        }

        const nextGuarding = Boolean(guardHeld && state.weapon === 'sword');
        if (nextGuarding !== state.guarding) {
            state.guarding = nextGuarding;
            guardShieldEntity.enabled = state.guarding;
        }

        if (state.guarding) {
            rightArm.setLocalEulerAngles(-55, 25, 0);
        } else if (state.swingTimer > 0) {
            const t = 1 - state.swingTimer / 0.18;
            rightArm.setLocalEulerAngles(-75 + t * 90, 0, 0);
        } else if (state.weapon === 'gun') {
            // Point arm horizontally forward so gun barrel aligns cleanly along +Z, with kickback recoil
            const kickDeg = state.recoilTimer > 0 ? (state.recoilTimer / 0.085) * 16 : 0;
            rightArm.setLocalEulerAngles(-90 - kickDeg, 0, 0);
        } else if (hasMove && enableAnimations) {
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
        triggerHitFlash,
        triggerRecoil,
        getForwardVector,
        setQuality,
        update,
        destroy: () => root.destroy()
    };
}
