// Singleton AudioContext state
let audioCtx: AudioContext | null = null;
let lastPlayedAt = 0;
const THROTTLE_MS = 1500;

export function unlockAudio(): void {
    try {
        const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
        if (!AudioCtxClass) return;

        if (!audioCtx) {
            audioCtx = new AudioCtxClass();
        }

        if (audioCtx && audioCtx.state === 'suspended') {
            audioCtx.resume().catch(() => {});
        }
    } catch (e) {
        // Ignorar errores de autoplay/audio
    }
}

export function playAlertSound(kind: 'ticket' | 'security' = 'ticket'): void {
    const now = Date.now();
    if (now - lastPlayedAt < THROTTLE_MS) {
        return;
    }
    lastPlayedAt = now;

    try {
        const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
        if (!AudioCtxClass) return;

        if (!audioCtx) {
            audioCtx = new AudioCtxClass();
        }

        const ctx: AudioContext = audioCtx;
        if (ctx.state === 'suspended') {
            ctx.resume().catch(() => {});
        }

        const currentTime = ctx.currentTime;

        if (kind === 'security') {
            // Three longer square/triangle beeps (~1400 Hz, ~220 ms each, 100 ms gap, gain ~0.2)
            const freq = 1400;
            const duration = 0.22;
            const gap = 0.1;
            const gainVal = 0.2;

            for (let i = 0; i < 3; i++) {
                const startTime = currentTime + i * (duration + gap);
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();

                osc.type = 'square';
                osc.frequency.setValueAtTime(freq, startTime);

                gain.gain.setValueAtTime(0, startTime);
                gain.gain.linearRampToValueAtTime(gainVal, startTime + 0.02);
                gain.gain.setValueAtTime(gainVal, startTime + duration - 0.02);
                gain.gain.linearRampToValueAtTime(0, startTime + duration);

                osc.connect(gain);
                gain.connect(ctx.destination);

                osc.start(startTime);
                osc.stop(startTime + duration);
            }
        } else {
            // Two short soft sine beeps (~880 Hz then ~1175 Hz, ~120 ms each, 80 ms gap, gain ~0.15)
            const freqs = [880, 1175];
            const duration = 0.12;
            const gap = 0.08;
            const gainVal = 0.15;

            freqs.forEach((freq, i) => {
                const startTime = currentTime + i * (duration + gap);
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();

                osc.type = 'sine';
                osc.frequency.setValueAtTime(freq, startTime);

                gain.gain.setValueAtTime(0, startTime);
                gain.gain.linearRampToValueAtTime(gainVal, startTime + 0.015);
                gain.gain.setValueAtTime(gainVal, startTime + duration - 0.015);
                gain.gain.linearRampToValueAtTime(0, startTime + duration);

                osc.connect(gain);
                gain.connect(ctx.destination);

                osc.start(startTime);
                osc.stop(startTime + duration);
            });
        }
    } catch (e) {
        // Fallback catch to never throw
    }
}
