const ELIMINATION_SOUNDS = [
    'assets/sonic spring.mp3',
    'assets/sonido - resorte.mp3',
    'assets/Spring.mp3'
];
const TABLE_ALERT_SOUND = 'assets/alert.mp3';

let eliminationSoundIndex = 0;
let lastSeenEliminationAt = 0;
let lastSeenTableAlertAt = 0;
let isAppBootstrapped = false;

let pendingEliminationContext = null;
let isLoadingEliminationContext = false;
let isEliminationInFlight = false;
let selectedPlayerForElimination = null;
let eliminationContextRequestId = 0;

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

function formatTableSpan(tId, extraText = '', options = {}) {
    if (typeof buildTableBadgeHtml === 'function') {
        return buildTableBadgeHtml(tId, extraText, options);
    }
    const name = getTableDisplayName(tId);
    const color = getTableColor(tId);
    const fgColor = (typeof getContrastingTextColor === 'function') ? getContrastingTextColor(color) : '#ffffff';
    const safeBg = escapeHtmlBasic(color);
    const safeFg = escapeHtmlBasic(fgColor);
    const safeLabel = escapeHtmlBasic(`${name}${extraText}`);
    return `<span class="table-badge-pill" style="--table-pill-bg:${safeBg}; --table-pill-fg:${safeFg}; background-color:${safeBg}; color:${safeFg};">${safeLabel}</span>`;
}

