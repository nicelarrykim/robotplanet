/**
 * Fits a Brawl-Stars-style angled overhead perspective camera so the entire
 * rectangular stage (including wall height) stays inside the browser viewport
 * with no scrolling and no clipping.
 */
export function fitCameraToStage(cameraEntity, stage, viewportWidth, viewportHeight) {
    const aspect = Math.max(0.5, viewportWidth / Math.max(1, viewportHeight));
    const fovDeg = 32;
    const fovRad = (fovDeg * Math.PI) / 180;
    const pitchDeg = 58;
    const pitchRad = (pitchDeg * Math.PI) / 180;

    const sinP = Math.sin(pitchRad);
    const cosP = Math.cos(pitchRad);

    // Camera basis vectors for Euler (-pitchDeg, 0, 0)
    const forwardY = -sinP;
    const forwardZ = -cosP;
    const upY = cosP;
    const upZ = -sinP;

    const tanHalfFovY = Math.tan(fovRad * 0.5);
    const tanHalfFovX = tanHalfFovY * aspect;

    const corners = [
        [-stage.halfW, 0, -stage.halfD],
        [stage.halfW, 0, -stage.halfD],
        [-stage.halfW, 0, stage.halfD],
        [stage.halfW, 0, stage.halfD],
        [-stage.halfW, stage.wallHeight, -stage.halfD],
        [stage.halfW, stage.wallHeight, -stage.halfD],
        [-stage.halfW, stage.wallHeight, stage.halfD],
        [stage.halfW, stage.wallHeight, stage.halfD]
    ];

    let dist = Math.max(stage.width, stage.depth) * 1.45;
    let targetZ = 0;
    const margin = 0.965;

    for (let iter = 0; iter < 8; iter++) {
        const camY = dist * sinP;
        const camZ = targetZ + dist * cosP;

        let minY = Infinity;
        let maxY = -Infinity;
        let maxAbsX = 0;

        for (const [px, py, pz] of corners) {
            const dx = px;
            const dy = py - camY;
            const dz = pz - camZ;

            const cY = dy * upY + dz * upZ;
            const depth = Math.max(0.1, dy * forwardY + dz * forwardZ);

            const ndcX = dx / (depth * tanHalfFovX);
            const ndcY = cY / (depth * tanHalfFovY);

            if (ndcY < minY) minY = ndcY;
            if (ndcY > maxY) maxY = ndcY;
            if (Math.abs(ndcX) > maxAbsX) maxAbsX = Math.abs(ndcX);
        }

        // Recenter vertically in perspective space
        const midY = (minY + maxY) * 0.5;
        targetZ -= midY * dist * tanHalfFovY * 0.65;

        // Scale distance to fit both axes within margin
        const spanY = Math.max(0.01, (maxY - minY) * 0.5);
        const scale = Math.max(maxAbsX / margin, spanY / margin);
        dist *= scale;
    }

    cameraEntity.camera.fov = fovDeg;
    cameraEntity.setLocalPosition(0, dist * sinP, targetZ + dist * cosP);
    cameraEntity.setLocalEulerAngles(-pitchDeg, 0, 0);
}
