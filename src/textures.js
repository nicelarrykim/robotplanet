import { getShoreV, getPathCenterU, getPathHalfWidthU } from './stageConfig.js';

function clamp01(v) {
    return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0, edge1, x) {
    const t = clamp01((x - edge0) / (edge1 - edge0));
    return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
    return a + (b - a) * t;
}

function hash2(x, y) {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
    return s - Math.floor(s);
}

function valueNoise(x, y) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);

    const a = hash2(ix, iy);
    const b = hash2(ix + 1, iy);
    const c = hash2(ix, iy + 1);
    const d = hash2(ix + 1, iy + 1);

    return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}

/**
 * Generates the seamless procedural beach ground texture (dry sand, natural
 * center path, wet shoreline gradient, shallow turquoise water, deep ocean,
 * and subtle outer-stage apron shading).
 */
export function createBeachGroundTexture(pc, device, stage) {
    const width = 1024;
    const height = 512;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');

    const img = ctx.createImageData(width, height);
    const data = img.data;

    const totalW = stage.width * stage.surroundScaleX;
    const totalD = stage.depth * stage.surroundScaleZ;

    // Color palette (Brawl Stars warm beach tones with clear sand vs path contrast)
    const drySandA = [242, 201, 118];
    const drySandB = [226, 179, 96];
    const wetSand = [184, 134, 74];
    const pathCore = [252, 244, 218];
    const pathEdge = [196, 146, 86];
    const shallowWater = [64, 219, 212];
    const midWater = [28, 166, 198];
    const deepWater = [13, 106, 150];

    for (let py = 0; py < height; py++) {
        const tv = py / (height - 1);
        const worldZ = (tv - 0.5) * totalD;
        const vStage = worldZ / stage.depth + 0.5;

        const pathCenterU = getPathCenterU(vStage);
        const pathHalfW = getPathHalfWidthU(vStage);

        for (let px = 0; px < width; px++) {
            const tu = px / (width - 1);
            const worldX = (tu - 0.5) * totalW;
            const uStage = worldX / stage.width + 0.5;

            const vShore = getShoreV(uStage);

            // Soft multi-scale sand grain & dune ripples
            const nLarge = valueNoise(worldX * 0.28 + 3.1, worldZ * 0.28 - 1.7);
            const nMed = valueNoise(worldX * 1.15 - 5.2, worldZ * 1.15 + 2.4);
            const nFine = hash2(px * 0.73, py * 0.73);
            const ripple = 0.5 + 0.5 * Math.sin(worldZ * 2.2 + nLarge * 3.2 + worldX * 0.25);

            // Base dry sand color
            const sandMix = clamp01(0.35 * nLarge + 0.35 * ripple + 0.15 * nMed + 0.08 * (nFine - 0.5));
            let r = lerp(drySandB[0], drySandA[0], sandMix);
            let g = lerp(drySandB[1], drySandA[1], sandMix);
            let b = lerp(drySandB[2], drySandA[2], sandMix);

            // Organic center path (width ~ 1/20 of stage width)
            // Perturb edge organically with noise so the boundary feels natural
            const edgeJitter = (nMed - 0.5) * 0.0055 + (nLarge - 0.5) * 0.004;
            const distU = Math.abs(uStage - pathCenterU) + edgeJitter;

            // Fade path naturally before entering the ocean
            const pathFadeShore = 1.0 - smoothstep(vShore - 0.09, vShore - 0.01, vStage);
            // Fade softly outside the top edge too, or keep continuous
            const inPathCore = 1.0 - smoothstep(pathHalfW * 0.62, pathHalfW * 1.08, distU);
            const inPathRim = smoothstep(pathHalfW * 0.55, pathHalfW * 0.92, distU) *
                (1.0 - smoothstep(pathHalfW * 0.92, pathHalfW * 1.32, distU));

            const pathStrength = inPathCore * pathFadeShore;
            const rimStrength = inPathRim * pathFadeShore * 0.55;

            if (rimStrength > 0.001) {
                r = lerp(r, pathEdge[0], rimStrength);
                g = lerp(g, pathEdge[1], rimStrength);
                b = lerp(b, pathEdge[2], rimStrength);
            }
            if (pathStrength > 0.001) {
                const stoneVar = 0.88 + 0.12 * nMed + 0.05 * (nFine - 0.5);
                r = lerp(r, pathCore[0] * stoneVar, pathStrength * 0.9);
                g = lerp(g, pathCore[1] * stoneVar, pathStrength * 0.9);
                b = lerp(b, pathCore[2] * stoneVar, pathStrength * 0.9);
            }

            // Wet sand band right above the natural shoreline
            const wetBlend = smoothstep(vShore - 0.055, vShore - 0.002, vStage) *
                (1.0 - smoothstep(vShore - 0.002, vShore + 0.01, vStage));
            if (wetBlend > 0.001) {
                r = lerp(r, wetSand[0], wetBlend * 0.88);
                g = lerp(g, wetSand[1], wetBlend * 0.88);
                b = lerp(b, wetSand[2], wetBlend * 0.88);
            }

            // Water transition from shoreline downward
            const waterMask = smoothstep(vShore - 0.005, vShore + 0.012, vStage);
            if (waterMask > 0.001) {
                const depthT = clamp01((vStage - vShore) / 0.22);
                let wr, wg, wb;
                if (depthT < 0.38) {
                    const lt = depthT / 0.38;
                    wr = lerp(shallowWater[0], midWater[0], lt);
                    wg = lerp(shallowWater[1], midWater[1], lt);
                    wb = lerp(shallowWater[2], midWater[2], lt);
                } else {
                    const lt = (depthT - 0.38) / 0.62;
                    wr = lerp(midWater[0], deepWater[0], lt);
                    wg = lerp(midWater[1], deepWater[1], lt);
                    wb = lerp(midWater[2], deepWater[2], lt);
                }
                // Subtle caustic shimmer in shallow water
                const caustic = (1.0 - depthT) * (nMed - 0.5) * 18;
                r = lerp(r, wr + caustic, waterMask);
                g = lerp(g, wg + caustic, waterMask);
                b = lerp(b, wb + caustic * 0.6, waterMask);

                // Static crisp seafoam edge along the curved shoreline
                const foamBand = smoothstep(vShore - 0.004, vShore + 0.003, vStage) *
                    (1.0 - smoothstep(vShore + 0.006, vShore + 0.017, vStage));
                if (foamBand > 0.001) {
                    r = lerp(r, 244, foamBand * 0.78);
                    g = lerp(g, 252, foamBand * 0.78);
                    b = lerp(b, 255, foamBand * 0.78);
                }
            }

            // Playable stage boundary soft visual cue (slightly richer inside stage, subtly muted outside)
            const edgeDistX = Math.abs(uStage - 0.5) - 0.5;
            const edgeDistZ = Math.abs(vStage - 0.5) - 0.5;
            const outDist = Math.max(edgeDistX, edgeDistZ);
            if (outDist > 0) {
                const dim = smoothstep(0.0, 0.025, outDist) * 0.16;
                r *= 1.0 - dim;
                g *= 1.0 - dim;
                b *= 1.0 - dim * 0.65;
            }

            // Subtle warm border trim right along the playable stage edge (on sand)
            const onStageBorder = Math.abs(outDist) < 0.0032 &&
                edgeDistX <= 0.0032 &&
                edgeDistZ <= 0.0032 &&
                vStage < vShore - 0.005;
            if (onStageBorder) {
                r = lerp(r, 206, 0.42);
                g = lerp(g, 152, 0.42);
                b = lerp(b, 84, 0.42);
            }

            const idx = (py * width + px) * 4;
            data[idx] = Math.max(0, Math.min(255, r));
            data[idx + 1] = Math.max(0, Math.min(255, g));
            data[idx + 2] = Math.max(0, Math.min(255, b));
            data[idx + 3] = 255;
        }
    }

    ctx.putImageData(img, 0, 0);

    // Paint organic stepping pebbles along the center path for Brawl-style detail
    const worldToPxX = (x) => ((x / totalW) + 0.5) * width;
    const worldToPxY = (z) => ((z / totalD) + 0.5) * height;

    for (let i = 0; i < 42; i++) {
        const v = 0.02 + (i / 42) * 0.72;
        const uCenter = getPathCenterU(v);
        const halfW = getPathHalfWidthU(v);
        const jitterU = (hash2(i, 7.1) - 0.5) * halfW * 1.1;
        const x = (uCenter + jitterU - 0.5) * stage.width;
        const z = (v - 0.5) * stage.depth;

        const rx = 2.5 + hash2(i, 3.3) * 4.0;
        const ry = 1.8 + hash2(i, 9.7) * 2.8;
        const angle = hash2(i, 1.9) * Math.PI;

        ctx.save();
        ctx.translate(worldToPxX(x), worldToPxY(z));
        ctx.rotate(angle);
        ctx.fillStyle = i % 3 === 0 ? 'rgba(222, 188, 128, 0.48)' : 'rgba(255, 244, 214, 0.55)';
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }

    // Subtle beach shells along the sand margins outside the center path
    for (let i = 0; i < 24; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        const u = 0.5 + side * (0.08 + hash2(i, 13.4) * 0.39);
        const vShore = getShoreV(u);
        const v = 0.06 + hash2(i, 21.8) * (vShore - 0.14);
        const x = (u - 0.5) * stage.width;
        const z = (v - 0.5) * stage.depth;

        ctx.save();
        ctx.translate(worldToPxX(x), worldToPxY(z));
        ctx.rotate(hash2(i, 4.2) * Math.PI * 2);
        ctx.fillStyle = i % 4 === 0 ? 'rgba(255, 178, 148, 0.65)' : 'rgba(255, 244, 224, 0.62)';
        ctx.beginPath();
        ctx.ellipse(0, 0, 2.2, 1.6, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }

    const texture = new pc.Texture(device, {
        name: 'BeachGroundTexture',
        width,
        height,
        format: pc.PIXELFORMAT_SRGBA8,
        flipY: false,
        mipmaps: true,
        minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR,
        magFilter: pc.FILTER_LINEAR,
        addressU: pc.ADDRESS_CLAMP_TO_EDGE,
        addressV: pc.ADDRESS_CLAMP_TO_EDGE
    });
    texture.setSource(canvas);
    return texture;
}

/**
 * Generates stylized Brawl-like beach sandstone block texture.
 */
export function createSandstoneWallTexture(pc, device) {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#e7a95c';
    ctx.fillRect(0, 0, size, size);

    // Subtle stone blocks
    const blocks = [
        { x: 6, y: 6, w: 118, h: 116, c: '#f0b96e' },
        { x: 132, y: 6, w: 118, h: 116, c: '#e3a154' },
        { x: 6, y: 130, w: 74, h: 120, c: '#e5a456' },
        { x: 88, y: 130, w: 162, h: 120, c: '#f2be76' }
    ];

    for (const blk of blocks) {
        ctx.fillStyle = blk.c;
        ctx.fillRect(blk.x, blk.y, blk.w, blk.h);

        // Top highlight edge
        ctx.fillStyle = 'rgba(255, 244, 208, 0.45)';
        ctx.fillRect(blk.x, blk.y, blk.w, 8);

        // Bottom shadow edge
        ctx.fillStyle = 'rgba(138, 82, 34, 0.28)';
        ctx.fillRect(blk.x, blk.y + blk.h - 8, blk.w, 8);
    }

    // Crisp mortar outline
    ctx.strokeStyle = 'rgba(132, 77, 34, 0.52)';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, size - 4, size - 4);

    const texture = new pc.Texture(device, {
        name: 'SandstoneWallTexture',
        width: size,
        height: size,
        format: pc.PIXELFORMAT_SRGBA8,
        mipmaps: true,
        minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR,
        magFilter: pc.FILTER_LINEAR,
        addressU: pc.ADDRESS_REPEAT,
        addressV: pc.ADDRESS_REPEAT
    });
    texture.setSource(canvas);
    return texture;
}

