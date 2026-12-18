const MUSIC_FADE_DURATION_MS = 450;
const MUSIC_PAUSE_ANTICIPATION_SEC = 0.6;
const DEFAULT_MUSIC_VOLUME = 0.25;

let musicAudioElement = null;
let musicTrackIndex = 0;
let musicVolume = DEFAULT_MUSIC_VOLUME;
let musicMuted = false;
let musicFadeRafId = null;
let musicInitialized = false;
let suppressNextMusicFadeIn = false;
let hasUserGestureAfterLoad = false;

function clamp01(val, fallback = DEFAULT_MUSIC_VOLUME) {
    const n = Number(val);
    if (isNaN(n) || !isFinite(n)) return fallback;
    return Math.max(0, Math.min(1, n));
}

function getAvailableMusicTracks() {
    if (typeof MUSIC_TRACKS === 'undefined' || !Array.isArray(MUSIC_TRACKS)) {
        return [];
    }
    return MUSIC_TRACKS.map(t => String(t || '').trim()).filter(Boolean);
}

function loadMusicPreferences() {
    let vol = DEFAULT_MUSIC_VOLUME;
    let muted = false;
    try {
        if (typeof STORAGE_MUSIC_VOLUME_KEY !== 'undefined') {
            const rawVol = localStorage.getItem(STORAGE_MUSIC_VOLUME_KEY);
            if (rawVol !== null && rawVol !== '') {
                vol = clamp01(rawVol, DEFAULT_MUSIC_VOLUME);
            }
        }
        if (typeof STORAGE_MUSIC_MUTED_KEY !== 'undefined') {
            const rawMuted = localStorage.getItem(STORAGE_MUSIC_MUTED_KEY);
            if (rawMuted !== null) {
                muted = (rawMuted === 'true' || rawMuted === '1');
            }
        }
    } catch (e) {}
    musicVolume = vol;
    musicMuted = muted;
}

function saveMusicPreferences() {
    try {
        if (typeof STORAGE_MUSIC_VOLUME_KEY !== 'undefined') {
            localStorage.setItem(STORAGE_MUSIC_VOLUME_KEY, String(musicVolume));
        }
        if (typeof STORAGE_MUSIC_MUTED_KEY !== 'undefined') {
            localStorage.setItem(STORAGE_MUSIC_MUTED_KEY, musicMuted ? 'true' : 'false');
        }
    } catch (e) {}
}

function getEffectiveMusicTargetVolume() {
    if (!isMaster || musicMuted) return 0;
    return clamp01(musicVolume, DEFAULT_MUSIC_VOLUME);
}

function syncMusicControlUI() {
    const controlBox = document.getElementById('master-music-control');
    const btnToggle = document.getElementById('btn-music-toggle');
    const slider = document.getElementById('music-volume-slider');
    const label = document.getElementById('music-volume-label');

    if (controlBox) {
        controlBox.classList.toggle('hidden', !isMaster);
    }

    const pct = Math.round(clamp01(musicVolume, DEFAULT_MUSIC_VOLUME) * 100);
    if (slider && String(slider.value) !== String(pct)) {
        slider.value = String(pct);
    }
    if (label) {
        label.innerText = musicMuted ? 'OFF' : `${pct}%`;
    }
    if (btnToggle) {
        btnToggle.innerText = musicMuted ? '🎵🔇' : (pct > 0 ? '🎵🔊' : '🎵🔈');
        btnToggle.classList.toggle('is-muted', !!musicMuted || pct === 0);
        btnToggle.title = musicMuted
            ? 'Activer la musique de fond (Directeur)'
            : 'Couper la musique de fond (Directeur)';
    }
}

function cancelMusicFade() {
    if (musicFadeRafId !== null) {
        cancelAnimationFrame(musicFadeRafId);
        musicFadeRafId = null;
    }
}

