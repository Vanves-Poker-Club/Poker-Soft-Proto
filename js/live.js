const ELIMINATION_SOUNDS = [
    'assets/sonic spring.mp3',
    'assets/sonido - resorte.mp3',
    'assets/Spring.mp3'
];
const TABLE_ALERT_SOUND = 'assets/alert.mp3';
const MUSIC_FADE_DURATION_MS = 450;
const MUSIC_PAUSE_ANTICIPATION_SEC = 0.6;
const DEFAULT_MUSIC_VOLUME = 0.25;

let eliminationSoundIndex = 0;
let lastSeenEliminationAt = 0;
let lastSeenTableAlertAt = 0;
let isAppBootstrapped = false;


let pendingEliminationContext = null;
let isLoadingEliminationContext = false;
let selectedPlayerForElimination = null;
let eliminationContextRequestId = 0;

// État de la musique de fond (Directeur uniquement)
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
    const tracks = (typeof MUSIC_TRACKS !== 'undefined' && Array.isArray(MUSIC_TRACKS)) ? MUSIC_TRACKS : [];
    const validTracks = tracks.map(t => String(t || '').trim()).filter(Boolean);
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
            const currentList = (typeof MUSIC_TRACKS !== 'undefined' && Array.isArray(MUSIC_TRACKS))
                ? MUSIC_TRACKS.map(t => String(t || '').trim()).filter(Boolean)
                : [];
            if (currentList.length === 0) return;
            musicTrackIndex = (musicTrackIndex + 1) % currentList.length;
            if (!musicAudioElement) return;
            musicAudioElement.src = encodeURI(currentList[musicTrackIndex]);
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
            const currentList = (typeof MUSIC_TRACKS !== 'undefined' && Array.isArray(MUSIC_TRACKS))
                ? MUSIC_TRACKS.map(t => String(t || '').trim()).filter(Boolean)
                : [];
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
        // Courbe quadratique douce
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

function getCurrentLevelStruct() {
    if (typeof getStructuresMapForActiveTournoi !== 'function') return null;
    const structs = getStructuresMapForActiveTournoi();
    return (structs && structs[niveauActuel]) ? structs[niveauActuel] : null;
}

function isCurrentLevelPause() {
    const st = getCurrentLevelStruct();
    return !!(st && st.isPause);
}

function getLiveRemainingSecondsPrecise() {
    if (chronoIsRunning && chronoEndTime) {
        return Math.max(0, (Number(chronoEndTime) - Date.now()) / 1000);
    }
    return Math.max(0, Number(secondesRestantes) || 0);
}

function isApproachingEndOfPauseLevel() {
    if (!chronoIsRunning || !isCurrentLevelPause()) return false;
    const remSec = getLiveRemainingSecondsPrecise();
    return remSec > 0 && remSec <= MUSIC_PAUSE_ANTICIPATION_SEC;
}

function shouldBackgroundMusicBeActive() {
    if (!isMaster) return false;
    if (typeof hasValidSession12h === 'function' && !hasValidSession12h()) return false;
    if (musicMuted || clamp01(musicVolume, 0) <= 0) return false;
    if (suppressNextMusicFadeIn) return false;

    const hasTables = (typeof tablesGenerees !== 'undefined' && tablesGenerees !== null);
    const isFinished = !!(typeof activeTournoiId !== 'undefined' && activeTournoiId &&
        appData && appData.tournoisTermines && appData.tournoisTermines[activeTournoiId]);

    if (!hasTables && !isFinished) {
        return false;
    }

    // "On ne joue pas" = horloge arrêtée/en pause OU niveau de pause actif
    const isNotPlaying = (!chronoIsRunning) || isCurrentLevelPause();
    return isNotPlaying;
}

