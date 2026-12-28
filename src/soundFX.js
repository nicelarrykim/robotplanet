/**
 * Lightweight Web Audio API synthesizer for combat sound effects.
 * Zero external audio assets required; safe fallback when AudioContext is unavailable.
 */
export function createSoundFX() {
    let ctx = null;
    let noiseBuffer = null;

    function ensureContext() {
        if (typeof window === 'undefined') return null;
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;

        if (!ctx) {
            ctx = new AudioCtx();
            // Pre-build a 0.12s white-noise buffer once for zero per-shot allocation
            const len = Math.floor(ctx.sampleRate * 0.12);
            noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
            const data = noiseBuffer.getChannelData(0);
            for (let i = 0; i < len; i++) {
                data[i] = Math.random() * 2 - 1;
            }
        }
        if (ctx.state === 'suspended') {
            ctx.resume().catch(() => {});
        }
        return ctx;
    }

    function playGunshot(isEnemy = false) {
        const audio = ensureContext();
        if (!audio) return;

        const now = audio.currentTime;
        const masterGain = isEnemy ? 0.09 : 0.18;

        // 1) Filtered noise burst for crisp muzzle snap
        const noise = audio.createBufferSource();
        noise.buffer = noiseBuffer;
        const filter = audio.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(isEnemy ? 1700 : 2300, now);
        filter.frequency.exponentialRampToValueAtTime(420, now + 0.065);
        filter.Q.value = 1.2;

        const nGain = audio.createGain();
        nGain.gain.setValueAtTime(masterGain, now);
        nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);

        noise.connect(filter);
        filter.connect(nGain);
        nGain.connect(audio.destination);
        noise.start(now);
        noise.stop(now + 0.08);

        // 2) Short pitch-drop oscillator for arcade blaster punch
        const osc = audio.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(isEnemy ? 290 : 380, now);
        osc.frequency.exponentialRampToValueAtTime(95, now + 0.07);

        const oGain = audio.createGain();
        oGain.gain.setValueAtTime(masterGain * 0.85, now);
        oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);

        osc.connect(oGain);
        oGain.connect(audio.destination);
        osc.start(now);
        osc.stop(now + 0.08);
    }

    /**
     * Two-tone metallic warning chime played when the last bullet empties the clip.
     */
    function playReloadNeeded() {
        const audio = ensureContext();
        if (!audio) return;

        const now = audio.currentTime;
        const tones = [
            { start: 0.07, freq: 760, dur: 0.06 },
            { start: 0.145, freq: 520, dur: 0.09 }
        ];

        for (const t of tones) {
            const osc = audio.createOscillator();
            osc.type = 'square';
            osc.frequency.setValueAtTime(t.freq, now + t.start);

            const gain = audio.createGain();
            gain.gain.setValueAtTime(0.085, now + t.start);
            gain.gain.exponentialRampToValueAtTime(0.001, now + t.start + t.dur);

            osc.connect(gain);
            gain.connect(audio.destination);
            osc.start(now + t.start);
            osc.stop(now + t.start + t.dur + 0.01);
        }
    }

    /**
     * Dry trigger click played when pulling the trigger with 0 ammo left.
     */
    function playEmptyClick() {
        const audio = ensureContext();
        if (!audio) return;

        const now = audio.currentTime;
        const osc = audio.createOscillator();
        osc.type = 'square';
        osc.frequency.setValueAtTime(1050, now);
        osc.frequency.exponentialRampToValueAtTime(340, now + 0.04);

        const gain = audio.createGain();
        gain.gain.setValueAtTime(0.11, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

        osc.connect(gain);
        gain.connect(audio.destination);
        osc.start(now);
        osc.stop(now + 0.05);
    }

    /**
     * Mechanical slide sound when right-click reload starts.
     */
    function playReloadStart() {
        const audio = ensureContext();
        if (!audio) return;

        const now = audio.currentTime;
        const osc = audio.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(240, now);
        osc.frequency.exponentialRampToValueAtTime(520, now + 0.11);

        const gain = audio.createGain();
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

        osc.connect(gain);
        gain.connect(audio.destination);
        osc.start(now);
        osc.stop(now + 0.13);
    }

    /**
     * Soft chime when an energy heart appears on the stage.
     */
    function playHeartSpawn() {
        const audio = ensureContext();
        if (!audio) return;

        const now = audio.currentTime;
        const notes = [
            { start: 0, freq: 660, dur: 0.08 },
            { start: 0.08, freq: 880, dur: 0.12 }
        ];
        for (const n of notes) {
            const osc = audio.createOscillator();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(n.freq, now + n.start);

            const gain = audio.createGain();
            gain.gain.setValueAtTime(0.08, now + n.start);
            gain.gain.exponentialRampToValueAtTime(0.001, now + n.start + n.dur);

            osc.connect(gain);
            gain.connect(audio.destination);
            osc.start(now + n.start);
            osc.stop(now + n.start + n.dur + 0.01);
        }
    }

    /**
     * Ascending heal arpeggio when a unit picks up an energy heart.
     */
    function playHeartPickup(isEnemy = false) {
        const audio = ensureContext();
        if (!audio) return;

        const now = audio.currentTime;
        const freqs = isEnemy ? [440, 554] : [523, 659, 880];
        const vol = isEnemy ? 0.06 : 0.11;
        for (let i = 0; i < freqs.length; i++) {
            const start = i * 0.055;
            const osc = audio.createOscillator();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(freqs[i], now + start);

            const gain = audio.createGain();
            gain.gain.setValueAtTime(vol, now + start);
            gain.gain.exponentialRampToValueAtTime(0.001, now + start + 0.12);

            osc.connect(gain);
            gain.connect(audio.destination);
            osc.start(now + start);
            osc.stop(now + start + 0.13);
        }
    }

    return {
        unlock: ensureContext,
        playGunshot,
        playReloadNeeded,
        playEmptyClick,
        playReloadStart,
        playHeartSpawn,
        playHeartPickup
    };
}
