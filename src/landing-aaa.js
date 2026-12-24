import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

(() => {
if (typeof window.__AAA_LANDING_CLEANUP__ === 'function') {
    try { window.__AAA_LANDING_CLEANUP__(); } catch (_) {}
}

// ============================================================
// 0. DEVICE PROFILE: REDUCED MOTION, TOUCH, PORTRAIT & ADAPTIVE QUALITY
// ============================================================
const prefersReducedMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
const isCoarsePointer = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
const motionScale = prefersReducedMotion ? 0.3 : 1.0;
const isPortraitView = () => (window.innerWidth / Math.max(1, window.innerHeight)) < 0.9;
const menuOffsetX = () => (isPortraitView() ? 0.0 : 0.18);
const panelOffsetX = () => (isPortraitView() ? 0.0 : -0.18);

// Render-resolution tiers (fraction of device pixel ratio). Touch devices start one tier lower.
const BASE_PIXEL_RATIO = Math.min(window.devicePixelRatio || 1, 1.65);
const QUALITY_TIERS = [1.0, 0.85, 0.72, 0.6];
let qualityTier = isCoarsePointer ? 1 : 0;
let qualityCeilingTier = 0; // best tier still allowed after a failed upgrade attempt

function ensureCinemaFade() {
    let el = document.getElementById('cinema-fade');
    if (!el) {
        el = document.createElement('div');
        el.id = 'cinema-fade';
        el.setAttribute('aria-hidden', 'true');
        document.body.appendChild(el);
    }
    return el;
}

// Decouple info panels from #menu-container into <main> so left: 9% frames cleanly in negative space
const mainEl = document.querySelector('main');
const panelControlsEl = document.getElementById('panel-controls');
const panelArchiveEl = document.getElementById('panel-archive');
if (mainEl && panelControlsEl && panelControlsEl.parentElement !== mainEl) {
    mainEl.appendChild(panelControlsEl);
}
if (mainEl && panelArchiveEl && panelArchiveEl.parentElement !== mainEl) {
    mainEl.appendChild(panelArchiveEl);
}

// ============================================================
// 1. TACTILE AAA CONSOLE & SPATIAL ABYSS AUDIO SYNTHESIS
// ============================================================
const AudioContextClass = window.AudioContext || window.webkitAudioContext;
let audioCtx = null;
let isAudioInitialized = false;
let isMuted = false;
let abyssResonanceFilter = null;
let abyssResonanceGain = null;
let masterFocusFilter = null;
let noiseBuffer = null;
let targetMusicBaseVol = 0.40;
let isMusicRoutedToWebAudio = false;

function initAudio() {
    if (isAudioInitialized || !AudioContextClass) return;
    audioCtx = new AudioContextClass();
    isAudioInitialized = true;

    // Master adaptive low-pass focus bus (opens wide in main menu; muffles intimately in close-up panels)
    masterFocusFilter = audioCtx.createBiquadFilter();
    masterFocusFilter.type = 'lowpass';
    masterFocusFilter.frequency.value = 18000;
    masterFocusFilter.Q.value = 0.65;
    masterFocusFilter.connect(audioCtx.destination);

    // Pre-generate 1.2s soft noise buffer for synthesized cinema camera air-whooshes
    const sampleRate = audioCtx.sampleRate;
    const len = Math.floor(sampleRate * 1.2);
    noiseBuffer = audioCtx.createBuffer(1, len, sampleRate);
    const data = noiseBuffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        // Brown/pinkish warm cinema air noise (never harsh static)
        lastOut = (lastOut + 0.045 * white) / 1.045;
        data[i] = lastOut * 2.8;
    }

    // Route <audio id="bg-music"> through masterFocusFilter on HTTP/HTTPS static hosts (safe fallback on file://)
    if (window.location.protocol !== 'file:') {
        const bgMusic = document.getElementById('bg-music');
        if (bgMusic) {
            try {
                const mediaSrc = audioCtx.createMediaElementSource(bgMusic);
                mediaSrc.connect(masterFocusFilter);
                isMusicRoutedToWebAudio = true;
            } catch (_) {
                isMusicRoutedToWebAudio = false;
            }
        }
    }

    startBackgroundDrone();
}

function setAudioPanelFocus(inCloseUpPanel) {
    targetMusicBaseVol = inCloseUpPanel ? 0.25 : 0.40;
    const bgMusic = document.getElementById('bg-music');
    if (bgMusic && !isTransitioningToScene && bgMusic.volume > 0.05) {
        bgMusic.volume = isMusicRoutedToWebAudio ? 0.40 : targetMusicBaseVol;
    }
    if (audioCtx && masterFocusFilter && audioCtx.state === 'running') {
        const t = audioCtx.currentTime;
        const cutoff = inCloseUpPanel ? 620 : 18000;
        masterFocusFilter.frequency.setTargetAtTime(cutoff, t, 0.22);
    }
}

function playCameraWhoosh(zoomIn = true) {
    if (!audioCtx || audioCtx.state !== 'running' || isMuted || !noiseBuffer) return;
    const t = audioCtx.currentTime;
    const src = audioCtx.createBufferSource();
    src.buffer = noiseBuffer;

    const filter = audioCtx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.45;
    const fStart = zoomIn ? 130 : 390;
    const fPeak  = zoomIn ? 420 : 210;
    const fEnd   = zoomIn ? 160 : 115;
    filter.frequency.setValueAtTime(fStart, t);
    filter.frequency.exponentialRampToValueAtTime(fPeak, t + 0.20);
    filter.frequency.exponentialRampToValueAtTime(fEnd, t + 0.56);

    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.0005, t);
    gain.gain.linearRampToValueAtTime(0.065, t + 0.16);
    gain.gain.exponentialRampToValueAtTime(0.0005, t + 0.58);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(audioCtx.destination);
    src.start(t);
    src.stop(t + 0.60);
}

function playSwordResonanceChime(isFullClick = false) {
    if (!audioCtx || isMuted) return;
    if (audioCtx.state === 'suspended') audioCtx.resume();
    if (audioCtx.state !== 'running') return;

    const t = audioCtx.currentTime;
    const partials = isFullClick
        ? [
            { freq: 987.77, amp: 0.045, dur: 0.95 }, // B5 forged steel fundamental
            { freq: 1479.98, amp: 0.032, dur: 1.15 }, // F#6 crystalline fifth
            { freq: 1975.53, amp: 0.020, dur: 0.75 }  // B6 shimmer harmonic
        ]
        : [
            { freq: 1318.51, amp: 0.018, dur: 0.42 },
            { freq: 1975.53, amp: 0.011, dur: 0.35 }
        ];

    partials.forEach((p, idx) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(p.freq, t + idx * 0.018);
        gain.gain.setValueAtTime(0.0005, t + idx * 0.018);
        gain.gain.linearRampToValueAtTime(p.amp, t + idx * 0.018 + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0004, t + idx * 0.018 + p.dur);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(t + idx * 0.018);
        osc.stop(t + idx * 0.018 + p.dur + 0.03);
    });
}

function playHoverSound() {
    if (!audioCtx || audioCtx.state !== 'running' || isMuted) return;
    const t = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const filter = audioCtx.createBiquadFilter();
    const gain = audioCtx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, t);
    osc.frequency.exponentialRampToValueAtTime(780, t + 0.038);

    filter.type = 'lowpass';
    filter.frequency.value = 1800;

    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.045, t + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.065);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + 0.07);
}

function playConfirmSound() {
    if (!audioCtx || isMuted) return;
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const t = audioCtx.currentTime;

    [440, 659.25].forEach((freq, idx) => {
        const start = t + idx * 0.075;
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.linearRampToValueAtTime(0.12, start + 0.014);
        gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.38);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(start);
        osc.stop(start + 0.4);
    });
}

function playStartSwell() {
    if (!audioCtx || isMuted) return;
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const t = audioCtx.currentTime;

    const osc = audioCtx.createOscillator();
    const filter = audioCtx.createBiquadFilter();
    const gain = audioCtx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(48, t);
    osc.frequency.exponentialRampToValueAtTime(165, t + 1.45);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(120, t);
    filter.frequency.exponentialRampToValueAtTime(1600, t + 1.45);

    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.14, t + 1.15);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 1.52);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + 1.55);
}

// Cinematic exit hit: deep sub-bass impact + airy shimmer tail, while the master bus closes down
function playCinematicImpact() {
    if (!audioCtx || isMuted) return;
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const t = audioCtx.currentTime;

    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(82, t);
    osc.frequency.exponentialRampToValueAtTime(30, t + 1.4);
    gain.gain.setValueAtTime(0.0005, t);
    gain.gain.linearRampToValueAtTime(0.30, t + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0005, t + 1.6);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + 1.65);

    if (noiseBuffer) {
        const src = audioCtx.createBufferSource();
        src.buffer = noiseBuffer;
        const bp = audioCtx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 0.8;
        bp.frequency.setValueAtTime(2400, t);
        bp.frequency.exponentialRampToValueAtTime(600, t + 1.1);
        const ng = audioCtx.createGain();
        ng.gain.setValueAtTime(0.0005, t);
        ng.gain.linearRampToValueAtTime(0.05, t + 0.05);
        ng.gain.exponentialRampToValueAtTime(0.0005, t + 1.1);
        src.connect(bp);
        bp.connect(ng);
        ng.connect(audioCtx.destination);
        src.start(t);
        src.stop(t + 1.15);
    }

    if (masterFocusFilter) {
        masterFocusFilter.frequency.setTargetAtTime(160, t, 0.18);
    }
}

function startBackgroundDrone() {
    if (!audioCtx) return;
    const outTarget = masterFocusFilter || audioCtx.destination;

    // Sub-bass abyssal room tone
    const osc = audioCtx.createOscillator();
    const filter = audioCtx.createBiquadFilter();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 52;
    filter.type = 'lowpass';
    filter.frequency.value = 110;
    gain.gain.value = 0.08;
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(outTarget);
    osc.start();

    // Spatial magnetic resonance layer (silent at rest; shimmers softly when disturbing monoliths)
    const resOscA = audioCtx.createOscillator();
    const resOscB = audioCtx.createOscillator();
    abyssResonanceFilter = audioCtx.createBiquadFilter();
    abyssResonanceGain = audioCtx.createGain();

    resOscA.type = 'triangle';
    resOscA.frequency.value = 104.0; // harmonic octave above 52 Hz drone
    resOscB.type = 'sine';
    resOscB.frequency.value = 155.8; // dark open fifth

    abyssResonanceFilter.type = 'bandpass';
    abyssResonanceFilter.frequency.value = 210;
    abyssResonanceFilter.Q.value = 2.6;

    abyssResonanceGain.gain.value = 0.0;

    resOscA.connect(abyssResonanceFilter);
    resOscB.connect(abyssResonanceFilter);
    abyssResonanceFilter.connect(abyssResonanceGain);
    abyssResonanceGain.connect(outTarget);

    resOscA.start();
    resOscB.start();
}

function updateAbyssResonance(excitation) {
    if (!audioCtx || audioCtx.state !== 'running' || isMuted || !abyssResonanceGain || !abyssResonanceFilter) return;
    const t = audioCtx.currentTime;
    const clamped = Math.min(1.0, Math.max(0.0, excitation));
    const targetGain = clamped * 0.028;
    const targetFreq = 195 + clamped * 680;
    abyssResonanceGain.gain.setTargetAtTime(targetGain, t, 0.14);
    abyssResonanceFilter.frequency.setTargetAtTime(targetFreq, t, 0.16);
}

// ============================================================
// 2. RENDERER, SOFT SHADOWS, DUAL-TONE PBR STUDIO ENV & HDR POST
// ============================================================
const container = document.getElementById('canvas-container');
container.innerHTML = '';
const initW = container.clientWidth || window.innerWidth;
const initH = container.clientHeight || window.innerHeight;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x020408);
scene.fog = new THREE.FogExp2(0x020408, 0.031);

const camera = new THREE.PerspectiveCamera(isPortraitView() ? 52 : 42, initW / initH, 0.1, 140);
camera.position.set(0, 1.48, 4.45);
camera.setViewOffset(initW, initH, 0, 0, initW, initH);

const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.setSize(initW, initH);
renderer.setPixelRatio(BASE_PIXEL_RATIO * QUALITY_TIERS[qualityTier]);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
// Keep renderer in linear HDR during EffectComposer passes; AAACinemaShader performs exact ACES Filmic + sRGB
renderer.toneMapping = THREE.NoToneMapping;
container.appendChild(renderer.domElement);

// Procedural Dual-Tone Studio Environment Map (Electric Blue Left + Crimson Red Right + Cool Top)
function buildDualRimStudioEnv(targetRenderer) {
    const envScene = new THREE.Scene();

    const domeGeo = new THREE.SphereGeometry(30, 24, 16);
    const domeMat = new THREE.ShaderMaterial({
        side: THREE.BackSide,
        vertexShader: `
            varying vec3 vDir;
            void main() {
                vDir = normalize(position);
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
        `,
        fragmentShader: `
            varying vec3 vDir;
            void main() {
                float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
                vec3 abyss  = vec3(0.03, 0.05, 0.10);
                vec3 mid    = vec3(0.08, 0.14, 0.26);
                vec3 zenith = vec3(0.18, 0.30, 0.52);
                vec3 col = mix(abyss, mid, smoothstep(0.0, 0.52, h));
                col = mix(col, zenith, smoothstep(0.52, 1.0, h));
                gl_FragColor = vec4(col, 1.0);
            }
        `
    });
    envScene.add(new THREE.Mesh(domeGeo, domeMat));

    const cardGeo = new THREE.PlaneGeometry(1, 1);
    const lightCards = [
        { pos: [-11, 4, -4], rot: [0, Math.PI / 2.3, 0], scale: [14, 11, 1], color: 0x00C8FF, mult: 2.7 },
        { pos: [11, 3.2, -3], rot: [0, -Math.PI / 2.2, 0], scale: [14, 10, 1], color: 0xFF1E00, mult: 2.5 },
        { pos: [0, 11, 1], rot: [Math.PI / 2, 0, 0], scale: [12, 6, 1], color: 0xDCEBFF, mult: 1.85 },
        { pos: [-4, 2.5, 11], rot: [0, Math.PI, 0], scale: [10, 7, 1], color: 0x93C5FD, mult: 1.15 },
        { pos: [5, 1.5, 10], rot: [0, Math.PI, 0], scale: [8, 5, 1], color: 0xFF4500, mult: 0.9 }
    ];

    lightCards.forEach(({ pos, rot, scale, color, mult }) => {
        const c = new THREE.Color(color).multiplyScalar(mult);
        const mat = new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide });
        const m = new THREE.Mesh(cardGeo, mat);
        m.position.set(pos[0], pos[1], pos[2]);
        m.rotation.set(rot[0], rot[1], rot[2]);
        m.scale.set(scale[0], scale[1], scale[2]);
        envScene.add(m);
    });

    const pmrem = new THREE.PMREMGenerator(targetRenderer);
    pmrem.compileEquirectangularShader();
    const rt = pmrem.fromScene(envScene, 0.04);
    domeGeo.dispose();
    domeMat.dispose();
    cardGeo.dispose();
    pmrem.dispose();
    return rt.texture;
}

