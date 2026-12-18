let currentGlobalSyncIntervalMs = null;

function applyThemeMode(mode) {
    const isLight = (mode === 'light');
    document.body.classList.toggle('theme-light', isLight);
    const btn = document.getElementById('btn-theme-toggle');
    if (btn) {
        btn.innerText = isLight ? "🌙 Nuit" : "☀️ Jour";
        btn.title = isLight ? "Passer en mode Nuit" : "Passer en mode Jour";
    }
}

function initThemeMode() {
    let savedMode = 'dark';
    try {
        const stored = localStorage.getItem(STORAGE_THEME_KEY);
        if (stored === 'light' || stored === 'dark') {
            savedMode = stored;
        }
    } catch (e) {}
    applyThemeMode(savedMode);
}

function toggleThemeMode() {
    const isCurrentlyLight = document.body.classList.contains('theme-light');
    const nextMode = isCurrentlyLight ? 'dark' : 'light';
    applyThemeMode(nextMode);
    try {
        localStorage.setItem(STORAGE_THEME_KEY, nextMode);
    } catch (e) {}
}

function updateDetailClassementLinks() {
    const linkMtt = document.getElementById('link-detail-mtt');
    const linkSng = document.getElementById('link-detail-sng');

    if (linkMtt) {
        linkMtt.href = getSheetTabUrl(gidClassementMTT);
    }
    if (linkSng) {
        linkSng.href = getSheetTabUrl(gidClassementSNG);
    }
}

function getAuthenticatedGetUrl() {
    const tok = (typeof getAuthTokenForRequests === 'function') ? getAuthTokenForRequests() : sessionToken;
    if (!scriptUrl || !tok) return null;
    const sep = scriptUrl.includes('?') ? '&' : '?';
    return `${scriptUrl}${sep}token=${encodeURIComponent(tok)}`;
}

function isTournamentInProgress() {
    if (!activeTournoiId) return false;
    const isFinished = !!(appData.tournoisTermines && appData.tournoisTermines[activeTournoiId]);
    if (isFinished) return false;

    const remoteState = appData.allStates && appData.allStates[activeTournoiId];
    const hasTables = (tablesGenerees !== null) || !!(remoteState && remoteState.tablesGenerees);
    return hasTables;
}

function getDesiredGlobalSyncIntervalMs() {
    if (isTournamentInProgress()) {
        return isMaster ? 5000 : 20000;
    }
    return isMaster ? 15000 : 30000;
}

function refreshGlobalSyncCadence() {
    if (!scriptUrl || !hasValidSession12h() || document.visibilityState !== 'visible') return;
    const desired = getDesiredGlobalSyncIntervalMs();
    if (!globalSyncTimer || currentGlobalSyncIntervalMs !== desired) {
        startGlobalSync();
    }
}

function initAuthenticatedApp() {
    initThemeMode();
    if (typeof initMusicController === 'function') {
        initMusicController();
    }
    updateDetailClassementLinks();
    if (typeof loadPendingQueue === 'function') {
        loadPendingQueue();
    }
    if (typeof startRetryQueueLoop === 'function') {
        startRetryQueueLoop();
    }

    document.addEventListener('visibilitychange', function() {
        if (!hasValidSession12h()) {
            if (typeof showLoginGate === 'function') {
                showLoginGate('login', '');
            }
            return;
        }

        if (document.visibilityState === 'visible') {
            if (typeof startRetryQueueLoop === 'function') {
                startRetryQueueLoop();
            }
            if (scriptUrl) {
                startGlobalSync();
                if (chronoIsRunning && chronoEndTime) {
                    const changed = reconcileChronoState({ playSoundOnAdvance: true, logHistory: isMaster, stopAtEnd: true });
                    updateChronoUI();
                    if (changed && isMaster) {
                        saveGameStateToSheet();
                    }
                }
                syncFromServerNow();
            }
            if (typeof updateMusicPlaybackState === 'function') {
                updateMusicPlaybackState();
            }
        } else if (globalSyncTimer) {
            clearInterval(globalSyncTimer);
            globalSyncTimer = null;
            currentGlobalSyncIntervalMs = null;
            if (typeof stopBackgroundMusicImmediately === 'function') {
                stopBackgroundMusicImmediately(false);
            }
        }
    });
}

function updateClockOffsetFromPayload(data) {
    if (data && typeof data.serverTime === 'number' && !isNaN(data.serverTime)) {
        clockOffsetMs = Number(data.serverTime) - Date.now();
    }
}

