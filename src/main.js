import { createStageConfig, updateStageConfig } from './stageConfig.js';
import { RANDOM_ENEMY_ARMORS, RESOLUTION_PRESETS, RESOLUTION_STORAGE_KEY } from './gameData.js';
import {
    createBeachGroundTexture,
    createSandstoneWallTexture,
    createDriftwoodWallTexture
} from './textures.js';
import { createWaterWaveMaterial } from './waterShader.js';
import { generateWallLayouts, buildWallEntities } from './wallGenerator.js';
import { fitCameraToStage } from './cameraFit.js';
import { createRobotUnit, resolveUnitSeparation } from './robotUnit.js';
import { createCombatSystem } from './combatSystem.js';
import { createCombatDirector } from './ai/combatDirector.js';
import { createEnemyController } from './ai/enemyAI.js';
import { buildWallNavGraph } from './ai/navGraph.js';
import { createHeartSystem } from './heartPickup.js';
import { createSoundFX } from './soundFX.js';
import { createUIManager } from './uiManager.js';

function loadSavedResolutionId() {
    try {
        const saved = localStorage.getItem(RESOLUTION_STORAGE_KEY);
        if (saved && RESOLUTION_PRESETS[saved]) return saved;
    } catch {
        // Ignore storage restrictions
    }
    return '1920x1200';
}

const initialResolutionId = loadSavedResolutionId();
const stage = createStageConfig(RESOLUTION_PRESETS[initialResolutionId].aspect);

// Only gun is valid right now; sword & bomb are disabled
const playerLoadout = {
    weapon: 'gun',
    armor: 'none',
    resolution: initialResolutionId
};

let highQualityMode = false;
let debugAIMode = false;
let gameMode = 'menu'; // 'menu' | 'factory' | 'battle' | 'result'
let pendingStart = false;
let engineReady = false;

let pc = null;
let app = null;
let cameraEntity = null;
let sunLight = null;
let groundEntity = null;
let beachTexture = null;
let waterMat = null;
let waterEntity = null;
let cornerPosts = [];
let wallMaterials = null;
let wallContainer = null;
let activeWallMeshes = [];
let activeWalls = [];
let wallNavGraph = null;
let wallShadowEntities = [];
let player = null;
let enemy = null;
let enemyAI = null;
let combatDirector = null;
let combat = null;
let hearts = null;
let aimNearVec = null;
let aimFarVec = null;
const aimWorldPoint = { x: 0, z: 0 };

const keysDown = new Set();
const mouseScreen = {
    x: window.innerWidth * 0.5,
    y: window.innerHeight * 0.5
};
let mouseLeftDown = false;
const gameViewportEl = document.getElementById('game-viewport');
const appCanvas = document.getElementById('application-canvas');
const sfx = createSoundFX();

function getViewportMetrics() {
    const preset = RESOLUTION_PRESETS[playerLoadout.resolution] || RESOLUTION_PRESETS['1920x1200'];
    const winW = Math.max(320, window.innerWidth);
    const winH = Math.max(240, window.innerHeight);
    const cssWidth = Math.round(Math.min(winW, winH * preset.aspect));
    const cssHeight = Math.round(cssWidth / preset.aspect);
    return {
        cssWidth,
        cssHeight,
        preset
    };
}

function applyViewportLayout() {
    const { cssWidth, cssHeight } = getViewportMetrics();
    if (gameViewportEl) {
        gameViewportEl.style.width = `${cssWidth}px`;
        gameViewportEl.style.height = `${cssHeight}px`;
    }
    if (appCanvas) {
        appCanvas.style.width = `${cssWidth}px`;
        appCanvas.style.height = `${cssHeight}px`;
        if (!app) {
            appCanvas.width = cssWidth;
            appCanvas.height = cssHeight;
        }
    }
    if (app && app.graphicsDevice) {
        app.resizeCanvas(cssWidth, cssHeight);
        if (app.graphicsDevice.width <= 0 || app.graphicsDevice.height <= 0) {
            app.graphicsDevice.resizeCanvas(Math.max(1, cssWidth), Math.max(1, cssHeight));
        }
    }
    if (cameraEntity?.camera) {
        fitCameraToStage(cameraEntity, stage, cssWidth, cssHeight);
    }
}