try {
    scene.environment = buildDualRimStudioEnv(renderer);
} catch (e) {
    console.warn('EnvMap fallback:', e);
}

// Single-Pass AAA Final Cinema Shader (Optical Rack-Focus Bokeh + Anamorphic Streak + ACES Filmic + sRGB + Grain)
const AAACinemaShader = {
    uniforms: {
        tDiffuse: { value: null },
        uTime: { value: 0 },
        uExposure: { value: 1.03 },
        uVignette: { value: 0.50 },
        uGrain: { value: 0.020 },
        uFocusBlur: { value: 0.0 },
        uFocusCenter: { value: new THREE.Vector2(0.65, 0.50) },
        uAspect: { value: initW / Math.max(1, initH) },
        uStreak: { value: 0.08 }
    },
    vertexShader: `
        varying vec2 vUv;
        void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
    `,
    fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform float uTime;
        uniform float uExposure;
        uniform float uVignette;
        uniform float uGrain;
        uniform float uFocusBlur;
        uniform vec2 uFocusCenter;
        uniform float uAspect;
        uniform float uStreak;
        varying vec2 vUv;

        float hash(vec2 p) {
            return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }

        vec3 RRTAndODTFit(vec3 v) {
            vec3 a = v * (v + 0.0245786) - 0.000090537;
            vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
            return a / b;
        }

        vec3 applyACESFilmic(vec3 color) {
            const mat3 ACESInputMat = mat3(
                vec3(0.59719, 0.07600, 0.02840),
                vec3(0.35458, 0.90834, 0.13383),
                vec3(0.04823, 0.01566, 0.83777)
            );
            const mat3 ACESOutputMat = mat3(
                vec3( 1.60475, -0.10208, -0.00327),
                vec3(-0.53108,  1.10813, -0.07276),
                vec3(-0.07367, -0.00605,  1.07602)
            );
            color *= uExposure / 0.6;
            color = ACESInputMat * color;
            color = RRTAndODTFit(color);
            color = ACESOutputMat * color;
            return clamp(color, 0.0, 1.0);
        }

        vec3 linearToSRGB(vec3 value) {
            return mix(
                pow(max(value, vec3(0.0)), vec3(0.41666)) * 1.055 - vec3(0.055),
                value * 12.92,
                vec3(lessThanEqual(value, vec3(0.0031308)))
            );
        }

        void main() {
            vec2 centered = vUv - 0.5;
            vec2 anamorphic = centered * vec2(1.16, 1.0);
            float distSq = dot(anamorphic, anamorphic);

            // Ultra-subtle optical lens dispersion toward extreme outer corners
            vec2 caOffset = centered * distSq * 0.004;
            float r = texture2D(tDiffuse, vUv + caOffset).r;
            float g = texture2D(tDiffuse, vUv).g;
            float b = texture2D(tDiffuse, vUv - caOffset).b;
            vec3 hdrColor = max(vec3(r, g, b), vec3(0.0));

            // Optical Rack-Focus Bokeh (creamy background blur during close-ups while keeping hero subject tack-sharp)
            if (uFocusBlur > 0.004) {
                vec2 focusDelta = (vUv - uFocusCenter) * vec2(1.12, 0.90);
                float coc = smoothstep(0.16, 0.60, length(focusDelta)) * uFocusBlur;
                if (coc > 0.003) {
                    vec2 rad = vec2(coc * 0.0065 / max(0.6, uAspect), coc * 0.0065);
                    vec3 acc = hdrColor * 1.4;
                    acc += texture2D(tDiffuse, vUv + vec2( 0.96,  0.28) * rad).rgb;
                    acc += texture2D(tDiffuse, vUv + vec2(-0.74,  0.67) * rad).rgb;
                    acc += texture2D(tDiffuse, vUv + vec2(-0.22, -0.97) * rad).rgb;
                    acc += texture2D(tDiffuse, vUv + vec2( 0.82, -0.57) * rad).rgb;
                    acc += texture2D(tDiffuse, vUv + vec2( 0.35,  0.52) * rad).rgb;
                    acc += texture2D(tDiffuse, vUv + vec2(-0.58, -0.24) * rad).rgb;
                    acc += texture2D(tDiffuse, vUv + vec2( 0.12, -0.55) * rad).rgb;
                    acc += texture2D(tDiffuse, vUv + vec2(-0.36,  0.48) * rad).rgb;
                    hdrColor = max(acc / 9.4, vec3(0.0));
                }
            }

            // Delicate Anamorphic Horizontal Lens Streak (triggers ONLY on intense HDR emissive peaks > 1.18)
            if (uStreak > 0.002) {
                vec3 s1 = max(vec3(0.0), texture2D(tDiffuse, vUv + vec2( 0.011, 0.0)).rgb - vec3(1.18));
                vec3 s2 = max(vec3(0.0), texture2D(tDiffuse, vUv + vec2(-0.011, 0.0)).rgb - vec3(1.18));
                vec3 s3 = max(vec3(0.0), texture2D(tDiffuse, vUv + vec2( 0.026, 0.0)).rgb - vec3(1.18)) * 0.62;
                vec3 s4 = max(vec3(0.0), texture2D(tDiffuse, vUv + vec2(-0.026, 0.0)).rgb - vec3(1.18)) * 0.62;
                vec3 s5 = max(vec3(0.0), texture2D(tDiffuse, vUv + vec2( 0.046, 0.0)).rgb - vec3(1.18)) * 0.32;
                vec3 s6 = max(vec3(0.0), texture2D(tDiffuse, vUv + vec2(-0.046, 0.0)).rgb - vec3(1.18)) * 0.32;
                vec3 rawStreak = (s1 + s2 + s3 + s4 + s5 + s6) * 0.25;
                // Subtle anamorphic cyan/crimson optical tint bias
                vec3 tintedStreak = vec3(rawStreak.r * 0.95, rawStreak.g * 0.92, rawStreak.b * 1.28);
                hdrColor += tintedStreak * uStreak;
            }

            // Tone map HDR -> ACES Filmic -> sRGB
            vec3 col = linearToSRGB(applyACESFilmic(hdrColor));

            // Smooth cinema vignette (strict edge0 < edge1)
            float vig = 1.0 - smoothstep(0.18, 0.96, distSq);
            col *= mix(1.0 - uVignette, 1.0, vig);

            // Fine organic film grain (eliminates dark gradient banding)
            float grain = (hash(vUv * 640.0 + fract(uTime * 19.1)) - 0.5) * uGrain;
            col += grain;

            gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
        }
    `
};

const rtParams = {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat
};
const hdrRenderTarget = new THREE.WebGLRenderTarget(
    Math.max(1, Math.floor(initW * Math.min(window.devicePixelRatio || 1, 1.65))),
    Math.max(1, Math.floor(initH * Math.min(window.devicePixelRatio || 1, 1.65))),
    rtParams
);

const composer = new EffectComposer(renderer, hdrRenderTarget);
const renderScene = new RenderPass(scene, camera);

const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(Math.max(1, Math.floor(initW / 2)), Math.max(1, Math.floor(initH / 2))),
    0.32,
    0.40,
    0.78
);

const cinemaLensPass = new ShaderPass(AAACinemaShader);

composer.addPass(renderScene);
composer.addPass(bloomPass);
composer.addPass(cinemaLensPass);

// ADAPTIVE QUALITY GOVERNOR: drops render resolution if the device can't hold ~60 FPS, restores it when it can
function applyQualityTier() {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    const pr = BASE_PIXEL_RATIO * QUALITY_TIERS[qualityTier];
    renderer.setPixelRatio(pr);
    composer.setPixelRatio(pr);
    composer.setSize(w, h);
}
applyQualityTier();

let perfAccum = 0;
let perfFrames = 0;
let perfGoodWindows = 0;
let perfCooldownUntil = 0;
let perfLastUpgradeAt = -100;
let perfMonitorReadyAt = Infinity; // armed once the loader & cold open have finished

function updatePerformanceGovernor(rawDelta, time) {
    if (time < perfMonitorReadyAt || document.hidden || rawDelta > 0.25) return;
    perfAccum += rawDelta;
    perfFrames++;
    if (perfAccum < 1.5) return;

    const fps = perfFrames / perfAccum;
    perfAccum = 0;
    perfFrames = 0;
    if (time < perfCooldownUntil) return;

    if (fps < 47 && qualityTier < QUALITY_TIERS.length - 1) {
        // Struggling right after an upgrade: lock the ceiling so quality never oscillates
        if (time - perfLastUpgradeAt < 9) qualityCeilingTier = qualityTier + 1;
        qualityTier++;
        applyQualityTier();
        perfCooldownUntil = time + 2.0;
        perfGoodWindows = 0;
    } else if (fps > 57 && qualityTier > qualityCeilingTier) {
        perfGoodWindows++;
        if (perfGoodWindows >= 4) {
            qualityTier--;
            applyQualityTier();
            perfLastUpgradeAt = time;
            perfCooldownUntil = time + 3.0;
            perfGoodWindows = 0;
        }
    } else {
        perfGoodWindows = 0;
    }
}

// ============================================================
// 3. DUAL RED & BLUE CHIAROSCURO LIGHTING RIG
// ============================================================
const pointerLight = new THREE.PointLight(0x00D8FF, 1.25, 10);
camera.add(pointerLight);
scene.add(camera);

const ambientLight = new THREE.AmbientLight(0x0B1528, 0.52);
scene.add(ambientLight);

// 1) HERO ELECTRIC BLUE RIM LIGHT (Back-Left — carves cold steel edge on knight & sword)
const blueRimLight = new THREE.SpotLight(0x1E6BFF, 48.0, 22, Math.PI / 3.6, 0.88, 1.45);
blueRimLight.position.set(-3.4, 3.9, -4.4);
blueRimLight.target.position.set(0, 1.0, 0);
scene.add(blueRimLight);
scene.add(blueRimLight.target);

// 2) HERO FIERY CRIMSON-RED RIM LIGHT (Back-Right — dramatic opposing red edge on armor & stone)
const redRimLight = new THREE.SpotLight(0xFF1E00, 44.0, 22, Math.PI / 3.6, 0.90, 1.45);
redRimLight.position.set(3.6, 2.5, -3.6);
redRimLight.target.position.set(0, 0.95, 0);
scene.add(redRimLight);
scene.add(redRimLight.target);

// 3) SCULPTURAL 45-DEG REMBRANDT KEY LIGHT (Casts real soft shadows across knight, sword & altar)
const keyLight = new THREE.SpotLight(0xE4F0FF, 26.0, 18, Math.PI / 4.8, 0.92, 1.45);
keyLight.position.set(-2.4, 4.5, 3.8);
keyLight.target.position.set(0, 0.9, 0);
keyLight.castShadow = true;
keyLight.shadow.mapSize.width = 1024;
keyLight.shadow.mapSize.height = 1024;
keyLight.shadow.camera.near = 1.2;
keyLight.shadow.camera.far = 12.0;
keyLight.shadow.bias = -0.0004;
keyLight.shadow.radius = 2.5;
scene.add(keyLight);
scene.add(keyLight.target);

// 4) DRAMATIC OVERHEAD REVEAL HALO (Awakens smoothly on PRESS START — controlled, glare-free)
const revealLight = new THREE.SpotLight(0xEEF6FF, 3.0, 16, Math.PI / 5.4, 0.78, 1.45);
revealLight.position.set(0, 6.2, -0.5);
revealLight.target.position.set(0, 1.0, 0);
scene.add(revealLight);
scene.add(revealLight.target);
let isRevealLightActive = false;

// 5) SWORD RELIC ACCENT GLOW
const swordLight = new THREE.PointLight(0x00B4FF, 1.9, 4.2, 2.0);
swordLight.position.set(-0.82, 0.72, 0.48);
scene.add(swordLight);

// 6) ORBITING ABYSS NEBULA LIGHTS (High-contrast Electric Cyan-Blue vs Deep Crimson-Red, zero hotspot glare)
const bgLightCyan = new THREE.PointLight(0x00E5FF, 145.0, 64);
bgLightCyan.position.set(-16, 5, -20);
scene.add(bgLightCyan);

const bgLightRed = new THREE.PointLight(0xFF1A00, 145.0, 64);
bgLightRed.position.set(16, -4, -20);
scene.add(bgLightRed);

// ============================================================
// 4. WET VOLCANIC OBSIDIAN FLOOR, ARCHITECTURAL DAIS & HAZE
// ============================================================
function createRadialFloorAlpha() {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(128, 128, 12, 128, 128, 126);
    g.addColorStop(0.0, 'rgba(255,255,255,1)');
    g.addColorStop(0.48, 'rgba(255,255,255,0.88)');
    g.addColorStop(1.0, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
    return new THREE.CanvasTexture(c);
}

// Tileable procedural volcanic basalt normal + wet-slate roughness maps (zero external fetches)
function createVolcanicObsidianMaps(size = 256) {
    const heights = new Float32Array(size * size);

    function hashGrid(ix, iy, period, seed) {
        const x = ((ix % period) + period) % period;
        const y = ((iy % period) + period) % period;
        const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
        return n - Math.floor(n);
    }

    function periodicNoise(u, v, freq, seed) {
        const gx = u * freq;
        const gy = v * freq;
        const ix = Math.floor(gx);
        const iy = Math.floor(gy);
        const fx = gx - ix;
        const fy = gy - iy;
        const sx = fx * fx * (3.0 - 2.0 * fx);
        const sy = fy * fy * (3.0 - 2.0 * fy);

        const c00 = hashGrid(ix, iy, freq, seed);
        const c10 = hashGrid(ix + 1, iy, freq, seed);
        const c01 = hashGrid(ix, iy + 1, freq, seed);
        const c11 = hashGrid(ix + 1, iy + 1, freq, seed);

        const nx0 = c00 + (c10 - c00) * sx;
        const nx1 = c01 + (c11 - c01) * sx;
        return nx0 + (nx1 - nx0) * sy;
    }

    for (let y = 0; y < size; y++) {
        const v = y / size;
        for (let x = 0; x < size; x++) {
            const u = x / size;
            // Broad wet volcanic slate plates + ridged fractures + fine mineral micro-grain
            const n1 = periodicNoise(u, v, 4, 1.0);
            const n2 = 1.0 - Math.abs(periodicNoise(u, v, 9, 2.7) * 2.0 - 1.0);
            const n3 = periodicNoise(u, v, 20, 5.3);
            const n4 = periodicNoise(u, v, 44, 9.1);
            heights[y * size + x] = n1 * 0.44 + n2 * 0.34 + n3 * 0.15 + n4 * 0.07;
        }
    }

    const normalData = new Uint8Array(size * size * 4);
    const roughData = new Uint8Array(size * size * 4);
    const strength = 2.65;

    for (let y = 0; y < size; y++) {
        const ym = (y - 1 + size) % size;
        const yp = (y + 1) % size;
        for (let x = 0; x < size; x++) {
            const xm = (x - 1 + size) % size;
            const xp = (x + 1) % size;

            const hL = heights[y * size + xm];
            const hR = heights[y * size + xp];
            const hD = heights[ym * size + x];
            const hU = heights[yp * size + x];
            const hC = heights[y * size + x];

            let nx = (hL - hR) * strength;
            let ny = (hD - hU) * strength;
            let nz = 1.0;
            const invLen = 1.0 / Math.hypot(nx, ny, nz);
            nx *= invLen;
            ny *= invLen;
            nz *= invLen;

            const idx = (y * size + x) * 4;
            normalData[idx] = Math.round((nx * 0.5 + 0.5) * 255);
            normalData[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
            normalData[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
            normalData[idx + 3] = 255;

            // Satin wet basins (~0.36) + matte basalt ridges (~0.82) — rich sheen without harsh glare
            const wetBasin = Math.min(1.0, Math.max(0.0, (hC - 0.34) * 1.65));
            const rByte = Math.round((0.36 + wetBasin * 0.46) * 255);
            roughData[idx] = rByte;
            roughData[idx + 1] = rByte;
            roughData[idx + 2] = rByte;
            roughData[idx + 3] = 255;
        }
    }

    const normalMap = new THREE.DataTexture(normalData, size, size, THREE.RGBAFormat);
    normalMap.wrapS = THREE.RepeatWrapping;
    normalMap.wrapT = THREE.RepeatWrapping;
    normalMap.repeat.set(14, 14);
    normalMap.magFilter = THREE.LinearFilter;
    normalMap.minFilter = THREE.LinearMipmapLinearFilter;
    normalMap.generateMipmaps = true;
    normalMap.needsUpdate = true;

    const roughnessMap = new THREE.DataTexture(roughData, size, size, THREE.RGBAFormat);
    roughnessMap.wrapS = THREE.RepeatWrapping;
    roughnessMap.wrapT = THREE.RepeatWrapping;
    roughnessMap.repeat.set(14, 14);
    roughnessMap.magFilter = THREE.LinearFilter;
    roughnessMap.minFilter = THREE.LinearMipmapLinearFilter;
    roughnessMap.generateMipmaps = true;
    roughnessMap.needsUpdate = true;

    return { normalMap, roughnessMap };
}

const volcanicMaps = createVolcanicObsidianMaps(256);

const floorWaveUniforms = {
    uWaveOrigin: { value: new THREE.Vector2(0, 0) },
    uWaveRadius: { value: 0.0 },
    uWaveAlpha: { value: 0.0 },
    uWaveColor: { value: new THREE.Color(0x38BDF8) }
};

const floorGeo = new THREE.CircleGeometry(34, 64);
const floorMat = new THREE.MeshStandardMaterial({
    color: 0x050913,
    alphaMap: createRadialFloorAlpha(),
    normalMap: volcanicMaps.normalMap,
    normalScale: new THREE.Vector2(0.22, 0.22),
    roughnessMap: volcanicMaps.roughnessMap,
    transparent: true,
    roughness: 0.78,
    metalness: 0.62,
    envMapIntensity: 0.56
});
floorMat.customProgramCacheKey = () => 'volcanic-obsidian-wave-v1';
floorMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWaveOrigin = floorWaveUniforms.uWaveOrigin;
    shader.uniforms.uWaveRadius = floorWaveUniforms.uWaveRadius;
    shader.uniforms.uWaveAlpha = floorWaveUniforms.uWaveAlpha;
    shader.uniforms.uWaveColor = floorWaveUniforms.uWaveColor;

    shader.vertexShader = shader.vertexShader
        .replace(
            '#include <common>',
            `#include <common>
            varying vec3 vFloorWorldPos;`
        )
        .replace(
            '#include <project_vertex>',
            `#include <project_vertex>
            vFloorWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        );

    shader.fragmentShader = shader.fragmentShader
        .replace(
            '#include <common>',
            `#include <common>
            uniform vec2 uWaveOrigin;
            uniform float uWaveRadius;
            uniform float uWaveAlpha;
            uniform vec3 uWaveColor;
            varying vec3 vFloorWorldPos;`
        )
        .replace(
            '#include <emissivemap_fragment>',
            `#include <emissivemap_fragment>
            if (uWaveAlpha > 0.002) {
                float dWave = abs(length(vFloorWorldPos.xz - uWaveOrigin) - uWaveRadius);
                float band = 1.0 - smoothstep(0.0, 0.95, dWave);
                float crest = 1.0 - smoothstep(0.0, 0.16, dWave);
                // Highlight perturbed volcanic normal-map micro-ridges as the energy wave sweeps past
                float microRidge = clamp((1.0 - clamp(dot(normal, geometryNormal), 0.0, 1.0)) * 32.0, 0.0, 1.35);
                float ridgeCatch = 0.42 + microRidge;
                totalEmissiveRadiance += uWaveColor * (band * 0.42 * ridgeCatch + crest * 0.62) * uWaveAlpha;
            }`
        );
};

