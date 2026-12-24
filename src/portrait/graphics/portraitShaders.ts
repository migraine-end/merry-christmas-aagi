import * as THREE from 'three';

export const PORTRAIT_VERTEX_SHADER = /* glsl */ `
  attribute vec4 aUvRect;
  attribute vec4 aScatterPosScale;
  attribute vec4 aBudPosAspect;
  attribute vec4 aBudRot;
  attribute vec4 aBloomPosLayer;
  attribute vec4 aBloomRot;
  attribute vec4 aColorPart;
  attribute vec4 aBudColorSeed;
  attribute vec2 aTiming;

  uniform float uTime;
  uniform float uGatherProgress;
  uniform float uSnowProgress;
  uniform float uRevealProgress;

  varying vec2 vUv;
  varying vec2 vUvFlip;
  varying vec3 vColor;
  varying vec3 vBudColor;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying float vAlpha;
  varying float vLayerIndex;
  varying float vPartType;
  varying float vGatherFactor;
  varying float vRevealFactor;
  varying float vSeed;

  float quintic(float t) {
    t = clamp(t, 0.0, 1.0);
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
  }

  vec3 rotateByQuat(vec3 v, vec4 q) {
    vec3 t = 2.0 * cross(q.xyz, v);
    return v + q.w * t + cross(q.xyz, t);
  }

  vec4 slerpQuat(vec4 q1, vec4 q2, float t) {
    float dotVal = dot(q1, q2);
    vec4 q2Adj = dotVal < 0.0 ? -q2 : q2;
    dotVal = abs(dotVal);
    if (dotVal > 0.9995) {
      return normalize(mix(q1, q2Adj, t));
    }
    float theta0 = acos(clamp(dotVal, -1.0, 1.0));
    float theta = theta0 * t;
    float sinTheta = sin(theta);
    float sinTheta0 = sin(theta0);
    float s0 = cos(theta) - dotVal * sinTheta / sinTheta0;
    float s1 = sinTheta / sinTheta0;
    return normalize(s0 * q1 + s1 * q2Adj);
  }

  void main() {
    vec3 aScatterPos = aScatterPosScale.xyz;
    float aQuadScale = aScatterPosScale.w;
    vec3 aBudPos = aBudPosAspect.xyz;
    float aAspect = aBudPosAspect.w;
    vec3 aBloomPos = aBloomPosLayer.xyz;
    float aLayerIndex = aBloomPosLayer.w;
    vec3 aColor = aColorPart.rgb;
    float aPartType = aColorPart.w;
    vec3 aBudColor = aBudColorSeed.rgb;
    float aSeed = aBudColorSeed.w;
    float aGatherDelay = aTiming.x;
    float aRevealDelay = aTiming.y;

    float vCoord = mix(aUvRect.y, aUvRect.w, uv.y);
    vUv = vec2(mix(aUvRect.x, aUvRect.z, uv.x), vCoord);
    vUvFlip = vec2(mix(aUvRect.z, aUvRect.x, uv.x), vCoord);

    vColor = aColor;
    vBudColor = aBudColor;
    vLayerIndex = aLayerIndex;
    vPartType = aPartType;
    vSeed = aSeed;

    bool isPortrait = aPartType < 0.5;
    float gatherT = 1.0;
    float revealT = 0.0;

    if (isPortrait) {
      gatherT = quintic((uGatherProgress - aGatherDelay * 0.65) / 0.35);
      revealT = quintic((uRevealProgress - aRevealDelay * 0.68) / 0.32);
    } else {
      gatherT = quintic((uSnowProgress - aGatherDelay * 0.55) / 0.45);
      revealT = gatherT;
    }

    vGatherFactor = gatherT;
    vRevealFactor = revealT;

    vec3 targetPos = mix(aBudPos, aBloomPos, revealT);
    vec4 targetQuat = slerpQuat(aBudRot, aBloomRot, revealT);

    // Subtle festive spiral swirl as words fly into her portrait silhouette
    float swirlAngle = (1.0 - gatherT) * (1.25 + aSeed * 1.4);
    float cS = cos(swirlAngle);
    float sS = sin(swirlAngle);
    vec3 swirledScatter = vec3(
      aScatterPos.x * cS - aScatterPos.z * sS,
      aScatterPos.y + sin((1.0 - gatherT) * 3.14159) * (aSeed - 0.5) * 0.65,
      aScatterPos.x * sS + aScatterPos.z * cS
    );

    vec3 pos = mix(swirledScatter, targetPos, gatherT);
    vec4 scatterQuat = vec4(0.0, 0.0, sin((aSeed - 0.5) * 0.25), cos((aSeed - 0.5) * 0.25));
    vec4 quat = slerpQuat(scatterQuat, targetQuat, smoothstep(0.15, 0.96, gatherT));

    float liveAmp = smoothstep(0.45, 1.0, gatherT);
    if (isPortrait) {
      // Gentle living wave/breath across hair curls & saree while keeping eyes calm and sharp
      float calmFace = 1.0 - 0.72 * aLayerIndex;
      float breath = sin(uTime * 1.05 + pos.y * 1.4 + aSeed * 4.5) * 0.008 * calmFace;
      pos.z += breath * liveAmp;
      pos.y += cos(uTime * 0.8 + pos.x * 1.1 + aSeed * 3.0) * 0.003 * calmFace * liveAmp;
    } else {
      // Ambient Christmas snow & golden halo drift
      bool isHalo = aLayerIndex > 0.5;
      if (isHalo) {
        float hAng = uTime * 0.07 + aSeed * 6.28318;
        pos.x += cos(hAng) * 0.14;
        pos.y += sin(hAng * 1.2) * 0.14;
        pos.z += sin(uTime * 0.6 + aSeed * 9.0) * 0.08;
      } else {
        float fallSpeed = 0.22 + aSeed * 0.24;
        float spanY = 8.6;
        pos.y = mod(pos.y - uTime * fallSpeed + 4.3, spanY) - 4.3;
        pos.x += sin(uTime * 0.55 + aSeed * 12.0 + pos.y * 0.4) * 0.16;
      }
    }

    float scatterScaleBoost = isPortrait ? mix(1.8, 1.0, gatherT) : mix(0.6, 1.0, gatherT);
    float qH = aQuadScale * scatterScaleBoost;
    float qW = qH * aAspect;

    vec3 localQuad = vec3(position.x * qW, position.y * qH, 0.0);
    vec3 rotatedQuad = rotateByQuat(localQuad, quat);
    vec3 finalLocalPos = pos + rotatedQuad;
    vec3 localNormal = rotateByQuat(vec3(0.0, 0.0, 1.0), quat);

    vec4 worldPos = modelMatrix * vec4(finalLocalPos, 1.0);
    vWorldPos = worldPos.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * localNormal);

    if (isPortrait) {
      vAlpha = smoothstep(0.0, 0.16, gatherT) * mix(0.72, 1.0, gatherT);
    } else {
      float twinkle = 0.45 + 0.55 * sin(uTime * (1.8 + aSeed * 2.2) + aSeed * 20.0);
      vAlpha = smoothstep(0.05, 0.45, gatherT) * twinkle * (aLayerIndex > 0.5 ? 0.24 : 0.18);
    }

    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

export const PORTRAIT_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform float uRevealProgress;
  uniform float uMacroDim;
  uniform float uTime;

  varying vec2 vUv;
  varying vec2 vUvFlip;
  varying vec3 vColor;
  varying vec3 vBudColor;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying float vAlpha;
  varying float vLayerIndex;
  varying float vPartType;
  varying float vGatherFactor;
  varying float vRevealFactor;
  varying float vSeed;

  void main() {
    vec2 sampleUv = gl_FrontFacing ? vUv : vUvFlip;
    float mask = texture2D(uAtlas, sampleUv).a;
    if (mask < 0.16 || vAlpha < 0.02) discard;

    bool isPortrait = vPartType < 0.5;
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    float ndotv = abs(dot(normalize(vWorldNormal), viewDir));
    float fresnel = pow(1.0 - ndotv, 2.4);

    vec3 baseCol = vColor;
    if (isPortrait) {
      float matureBlend = smoothstep(0.05, 0.90, vRevealFactor);
      baseCol = mix(vBudColor, vColor, matureBlend);

      // Gentle warm gold rim sheen on angled edges without washing out dark eyes or hair
      float lum = dot(baseCol, vec3(0.299, 0.587, 0.114));
      baseCol += vec3(0.10, 0.06, 0.02) * fresnel * (0.25 + 0.75 * lum);

      // Subtle living twinkle along saree & outer highlights
      float shimmer = sin(uTime * 1.6 + vSeed * 25.0 + vWorldPos.x * 2.0) * 0.5 + 0.5;
      baseCol += vec3(0.04, 0.025, 0.01) * pow(shimmer, 7.0) * (1.0 - vLayerIndex * 0.9);
    } else {
      baseCol = vColor * 0.95;
    }

    float camDist = length(cameraPosition - vWorldPos);
    float macroNearBoost = isPortrait ? (1.0 + 0.08 * (1.0 - smoothstep(0.4, 1.8, camDist))) : 1.0;
    float depthFalloff = isPortrait ? mix(1.0, smoothstep(7.5, 1.25, camDist) * 0.58 + 0.42, uMacroDim) : 1.0;
    float gatherGlow = isPortrait ? (1.0 - vGatherFactor) * 0.18 : 0.0;

    vec3 finalCol = baseCol * macroNearBoost * depthFalloff + baseCol * gatherGlow;

    float strokeAlpha = smoothstep(0.16, 0.62, mask);
    float outAlpha = strokeAlpha * vAlpha * (isPortrait ? 0.98 : 0.85);
    if (outAlpha < 0.02) discard;

    gl_FragColor = vec4(finalCol, outAlpha);
  }
`;

export function createPortraitMaterial(atlasTexture: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uAtlas: { value: atlasTexture },
      uTime: { value: 0 },
      uGatherProgress: { value: 0 },
      uSnowProgress: { value: 0 },
      uRevealProgress: { value: 0 },
      uMacroDim: { value: 0 },
    },
    vertexShader: PORTRAIT_VERTEX_SHADER,
    fragmentShader: PORTRAIT_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: true,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
  });
}
