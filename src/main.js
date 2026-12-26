import * as pc from 'playcanvas';
import { createStageConfig } from './stageConfig.js';
import {
    createBeachGroundTexture,
    createSandstoneWallTexture,
    createDriftwoodWallTexture
} from './textures.js';
import { createWaterWaveMaterial } from './waterShader.js';
import { generateWallLayouts, buildWallEntities } from './wallGenerator.js';
import { fitCameraToStage } from './cameraFit.js';
import { createPlayerCharacter } from './playerCharacter.js';

const canvas = document.getElementById('application-canvas');
const statsEl = document.getElementById('stage-stats');
const perfEl = document.getElementById('perf-stats');
const regenBtn = document.getElementById('regen-btn');
const delayBtn = document.getElementById('delay-btn');
const qualityBtn = document.getElementById('quality-btn');

const app = new pc.Application(canvas, {
    graphicsDeviceOptions: {
        antialias: true,
        alpha: false,
        powerPreference: 'default'
    }
});

app.setCanvasFillMode(pc.FILLMODE_FILL_WINDOW);
app.setCanvasResolution(pc.RESOLUTION_AUTO);

// Quality mode: Low-spec disables all animations & shadows; High-spec enables both
let highQualityMode = false;
function applyQualitySettings() {
    app.graphicsDevice.maxPixelRatio = highQualityMode ? Math.min(window.devicePixelRatio || 1, 1.5) : 1;
    qualityBtn.textContent = highQualityMode ? '품질: 고사양' : '품질: 저사양';

    if (sunLight?.light) {
        sunLight.light.castShadows = highQualityMode;
    }
    if (groundEntity?.render) {
        groundEntity.render.receiveShadows = highQualityMode;
    }
    if (waterEntity) {
        waterEntity.enabled = highQualityMode;
    }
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

    app.resizeCanvas();
}

const stage = createStageConfig(window.innerWidth / Math.max(1, window.innerHeight));

// 1. Camera (PlayCanvas v2: gammaCorrection & toneMapping live on CameraComponent)
const cameraEntity = new pc.Entity('MainCamera');
cameraEntity.addComponent('camera', {
    clearColor: new pc.Color(0.05, 0.42, 0.59),
    nearClip: 1.0,
    farClip: 220,
    gammaCorrection: pc.GAMMA_SRGB,
    toneMapping: pc.TONEMAP_FILMIC
});
app.root.addChild(cameraEntity);
fitCameraToStage(cameraEntity, stage, window.innerWidth, window.innerHeight);

// 2. Warm Brawl-style sunlight & ambient fill
app.scene.ambientLight.set(0.56, 0.62, 0.68);

const sunLight = new pc.Entity('SunLight');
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

// 3. Procedural Beach Ground (Top = sand, Bottom 1/5 = ocean, Center = path ~1/20 width)
const device = app.graphicsDevice;
const totalW = stage.width * stage.surroundScaleX;
const totalD = stage.depth * stage.surroundScaleZ;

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

const beachTexture = createBeachGroundTexture(pc, device, stage);
const groundMat = new pc.StandardMaterial();
groundMat.diffuse = new pc.Color(1, 1, 1);
groundMat.diffuseMap = beachTexture;
groundMat.gloss = 0.08;
groundMat.metalness = 0.0;
groundMat.useMetalness = false;
groundMat.update();

const groundMesh = createGroundQuadMesh(device, -totalW * 0.5, totalW * 0.5, -totalD * 0.5, totalD * 0.5);
const groundEntity = new pc.Entity('BeachGround');
groundEntity.addComponent('render', {
    meshInstances: [new pc.MeshInstance(groundMesh, groundMat)],
    castShadows: false,
    receiveShadows: false
});
app.root.addChild(groundEntity);

// 4. Animated Shoreline Foam & Ocean Shimmer Layer (High-spec mode only, ocean zone only)
const waterMat = createWaterWaveMaterial(pc, stage);
const waterMesh = createGroundQuadMesh(device, -totalW * 0.5, totalW * 0.5, stage.depth * 0.20, totalD * 0.5);
const waterEntity = new pc.Entity('WaterWaves');
waterEntity.setLocalPosition(0, 0.025, 0);
waterEntity.addComponent('render', {
    meshInstances: [new pc.MeshInstance(waterMesh, waterMat)],
    castShadows: false,
    receiveShadows: false
});
waterEntity.enabled = false;
app.root.addChild(waterEntity);

// 5. Subtle Corner Marker Posts so exact stage rectangle boundaries are clear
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
const cornerPosts = [];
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

// 5. Shared Stylized Wall Materials (Sandstone + Driftwood)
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

const wallMaterials = {
    sandstoneBody,
    sandstoneCap,
    driftwoodBody,
    driftwoodCap,
    contactShadow
};

// 6. Random Wall Container & Player Character
const wallContainer = new pc.Entity('WallsContainer');
app.root.addChild(wallContainer);
let activeWallMeshes = [];
let activeWalls = [];
let wallShadowEntities = [];