const obsidianFloor = new THREE.Mesh(floorGeo, floorMat);
obsidianFloor.rotation.x = -Math.PI / 2;
obsidianFloor.position.y = -0.11;
obsidianFloor.receiveShadow = true;
scene.add(obsidianFloor);

const lowerPlinthGeo = new THREE.CylinderGeometry(1.72, 1.92, 0.07, 6);
const lowerPlinthMat = new THREE.MeshStandardMaterial({
    color: 0x080E1A,
    normalMap: volcanicMaps.normalMap,
    normalScale: new THREE.Vector2(0.16, 0.16),
    roughness: 0.36,
    metalness: 0.68,
    envMapIntensity: 0.95
});
const lowerPlinth = new THREE.Mesh(lowerPlinthGeo, lowerPlinthMat);
lowerPlinth.position.y = -0.075;
lowerPlinth.receiveShadow = true;
scene.add(lowerPlinth);

const upperPlinthGeo = new THREE.CylinderGeometry(1.38, 1.48, 0.05, 6);
const upperPlinthMat = new THREE.MeshStandardMaterial({
    color: 0x0D1626,
    normalMap: volcanicMaps.normalMap,
    normalScale: new THREE.Vector2(0.14, 0.14),
    roughness: 0.28,
    metalness: 0.76,
    envMapIntensity: 1.1
});
const upperPlinth = new THREE.Mesh(upperPlinthGeo, upperPlinthMat);
upperPlinth.position.y = -0.025;
upperPlinth.receiveShadow = true;
scene.add(upperPlinth);

// LIVING RUNIC SANCTUARY PEDESTAL SHADER (Connects Sword in the Stone -> Knight's Stance)
const runicAltarGeo = new THREE.CircleGeometry(1.46, 6);
const runicAltarMat = new THREE.ShaderMaterial({
    uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0.22 },
        uCrimsonMix: { value: 0.0 },
        uSwordBoost: { value: 0.0 }
    },
    vertexShader: `
        varying vec2 vLocalXZ;
        void main() {
            // CircleGeometry lies in XY; after -PI/2 X-rotation, local (x, -y) maps to world (x, z)
            vLocalXZ = vec2(position.x, -position.y);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
    `,
    fragmentShader: `
        uniform float uTime;
        uniform float uIntensity;
        uniform float uCrimsonMix;
        uniform float uSwordBoost;
        varying vec2 vLocalXZ;

        void main() {
            float r = length(vLocalXZ);
            float ang = atan(vLocalXZ.y, vLocalXZ.x);

            // Outer & inner broken astrolabe sanctuary rings
            float outerRing = (1.0 - smoothstep(0.0, 0.024, abs(r - 1.32)))
                            * smoothstep(0.10, 0.55, sin(ang * 6.0 + 0.5) * 0.5 + 0.5);
            float midRing   = (1.0 - smoothstep(0.0, 0.018, abs(r - 0.94)))
                            * smoothstep(0.22, 0.72, cos(ang * 3.0 - uTime * 0.25) * 0.5 + 0.5);
            float knightRing = (1.0 - smoothstep(0.0, 0.016, abs(r - 0.44)))
                             * smoothstep(0.15, 0.68, sin(ang * 8.0 - uTime * 0.4) * 0.5 + 0.5);

            // Sacred geometric radial ley-lines (6-fold symmetry)
            float spokeSin = abs(sin(ang * 3.0));
            float spokes = (1.0 - smoothstep(0.0, 0.022, spokeSin * max(0.25, r)))
                         * smoothstep(0.38, 0.52, r) * (1.0 - smoothstep(1.22, 1.34, r)) * 0.55;

            // Direct energy conduit flowing from Sword in the Stone (-0.76, 0.35) to Knight center (0, 0)
            vec2 swordAnchor = vec2(-0.76, 0.35);
            float swordRadial = length(vLocalXZ - swordAnchor);
            float swordHalo = (1.0 - smoothstep(0.0, 0.020, abs(swordRadial - 0.26)))
                            * (0.65 + uSwordBoost * 0.9);

            vec2 seg = -swordAnchor;
            float segLenSq = dot(seg, seg);
            float tProj = clamp(dot(vLocalXZ - swordAnchor, seg) / segLenSq, 0.0, 1.0);
            vec2 closest = swordAnchor + seg * tProj;
            float dConduit = length(vLocalXZ - closest);
            float flowPulse = 0.45 + 0.55 * sin(tProj * 9.0 - uTime * (2.4 + uSwordBoost * 2.5));
            float conduit = (1.0 - smoothstep(0.0, 0.022, dConduit)) * flowPulse * (0.65 + uSwordBoost * 0.85);

            float pattern = clamp(outerRing + midRing + knightRing + spokes + swordHalo + conduit, 0.0, 1.0);
            float edgeFade = 1.0 - smoothstep(1.34, 1.45, r);

            vec3 cyanRune = vec3(0.12, 0.76, 1.00);
            vec3 crimsonRune = vec3(1.00, 0.18, 0.03);
            vec3 col = mix(cyanRune, crimsonRune, uCrimsonMix);

            float alpha = pattern * edgeFade * uIntensity;
            gl_FragColor = vec4(col * (1.15 + uSwordBoost * 0.55), alpha);
        }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending
});
const runicAltarDisk = new THREE.Mesh(runicAltarGeo, runicAltarMat);
runicAltarDisk.rotation.x = -Math.PI / 2;
runicAltarDisk.rotation.z = Math.PI / 6;
runicAltarDisk.position.y = 0.003;
scene.add(runicAltarDisk);

const pulseRingGeo = new THREE.RingGeometry(1.2, 1.28, 64);
const pulseRingMat = new THREE.MeshBasicMaterial({
    color: 0x38BDF8,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false
});
const pulseRing = new THREE.Mesh(pulseRingGeo, pulseRingMat);
pulseRing.rotation.x = -Math.PI / 2;
pulseRing.position.y = -0.10;
scene.add(pulseRing);

let pulseProgress = 1;
let floorWaveProgress = 1;
function triggerFloorPulse(hexColor = 0x38BDF8, originX = 0, originZ = 0) {
    pulseRingMat.color.setHex(hexColor);
    pulseRing.position.x = originX;
    pulseRing.position.z = originZ;
    pulseProgress = 0;

    floorWaveUniforms.uWaveColor.value.setHex(hexColor);
    floorWaveUniforms.uWaveOrigin.value.set(originX, originZ);
    floorWaveProgress = 0;
}

// Overhead Volumetric Light Shaft (Silky Fresnel Cone — subtle atmospheric presence without glare)
const shaftGeo = new THREE.CylinderGeometry(0.45, 1.85, 6.2, 32, 1, true);
const shaftMat = new THREE.ShaderMaterial({
    uniforms: {
        uColor: { value: new THREE.Color(0x4E8AE8) },
        uOpacity: { value: 0.012 }
    },
    vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        void main() {
            vUv = uv;
            vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
            vNormal = normalize(normalMatrix * normal);
            vViewDir = normalize(-mvPos.xyz);
            gl_Position = projectionMatrix * mvPos;
        }
    `,
    fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        void main() {
            float fresnel = pow(abs(dot(vNormal, vViewDir)), 2.5);
            float vFade = smoothstep(0.05, 0.42, vUv.y) * (1.0 - smoothstep(0.36, 1.0, vUv.y));
            gl_FragColor = vec4(uColor, fresnel * vFade * uOpacity);
        }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending
});
const lightShaft = new THREE.Mesh(shaftGeo, shaftMat);
lightShaft.position.set(0, 3.0, -0.2);
scene.add(lightShaft);

function createSoftMistTexture(r, g, b) {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
    grad.addColorStop(0.0, `rgba(${r}, ${g}, ${b}, 0.20)`);
    grad.addColorStop(0.5, `rgba(${r}, ${g}, ${b}, 0.06)`);
    grad.addColorStop(1.0, 'rgba(2, 4, 8, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
}

const blueMistTex = createSoftMistTexture(30, 115, 255);
const redMistTex = createSoftMistTexture(255, 38, 12);
const mistLayers = [];

[
    { tex: blueMistTex, x: -2.6, y: 1.1, z: -4.4, sx: 10, sy: 4.8, op: 0.11, speed: 0.11 },
    { tex: redMistTex,  x: 2.6,  y: 1.0, z: -4.6, sx: 10, sy: 4.8, op: 0.10, speed: -0.10 },
    { tex: blueMistTex, x: -4.2, y: 1.8, z: -11.0, sx: 18, sy: 8.0, op: 0.075, speed: 0.06 },
    { tex: redMistTex,  x: 4.4,  y: 1.6, z: -12.0, sx: 18, sy: 8.0, op: 0.075, speed: -0.07 }
].forEach(cfg => {
    const mat = new THREE.MeshBasicMaterial({
        map: cfg.tex,
        transparent: true,
        opacity: cfg.op,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    });
    const p = new THREE.Mesh(new THREE.PlaneGeometry(cfg.sx, cfg.sy), mat);
    p.position.set(cfg.x, cfg.y, cfg.z);
    p.userData = { baseX: cfg.x, speed: cfg.speed, baseOp: cfg.op };
    scene.add(p);
    mistLayers.push(p);
});

// ============================================================
// 5. DUAL-TONE GPU EMBERS & ATMOSPHERIC DUST (1 DRAW CALL)
// ============================================================
const PARTICLE_COUNT = 145;
const pPositions = new Float32Array(PARTICLE_COUNT * 3);
const pSeeds = new Float32Array(PARTICLE_COUNT * 3);
const pTone = new Float32Array(PARTICLE_COUNT);

for (let i = 0; i < PARTICLE_COUNT; i++) {
    const isCrimsonEmber = i < 60;
    pTone[i] = isCrimsonEmber ? 1.0 : 0.0;

    if (isCrimsonEmber) {
        const nearSword = i < 24;
        if (nearSword) {
            const ang = Math.random() * Math.PI * 2;
            const rad = Math.random() * 0.55;
            pPositions[i * 3] = -0.75 + Math.cos(ang) * rad;
            pPositions[i * 3 + 1] = Math.random() * 2.3;
            pPositions[i * 3 + 2] = 0.35 + Math.sin(ang) * rad;
        } else {
            pPositions[i * 3] = 0.4 + Math.random() * 5.8;
            pPositions[i * 3 + 1] = Math.random() * 3.8;
            pPositions[i * 3 + 2] = (Math.random() - 0.5) * 7.5 - 1.0;
        }
        pSeeds[i * 3] = 0.22 + Math.random() * 0.38;
        pSeeds[i * 3 + 1] = Math.random() * 6.283;
        pSeeds[i * 3 + 2] = 9.0 + Math.random() * 13.0;
    } else {
        pPositions[i * 3] = (Math.random() - 0.6) * 12.5;
        pPositions[i * 3 + 1] = Math.random() * 4.8;
        pPositions[i * 3 + 2] = (Math.random() - 0.5) * 10.5 - 1.5;
        pSeeds[i * 3] = 0.07 + Math.random() * 0.18;
        pSeeds[i * 3 + 1] = Math.random() * 6.283;
        pSeeds[i * 3 + 2] = 7.0 + Math.random() * 10.5;
    }
}

const particleGeo = new THREE.BufferGeometry();
particleGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3));
particleGeo.setAttribute('aSeed', new THREE.BufferAttribute(pSeeds, 3));
particleGeo.setAttribute('aTone', new THREE.BufferAttribute(pTone, 1));