function normalizeAppDataWithHCFallbacks(incomingData, previousData = null) {
    const prev = previousData || {};
    const prevStructs = prev.structures || {};
    const incStructs = (incomingData && incomingData.structures) ? incomingData.structures : {};

    const merged = Object.assign({}, incomingData || {});
    merged.joueurs = Array.isArray(merged.joueurs) ? merged.joueurs : (Array.isArray(prev.joueurs) ? prev.joueurs : []);
    merged.tournois = Array.isArray(merged.tournois) ? merged.tournois : (Array.isArray(prev.tournois) ? prev.tournois : []);
    merged.hcTournois = Array.isArray(merged.hcTournois) ? merged.hcTournois : (Array.isArray(prev.hcTournois) ? prev.hcTournois : []);
    merged.inscriptions = (merged.inscriptions && typeof merged.inscriptions === 'object') ? merged.inscriptions : (prev.inscriptions || {});
    merged.invitesByTournoi = (merged.invitesByTournoi && typeof merged.invitesByTournoi === 'object') ? merged.invitesByTournoi : (prev.invitesByTournoi || {});
    merged.allStates = (merged.allStates && typeof merged.allStates === 'object') ? merged.allStates : (prev.allStates || {});
    merged.tournoisTermines = (merged.tournoisTermines && typeof merged.tournoisTermines === 'object') ? merged.tournoisTermines : (prev.tournoisTermines || {});
    merged.classementGeneralMTT = Array.isArray(merged.classementGeneralMTT) ? merged.classementGeneralMTT : (prev.classementGeneralMTT || []);
    merged.classementGeneralSNG = Array.isArray(merged.classementGeneralSNG) ? merged.classementGeneralSNG : (prev.classementGeneralSNG || []);
    merged.resultatsHorsChampionnat = (merged.resultatsHorsChampionnat && typeof merged.resultatsHorsChampionnat === 'object')
        ? merged.resultatsHorsChampionnat
        : (prev.resultatsHorsChampionnat || {});

    merged.maxJoueursParTable = Number(merged.maxJoueursParTable) || Number(prev.maxJoueursParTable) || 6;
    merged.startingStack = Number(merged.startingStack) || Number(prev.startingStack) || 20000;
    merged.maxJoueursParTableSNG = Number(merged.maxJoueursParTableSNG) || Number(prev.maxJoueursParTableSNG) || merged.maxJoueursParTable;
    merged.startingStackSNG = Number(merged.startingStackSNG) || Number(prev.startingStackSNG) || merged.startingStack;
    merged.maxJoueursParTableHC = Number(merged.maxJoueursParTableHC) || Number(prev.maxJoueursParTableHC) || merged.maxJoueursParTable;
    merged.startingStackHC = Number(merged.startingStackHC) || Number(prev.startingStackHC) || merged.startingStack;

    merged.structures = {
        MTT: incStructs.MTT || prevStructs.MTT || {},
        SNG: incStructs.SNG || prevStructs.SNG || {},
        HC: incStructs.HC || prevStructs.HC || {}
    };

    return merged;
}

function isIncomingEventNewer(state) {
    if (!state) return false;
    const incAt = Number(state.eventAt) || 0;
    const incId = state.eventId ? String(state.eventId) : null;

    if (incAt > 0 && lastEventAt > 0) {
        if (incAt > lastEventAt) return true;
        if (incAt < lastEventAt) return false;
    }

    if (incId && lastEventId) {
        return incId !== lastEventId;
    }

    return true;
}

