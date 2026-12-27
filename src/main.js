import { createStageConfig } from './stageConfig.js';
import { GAME_CONSTANTS, RANDOM_ENEMY_WEAPONS, RANDOM_ENEMY_ARMORS } from './gameData.js';
import {
    createBeachGroundTexture,
    createSandstoneWallTexture,
    createDriftwoodWallTexture
} from './textures.js';
import { createWaterWaveMaterial } from './waterShader.js';
import { generateWallLayouts, buildWallEntities } from './wallGenerator.js';
import { fitCameraToStage } from './cameraFit.js';
import { createRobotUnit, resolveCircleAABB } from './robotUnit.js';
import { createCombatSystem, isTargetInVisionCone, updateVisionFovState } from './combatSystem.js';
import { createEnemyAI } from './enemyAI.js';
import { createUIManager } from './uiManager.js';
import { createVisionConeVisualizer } from './visionCone.js';

const stage = createStageConfig(window.innerWidth / Math.max(1, window.innerHeight));

// Default player loadout without visiting factory: Fist + No Armor
const playerLoadout = {
    weapon: 'fist',
    armor: 'none'
};

let highQualityMode = false;
let gameMode = 'menu'; // 'menu' | 'factory' | 'battle' | 'result'
let pendingStart = false;
let engineReady = false;

let pc = null;
let app = null;
let cameraEntity = null;
let sunLight = null;
let groundEntity = null;
let waterMat = null;
let waterEntity = null;
let cornerPosts = [];
let wallMaterials = null;
let wallContainer = null;
let activeWallMeshes = [];
let activeWalls = [];
let wallShadowEntities = [];
let player = null;
let enemy = null;
let enemyAI = null;
let combat = null;
let playerVisionCone = null;
let enemyVisionCone = null;

const keysDown = new Set();

const ui = createUIManager(stage, playerLoadout, {
    onStartGame: () => {
        if (!engineReady) {
            pendingStart = true;
            ui.setEngineStatus('3D 아레나 로딩 중입니다... 잠시만 기다려주세요.');
            return;
        }
        startBattle();
    },
    onRegenerateWalls: () => {
        if (engineReady && gameMode === 'battle') regenerateWalls();
    },
    onToggleQuality: () => {
        highQualityMode = !highQualityMode;
        if (engineReady) applyQualitySettings();
    },
    onBackToMenu: () => {
        keysDown.clear();
        combat?.clearAll();
        ui.clearPopups();
        enemy?.setVisible(true);
        enemyVisionCone?.setVisible(true);
        playerVisionCone?.setVisible(true);
        gameMode = 'menu';
        ui.setScreen('menu');
    }
});

ui.setScreen('menu');

function resolveUnitSeparation(unitA, unitB, walls) {
    if (!unitA || !unitB || unitA.state.hp <= 0 || unitB.state.hp <= 0) return;
    const a = unitA.state;
    const b = unitB.state;
    const minDist = a.radius + b.radius + stage.cellSize * 0.04;

    for (let pass = 0; pass < 3; pass++) {
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const dist = Math.hypot(dx, dz);

        if (dist < minDist) {
            const nx = dist > 1e-6 ? dx / dist : 1;
            const nz = dist > 1e-6 ? dz / dist : 0;
            const overlap = minDist - dist;
            const wA = a.guarding && !b.guarding ? 0.25 : (!a.guarding && b.guarding ? 0.75 : 0.5);
            const wB = 1 - wA;
            a.x -= nx * overlap * wA;
            a.z -= nz * overlap * wA;
            b.x += nx * overlap * wB;
            b.z += nz * overlap * wB;

            unitA.clampAndCollide(walls);
            unitB.clampAndCollide(walls);
        } else {
            break;
        }
    }

    unitA.syncTransform();
    unitB.syncTransform();
}

function nudgeOutOfWalls(unit, fallbackX, fallbackZ) {
    const cellHalf = stage.cellSize * 0.485;
    for (let pass = 0; pass < 2; pass++) {
        for (const wall of activeWalls) {
            for (const c of wall.cells) {
                const [nx, nz] = resolveCircleAABB(
                    unit.state.x,
                    unit.state.z,
                    unit.state.radius,
                    c.x - cellHalf,
                    c.x + cellHalf,
                    c.z - cellHalf,
                    c.z + cellHalf
                );
                unit.state.x = nx;
                unit.state.z = nz;
            }
        }
    }
    for (const wall of activeWalls) {
        for (const c of wall.cells) {
            const [, , hit] = resolveCircleAABB(
                unit.state.x, unit.state.z, unit.state.radius * 0.75,
                c.x - cellHalf, c.x + cellHalf, c.z - cellHalf, c.z + cellHalf
            );
            if (hit) {
                unit.state.x = fallbackX;
                unit.state.z = fallbackZ;
                unit.syncTransform();
                return;
            }
        }
    }
    unit.syncTransform();
}