const particleMat = new THREE.ShaderMaterial({
    uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.65) },
        uBoost: { value: 1.0 }
    },
    vertexShader: `
        uniform float uTime;
        uniform float uPixelRatio;
        uniform float uBoost;
        attribute vec3 aSeed;
        attribute float aTone;
        varying float vAlpha;
        varying float vTone;

        void main() {
            vTone = aTone;
            vec3 pos = position;
            float spd = aSeed.x;
            float phs = aSeed.y;

            if (aTone > 0.5) {
                float h = mod(pos.y + uTime * spd * uBoost, 3.2);
                pos.y = h;
                pos.x += sin(uTime * 1.3 + phs) * 0.11;
                pos.z += cos(uTime * 1.1 + phs) * 0.11;
                vAlpha = sin((h / 3.2) * 3.14159) * 0.85;
            } else {
                pos.y += sin(uTime * spd + phs) * 0.32;
                pos.x += cos(uTime * spd * 0.75 + phs) * 0.24;
                vAlpha = 0.22 + 0.32 * sin(uTime * 0.85 + phs);
            }

            vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
            gl_PointSize = aSeed.z * uPixelRatio * (1.0 / max(0.5, -mvPos.z));
            gl_Position = projectionMatrix * mvPos;
        }
    `,
    fragmentShader: `
        varying float vAlpha;
        varying float vTone;

        void main() {
            float d = length(gl_PointCoord - vec2(0.5));
            if (d > 0.5) discard;
            float glow = pow(max(0.0, 1.0 - d * 2.0), 2.3);
            vec3 blueCol = vec3(0.25, 0.72, 1.0);
            vec3 redCol  = vec3(1.0, 0.26, 0.06);
            vec3 col = mix(blueCol, redCol, vTone);
            gl_FragColor = vec4(col * 1.65, glow * vAlpha);
        }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
});

scene.add(new THREE.Points(particleGeo, particleMat));

// 5B) FOREGROUND OUT-OF-FOCUS LENS BOKEH DUST (3-Plane Cinema Depth: Foreground / Midground / Abyss)
const FG_BOKEH_COUNT = 20;
const fgPositions = new Float32Array(FG_BOKEH_COUNT * 3);
const fgSeeds = new Float32Array(FG_BOKEH_COUNT * 3);
for (let i = 0; i < FG_BOKEH_COUNT; i++) {
    fgPositions[i * 3] = (Math.random() - 0.5) * 4.8;
    fgPositions[i * 3 + 1] = 0.25 + Math.random() * 2.45;
    fgPositions[i * 3 + 2] = 1.85 + Math.random() * 2.15; // Between hero and camera lens
    fgSeeds[i * 3] = 0.12 + Math.random() * 0.22; // Drift speed
    fgSeeds[i * 3 + 1] = Math.random() * 6.283;    // Phase & tint seed
    fgSeeds[i * 3 + 2] = 36.0 + Math.random() * 44.0; // Large soft out-of-focus aperture disc
}
const fgBokehGeo = new THREE.BufferGeometry();
fgBokehGeo.setAttribute('position', new THREE.BufferAttribute(fgPositions, 3));
fgBokehGeo.setAttribute('aSeed', new THREE.BufferAttribute(fgSeeds, 3));

const fgBokehMat = new THREE.ShaderMaterial({
    uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.65) },
        uParallax: { value: new THREE.Vector2(0, 0) },
        uOpacityScale: { value: 1.0 }
    },
    vertexShader: `
        uniform float uTime;
        uniform float uPixelRatio;
        uniform vec2 uParallax;
        attribute vec3 aSeed;
        varying float vAlpha;
        varying float vWarmth;

        void main() {
            vec3 pos = position;
            float phs = aSeed.y;
            pos.x += sin(uTime * aSeed.x + phs) * 0.28 - uParallax.x * 0.26;
            pos.y += cos(uTime * aSeed.x * 0.8 + phs) * 0.20 - uParallax.y * 0.16;

            vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
            float nearDist = max(0.35, -mvPos.z);
            gl_PointSize = clamp(aSeed.z * uPixelRatio * (1.25 / nearDist), 10.0, 84.0);
            // Fade softly if too close to near clip plane
            float depthFade = smoothstep(0.45, 1.35, nearDist);
            vAlpha = (0.032 + 0.028 * sin(uTime * 0.65 + phs)) * depthFade;
            vWarmth = step(3.4, phs);
            gl_Position = projectionMatrix * mvPos;
        }
    `,
    fragmentShader: `
        uniform float uOpacityScale;
        varying float vAlpha;
        varying float vWarmth;

        void main() {
            float d = length(gl_PointCoord - vec2(0.5));
            if (d > 0.5) discard;
            // Authentic soft cinema lens aperture bokeh disc (gentle center + subtle optical rim)
            float softDisc = 1.0 - smoothstep(0.28, 0.50, d);
            float apertureRim = smoothstep(0.20, 0.40, d) * (1.0 - smoothstep(0.40, 0.50, d)) * 0.45;
            vec3 coolBokeh = vec3(0.42, 0.76, 1.0);
            vec3 warmBokeh = vec3(1.0, 0.34, 0.14);
            vec3 col = mix(coolBokeh, warmBokeh, vWarmth);
            gl_FragColor = vec4(col, (softDisc * 0.75 + apertureRim) * vAlpha * uOpacityScale);
        }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
});
scene.add(new THREE.Points(fgBokehGeo, fgBokehMat));

// 5C) DIEGETIC SWORD RELIC SPARK BURST (Triggered on Sword Inspect Click)
const SPARK_COUNT = 28;
const sparkPosArr = new Float32Array(SPARK_COUNT * 3);
const sparkStates = [];
for (let i = 0; i < SPARK_COUNT; i++) {
    sparkPosArr[i * 3 + 1] = -99;
    sparkStates.push({ x: 0, y: -99, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1 });
}
const sparkGeo = new THREE.BufferGeometry();
const sparkPosAttr = new THREE.BufferAttribute(sparkPosArr, 3);
sparkPosAttr.setUsage(THREE.DynamicDrawUsage);
sparkGeo.setAttribute('position', sparkPosAttr);

const sparkMat = new THREE.PointsMaterial({
    color: 0x7CE4FF,
    size: 0.065,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false
});
scene.add(new THREE.Points(sparkGeo, sparkMat));

function triggerSwordSparkBurst() {
    for (let i = 0; i < SPARK_COUNT; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 0.35 + Math.random() * 0.95;
        const st = sparkStates[i];
        st.x = -0.76 + (Math.random() - 0.5) * 0.18;
        st.y = 0.42 + Math.random() * 0.36;
        st.z = 0.35 + (Math.random() - 0.5) * 0.18;
        st.vx = Math.cos(ang) * spd;
        st.vy = 1.15 + Math.random() * 1.75;
        st.vz = Math.sin(ang) * spd;
        st.maxLife = 0.65 + Math.random() * 0.55;
        st.life = st.maxLife;
    }
}

// ============================================================
// 6. FRACTURED MEGALITHIC ARCHITECTURE, KINTSUGI FISSURES,
//    ORBITAL SANCTUARY RINGS & 3D MAGNETIC CURSOR FIELD
// ============================================================
const kintsugiUniforms = {
    uTime: { value: 0 },
    uCyanPos: { value: new THREE.Vector3(-16, 5, -20) },
    uRedPos: { value: new THREE.Vector3(16, -4, -20) },
    uWarp: { value: 0 }
};

function createKintsugiMonolithMaterial() {
    const mat = new THREE.MeshStandardMaterial({
        color: 0x050912,
        metalness: 0.87,
        roughness: 0.23,
        envMapIntensity: 1.12
    });

    mat.customProgramCacheKey = () => 'kintsugi-monolith-aaa-v1';

    mat.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = kintsugiUniforms.uTime;
        shader.uniforms.uCyanPos = kintsugiUniforms.uCyanPos;
        shader.uniforms.uRedPos = kintsugiUniforms.uRedPos;
        shader.uniforms.uWarp = kintsugiUniforms.uWarp;

        shader.vertexShader = shader.vertexShader
            .replace(
                '#include <common>',
                `#include <common>
                attribute float aEnergy;
                attribute vec2 aPhase;
                varying vec3 vKLocalPos;
                varying vec3 vKWorldPos;
                varying float vKEnergy;
                varying vec2 vKPhase;`
            )
            .replace(
                '#include <project_vertex>',
                `#include <project_vertex>
                vKLocalPos = transformed;
                #ifdef USE_INSTANCING
                    vKWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
                #else
                    vKWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
                #endif
                vKEnergy = aEnergy;
                vKPhase = aPhase;`
            );

        shader.fragmentShader = shader.fragmentShader
            .replace(
                '#include <common>',
                `#include <common>
                uniform float uTime;
                uniform vec3 uCyanPos;
                uniform vec3 uRedPos;
                uniform float uWarp;
                varying vec3 vKLocalPos;
                varying vec3 vKWorldPos;
                varying float vKEnergy;
                varying vec2 vKPhase;`
            )
            .replace(
                '#include <emissivemap_fragment>',
                `#include <emissivemap_fragment>
                {
                    vec3 kp = vKLocalPos * 2.35 + vec3(vKPhase.x * 1.73, vKPhase.x * 2.91, vKPhase.x * 1.17);
                    float bend = sin(kp.x * 3.35 + kp.z * 2.75) * 0.78;
                    float seamA = abs(sin(kp.y * 2.50 + bend));
                    float seamB = abs(sin(kp.x * 4.05 - kp.z * 3.60 + cos(kp.y * 2.10) * 0.65));

                    float widthA = 0.042 + vKEnergy * 0.056;
                    float widthB = 0.028 + vKEnergy * 0.042;
                    float maskA = smoothstep(0.20, 0.78, sin(kp.y * 1.35 + vKPhase.x * 4.2) * 0.5 + 0.5);
                    float maskB = smoothstep(0.34, 0.86, cos(kp.y * 1.90 - vKPhase.x * 2.7) * 0.5 + 0.5);

                    float lineA = (1.0 - smoothstep(0.0, widthA, seamA)) * maskA;
                    float lineB = (1.0 - smoothstep(0.0, widthB, seamB)) * maskB * 0.72;
                    float vein = clamp(lineA + lineB, 0.0, 1.0);

                    float dCyan = length(vKWorldPos - uCyanPos);
                    float dRed  = length(vKWorldPos - uRedPos);
                    float cyanProx = 1.0 - smoothstep(6.0, 46.0, dCyan);
                    float redProx  = 1.0 - smoothstep(6.0, 46.0, dRed);

                    float sideMix = clamp(
                        mix(vKPhase.y, smoothstep(-15.0, 15.0, vKWorldPos.x), 0.58)
                        + (redProx - cyanProx) * 0.34,
                        0.0, 1.0
                    );

                    vec3 kBlue = vec3(0.02, 0.74, 1.00);
                    vec3 kRed  = vec3(1.00, 0.13, 0.02);
                    vec3 veinCol = mix(kBlue, kRed, sideMix);

                    float pulse = 0.62 + 0.38 * sin(uTime * 1.55 + vKPhase.x * 6.2831);
                    float dormantGlow = (0.024 + 0.18 * max(cyanProx, redProx)) * pulse;
                    float excitedGlow = vKEnergy * 1.45 + uWarp * 1.35;

                    totalEmissiveRadiance += veinCol * (vein * (dormantGlow + excitedGlow) + vKEnergy * 0.07);
                }`
            );
    };

    return mat;
}

// Sculpted Archetype A: Tapered Beveled Brutalist Obelisk
function createSculptedObeliskGeo() {
    const base = new THREE.CylinderGeometry(0.32, 0.58, 4.5, 6, 4, false);
    const pos = base.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i);
        let y = pos.getY(i);
        let z = pos.getZ(i) * 0.72; // architectural rectangular-hex profile
        const r = Math.hypot(x, z);

        if (y > 2.0) {
            // Chiseled asymmetric pyramid apex
            y += (0.36 - r) * 1.15 + x * 0.30;
            x *= 0.86;
            z *= 0.86;
        } else if (y < -2.0) {
            // Floating chamfered lower tip (clean silhouette from any elevation)
            y -= (0.58 - r) * 0.82 - x * 0.18;
            x *= 0.88;
            z *= 0.88;
        } else {
            // Subtle architectural step-in along upper shaft
            const t = (y + 2.25) / 4.5;
            const step = t > 0.58 ? 0.91 : 1.0;
            x *= step;
            z *= step;
        }
        pos.setXYZ(i, x, y, z);
    }
    const faceted = base.toNonIndexed();
    base.dispose();
    faceted.computeVertexNormals();
    return faceted;
}

// Sculpted Archetype B: Oblique Fractured Monolith Slab
function createFracturedSlabGeo() {
    const base = new THREE.BoxGeometry(1.48, 3.05, 0.38, 2, 3, 1);
    const pos = base.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i);
        let y = pos.getY(i);
        let z = pos.getZ(i);
        const yNorm = (y + 1.525) / 3.05;

        // Taper thickness slightly toward crown & shear along oblique fracture plane
        z *= (1.06 - yNorm * 0.24);
        x *= (1.04 - yNorm * 0.14);
        y += x * 0.40 + z * 0.22;

        // Chamfer extreme outer corners
        if (Math.abs(x) > 0.62 && Math.abs(y) > 1.35) {
            x *= 0.86;
            z *= 0.82;
        }
        pos.setXYZ(i, x, y, z);
    }
    const faceted = base.toNonIndexed();
    base.dispose();
    faceted.computeVertexNormals();
    return faceted;
}

// Sculpted Archetype C: Razor-Edged Obsidian Satellite Shard
function createAngularShardGeo() {
    const base = new THREE.OctahedronGeometry(0.68, 0);
    const pos = base.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i) * 0.82;
        let y = pos.getY(i) * 2.15;
        let z = pos.getZ(i) * 0.54;
        x += y * 0.14;
        z -= y * 0.08;
        pos.setXYZ(i, x, y, z);
    }
    const faceted = base.toNonIndexed();
    base.dispose();
    faceted.computeVertexNormals();
    return faceted;
}

const kintsugiMonolithMat = createKintsugiMonolithMaterial();
const obeliskGeo = createSculptedObeliskGeo();
const slabGeo = createFracturedSlabGeo();
const shardGeo = createAngularShardGeo();