function applyAuthoritativeTournamentState(tournoiId, state, serverTime, options = {}) {
    const { playEliminationSound = true } = options;
    if (!tournoiId || !state) return;
    if (typeof serverTime === 'number' && !isNaN(serverTime)) {
        clockOffsetMs = Number(serverTime) - Date.now();
    }

    if (!appData.allStates) appData.allStates = {};
    appData.allStates[tournoiId] = state;

    if (String(tournoiId) !== String(activeTournoiId)) return;

    if (playEliminationSound) {
        if (typeof handleRemoteEliminationSound === 'function') {
            handleRemoteEliminationSound(state, { playOnNew: true });
        }
    } else if (typeof syncEliminationCursorsWithoutSound === 'function') {
        syncEliminationCursorsWithoutSound(state);
    }

    lastEventId = state.eventId ? String(state.eventId) : lastEventId;
    if (state.eventAt) lastEventAt = Math.max(lastEventAt, Number(state.eventAt) || 0);

    tablesGenerees = state.tablesGenerees || null;
    tablesMeta = state.tablesMeta || {};
    ensureTablesMeta();
    totalJoueursInitial = state.totalJoueursInitial || totalJoueursInitial;
    joueursEliminesHistorique = state.joueursEliminesHistorique || [];
    if (Array.isArray(state.liveActionHistory)) {
        liveActionHistory = state.liveActionHistory;
    }

    if (state.bloquerLastMinute !== undefined) {
        bloquerLastMinute = !!state.bloquerLastMinute;
        const chk = document.getElementById('chk-block-last-minute');
        if (chk) chk.checked = bloquerLastMinute;
    }

    const alertBox = document.getElementById('live-alertes');
    if (alertBox && state.derniereAlerte) {
        let consigneNettoyee = state.derniereAlerte
            .replace(/<div[^>]*>\s*<button[^>]*>Compris<\/button>\s*<\/div>/gi, '')
            .replace(/<button[^>]*>Compris<\/button>/gi, '');
        if (isMaster && consignesContiennentUneAlerte(state.derniereAlerte) && !state.derniereAlerte.includes('TOURNOI TERMINÉ')) {
            consigneNettoyee += `<div style="margin-top:0.75rem;"><button onclick="marquerAlerteCompris()" style="background:#d97706; color:white; padding:0.35rem 0.75rem; border-radius:0.25rem; font-size:0.875rem; width:auto; margin:0;">Compris</button></div>`;
        }
        alertBox.innerHTML = consigneNettoyee;
        alertBox.className = consignesContiennentUneAlerte(state.derniereAlerte)
            ? "alert alert-action live-consignes-box"
            : "alert live-consignes-box";
    }

    if (!state.chronoIsRunning && chronoIsRunning) {
        if (chronoTimer) {
            clearInterval(chronoTimer);
            chronoTimer = null;
        }
        chronoIsRunning = false;
        chronoEndTime = null;
        const btn = document.getElementById('btn-chrono');
        if (btn) { btn.innerText = "Start"; btn.className = "btn-green"; }
    }

    checkTournoiLockStatus();
    refreshGlobalSyncCadence();
    updateChronoUI();
    renderTablesUI();
    renderLiveHistoryUI();
    recalculerStatistiquesLive();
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

    if (!document.getElementById('tab-classement').classList.contains('hidden') && !isDraggingClassement && !(typeof isSavingClassement !== 'undefined' && isSavingClassement)) {
        renderClassementUI();
    }

    if (typeof updateMusicPlaybackState === 'function') {
        updateMusicPlaybackState();
    }
}