function regenerateWalls() {
    while (wallContainer.children.length > 0) {
        wallContainer.children[0].destroy();
    }
    for (const mesh of activeWallMeshes) {
        if (mesh && mesh.refCount > 0) {
            mesh.destroy();
        }
    }
    activeWallMeshes = [];
    wallShadowEntities = [];

    activeWalls = generateWallLayouts(stage);
    const built = buildWallEntities(pc, app, wallContainer, activeWalls, stage, wallMaterials, highQualityMode);
    activeWallMeshes = built.createdMeshes;
    wallShadowEntities = built.shadowEntities;

    nudgeOutOfWalls(player, stage.halfW - stage.cellSize * 1.4, 0);
    nudgeOutOfWalls(enemy, -stage.halfW + stage.cellSize * 1.4, 0);
    resolveUnitSeparation(player, enemy, activeWalls);
    ui.updateMinimapWalls(activeWalls);
}

function applyQualitySettings() {
    app.graphicsDevice.maxPixelRatio = highQualityMode ? Math.min(window.devicePixelRatio || 1, 1.5) : 1;
    ui.setQualityLabel(highQualityMode);

    if (sunLight?.light) sunLight.light.castShadows = highQualityMode;
    if (groundEntity?.render) groundEntity.render.receiveShadows = highQualityMode;
    if (waterEntity) waterEntity.enabled = highQualityMode;

    for (const post of cornerPosts) {
        post.render.castShadows = highQualityMode;
        post.render.receiveShadows = highQualityMode;
    }
    for (const wallEnt of wallContainer.children) {
        if (wallEnt.render) {
            wallEnt.render.castShadows = highQualityMode;
            wallEnt.render.receiveShadows = highQualityMode;
        }
    }
    for (const shadowEnt of wallShadowEntities) {
        shadowEnt.enabled = highQualityMode;
    }
    player.setQuality(highQualityMode);
    enemy.setQuality(highQualityMode);

    app.resizeCanvas();
}

function startBattle() {
    keysDown.clear();
    combat.clearAll();
    ui.clearPopups();
    regenerateWalls();

    // Player spawns at stage right edge, facing left (-90 deg)
    const playerSpawnX = stage.halfW - stage.cellSize * 1.4;
    player.resetForBattle(playerSpawnX, 0, -90, playerLoadout.weapon, playerLoadout.armor);

    // Enemy spawns at stage left edge, facing right (+90 deg) with random weapon & armor
    const enemySpawnX = -stage.halfW + stage.cellSize * 1.4;
    const randWeapon = RANDOM_ENEMY_WEAPONS[Math.floor(Math.random() * RANDOM_ENEMY_WEAPONS.length)];
    const randArmor = RANDOM_ENEMY_ARMORS[Math.floor(Math.random() * RANDOM_ENEMY_ARMORS.length)];
    enemy.resetForBattle(enemySpawnX, 0, 90, randWeapon, randArmor);
    enemyAI.reset();

    const maxRange = stage.cellSize * GAME_CONSTANTS.VISION_RANGE_FACTOR;
    const startPlayerSeesEnemy = isTargetInVisionCone(player, enemy, activeWalls, stage, player.state.visionFovDeg, maxRange);
    updateVisionFovState(player.state, startPlayerSeesEnemy, 0);
    enemy.setVisible(startPlayerSeesEnemy);
    playerVisionCone?.setVisible(true);
    playerVisionCone?.update(player, activeWalls, startPlayerSeesEnemy, false);
    enemyVisionCone?.setVisible(startPlayerSeesEnemy);
    enemyVisionCone?.update(enemy, activeWalls, false, false);

    gameMode = 'battle';
    ui.setScreen('battle');
}

function createGroundQuadMesh(device, minX, maxX, minZ, maxZ) {
    const mesh = new pc.Mesh(device);
    mesh.setPositions(new Float32Array([
        minX, 0, minZ,
        maxX, 0, minZ,
        maxX, 0, maxZ,
        minX, 0, maxZ
    ]));
    mesh.setNormals(new Float32Array([
        0, 1, 0,
        0, 1, 0,
        0, 1, 0,
        0, 1, 0
    ]));
    mesh.setUvs(0, new Float32Array([
        0, 0,
        1, 0,
        1, 1,
        0, 1
    ]));
    mesh.setIndices(new Uint16Array([
        0, 3, 2,
        0, 2, 1
    ]));
    mesh.update();
    return mesh;
}