// Keep central camera corridor & hero silhouette window clear of random occlusion
function sampleSanctuaryCoords(minR, maxR, ySpan) {
    for (let attempt = 0; attempt < 24; attempt++) {
        const u = Math.random();
        const radius = minR + Math.pow(u, 1.15) * (maxR - minR);
        const theta = Math.random() * Math.PI * 2;
        const x = Math.cos(theta) * radius;
        const z = Math.sin(theta) * radius;
        const y = (Math.random() - 0.46) * ySpan;

        // Exclude camera foreground cone
        if (z > -2.5 && z < 11.5 && Math.abs(x) < 5.6 && Math.abs(y - 1.2) < 4.8) continue;
        // Exclude immediate central hero window behind knight so silhouette & orbital arch read cleanly
        if (z < 2.0 && z > -20.0 && Math.abs(x) < 3.1 && y > -1.8 && y < 4.0) continue;

        return { x, y, z, theta, radius };
    }
    const fallbackTheta = Math.PI * 0.25 + Math.random() * Math.PI * 0.5;
    return {
        x: (Math.random() > 0.5 ? 1 : -1) * (minR + 4.0),
        y: (Math.random() - 0.5) * ySpan,
        z: -Math.sin(fallbackTheta) * maxR,
        theta: fallbackTheta,
        radius: maxR
    };
}

const OBELISK_COUNT = 68;
const SLAB_COUNT = 72;
const SHARD_COUNT = 110;

const obeliskMesh = new THREE.InstancedMesh(obeliskGeo, kintsugiMonolithMat, OBELISK_COUNT);
const slabMesh = new THREE.InstancedMesh(slabGeo, kintsugiMonolithMat, SLAB_COUNT);
const shardMesh = new THREE.InstancedMesh(shardGeo, kintsugiMonolithMat, SHARD_COUNT);

const monolithBatches = [
    { mesh: obeliskMesh, geo: obeliskGeo, count: OBELISK_COUNT, energyArr: new Float32Array(OBELISK_COUNT), phaseArr: new Float32Array(OBELISK_COUNT * 2) },
    { mesh: slabMesh,    geo: slabGeo,    count: SLAB_COUNT,    energyArr: new Float32Array(SLAB_COUNT),    phaseArr: new Float32Array(SLAB_COUNT * 2) },
    { mesh: shardMesh,   geo: shardGeo,   count: SHARD_COUNT,   energyArr: new Float32Array(SHARD_COUNT),   phaseArr: new Float32Array(SHARD_COUNT * 2) }
];

monolithBatches.forEach((b) => {
    b.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    b.mesh.frustumCulled = false;
    b.energyAttr = new THREE.InstancedBufferAttribute(b.energyArr, 1);
    b.energyAttr.setUsage(THREE.DynamicDrawUsage);
    b.phaseAttr = new THREE.InstancedBufferAttribute(b.phaseArr, 2);
    b.geo.setAttribute('aEnergy', b.energyAttr);
    b.geo.setAttribute('aPhase', b.phaseAttr);
    scene.add(b.mesh);
});

const monolithStates = [];
const anchorClusters = [];

function registerMonolith(batchIdx, localIdx, cfg) {
    const batch = monolithBatches[batchIdx];
    const seed = Math.random() * 20.0;
    const sideAffinity = THREE.MathUtils.clamp(0.5 + cfg.x / 28.0 + (Math.random() - 0.5) * 0.25, 0.0, 1.0);
    batch.phaseArr[localIdx * 2] = seed;
    batch.phaseArr[localIdx * 2 + 1] = sideAffinity;

    const horizLen = Math.max(0.001, Math.hypot(cfg.x, cfg.z));
    monolithStates.push({
        batchIdx,
        localIdx,
        baseX: cfg.x,
        baseY: cfg.y,
        baseZ: cfg.z,
        dirX: cfg.x / horizLen,
        dirZ: cfg.z / horizLen,
        ox: 0, oy: 0, oz: 0,
        vx: 0, vy: 0, vz: 0,
        rx: cfg.rx, ry: cfg.ry, rz: cfg.rz,
        rotSpdX: cfg.rotSpdX,
        rotSpdY: cfg.rotSpdY,
        rotSpdZ: cfg.rotSpdZ,
        spinVel: 0,
        sx: cfg.sx, sy: cfg.sy, sz: cfg.sz,
        bobPhase: Math.random() * Math.PI * 2,
        bobSpeed: cfg.bobSpeed,
        bobAmp: cfg.bobAmp,
        orbitRadius: cfg.orbitRadius || 0,
        orbitSpeed: cfg.orbitSpeed || 0,
        orbitPhase: cfg.orbitPhase || 0,
        mass: cfg.mass,
        energy: 0
    });
}

// 1) Populate Obelisks: Colossal horizon sentinels (deep fog) + Mid-range sanctuary pillars
for (let i = 0; i < OBELISK_COUNT; i++) {
    const isColossal = i < 30;
    const coords = isColossal
        ? sampleSanctuaryCoords(26.0, 56.0, 34.0)
        : sampleSanctuaryCoords(11.5, 27.0, 22.0);

    const s = isColossal ? (1.85 + Math.random() * 2.45) : (0.78 + Math.random() * 1.15);
    // Keep colossal obelisks mostly vertical like ancient cathedral monoliths (slight dramatic tilt)
    const tilt = isColossal ? 0.22 : 0.46;

    registerMonolith(0, i, {
        x: coords.x,
        y: coords.y,
        z: coords.z,
        rx: (Math.random() - 0.5) * tilt,
        ry: Math.random() * Math.PI * 2,
        rz: (Math.random() - 0.5) * tilt,
        rotSpdX: (Math.random() - 0.5) * 0.035,
        rotSpdY: (Math.random() - 0.5) * (isColossal ? 0.045 : 0.11),
        rotSpdZ: (Math.random() - 0.5) * 0.035,
        sx: s,
        sy: s * (0.95 + Math.random() * 0.42),
        sz: s,
        bobSpeed: isColossal ? (0.28 + Math.random() * 0.35) : (0.45 + Math.random() * 0.55),
        bobAmp: isColossal ? 0.38 : 0.52,
        mass: isColossal ? 2.4 : 1.35
    });

    if (!isColossal && anchorClusters.length < 28) {
        anchorClusters.push({ x: coords.x, y: coords.y, z: coords.z, scale: s });
    }
}

// 2) Populate Fractured Slabs: Mid-range brutalist plates & outer tilted megaliths
for (let i = 0; i < SLAB_COUNT; i++) {
    const coords = sampleSanctuaryCoords(10.0, 38.0, 26.0);
    const s = 0.68 + Math.random() * 1.55;

    registerMonolith(1, i, {
        x: coords.x,
        y: coords.y,
        z: coords.z,
        rx: (Math.random() - 0.5) * 0.75,
        ry: Math.random() * Math.PI * 2,
        rz: (Math.random() - 0.5) * 0.75,
        rotSpdX: (Math.random() - 0.5) * 0.10,
        rotSpdY: (Math.random() - 0.5) * 0.16,
        rotSpdZ: (Math.random() - 0.5) * 0.08,
        sx: s,
        sy: s * (0.85 + Math.random() * 0.45),
        sz: s,
        bobSpeed: 0.42 + Math.random() * 0.72,
        bobAmp: 0.48,
        mass: 1.15
    });

    if (i % 3 === 0 && anchorClusters.length < 44) {
        anchorClusters.push({ x: coords.x, y: coords.y, z: coords.z, scale: s });
    }
}

// 3) Populate Angular Shards: Satellite splinters orbiting parent monoliths + free void shards
for (let i = 0; i < SHARD_COUNT; i++) {
    const hasParent = i < 76 && anchorClusters.length > 0;
    let x, y, z, orbitRadius = 0, orbitSpeed = 0, orbitPhase = 0;

    if (hasParent) {
        const parent = anchorClusters[i % anchorClusters.length];
        orbitRadius = (1.35 + Math.random() * 1.85) * Math.max(0.8, parent.scale * 0.72);
        orbitPhase = Math.random() * Math.PI * 2;
        orbitSpeed = (0.24 + Math.random() * 0.42) * (Math.random() > 0.5 ? 1 : -1);
        x = parent.x;
        y = parent.y + (Math.random() - 0.5) * 3.4;
        z = parent.z;
    } else {
        const coords = sampleSanctuaryCoords(8.5, 32.0, 22.0);
        x = coords.x;
        y = coords.y;
        z = coords.z;
    }

    const s = 0.24 + Math.random() * 0.52;
    registerMonolith(2, i, {
        x, y, z,
        rx: Math.random() * Math.PI * 2,
        ry: Math.random() * Math.PI * 2,
        rz: Math.random() * Math.PI * 2,
        rotSpdX: (Math.random() - 0.5) * 0.42,
        rotSpdY: (Math.random() - 0.5) * 0.52,
        rotSpdZ: (Math.random() - 0.5) * 0.36,
        sx: s,
        sy: s * (0.85 + Math.random() * 0.55),
        sz: s,
        bobSpeed: 0.65 + Math.random() * 1.1,
        bobAmp: 0.34,
        orbitRadius,
        orbitSpeed,
        orbitPhase,
        mass: 0.52
    });
}

monolithBatches.forEach((b) => { b.phaseAttr.needsUpdate = true; });

// 4) COLOSSAL DISTANT ORBITAL SANCTUARY ARCHES / BROKEN ASTROLABE RINGS
const orbitalSanctuaryGroup = new THREE.Group();
orbitalSanctuaryGroup.position.set(0, 1.85, -35.0);
scene.add(orbitalSanctuaryGroup);

function buildBrokenMegalithRing(radius, segCount, blockDims, skipPredicate, seedOffset) {
    const group = new THREE.Group();
    const blockGeo = new THREE.BoxGeometry(blockDims[0], blockDims[1], blockDims[2], 1, 1, 1);
    const pos = blockGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        let bx = pos.getX(i);
        let by = pos.getY(i);
        let bz = pos.getZ(i);
        // Beveled trapezoid keystone profile
        const radialT = (by + blockDims[1] * 0.5) / blockDims[1];
        bx *= (0.84 + radialT * 0.30);
        bz *= (1.08 - radialT * 0.24);
        by += bx * 0.14;
        pos.setXYZ(i, bx, by, bz);
    }
    const facetedSegGeo = blockGeo.toNonIndexed();
    blockGeo.dispose();
    facetedSegGeo.computeVertexNormals();

    const placements = [];
    for (let i = 0; i < segCount; i++) {
        if (skipPredicate(i, segCount)) continue;
        const angle = (i / segCount) * Math.PI * 2;
        const jitterR = radius + (Math.sin(i * 3.7 + seedOffset) * 0.22);
        placements.push({
            angle,
            r: jitterR,
            zOff: Math.cos(i * 2.3 + seedOffset) * 0.28,
            scale: 0.88 + (Math.sin(i * 5.1 + seedOffset) * 0.5 + 0.5) * 0.32
        });
    }

    const inst = new THREE.InstancedMesh(facetedSegGeo, kintsugiMonolithMat, placements.length);
    const energyArr = new Float32Array(placements.length);
    const phaseArr = new Float32Array(placements.length * 2);
    const dummy = new THREE.Object3D();

    placements.forEach((p, idx) => {
        const px = Math.cos(p.angle) * p.r;
        const py = Math.sin(p.angle) * p.r;
        dummy.position.set(px, py, p.zOff);
        dummy.rotation.set(0, 0, p.angle - Math.PI * 0.5);
        dummy.scale.set(p.scale, p.scale, p.scale);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);

        energyArr[idx] = 0.22; // Subtle ancient resonance along the colossal ring
        phaseArr[idx * 2] = seedOffset + idx * 1.37;
        phaseArr[idx * 2 + 1] = THREE.MathUtils.clamp(0.5 + px / (radius * 1.4), 0.0, 1.0);
    });

    inst.instanceMatrix.needsUpdate = true;
    facetedSegGeo.setAttribute('aEnergy', new THREE.InstancedBufferAttribute(energyArr, 1));
    facetedSegGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phaseArr, 2));
    group.add(inst);
    return group;
}

const outerSanctuaryRing = buildBrokenMegalithRing(
    14.6,
    28,
    [2.35, 0.92, 0.72],
    (i) => (i >= 5 && i <= 7) || (i >= 15 && i <= 17) || i === 23,
    3.1
);
outerSanctuaryRing.rotation.set(0.32, 0.14, 0.35);
orbitalSanctuaryGroup.add(outerSanctuaryRing);

const innerSanctuaryRing = buildBrokenMegalithRing(
    10.4,
    22,
    [1.95, 0.62, 0.50],
    (i) => (i >= 2 && i <= 4) || (i >= 12 && i <= 14),
    11.4
);
innerSanctuaryRing.rotation.set(-0.26, -0.16, -0.42);

// Hairline dual-tone energy filaments recessed inside the inner sanctuary ring
const blueArcGeo = new THREE.TorusGeometry(9.92, 0.036, 6, 48, Math.PI * 0.66);
const blueArcMat = new THREE.MeshBasicMaterial({
    color: 0x00C8FF,
    transparent: true,
    opacity: 0.34,
    blending: THREE.AdditiveBlending,
    depthWrite: false
});
const blueArcMesh = new THREE.Mesh(blueArcGeo, blueArcMat);
blueArcMesh.rotation.z = Math.PI * 0.68;
innerSanctuaryRing.add(blueArcMesh);

const redArcGeo = new THREE.TorusGeometry(9.92, 0.036, 6, 48, Math.PI * 0.62);
const redArcMat = new THREE.MeshBasicMaterial({
    color: 0xFF2200,
    transparent: true,
    opacity: 0.32,
    blending: THREE.AdditiveBlending,
    depthWrite: false
});
const redArcMesh = new THREE.Mesh(redArcGeo, redArcMat);
redArcMesh.rotation.z = -Math.PI * 0.30;
innerSanctuaryRing.add(redArcMesh);

orbitalSanctuaryGroup.add(innerSanctuaryRing);

// ============================================================
// 7. DIRECTOR OF PHOTOGRAPHY CAMERA, FREE ORBIT & PARALLAX
// ============================================================
const clock = new THREE.Clock();
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2(0, 0);
const mouseSmooth = new THREE.Vector2(0, 0);
const mousePrev = new THREE.Vector2(0, 0);
let pointerSpeed = 0;
let hasPointerMoved = false;

// Pointer Events cover mouse, touch and pen with a single code path
const onPointerMove = (event) => {
    hasPointerMoved = true;
    mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
    mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
};
window.addEventListener('pointermove', onPointerMove, { passive: true });

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.05;
controls.autoRotate = false;
controls.enablePan = false;
controls.enableZoom = false;
controls.minPolarAngle = Math.PI / 3.2;
controls.maxPolarAngle = Math.PI / 1.92;
controls.target.set(0, 0.90, 0);

let isUserDragging = false;
let lastDragEndTime = 0;

controls.addEventListener('start', () => {
    isUserDragging = true;
});
controls.addEventListener('end', () => {
    isUserDragging = false;
    lastDragEndTime = clock.getElapsedTime();
});

let targetCameraOffsetX = 0;
let currentCameraOffsetX = 0;

// Cold Open Establishing Shot coordinates -> Resting Title Frame
const coldOpenStartPos = new THREE.Vector3(0.30, 0.90, 5.75);
const coldOpenStartTarget = new THREE.Vector3(0.0, 1.06, 0.0);
const baseCameraPos = new THREE.Vector3(0, 1.48, 4.45);
const baseTargetPos = new THREE.Vector3(0, 0.90, 0);