function applyServerPayload(data) {
    if (!data) return;

    if (data.status === "error" && data.code === "UNAUTHORIZED") {
        if (typeof handleUnauthorizedSession === 'function') {
            handleUnauthorizedSession(data.message);
        }
        return;
    }

    updateClockOffsetFromPayload(data);

    const swapActive = (typeof isTableSwapInFlight !== 'undefined' && isTableSwapInFlight);
    const classementSavingActive = (typeof isSavingClassement !== 'undefined' && isSavingClassement);

    if (!swapActive && !classementSavingActive) {
        appData.allStates = data.allStates || {};
    } else if (data.allStates) {
        const currentAllStates = appData.allStates || {};
        const mergedStates = Object.assign({}, data.allStates);
        if (activeTournoiId && currentAllStates[activeTournoiId]) {
            mergedStates[activeTournoiId] = currentAllStates[activeTournoiId];
        }
        appData.allStates = mergedStates;
    }

    appData.tournoisTermines = data.tournoisTermines || appData.tournoisTermines || {};
    appData.classementGeneralMTT = data.classementGeneralMTT || appData.classementGeneralMTT;
    appData.classementGeneralSNG = data.classementGeneralSNG || appData.classementGeneralSNG;
    if (data.hcTournois) appData.hcTournois = data.hcTournois;
    if (data.resultatsHorsChampionnat) appData.resultatsHorsChampionnat = data.resultatsHorsChampionnat;
    if (data.maxJoueursParTableHC) appData.maxJoueursParTableHC = Number(data.maxJoueursParTableHC);
    if (data.startingStackHC) appData.startingStackHC = Number(data.startingStackHC);

    if (data.structures) {
        appData.structures = Object.assign(
            { MTT: {}, SNG: {}, HC: {} },
            appData.structures || {},
            data.structures,
            {
                HC: (data.structures && data.structures.HC)
                    ? data.structures.HC
                    : ((appData.structures && appData.structures.HC) || {})
            }
        );
    }

    if (data.inscriptions) {
        if (Date.now() - lastLocalInscriptionTime < 20000) {
            for (const tId in appData.inscriptions) {
                if (!data.inscriptions[tId]) data.inscriptions[tId] = {};
                for (const joueur in appData.inscriptions[tId]) {
                    if (data.inscriptions[tId][joueur] === undefined) {
                        data.inscriptions[tId][joueur] = appData.inscriptions[tId][joueur];
                    }
                }
            }
        }
        appData.inscriptions = data.inscriptions;
        const tabInsc = document.getElementById('tab-inscriptions');
        if (tabInsc && !tabInsc.classList.contains('hidden') && tablesGenerees === null) {
            updateInscritsUI();
        }
    }

    if (!document.getElementById('tab-mtt').classList.contains('hidden')) {
        renderClassementGeneralMTTUI();
    }
    if (!document.getElementById('tab-sng').classList.contains('hidden')) {
        renderClassementGeneralSNGUI();
    }

    if (!document.getElementById('tab-classement').classList.contains('hidden') && !isDraggingClassement && !classementSavingActive) {
        renderClassementUI();
    }

    if (activeTournoiId) {
        const remoteState = appData.allStates[activeTournoiId];
        if (remoteState) {
            if (!isMaster) {
                if (!swapActive && !classementSavingActive) {
                    syncRemoteLiveState(remoteState);
                }
            } else {
                const remoteAt = Number(remoteState.eventAt) || 0;
                const hasDebouncedSave = (typeof saveStatePendingPayloads !== 'undefined' && !!saveStatePendingPayloads[String(activeTournoiId)]);
                if (remoteAt > lastEventAt && pendingRequests.length === 0 && !hasDebouncedSave && !swapActive && !classementSavingActive && !(typeof isGeneratingTables !== 'undefined' && isGeneratingTables)) {
                    applyAuthoritativeTournamentState(activeTournoiId, remoteState, data.serverTime, { playEliminationSound: true });
                } else if (chronoIsRunning && chronoEndTime) {
                    const changed = reconcileChronoState({ playSoundOnAdvance: true, logHistory: true, stopAtEnd: true });
                    updateChronoUI();
                    if (changed && !swapActive && !classementSavingActive) saveGameStateToSheet();
                }
            }
        } else {
            const hasPendingLocalAction = pendingRequests.length > 0 ||
                swapActive ||
                classementSavingActive ||
                (typeof saveStatePendingPayloads !== 'undefined' && !!saveStatePendingPayloads[String(activeTournoiId)]) ||
                (typeof isGeneratingTables !== 'undefined' && isGeneratingTables);

            if (!hasPendingLocalAction && (lastEventAt > 0 || tablesGenerees !== null || joueursEliminesHistorique.length > 0 || chronoIsRunning)) {
                resetLocalState();
                const alertBox = document.getElementById('live-alertes');
                if (alertBox) {
                    alertBox.innerHTML = "Tournoi en cours. Toutes les tables sont équilibrées.";
                    alertBox.className = "alert live-consignes-box";
                }
                recalculerStatistiquesLive();
                populateEliminerDropdown();
                if (!document.getElementById('tab-classement').classList.contains('hidden')) {
                    renderClassementUI();
                }
            }
        }
    }

    refreshGlobalSyncCadence();
    if (typeof updateMusicPlaybackState === 'function') {
        updateMusicPlaybackState();
    }
}

function syncFromServerNow() {
    if (!hasValidSession12h()) return;
    const url = getAuthenticatedGetUrl();
    if (!url) return;
    if (pendingRequests.length > 0) flushPendingQueue();

    fetch(url)
        .then(res => res.json())
        .then(data => applyServerPayload(data))
        .catch(err => console.error("Erreur sync immédiate:", err));
}