function ensureMusicAudioElement(trackIdx = null) {
    const validTracks = getAvailableMusicTracks();
    if (validTracks.length === 0) return null;

    if (typeof trackIdx === 'number' && !isNaN(trackIdx)) {
        musicTrackIndex = ((trackIdx % validTracks.length) + validTracks.length) % validTracks.length;
    } else {
        musicTrackIndex = ((musicTrackIndex % validTracks.length) + validTracks.length) % validTracks.length;
    }

    const targetSrc = encodeURI(validTracks[musicTrackIndex]);

    if (!musicAudioElement) {
        musicAudioElement = new Audio();
        musicAudioElement.preload = 'auto';
        musicAudioElement.loop = false;
        musicAudioElement.volume = 0;

        musicAudioElement.addEventListener('ended', () => {
            const currentList = getAvailableMusicTracks();
            if (currentList.length === 0) return;
            musicTrackIndex = (musicTrackIndex + 1) % currentList.length;
            if (!musicAudioElement) return;
            musicAudioElement.src = encodeURI(currentList[musicTrackIndex]);
            musicAudioElement.setAttribute('data-track-src', encodeURI(currentList[musicTrackIndex]));
            musicAudioElement.currentTime = 0;
            if (shouldBackgroundMusicBeActive() && !isApproachingEndOfPauseLevel()) {
                const targetVol = getEffectiveMusicTargetVolume();
                musicAudioElement.volume = Math.min(targetVol, 0.02);
                const p = musicAudioElement.play();
                if (p && typeof p.catch === 'function') p.catch(() => {});
                fadeMusicVolumeTo(targetVol, MUSIC_FADE_DURATION_MS);
            }
        });

        musicAudioElement.addEventListener('error', () => {
            const currentList = getAvailableMusicTracks();
            if (currentList.length > 1) {
                musicTrackIndex = (musicTrackIndex + 1) % currentList.length;
            }
        });
    }

    const currentDecoded = musicAudioElement.getAttribute('data-track-src') || '';
    if (currentDecoded !== targetSrc) {
        musicAudioElement.src = targetSrc;
        musicAudioElement.setAttribute('data-track-src', targetSrc);
        musicAudioElement.currentTime = 0;
    }

    return musicAudioElement;
}

function fadeMusicVolumeTo(targetVol, durationMs = MUSIC_FADE_DURATION_MS, onComplete = null) {
    cancelMusicFade();
    const audio = ensureMusicAudioElement();
    if (!audio) {
        if (typeof onComplete === 'function') onComplete();
        return;
    }

    const clampedTarget = clamp01(targetVol, 0);
    const startVol = clamp01(audio.volume, 0);

    if (durationMs <= 0 || Math.abs(clampedTarget - startVol) < 0.005) {
        audio.volume = clampedTarget;
        if (clampedTarget <= 0.0001) {
            audio.pause();
        }
        if (typeof onComplete === 'function') onComplete();
        return;
    }

    const startTime = performance.now();
    const step = (now) => {
        if (!musicAudioElement) {
            musicFadeRafId = null;
            if (typeof onComplete === 'function') onComplete();
            return;
        }
        const elapsed = now - startTime;
        const progress = Math.min(1, elapsed / durationMs);
        const eased = progress < 0.5
            ? 2 * progress * progress
            : 1 - Math.pow(-2 * progress + 2, 2) / 2;

        const nextVol = clamp01(startVol + (clampedTarget - startVol) * eased, clampedTarget);
        musicAudioElement.volume = nextVol;

        if (progress < 1) {
            musicFadeRafId = requestAnimationFrame(step);
        } else {
            musicFadeRafId = null;
            musicAudioElement.volume = clampedTarget;
            if (clampedTarget <= 0.0001) {
                musicAudioElement.pause();
            }
            if (typeof onComplete === 'function') onComplete();
        }
    };

    musicFadeRafId = requestAnimationFrame(step);
}

function isPauseLevelActive(overrideIsPause = null) {
    if (typeof overrideIsPause === 'boolean') return overrideIsPause;
    if (typeof isLevelPausedInStructure === 'function' && typeof niveauActuel !== 'undefined') {
        return !!isLevelPausedInStructure(niveauActuel);
    }
    if (typeof getStructuresMapForActiveTournoi === 'function' && typeof niveauActuel !== 'undefined') {
        const structs = getStructuresMapForActiveTournoi();
        const st = structs ? structs[niveauActuel] : null;
        return !!(st && st.isPause);
    }
    return false;
}

function getLiveRemainingSecondsPrecise() {
    if (typeof chronoIsRunning !== 'undefined' && chronoIsRunning && typeof chronoEndTime !== 'undefined' && chronoEndTime) {
        return Math.max(0, (Number(chronoEndTime) - Date.now()) / 1000);
    }
    return Math.max(0, Number(typeof secondesRestantes !== 'undefined' ? secondesRestantes : 0) || 0);
}

function isApproachingEndOfPauseLevel(overrideIsPause = null, remainingSecOverride = null) {
    const running = (typeof chronoIsRunning !== 'undefined') ? !!chronoIsRunning : false;
    if (!running || !isPauseLevelActive(overrideIsPause)) return false;
    const remSec = (typeof remainingSecOverride === 'number' && !isNaN(remainingSecOverride))
        ? Math.max(0, remainingSecOverride)
        : getLiveRemainingSecondsPrecise();
    return remSec > 0 && remSec <= MUSIC_PAUSE_ANTICIPATION_SEC;
}

function anticipationFadePauseMusicIfNeeded(remainingSec = null) {
    if (isApproachingEndOfPauseLevel(true, remainingSec) && musicAudioElement && !musicAudioElement.paused) {
        fadeMusicVolumeTo(0, 350);
    }
}