/**
 * Generates stylized tropical driftwood / beach crate texture.
 */
export function createDriftwoodWallTexture(pc, device) {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#b97843';
    ctx.fillRect(0, 0, size, size);

    // Horizontal wood planks
    const plankColors = ['#ca874f', '#ba7943', '#cf8d56', '#b2713c'];
    const plankH = size / 4;
    for (let i = 0; i < 4; i++) {
        const y = i * plankH;
        ctx.fillStyle = plankColors[i];
        ctx.fillRect(0, y + 2, size, plankH - 4);

        ctx.fillStyle = 'rgba(255, 224, 174, 0.28)';
        ctx.fillRect(0, y + 2, size, 6);

        ctx.fillStyle = 'rgba(78, 42, 18, 0.35)';
        ctx.fillRect(0, y + plankH - 5, size, 4);
    }

    // Outer frame border
    ctx.strokeStyle = '#8b5126';
    ctx.lineWidth = 14;
    ctx.strokeRect(7, 7, size - 14, size - 14);

    // Inner bright trim
    ctx.strokeStyle = 'rgba(255, 218, 160, 0.32)';
    ctx.lineWidth = 4;
    ctx.strokeRect(16, 16, size - 32, size - 32);

    const texture = new pc.Texture(device, {
        name: 'DriftwoodWallTexture',
        width: size,
        height: size,
        format: pc.PIXELFORMAT_SRGBA8,
        mipmaps: true,
        minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR,
        magFilter: pc.FILTER_LINEAR,
        addressU: pc.ADDRESS_REPEAT,
        addressV: pc.ADDRESS_REPEAT
    });
    texture.setSource(canvas);
    return texture;
}