// Reduced motion: skip the cold-open camera glide (lights still fade up gently)
if (prefersReducedMotion) {
    coldOpenStartPos.copy(baseCameraPos);
    coldOpenStartTarget.copy(baseTargetPos);
}
camera.position.copy(coldOpenStartPos);
controls.target.copy(coldOpenStartTarget);

// MENU LIGHTING MOODS: each menu option re-lights the sanctuary (no extra UI needed)
const MENU_MOODS = {
    neutral:  { red: 1.00, blue: 1.00, key: 1.00, bgRed: 1.00, bgCyan: 1.00, crimson: 0.00, sword: 1.00, reveal: 1.00, keyColor: new THREE.Color(0xE4F0FF) },
    // START: the forge awakens — crimson dominance, warm key
    start:    { red: 1.28, blue: 0.62, key: 0.92, bgRed: 1.25, bgCyan: 0.62, crimson: 0.68, sword: 0.85, reveal: 1.00, keyColor: new THREE.Color(0xFFE3D6) },
    // CONTROLS: cold steel — electric blue, the sword relic glows
    controls: { red: 0.50, blue: 1.32, key: 0.95, bgRed: 0.55, bgCyan: 1.30, crimson: 0.00, sword: 1.55, reveal: 0.85, keyColor: new THREE.Color(0xCFE4FF) },
    // ARCHIVE: silver portrait light — neutral, brighter key on the knight
    archive:  { red: 0.72, blue: 0.78, key: 1.28, bgRed: 0.70, bgCyan: 0.74, crimson: 0.14, sword: 0.90, reveal: 1.35, keyColor: new THREE.Color(0xF5F8FF) }
};
const moodState = { red: 1, blue: 1, key: 1, bgRed: 1, bgCyan: 1, crimson: 0, sword: 1, reveal: 1 };
const _moodKeyColor = new THREE.Color(0xE4F0FF);

let isColdOpenActive = false;
let coldOpenStartTime = 0;
let coldOpenLightFactor = 0.10;
const COLD_OPEN_DURATION = 2.65;

const _swordWorldCenter = new THREE.Vector3(-0.76, 0.55, 0.35);
const _groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.11);
const _groundHitPt = new THREE.Vector3();
const _clickNdc = new THREE.Vector2();
let pointerDownX = 0;
let pointerDownY = 0;
let isHoveringSword = false;
let swordHoverBoost = 0;
let lastSwordChimeTime = -10;
let targetFocusBlur = 0.0;
const targetFocusCenter = new THREE.Vector2(0.65, 0.50);

const HOVER_FRAMES = {
    start:    { pos: new THREE.Vector3(0.0, 1.48, 4.30),   target: new THREE.Vector3(0.0, 0.92, 0.0) },
    controls: { pos: new THREE.Vector3(-0.32, 1.28, 4.25), target: new THREE.Vector3(-0.28, 0.75, 0.12) },
    archive:  { pos: new THREE.Vector3(0.22, 1.58, 4.15),  target: new THREE.Vector3(0.0, 1.02, 0.0) }
};

const cinematicCameraPos = baseCameraPos.clone();
const cinematicTargetPos = baseTargetPos.clone();
const _desiredCamPos = new THREE.Vector3();

// Reusable math scratchpad objects (zero GC pressure in 60 FPS loop)
const _dummyObj = new THREE.Object3D();
const _monolithPt = new THREE.Vector3();
const _closestRayPt = new THREE.Vector3();
const _pushVec = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _lookTarget = new THREE.Vector3();
const _neckEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _headEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _neckQuat = new THREE.Quaternion();
const _headQuat = new THREE.Quaternion();

const onWindowResize = () => {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    camera.aspect = w / h;
    camera.fov = isPortraitView() ? 52 : 42;
    cinemaLensPass.uniforms.uAspect.value = w / Math.max(1, h);
    // Re-frame the subject if the device rotates between portrait and landscape
    if (isMenuActive && !isTransitioningToScene) {
        targetCameraOffsetX = isPanelOpen ? panelOffsetX() : (isMenuHidden ? 0.0 : menuOffsetX());
    }
    camera.setViewOffset(w, h, w * currentCameraOffsetX, 0, w, h);
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    composer.setSize(w, h);
};
window.addEventListener('resize', onWindowResize);

// ============================================================
// 8. AUTHENTIC PBR MODEL LOOK-DEV & LIVING KNIGHT PRESENCE
// ============================================================
const manager = new THREE.LoadingManager();
const logoFill = document.getElementById('logo-fill');
const loaderScreen = document.getElementById('loader');

function dismissLoader() {
    if (!loaderScreen || loaderScreen.dataset.dismissed === 'true') return;
    loaderScreen.dataset.dismissed = 'true';
    setTimeout(() => {
        loaderScreen.style.opacity = '0';
        // Launch 2.65s Cold Open camera glide & chiaroscuro light awakening right as loader fades
        isColdOpenActive = true;
        coldOpenStartTime = clock.getElapsedTime();
        perfMonitorReadyAt = coldOpenStartTime + COLD_OPEN_DURATION + 1.0;
        setTimeout(() => {
            loaderScreen.style.display = 'none';
        }, 500);
    }, 400);
}

manager.onProgress = function (url, itemsLoaded, itemsTotal) {
    const progress = (itemsLoaded / itemsTotal) * 100;
    if (logoFill) {
        logoFill.style.clipPath = `inset(${100 - progress}% 0 0 0)`;
    }
};
manager.onLoad = dismissLoader;
manager.onError = () => dismissLoader();
setTimeout(dismissLoader, 7500);

let mixer = null;
let mainModel = null;
let neckBone = null;
let headBone = null;
let headTrackYaw = 0;
let headTrackPitch = 0;
let idleAction = null;
let walkAction = null;
let isTransitioningToScene = false;
let transitionStartTime = 0;

const gltfLoader = new GLTFLoader(manager);

// KNIGHT: Preserve native MeshPhysicalMaterial (normalMap + specularColorMap) + cache Neck/Head bones
gltfLoader.load('assets/characters/caballero3.glb', (gltf) => {
    const model = gltf.scene;
    mainModel = model;
    model.rotation.y = Math.PI;

    model.traverse((child) => {
        if (child.isBone) {
            const bName = child.name || '';
            if (/Neck$/i.test(bName)) neckBone = child;
            else if (/Head$/i.test(bName)) headBone = child;
        }

        if (child.isMesh && child.material) {
            child.castShadow = true;
            child.receiveShadow = true;
            if (child.isSkinnedMesh) {
                child.frustumCulled = false;
            }

            const mat = child.material;
            if (mat.normalMap && mat.normalScale) {
                mat.normalScale.set(1.3, 1.3);
            }
            mat.roughness = 0.33;
            mat.metalness = 0.20;
            mat.envMapIntensity = 1.45;
            if ('clearcoat' in mat) {
                mat.clearcoat = 0.22;
                mat.clearcoatRoughness = 0.28;
            }
            mat.needsUpdate = true;
        }
    });

    scene.add(model);

    if (gltf.animations && gltf.animations.length > 0) {
        mixer = new THREE.AnimationMixer(model);
        const idleAnim = gltf.animations.find(a => a.name.toLowerCase().includes('idle')) || gltf.animations[0];
        const walkAnim = gltf.animations.find(a => a.name.toLowerCase().includes('walk') || a.name.toLowerCase().includes('caminar')) || gltf.animations[1];

        if (idleAnim) {
            idleAction = mixer.clipAction(idleAnim);
            idleAction.play();
        }
        if (walkAnim) {
            walkAction = mixer.clipAction(walkAnim);
        }
    }
});

// SWORD IN THE STONE: Preserve all 22 native materials (alpha foliage, sapphire gem, forged blade, gold, rock)
const sapphireMaterials = [];
gltfLoader.load('assets/models/espada_en_roca.glb', (gltf) => {
    const swordModel = gltf.scene;
    swordModel.scale.set(0.4, 0.4, 0.4);
    swordModel.position.set(-0.76, 0, 0.35);
    swordModel.rotation.y = Math.PI / 3;

    swordModel.traverse((child) => {
        if (child.isMesh && child.material) {
            child.castShadow = true;
            child.receiveShadow = true;

            const mat = child.material;
            const matName = (mat.name || '').toLowerCase();

            if (matName === 'metal' || matName === 'metal.001') {
                mat.metalness = 0.90;
                mat.roughness = 0.19;
                mat.envMapIntensity = 1.35;
            } else if (matName === 'metal.004') {
                mat.metalness = 0.85;
                mat.roughness = 0.26;
                mat.envMapIntensity = 1.25;
            } else if (matName.includes('sapphire')) {
                mat.emissive = new THREE.Color(0x00B4FF);
                mat.emissiveIntensity = 1.45;
                mat.roughness = 0.14;
                sapphireMaterials.push(mat);
            } else if (matName.includes('yellow')) {
                mat.emissive = new THREE.Color(0xFF3300);
                mat.emissiveIntensity = 0.55;
            } else {
                mat.envMapIntensity = 0.85;
            }
            mat.needsUpdate = true;
        }
    });

    scene.add(swordModel);
});

// ============================================================
// 9. BOOT SEQUENCE & MINIMALIST MENU UX
// ============================================================
let isMenuActive = false;
let isPanelOpen = false;
let isMenuHidden = false;
let currentIndex = 0;

const pressStartScreen = document.getElementById('press-start-screen');
const menuContainer = document.getElementById('menu-container');
const mainMenu = document.getElementById('main-menu');
const quickActions = document.getElementById('quick-actions');
const menuItems = document.querySelectorAll('.menu-item');

const panels = {
    controls: panelControlsEl,
    archive: panelArchiveEl
};

function startMenuSequence() {
    if (isMenuActive) return;
    isMenuActive = true;
    initAudio();
    playConfirmSound();
    triggerFloorPulse(0x38BDF8);

    const bgMusic = document.getElementById('bg-music');
    if (bgMusic) {
        bgMusic.volume = 0;
        bgMusic.play().catch(() => {});
        let vol = 0;
        const fadeInterval = setInterval(() => {
            const cap = isMusicRoutedToWebAudio ? 0.40 : targetMusicBaseVol;
            if (vol < cap) {
                vol += 0.02;
                bgMusic.volume = Math.min(vol, cap);
            } else {
                clearInterval(fadeInterval);
            }
        }, 100);
    }

    targetCameraOffsetX = menuOffsetX();
    cinematicCameraPos.copy(HOVER_FRAMES.start.pos);
    cinematicTargetPos.copy(HOVER_FRAMES.start.target);

    pressStartScreen.style.opacity = '0';
    setTimeout(() => {
        pressStartScreen.style.display = 'none';
    }, 900);

    menuContainer.classList.add('visible');
    if (quickActions) quickActions.classList.add('visible');

    isRevealLightActive = true;
}

function hideAllPanels() {
    Object.values(panels).forEach(p => { if (p) p.classList.remove('visible'); });
}

function closeCurrentPanel() {
    if (!isPanelOpen) return;
    isPanelOpen = false;
    document.body.classList.remove('panel-open');
    hideAllPanels();
    setAudioPanelFocus(false);
    playCameraWhoosh(false);
    targetFocusBlur = 0.0;

    mainMenu.style.opacity = '1';
    mainMenu.style.pointerEvents = 'all';

    targetCameraOffsetX = menuOffsetX();
    const activeAction = menuItems[currentIndex]?.dataset.action || 'start';
    const frame = HOVER_FRAMES[activeAction] || HOVER_FRAMES.start;
    cinematicCameraPos.copy(frame.pos);
    cinematicTargetPos.copy(frame.target);
    playHoverSound();
}

function selectItem(index) {
    if (isPanelOpen || isTransitioningToScene) return;
    menuItems.forEach((item, i) => {
        item.classList.toggle('active', i === index);
    });
    const action = menuItems[index]?.dataset.action;
    if (action && HOVER_FRAMES[action]) {
        cinematicCameraPos.copy(HOVER_FRAMES[action].pos);
        cinematicTargetPos.copy(HOVER_FRAMES[action].target);
    }
}

function executeCurrentAction() {
    if (isTransitioningToScene) return;
    if (isPanelOpen) {
        closeCurrentPanel();
        return;
    }

    const action = menuItems[currentIndex].dataset.action;
    if (action === 'start') {
        isTransitioningToScene = true;
        transitionStartTime = clock.getElapsedTime();
        document.body.classList.add('transitioning');

        playConfirmSound();
        playStartSwell();
        triggerFloorPulse(0xFF2A00);

        const bgMusic = document.getElementById('bg-music');
        if (bgMusic) {
            let vol = bgMusic.volume;
            const fadeOutInterval = setInterval(() => {
                if (vol > 0.02) {
                    vol -= 0.025;
                    bgMusic.volume = Math.max(vol, 0);
                } else {
                    bgMusic.volume = 0;
                    bgMusic.pause();
                    clearInterval(fadeOutInterval);
                }
            }, 85);
        }

        if (quickActions) quickActions.style.opacity = '0';
        menuContainer.style.opacity = '0';
        menuContainer.style.pointerEvents = 'none';

        targetCameraOffsetX = 0.0;
        cinematicCameraPos.set(0, 1.46, 2.35);
        cinematicTargetPos.set(0, 1.30, 0.85);
        controls.enabled = false;

        if (walkAction && idleAction) {
            walkAction.reset();
            walkAction.play();
            walkAction.crossFadeFrom(idleAction, 0.45, true);
        }

        // CINEMATIC EXIT: light swell -> soft whiteout -> cut to black -> load the next scene
        const fadeEl = ensureCinemaFade();
        fadeEl.classList.remove('flash', 'black');
        setTimeout(() => {
            fadeEl.classList.add('flash');
            playCinematicImpact();
        }, 1350);
        setTimeout(() => {
            fadeEl.classList.add('black');
        }, 1950);
        setTimeout(() => {
            window.location.href = 'scene.html';
        }, 2700);

    } else if (action === 'controls' || action === 'archive') {
        isPanelOpen = true;
        document.body.classList.add('panel-open');
        setAudioPanelFocus(true);
        playConfirmSound();
        playCameraWhoosh(true);
        targetFocusBlur = 1.0;

        mainMenu.style.opacity = '0';
        mainMenu.style.pointerEvents = 'none';

        // Shift 3D subject cleanly to right half so left-side minimalist typography floats in open space
        targetCameraOffsetX = panelOffsetX();
        const portrait = isPortraitView();

        if (action === 'controls') {
            if (panels.controls) panels.controls.classList.add('visible');
            targetFocusCenter.set(portrait ? 0.5 : 0.64, portrait ? 0.62 : 0.46);
            cinematicCameraPos.set(-1.35, 0.85, 2.35);
            cinematicTargetPos.set(-0.42, 0.62, 0.15);
        } else if (action === 'archive') {
            if (panels.archive) panels.archive.classList.add('visible');
            targetFocusCenter.set(portrait ? 0.5 : 0.64, portrait ? 0.66 : 0.54);
            cinematicCameraPos.set(0.38, 1.58, 1.78);
            cinematicTargetPos.set(0.0, 1.40, 0.0);
        }
    }
}