async function loadPlayCanvasModule() {
    try {
        return await import('playcanvas');
    } catch (primaryErr) {
        console.warn('Primary PlayCanvas CDN failed, trying unpkg fallback...', primaryErr);
        return await import('https://unpkg.com/playcanvas@2/build/playcanvas.mjs');
    }
}

async function initEngine() {
    try {
        pc = await loadPlayCanvasModule();

        const canvas = document.getElementById('application-canvas');
        try {
            app = new pc.Application(canvas, {
                graphicsDeviceOptions: {
                    antialias: true,
                    alpha: false,
                    powerPreference: 'default'
                }
            });
        } catch (aaErr) {
            console.warn('WebGL2 init with antialias=true failed, retrying with antialias=false...', aaErr);
            app = new pc.Application(canvas, {
                graphicsDeviceOptions: {
                    antialias: false,
                    alpha: false,
                    powerPreference: 'default'
                }
            });
        }

        app.setCanvasFillMode(pc.FILLMODE_FILL_WINDOW);
        app.setCanvasResolution(pc.RESOLUTION_AUTO);

        cameraEntity = new pc.Entity('MainCamera');
        cameraEntity.addComponent('camera', {
            clearColor: new pc.Color(0.05, 0.42, 0.59),
            nearClip: 1.0,
            farClip: 220,
            gammaCorrection: pc.GAMMA_SRGB,
            toneMapping: pc.TONEMAP_FILMIC
        });
        app.root.addChild(cameraEntity);
        fitCameraToStage(cameraEntity, stage, window.innerWidth, window.innerHeight);

        app.scene.ambientLight.set(0.56, 0.62, 0.68);

        sunLight = new pc.Entity('SunLight');
        sunLight.addComponent('light', {
            type: 'directional',
            color: new pc.Color(1.0, 0.96, 0.88),
            intensity: 1.35,
            castShadows: false,
            shadowResolution: 1024,
            shadowDistance: 85,
            numCascades: 1,
            shadowBias: 0.04,
            normalOffsetBias: 0.03,
            shadowIntensity: 0.42
        });
        sunLight.setLocalEulerAngles(54, 32, 0);
        app.root.addChild(sunLight);

        const device = app.graphicsDevice;
        const totalW = stage.width * stage.surroundScaleX;
        const totalD = stage.depth * stage.surroundScaleZ;

        const beachTexture = createBeachGroundTexture(pc, device, stage);
        const groundMat = new pc.StandardMaterial();
        groundMat.diffuse = new pc.Color(1, 1, 1);
        groundMat.diffuseMap = beachTexture;
        groundMat.gloss = 0.08;
        groundMat.metalness = 0.0;
        groundMat.useMetalness = false;
        groundMat.update();

        const groundMesh = createGroundQuadMesh(device, -totalW * 0.5, totalW * 0.5, -totalD * 0.5, totalD * 0.5);
        groundEntity = new pc.Entity('BeachGround');
        groundEntity.addComponent('render', {
            meshInstances: [new pc.MeshInstance(groundMesh, groundMat)],
            castShadows: false,
            receiveShadows: false
        });
        app.root.addChild(groundEntity);

        waterMat = createWaterWaveMaterial(pc, stage);
        const waterMesh = createGroundQuadMesh(device, -totalW * 0.5, totalW * 0.5, stage.depth * 0.20, totalD * 0.5);
        waterEntity = new pc.Entity('WaterWaves');
        waterEntity.setLocalPosition(0, 0.025, 0);
        waterEntity.addComponent('render', {
            meshInstances: [new pc.MeshInstance(waterMesh, waterMat)],
            castShadows: false,
            receiveShadows: false
        });
        waterEntity.enabled = false;
        app.root.addChild(waterEntity);

        const postMat = new pc.StandardMaterial();
        postMat.diffuse = new pc.Color(0.58, 0.36, 0.20);
        postMat.gloss = 0.12;
        postMat.update();

        const postMesh = pc.Mesh.fromGeometry(device, new pc.CylinderGeometry({
            radius: stage.cellSize * 0.16,
            height: stage.wallHeight * 0.55,
            heightSegments: 1,
            capSegments: 10
        }));

        const cornerCoords = [
            [-stage.halfW, -stage.halfD],
            [stage.halfW, -stage.halfD],
            [-stage.halfW, stage.halfD],
            [stage.halfW, stage.halfD]
        ];
        cornerPosts = [];
        for (let i = 0; i < cornerCoords.length; i++) {
            const [cx, cz] = cornerCoords[i];
            const post = new pc.Entity(`StageCorner_${i}`);
            post.setLocalPosition(cx, stage.wallHeight * 0.275, cz);
            post.addComponent('render', {
                meshInstances: [new pc.MeshInstance(postMesh, postMat)],
                castShadows: false,
                receiveShadows: false
            });
            app.root.addChild(post);
            cornerPosts.push(post);
        }

        const sandstoneTex = createSandstoneWallTexture(pc, device);
        const driftwoodTex = createDriftwoodWallTexture(pc, device);

        const sandstoneBody = new pc.StandardMaterial();
        sandstoneBody.diffuseMap = sandstoneTex;
        sandstoneBody.diffuse = new pc.Color(0.98, 0.92, 0.84);
        sandstoneBody.gloss = 0.1;
        sandstoneBody.update();

        const sandstoneCap = new pc.StandardMaterial();
        sandstoneCap.diffuseMap = sandstoneTex;
        sandstoneCap.diffuse = new pc.Color(1.0, 0.97, 0.90);
        sandstoneCap.emissive = new pc.Color(0.08, 0.05, 0.02);
        sandstoneCap.gloss = 0.16;
        sandstoneCap.update();

        const driftwoodBody = new pc.StandardMaterial();
        driftwoodBody.diffuseMap = driftwoodTex;
        driftwoodBody.diffuse = new pc.Color(0.95, 0.88, 0.80);
        driftwoodBody.gloss = 0.12;
        driftwoodBody.update();

        const driftwoodCap = new pc.StandardMaterial();
        driftwoodCap.diffuseMap = driftwoodTex;
        driftwoodCap.diffuse = new pc.Color(1.0, 0.93, 0.84);
        driftwoodCap.emissive = new pc.Color(0.06, 0.03, 0.01);
        driftwoodCap.gloss = 0.18;
        driftwoodCap.update();

        const contactShadow = new pc.StandardMaterial();
        contactShadow.diffuse = new pc.Color(0.32, 0.22, 0.11);
        contactShadow.opacity = 0.34;
        contactShadow.blendType = pc.BLEND_NORMAL;
        contactShadow.depthWrite = false;
        contactShadow.gloss = 0;
        contactShadow.update();

        wallMaterials = {
            sandstoneBody,
            sandstoneCap,
            driftwoodBody,
            driftwoodCap,
            contactShadow
        };

        wallContainer = new pc.Entity('WallsContainer');
        app.root.addChild(wallContainer);

        player = createRobotUnit(pc, app, stage, { isEnemy: false });
        enemy = createRobotUnit(pc, app, stage, { isEnemy: true });
        enemyAI = createEnemyAI(stage);
        combat = createCombatSystem(pc, app, stage, (x, z, text, kind) => {
            ui.spawnFloatingPopup(x, z, text, kind);
        });
        playerVisionCone = createVisionConeVisualizer(pc, app, stage, { isPlayer: true });
        enemyVisionCone = createVisionConeVisualizer(pc, app, stage, { isPlayer: false });

        regenerateWalls();
        player.resetForBattle(stage.halfW - stage.cellSize * 1.4, 0, -90, playerLoadout.weapon, playerLoadout.armor);
        enemy.resetForBattle(-stage.halfW + stage.cellSize * 1.4, 0, 90, 'gun', 'standard');
        applyQualitySettings();
        playerVisionCone.setVisible(true);
        playerVisionCone.update(player, activeWalls, false, false);
        enemyVisionCone.setVisible(true);
        enemyVisionCone.update(enemy, activeWalls, false, false);

        let elapsed = 0;
        let fpsAccum = 0;
        let frameCount = 0;
        let lastFpsText = '-- FPS';

        app.on('update', (dt) => {
            const safeDt = Math.min(dt, 0.05);

            if (highQualityMode) {
                elapsed += safeDt;
                waterMat.setParameter('uTime', elapsed);
            }

            fpsAccum += dt;
            frameCount += 1;
            if (fpsAccum >= 0.35) {
                const avgMs = (fpsAccum / frameCount) * 1000;
                const fps = Math.round(frameCount / fpsAccum);
                lastFpsText = `${fps} FPS (${avgMs.toFixed(1)}ms)`;
                fpsAccum = 0;
                frameCount = 0;
            }

            if (gameMode !== 'battle') {
                return;
            }

            const dirX = (keysDown.has('KeyD') ? 1 : 0) - (keysDown.has('KeyA') ? 1 : 0);
            const dirZ = (keysDown.has('KeyS') ? 1 : 0) - (keysDown.has('KeyW') ? 1 : 0);
            const guardHeld = keysDown.has('KeyN') && player.state.weapon === 'sword';

            if (keysDown.has('KeyJ') && player.state.attackCooldown <= 0 && player.state.reloadTimer <= 0) {
                combat.tryAttack(player, enemy, activeWalls);
            }

            player.update(safeDt, dirX, dirZ, guardHeld, activeWalls, highQualityMode);

            const aiCmd = enemyAI.update(safeDt, enemy, player, combat, activeWalls);
            enemy.update(safeDt, aiCmd.dirX, aiCmd.dirZ, aiCmd.guardHeld, activeWalls, highQualityMode, aiCmd.lookDir);

            resolveUnitSeparation(player, enemy, activeWalls);

            // Mutual vision rule: both Player and Enemy have 90 deg -> 120 deg (5s hold) frontal vision
            const maxRange = stage.cellSize * GAME_CONSTANTS.VISION_RANGE_FACTOR;
            const enemyCamoHidden = enemy.state.camoActive && enemy.state.camoSuccess;
            const playerSeesEnemy = !enemyCamoHidden && isTargetInVisionCone(
                player, enemy, activeWalls, stage, player.state.visionFovDeg, maxRange
            );
            updateVisionFovState(player.state, playerSeesEnemy, safeDt);

            enemy.setVisible(playerSeesEnemy);
            playerVisionCone.setVisible(player.state.hp > 0);
            playerVisionCone.update(player, activeWalls, playerSeesEnemy, player.state.visionHoldTimer > 0);

            enemyVisionCone.setVisible(playerSeesEnemy && enemy.state.hp > 0);
            if (playerSeesEnemy) {
                enemyVisionCone.update(enemy, activeWalls, aiCmd.seesPlayer, aiCmd.hasLastKnown);
            }

            combat.update(safeDt, player, enemy, activeWalls);
            ui.updateBattleHUD(pc, safeDt, cameraEntity.camera, player, enemy, lastFpsText, {
                playerSeesEnemy,
                aiSeesPlayer: aiCmd.seesPlayer,
                aiHasLkp: aiCmd.hasLastKnown
            });

            if (player.state.hp <= 0 || enemy.state.hp <= 0) {
                keysDown.clear();
                gameMode = 'result';
                ui.showResult(enemy.state.hp <= 0, player.state, enemy.state);
            }
        });

        app.start();
        engineReady = true;
        ui.setEngineStatus('아레나 준비 완료 — 게임 시작 또는 공장을 선택하세요.');

        if (pendingStart && gameMode === 'menu') {
            pendingStart = false;
            startBattle();
        }
    } catch (err) {
        console.error('Failed to initialize PlayCanvas arena:', err);
        ui.setEngineStatus(`초기화 오류: ${err?.message || err}`, true);
    }
}