const ui = createUIManager(stage, playerLoadout, {
    onStartGame: () => {
        if (!engineReady) {
            pendingStart = true;
            ui.setEngineStatus('3D 아레나 로딩 중입니다... 잠시만 기다려주세요.');
            return;
        }
        startBattle();
    },
    onSelectResolution: (resId) => {
        const preset = RESOLUTION_PRESETS[resId];
        if (!preset) return;
        playerLoadout.resolution = preset.id;
        try {
            localStorage.setItem(RESOLUTION_STORAGE_KEY, preset.id);
        } catch {
            // Ignore storage restrictions
        }
        updateStageConfig(stage, preset.aspect);
        ui.resizeMinimap();
        ui.renderLoadoutSummary();
        applyViewportLayout();
        if (engineReady) {
            rebuildArenaForStage();
        }
    },
    onRegenerateWalls: () => {
        if (engineReady && gameMode === 'battle') regenerateWalls();
    },
    onToggleQuality: () => {
        highQualityMode = !highQualityMode;
        if (engineReady) applyQualitySettings();
    },
    onToggleDebug: () => {
        debugAIMode = !debugAIMode;
        ui.setDebugLabel(debugAIMode);
    },
    onBackToMenu: () => {
        keysDown.clear();
        mouseLeftDown = false;
        combat?.clearAll();
        hearts?.reset();
        ui.clearPopups();
        appCanvas.classList.remove('battle-active');
        gameMode = 'menu';
        ui.setScreen('menu');
    }
});

ui.setScreen('menu');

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

    const clearance = (enemy?.state.radius || stage.cellSize * 0.6) * 0.85;
    wallNavGraph = buildWallNavGraph(activeWalls, stage, clearance);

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

    applyViewportLayout();
}

function updateMouseAimWorld() {
    if (!engineReady || !cameraEntity?.camera) return null;
    const cam = cameraEntity.camera;
    if (!aimNearVec) aimNearVec = new pc.Vec3();
    if (!aimFarVec) aimFarVec = new pc.Vec3();

    cam.screenToWorld(mouseScreen.x, mouseScreen.y, cam.nearClip, aimNearVec);
    cam.screenToWorld(mouseScreen.x, mouseScreen.y, cam.farClip, aimFarVec);

    const dy = aimFarVec.y - aimNearVec.y;
    if (Math.abs(dy) < 1e-5) return null;
    const t = -aimNearVec.y / dy;
    if (t <= 0) return null;

    aimWorldPoint.x = aimNearVec.x + (aimFarVec.x - aimNearVec.x) * t;
    aimWorldPoint.z = aimNearVec.z + (aimFarVec.z - aimNearVec.z) * t;
    return aimWorldPoint;
}