// ============================================================
// 10. MAIN CINEMATIC ANIMATION LOOP
// ============================================================
let animFrameId = 0;
let smoothedResonance = 0;

function animate() {
    animFrameId = requestAnimationFrame(animate);

    const rawDelta = clock.getDelta();
    const delta = Math.min(rawDelta, 0.05);
    const time = clock.getElapsedTime();
    updatePerformanceGovernor(rawDelta, time);

    cinemaLensPass.uniforms.uTime.value = time;
    kintsugiUniforms.uTime.value = time;

    // Track pointer velocity for responsive magnetic impulse
    const dxMouse = mouse.x - mousePrev.x;
    const dyMouse = mouse.y - mousePrev.y;
    const instSpeed = Math.min(1.0, Math.hypot(dxMouse, dyMouse) / Math.max(0.008, delta) * 0.14);
    pointerSpeed += (instSpeed - pointerSpeed) * 0.18;
    mousePrev.copy(mouse);

    mouseSmooth.x += (mouse.x - mouseSmooth.x) * 0.06;
    mouseSmooth.y += (mouse.y - mouseSmooth.y) * 0.06;

    if (Math.abs(currentCameraOffsetX - targetCameraOffsetX) > 0.0005) {
        currentCameraOffsetX += (targetCameraOffsetX - currentCameraOffsetX) * 0.04;
        const w = container.clientWidth || window.innerWidth;
        const h = container.clientHeight || window.innerHeight;
        camera.setViewOffset(w, h, w * currentCameraOffsetX, 0, w, h);
        camera.updateProjectionMatrix();
    }

    if (mixer) mixer.update(delta);

    // LIVING KNIGHT HEAD & NECK TRACKING (Layered cleanly after mixer.update so Idle pose never drifts)
    if (mainModel && (neckBone || headBone)) {
        let desiredYaw = 0;
        let desiredPitch = 0;

        if (isMenuActive && !isTransitioningToScene) {
            _camRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
            _camUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
            const ptrX = hasPointerMoved ? mouseSmooth.x * 1.45 : 0;
            const ptrY = hasPointerMoved ? mouseSmooth.y * 0.85 : 0;

            _lookTarget.copy(camera.position)
                .addScaledVector(_camRight, ptrX)
                .addScaledVector(_camUp, ptrY);

            // Transform vector from knight's head height (0, 1.56, 0) into knight's local facing frame
            const wx = _lookTarget.x - mainModel.position.x;
            const wy = _lookTarget.y - 1.56;
            const wz = _lookTarget.z - mainModel.position.z;
            const cosY = Math.cos(-mainModel.rotation.y);
            const sinY = Math.sin(-mainModel.rotation.y);
            const localX = wx * cosY + wz * sinY;
            const localZ = -wx * sinY + wz * cosY;

            if (localZ > 0.15) {
                const frontWeight = THREE.MathUtils.smoothstep(localZ, 0.15, 1.85);
                const rawYaw = Math.atan2(localX, localZ);
                const rawPitch = -Math.atan2(wy, Math.hypot(localX, localZ));
                desiredYaw = THREE.MathUtils.clamp(rawYaw * 0.58, -0.24, 0.24) * frontWeight;
                desiredPitch = THREE.MathUtils.clamp(rawPitch * 0.55, -0.13, 0.15) * frontWeight;
            }
        }

        const headDamp = 1.0 - Math.exp(-delta * 3.8);
        headTrackYaw += (desiredYaw - headTrackYaw) * headDamp;
        headTrackPitch += (desiredPitch - headTrackPitch) * headDamp;

        if (Math.abs(headTrackYaw) > 0.0004 || Math.abs(headTrackPitch) > 0.0004) {
            if (neckBone) {
                _neckEuler.set(headTrackPitch * 0.36, headTrackYaw * 0.38, 0, 'YXZ');
                _neckQuat.setFromEuler(_neckEuler);
                neckBone.quaternion.multiply(_neckQuat);
            }
            if (headBone) {
                _headEuler.set(headTrackPitch * 0.64, headTrackYaw * 0.62, 0, 'YXZ');
                _headQuat.setFromEuler(_headEuler);
                headBone.quaternion.multiply(_headQuat);
            }
        }
    }

    if (isTransitioningToScene) {
        const tElapsed = time - transitionStartTime;
        if (mainModel) {
            mainModel.position.z += delta * 1.4;
        }
        bloomPass.strength = THREE.MathUtils.lerp(bloomPass.strength, 2.1, 0.035);
        revealLight.intensity = THREE.MathUtils.lerp(revealLight.intensity, 120.0, 0.04);
        blueRimLight.intensity = THREE.MathUtils.lerp(blueRimLight.intensity, 110.0, 0.04);
        redRimLight.intensity = THREE.MathUtils.lerp(redRimLight.intensity, 105.0, 0.04);
        shaftMat.uniforms.uOpacity.value = THREE.MathUtils.lerp(shaftMat.uniforms.uOpacity.value, 0.14, 0.04);
        particleMat.uniforms.uBoost.value = 1.0 + tElapsed * 2.4;
        kintsugiUniforms.uWarp.value = Math.min(1.8, tElapsed * 1.15);
        cinemaLensPass.uniforms.uFocusBlur.value = THREE.MathUtils.lerp(cinemaLensPass.uniforms.uFocusBlur.value, 0.0, 0.08);
        cinemaLensPass.uniforms.uStreak.value = THREE.MathUtils.lerp(cinemaLensPass.uniforms.uStreak.value, 0.24, 0.05);
        // Exposure climbs into a soft whiteout that hands off seamlessly to the #cinema-fade overlay
        const exposureTarget = tElapsed > 0.95 ? 2.4 : 1.03;
        cinemaLensPass.uniforms.uExposure.value = THREE.MathUtils.lerp(cinemaLensPass.uniforms.uExposure.value, exposureTarget, 0.05);
    }

    // Cold Open light awakening curve (0.10 -> 1.0 over 2.65s after loader fade)
    if (isColdOpenActive) {
        const coProgress = Math.min(1.0, Math.max(0.0, (time - coldOpenStartTime) / COLD_OPEN_DURATION));
        const coEase = 1.0 - Math.pow(1.0 - coProgress, 3);
        coldOpenLightFactor = Math.max(coldOpenLightFactor, 0.10 + coEase * 0.90);
        if (coProgress >= 1.0) isColdOpenActive = false;
    } else if (isMenuActive) {
        coldOpenLightFactor = THREE.MathUtils.lerp(coldOpenLightFactor, 1.0, 0.08);
    }

    if (isMenuActive) {
        if (isTransitioningToScene || isPanelOpen) {
            const speed = isTransitioningToScene ? 0.034 : 0.05;
            camera.position.lerp(cinematicCameraPos, speed);
            controls.target.lerp(cinematicTargetPos, speed);
        } else if (!isUserDragging) {
            const sinceDrag = time - lastDragEndTime;
            if (lastDragEndTime === 0 || sinceDrag > 3.2) {
                const px = hasPointerMoved ? mouseSmooth.x * 0.24 * motionScale : 0;
                const py = hasPointerMoved ? mouseSmooth.y * 0.12 * motionScale : 0;
                _desiredCamPos.set(
                    cinematicCameraPos.x + px,
                    cinematicCameraPos.y + py + Math.sin(time * 0.75) * 0.035 * motionScale,
                    cinematicCameraPos.z
                );
                camera.position.lerp(_desiredCamPos, 0.035);
                controls.target.lerp(cinematicTargetPos, 0.045);
            }
        }

        if (mainModel) {
            const targetRot = Math.PI * 2;
            mainModel.rotation.y += (targetRot - mainModel.rotation.y) * 0.018;
        }

        if (isRevealLightActive && !isTransitioningToScene) {
            const targetReveal = (isPanelOpen ? 18.0 : 30.0) * moodState.reveal;
            revealLight.intensity = THREE.MathUtils.lerp(revealLight.intensity, targetReveal, 0.03);
            const targetShaftOp = isPanelOpen
                ? 0.007
                : (0.022 + Math.sin(time * 1.1) * 0.004);
            shaftMat.uniforms.uOpacity.value = THREE.MathUtils.lerp(
                shaftMat.uniforms.uOpacity.value,
                targetShaftOp,
                0.04
            );
        }
    } else {
        const px = hasPointerMoved ? mouseSmooth.x * 0.20 * motionScale : 0;
        const py = hasPointerMoved ? mouseSmooth.y * 0.09 * motionScale : 0;
        if (isColdOpenActive) {
            const coT = Math.min(1.0, Math.max(0.0, (time - coldOpenStartTime) / COLD_OPEN_DURATION));
            const coEase = 1.0 - Math.pow(1.0 - coT, 3);
            _desiredCamPos.lerpVectors(coldOpenStartPos, baseCameraPos, coEase);
            _desiredCamPos.x += px * coEase;
            _desiredCamPos.y += py * coEase;
            camera.position.lerp(_desiredCamPos, 0.12);
            controls.target.lerp(baseTargetPos, 0.08);
        } else if (!isUserDragging) {
            const targetZ = loaderScreen && loaderScreen.dataset.dismissed === 'true' ? baseCameraPos.z : coldOpenStartPos.z;
            camera.position.x += (px - camera.position.x) * 0.03;
            camera.position.y += (1.48 + py + Math.sin(time * 0.65) * 0.035 * motionScale - camera.position.y) * 0.03;
            camera.position.z += (targetZ - camera.position.z) * 0.035;
            controls.target.lerp(baseTargetPos, 0.05);
        }
    }

    // MENU LIGHTING MOODS: blend smoothly toward the selected option's lighting
    const moodKey = (isMenuActive && !isTransitioningToScene)
        ? (menuItems[currentIndex]?.dataset.action || 'start')
        : 'neutral';
    const mood = MENU_MOODS[moodKey] || MENU_MOODS.neutral;
    const moodK = 1.0 - Math.exp(-delta * 2.4);
    for (const k in moodState) {
        moodState[k] += (mood[k] - moodState[k]) * moodK;
    }
    _moodKeyColor.lerp(mood.keyColor, moodK);

    if (!isTransitioningToScene) {
        const panelDim = (isPanelOpen ? 0.72 : 1.0) * coldOpenLightFactor;
        const targetRed = (44.0 + Math.sin(time * 1.7) * 4.5) * panelDim * moodState.red;
        const targetBlue = (48.0 + Math.cos(time * 1.4) * 4.0) * panelDim * moodState.blue;
        redRimLight.intensity = THREE.MathUtils.lerp(redRimLight.intensity, targetRed, 0.06);
        blueRimLight.intensity = THREE.MathUtils.lerp(blueRimLight.intensity, targetBlue, 0.06);
        keyLight.intensity = 26.0 * coldOpenLightFactor * moodState.key;
        keyLight.color.copy(_moodKeyColor);
        bgLightCyan.intensity = 145.0 * coldOpenLightFactor * moodState.bgCyan;
        bgLightRed.intensity = 145.0 * coldOpenLightFactor * moodState.bgRed;
        bloomPass.strength = THREE.MathUtils.lerp(bloomPass.strength, isPanelOpen ? 0.22 : 0.32, 0.05);
        pointerLight.intensity = THREE.MathUtils.lerp(pointerLight.intensity, (isPanelOpen ? 0.20 : 1.25) * coldOpenLightFactor, 0.08);

        // Smooth optical Rack-Focus & Anamorphic Streak transitions
        const coldOpenBlur = isColdOpenActive ? (1.0 - coldOpenLightFactor) * 0.45 : 0.0;
        const desiredBlur = Math.max(targetFocusBlur, coldOpenBlur);
        cinemaLensPass.uniforms.uFocusBlur.value = THREE.MathUtils.lerp(
            cinemaLensPass.uniforms.uFocusBlur.value,
            desiredBlur,
            0.055
        );
        cinemaLensPass.uniforms.uFocusCenter.value.lerp(targetFocusCenter, 0.08);
        cinemaLensPass.uniforms.uStreak.value = THREE.MathUtils.lerp(
            cinemaLensPass.uniforms.uStreak.value,
            qualityTier >= 3 ? 0.0 : (isPanelOpen ? 0.025 : (0.075 + swordHoverBoost * 0.06)),
            0.06
        );
    }

    // Diegetic Sword Hover Detection & Relic Spark Update
    if (hasPointerMoved && !isTransitioningToScene) {
        raycaster.setFromCamera(mouse, camera);
        const distSqSword = raycaster.ray.distanceSqToPoint(_swordWorldCenter);
        const nowHoverSword = distSqSword < 0.24 && !isPanelOpen;
        if (nowHoverSword && !isHoveringSword && isMenuActive && (time - lastSwordChimeTime > 1.2)) {
            playSwordResonanceChime(false);
            lastSwordChimeTime = time;
        }
        isHoveringSword = nowHoverSword;
        container.style.cursor = isHoveringSword ? 'pointer' : '';
    } else if (isHoveringSword) {
        isHoveringSword = false;
        container.style.cursor = '';
    }
    swordHoverBoost += ((isHoveringSword ? 1.0 : 0.0) - swordHoverBoost) * Math.min(1.0, delta * 7.0);

    let activeSparks = 0;
    for (let i = 0; i < SPARK_COUNT; i++) {
        const sp = sparkStates[i];
        if (sp.life > 0) {
            sp.life -= delta;
            sp.x += sp.vx * delta + Math.sin(time * 6.0 + i) * 0.005;
            sp.y += sp.vy * delta;
            sp.z += sp.vz * delta + Math.cos(time * 5.5 + i) * 0.005;
            sp.vx *= 0.96;
            sp.vz *= 0.96;
            sparkPosArr[i * 3] = sp.x;
            sparkPosArr[i * 3 + 1] = sp.y;
            sparkPosArr[i * 3 + 2] = sp.z;
            activeSparks++;
        } else {
            sparkPosArr[i * 3 + 1] = -99;
        }
    }
    if (activeSparks > 0 || sparkMat.opacity > 0.01) {
        sparkPosAttr.needsUpdate = true;
        sparkMat.opacity = activeSparks > 0 ? 0.88 : 0.0;
    }

    const gemPulse = 1.35 + Math.sin(time * 2.3) * 0.30 + swordHoverBoost * 1.15;
    swordLight.intensity = (1.75 + Math.sin(time * 2.3) * 0.30 + swordHoverBoost * 1.45) * coldOpenLightFactor * moodState.sword;
    for (let i = 0; i < sapphireMaterials.length; i++) {
        sapphireMaterials[i].emissiveIntensity = gemPulse;
    }

    // Living Runic Sanctuary Pedestal Update (shifts cyan -> crimson on START EXPERIENCE focus/climax)
    runicAltarMat.uniforms.uTime.value = time;
    runicAltarMat.uniforms.uSwordBoost.value = swordHoverBoost;
    const desiredCrimson = isTransitioningToScene ? 1.0 : moodState.crimson;
    runicAltarMat.uniforms.uCrimsonMix.value = THREE.MathUtils.lerp(
        runicAltarMat.uniforms.uCrimsonMix.value,
        desiredCrimson,
        0.045
    );
    const desiredAltarInt = isTransitioningToScene
        ? 0.85
        : ((isMenuActive ? (isPanelOpen ? 0.18 : 0.38) : 0.16) + Math.sin(time * 1.9) * 0.04 + swordHoverBoost * 0.22) * coldOpenLightFactor;
    runicAltarMat.uniforms.uIntensity.value = THREE.MathUtils.lerp(
        runicAltarMat.uniforms.uIntensity.value,
        desiredAltarInt,
        0.06
    );

    if (pulseProgress < 1) {
        pulseProgress = Math.min(pulseProgress + delta * 0.9, 1);
        const ease = 1 - Math.pow(1 - pulseProgress, 3);
        const s = 1.0 + ease * 8.5;
        pulseRing.scale.set(s, s, 1);
        pulseRingMat.opacity = (1 - pulseProgress) * 0.45;
    } else {
        pulseRingMat.opacity = 0;
    }

    // World-Space Obsidian Light Wave across wet volcanic ridges
    if (floorWaveProgress < 1) {
        floorWaveProgress = Math.min(floorWaveProgress + delta * 0.72, 1);
        const wEase = 1 - Math.pow(1 - floorWaveProgress, 2.4);
        floorWaveUniforms.uWaveRadius.value = 0.35 + wEase * 15.5;
        floorWaveUniforms.uWaveAlpha.value = Math.sin(floorWaveProgress * Math.PI) * (1.0 - floorWaveProgress * 0.55) * 0.95;
    } else {
        floorWaveUniforms.uWaveAlpha.value = 0.0;
    }

    // Foreground Lens Bokeh Dust Update
    fgBokehMat.uniforms.uTime.value = time;
    fgBokehMat.uniforms.uParallax.value.copy(mouseSmooth);
    fgBokehMat.uniforms.uOpacityScale.value = THREE.MathUtils.lerp(
        fgBokehMat.uniforms.uOpacityScale.value,
        (isPanelOpen ? 0.32 : 1.0) * coldOpenLightFactor,
        0.05
    );

    pointerLight.position.x += (mouseSmooth.x * 5.5 - pointerLight.position.x) * 0.1;
    pointerLight.position.y += (mouseSmooth.y * 5.5 - pointerLight.position.y) * 0.1;
    pointerLight.position.z = -1.5;

    particleMat.uniforms.uTime.value = time;
    const mistDim = isPanelOpen ? 0.42 : 1.0;
    for (let i = 0; i < mistLayers.length; i++) {
        const m = mistLayers[i];
        m.position.x = m.userData.baseX + Math.sin(time * m.userData.speed) * 1.3;
        m.material.opacity = THREE.MathUtils.lerp(m.material.opacity, m.userData.baseOp * mistDim, 0.05);
    }

    // Orbiting abyss lights + shader uniform sync
    bgLightCyan.position.x = Math.sin(time * 0.15) * 26;
    bgLightCyan.position.z = -15 + Math.cos(time * 0.15) * 15;
    bgLightRed.position.x = Math.cos(time * 0.12) * 26;
    bgLightRed.position.z = -15 + Math.sin(time * 0.12) * 15;
    kintsugiUniforms.uCyanPos.value.copy(bgLightCyan.position);
    kintsugiUniforms.uRedPos.value.copy(bgLightRed.position);

    // Colossal distant orbital sanctuary arches
    const archSpinBoost = isTransitioningToScene ? 1.0 + (time - transitionStartTime) * 7.5 : 1.0;
    outerSanctuaryRing.rotation.z += delta * 0.022 * archSpinBoost;
    innerSanctuaryRing.rotation.z -= delta * 0.034 * archSpinBoost;
    blueArcMat.opacity = 0.28 + Math.sin(time * 1.4) * 0.08;
    redArcMat.opacity = 0.26 + Math.cos(time * 1.25) * 0.08;

    // 3D CURSOR MAGNETIC / GRAVITATIONAL FIELD & INSTANCED MEGALITH SOLVER
    const fieldActive = hasPointerMoved && !isTransitioningToScene;
    if (fieldActive) {
        raycaster.setFromCamera(mouseSmooth, camera);
    }

    const warpFactor = isTransitioningToScene ? Math.pow(Math.max(0, time - transitionStartTime), 2) * 13.5 : 0;
    const extraWarpSpin = isTransitioningToScene ? delta * 1.9 : 0;
    const springDamp = Math.exp(-delta * 4.4);
    const energyCool = Math.exp(-delta * 1.55);
    let frameFieldExcitation = 0;

    for (let i = 0; i < monolithStates.length; i++) {
        const st = monolithStates[i];

        // Natural zero-G float + optional satellite orbit around parent monolith
        let restX = st.baseX + st.dirX * warpFactor;
        let restY = st.baseY + Math.sin(time * st.bobSpeed + st.bobPhase) * st.bobAmp;
        let restZ = st.baseZ + st.dirZ * warpFactor;

        if (st.orbitRadius > 0) {
            const ang = st.orbitPhase + time * st.orbitSpeed;
            restX += Math.cos(ang) * st.orbitRadius;
            restZ += Math.sin(ang) * st.orbitRadius;
        }

        if (fieldActive) {
            _monolithPt.set(restX + st.ox, restY + st.oy, restZ + st.oz);
            raycaster.ray.closestPointToPoint(_monolithPt, _closestRayPt);
            const camDepth = _closestRayPt.distanceTo(camera.position);

            if (camDepth > 4.0 && camDepth < 58.0) {
                const fieldRadius = 2.8 + camDepth * 0.115;
                const distSq = _monolithPt.distanceToSquared(_closestRayPt);

                if (distSq < fieldRadius * fieldRadius) {
                    const dist = Math.sqrt(distSq);
                    const falloff = 1.0 - dist / fieldRadius;
                    const influence = falloff * falloff;

                    _pushVec.subVectors(_monolithPt, _closestRayPt);
                    if (dist > 0.001) {
                        _pushVec.multiplyScalar(1.0 / dist);
                    } else {
                        _pushVec.set(st.dirX, 0.25, st.dirZ).normalize();
                    }

                    const impulse = (2.6 + pointerSpeed * 4.8) * influence * (delta / st.mass);
                    st.vx += _pushVec.x * impulse;
                    st.vy += _pushVec.y * impulse * 0.72;
                    st.vz += _pushVec.z * impulse;
                    st.spinVel = Math.min(1.6, st.spinVel + influence * (0.45 + pointerSpeed * 0.95) * delta * 3.2);

                    const targetEnergy = Math.min(1.35, influence * (0.92 + pointerSpeed * 0.65));
                    if (targetEnergy > st.energy) {
                        st.energy += (targetEnergy - st.energy) * Math.min(1.0, delta * 9.5);
                    }
                    frameFieldExcitation += influence * (0.35 + pointerSpeed * 0.85);
                }
            }
        }

        // Damped harmonic spring back to sanctuary rest coordinates
        st.vx = (st.vx - st.ox * 5.2 * delta) * springDamp;
        st.vy = (st.vy - st.oy * 5.2 * delta) * springDamp;
        st.vz = (st.vz - st.oz * 5.2 * delta) * springDamp;

        st.ox = THREE.MathUtils.clamp(st.ox + st.vx * delta * 3.4, -1.85, 1.85);
        st.oy = THREE.MathUtils.clamp(st.oy + st.vy * delta * 3.4, -1.45, 1.45);
        st.oz = THREE.MathUtils.clamp(st.oz + st.vz * delta * 3.4, -1.85, 1.85);

        st.spinVel *= Math.exp(-delta * 2.1);
        st.energy *= energyCool;

        st.rx += (st.rotSpdX + st.spinVel * 0.8) * delta + extraWarpSpin;
        st.ry += (st.rotSpdY + st.spinVel * 1.1) * delta + extraWarpSpin;
        st.rz += (st.rotSpdZ + st.spinVel * 0.5) * delta;

        _dummyObj.position.set(restX + st.ox, restY + st.oy, restZ + st.oz);
        _dummyObj.rotation.set(st.rx, st.ry, st.rz);
        _dummyObj.scale.set(st.sx, st.sy, st.sz);
        _dummyObj.updateMatrix();

        const batch = monolithBatches[st.batchIdx];
        batch.mesh.setMatrixAt(st.localIdx, _dummyObj.matrix);
        batch.energyArr[st.localIdx] = st.energy;
    }

    for (let b = 0; b < monolithBatches.length; b++) {
        monolithBatches[b].mesh.instanceMatrix.needsUpdate = true;
        monolithBatches[b].energyAttr.needsUpdate = true;
    }

    // Smoothly drive spatial Web Audio abyss resonance from magnetic disturbance + orbit motion
    const orbitExcitation = isUserDragging ? 0.32 : 0.0;
    const rawExcitation = Math.min(1.0, frameFieldExcitation * 0.16 + orbitExcitation);
    smoothedResonance += (rawExcitation - smoothedResonance) * Math.min(1.0, delta * 4.5);
    updateAbyssResonance(smoothedResonance);

    controls.update();
    composer.render();
}
animate();