const player = createPlayerCharacter(pc, app, stage);

function regenerateWalls() {
    while (wallContainer.children.length > 0) {
        wallContainer.children[0].destroy();
    }
    for (const mesh of activeWallMeshes) {
        mesh.destroy();
    }
    activeWallMeshes = [];
    wallShadowEntities = [];

    activeWalls = generateWallLayouts(stage);
    const built = buildWallEntities(pc, app, wallContainer, activeWalls, stage, wallMaterials, highQualityMode);
    activeWallMeshes = built.createdMeshes;
    wallShadowEntities = built.shadowEntities;
    player.ensureClearOfWalls(activeWalls);

    const countBy = (side, type) => activeWalls.filter((w) => w.side === side && w.type === type).length;
    const leftTotal = activeWalls.filter((w) => w.side === 'left').length;
    const rightTotal = activeWalls.filter((w) => w.side === 'right').length;
    const sCount = countBy('left', 'straight') + countBy('right', 'straight');
    const b1Count = countBy('left', 'bend1') + countBy('right', 'bend1');
    const b2Count = countBy('left', 'bend2') + countBy('right', 'bend2');

    statsEl.textContent = `벽: 좌 ${leftTotal} / 우 ${rightTotal} (1자 ${sCount} · 1꺾임 ${b1Count} · 2꺾임 ${b2Count})`;
}

regenerateWalls();
applyQualitySettings();

// 8. WASD Input (using e.code so Korean IME mode works seamlessly) + Optional Delay Probe
const keysDown = new Set();
const delaySteps = [0, 50, 100, 150];
let delayIndex = 0;
let simulatedDelayMs = 0;
const inputQueue = [];

function computeRawMoveDir() {
    const x = (keysDown.has('KeyD') ? 1 : 0) - (keysDown.has('KeyA') ? 1 : 0);
    const z = (keysDown.has('KeyS') ? 1 : 0) - (keysDown.has('KeyW') ? 1 : 0);
    return [x, z];
}

function recordInputSample() {
    if (simulatedDelayMs > 0) {
        const [x, z] = computeRawMoveDir();
        inputQueue.push({
            readyAt: performance.now() + simulatedDelayMs,
            x,
            z
        });
    }
}

let delayedDirX = 0;
let delayedDirZ = 0;

regenBtn.addEventListener('click', regenerateWalls);
delayBtn.addEventListener('click', () => {
    delayIndex = (delayIndex + 1) % delaySteps.length;
    simulatedDelayMs = delaySteps[delayIndex];
    inputQueue.length = 0;
    [delayedDirX, delayedDirZ] = computeRawMoveDir();
    delayBtn.textContent = `입력 지연: ${simulatedDelayMs}ms`;
});
qualityBtn.addEventListener('click', () => {
    highQualityMode = !highQualityMode;
    applyQualitySettings();
});
window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyR') {
        regenerateWalls();
        return;
    }
    if (e.code === 'KeyW' || e.code === 'KeyA' || e.code === 'KeyS' || e.code === 'KeyD') {
        if (!keysDown.has(e.code)) {
            keysDown.add(e.code);
            recordInputSample();
        }
    }
});
window.addEventListener('keyup', (e) => {
    if (keysDown.delete(e.code)) {
        recordInputSample();
    }
});
window.addEventListener('blur', () => {
    keysDown.clear();
    inputQueue.length = 0;
    delayedDirX = 0;
    delayedDirZ = 0;
});
window.addEventListener('resize', () => {
    app.resizeCanvas();
    fitCameraToStage(cameraEntity, stage, window.innerWidth, window.innerHeight);
});

let elapsed = 0;
let fpsAccum = 0;
let frameCount = 0;

app.on('update', (dt) => {
    const safeDt = Math.min(dt, 0.05);
    if (highQualityMode) {
        elapsed += safeDt;
        waterMat.setParameter('uTime', elapsed);
    }

    let dirX = 0;
    let dirZ = 0;
    if (simulatedDelayMs === 0) {
        [dirX, dirZ] = computeRawMoveDir();
    } else {
        const now = performance.now();
        while (inputQueue.length > 0 && inputQueue[0].readyAt <= now) {
            const sample = inputQueue.shift();
            delayedDirX = sample.x;
            delayedDirZ = sample.z;
        }
        dirX = delayedDirX;
        dirZ = delayedDirZ;
    }

    player.update(safeDt, dirX, dirZ, activeWalls, highQualityMode);

    fpsAccum += dt;
    frameCount += 1;
    if (fpsAccum >= 0.35) {
        const avgMs = (fpsAccum / frameCount) * 1000;
        const fps = Math.round(frameCount / fpsAccum);
        perfEl.textContent = `WASD 이동 · ${fps} FPS (${avgMs.toFixed(1)}ms)`;
        fpsAccum = 0;
        frameCount = 0;
    }
});

app.start();