function startBattle() {
    keysDown.clear();
    mouseLeftDown = false;
    combat.clearAll();
    ui.clearPopups();
    regenerateWalls();

    // Player spawns at stage right edge, facing left (-90 deg)
    const playerSpawnX = stage.halfW - stage.cellSize * 2.0;
    player.resetForBattle(playerSpawnX, 0, -90, playerLoadout.weapon, playerLoadout.armor);

    // 1:1 Enemy spawns at stage left edge with gun + random armor (KITER AI)
    const enemySpawnX = -stage.halfW + stage.cellSize * 2.0;
    const randArmor = RANDOM_ENEMY_ARMORS[Math.floor(Math.random() * RANDOM_ENEMY_ARMORS.length)];
    enemy.resetForBattle(enemySpawnX, 0, 90, 'gun', randArmor);
    combatDirector.reset();
    enemyAI.reset();
    hearts.reset();

    appCanvas.classList.add('battle-active');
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

function rebuildArenaForStage() {
    const device = app.graphicsDevice;

    groundEntity?.destroy();
    waterEntity?.destroy();
    beachTexture?.destroy();
    for (const post of cornerPosts) post.destroy();
    cornerPosts = [];
    player?.destroy();
    enemy?.destroy();
    combat?.destroy();
    hearts?.destroy();

    const totalW = stage.width * stage.surroundScaleX;
    const totalD = stage.depth * stage.surroundScaleZ;

    beachTexture = createBeachGroundTexture(pc, device, stage);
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

    player = createRobotUnit(pc, app, stage, { isEnemy: false });
    enemy = createRobotUnit(pc, app, stage, { isEnemy: true });
    combatDirector = createCombatDirector();
    enemyAI = createEnemyController(enemy, 'KITER', stage);
    combat = createCombatSystem(
        pc,
        app,
        stage,
        (x, z, text, kind) => {
            ui.spawnFloatingPopup(x, z, text, kind);
        },
        {
            onGunFired: (unit, emptied) => {
                sfx.playGunshot(unit.state.isEnemy);
                if (!unit.state.isEnemy && emptied) {
                    sfx.playReloadNeeded();
                }
            },
            onGunEmpty: (unit) => {
                if (!unit.state.isEnemy) {
                    sfx.playEmptyClick();
                    ui.triggerReloadWarning();
                }
            },
            onReloadStart: (unit) => {
                if (!unit.state.isEnemy) {
                    sfx.playReloadStart();
                }
            }
        }
    );

    hearts = createHeartSystem(pc, app, stage, {
        onSpawn: (pos) => {
            sfx.playHeartSpawn();
            ui.spawnFloatingPopup(pos.x, pos.z, '에너지 하트 등장! (+30)', 'heal');
        },
        onPickup: (unit, gained, pos) => {
            sfx.playHeartPickup(unit.state.isEnemy);
            const who = unit.state.isEnemy ? '적' : '나';
            const label = gained > 0 ? `${who} +${gained} 에너지!` : `${who} 하트 획득!`;
            ui.spawnFloatingPopup(pos.x, pos.z, label, 'heal');
        },
        onExpire: (pos) => {
            ui.spawnFloatingPopup(pos.x, pos.z, '하트 소멸', 'info');
        }
    });

    regenerateWalls();
    player.resetForBattle(stage.halfW - stage.cellSize * 2.0, 0, -90, playerLoadout.weapon, playerLoadout.armor);
    enemy.resetForBattle(-stage.halfW + stage.cellSize * 2.0, 0, 90, 'gun', 'standard');
    enemyAI.reset();
    hearts.reset();
    applyQualitySettings();
}

async function initEngine() {
    try {
        pc = await loadPlayCanvasModule();

        applyViewportLayout();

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

        app.setCanvasFillMode(pc.FILLMODE_NONE);
        app.setCanvasResolution(pc.RESOLUTION_AUTO);
        applyViewportLayout();

        cameraEntity = new pc.Entity('MainCamera');
        cameraEntity.addComponent('camera', {
            clearColor: new pc.Color(0.05, 0.42, 0.59),
            nearClip: 1.0,
            farClip: 220,
            gammaCorrection: pc.GAMMA_SRGB,
            toneMapping: pc.TONEMAP_FILMIC
        });
        app.root.addChild(cameraEntity);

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

        rebuildArenaForStage();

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
            const aimWorld = updateMouseAimWorld();

            player.update(safeDt, dirX, dirZ, aimWorld, activeWalls, false, highQualityMode);

            // Hold left mouse button for continuous firing
            if (mouseLeftDown && player.state.attackCooldown <= 0 && player.state.reloadTimer <= 0) {
                combat.tryAttack(player, enemy, activeWalls);
            }

            hearts.update(safeDt, player, enemy, activeWalls, highQualityMode);
            const heartState = hearts.getState();

            // Tactical 1:1 CombatDirector + KITER AI update (with corner-graph detour & heart pursuit)
            const controllers = [enemyAI];
            combatDirector.update(safeDt, player, controllers);
            enemyAI.update(
                safeDt,
                player,
                controllers,
                combat,
                activeWalls,
                combat.getActiveBullets(),
                highQualityMode,
                wallNavGraph,
                heartState
            );

            resolveUnitSeparation(player, enemy, activeWalls, stage);

            combat.update(safeDt, player, enemy, activeWalls);
            ui.updateBattleHUD(
                pc,
                safeDt,
                cameraEntity.camera,
                player,
                enemy,
                lastFpsText,
                debugAIMode ? enemyAI.debug : null,
                heartState
            );

            if (player.state.hp <= 0 || enemy.state.hp <= 0) {
                keysDown.clear();
                mouseLeftDown = false;
                appCanvas.classList.remove('battle-active');
                gameMode = 'result';
                ui.showResult(enemy.state.hp <= 0, player.state, enemy.state);
            }
        });

        app.start();
        engineReady = true;
        applyViewportLayout();
        requestAnimationFrame(() => applyViewportLayout());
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

function updateMouseScreenFromEvent(e) {
    const rect = appCanvas.getBoundingClientRect();
    mouseScreen.x = e.clientX - rect.left;
    mouseScreen.y = e.clientY - rect.top;
}

window.addEventListener('mousemove', (e) => {
    updateMouseScreenFromEvent(e);
});

window.addEventListener('mousedown', (e) => {
    if (!engineReady || gameMode !== 'battle') return;
    if (e.target && e.target.closest && e.target.closest('button, .modal-backdrop, .panel, .minimap-box, .status-card, .hud-controls')) {
        return;
    }

    updateMouseScreenFromEvent(e);

    const aimWorld = updateMouseAimWorld();
    if (aimWorld) {
        const dx = aimWorld.x - player.state.x;
        const dz = aimWorld.z - player.state.z;
        if (dx * dx + dz * dz > 1e-6) {
            player.state.facingDeg = (Math.atan2(dx, dz) * 180) / Math.PI;
            player.syncTransform();
        }
    }

    if (e.button === 0) {
        sfx.unlock();
        mouseLeftDown = true;
        if (player.state.ammo <= 0 && player.state.reloadTimer <= 0) {
            ui.triggerReloadWarning();
        }
        combat.tryAttack(player, enemy, activeWalls);
    } else if (e.button === 2) {
        sfx.unlock();
        combat.tryReload(player);
    }
});

window.addEventListener('mouseup', (e) => {
    if (e.button === 0) {
        mouseLeftDown = false;
    }
});

window.addEventListener('contextmenu', (e) => {
    if (gameMode === 'battle') {
        e.preventDefault();
    }
});

window.addEventListener('keydown', (e) => {
    if (!engineReady || gameMode !== 'battle') return;

    if (e.code === 'KeyW' || e.code === 'KeyA' || e.code === 'KeyS' || e.code === 'KeyD') {
        keysDown.add(e.code);
        return;
    }
    if (e.code === 'KeyR') {
        regenerateWalls();
        return;
    }
    if (e.code === 'KeyV') {
        debugAIMode = !debugAIMode;
        ui.setDebugLabel(debugAIMode);
        return;
    }
    if (e.code === 'KeyM') {
        if (player.state.armor === 'camo') {
            const res = player.activateCamo();
            if (res === true) {
                ui.spawnFloatingPopup(player.state.x, player.state.z, '위장 발동 (10초)', 'camo');
            } else if (res === false) {
                ui.spawnFloatingPopup(player.state.x, player.state.z, '위장 실패', 'warn');
            } else if (player.state.camoCooldown > 0) {
                ui.spawnFloatingPopup(
                    player.state.x,
                    player.state.z,
                    `위장 쿨타임 ${Math.ceil(player.state.camoCooldown)}초`,
                    'info'
                );
            }
        }
    }
});

window.addEventListener('keyup', (e) => {
    keysDown.delete(e.code);
});

window.addEventListener('blur', () => {
    keysDown.clear();
    mouseLeftDown = false;
});

window.addEventListener('resize', () => {
    if (!engineReady) {
        applyViewportLayout();
        return;
    }
    applyViewportLayout();
});

initEngine();