// ============================================================
// 11. QUICK ACTIONS & INPUT HANDLERS
// ============================================================
const toggleSoundBtn = document.getElementById('toggle-sound');
if (toggleSoundBtn) {
    toggleSoundBtn.addEventListener('mousedown', (e) => e.stopPropagation());
    toggleSoundBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        isMuted = !isMuted;
        const bgMusic = document.getElementById('bg-music');

        if (bgMusic) bgMusic.muted = isMuted;
        if (audioCtx) {
            if (isMuted && audioCtx.state === 'running') audioCtx.suspend();
            else if (!isMuted && audioCtx.state === 'suspended') audioCtx.resume();
        }

        const waves = document.getElementById('sound-waves');
        const muteLine = document.getElementById('sound-mute-line');
        if (waves) waves.style.display = isMuted ? 'none' : 'block';
        if (muteLine) muteLine.style.display = isMuted ? 'block' : 'none';
    });
}

const toggleMenuBtn = document.getElementById('toggle-menu');
if (toggleMenuBtn) {
    toggleMenuBtn.addEventListener('mousedown', (e) => e.stopPropagation());
    toggleMenuBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (isPanelOpen) closeCurrentPanel();
        isMenuHidden = !isMenuHidden;
        const hiddenLine = document.getElementById('menu-hidden-line');

        if (isMenuHidden) {
            menuContainer.classList.remove('visible');
            if (hiddenLine) hiddenLine.style.display = 'block';
            targetCameraOffsetX = 0.0;
        } else {
            menuContainer.classList.add('visible');
            if (hiddenLine) hiddenLine.style.display = 'none';
            targetCameraOffsetX = menuOffsetX();
        }
    });
}

const onKeyDown = (e) => {
    if (!isMenuActive) {
        startMenuSequence();
        return;
    }
    if (isTransitioningToScene) return;

    if (e.key === 'Escape' || (isPanelOpen && (e.key === 'Enter' || e.key === 'Backspace'))) {
        closeCurrentPanel();
        return;
    }

    if (!isPanelOpen && !isMenuHidden) {
        if (e.key === 'ArrowUp' || e.key.toLowerCase() === 'w') {
            currentIndex = (currentIndex > 0) ? currentIndex - 1 : menuItems.length - 1;
            playHoverSound();
            selectItem(currentIndex);
        } else if (e.key === 'ArrowDown' || e.key.toLowerCase() === 's') {
            currentIndex = (currentIndex < menuItems.length - 1) ? currentIndex + 1 : 0;
            playHoverSound();
            selectItem(currentIndex);
        } else if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            executeCurrentAction();
        }
    }
};
window.addEventListener('keydown', onKeyDown);

let suppressNextPointerUp = false;

// Touch has no hover: when a finger lifts, ease parallax back to centre and drop the cursor field
function releaseTouchPointer(e) {
    if (e.pointerType !== 'mouse') {
        mouse.set(0, 0);
        hasPointerMoved = false;
    }
}

const onPointerDown = (e) => {
    pointerDownX = e.clientX;
    pointerDownY = e.clientY;
    if (!isMenuActive) {
        // Browsers only unlock audio on mouse pointerdown; touch/pen must wait for pointerup
        if (e.pointerType === 'mouse') {
            startMenuSequence();
            suppressNextPointerUp = true;
        }
        return;
    }
    if (isPanelOpen) {
        if (e.target.closest('a') || e.target.closest('button') || e.target.closest('#quick-actions')) {
            return;
        }
        closeCurrentPanel();
        suppressNextPointerUp = true;
    }
};
window.addEventListener('pointerdown', onPointerDown);

const onPointerUp = (e) => {
    if (suppressNextPointerUp) {
        suppressNextPointerUp = false;
        releaseTouchPointer(e);
        return;
    }
    if (!isMenuActive) {
        if (!e.target.closest('#quick-actions')) startMenuSequence();
        releaseTouchPointer(e);
        return;
    }
    if (isPanelOpen || isTransitioningToScene
        || e.target.closest('.menu-item') || e.target.closest('#quick-actions')
        // Distinguish a clean tap/click (< 6px travel) from an OrbitControls camera drag
        || Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY) > 6) {
        releaseTouchPointer(e);
        return;
    }

    _clickNdc.set(
        (e.clientX / window.innerWidth) * 2 - 1,
        -(e.clientY / window.innerHeight) * 2 + 1
    );
    raycaster.setFromCamera(_clickNdc, camera);
    // Fingers are less precise than a cursor: widen the sword hit radius on touch
    const swordHitRadiusSq = e.pointerType === 'mouse' ? 0.24 : 0.36;
    const hitSword = raycaster.ray.distanceSqToPoint(_swordWorldCenter) < swordHitRadiusSq;

    if (hitSword) {
        playSwordResonanceChime(true);
        triggerSwordSparkBurst();
        triggerFloorPulse(0x00D8FF, -0.76, 0.35);
        swordHoverBoost = 1.65;
        lastSwordChimeTime = clock.getElapsedTime();
    } else if (raycaster.ray.intersectPlane(_groundPlane, _groundHitPt)) {
        const hitR = Math.hypot(_groundHitPt.x, _groundHitPt.z);
        if (hitR > 1.35 && hitR < 16.5) {
            const waveHex = _groundHitPt.x > 0.6 ? 0xFF2600 : 0x00C8FF;
            triggerFloorPulse(waveHex, _groundHitPt.x, _groundHitPt.z);
        }
    }
    releaseTouchPointer(e);
};
window.addEventListener('pointerup', onPointerUp);

// Back/forward cache: if the user returns from scene.html, reload instead of showing the faded-out exit frame
const onPageShow = (e) => {
    if (e.persisted) window.location.reload();
};
window.addEventListener('pageshow', onPageShow);

menuItems.forEach((item, index) => {
    item.addEventListener('mouseenter', () => {
        if (isMenuActive && !isPanelOpen && currentIndex !== index) {
            playHoverSound();
            currentIndex = index;
            selectItem(currentIndex);
        }
    });
    item.addEventListener('click', (e) => {
        e.stopPropagation();
        if (isMenuActive && !isPanelOpen) {
            currentIndex = index;
            selectItem(currentIndex);
            executeCurrentAction();
        }
    });
});

window.__AAA_LANDING_CLEANUP__ = () => {
    cancelAnimationFrame(animFrameId);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('resize', onWindowResize);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pageshow', onPageShow);
    try { controls.dispose(); } catch (_) {}
    try { renderer.dispose(); } catch (_) {}
};
})();
