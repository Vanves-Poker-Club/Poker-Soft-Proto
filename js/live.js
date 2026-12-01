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

function closeActionDropdowns() {
    const wrapElim = document.getElementById('dropdown-elim-wrapper');
    const wrapReint = document.getElementById('dropdown-reint-wrapper');
    if (wrapElim) wrapElim.classList.add('hidden');
    if (wrapReint) wrapReint.classList.add('hidden');
}

function toggleActionDropdown(mode) {
    if (!checkMastershipBeforeAction()) return;

    const wrapElim = document.getElementById('dropdown-elim-wrapper');
    const wrapReint = document.getElementById('dropdown-reint-wrapper');
    if (!wrapElim || !wrapReint) return;

    if (mode === 'elim') {
        const isCurrentlyHidden = wrapElim.classList.contains('hidden');
        closeActionDropdowns();
        if (isCurrentlyHidden) {
            const sel = document.getElementById('select-eliminer');
            if (sel) sel.selectedIndex = 0;
            wrapElim.classList.remove('hidden');
            if (sel) sel.focus();
        }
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

function onSelectEliminerChange() {
    const sel = document.getElementById('select-eliminer');
    if (!sel || !sel.value) return;
    closeActionDropdowns();
    eliminerJoueur();
}

function onSelectReintegrerChange() {
    const sel = document.getElementById('select-reintegrer');
    if (!sel || !sel.value) return;
    closeActionDropdowns();
    reintegrerJoueur();
}

document.addEventListener('keydown', function(e) {
    if (!isMaster) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (document.querySelector('.modal-overlay')) return;

    const tabLive = document.getElementById('tab-live');
    if (!tabLive || tabLive.classList.contains('hidden')) return;

    if (e.key === 'x' || e.key === 'X') {
        e.preventDefault();
        toggleActionDropdown('elim');
    } else if (e.key === 'Escape') {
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
        const audio = new Audio('bip.wav');
        audio.volume = 1;
        audio.play().catch(e => console.log("Lecture audio bloquée (interaction requise) :", e));
    } catch (e) {}
}

function consignesContiennentUneAlerte(htmlTexte) {
    return htmlTexte.includes("CASSAGE") || htmlTexte.includes("casse") || htmlTexte.includes("RÉÉQUILIBRAGE") || htmlTexte.includes("TABLE FINALE") || htmlTexte.includes("⚠️") || htmlTexte.includes("🚨") || htmlTexte.includes("🏆");
}

function initLive() {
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

    const tour = getActiveTournoi();
    const isSNG = (tour && tour.type === 'SNG');
    const dejaClassesSet = new Set(joueursEliminesHistorique.map(item => item.joueur));

    let tousJoueursActifs = [];
    if (tablesGenerees) {
        for (const seats of Object.values(tablesGenerees)) {
            seats.forEach(s => {
                if (s.player) {
                    if (isSNG && dejaClassesSet.has(s.player)) return;
                    tousJoueursActifs.push(s.player);
                }
            });
        }
    }

    const selElim = document.getElementById('select-eliminer');
    if (selElim) {
        selElim.innerHTML = '<option value="" disabled selected>-- Sélectionnez un joueur à éliminer --</option>';
        tousJoueursActifs.sort((a,b) => a.localeCompare(b)).forEach(j => {
            selElim.innerHTML += `<option value="${j}">${j}</option>`;
        });
    }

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

    if (tablesGenerees) {
        verifierEtReequilibrer();
    }
    updateChronoUI();
}

function marquerAlerteCompris() {
    if (!checkMastershipBeforeAction()) return;
    alerteIgnoree = true;
    const alertBox = document.getElementById('live-alertes');
    const eqSpan = document.getElementById('stat-equilibre');
    alertBox.innerHTML = "Tournoi en cours. Consigne acquittée.";
    alertBox.className = "alert live-consignes-box";
    eqSpan.innerText = "OK";
    eqSpan.style.color = "#34d399";
    addLiveHistoryEntry('info', 'Consigne de mouvement acquittée par le Master.');
    saveGameStateToSheet();
}

function verifierEtReequilibrer() {
    if (!tablesGenerees) return;

    const tour = getActiveTournoi();
    const isSNG = (tour && tour.type === 'SNG');

    if (isSNG) {
        const eqSpan = document.getElementById('stat-equilibre');
        const alertBox = document.getElementById('live-alertes');
        eqSpan.innerText = "FIXE (SNG)";
        eqSpan.style.color = "#34d399";
        alertBox.innerHTML = "Tournoi SNG en cours. Tables fixes, pas de rééquilibrage.";
        alertBox.className = "alert live-consignes-box";

        let changedSNG = false;
        for (const [tId, seats] of Object.entries(tablesGenerees)) {
            let actifsTable = seats.filter(s => s.player !== null);
            if (actifsTable.length === 1) {
                let dernierTable = actifsTable[0].player;
                let dejaEnregistre = joueursEliminesHistorique.some(item => item.joueur === dernierTable);
                if (!dejaEnregistre && isMaster) {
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

                    if (scriptUrl && activeTournoiId) {
                        enqueuePostRequest({
                            tournoiId: activeTournoiId,
                            joueur: dernierTable,
                            action: "eliminer",
                            masterToken: masterToken,
                            classement: 1,
                            tableNum: validTableNum
                        }, { notifyErrorOnce: true });
                    }
                }
            }
        }
        if (changedSNG && isMaster) {
            renderTablesUI();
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

        if (dernierJoueur && isMaster) {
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

            const selElim = document.getElementById('select-eliminer');
            if (selElim) selElim.innerHTML = '<option value="" disabled selected>-- Tournoi terminé --</option>';

            const alertBox = document.getElementById('live-alertes');
            if (alertBox) {
                alertBox.innerHTML = `🏆 <b>TOURNOI TERMINÉ !</b><br>Vainqueur : <b>${dernierJoueur}</b>`;
                alertBox.className = "alert alert-action live-consignes-box";
            }

            addLiveHistoryEntry('info', `🏆 <b>Tournoi terminé !</b> Vainqueur : <b>${dernierJoueur}</b> (#1)`, `mtt_win_${dernierJoueur}`);

            if (scriptUrl && activeTournoiId) {
                enqueuePostRequest({
                    tournoiId: activeTournoiId,
                    joueur: dernierJoueur,
                    action: "eliminer",
                    masterToken: masterToken,
                    classement: 1,
                    tableNum: String(winnerTableId)
                });
                saveGameStateToSheet();
                setTimeout(() => {
                    loadDataFromSheet();
                }, 2000);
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
        eqSpan.style.color = isFinalTableBreak ? "#fbbf24" : "#f43f5e";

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

        if (isMaster) {
            consignes += `<div style="margin-top:0.75rem;"><button onclick="marquerAlerteCompris()" style="background:#d97706; color:white; padding:0.35rem 0.75rem; border-radius:0.25rem; font-size:0.875rem; width:auto; margin:0;">Compris</button></div>`;
        }

        alerteIgnoree = false;
        alertBox.innerHTML = consignes;
        alertBox.className = "alert alert-action live-consignes-box";

        const histHeader = isFinalTableBreak
            ? `🏆 <b>Table Finale</b> (la ${closedTableColored} casse) : `
            : `🚨 <b>La ${closedTableColored} casse</b> : `;
        addLiveHistoryEntry('move', histHeader + movesSummary.join(', '));

        renderTablesUI();
        if (isMaster) saveGameStateToSheet();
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
        eqSpan.style.color = "#fbbf24";

        const joueursGrandeTable = tablesGenerees[tablePlusGrandeId].filter(s => s.player !== null).map(s => s.player);
        const joueurADeplacer = joueursGrandeTable[Math.floor(Math.random() * joueursGrandeTable.length)];
        const siegeLibre = tablesGenerees[tablePlusPetiteId].find(s => s.player === null);
        const dstColored = formatTableSpan(tablePlusPetiteId, ` · Siège ${siegeLibre.seat}`);

        let consignes = `⚠️ <b>Rééquilibrage :</b><br>`;
        consignes += `• <b>${joueurADeplacer}</b> ➔ ${dstColored}`;
        if (isMaster) {
            consignes += `<div style="margin-top:0.75rem;"><button onclick="marquerAlerteCompris()" style="background:#d97706; color:white; padding:0.35rem 0.75rem; border-radius:0.25rem; font-size:0.875rem; width:auto; margin:0;">Compris</button></div>`;
        }

        tablesGenerees[tablePlusGrandeId].find(s => s.player === joueurADeplacer).player = null;
        siegeLibre.player = joueurADeplacer;

        alerteIgnoree = false;
        alertBox.innerHTML = consignes;
        alertBox.className = "alert alert-action live-consignes-box";

        addLiveHistoryEntry('move', `⚠️ <b>Rééquilibrage</b> : <b>${joueurADeplacer}</b> ➔ ${dstColored}`);

        renderTablesUI();
        if (isMaster) saveGameStateToSheet();
        return;
    }

    if (alerteIgnoree) {
        eqSpan.innerText = "OK";
        eqSpan.style.color = "#34d399";
        alertBox.innerHTML = "Tournoi en cours. Toutes les tables sont équilibrées.";
        alertBox.className = "alert live-consignes-box";
    } else {
        eqSpan.innerText = "PARFAIT";
        eqSpan.style.color = "#34d399";
        alertBox.innerHTML = "Tournoi en cours. Toutes les tables sont parfaitement équilibrées.";
        alertBox.className = "alert live-consignes-box";
    }
}

function getStructuresMapForActiveTournoi() {
    const tournoi = getActiveTournoi();
    const type = (tournoi && tournoi.type === 'SNG') ? 'SNG' : 'MTT';
    return (appData.structures && appData.structures[type]) ? appData.structures[type] : {};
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
        return false;
    }

    const structs = getStructuresMapForActiveTournoi();
    const niveauInitial = niveauActuel;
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

    if (playSoundOnAdvance && (advanced || niveauActuel !== niveauInitial)) {
        jouerBipChangementNiveau();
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
    if ((save || changedImmediately) && isMaster) {
        saveGameStateToSheet();
    }
}

function toggleChrono() {
    if (!checkMastershipBeforeAction()) return;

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
        saveGameStateToSheet();
    } else {
        dureeNiveauSec = getDureeStructureSec(niveauActuel);
        chronoEndTime = Date.now() + (secondesRestantes * 1000);
        addLiveHistoryEntry('level', `▶️ Chrono démarré (Niveau ${niveauActuel})`);
        startChronoLoop(true);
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
    renderTablesUI();
    renderLiveHistoryUI();
    checkTournoiLockStatus();
    initLive();
    saveGameStateToSheet();

    if (scriptUrl && activeTournoiId) {
        enqueuePostRequest({ tournoiId: activeTournoiId, action: "resetTournament", masterToken: masterToken });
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
    const choix = prompt("Retour en arrière (Niveau -) :\n\n1. Conserver le compte à rebours actuel\n2. Remettre le chrono à zéro\n3. Annuler\n\nTapez 1, 2 ou 3 :", "2");
    if (choix === "1") changeLevelBy(-1, false);
    else if (choix === "2") changeLevelBy(-1, true);
}

function changeLevelBy(delta, resetTime) {
    const newNiveau = niveauActuel + delta;
    const structs = getStructuresMapForActiveTournoi();
    if (newNiveau >= 1 && structs[newNiveau]) {
        niveauActuel = newNiveau;
        dureeNiveauSec = getDureeStructureSec(niveauActuel);
        if (resetTime) secondesRestantes = dureeNiveauSec;
        
        const st = structs[niveauActuel] || {};
        const blindsTxt = st.isPause ? 'PAUSE' : `${st.sb}/${st.bb}`;
        addLiveHistoryEntry('level', `🎚️ Changement manuel : <b>${st.label || 'Niveau ' + niveauActuel}</b> (${blindsTxt})`);

        jouerBipChangementNiveau();
        chronoEndTime = chronoIsRunning ? (Date.now() + (secondesRestantes * 1000)) : null;
        updateChronoUI();
        
        if (chronoIsRunning) startChronoLoop(true);
        else saveGameStateToSheet();
    }
}

function eliminerJoueur() {
    if (!checkMastershipBeforeAction()) return;
    const joueur = document.getElementById('select-eliminer').value;
    if (!joueur) return;

    if (joueursEliminesHistorique.some(item => item.joueur === joueur)) {
        alert(`⚠️ ${joueur} est déjà enregistré dans le classement de ce tournoi.`);
        return;
    }

    if (!confirm(`Confirmez-vous l'élimination définitive de ${joueur} ?`)) return;

    const tour = getActiveTournoi();
    const isSNG = (tour && tour.type === 'SNG');

    let restantsCount = 0;
    let origTableId = null, origSeat = null;

    if (tablesGenerees) {
        for (const [tId, seats] of Object.entries(tablesGenerees)) {
            seats.forEach(s => {
                if (s.player) {
                    restantsCount++;
                    if (s.player === joueur) {
                        origTableId = String(tId);
                        origSeat = s.seat;
                    }
                }
            });
        }
    }

    let classementAttribue = Math.max(1, restantsCount);
    let dernierJoueurTableSNG = null;
    let dernierSeatTableSNG = null;

    if (isSNG) {
        if (!origTableId && tablesGenerees) {
            for (const [tId, seats] of Object.entries(tablesGenerees)) {
                if (seats.some(s => s.player === joueur)) {
                    origTableId = String(tId);
                    break;
                }
            }
        }
        if (!origTableId) {
            alert("❌ Impossible d'identifier la table du joueur en SNG (table manquante). Élimination annulée.");
            return;
        }

        const tableSeats = tablesGenerees[origTableId] || [];
        const autresActifs = tableSeats.filter(s => s.player !== null && s.player !== joueur);
        classementAttribue = autresActifs.length + 1;

        if (autresActifs.length === 1) {
            dernierJoueurTableSNG = autresActifs[0].player;
            dernierSeatTableSNG = autresActifs[0].seat;
        }
    }

    joueursEliminesHistorique.push({ joueur, classement: classementAttribue, origTableId, origSeat });

    if (tablesGenerees && origTableId && tablesGenerees[origTableId]) {
        const seatObj = tablesGenerees[origTableId].find(s => s.seat == origSeat);
        if (seatObj) seatObj.player = null;
    }

    const tableSuffix = origTableId ? ` (${formatTableSpan(origTableId)})` : '';
    addLiveHistoryEntry('elim', `❌ Élimination : <b>${joueur}</b> · Place <b>#${classementAttribue}</b>${tableSuffix}`);

    if (isSNG && dernierJoueurTableSNG) {
        const dejaPremier = joueursEliminesHistorique.some(item => item.joueur === dernierJoueurTableSNG);
        if (!dejaPremier) {
            joueursEliminesHistorique.push({
                joueur: dernierJoueurTableSNG,
                classement: 1,
                origTableId: origTableId,
                origSeat: dernierSeatTableSNG
            });
            addLiveHistoryEntry(
                'info',
                `🏆 Vainqueur ${formatTableSpan(origTableId)} : <b>${dernierJoueurTableSNG}</b> (#1)`,
                `sng_win_${origTableId}_${dernierJoueurTableSNG}`
            );
        }
        const lastSeatObj = tablesGenerees[origTableId].find(s => s.seat == dernierSeatTableSNG);
        if (lastSeatObj) lastSeatObj.player = null;
    }

    renderTablesUI();
    initLive();
    saveGameStateToSheet();

    if (scriptUrl && activeTournoiId) {
        const elimPayload = {
            tournoiId: activeTournoiId,
            joueur,
            action: "eliminer",
            masterToken: masterToken,
            classement: classementAttribue
        };
        if (origTableId) elimPayload.tableNum = origTableId;

        enqueuePostRequest(elimPayload, { notifyErrorOnce: true });

        if (isSNG && dernierJoueurTableSNG && origTableId) {
            enqueuePostRequest({
                tournoiId: activeTournoiId,
                joueur: dernierJoueurTableSNG,
                action: "eliminer",
                masterToken: masterToken,
                classement: 1,
                tableNum: origTableId
            }, { notifyErrorOnce: true });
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
    joueursEliminesHistorique.splice(idx, 1);

    const tour = getActiveTournoi();
    const isSNG = (tour && tour.type === 'SNG');

    let eliminationsFutures = [];
    if (!isSNG) {
        joueursEliminesHistorique.forEach(item => {
            if (item.classement > classementsAncien) {
                item.classement--;
                eliminationsFutures.push({ joueur: item.joueur, nouveauClassement: item.classement });
            }
        });
    }

    let remplace = false;
    let placedLabel = '';
    if (tablesGenerees) {
        if (elemReintegre.origTableId && tablesGenerees[elemReintegre.origTableId]) {
            const targetSeat = tablesGenerees[elemReintegre.origTableId].find(s => s.seat == elemReintegre.origSeat);
            if (targetSeat && targetSeat.player === null) {
                targetSeat.player = joueur;
                remplace = true;
                placedLabel = ` ➔ ${formatTableSpan(elemReintegre.origTableId, ` · Siège ${elemReintegre.origSeat}`)}`;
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

    addLiveHistoryEntry('reint', `↩️ Réintégration : <b>${joueur}</b>${placedLabel}`);

    renderTablesUI();
    initLive();
    saveGameStateToSheet();

    if (scriptUrl && activeTournoiId) {
        enqueuePostRequest({ tournoiId: activeTournoiId, joueur, action: "reintegrer", masterToken: masterToken, eliminationsFutures });
    }
}