function startGlobalSync() {
    if (globalSyncTimer) clearInterval(globalSyncTimer);
    if (!hasValidSession12h()) return;
    const interval = getDesiredGlobalSyncIntervalMs();
    currentGlobalSyncIntervalMs = interval;

    globalSyncTimer = setInterval(() => {
        if (!hasValidSession12h()) {
            clearInterval(globalSyncTimer);
            globalSyncTimer = null;
            if (typeof showLoginGate === 'function') {
                showLoginGate('login', '');
            }
            return;
        }
        const url = getAuthenticatedGetUrl();
        if (!url) {
            clearInterval(globalSyncTimer);
            globalSyncTimer = null;
            return;
        }
        if (pendingRequests.length > 0) flushPendingQueue();

        fetch(url)
            .then(res => res.json())
            .then(data => applyServerPayload(data))
            .catch(err => console.error("Erreur sync globale arrière-plan:", err));
    }, interval);
}

function syncRemoteLiveState(state) {
    if (!state || isMaster) return;

    if (typeof handleRemoteEliminationSound === 'function') {
        handleRemoteEliminationSound(state, { playOnNew: true });
    }

    const isNewEvent = isIncomingEventNewer(state);
    if (state.eventId) lastEventId = String(state.eventId);
    if (state.eventAt) lastEventAt = Math.max(lastEventAt, Number(state.eventAt) || 0);

    const prevNiveau = niveauActuel;
    const hadActiveProgress = (niveauActuel > 1) || (chronoIsRunning && secondesRestantes < getDureeStructureSec(niveauActuel));
    const incomingLooksLikeSpuriousLevel1Reset = (
        hadActiveProgress &&
        Number(state.niveauActuel || 1) === 1 &&
        !state.chronoIsRunning &&
        !state.isReset &&
        Array.isArray(state.joueursEliminesHistorique) &&
        state.joueursEliminesHistorique.length > 0
    );

    tablesGenerees = state.tablesGenerees || null;
    tablesMeta = state.tablesMeta || {};
    ensureTablesMeta();
    joueursEliminesHistorique = state.joueursEliminesHistorique || [];
    if (Array.isArray(state.liveActionHistory)) {
        liveActionHistory = state.liveActionHistory;
    }
    totalJoueursInitial = state.totalJoueursInitial || 0;
    const incomingRunning = !!state.chronoIsRunning;

    if (state.bloquerLastMinute !== undefined) {
        bloquerLastMinute = state.bloquerLastMinute;
        const chk = document.getElementById('chk-block-last-minute');
        if (chk) chk.checked = bloquerLastMinute;
    }

    const alertBox = document.getElementById('live-alertes');
    if (alertBox && state.derniereAlerte) {
        let consigneNettoyee = state.derniereAlerte
            .replace(/<div[^>]*>\s*<button[^>]*>Compris<\/button>\s*<\/div>/gi, '')
            .replace(/<button[^>]*>Compris<\/button>/gi, '');
        alertBox.innerHTML = consigneNettoyee;
        alertBox.className = consignesContiennentUneAlerte(state.derniereAlerte)
            ? "alert alert-action live-consignes-box"
            : "alert live-consignes-box";
    }

    if (incomingRunning) {
        if (isNewEvent || !chronoIsRunning) {
            niveauActuel = state.niveauActuel || 1;
            dureeNiveauSec = getDureeStructureSec(niveauActuel);
            const eventSec = (state.secondesRestantes !== undefined && state.secondesRestantes !== null)
                ? Math.max(0, Number(state.secondesRestantes))
                : dureeNiveauSec;

            if (state.chronoEndTime) {
                chronoEndTime = Number(state.chronoEndTime);
            } else if (state.eventAt) {
                chronoEndTime = Number(state.eventAt) + (eventSec * 1000);
            } else {
                chronoEndTime = getEstimatedNowMs() + (eventSec * 1000);
            }
            secondesRestantes = eventSec;
        }
        chronoIsRunning = true;

        reconcileChronoState({ playSoundOnAdvance: false, logHistory: false, stopAtEnd: false });
        if (niveauActuel !== prevNiveau) {
            jouerBipChangementNiveau();
        }
        const btn = document.getElementById('btn-chrono');
        if (btn) { btn.innerText = "Pause"; btn.className = "btn-amber"; }
        if (!chronoTimer) startChronoLoop(false);
    } else if (!incomingLooksLikeSpuriousLevel1Reset) {
        if (chronoTimer) {
            clearInterval(chronoTimer);
            chronoTimer = null;
        }
        chronoIsRunning = false;
        chronoEndTime = null;
        niveauActuel = state.niveauActuel || 1;
        dureeNiveauSec = getDureeStructureSec(niveauActuel);
        if (state.secondesRestantes !== undefined && state.secondesRestantes !== null) {
            secondesRestantes = Math.max(0, Number(state.secondesRestantes));
        } else {
            secondesRestantes = dureeNiveauSec;
        }
        if (niveauActuel !== prevNiveau) {
            jouerBipChangementNiveau();
        }
        const btn = document.getElementById('btn-chrono');
        if (btn) { btn.innerText = "Start"; btn.className = "btn-green"; }
    }

    if (typeof lockLiveInterfaceForSpectator === 'function') {
        lockLiveInterfaceForSpectator(true);
    }
    refreshGlobalSyncCadence();
    updateChronoUI();
    renderTablesUI();
    renderLiveHistoryUI();
    recalculerStatistiquesLive();
    populateEliminerDropdown();
}

