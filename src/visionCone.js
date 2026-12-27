import { GAME_CONSTANTS } from './gameData.js';
import { raycastWallsDistance } from './combatSystem.js';

/**
 * Renders a unit's dynamic frontal vision cone (90 deg -> 120 deg) on the ground,
 * clipped against walls and stage boundaries in real time.
 */
export function createVisionConeVisualizer(pc, app, stage, options = {}) {
    const isPlayer = Boolean(options.isPlayer);
    const device = app.graphicsDevice;
    const rayCount = 28;
    const vertexCount = rayCount + 2;

    const positions = new Float32Array(vertexCount * 3);
    const normals = new Float32Array(vertexCount * 3);
    const uvs = new Float32Array(vertexCount * 2);
    const indices = new Uint16Array(rayCount * 3);

    for (let i = 0; i < vertexCount; i++) {
        normals[i * 3 + 1] = 1;
        uvs[i * 2] = i === 0 ? 0 : 1;
        uvs[i * 2 + 1] = i === 0 ? 0 : (i - 1) / rayCount;
    }
    for (let i = 0; i < rayCount; i++) {
        indices[i * 3] = 0;
        indices[i * 3 + 1] = i + 2;
        indices[i * 3 + 2] = i + 1;
    }

    const mesh = new pc.Mesh(device);
    mesh.setPositions(positions);
    mesh.setNormals(normals);
    mesh.setUvs(0, uvs);
    mesh.setIndices(indices);
    mesh.update();

    const material = new pc.StandardMaterial();
    material.diffuse = isPlayer ? new pc.Color(0.28, 0.88, 1.0) : new pc.Color(1.0, 0.85, 0.15);
    material.emissive = isPlayer ? new pc.Color(0.14, 0.52, 0.72) : new pc.Color(0.85, 0.65, 0.05);
    material.opacity = isPlayer ? 0.16 : 0.24;
    material.blendType = pc.BLEND_NORMAL;
    material.depthWrite = false;
    material.cull = pc.CULLFACE_NONE;
    material.gloss = 0;
    material.update();

    const entity = new pc.Entity(isPlayer ? 'PlayerVisionCone' : 'EnemyVisionCone');
    entity.addComponent('render', {
        meshInstances: [new pc.MeshInstance(mesh, material)],
        castShadows: false,
        receiveShadows: false
    });
    app.root.addChild(entity);

    let lastMode = '';

    function setVisible(visible) {
        entity.enabled = Boolean(visible);
    }

    function update(unit, walls, seesTarget, isSearching) {
        if (!entity.enabled || unit.state.hp <= 0) {
            entity.enabled = false;
            return;
        }

        const mode = seesTarget ? 'alert' : (isSearching ? 'search' : 'patrol');
        if (mode !== lastMode) {
            lastMode = mode;
            if (isPlayer) {
                if (mode === 'alert') {
                    material.diffuse.set(0.32, 0.96, 0.78);
                    material.emissive.set(0.16, 0.62, 0.48);
                    material.opacity = 0.22;
                } else {
                    material.diffuse.set(0.28, 0.88, 1.0);
                    material.emissive.set(0.14, 0.52, 0.72);
                    material.opacity = 0.16;
                }
            } else if (mode === 'alert') {
                material.diffuse.set(1.0, 0.22, 0.20);
                material.emissive.set(0.90, 0.16, 0.14);
                material.opacity = 0.30;
            } else if (mode === 'search') {
                material.diffuse.set(1.0, 0.56, 0.14);
                material.emissive.set(0.85, 0.42, 0.06);
                material.opacity = 0.26;
            } else {
                material.diffuse.set(1.0, 0.85, 0.15);
                material.emissive.set(0.85, 0.65, 0.05);
                material.opacity = 0.22;
            }
            material.update();
        }

        const ox = unit.state.x;
        const oz = unit.state.z;
        const y = isPlayer ? 0.028 : 0.032;
        const facingRad = (unit.state.facingDeg * Math.PI) / 180;
        const fovDeg = unit.state.visionFovDeg || GAME_CONSTANTS.VISION_FOV_BASE_DEG;
        const halfFovRad = ((fovDeg * 0.5) * Math.PI) / 180;
        const maxDist = stage.cellSize * GAME_CONSTANTS.VISION_RANGE_FACTOR;

        positions[0] = ox;
        positions[1] = y;
        positions[2] = oz;

        for (let i = 0; i <= rayCount; i++) {
            const t = i / rayCount;
            const angle = facingRad - halfFovRad + t * (halfFovRad * 2);
            const dx = Math.sin(angle);
            const dz = Math.cos(angle);
            const hitDist = raycastWallsDistance(ox, oz, dx, dz, maxDist, walls, stage);

            const vIdx = (i + 1) * 3;
            positions[vIdx] = ox + dx * hitDist;
            positions[vIdx + 1] = y;
            positions[vIdx + 2] = oz + dz * hitDist;
        }

        mesh.setPositions(positions);
        mesh.update();
    }

    return {
        entity,
        setVisible,
        update
    };
}