function resetEliminationPickerState() {
    selectedPlayerForElimination = null;
    const confirmPanel = document.getElementById('elim-confirm-panel');
    const listContainer = document.getElementById('elim-touch-list');
    const noticeEl = document.getElementById('elim-sync-notice');
    if (confirmPanel) confirmPanel.classList.add('hidden');
    if (listContainer) listContainer.classList.remove('hidden');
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

    if (isEliminationInFlight) {
        btnConfirm.disabled = true;
        btnConfirm.innerText = '⏳ Enregistrement...';
        return;
    }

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
    if (!playerName || isEliminationInFlight) return;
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
            metaEl.innerHTML = `${formatTableSpan(loc.tableId, '', { compact: true })} <span>· Siège ${escapeHtmlBasic(loc.seat)}</span>`;
        } else {
            metaEl.textContent = '';
        }
    }
    const listContainer = document.getElementById('elim-touch-list');
    if (listContainer) {
        listContainer.classList.add('hidden');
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
    const listContainer = document.getElementById('elim-touch-list');
    if (confirmPanel) confirmPanel.classList.add('hidden');
    if (listContainer) listContainer.classList.remove('hidden');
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
            ? `<span class="elim-touch-seat">${formatTableSpan(loc.tableId, ` · S.${loc.seat}`, { compact: true })}</span>`
            : '';
        const safeJsName = String(j).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

        return `
            <button type="button"
                class="elim-touch-btn ${isSelected ? 'selected' : ''}"
                ${isEliminationInFlight ? 'disabled' : ''}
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
        if (isEliminationInFlight) return;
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

        const confirmPanel = document.getElementById('elim-confirm-panel');
        const listContainer = document.getElementById('elim-touch-list');
        if (confirmPanel) confirmPanel.classList.add('hidden');
        if (listContainer) listContainer.classList.remove('hidden');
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

    if ((e.key === 'x' || e.key === 'X') && isMaster && !isEliminationInFlight) {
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
    const tour = (typeof getActiveTournoi === 'function') ? getActiveTournoi() : null;
    const isSNG = !!(tour && tour.type === 'SNG');
    const isHC = !!(tour && tour.type === 'HC');
    const starting = isSNG
        ? (appData.startingStackSNG || appData.startingStack || 20000)
        : (isHC
            ? (appData.startingStackHC || appData.startingStack || 20000)
            : (appData.startingStack || 20000));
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

function getStructuresMapForActiveTournoi() {
    const tournoi = (typeof getActiveTournoi === 'function') ? getActiveTournoi() : null;
    const type = (tournoi && tournoi.type === 'SNG') ? 'SNG' : ((tournoi && tournoi.type === 'HC') ? 'HC' : 'MTT');
    return (appData && appData.structures && appData.structures[type]) ? appData.structures[type] : {};
}

function getConfiguredLevelDurationSec(levelNum) {
    const num = Math.max(1, Number(levelNum) || 1);
    const structs = getStructuresMapForActiveTournoi();
    const st = structs[num];

    if (st) {
        const rawSec = st.dureeSec ?? st.durationSec ?? st.seconds ?? st.secondes;
        if (rawSec !== undefined && rawSec !== null && !isNaN(Number(rawSec)) && Number(rawSec) > 0) {
            return Math.round(Number(rawSec));
        }
        const rawMin = st.dureeMin ?? st.duree ?? st.durationMin ?? st.duration ?? st.minutes;
        if (rawMin !== undefined && rawMin !== null && !isNaN(Number(rawMin)) && Number(rawMin) > 0) {
            const val = Number(rawMin);
            return val >= 300 ? Math.round(val) : Math.round(val * 60);
        }
    }

    if (typeof getDureeStructureSec === 'function') {
        const fallbackSec = Number(getDureeStructureSec(num));
        if (!isNaN(fallbackSec) && fallbackSec > 0) {
            return fallbackSec >= 300 ? Math.round(fallbackSec) : Math.round(fallbackSec * 60);
        }
    }

    return 20 * 60;
}

function isLevelPausedInStructure(levelNum) {
    const num = Math.max(1, Number(levelNum) || 1);
    const structs = getStructuresMapForActiveTournoi();
    const st = structs[num];
    if (!st) return false;
    if (st.isPause === true) return true;
    const typeStr = String(st.type || '').toUpperCase();
    if (typeStr === 'PAUSE' || typeStr === 'BREAK') return true;
    const label = String(st.label || st.nom || '').toUpperCase();
    return label.includes('PAUSE') || label.includes('BREAK');
}

function updateCodePipiUI() {
    const row = document.getElementById('stat-code-pipi-row');
    const el = document.getElementById('stat-code-pipi');
    if (!el) return;

    const val = (typeof codePipi === 'string' && codePipi.trim())
        ? codePipi.trim()
        : 'c1739';

    el.textContent = val;
    if (row) row.classList.remove('hidden');
}

function initLive() {
    if (typeof initMusicController === 'function') {
        initMusicController();
    }
    if (typeof lockLiveInterfaceForSpectator === 'function') {
        lockLiveInterfaceForSpectator(!isMaster);
    }
    closeActionDropdowns();

    if (chronoIsRunning && chronoEndTime) {
        const changed = reconcileChronoState({ playSoundOnAdvance: false });
        if (changed && isMaster) saveGameStateToSheet();
    }

    recalculerStatistiquesLive();
    updateCodePipiUI();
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
    if (typeof updateMusicPlaybackState === 'function') {
        updateMusicPlaybackState();
    }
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
                        `🏆 Vainqueur ${formatTableSpan(validTableNum, '', { compact: true })} : <b>${dernierTable}</b> (#1)`,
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

    const isHC = (tour && tour.type === 'HC');
    const maxPerTable = isHC
        ? (appData.maxJoueursParTableHC || appData.maxJoueursParTable || 6)
        : (appData.maxJoueursParTable || 6);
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
            if (typeof updateMusicPlaybackState === 'function') {
                updateMusicPlaybackState();
            }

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
        const closedTableColored = formatTableSpan(tableAFermerId, '', { compact: true });

        let consignes = isFinalTableBreak
            ? `🏆 <b>TABLE FINALE (${totalJoueursActifs} joueurs) — La ${closedTableColored} casse :</b><br>`
            : `🚨 <b>La ${closedTableColored} casse :</b><br>`;

        let movesSummary = [];
        joueursAFermer.forEach((j, idx) => {
            if (siegesLibres[idx]) {
                const destination = siegesLibres[idx];
                const destColored = formatTableSpan(destination.tableId, ` · Siège ${destination.seat}`, { compact: true });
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
        const dstColored = formatTableSpan(tablePlusPetiteId, ` · Siège ${siegeLibre.seat}`, { compact: true });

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

function applyLevelTransitionAudioAndMusic(prevLevelWasPause, newLevelIsPause, playBip, isTournamentStart = false) {
    if (!isMaster) {
        if (playBip) jouerBipChangementNiveau();
        return;
    }

    if (newLevelIsPause) {
        if (typeof setMusicSuppressedForBip === 'function') {
            setMusicSuppressedForBip(false);
        }
        if (typeof updateMusicPlaybackState === 'function') {
            updateMusicPlaybackState({ isPauseLevel: true, isChronoRunning: chronoIsRunning });
        }
        return;
    }

    if (prevLevelWasPause || isTournamentStart || playBip) {
        if (typeof stopBackgroundMusicImmediately === 'function') {
            stopBackgroundMusicImmediately(false);
        }
        if (typeof setMusicSuppressedForBip === 'function') {
            setMusicSuppressedForBip(false);
        }
        jouerBipChangementNiveau();
        if (typeof updateMusicPlaybackState === 'function') {
            updateMusicPlaybackState({ isPauseLevel: false, isChronoRunning: chronoIsRunning });
        }
    } else if (typeof updateMusicPlaybackState === 'function') {
        updateMusicPlaybackState({ isPauseLevel: false, isChronoRunning: chronoIsRunning });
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
        dureeNiveauSec = getConfiguredLevelDurationSec(niveauActuel);
        if (isMaster && isLevelPausedInStructure(niveauActuel) && typeof anticipationFadePauseMusicIfNeeded === 'function') {
            anticipationFadePauseMusicIfNeeded((chronoEndTime - now) / 1000);
        }
        return false;
    }

    const structs = getStructuresMapForActiveTournoi();
    const niveauInitial = niveauActuel;
    const initialWasPause = isLevelPausedInStructure(niveauInitial);
    let advanced = false;
    let reachedEnd = false;

    while (chronoEndTime <= now) {
        const nextLevel = niveauActuel + 1;
        if (structs[nextLevel]) {
            niveauActuel = nextLevel;
            dureeNiveauSec = getConfiguredLevelDurationSec(niveauActuel);
            chronoEndTime = chronoEndTime + (dureeNiveauSec * 1000);
            advanced = true;

            if (logHistory) {
                const st = structs[niveauActuel] || {};
                const blindsTxt = isLevelPausedInStructure(niveauActuel) ? 'PAUSE' : `${st.sb}/${st.bb}`;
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
        const newIsPause = isLevelPausedInStructure(niveauActuel);
        applyLevelTransitionAudioAndMusic(initialWasPause, newIsPause, playSoundOnAdvance, false);
    } else if (reachedEnd && isMaster && typeof updateMusicPlaybackState === 'function') {
        updateMusicPlaybackState({ isPauseLevel: isLevelPausedInStructure(niveauActuel), isChronoRunning: chronoIsRunning });
    }

    if (reachedEnd && stopAtEnd) {
        alert("🏁 Fin de la structure des niveaux !");
    }

    return advanced || reachedEnd;
}

function updateChronoUI() {
    const safeSec = Math.max(0, Math.floor(Number(secondesRestantes) || 0));
    let m = Math.floor(safeSec / 60);
    let s = safeSec % 60;
    const elChrono = document.getElementById('live-chrono');
    if (elChrono) {
        elChrono.innerText = `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    }

    const structs = getStructuresMapForActiveTournoi();
    const currentStruct = structs[niveauActuel] || { label: `Niveau ${niveauActuel}`, sb: 0, bb: 0, ante: 0 };
    const isPause = isLevelPausedInStructure(niveauActuel);

    const elNiveau = document.getElementById('live-niveau');
    const elBlinds = document.getElementById('live-blinds');
    if (elNiveau) elNiveau.innerText = currentStruct.label;
    if (elBlinds) {
        if (isPause) {
            elBlinds.innerText = "PAUSE";
        } else {
            elBlinds.innerHTML = `${currentStruct.sb} / ${currentStruct.bb} <span class="live-ante-line">(Ante ${currentStruct.ante})</span>`;
        }
    }

    const elSuivant = document.getElementById('stat-suivant');
    if (elSuivant) {
        const nextStruct = structs[niveauActuel + 1];
        if (nextStruct) {
            elSuivant.innerText = nextStruct.label + (isLevelPausedInStructure(niveauActuel + 1) ? "" : ` (${nextStruct.sb}/${nextStruct.bb})`);
        } else {
            elSuivant.innerText = "Dernier niveau";
        }
    }
}

function startChronoLoop(save = true) {
    chronoIsRunning = true;
    dureeNiveauSec = getConfiguredLevelDurationSec(niveauActuel);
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
    if (typeof updateMusicPlaybackState === 'function') {
        updateMusicPlaybackState({ isPauseLevel: isLevelPausedInStructure(niveauActuel), isChronoRunning: chronoIsRunning });
    }
    if ((save || changedImmediately) && isMaster) {
        saveGameStateToSheet();
    }
}

function toggleChrono() {
    if (!checkMastershipBeforeAction()) return;
    if (typeof initMusicController === 'function') {
        initMusicController();
    }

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
        if (typeof setMusicSuppressedForBip === 'function') {
            setMusicSuppressedForBip(false);
        }
        if (typeof updateMusicPlaybackState === 'function') {
            updateMusicPlaybackState({ isPauseLevel: isLevelPausedInStructure(niveauActuel), isChronoRunning: false });
        }
        saveGameStateToSheet();
    } else {
        const isPause = isLevelPausedInStructure(niveauActuel);
        dureeNiveauSec = getConfiguredLevelDurationSec(niveauActuel);
        if (!secondesRestantes || secondesRestantes <= 0) {
            secondesRestantes = dureeNiveauSec;
        }
        chronoEndTime = Date.now() + (secondesRestantes * 1000);
        if (typeof autoPausedFinalTable !== 'undefined') autoPausedFinalTable = false;
        if (typeof autoPausedFinalTableAt !== 'undefined') autoPausedFinalTableAt = 0;
        addLiveHistoryEntry('level', `▶️ Chrono démarré (Niveau ${niveauActuel})`);

        if (isPause) {
            if (typeof setMusicSuppressedForBip === 'function') {
                setMusicSuppressedForBip(false);
            }
            startChronoLoop(true);
            if (typeof updateMusicPlaybackState === 'function') {
                updateMusicPlaybackState({ isPauseLevel: true, isChronoRunning: true });
            }
        } else {
            if (typeof stopBackgroundMusicImmediately === 'function') {
                stopBackgroundMusicImmediately(false);
            }
            if (typeof setMusicSuppressedForBip === 'function') {
                setMusicSuppressedForBip(false);
            }
            jouerBipChangementNiveau();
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

    if (chronoTimer) {
        clearInterval(chronoTimer);
        chronoTimer = null;
    }
    chronoIsRunning = false;
    chronoEndTime = null;
    niveauActuel = 1;
    dureeNiveauSec = getConfiguredLevelDurationSec(1);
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
    if (typeof autoPausedFinalTable !== 'undefined') autoPausedFinalTable = false;
    if (typeof autoPausedFinalTableAt !== 'undefined') autoPausedFinalTableAt = 0;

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

    if (typeof setMusicSuppressedForBip === 'function') {
        setMusicSuppressedForBip(false);
    }
    if (typeof updateMusicPlaybackState === 'function') {
        updateMusicPlaybackState({ isPauseLevel: isLevelPausedInStructure(1), isChronoRunning: false });
    }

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
        const prevWasPause = isLevelPausedInStructure(niveauActuel);

        niveauActuel = newNiveau;
        dureeNiveauSec = getConfiguredLevelDurationSec(niveauActuel);
        if (resetTime) secondesRestantes = dureeNiveauSec;

        const st = structs[niveauActuel] || {};
        const newIsPause = isLevelPausedInStructure(niveauActuel);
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
    if (isLoadingEliminationContext || isEliminationInFlight) {
        updateEliminationConfirmButtonState();
        return;
    }
    const joueur = selectedPlayerForElimination;
    if (!joueur) return;
    await eliminerJoueur(joueur);
}

async function eliminerJoueur(joueurParam) {
    if (isEliminationInFlight) return;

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

    isEliminationInFlight = true;

    const btnElim = document.getElementById('btn-open-elim');
    const prevLabel = btnElim ? btnElim.innerText : '';
    if (btnElim) {
        btnElim.disabled = true;
        btnElim.innerText = '⏳ Enregistrement...';
    }

    // Ferme immédiatement le dialogue pour ne pas laisser un panneau grisé sous les yeux
    closeActionDropdowns();

    try {
        if (isMaster && typeof flushDebouncedSaveState === 'function') {
            await flushDebouncedSaveState();
        }

        const activeToken = (typeof getAuthTokenForRequests === 'function' ? getAuthTokenForRequests() : sessionToken);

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

        const hasTableAlertOnThisElim = !!(
            json.state &&
            Number(json.state.lastTableAlertAt) > 0 &&
            Number(json.state.lastTableAlertAt) >= Number(json.state.lastEliminationAt || 0)
        );

        if (json.state) {
            syncEliminationCursorsWithoutSound(json.state);
            if (typeof autoPausedFinalTable !== 'undefined') {
                autoPausedFinalTable = Boolean(json.state.autoPausedFinalTable);
            }
            if (typeof autoPausedFinalTableAt !== 'undefined') {
                autoPausedFinalTableAt = Number(json.state.autoPausedFinalTableAt) || 0;
            }
            if (json.state.autoPausedFinalTable && !json.state.chronoIsRunning) {
                chronoIsRunning = false;
                chronoEndTime = null;
                if (chronoTimer) {
                    clearInterval(chronoTimer);
                    chronoTimer = null;
                }
                const btnChrono = document.getElementById('btn-chrono');
                if (btnChrono) { btnChrono.innerText = "Start"; btnChrono.className = "btn-green"; }
                updateChronoUI();
                if (isMaster && typeof updateMusicPlaybackState === 'function') {
                    updateMusicPlaybackState({ isPauseLevel: isLevelPausedInStructure(niveauActuel), isChronoRunning: false });
                }
            }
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
            if (typeof updateMusicPlaybackState === 'function') {
                updateMusicPlaybackState({ isPauseLevel: isLevelPausedInStructure(niveauActuel), isChronoRunning: chronoIsRunning });
            }
            alert(`🏆 TOURNOI TERMINÉ !\n\nVainqueur : ${json.winnerMTT}.\nLe classement général va être mis à jour.`);
            switchTab('classement');
            setTimeout(() => loadDataFromSheet(), 1500);
        }
    } catch (err) {
        console.error("Erreur lors de l'élimination serveur :", err);
        alert("⚠️ Impossible d'enregistrer l'élimination côté serveur (" + err.message + ").");
    } finally {
        isEliminationInFlight = false;
        if (btnElim) {
            btnElim.disabled = false;
            btnElim.innerText = prevLabel || (isMaster ? 'Éliminer (X)' : 'Éliminer');
        }
        updateEliminationConfirmButtonState();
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
                placedLabel = ` ➔ ${formatTableSpan(origTableId, ` · Siège ${targetSeat.seat}`, { compact: true })}`;
            }
        }
        if (!remplace) {
            for (const [tId, seats] of Object.entries(tablesGenerees)) {
                const sLibre = seats.find(s => s.player === null);
                if (sLibre) {
                    sLibre.player = joueur;
                    remplace = true;
                    placedLabel = ` ➔ ${formatTableSpan(tId, ` · Siège ${sLibre.seat}`, { compact: true })}`;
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