function loadDataFromSheet() {
    if (!hasValidSession12h()) {
        if (typeof showLoginGate === 'function') showLoginGate('login', '');
        return;
    }
    const url = getAuthenticatedGetUrl();
    if (!url) {
        if (typeof showLoginGate === 'function') showLoginGate('login', '');
        return;
    }

    fetch(url)
        .then(res => res.json())
        .then(data => {
            if (data && data.status === "error" && data.code === "UNAUTHORIZED") {
                if (typeof handleUnauthorizedSession === 'function') {
                    handleUnauthorizedSession(data.message);
                }
                return;
            }

            if (data && data.sessionRole && data.sessionExpiresAt && sessionToken) {
                writeStoredAuthSession(data.sessionRole, sessionToken, data.sessionExpiresAt);
            }

            updateClockOffsetFromPayload(data);
            appData = normalizeAppDataWithHCFallbacks(data, appData);

            let actifDemare = null;
            let tablesPretesSansChrono = null;
            let termineRecent = null;
            const now = getEstimatedNowMs();

            if (appData.tournois && appData.allStates) {
                for (const t of appData.tournois) {
                    const state = appData.allStates[t.id];
                    const estTermine = appData.tournoisTermines && appData.tournoisTermines[t.id];

                    if (state && state.chronoIsRunning && !estTermine) {
                        actifDemare = t.id;
                        break;
                    }

                    if (!tablesPretesSansChrono && state && state.tablesGenerees && !estTermine) {
                        tablesPretesSansChrono = t.id;
                    }

                    if (!termineRecent && estTermine && t.date) {
                        const deadline = getDeadlineClassementLundi23h(t.date);
                        if (deadline && now < deadline) {
                            termineRecent = t.id;
                        }
                    }
                }
            }

            if (actifDemare) {
                appData.prochainTournoiId = actifDemare;
            } else if (tablesPretesSansChrono) {
                appData.prochainTournoiId = tablesPretesSansChrono;
            } else if (termineRecent) {
                appData.prochainTournoiId = termineRecent;
            }

            populateDropdowns();

            if (currentUserPseudo && Array.isArray(appData.joueurs)) {
                const matchPseudo = appData.joueurs.find(j =>
                    normalizePseudoKey(j) === normalizePseudoKey(currentUserPseudo)
                );
                if (matchPseudo && typeof populateJoueursDropdown === 'function') {
                    populateJoueursDropdown(matchPseudo);
                }
            }

            mettreAJourBoutonMasterUI();

            if (data.allStates && activeTournoiId && data.allStates[activeTournoiId]) {
                restoreGameState(data.allStates[activeTournoiId]);
            } else {
                resetLocalState();
            }

            checkTournoiLockStatus();
            renderClassementGeneralMTTUI();
            renderClassementGeneralSNGUI();

            if (actifDemare) {
                switchTab('live');
            } else if (tablesPretesSansChrono && !isMaster) {
                switchTab('tables');
            } else if (tablesPretesSansChrono && isMaster) {
                switchTab('live');
            } else if (termineRecent) {
                switchTab('classement');
            }

            document.getElementById('global-loader').style.display = 'none';
            isAppBootstrapped = true;
            startGlobalSync();
            if (typeof updateMusicPlaybackState === 'function') {
                updateMusicPlaybackState();
            }
        })
        .catch(err => {
            console.error(err);
            document.getElementById('global-loader').style.display = 'flex';
            document.getElementById('global-loader').innerHTML = `<div style="color:#f43f5e; text-align:center; padding:2rem;">Erreur de chargement des données depuis Google Apps Script.<br><br>${err.toString()}</div>`;
        });
}