function updateMusicPlaybackState(options = {}) {
    const { immediateFadeOut = false, fadeDuration = MUSIC_FADE_DURATION_MS } = options;
    if (!musicInitialized) {
        initMusicController();
    }
    syncMusicControlUI();

    const wantMusic = shouldBackgroundMusicBeActive();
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
    if (audio.paused && (hasUserGestureAfterLoad || document.hasStoredUserActivation || true)) {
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

function prepareMusicBeforeBip(onReadyToPlayBip, fadeMs = 140) {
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

function releaseMusicSuppressionAfterTransition() {
    suppressNextMusicFadeIn = false;
    updateMusicPlaybackState();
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

function escapeHtmlBasic(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function formatHeureAction(dateObj = new Date()) {
    const h = dateObj.getHours().toString().padStart(2, '0');
    const m = dateObj.getMinutes().toString().padStart(2, '0');
    const s = dateObj.getSeconds().toString().padStart(2, '0');
    return `${h}:${m}:${s}`;
}

function formatTableSpan(tId, extraText = '') {
    const name = getTableDisplayName(tId);
    const color = getTableColor(tId);
    return `<span style="color:${color}; font-weight:800;">${name}${extraText}</span>`;
}

function resetEliminationPickerState() {
    selectedPlayerForElimination = null;
    const confirmPanel = document.getElementById('elim-confirm-panel');
    const noticeEl = document.getElementById('elim-sync-notice');
    if (confirmPanel) confirmPanel.classList.add('hidden');
    if (noticeEl) {
        noticeEl.textContent = '';
        noticeEl.classList.add('hidden');
    }
    updateEliminationConfirmButtonState();
}

function closeActionDropdowns() {
    const wrapElim = document.getElementById('dropdown-elim-wrapper');
    const wrapReint = document.getElementById('dropdown-reint-wrapper');
    if (wrapElim) wrapElim.classList.add('hidden');
    if (wrapReint) wrapReint.classList.add('hidden');
    resetEliminationPickerState();
}

function getCurrentEliminationClockSnapshot() {
    if (chronoIsRunning && chronoEndTime && typeof reconcileChronoState === 'function') {
        reconcileChronoState({ playSoundOnAdvance: false, logHistory: false, stopAtEnd: false });
    }
    const niv = Math.max(1, Number(niveauActuel) || 1);
    const sec = (secondesRestantes !== undefined && secondesRestantes !== null && !isNaN(Number(secondesRestantes)))
        ? Math.max(0, Math.floor(Number(secondesRestantes)))
        : 0;
    return { niveau: niv, secondesRestantes: sec };
}

function findPlayerSeatLocation(playerName) {
    if (!tablesGenerees || typeof tablesGenerees !== 'object' || !playerName) return null;
    const target = String(playerName).trim().toLowerCase();
    for (const [tId, seats] of Object.entries(tablesGenerees)) {
        if (!Array.isArray(seats)) continue;
        const found = seats.find(s => s && s.player && String(s.player).trim().toLowerCase() === target);
        if (found) {
            return {
                tableId: String(tId),
                tableName: getTableDisplayName(tId),
                tableColor: getTableColor(tId),
                seat: found.seat
            };
        }
    }
    return null;
}

function getLocalEliminablePlayersFallback() {
    const tour = (typeof getActiveTournoi === 'function') ? getActiveTournoi() : null;
    const isSNG = !!(tour && tour.type === 'SNG');
    const dejaClassesSet = new Set(
        (Array.isArray(joueursEliminesHistorique) ? joueursEliminesHistorique : [])
            .map(item => String(item && item.joueur ? item.joueur : '').trim().toLowerCase())
            .filter(Boolean)
    );

    const tousJoueursActifs = [];
    if (tablesGenerees && typeof tablesGenerees === 'object') {
        for (const seats of Object.values(tablesGenerees)) {
            if (!Array.isArray(seats)) continue;
            seats.forEach(s => {
                if (s && s.player) {
                    const p = String(s.player).trim();
                    if (!p) return;
                    if (isSNG && dejaClassesSet.has(p.toLowerCase())) return;
                    tousJoueursActifs.push(p);
                }
            });
        }
    }

    return tousJoueursActifs.sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' }));
}

function updateEliminationConfirmButtonState() {
    const btnConfirm = document.getElementById('btn-confirm-elim');
    if (!btnConfirm) return;

    if (!selectedPlayerForElimination) {
        btnConfirm.disabled = true;
        btnConfirm.innerText = 'Confirmer l’élimination';
        return;
    }

    if (isLoadingEliminationContext) {
        btnConfirm.disabled = true;
        btnConfirm.innerText = '⏳ Synchro niveau/temps...';
        return;
    }

    btnConfirm.disabled = false;
    btnConfirm.innerText = 'Confirmer l’élimination';
}

function showEliminationSyncNotice(message) {
    const noticeEl = document.getElementById('elim-sync-notice');
    if (!noticeEl) return;
    noticeEl.textContent = message || '';
    if (message) {
        noticeEl.classList.remove('hidden');
    } else {
        noticeEl.classList.add('hidden');
    }
}

function selectPlayerForElimination(playerName) {
    if (!playerName) return;
    const cleanName = String(playerName).trim();
    selectedPlayerForElimination = cleanName;
    showEliminationSyncNotice('');

    const confirmPanel = document.getElementById('elim-confirm-panel');
    const pseudoBigEl = document.getElementById('elim-confirm-pseudo');
    const metaEl = document.getElementById('elim-confirm-meta');

    if (pseudoBigEl) {
        pseudoBigEl.textContent = cleanName;
    }
    if (metaEl) {
        const loc = findPlayerSeatLocation(cleanName);
        if (loc) {
            metaEl.innerHTML = `<span style="color:${loc.tableColor}; font-weight:700;">${escapeHtmlBasic(loc.tableName)}</span> · Siège ${escapeHtmlBasic(loc.seat)}`;
        } else {
            metaEl.textContent = '';
        }
    }
    if (confirmPanel) {
        confirmPanel.classList.remove('hidden');
    }

    renderEliminerTouchList(null);
    updateEliminationConfirmButtonState();
}

function cancelEliminationSelection() {
    selectedPlayerForElimination = null;
    showEliminationSyncNotice('');
    const confirmPanel = document.getElementById('elim-confirm-panel');
    if (confirmPanel) confirmPanel.classList.add('hidden');
    renderEliminerTouchList(null);
    updateEliminationConfirmButtonState();
}

function renderEliminerTouchList(playersOverride = null) {
    const selElim = document.getElementById('select-eliminer');
    const listContainer = document.getElementById('elim-touch-list');

    const players = Array.isArray(playersOverride)
        ? playersOverride
        : getLocalEliminablePlayersFallback();

    if (selElim) {
        selElim.innerHTML = '<option value="" disabled selected>-- Sélectionnez un joueur à éliminer --</option>';
        players.forEach(j => {
            const opt = document.createElement('option');
            opt.value = j;
            opt.textContent = j;
            selElim.appendChild(opt);
        });
        if (selectedPlayerForElimination && players.some(p => p.toLowerCase() === selectedPlayerForElimination.toLowerCase())) {
            selElim.value = selectedPlayerForElimination;
        }
    }

    if (!listContainer) return;

    if (!players || players.length === 0) {
        listContainer.innerHTML = `<div class="muted-text" style="padding:0.75rem; text-align:center;">Aucun joueur éliminable disponible.</div>`;
        return;
    }

    listContainer.innerHTML = players.map(j => {
        const isSelected = !!(selectedPlayerForElimination && selectedPlayerForElimination.toLowerCase() === String(j).toLowerCase());
        const loc = findPlayerSeatLocation(j);
        const locHtml = loc
            ? `<span class="elim-touch-seat" style="color:${loc.tableColor};">${escapeHtmlBasic(loc.tableName)} · S.${escapeHtmlBasic(loc.seat)}</span>`
            : '';
        const safeJsName = String(j).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

        return `
            <button type="button"
                class="elim-touch-btn ${isSelected ? 'selected' : ''}"
                onclick="selectPlayerForElimination('${safeJsName}')">
                <span class="elim-touch-name">${escapeHtmlBasic(j)}</span>
                ${locHtml}
            </button>
        `;
    }).join('');
}

function populateEliminerDropdown(playersOverride = null) {
    renderEliminerTouchList(playersOverride);
}

async function toggleActionDropdown(mode) {
    if (mode === 'reint' && !checkMastershipBeforeAction()) return;

    const wrapElim = document.getElementById('dropdown-elim-wrapper');
    const wrapReint = document.getElementById('dropdown-reint-wrapper');
    if (!wrapElim || !wrapReint) return;

    if (mode === 'elim') {
        if (!tablesGenerees) {
            alert("Les tables ne sont pas encore générées pour ce tournoi.");
            return;
        }
        const isCurrentlyHidden = wrapElim.classList.contains('hidden');
        closeActionDropdowns();
        if (!isCurrentlyHidden) return;

        ++eliminationContextRequestId;
        isLoadingEliminationContext = false;

        const snap = getCurrentEliminationClockSnapshot();
        pendingEliminationContext = {
            niveau: snap.niveau,
            secondesRestantes: snap.secondesRestantes,
            fetchedAt: Date.now()
        };

        renderEliminerTouchList(null);
        showEliminationSyncNotice('');
        updateEliminationConfirmButtonState();
        wrapElim.classList.remove('hidden');
    } else if (mode === 'reint') {
        const isCurrentlyHidden = wrapReint.classList.contains('hidden');
        closeActionDropdowns();
        if (isCurrentlyHidden) {
            const sel = document.getElementById('select-reintegrer');
            if (sel) sel.selectedIndex = 0;
            wrapReint.classList.remove('hidden');
            if (sel) sel.focus();
        }
    }
}

async function onSelectEliminerChange() {
    const sel = document.getElementById('select-eliminer');
    if (!sel || !sel.value) return;
    selectPlayerForElimination(sel.value);
}

function onSelectReintegrerChange() {
    const sel = document.getElementById('select-reintegrer');
    if (!sel || !sel.value) return;
    closeActionDropdowns();
    reintegrerJoueur();
}

document.addEventListener('keydown', function(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (document.querySelector('.modal-overlay')) return;

    const tabLive = document.getElementById('tab-live');
    if (!tabLive || tabLive.classList.contains('hidden')) return;

    if ((e.key === 'x' || e.key === 'X') && isMaster) {
        e.preventDefault();
        toggleActionDropdown('elim');
    } else if (e.key === 'Escape') {
        pendingEliminationContext = null;
        closeActionDropdowns();
    }
});

function addLiveHistoryEntry(type, htmlMessage, dedupKey = null) {
    if (!Array.isArray(liveActionHistory)) liveActionHistory = [];

    if (dedupKey && liveActionHistory.length > 0 && liveActionHistory[0].dedupKey === dedupKey) {
        return;
    }

    liveActionHistory.unshift({
        id: 'hist_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
        time: formatHeureAction(),
        type: type || 'info',
        html: htmlMessage,
        dedupKey: dedupKey || null
    });

    if (liveActionHistory.length > MAX_LIVE_HISTORY_ITEMS) {
        liveActionHistory = liveActionHistory.slice(0, MAX_LIVE_HISTORY_ITEMS);
    }

    renderLiveHistoryUI();
}

function renderLiveHistoryUI() {
    const container = document.getElementById('live-history-log');
    const countEl = document.getElementById('live-history-count');
    if (!container) return;

    if (!Array.isArray(liveActionHistory) || liveActionHistory.length === 0) {
        container.innerHTML = `<div class="history-empty">Aucune action enregistrée pour le moment.</div>`;
        if (countEl) countEl.innerText = '';
        return;
    }

    if (countEl) {
        countEl.innerText = `${liveActionHistory.length} dernière(s)`;
    }

    container.innerHTML = liveActionHistory.map(entry => {
        const typeClass = `type-${entry.type || 'info'}`;
        return `
            <div class="history-item ${typeClass}">
                <span class="history-time">[${entry.time}]</span>
                <span>${entry.html}</span>
            </div>
        `;
    }).join('');
}

function recalculerStatistiquesLive() {
    let tousJoueursActifs = [];
    if (tablesGenerees) {
        for (const seats of Object.values(tablesGenerees)) {
            seats.forEach(s => { if (s.player) tousJoueursActifs.push(s.player); });
        }
    }

    if (totalJoueursInitial === 0 && tousJoueursActifs.length > 0) {
        totalJoueursInitial = tousJoueursActifs.length + joueursEliminesHistorique.length;
    }

    const restantsCount = tousJoueursActifs.length;
    const starting = appData.startingStack || 20000;
    const totalInscrits = totalJoueursInitial || restantsCount;
    const avgStack = restantsCount > 0 ? Math.round((starting * totalInscrits) / restantsCount) : starting;

    const elTotal = document.getElementById('stat-total');
    const elRestants = document.getElementById('stat-restants');
    const elTapisMoyen = document.getElementById('stat-tapis-moyen');

    if (elTotal) elTotal.innerText = totalInscrits;
    if (elRestants) elRestants.innerText = restantsCount;
    if (elTapisMoyen) elTapisMoyen.innerText = avgStack.toLocaleString();
}

function jouerBipChangementNiveau() {
    try {
        const audio = new Audio('assets/bip.wav');
        audio.volume = 1;
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(e => console.warn("Lecture audio bloquée (interaction requise) :", e));
        }
    } catch (e) {}
}

function jouerSonElimination() {
    try {
        if (!Array.isArray(ELIMINATION_SOUNDS) || ELIMINATION_SOUNDS.length === 0) return;
        const idx = eliminationSoundIndex % ELIMINATION_SOUNDS.length;
        const soundPath = encodeURI(ELIMINATION_SOUNDS[idx]);
        eliminationSoundIndex = (idx + 1) % ELIMINATION_SOUNDS.length;

        const audio = new Audio(soundPath);
        audio.volume = 1;
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(e => console.warn("Lecture son élimination bloquée (interaction requise) :", e));
        }
    } catch (e) {}
}

function jouerSonAlerteTable() {
    try {
        const audio = new Audio(encodeURI(TABLE_ALERT_SOUND));
        audio.volume = 1;
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(e => console.warn("Lecture son alerte table bloquée (interaction requise) :", e));
        }
    } catch (e) {}
}

function syncEliminationCursorsWithoutSound(state) {
    if (!state) return;
    const elimAt = Number(state.lastEliminationAt) || 0;
    const alertAt = Number(state.lastTableAlertAt) || 0;
    if (elimAt > 0) lastSeenEliminationAt = Math.max(lastSeenEliminationAt, elimAt);
    if (alertAt > 0) lastSeenTableAlertAt = Math.max(lastSeenTableAlertAt, alertAt);
}

function handleRemoteEliminationSound(state, options = {}) {
    const { playOnNew = true } = options;
    if (!state) return;

    const elimAt = Number(state.lastEliminationAt) || 0;
    const alertAt = Number(state.lastTableAlertAt) || 0;

    if (!isAppBootstrapped) {
        if (elimAt > 0) lastSeenEliminationAt = Math.max(lastSeenEliminationAt, elimAt);
        if (alertAt > 0) lastSeenTableAlertAt = Math.max(lastSeenTableAlertAt, alertAt);
        return;
    }

    const hasNewAlert = alertAt > 0 && alertAt > lastSeenTableAlertAt;
    const hasNewElim = elimAt > 0 && elimAt > lastSeenEliminationAt;

    if (hasNewAlert && (!hasNewElim || alertAt >= elimAt)) {
        lastSeenTableAlertAt = Math.max(lastSeenTableAlertAt, alertAt);
        if (elimAt > 0) lastSeenEliminationAt = Math.max(lastSeenEliminationAt, elimAt);
        if (playOnNew) {
            jouerSonAlerteTable();
        }
        return;
    }

    if (hasNewElim) {
        lastSeenEliminationAt = Math.max(lastSeenEliminationAt, elimAt);
        if (alertAt > 0) lastSeenTableAlertAt = Math.max(lastSeenTableAlertAt, alertAt);
        if (playOnNew) {
            jouerSonElimination();
        }
    }
}

function consignesContiennentUneAlerte(htmlTexte) {
    return htmlTexte.includes("CASSAGE") || htmlTexte.includes("casse") || htmlTexte.includes("RÉÉQUILIBRAGE") || htmlTexte.includes("TABLE FINALE") || htmlTexte.includes("⚠️") || htmlTexte.includes("🚨") || htmlTexte.includes("🏆");
}

function initLive() {
    initMusicController();
    if (typeof lockLiveInterfaceForSpectator === 'function') {
        lockLiveInterfaceForSpectator(!isMaster);
    }
    closeActionDropdowns();

    if (chronoIsRunning && chronoEndTime) {
        const changed = reconcileChronoState({ playSoundOnAdvance: false });
        if (changed && isMaster) saveGameStateToSheet();
    }

    recalculerStatistiquesLive();
    renderLiveHistoryUI();
    populateEliminerDropdown();

    const selReint = document.getElementById('select-reintegrer');
    if (selReint) {
        selReint.innerHTML = '<option value="" disabled selected>-- Sélectionnez un joueur à réintégrer --</option>';
        if (joueursEliminesHistorique.length > 0) {
            [...joueursEliminesHistorique].reverse().forEach(item => {
                const tLabel = item.origTableId ? ` · ${getTableDisplayName(item.origTableId)}` : '';
                selReint.innerHTML += `<option value="${item.joueur}">${item.joueur} (Place: ${item.classement}${tLabel})</option>`;
            });
        }
    }

    if (tablesGenerees && isMaster) {
        verifierEtReequilibrer();
    }
    updateChronoUI();
    updateMusicPlaybackState();
}

function marquerAlerteCompris() {
    if (!checkMastershipBeforeAction()) return;
    alerteIgnoree = true;
    const alertBox = document.getElementById('live-alertes');
    const eqSpan = document.getElementById('stat-equilibre');
    alertBox.innerHTML = "Tournoi en cours. Consigne acquittée.";
    alertBox.className = "alert live-consignes-box";
    eqSpan.innerText = "OK";
    eqSpan.style.color = "";
    addLiveHistoryEntry('info', 'Consigne de mouvement acquittée par le Directeur.');
    saveGameStateToSheet();
}

function verifierEtReequilibrer(options = {}) {
    const { playAlertSound = false } = options;
    if (!tablesGenerees || !isMaster) return;

    const tour = getActiveTournoi();
    const isSNG = (tour && tour.type === 'SNG');

    if (isSNG) {
        const eqSpan = document.getElementById('stat-equilibre');
        const alertBox = document.getElementById('live-alertes');
        eqSpan.innerText = "FIXE (SNG)";
        eqSpan.style.color = "";
        alertBox.innerHTML = "Tournoi SNG en cours. Tables fixes, pas de rééquilibrage.";
        alertBox.className = "alert live-consignes-box";

        let changedSNG = false;
        for (const [tId, seats] of Object.entries(tablesGenerees)) {
            let actifsTable = seats.filter(s => s.player !== null);
            if (actifsTable.length === 1) {
                let dernierTable = actifsTable[0].player;
                let dejaEnregistre = joueursEliminesHistorique.some(item => item.joueur === dernierTable);
                if (!dejaEnregistre) {
                    const seatWinner = seats.find(s => s.player === dernierTable);
                    const validTableNum = String(tId);
                    joueursEliminesHistorique.push({
                        joueur: dernierTable,
                        classement: 1,
                        origTableId: validTableNum,
                        origSeat: seatWinner ? seatWinner.seat : null
                    });
                    if (seatWinner) seatWinner.player = null;
                    changedSNG = true;

                    addLiveHistoryEntry(
                        'info',
                        `🏆 Vainqueur ${formatTableSpan(validTableNum)} : <b>${dernierTable}</b> (#1)`,
                        `sng_win_${validTableNum}_${dernierTable}`
                    );
                }
            }
        }
        if (changedSNG) {
            if (typeof recomputeAllReverseRankings === 'function') {
                recomputeAllReverseRankings();
            }
            renderTablesUI();
            if (typeof renderClassementUI === 'function') {
                renderClassementUI();
            }
            saveGameStateToSheet();
        }
        return;
    }

    const maxPerTable = appData.maxJoueursParTable || 6;
    const finalTableSize = getFinalTableSize(maxPerTable);
    let tablesActivesIds = [];
    let totalJoueursActifs = 0;

    for (const [tId, seats] of Object.entries(tablesGenerees)) {
        const count = seats.filter(s => s.player !== null).length;
        if (count > 0) {
            tablesActivesIds.push(tId);
            totalJoueursActifs += count;
        }
    }

    if (totalJoueursActifs === 0) return;

    if (totalJoueursActifs === 1 && !appData.tournoisTermines[activeTournoiId]) {
        let dernierJoueur = null;
        let winnerTableId = null;
        let winnerSeat = null;

        for (const [tId, seats] of Object.entries(tablesGenerees)) {
            const s = seats.find(seat => seat.player !== null);
            if (s) {
                dernierJoueur = s.player;
                winnerTableId = tId;
                winnerSeat = s;
                break;
            }
        }

        if (dernierJoueur) {
            if (chronoIsRunning) toggleChrono();

            const dejaClasse = joueursEliminesHistorique.some(item => item.joueur === dernierJoueur);
            if (!dejaClasse) {
                joueursEliminesHistorique.push({
                    joueur: dernierJoueur,
                    classement: 1,
                    origTableId: String(winnerTableId),
                    origSeat: winnerSeat.seat
                });
            }
            winnerSeat.player = null;

            appData.tournoisTermines[activeTournoiId] = dernierJoueur;
            checkTournoiLockStatus();
            renderTablesUI();
            recalculerStatistiquesLive();
            if (typeof renderClassementUI === 'function') {
                renderClassementUI();
            }

            const selElim = document.getElementById('select-eliminer');
            if (selElim) selElim.innerHTML = '<option value="" disabled selected>-- Tournoi terminé --</option>';

            const alertBox = document.getElementById('live-alertes');
            if (alertBox) {
                alertBox.innerHTML = `🏆 <b>TOURNOI TERMINÉ !</b><br>Vainqueur : <b>${dernierJoueur}</b>`;
                alertBox.className = "alert alert-action live-consignes-box";
            }

            addLiveHistoryEntry('info', `🏆 <b>Tournoi terminé !</b> Vainqueur : <b>${dernierJoueur}</b> (#1)`, `mtt_win_${dernierJoueur}`);
            saveGameStateToSheet();
            updateMusicPlaybackState();

            alert(`🏆 TOURNOI TERMINÉ !

Vainqueur : ${dernierJoueur}.
Le classement général va être mis à jour.`);
            switchTab('classement');
            return;
        }
    }

    const nbTablesNecessaires = (totalJoueursActifs <= finalTableSize) ? 1 : Math.ceil(totalJoueursActifs / maxPerTable);
    const alertBox = document.getElementById('live-alertes');
    const eqSpan = document.getElementById('stat-equilibre');

    if (nbTablesNecessaires < tablesActivesIds.length) {
        const isFinalTableBreak = (nbTablesNecessaires === 1);
        eqSpan.innerText = isFinalTableBreak ? "TABLE FINALE" : "CASSAGE APPLIQUÉ";
        eqSpan.style.color = isFinalTableBreak ? "#d97706" : "#e11d48";

        const randIndex = Math.floor(Math.random() * tablesActivesIds.length);
        const tableAFermerId = tablesActivesIds[randIndex];
        const joueursAFermer = tablesGenerees[tableAFermerId].filter(s => s.player !== null).map(s => s.player);

        if (isFinalTableBreak) {
            const tableFinaleId = tablesActivesIds.find(id => id !== tableAFermerId);
            if (tableFinaleId && tablesGenerees[tableFinaleId].length < finalTableSize) {
                for (let s = tablesGenerees[tableFinaleId].length + 1; s <= finalTableSize; s++) {
                    tablesGenerees[tableFinaleId].push({ seat: s, player: null });
                }
            }
        }

        let siegesLibres = [];
        tablesActivesIds.forEach(tId => {
            if (tId !== tableAFermerId) {
                tablesGenerees[tId].forEach(s => {
                    if (s.player === null) {
                        siegesLibres.push({ tableId: tId, seat: s.seat });
                    }
                });
            }
        });

        siegesLibres.sort(() => Math.random() - 0.5);
        const closedTableColored = formatTableSpan(tableAFermerId);

        let consignes = isFinalTableBreak
            ? `🏆 <b>TABLE FINALE (${totalJoueursActifs} joueurs) — La ${closedTableColored} casse :</b><br>`
            : `🚨 <b>La ${closedTableColored} casse :</b><br>`;

        let movesSummary = [];
        joueursAFermer.forEach((j, idx) => {
            if (siegesLibres[idx]) {
                const destination = siegesLibres[idx];
                const destColored = formatTableSpan(destination.tableId, ` · Siège ${destination.seat}`);
                consignes += `• <b>${j}</b> ➔ ${destColored}<br>`;
                movesSummary.push(`<b>${j}</b> ➔ ${destColored}`);

                tablesGenerees[tableAFermerId].find(s => s.player === j).player = null;
                tablesGenerees[destination.tableId].find(s => s.seat === destination.seat).player = j;
            }
        });

        consignes += `<div style="margin-top:0.75rem;"><button onclick="marquerAlerteCompris()" style="background:#d97706; color:white; padding:0.35rem 0.75rem; border-radius:0.25rem; font-size:0.875rem; width:auto; margin:0;">Compris</button></div>`;

        alerteIgnoree = false;
        alertBox.innerHTML = consignes;
        alertBox.className = "alert alert-action live-consignes-box";

        const histHeader = isFinalTableBreak
            ? `🏆 <b>Table Finale</b> (la ${closedTableColored} casse) : `
            : `🚨 <b>La ${closedTableColored} casse</b> : `;
        addLiveHistoryEntry('move', histHeader + movesSummary.join(', '));

        if (playAlertSound) {
            jouerSonAlerteTable();
        }

        renderTablesUI();
        saveGameStateToSheet();
        return;
    }

    let minJoueurs = Infinity, maxJoueurs = -1;
    let tablePlusPetiteId = null, tablePlusGrandeId = null;

    tablesActivesIds.forEach(tId => {
        const count = tablesGenerees[tId].filter(s => s.player !== null).length;
        if (count < minJoueurs) { minJoueurs = count; tablePlusPetiteId = tId; }
        if (count > maxJoueurs) { maxJoueurs = count; tablePlusGrandeId = tId; }
    });

    if (maxJoueurs - minJoueurs >= 2) {
        eqSpan.innerText = "RÉÉQUILIBRAGE APPLIQUÉ";
        eqSpan.style.color = "#d97706";

        const joueursGrandeTable = tablesGenerees[tablePlusGrandeId].filter(s => s.player !== null).map(s => s.player);
        const joueurADeplacer = joueursGrandeTable[Math.floor(Math.random() * joueursGrandeTable.length)];
        const siegeLibre = tablesGenerees[tablePlusPetiteId].find(s => s.player === null);
        const dstColored = formatTableSpan(tablePlusPetiteId, ` · Siège ${siegeLibre.seat}`);

        let consignes = `⚠️ <b>Rééquilibrage :</b><br>`;
        consignes += `• <b>${joueurADeplacer}</b> ➔ ${dstColored}`;
        consignes += `<div style="margin-top:0.75rem;"><button onclick="marquerAlerteCompris()" style="background:#d97706; color:white; padding:0.35rem 0.75rem; border-radius:0.25rem; font-size:0.875rem; width:auto; margin:0;">Compris</button></div>`;

        tablesGenerees[tablePlusGrandeId].find(s => s.player === joueurADeplacer).player = null;
        siegeLibre.player = joueurADeplacer;

        alerteIgnoree = false;
        alertBox.innerHTML = consignes;
        alertBox.className = "alert alert-action live-consignes-box";

        addLiveHistoryEntry('move', `⚠️ <b>Rééquilibrage</b> : <b>${joueurADeplacer}</b> ➔ ${dstColored}`);

        if (playAlertSound) {
            jouerSonAlerteTable();
        }

        renderTablesUI();
        saveGameStateToSheet();
        return;
    }

    if (alerteIgnoree) {
        eqSpan.innerText = "OK";
        eqSpan.style.color = "";
        alertBox.innerHTML = "Tournoi en cours. Toutes les tables sont équilibrées.";
        alertBox.className = "alert live-consignes-box";
    } else {
        eqSpan.innerText = "PARFAIT";
        eqSpan.style.color = "";
        alertBox.innerHTML = "Tournoi en cours. Toutes les tables sont parfaitement équilibrées.";
        alertBox.className = "alert live-consignes-box";
    }
}

function getStructuresMapForActiveTournoi() {
    const tournoi = getActiveTournoi();
    const type = (tournoi && tournoi.type === 'SNG') ? 'SNG' : 'MTT';
    return (appData.structures && appData.structures[type]) ? appData.structures[type] : {};
}

function applyLevelTransitionAudioAndMusic(prevLevelWasPause, newLevelIsPause, playBip, isTournamentStart = false) {
    if (!isMaster) {
        if (playBip) jouerBipChangementNiveau();
        return;
    }

    // Règle spécifique :
    // - Si on passe à un niveau de pause : on démarre la musique (sans jouer bip.wav)
    // - Si on sort d'un niveau de pause vers un vrai niveau : on coupe/met en pause la musique et on joue bip.wav
    // - Si on démarre le tournoi ou passe à un vrai niveau : on joue bip.wav (musique coupée pendant le jeu)
    if (newLevelIsPause) {
        suppressNextMusicFadeIn = false;
        updateMusicPlaybackState({ fadeDuration: MUSIC_FADE_DURATION_MS });
        return;
    }

    if (prevLevelWasPause || isTournamentStart || playBip) {
        prepareMusicBeforeBip(() => {
            jouerBipChangementNiveau();
            suppressNextMusicFadeIn = false;
            updateMusicPlaybackState({ fadeDuration: 200 });
        }, prevLevelWasPause ? 120 : 180);
    } else {
        suppressNextMusicFadeIn = false;
        updateMusicPlaybackState();
    }
}

function reconcileChronoState(options = {}) {
    const { playSoundOnAdvance = false, logHistory = false, stopAtEnd = false } = options;

    if (!chronoIsRunning || !chronoEndTime) {
        return false;
    }

    const now = Date.now();
    if (chronoEndTime > now) {
        secondesRestantes = Math.max(0, Math.ceil((chronoEndTime - now) / 1000));
        dureeNiveauSec = getDureeStructureSec(niveauActuel);
        if (isMaster && isApproachingEndOfPauseLevel() && musicAudioElement && !musicAudioElement.paused) {
            fadeMusicVolumeTo(0, 350);
        }
        return false;
    }

    const structs = getStructuresMapForActiveTournoi();
    const niveauInitial = niveauActuel;
    const initialWasPause = !!(structs[niveauInitial] && structs[niveauInitial].isPause);
    let advanced = false;
    let reachedEnd = false;

    while (chronoEndTime <= now) {
        const nextLevel = niveauActuel + 1;
        if (structs[nextLevel]) {
            niveauActuel = nextLevel;
            dureeNiveauSec = getDureeStructureSec(niveauActuel);
            chronoEndTime = chronoEndTime + (dureeNiveauSec * 1000);
            advanced = true;

            if (logHistory) {
                const st = structs[niveauActuel] || {};
                const blindsTxt = st.isPause ? 'PAUSE' : `${st.sb}/${st.bb}`;
                addLiveHistoryEntry(
                    'level',
                    `⏱️ Passage automatique : <b>${st.label || 'Niveau ' + niveauActuel}</b> (${blindsTxt})`,
                    `lvl_auto_${niveauActuel}_${chronoEndTime}`
                );
            }
        } else {
            secondesRestantes = 0;
            reachedEnd = true;
            if (stopAtEnd) {
                if (chronoTimer) {
                    clearInterval(chronoTimer);
                    chronoTimer = null;
                }
                chronoIsRunning = false;
                chronoEndTime = null;
                const btn = document.getElementById('btn-chrono');
                if (btn) { btn.innerText = "Start"; btn.className = "btn-green"; }
            }
            break;
        }
    }

    if (!reachedEnd) {
        secondesRestantes = Math.max(0, Math.ceil((chronoEndTime - now) / 1000));
    }

    if (advanced || niveauActuel !== niveauInitial) {
        const newIsPause = !!(structs[niveauActuel] && structs[niveauActuel].isPause);
        applyLevelTransitionAudioAndMusic(initialWasPause, newIsPause, playSoundOnAdvance, false);
    } else if (reachedEnd && isMaster) {
        updateMusicPlaybackState();
    }

    if (reachedEnd && stopAtEnd) {
        alert("🏁 Fin de la structure des niveaux !");
    }

    return advanced || reachedEnd;
}

function updateChronoUI() {
    const safeSec = Math.max(0, Number(secondesRestantes) || 0);
    let m = Math.floor(safeSec / 60);
    let s = safeSec % 60;
    const elChrono = document.getElementById('live-chrono');
    if (elChrono) {
        elChrono.innerText = `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    }

    const structs = getStructuresMapForActiveTournoi();
    const currentStruct = structs[niveauActuel] || {label: `Niveau ${niveauActuel}`, sb: 0, bb: 0, ante: 0};

    const elNiveau = document.getElementById('live-niveau');
    const elBlinds = document.getElementById('live-blinds');
    if (elNiveau) elNiveau.innerText = currentStruct.label;
    if (elBlinds) {
        if (currentStruct.isPause) {
            elBlinds.innerText = "PAUSE";
        } else {
            elBlinds.innerHTML = `${currentStruct.sb} / ${currentStruct.bb} <span class="live-ante-line">(Ante ${currentStruct.ante})</span>`;
        }
    }

    const elSuivant = document.getElementById('stat-suivant');
    if (elSuivant) {
        const nextStruct = structs[niveauActuel + 1];
        if (nextStruct) {
            elSuivant.innerText = nextStruct.label + (nextStruct.isPause ? "" : ` (${nextStruct.sb}/${nextStruct.bb})`);
        } else {
            elSuivant.innerText = "Dernier niveau";
        }
    }
}

function startChronoLoop(save = true) {
    chronoIsRunning = true;
    dureeNiveauSec = getDureeStructureSec(niveauActuel);
    if (!chronoEndTime) {
        chronoEndTime = Date.now() + (secondesRestantes * 1000);
    }

    const btn = document.getElementById('btn-chrono');
    if (btn) { btn.innerText = "Pause"; btn.className = "btn-amber"; }

    const changedImmediately = reconcileChronoState({
        playSoundOnAdvance: save,
        logHistory: save && isMaster,
        stopAtEnd: true
    });

    if (chronoTimer) clearInterval(chronoTimer);

    if (chronoIsRunning && chronoEndTime) {
        chronoTimer = setInterval(() => {
            if (!chronoIsRunning || !chronoEndTime) return;

            const changed = reconcileChronoState({
                playSoundOnAdvance: true,
                logHistory: isMaster,
                stopAtEnd: true
            });

            updateChronoUI();

            if (changed && isMaster) {
                saveGameStateToSheet();
            }
        }, 1000);
    }

    updateChronoUI();
    updateMusicPlaybackState();
    if ((save || changedImmediately) && isMaster) {
        saveGameStateToSheet();
    }
}

function toggleChrono() {
    if (!checkMastershipBeforeAction()) return;
    initMusicController();

    if (chronoIsRunning) {
        if (chronoEndTime) {
            reconcileChronoState({ playSoundOnAdvance: true, logHistory: true, stopAtEnd: false });
        }
        if (chronoTimer) {
            clearInterval(chronoTimer);
            chronoTimer = null;
        }
        chronoIsRunning = false;
        chronoEndTime = null;
        const btn = document.getElementById('btn-chrono');
        if (btn) { btn.innerText = "Start"; btn.className = "btn-green"; }
        addLiveHistoryEntry('level', `⏸️ Chrono mis en pause (${document.getElementById('live-chrono').innerText})`);
        updateChronoUI();
        suppressNextMusicFadeIn = false;
        updateMusicPlaybackState({ fadeDuration: MUSIC_FADE_DURATION_MS });
        saveGameStateToSheet();
    } else {
        const structs = getStructuresMapForActiveTournoi();
        const curStruct = structs[niveauActuel] || {};
        const isFirstStartOfTournament = (niveauActuel === 1 && secondesRestantes === getDureeStructureSec(1) && (!Array.isArray(liveActionHistory) || liveActionHistory.length === 0));

        dureeNiveauSec = getDureeStructureSec(niveauActuel);
        chronoEndTime = Date.now() + (secondesRestantes * 1000);
        addLiveHistoryEntry('level', `▶️ Chrono démarré (Niveau ${niveauActuel})`);

        if (curStruct.isPause) {
            suppressNextMusicFadeIn = false;
            startChronoLoop(true);
            updateMusicPlaybackState({ fadeDuration: MUSIC_FADE_DURATION_MS });
        } else {
            prepareMusicBeforeBip(() => {
                jouerBipChangementNiveau();
                releaseMusicSuppressionAfterTransition();
            }, isFirstStartOfTournament ? 120 : 180);
            startChronoLoop(true);
        }
    }
}

function resetChrono() {
    if (!checkMastershipBeforeAction()) return;

    if (appData.tournoisTermines && appData.tournoisTermines[activeTournoiId]) {
        alert("⚠️ Reset impossible : ce tournoi est terminé.");
        return;
    }

    if (!confirm("⚠️ RESET COMPLET DU TOURNOI :\n\n- Le chrono repassera au début.\n- Tous les joueurs éliminés seront réintégrés.\n- Leurs classements enregistrés sur Google Sheet seront effacés.\n- Les plans de table pourront être refaits.\n\nConfirmez-vous cette réinitialisation ?")) {
        return;
    }

    closeActionDropdowns();
    pendingEliminationContext = null;
    stopBackgroundMusicImmediately(true);

    if (chronoTimer) {
        clearInterval(chronoTimer);
        chronoTimer = null;
    }
    chronoIsRunning = false;
    chronoEndTime = null;
    niveauActuel = 1;
    dureeNiveauSec = getDureeStructureSec(1);
    secondesRestantes = dureeNiveauSec;

    const btn = document.getElementById('btn-chrono');
    if (btn) { btn.innerText = "Start"; btn.className = "btn-green"; }
    updateChronoUI();

    if (joueursEliminesHistorique.length > 0 && tablesGenerees) {
        joueursEliminesHistorique.forEach(item => {
            let placeRemise = false;
            if (tablesGenerees[item.origTableId]) {
                const sOrig = tablesGenerees[item.origTableId].find(s => s.seat == item.origSeat);
                if (sOrig && sOrig.player === null) {
                    sOrig.player = item.joueur;
                    placeRemise = true;
                }
            }
            if (!placeRemise) {
                for (const seats of Object.values(tablesGenerees)) {
                    const sLibre = seats.find(s => s.player === null);
                    if (sLibre) {
                        sLibre.player = item.joueur;
                        break;
                    }
                }
            }
        });
    }

    joueursEliminesHistorique = [];
    liveActionHistory = [];
    tablesGenerees = null;
    tablesMeta = {};
    totalJoueursInitial = 0;
    alerteIgnoree = false;
    lastEventId = null;
    lastEventAt = 0;
    lastSeenEliminationAt = 0;
    lastSeenTableAlertAt = 0;

    if (appData && appData.tournoisTermines && activeTournoiId && appData.tournoisTermines[activeTournoiId]) {
        delete appData.tournoisTermines[activeTournoiId];
    }

    if (appData.allStates && activeTournoiId) {
        delete appData.allStates[activeTournoiId];
    }

    const alertBox = document.getElementById('live-alertes');
    if (alertBox) {
        alertBox.innerHTML = "Tournoi en cours. Toutes les tables sont équilibrées.";
        alertBox.className = "alert live-consignes-box";
    }

    renderTablesUI();
    renderLiveHistoryUI();
    if (typeof renderClassementUI === 'function') {
        renderClassementUI();
    }
    checkTournoiLockStatus();
    renderTablesUI();
    initLive();

    const activeToken = (typeof getAuthTokenForRequests === 'function' ? getAuthTokenForRequests() : sessionToken) || masterToken;
    if (scriptUrl && activeTournoiId) {
        if (typeof cancelDebouncedSaveState === 'function') {
            cancelDebouncedSaveState(activeTournoiId);
        }
        enqueuePostRequest({ tournoiId: activeTournoiId, action: "resetTournament", token: activeToken, masterToken: activeToken });
    }
}

function promptNextLevel() {
    if (!checkMastershipBeforeAction()) return;
    const choix = prompt("Changement de niveau :\n\n1. Conserver le compte à rebours actuel\n2. Remettre le chrono à zéro (pour le nouveau niveau)\n3. Annuler\n\nTapez 1, 2 ou 3 :", "2");
    if (choix === "1") changeLevelBy(1, false);
    else if (choix === "2") changeLevelBy(1, true);
}

function promptPrevLevel() {
    if (!checkMastershipBeforeAction()) return;
    const choix = prompt("Retour en arrière (Niveau -) :\n\n1. Conserver le compte à rebours actuel\n2. Remettre le chrono à zéro (pour le nouveau niveau)\n3. Annuler\n\nTapez 1, 2 ou 3 :", "2");
    if (choix === "1") changeLevelBy(-1, false);
    else if (choix === "2") changeLevelBy(-1, true);
}

function changeLevelBy(delta, resetTime) {
    const newNiveau = niveauActuel + delta;
    const structs = getStructuresMapForActiveTournoi();
    if (newNiveau >= 1 && structs[newNiveau]) {
        const prevStruct = structs[niveauActuel] || {};
        const prevWasPause = !!prevStruct.isPause;

        niveauActuel = newNiveau;
        dureeNiveauSec = getDureeStructureSec(niveauActuel);
        if (resetTime) secondesRestantes = dureeNiveauSec;

        const st = structs[niveauActuel] || {};
        const newIsPause = !!st.isPause;
        const blindsTxt = newIsPause ? 'PAUSE' : `${st.sb}/${st.bb}`;
        addLiveHistoryEntry('level', `🎚️ Changement manuel : <b>${st.label || 'Niveau ' + niveauActuel}</b> (${blindsTxt})`);

        chronoEndTime = chronoIsRunning ? (Date.now() + (secondesRestantes * 1000)) : null;
        updateChronoUI();

        applyLevelTransitionAudioAndMusic(prevWasPause, newIsPause, !newIsPause, false);

        if (chronoIsRunning) startChronoLoop(true);
        else saveGameStateToSheet();
    }
}

async function confirmSelectedElimination() {
    if (isLoadingEliminationContext) {
        updateEliminationConfirmButtonState();
        return;
    }
    const joueur = selectedPlayerForElimination;
    if (!joueur) return;
    await eliminerJoueur(joueur);
}

async function eliminerJoueur(joueurParam) {
    if (typeof hasValidSession12h === 'function' && !hasValidSession12h()) {
        if (typeof showLoginGate === 'function') {
            showLoginGate('spectator', 'Votre session a expiré. Veuillez vous reconnecter.');
        }
        return;
    }

    const selElim = document.getElementById('select-eliminer');
    const joueur = joueurParam || selectedPlayerForElimination || (selElim ? selElim.value : '');
    if (!joueur) return;

    if (joueursEliminesHistorique.some(item => String(item.joueur).toLowerCase() === String(joueur).toLowerCase())) {
        alert(`⚠️ ${joueur} est déjà enregistré dans le classement de ce tournoi.`);
        cancelEliminationSelection();
        return;
    }

    if (!scriptUrl || !activeTournoiId) return;

    const currentClock = getCurrentEliminationClockSnapshot();
    const elimNiveau = (pendingEliminationContext && pendingEliminationContext.niveau !== undefined)
        ? Number(pendingEliminationContext.niveau)
        : currentClock.niveau;
    const elimSecondesRestantes = (pendingEliminationContext && pendingEliminationContext.secondesRestantes !== undefined)
        ? Number(pendingEliminationContext.secondesRestantes)
        : currentClock.secondesRestantes;
    pendingEliminationContext = null;

    if (isMaster && typeof flushDebouncedSaveState === 'function') {
        await flushDebouncedSaveState();
    }

    const btnElim = document.getElementById('btn-open-elim');
    const btnConfirm = document.getElementById('btn-confirm-elim');
    const prevLabel = btnElim ? btnElim.innerText : '';
    const prevConfirmLabel = btnConfirm ? btnConfirm.innerText : '';

    if (btnElim) {
        btnElim.disabled = true;
        btnElim.innerText = '⏳ Enregistrement...';
    }
    if (btnConfirm) {
        btnConfirm.disabled = true;
        btnConfirm.innerText = '⏳ Enregistrement...';
    }

    const activeToken = (typeof getAuthTokenForRequests === 'function' ? getAuthTokenForRequests() : sessionToken);

    try {
        const res = await fetch(scriptUrl, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({
                tournoiId: activeTournoiId,
                joueur: joueur,
                action: "eliminer",
                niveau: elimNiveau,
                secondesRestantes: elimSecondesRestantes,
                token: activeToken,
                masterToken: isMaster ? activeToken : null
            })
        });

        if (!res.ok) {
            throw new Error("Réponse HTTP " + res.status);
        }

        const text = await res.text();
        let json;
        try {
            json = JSON.parse(text);
        } catch (parseErr) {
            throw new Error("Réponse serveur invalide : " + text.slice(0, 120));
        }

        if (json.status === "error") {
            if (json.code === "UNAUTHORIZED" && typeof handleUnauthorizedSession === 'function') {
                handleUnauthorizedSession(json.message);
                return;
            }
            alert("❌ " + (json.message || "Erreur lors de l'élimination."));
            return;
        }

        closeActionDropdowns();

        const hasTableAlertOnThisElim = !!(
            json.state &&
            Number(json.state.lastTableAlertAt) > 0 &&
            Number(json.state.lastTableAlertAt) >= Number(json.state.lastEliminationAt || 0)
        );

        if (json.state) {
            syncEliminationCursorsWithoutSound(json.state);
            if (typeof applyAuthoritativeTournamentState === 'function') {
                applyAuthoritativeTournamentState(activeTournoiId, json.state, json.serverTime, { playEliminationSound: false });
            } else if (typeof syncFromServerNow === 'function') {
                syncFromServerNow();
            }
            if (typeof renderClassementUI === 'function') {
                renderClassementUI();
            }
        } else if (typeof syncFromServerNow === 'function') {
            syncFromServerNow();
        }

        if (json.status === "already_eliminated") {
            alert(`ℹ️ ${json.message || (joueur + " a déjà été éliminé entre-temps.")}`);
            return;
        }

        if (hasTableAlertOnThisElim) {
            jouerSonAlerteTable();
        } else {
            jouerSonElimination();
        }

        if (json.winnerMTT) {
            appData.tournoisTermines[activeTournoiId] = json.winnerMTT;
            checkTournoiLockStatus();
            updateMusicPlaybackState();
            alert(`🏆 TOURNOI TERMINÉ !\n\nVainqueur : ${json.winnerMTT}.\nLe classement général va être mis à jour.`);
            switchTab('classement');
            setTimeout(() => loadDataFromSheet(), 1500);
        }
    } catch (err) {
        console.error("Erreur lors de l'élimination serveur :", err);
        alert("⚠️ Impossible d'enregistrer l'élimination côté serveur (" + err.message + ").");
    } finally {
        if (btnElim) {
            btnElim.disabled = false;
            btnElim.innerText = prevLabel || (isMaster ? 'Éliminer (X)' : 'Éliminer');
        }
        if (btnConfirm) {
            btnConfirm.innerText = prevConfirmLabel || 'Confirmer l’élimination';
            updateEliminationConfirmButtonState();
        }
    }
}

function reintegrerJoueur() {
    if (!checkMastershipBeforeAction()) return;
    const joueur = document.getElementById('select-reintegrer').value;
    if (!joueur) return;

    if (!confirm(`Voulez-vous vraiment réintégrer ${joueur} au tournoi ? Son classement sera annulé.`)) return;

    const idx = joueursEliminesHistorique.findIndex(item => item.joueur === joueur);
    if (idx === -1) return;

    const elemReintegre = joueursEliminesHistorique[idx];
    const classementsAncien = elemReintegre.classement;
    const origTableId = elemReintegre.origTableId;
    joueursEliminesHistorique.splice(idx, 1);

    let remplace = false;
    let placedLabel = '';
    if (tablesGenerees) {
        if (origTableId && tablesGenerees[origTableId]) {
            const targetSeat = tablesGenerees[origTableId].find(s => s.seat == elemReintegre.origSeat);
            if (targetSeat && targetSeat.player === null) {
                targetSeat.player = joueur;
                remplace = true;
                placedLabel = ` ➔ ${formatTableSpan(origTableId, ` · Siège ${targetSeat.seat}`)}`;
            }
        }
        if (!remplace) {
            for (const [tId, seats] of Object.entries(tablesGenerees)) {
                const sLibre = seats.find(s => s.player === null);
                if (sLibre) {
                    sLibre.player = joueur;
                    remplace = true;
                    placedLabel = ` ➔ ${formatTableSpan(tId, ` · Siège ${sLibre.seat}`)}`;
                    break;
                }
            }
        }
    }

    const tour = getActiveTournoi();
    const isSNG = (tour && tour.type === 'SNG');

    if (isSNG && origTableId && typeof recomputeReverseRankingsForSNGTable === 'function') {
        recomputeReverseRankingsForSNGTable(origTableId);
    } else if (!isSNG) {
        joueursEliminesHistorique.forEach(item => {
            if (item.classement > classementsAncien) {
                item.classement--;
            }
        });
    }

    addLiveHistoryEntry('reint', `↩️ Réintégration : <b>${joueur}</b>${placedLabel}`);

    renderTablesUI();
    initLive();
    if (typeof renderClassementUI === 'function') {
        renderClassementUI();
    }
    saveGameStateToSheet();

    const activeToken = (typeof getAuthTokenForRequests === 'function' ? getAuthTokenForRequests() : sessionToken) || masterToken;
    const classementMap = {};
    joueursEliminesHistorique.forEach(item => {
        classementMap[item.joueur] = item.classement;
    });

    if (scriptUrl && activeTournoiId) {
        enqueuePostRequest({
            tournoiId: activeTournoiId,
            joueur,
            action: "reintegrer",
            token: activeToken,
            masterToken: activeToken,
            classementMap: classementMap
        });
    }
}