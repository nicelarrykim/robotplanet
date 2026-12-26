/**
 * Lightweight animated ocean & lapping shoreline foam overlay using PlayCanvas v2 ShaderMaterial.
 * Covers only the ocean zone at the bottom so sand pixels are never overdrawn.
 */
export function createWaterWaveMaterial(pc, stage) {
    const material = new pc.ShaderMaterial({
        uniqueName: 'BeachWaterWaveShader',
        attributes: {
            aPosition: pc.SEMANTIC_POSITION,
            aUv0: pc.SEMANTIC_TEXCOORD0
        },
        vertexGLSL: `
            attribute vec3 aPosition;
            attribute vec2 aUv0;

            uniform mat4 matrix_model;
            uniform mat4 matrix_viewProjection;

            varying vec2 vUv0;
            varying vec3 vWorldPos;

            void main(void) {
                vUv0 = aUv0;
                vec4 worldPos = matrix_model * vec4(aPosition, 1.0);
                vWorldPos = worldPos.xyz;
                gl_Position = matrix_viewProjection * worldPos;
            }
        `,
        fragmentGLSL: `
            precision highp float;

            uniform float uTime;
            uniform float uStageWidth;
            uniform float uStageDepth;

            varying vec2 vUv0;
            varying vec3 vWorldPos;

            float shoreV(float u) {
                return 0.80
                    + 0.020 * sin(u * 6.2831853 + 0.45)
                    + 0.010 * sin(u * 15.707963 - 0.80)
                    + 0.004 * cos(u * 28.274334 + 1.35);
            }

            void main(void) {
                float uStage = vWorldPos.x / uStageWidth + 0.5;
                float vStage = vWorldPos.z / uStageDepth + 0.5;
                float sV = shoreV(uStage);

                // Gently oscillating wave tide lapping onto the wet sand
                float wavePulse = sin(uTime * 1.65 + sin(uStage * 12.0) * 0.45);
                float animatedShore = sV - 0.012 * (0.5 + 0.5 * wavePulse);

                float distFromShore = vStage - animatedShore;
                if (distFromShore < -0.012) {
                    discard;
                }

                // Primary shoreline white foam ribbon
                float foamBand = smoothstep(-0.006, 0.002, distFromShore)
                    * (1.0 - smoothstep(0.008, 0.024, distFromShore));

                // Secondary trailing foam line slightly further out
                float trailOffset = 0.032 + 0.008 * sin(uTime * 1.3 + uStage * 18.0);
                float secondFoam = smoothstep(trailOffset - 0.006, trailOffset, distFromShore)
                    * (1.0 - smoothstep(trailOffset + 0.004, trailOffset + 0.014, distFromShore))
                    * 0.55;

                // Gentle sunlit water caustics / ripple shimmer across ocean
                float shimmerA = sin(vWorldPos.x * 1.8 + vWorldPos.z * 2.6 - uTime * 2.1);
                float shimmerB = cos(vWorldPos.x * 2.7 - vWorldPos.z * 2.1 + uTime * 1.7);
                float shimmer = smoothstep(0.55, 0.98, 0.5 + 0.25 * shimmerA + 0.25 * shimmerB);
                float oceanArea = smoothstep(0.01, 0.05, distFromShore);

                float foamAlpha = clamp(foamBand * 0.88 + secondFoam * 0.72, 0.0, 0.92);
                float shimmerAlpha = oceanArea * shimmer * 0.16;

                vec3 foamColor = vec3(0.95, 0.99, 1.0);
                vec3 shimmerColor = vec3(0.55, 0.95, 0.98);

                vec3 finalColor = mix(shimmerColor, foamColor, clamp(foamAlpha * 1.3, 0.0, 1.0));
                float finalAlpha = max(foamAlpha, shimmerAlpha);

                gl_FragColor = vec4(finalColor, finalAlpha);
            }
        `
    });

    material.blendType = pc.BLEND_NORMAL;
    material.depthWrite = false;
    material.cull = pc.CULLFACE_NONE;
    material.setParameter('uTime', 0);
    material.setParameter('uStageWidth', stage.width);
    material.setParameter('uStageDepth', stage.depth);
    material.update();

    return material;
}