function resetLocalState() {
    lastEventId = null;
    lastEventAt = 0;
    lastSeenEliminationAt = 0;
    lastSeenTableAlertAt = 0;
    tablesGenerees = null;
    tablesMeta = {};
    totalJoueursInitial = 0;
    joueursEliminesHistorique = [];
    liveActionHistory = [];
    bloquerLastMinute = false;
    const chkBlock = document.getElementById('chk-block-last-minute');
    if (chkBlock) chkBlock.checked = false;
    autoriserSurnombre = true;
    const chkSurnombre = document.getElementById('chk-allow-surnombre');
    if (chkSurnombre) chkSurnombre.checked = true;
    niveauActuel = 1;
    dureeNiveauSec = getDureeStructureSec(1);
    secondesRestantes = dureeNiveauSec;
    chronoEndTime = null;
    chronoIsRunning = false;
    if (chronoTimer) {
        clearInterval(chronoTimer);
        chronoTimer = null;
    }
    const btn = document.getElementById('btn-chrono');
    if (btn) { btn.innerText = "Start"; btn.className = "btn-green"; }
    if (typeof lockLiveInterfaceForSpectator === 'function') {
        lockLiveInterfaceForSpectator(!isMaster);
    }
    refreshGlobalSyncCadence();
    updateChronoUI();
    renderTablesUI();
    renderLiveHistoryUI();
    if (typeof updateMusicPlaybackState === 'function') {
        updateMusicPlaybackState();
    }
}

function restoreGameState(state) {
    if (!state) return;
    lastEventId = state.eventId ? String(state.eventId) : null;
    lastEventAt = Number(state.eventAt) || 0;
    lastSeenEliminationAt = Number(state.lastEliminationAt) || 0;
    lastSeenTableAlertAt = Number(state.lastTableAlertAt) || 0;

    tablesGenerees = state.tablesGenerees || null;
    tablesMeta = state.tablesMeta || {};
    ensureTablesMeta();
    totalJoueursInitial = state.totalJoueursInitial || 0;
    joueursEliminesHistorique = state.joueursEliminesHistorique || [];
    liveActionHistory = Array.isArray(state.liveActionHistory) ? state.liveActionHistory : [];
    bloquerLastMinute = !!state.bloquerLastMinute;
    const chk = document.getElementById('chk-block-last-minute');
    if (chk) chk.checked = bloquerLastMinute;

    niveauActuel = state.niveauActuel || 1;
    dureeNiveauSec = getDureeStructureSec(niveauActuel);
    secondesRestantes = (state.secondesRestantes !== undefined && state.secondesRestantes !== null)
        ? Math.max(0, Number(state.secondesRestantes))
        : dureeNiveauSec;
    chronoEndTime = state.chronoEndTime ? Number(state.chronoEndTime) : null;
    chronoIsRunning = !!state.chronoIsRunning;

    if (chronoIsRunning) {
        if (!chronoEndTime) {
            const anchor = lastEventAt > 0 ? lastEventAt : getEstimatedNowMs();
            chronoEndTime = anchor + (secondesRestantes * 1000);
        }
        const advanced = reconcileChronoState({ playSoundOnAdvance: false, logHistory: false, stopAtEnd: false });
        startChronoLoop(advanced && isMaster);
    } else {
        if (chronoTimer) {
            clearInterval(chronoTimer);
            chronoTimer = null;
        }
        chronoEndTime = null;
        const btn = document.getElementById('btn-chrono');
        if (btn) { btn.innerText = "Start"; btn.className = "btn-green"; }
        updateChronoUI();
    }
    if (typeof lockLiveInterfaceForSpectator === 'function') {
        lockLiveInterfaceForSpectator(!isMaster);
    }
    refreshGlobalSyncCadence();
    renderTablesUI();
    renderLiveHistoryUI();
    if (typeof updateMusicPlaybackState === 'function') {
        updateMusicPlaybackState();
    }
}