function shouldBackgroundMusicBeActive(options = {}) {
    if (!isMaster) return false;
    if (typeof hasValidSession12h === 'function' && !hasValidSession12h()) return false;
    if (musicMuted || clamp01(musicVolume, 0) <= 0) return false;
    if (suppressNextMusicFadeIn) return false;

    const running = (typeof options.isChronoRunning === 'boolean')
        ? options.isChronoRunning
        : (typeof chronoIsRunning !== 'undefined' ? !!chronoIsRunning : false);
    const pauseActive = isPauseLevelActive(options.isPauseLevel);

    if (pauseActive && isApproachingEndOfPauseLevel(pauseActive)) {
        return false;
    }

    // Règle de base : actif si le chrono ne tourne pas OU pendant un niveau de pause
    return (!running) || pauseActive;
}

function updateMusicPlaybackState(options = {}) {
    const { immediateFadeOut = false, fadeDuration = MUSIC_FADE_DURATION_MS } = options;
    if (!musicInitialized) {
        initMusicController();
    }
    syncMusicControlUI();

    const wantMusic = shouldBackgroundMusicBeActive(options);
    const audio = ensureMusicAudioElement();

    if (!wantMusic) {
        if (musicAudioElement && !musicAudioElement.paused) {
            if (immediateFadeOut || fadeDuration <= 0) {
                cancelMusicFade();
                musicAudioElement.volume = 0;
                musicAudioElement.pause();
            } else {
                fadeMusicVolumeTo(0, fadeDuration);
            }
        } else if (musicAudioElement) {
            cancelMusicFade();
            musicAudioElement.volume = 0;
        }
        return;
    }

    if (!audio) return;

    const targetVol = getEffectiveMusicTargetVolume();
    if (audio.paused) {
        audio.volume = 0;
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(() => {});
        }
    }
    fadeMusicVolumeTo(targetVol, fadeDuration);
}

function stopBackgroundMusicImmediately(resetPosition = false) {
    cancelMusicFade();
    if (musicAudioElement) {
        try {
            musicAudioElement.pause();
            musicAudioElement.volume = 0;
            if (resetPosition) {
                musicAudioElement.currentTime = 0;
            }
        } catch (e) {}
    }
}

function setMusicSuppressedForBip(suppressed) {
    suppressNextMusicFadeIn = !!suppressed;
}

function runBeforeBipWithMusicDuck(onReadyToPlayBip, fadeMs = 140) {
    suppressNextMusicFadeIn = true;
    const playBipSafe = () => {
        if (typeof onReadyToPlayBip === 'function') {
            onReadyToPlayBip();
        }
    };

    if (musicAudioElement && !musicAudioElement.paused && musicAudioElement.volume > 0.01) {
        fadeMusicVolumeTo(0, fadeMs, () => {
            if (musicAudioElement) {
                musicAudioElement.pause();
                musicAudioElement.volume = 0;
            }
            playBipSafe();
        });
    } else {
        stopBackgroundMusicImmediately(false);
        playBipSafe();
    }
}

function toggleMusicMute() {
    if (!isMaster) return;
    if (!musicInitialized) initMusicController();

    if (!musicMuted && clamp01(musicVolume, 0) === 0) {
        musicVolume = DEFAULT_MUSIC_VOLUME;
    }
    musicMuted = !musicMuted;
    saveMusicPreferences();
    syncMusicControlUI();
    updateMusicPlaybackState({ immediateFadeOut: musicMuted });
}

function setMusicVolumeFromSlider(sliderValue) {
    if (!isMaster) return;
    if (!musicInitialized) initMusicController();

    const pct = Math.max(0, Math.min(100, parseInt(sliderValue, 10) || 0));
    musicVolume = pct / 100;
    if (pct > 0 && musicMuted) {
        musicMuted = false;
    } else if (pct === 0) {
        musicMuted = true;
    }
    saveMusicPreferences();
    syncMusicControlUI();

    if (shouldBackgroundMusicBeActive()) {
        cancelMusicFade();
        const audio = ensureMusicAudioElement();
        if (audio) {
            audio.volume = getEffectiveMusicTargetVolume();
            if (audio.paused) {
                const p = audio.play();
                if (p && typeof p.catch === 'function') p.catch(() => {});
            }
        }
    }
}

function initMusicController() {
    if (typeof document !== 'undefined' && !document.body.dataset.musicUnlockBound) {
        document.body.dataset.musicUnlockBound = '1';
        const unlockMusicOnGesture = () => {
            hasUserGestureAfterLoad = true;
            if (isMaster && shouldBackgroundMusicBeActive()) {
                updateMusicPlaybackState({ fadeDuration: MUSIC_FADE_DURATION_MS });
            }
        };
        document.addEventListener('pointerdown', unlockMusicOnGesture, { passive: true, capture: true });
        document.addEventListener('keydown', unlockMusicOnGesture, { passive: true, capture: true });
    }

    if (musicInitialized) {
        syncMusicControlUI();
        return;
    }
    loadMusicPreferences();
    ensureMusicAudioElement(0);
    musicInitialized = true;
    syncMusicControlUI();
}