window.addEventListener('keydown', (e) => {
    if (!engineReady || gameMode !== 'battle') return;

    if (e.code === 'KeyR') {
        regenerateWalls();
        return;
    }
    if (e.code === 'KeyJ') {
        keysDown.add(e.code);
        combat.tryAttack(player, enemy, activeWalls);
        return;
    }
    if (e.code === 'KeyN') {
        keysDown.add(e.code);
        if (player.state.weapon === 'gun') {
            combat.tryReload(player);
        }
        return;
    }
    if (e.code === 'KeyM') {
        if (player.state.armor === 'camo') {
            const res = player.activateCamo();
            if (res === true) {
                ui.spawnFloatingPopup(player.state.x, player.state.z, '위장 성공! (적 미감지 10초)', 'camo');
            } else if (res === false) {
                ui.spawnFloatingPopup(player.state.x, player.state.z, '위장 실패! (적이 감지함)', 'warn');
            } else if (player.state.camoCooldown > 0) {
                ui.spawnFloatingPopup(
                    player.state.x,
                    player.state.z,
                    `위장 쿨타임 ${Math.ceil(player.state.camoCooldown)}초`,
                    'info'
                );
            }
        }
        return;
    }
    if (e.code === 'KeyW' || e.code === 'KeyA' || e.code === 'KeyS' || e.code === 'KeyD') {
        keysDown.add(e.code);
    }
});

window.addEventListener('keyup', (e) => {
    keysDown.delete(e.code);
});

window.addEventListener('blur', () => {
    keysDown.clear();
});

window.addEventListener('resize', () => {
    if (!engineReady) return;
    app.resizeCanvas();
    fitCameraToStage(cameraEntity, stage, window.innerWidth, window.innerHeight);
});

initEngine();