function buildSaveStatePayload() {
    if (!scriptUrl || !activeTournoiId || !isMaster || !hasValidSession12h()) return null;

    const remoteState = appData.allStates && appData.allStates[activeTournoiId];
    if (!tablesGenerees && remoteState && remoteState.tablesGenerees) {
        console.warn("Sauvegarde bloquée : tablesGenerees est null localement alors que des tables existent sur le serveur.");
        return null;
    }

    ensureTablesMeta();
    const alertBox = document.getElementById('live-alertes');
    let consigneActuelle = alertBox ? alertBox.innerHTML : "";

    const nowEventAt = Date.now() + (Number(clockOffsetMs) || 0);
    const newEventId = 'evt_' + nowEventAt + '_' + Math.random().toString(36).substr(2, 6);
    lastEventAt = nowEventAt;
    lastEventId = newEventId;

    const state = {
        eventId: newEventId,
        eventAt: nowEventAt,
        lastEliminationAt: lastSeenEliminationAt || 0,
        lastTableAlertAt: lastSeenTableAlertAt || 0,
        masterClientId: myClientId,
        tablesGenerees: tablesGenerees,
        tablesMeta: tablesMeta,
        totalJoueursInitial: totalJoueursInitial,
        joueursEliminesHistorique: joueursEliminesHistorique,
        liveActionHistory: liveActionHistory,
        bloquerLastMinute: bloquerLastMinute,
        niveauActuel: niveauActuel,
        secondesRestantes: secondesRestantes,
        chronoEndTime: chronoEndTime,
        chronoIsRunning: chronoIsRunning,
        derniereAlerte: consigneActuelle
    };

    if (!appData.allStates) appData.allStates = {};
    appData.allStates[activeTournoiId] = state;

    return {
        tournoiId: activeTournoiId,
        action: "saveState",
        token: sessionToken,
        masterToken: sessionToken,
        state: state
    };
}

function saveGameStateToSheet() {
    const payload = buildSaveStatePayload();
    if (!payload) return;

    if (typeof scheduleDebouncedSaveState === 'function') {
        scheduleDebouncedSaveState(payload);
    } else {
        enqueuePostRequest(payload);
    }
}

async function saveGameStateImmediateAndFlush() {
    const payload = buildSaveStatePayload();
    if (!payload) return;

    if (typeof cancelDebouncedSaveState === 'function') {
        cancelDebouncedSaveState(payload.tournoiId);
    }
    if (typeof enqueuePostRequest === 'function') {
        enqueuePostRequest(payload);
    }
    if (typeof flushPendingQueue === 'function') {
        await flushPendingQueue();
    }
}

function checkTournoiLockStatus() {
    const hasVainqueur = appData.tournoisTermines && appData.tournoisTermines[activeTournoiId];

    const btnGenerer = document.getElementById('btn-generer-tables');
    if (btnGenerer) {
        if (typeof isGeneratingTables !== 'undefined' && isGeneratingTables) {
            btnGenerer.disabled = true;
            btnGenerer.className = "btn-disabled";
        } else if (tablesGenerees !== null) {
            btnGenerer.disabled = true;
            btnGenerer.className = "btn-disabled";
        } else {
            btnGenerer.disabled = false;
            btnGenerer.className = "btn-amber";
        }
    }

    const btnReset = document.getElementById('btn-reset');
    if (btnReset) {
        if (hasVainqueur) {
            btnReset.disabled = true;
            btnReset.className = "btn-disabled";
            btnReset.title = "Reset impossible : le vainqueur de ce tournoi est déjà enregistré.";
        } else {
            btnReset.disabled = false;
            btnReset.className = "btn-rose";
            btnReset.title = "";
        }
    }

    if (typeof syncSurnombreControlsUI === 'function') {
        syncSurnombreControlsUI();
    }
    refreshGlobalSyncCadence();
}

function switchTab(tab) {
    ['inscriptions', 'tables', 'live', 'classement', 'mtt', 'sng', 'membres'].forEach(t => {
        const el = document.getElementById(`tab-${t}`);
        const btn = document.getElementById(`btn-${t}`);
        if (el) el.classList.add('hidden');
        if (btn) {
            btn.style.backgroundColor = '';
            btn.style.color = '';
        }
    });
    const targetEl = document.getElementById(`tab-${tab}`);
    const targetBtn = document.getElementById(`btn-${tab}`);
    if (targetEl) targetEl.classList.remove('hidden');
    if (targetBtn) {
        targetBtn.style.backgroundColor = '#d97706';
        targetBtn.style.color = '#ffffff';
    }

    if (tab === 'live') initLive();
    else if (tab === 'tables') renderTablesUI();
    else if (tab === 'classement') renderClassementUI();
    else if (tab === 'mtt') renderClassementGeneralMTTUI();
    else if (tab === 'sng') renderClassementGeneralSNGUI();
    else if (tab === 'membres' && typeof chargerMembresFirestoreAdmin === 'function') chargerMembresFirestoreAdmin();

    if (typeof updateMusicPlaybackState === 'function') {
        updateMusicPlaybackState();
    }
}
