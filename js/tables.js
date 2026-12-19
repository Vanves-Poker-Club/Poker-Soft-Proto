let isGeneratingTables = false;
let isTableSwapInFlight = false;
let draggedData = null;

function isTournamentStartedForTableCustomization() {
    if (typeof activeTournoiId !== 'undefined' && activeTournoiId &&
        typeof appData !== 'undefined' && appData && appData.tournoisTermines &&
        appData.tournoisTermines[activeTournoiId]) {
        return true;
    }

    if (typeof chronoIsRunning !== 'undefined' && chronoIsRunning) {
        return true;
    }

    if (typeof chronoEndTime !== 'undefined' && chronoEndTime) {
        return true;
    }

    if (typeof niveauActuel !== 'undefined' && Number(niveauActuel) > 1) {
        return true;
    }

    if (typeof secondesRestantes !== 'undefined' && secondesRestantes !== null) {
        const defaultDur = (typeof getDureeStructureSec === 'function' && typeof niveauActuel !== 'undefined')
            ? getDureeStructureSec(niveauActuel)
            : 1200;
        if (Number(secondesRestantes) < Number(defaultDur)) {
            return true;
        }
    }

    if (typeof joueursEliminesHistorique !== 'undefined' &&
        Array.isArray(joueursEliminesHistorique) &&
        joueursEliminesHistorique.length > 0) {
        return true;
    }

    return false;
}

function getDefaultTableMeta(tNum) {
    const idx = Math.max(0, (parseInt(tNum, 10) || 1) - 1);
    const paletteItem = PALETTE_COULEURS_CLUB[idx % PALETTE_COULEURS_CLUB.length];
    return {
        name: `Table ${paletteItem.label}`,
        color: paletteItem.hex
    };
}

function ensureTablesMeta() {
    if (!tablesMeta || typeof tablesMeta !== 'object') tablesMeta = {};
    if (tablesGenerees) {
        Object.keys(tablesGenerees).forEach(tId => {
            if (!tablesMeta[tId]) {
                tablesMeta[tId] = getDefaultTableMeta(tId);
            } else {
                if (!tablesMeta[tId].name) tablesMeta[tId].name = getDefaultTableMeta(tId).name;
                if (!tablesMeta[tId].color) tablesMeta[tId].color = getDefaultTableMeta(tId).color;
            }
        });
    }
}

function getTableDisplayName(tId) {
    ensureTablesMeta();
    return (tablesMeta[tId] && tablesMeta[tId].name) ? tablesMeta[tId].name : `Table ${tId}`;
}

function getTableColor(tId) {
    ensureTablesMeta();
    return (tablesMeta[tId] && tablesMeta[tId].color) ? tablesMeta[tId].color : getDefaultTableMeta(tId).color;
}

function getContrastingTextColor(hexColor) {
    const raw = String(hexColor || '').trim();
    const match = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(raw);
    if (!match) return '#ffffff';

    let hex = match[1];
    if (hex.length === 3) {
        hex = hex.split('').map(ch => ch + ch).join('');
    }

    const r = parseInt(hex.slice(0, 2), 16) / 255;
    const g = parseInt(hex.slice(2, 4), 16) / 255;
    const b = parseInt(hex.slice(4, 6), 16) / 255;

    const toLinear = c => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    const luminance = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);

    return luminance > 0.38 ? '#0f172a' : '#ffffff';
}

function escapeTableBadgeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function buildTableBadgeHtml(tId, extraText = '', options = {}) {
    const name = getTableDisplayName(tId);
    const color = getTableColor(tId);
    const fgColor = getContrastingTextColor(color);
    const extraClass = options.compact ? ' table-badge-pill-compact' : '';
    const safeBg = escapeTableBadgeHtml(color);
    const safeFg = escapeTableBadgeHtml(fgColor);
    const safeLabel = escapeTableBadgeHtml(`${name}${extraText}`);
    return `<span class="table-badge-pill${extraClass}" style="--table-pill-bg:${safeBg}; --table-pill-fg:${safeFg}; background-color:${safeBg}; color:${safeFg};">${safeLabel}</span>`;
}

function getConfiguredMaxSeatsForActiveTournament() {
    const tour = (typeof getActiveTournoi === 'function') ? getActiveTournoi() : null;
    const isSNG = !!(tour && tour.type === 'SNG');
    const isHC = !!(tour && tour.type === 'HC');
    const configured = isSNG
        ? (appData.maxJoueursParTableSNG || appData.maxJoueursParTable || 6)
        : (isHC
            ? (appData.maxJoueursParTableHC || appData.maxJoueursParTable || 6)
            : (appData.maxJoueursParTable || 6));
    return Math.min(9, Math.max(1, Number(configured) || 6));
}

function getTableSeatBounds(tId) {
    const seats = (tablesGenerees && Array.isArray(tablesGenerees[tId])) ? tablesGenerees[tId] : [];
    const currentCount = seats.length;
    const actifsCount = seats.filter(s => s && s.player !== null).length;
    const configuredMin = getConfiguredMaxSeatsForActiveTournament();
    const minSeats = Math.min(9, Math.max(configuredMin, actifsCount));
    const maxSeats = 9;
    return {
        currentCount,
        actifsCount,
        minSeats,
        maxSeats,
        canDecrease: currentCount > minSeats,
        canIncrease: currentCount < maxSeats
    };
}

function adjustTableSeatsCount(tId, delta) {
    if (isTournamentStartedForTableCustomization()) {
        renderTablesUI();
        return;
    }
    if (!checkMastershipBeforeAction()) {
        renderTablesUI();
        return;
    }
    if (!tablesGenerees || !Array.isArray(tablesGenerees[tId])) return;

    const bounds = getTableSeatBounds(tId);
    const targetCount = Math.max(bounds.minSeats, Math.min(bounds.maxSeats, bounds.currentCount + delta));
    if (targetCount === bounds.currentCount) return;

    const seats = tablesGenerees[tId];
    if (targetCount > seats.length) {
        for (let s = seats.length + 1; s <= targetCount; s++) {
            seats.push({ seat: s, player: null });
        }
    } else {
        for (let i = seats.length - 1; i >= 0 && seats.length > targetCount; i--) {
            if (seats[i].player === null) {
                seats.splice(i, 1);
            }
        }
        seats.forEach((s, idx) => { s.seat = idx + 1; });
    }

    renderTablesUI();
    saveGameStateToSheet();
}

function updateTableName(tId, newName) {
    if (isTournamentStartedForTableCustomization()) {
        renderTablesUI();
        return;
    }
    if (!checkMastershipBeforeAction()) {
        renderTablesUI();
        return;
    }
    ensureTablesMeta();
    const trimmed = (newName || '').trim();
    tablesMeta[tId].name = trimmed || `Table ${tId}`;
    renderTablesUI();
    saveGameStateToSheet();
}

function updateTableColor(tId, newColor, presetLabel) {
    if (isTournamentStartedForTableCustomization()) {
        renderTablesUI();
        return;
    }
    if (!checkMastershipBeforeAction()) {
        renderTablesUI();
        return;
    }
    ensureTablesMeta();
    tablesMeta[tId].color = newColor;
    if (presetLabel) {
        const currentName = tablesMeta[tId].name || '';
        if (!currentName || /^Table(\s|$)/i.test(currentName)) {
            tablesMeta[tId].name = `Table ${presetLabel}`;
        }
    }
    renderTablesUI();
    saveGameStateToSheet();
}

function syncSurnombreControlsUI() {
    const container = document.getElementById('master-surnombre-container');
    const chk = document.getElementById('chk-allow-surnombre');
    const btnGenerer = document.getElementById('btn-generer-tables');
    const statusEl = document.getElementById('table-status-msg');

    if (chk) {
        chk.checked = !!autoriserSurnombre;
    }
    if (container) {
        const visible = !!(isMaster && tablesGenerees === null && !isGeneratingTables);
        container.style.display = visible ? 'flex' : 'none';
    }
    if (btnGenerer) {
        btnGenerer.style.display = isMaster ? '' : 'none';
        if (isGeneratingTables) {
            btnGenerer.disabled = true;
            btnGenerer.innerText = '⏳ Génération en cours...';
            btnGenerer.className = 'btn-disabled';
        } else if (tablesGenerees !== null) {
            btnGenerer.disabled = true;
            btnGenerer.innerText = '🎲 Créer / Mélanger les tables';
            btnGenerer.className = 'btn-disabled';
        } else {
            btnGenerer.disabled = false;
            btnGenerer.innerText = '🎲 Créer / Mélanger les tables';
            btnGenerer.className = 'btn-amber';
        }
    }
    if (statusEl) {
        if (!isMaster) {
            statusEl.style.display = 'none';
        } else if (tablesGenerees !== null || isGeneratingTables) {
            statusEl.style.display = 'none';
        } else {
            statusEl.style.display = '';
            if (!statusEl.innerText || statusEl.innerText.trim() === '') {
                statusEl.innerText = "Tables non générées. Cliquez sur le bouton ci-dessus pour répartir les joueurs.";
            }
        }
    }
}

function onToggleAllowSurnombre(checkbox) {
    if (!checkMastershipBeforeAction()) {
        checkbox.checked = !checkbox.checked;
        return;
    }
    autoriserSurnombre = !!checkbox.checked;
}

function construireTablesSansSurnombre(listeJoueurs, maxPerTable, finalTableSize, isSNG) {
    const totalJoueurs = listeJoueurs.length;
    const isDirectFinalTable = (!isSNG && totalJoueurs <= finalTableSize && totalJoueurs > maxPerTable);
    const nbTables = isDirectFinalTable ? 1 : Math.max(1, Math.ceil(totalJoueurs / maxPerTable));
    const seatsCount = isDirectFinalTable ? finalTableSize : maxPerTable;

    let tables = {};
    for (let t = 1; t <= nbTables; t++) {
        tables[t] = [];
        for (let s = 1; s <= seatsCount; s++) {
            tables[t].push({ seat: s, player: null });
        }
    }

    let currentTable = 1;
    let currentSeatOffset = 0;
    listeJoueurs.forEach(p => {
        while (tables[currentTable][currentSeatOffset].player !== null) {
            currentTable++;
            if (currentTable > nbTables) {
                currentTable = 1;
                currentSeatOffset++;
            }
        }
        tables[currentTable][currentSeatOffset].player = p;
        currentTable++;
        if (currentTable > nbTables) {
            currentTable = 1;
            currentSeatOffset++;
        }
    });

    const totalSieges = nbTables * seatsCount;
    const siegesVides = Math.max(0, totalSieges - totalJoueurs);

    return {
        tables,
        nbTables,
        seatsCount,
        isDirectFinalTable,
        siegesVides,
        joueursEnSurnombre: 0,
        usedSurnombre: false
    };
}

function construireTablesAvecSurnombre(listeJoueurs, maxPerTable, finalTableSize, isSNG) {
    const totalJoueurs = listeJoueurs.length;
    const sansSurnombre = construireTablesSansSurnombre(listeJoueurs, maxPerTable, finalTableSize, isSNG);

    if (totalJoueurs <= maxPerTable || sansSurnombre.isDirectFinalTable) {
        return sansSurnombre;
    }

    const capMaxSurnombre = isSNG ? (maxPerTable + 1) : Math.max(maxPerTable + 1, finalTableSize);

    let nbTablesSurnombre = Math.ceil(totalJoueurs / capMaxSurnombre);
    if (nbTablesSurnombre >= sansSurnombre.nbTables) {
        return sansSurnombre;
    }

    const capacitesParTable = Array(nbTablesSurnombre).fill(maxPerTable);
    let resteAPlacer = totalJoueurs - (nbTablesSurnombre * maxPerTable);

    let idxTable = 0;
    while (resteAPlacer > 0) {
        if (capacitesParTable[idxTable] < capMaxSurnombre) {
            capacitesParTable[idxTable]++;
            resteAPlacer--;
        }
        idxTable = (idxTable + 1) % nbTablesSurnombre;
        if (capacitesParTable.every(c => c >= capMaxSurnombre)) break;
    }

    while (resteAPlacer > 0) {
        capacitesParTable[0]++;
        resteAPlacer--;
    }

    const joueursEnSurnombre = capacitesParTable.reduce((acc, cap) => acc + Math.max(0, cap - maxPerTable), 0);

    if (joueursEnSurnombre > sansSurnombre.siegesVides) {
        return sansSurnombre;
    }

    let tables = {};
    for (let t = 1; t <= nbTablesSurnombre; t++) {
        tables[t] = [];
        const seatsForThisTable = capacitesParTable[t - 1];
        for (let s = 1; s <= seatsForThisTable; s++) {
            tables[t].push({ seat: s, player: null });
        }
    }

    let currentTable = 1;
    let currentSeatOffset = 0;
    listeJoueurs.forEach(p => {
        while (
            currentSeatOffset >= tables[currentTable].length ||
            tables[currentTable][currentSeatOffset].player !== null
        ) {
            currentTable++;
            if (currentTable > nbTablesSurnombre) {
                currentTable = 1;
                currentSeatOffset++;
            }
        }
        tables[currentTable][currentSeatOffset].player = p;
        currentTable++;
        if (currentTable > nbTablesSurnombre) {
            currentTable = 1;
            currentSeatOffset++;
        }
    });

    return {
        tables,
        nbTables: nbTablesSurnombre,
        seatsCount: Math.max(...capacitesParTable),
        isDirectFinalTable: false,
        siegesVides: 0,
        joueursEnSurnombre,
        usedSurnombre: joueursEnSurnombre > 0
    };
}

function repartirTablesRecalculees(listeJoueurs) {
    const tour = getActiveTournoi();
    const isSNG = (tour && tour.type === 'SNG');
    const isHC = (tour && tour.type === 'HC');
    const maxPerTable = isSNG
        ? (appData.maxJoueursParTableSNG || appData.maxJoueursParTable || 6)
        : (isHC
            ? (appData.maxJoueursParTableHC || appData.maxJoueursParTable || 6)
            : (appData.maxJoueursParTable || 6));
    const finalTableSize = isSNG ? maxPerTable : getFinalTableSize(maxPerTable);
    listeJoueurs.sort(() => Math.random() - 0.5);

    const plan = autoriserSurnombre
        ? construireTablesAvecSurnombre(listeJoueurs, maxPerTable, finalTableSize, isSNG)
        : construireTablesSansSurnombre(listeJoueurs, maxPerTable, finalTableSize, isSNG);

    const tables = plan.tables;
    tablesMeta = {};
    for (let t = 1; t <= plan.nbTables; t++) {
        tablesMeta[t] = getDefaultTableMeta(t);
    }

    for (const tId of Object.keys(tables)) {
        let joueursTable = tables[tId].map(s => s.player).filter(p => p !== null);
        joueursTable.sort(() => Math.random() - 0.5);
        tables[tId].forEach((s, idx) => {
            s.player = joueursTable[idx] !== undefined ? joueursTable[idx] : null;
        });
    }

    tablesGenerees = tables;
    renderTablesUI();
}

async function genererTables() {
    if (typeof hasValidSession12h === 'function' && !hasValidSession12h()) {
        if (typeof showLoginGate === 'function') {
            showLoginGate('master', 'Votre session a expiré. Veuillez vous reconnecter.');
        }
        return;
    }
    if (!checkMastershipBeforeAction()) return;
    if (tablesGenerees !== null || isGeneratingTables) return;

    const tournoiCibleId = (typeof getSelectedTournoiId === 'function' ? getSelectedTournoiId() : null) || activeTournoiId;
    if (!tournoiCibleId) return;
    activeTournoiId = tournoiCibleId;

    const tournoiInsc = (appData.inscriptions && appData.inscriptions[tournoiCibleId]) || {};
    const inscritsNoms = Array.isArray(tournoiInsc) ? tournoiInsc : Object.keys(tournoiInsc);

    if (inscritsNoms.length === 0) {
        alert("Aucun joueur inscrit !");
        return;
    }

    if (!scriptUrl) {
        alert("URL du script non configurée.");
        return;
    }

    if (typeof flushDebouncedSaveState === 'function') {
        await flushDebouncedSaveState();
    }

    isGeneratingTables = true;
    syncSurnombreControlsUI();

    const statusEl = document.getElementById('table-status-msg');
    if (statusEl && isMaster) {
        statusEl.style.display = '';
        statusEl.innerText = "Génération des tables en cours sur le serveur...";
    }

    const activeToken = (typeof getAuthTokenForRequests === 'function' ? getAuthTokenForRequests() : sessionToken) || masterToken;

    try {
        const res = await fetch(scriptUrl, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({
                tournoiId: tournoiCibleId,
                action: "generateTables",
                token: activeToken,
                masterToken: activeToken,
                masterClientId: myClientId,
                autoriserSurnombre: !!autoriserSurnombre,
                bloquerLastMinute: !!bloquerLastMinute,
                niveauActuel: niveauActuel || 1,
                secondesRestantes: secondesRestantes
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
            alert("❌ " + (json.message || "Erreur lors de la génération des tables."));
            if (statusEl && tablesGenerees === null && isMaster) {
                statusEl.innerText = "Tables non générées. Cliquez sur le bouton ci-dessus pour répartir les joueurs.";
            }
            return;
        }

        if (json.state && typeof applyAuthoritativeTournamentState === 'function') {
            applyAuthoritativeTournamentState(tournoiCibleId, json.state, json.serverTime);
        }

        if (statusEl && json.statusMessage && isMaster) {
            statusEl.innerText = json.statusMessage;
        }

        checkTournoiLockStatus();
    } catch (err) {
        console.error("Erreur génération tables serveur :", err);
        alert("⚠️ Impossible de générer les tables côté serveur (" + err.message + ").");
        if (statusEl && tablesGenerees === null && isMaster) {
            statusEl.innerText = "Tables non générées. Cliquez sur le bouton ci-dessus pour répartir les joueurs.";
        }
    } finally {
        isGeneratingTables = false;
        syncSurnombreControlsUI();
        if (typeof checkTournoiLockStatus === 'function') {
            checkTournoiLockStatus();
        }
    }
}

function buildCompactAssignmentBannerHtml() {
    if (typeof currentUserPseudo !== 'string' || currentUserPseudo.trim() === '') {
        return '';
    }

    let myAssignment = null;
    if (tablesGenerees) {
        for (const [tNum, seats] of Object.entries(tablesGenerees)) {
            const foundSeat = seats.find(s => s.player && isCurrentUserPseudo(s.player));
            if (foundSeat) {
                myAssignment = {
                    tNum: tNum,
                    tableName: getTableDisplayName(tNum),
                    seatNum: foundSeat.seat,
                    color: getTableColor(tNum)
                };
                break;
            }
        }
    }

    if (myAssignment) {
        const cleanTableLabel = String(myAssignment.tableName || '').replace(/^table\s+/i, '').trim();
        const displayTablePart = cleanTableLabel ? `table ${cleanTableLabel}` : myAssignment.tableName;
        const tablePill = buildTableBadgeHtml(myAssignment.tNum, '', { compact: true });
        const seatPill = buildTableBadgeHtml(myAssignment.tNum, `Siège ${myAssignment.seatNum}`, { compact: true });
        return `
            <div class="my-table-banner my-table-banner-compact" style="border-left-color:${escapeTableBadgeHtml(myAssignment.color)};">
                <span>Vous êtes à la ${escapeTableBadgeHtml(displayTablePart)}</span>
                ${tablePill}
                <span>·</span>
                ${seatPill}
            </div>
        `;
    }

    const isEliminated = Array.isArray(joueursEliminesHistorique) &&
        joueursEliminesHistorique.some(item => isCurrentUserPseudo(item.joueur));

    if (isEliminated) {
        return `<div class="my-table-banner my-table-banner-compact" style="border-left-color:#f43f5e;">Vous êtes éliminé de ce tournoi.</div>`;
    }

    if (isMaster) {
        return '';
    }

    return `<div class="my-table-banner my-table-banner-compact" style="border-left-color:#64748b;">Vous n'êtes pas assigné à une table sur ce tournoi.</div>`;
}

function renderTablesUI() {
    syncSurnombreControlsUI();

    const container = document.getElementById('poker-tables-container');
    if (!container) return;
    container.classList.add('poker-table-grid');
    container.classList.toggle('swap-in-flight', !!isTableSwapInFlight);
    container.innerHTML = '';

    const myBannerHtml = buildCompactAssignmentBannerHtml();

    if (!tablesGenerees) {
        container.innerHTML = myBannerHtml + `<p class="muted-text" style="grid-column:1 / -1; font-style:italic;">Aucune table générée pour le moment.</p>`;
        return;
    }

    ensureTablesMeta();
    const allowDrag = !!(isMaster && !isTableSwapInFlight);
    const canCustomizeTables = !!(isMaster && !isTournamentStartedForTableCustomization());

    const swapBannerHtml = isTableSwapInFlight
        ? `<div class="alert table-swap-lock-banner">🔒 Synchronisation du swap en cours — glisser-déposer verrouillé jusqu'à confirmation serveur...</div>`
        : '';

    let cardsHtml = '';
    for (const [tNum, seats] of Object.entries(tablesGenerees)) {
        const actifsCount = seats.filter(s => s.player !== null).length;
        const tableName = getTableDisplayName(tNum);
        const tableColor = getTableColor(tNum);
        const safeTableName = tableName.replace(/"/g, '&quot;');

        let seatsHtml = '';
        seats.forEach(s => {
            const isMe = !!(s.player && isCurrentUserPseudo(s.player));
            const playerDisplay = s.player
                ? `<span class="seat-player ${isMe ? 'current-user-name current-user-glacier-name' : ''}">${s.player}${isMe ? '<span class="current-user-tag current-user-tag-glacier">Moi</span>' : ''}</span>`
                : `<span class="seat-empty">Siège vide</span>`;
            const safePlayer = s.player ? s.player.replace(/'/g, "\\'") : '';
            const draggableAttr = (s.player && allowDrag)
                ? `draggable="true" onmousedown="onSeatMouseDown(event)" ondragstart="onDragStart(event, '${tNum}', '${s.seat}', '${safePlayer}')"`
                : `draggable="false" onmousedown="onLockedSeatMouseDown(event)"`;
            const dropAttrs = allowDrag
                ? `ondragenter="onDragEnter(event)" ondragover="onDragOver(event)" ondragleave="onDragLeave(event)" ondrop="onDrop(event, '${tNum}', '${s.seat}')"`
                : `ondragenter="blockLockedDragEvent(event)" ondragover="blockLockedDragEvent(event)" ondrop="blockLockedDragEvent(event)"`;
            const inlineLockStyle = isTableSwapInFlight
                ? 'cursor:not-allowed; pointer-events:none; user-select:none; -webkit-user-drag:none;'
                : ((s.player && allowDrag) ? 'cursor:grab;' : 'cursor:default;');
            const meSeatClass = isMe ? ' current-user-highlight current-user-glacier-highlight' : '';
            const lockClass = isTableSwapInFlight ? ' swap-locked' : '';

            seatsHtml += `
                <div class="seat-item${meSeatClass}${lockClass} ${allowDrag ? '' : 'no-drag'}" ${draggableAttr} ${dropAttrs} style="${inlineLockStyle}">
                    <span class="seat-num">Siège ${s.seat}</span>
                    ${playerDisplay}
                </div>
            `;
        });

        let seatStepperHtml = '';
        let customizerHtml = '';
        if (canCustomizeTables) {
            const bounds = getTableSeatBounds(tNum);
            const decDisabled = !bounds.canDecrease ? 'disabled style="opacity:0.4; cursor:not-allowed;"' : '';
            const incDisabled = !bounds.canIncrease ? 'disabled style="opacity:0.4; cursor:not-allowed;"' : '';
            seatStepperHtml = `
                <span style="display:inline-flex; align-items:center; gap:0.25rem; margin-left:0.4rem;">
                    <button type="button" ${decDisabled} title="Réduire le nombre de sièges (min ${bounds.minSeats})" onclick="adjustTableSeatsCount('${tNum}', -1)" style="width:auto; margin:0; padding:0.1rem 0.45rem; font-size:0.8rem; line-height:1.1; border-radius:0.25rem; background:#334155; color:#fff;">-</button>
                    <span class="muted-text" style="font-size:0.75rem;">${seats.length} pl.</span>
                    <button type="button" ${incDisabled} title="Augmenter le nombre de sièges (max ${bounds.maxSeats})" onclick="adjustTableSeatsCount('${tNum}', 1)" style="width:auto; margin:0; padding:0.1rem 0.45rem; font-size:0.8rem; line-height:1.1; border-radius:0.25rem; background:#334155; color:#fff;">+</button>
                </span>
            `;

            const swatchesHtml = PALETTE_COULEURS_CLUB.map(c => {
                const isActive = (c.hex.toLowerCase() === tableColor.toLowerCase()) ? 'active' : '';
                const safeLabel = c.label.replace(/'/g, "\\'");
                return `<button type="button" class="swatch-btn ${isActive}" style="background:${c.hex};" title="${c.label}" onclick="updateTableColor('${tNum}', '${c.hex}', '${safeLabel}')"></button>`;
            }).join('');

            customizerHtml = `
                <div class="table-customizer">
                    <input type="text" class="table-name-input" value="${safeTableName}" placeholder="Nom de la table..." onchange="updateTableName('${tNum}', this.value)">
                    <div class="color-swatches">
                        ${swatchesHtml}
                        <input type="color" class="color-picker-input" value="${tableColor}" title="Couleur personnalisée" onchange="updateTableColor('${tNum}', this.value, null)">
                    </div>
                </div>
            `;
        }

        cardsHtml += `
            <div class="poker-table-card" style="border-left-color:${tableColor};">
                <div class="poker-table-title">
                    <span style="display:flex; align-items:center; gap:0.4rem;">
                        <span class="table-color-dot" style="background:${tableColor};"></span>
                        <span>${tableName}</span>
                    </span>
                    <span style="display:inline-flex; align-items:center;">
                        <span class="muted-text" style="font-size:0.75rem;">(${actifsCount} joueurs)</span>
                        ${seatStepperHtml}
                    </span>
                </div>
                ${customizerHtml}
                <div class="seat-list">${seatsHtml}</div>
            </div>
        `;
    }

    container.innerHTML = myBannerHtml + swapBannerHtml + cardsHtml;
}

function onSeatMouseDown(event) {
    if (!isMaster || isTableSwapInFlight) {
        draggedData = null;
        if (event) {
            event.preventDefault();
        }
    }
}

function onLockedSeatMouseDown(event) {
    draggedData = null;
    if (event && isTableSwapInFlight) {
        event.preventDefault();
    }
}

function blockLockedDragEvent(event) {
    draggedData = null;
    if (event) {
        event.preventDefault();
        event.stopPropagation();
        if (event.dataTransfer) {
            event.dataTransfer.dropEffect = 'none';
        }
        if (event.currentTarget && event.currentTarget.classList) {
            event.currentTarget.classList.remove('drag-over');
        }
    }
}

function onDragStart(event, tableNum, seatNum, playerName) {
    if (!isMaster || isTableSwapInFlight) {
        draggedData = null;
        if (event) {
            event.preventDefault();
            event.stopPropagation();
        }
        return;
    }
    draggedData = { tableNum, seatNum, playerName };
    if (event && event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', playerName);
    }
}

function onDragEnter(event) {
    if (!isMaster || isTableSwapInFlight || !draggedData) {
        blockLockedDragEvent(event);
        return;
    }
    event.preventDefault();
}

function onDragOver(event) {
    if (!isMaster || isTableSwapInFlight || !draggedData) {
        blockLockedDragEvent(event);
        return;
    }
    event.preventDefault();
    if (event && event.dataTransfer) {
        event.dataTransfer.dropEffect = 'move';
    }
    if (event && event.currentTarget) {
        event.currentTarget.classList.add('drag-over');
    }
}

function onDragLeave(event) {
    if (event && event.currentTarget) {
        event.currentTarget.classList.remove('drag-over');
    }
}

async function onDrop(event, targetTableNum, targetSeatNum) {
    if (event && event.currentTarget) {
        event.currentTarget.classList.remove('drag-over');
    }
    if (!isMaster || isTableSwapInFlight || !draggedData) {
        blockLockedDragEvent(event);
        return;
    }
    event.preventDefault();
    if (!checkMastershipBeforeAction()) {
        draggedData = null;
        return;
    }

    const srcTable = draggedData.tableNum;
    const srcSeat = draggedData.seatNum;
    const movingPlayer = draggedData.playerName;
    draggedData = null;

    if (!tablesGenerees || !tablesGenerees[srcTable] || !tablesGenerees[targetTableNum]) return;
    if (String(srcTable) === String(targetTableNum) && String(srcSeat) === String(targetSeatNum)) return;

    const srcSeatObj = tablesGenerees[srcTable].find(s => String(s.seat) === String(srcSeat));
    const targetSeatObj = tablesGenerees[targetTableNum].find(s => String(s.seat) === String(targetSeatNum));
    if (!srcSeatObj || !targetSeatObj) return;

    const snapshotTables = JSON.parse(JSON.stringify(tablesGenerees));
    const targetPlayer = targetSeatObj.player;

    srcSeatObj.player = targetPlayer;
    targetSeatObj.player = movingPlayer;

    isTableSwapInFlight = true;
    renderTablesUI();

    try {
        const dstName = getTableDisplayName(targetTableNum);
        const srcName = getTableDisplayName(srcTable);
        if (targetPlayer) {
            addLiveHistoryEntry('move', `🔄 Échange manuel : <b>${movingPlayer}</b> (${srcName} S.${srcSeat}) ↔ <b>${targetPlayer}</b> (${dstName} S.${targetSeatNum})`);
        } else {
            addLiveHistoryEntry('move', `🔄 Déplacement manuel : <b>${movingPlayer}</b> (${srcName} S.${srcSeat} ➔ ${dstName} S.${targetSeatNum})`);
        }

        verifierEtReequilibrer();

        if (typeof saveGameStateImmediateAndFlush === 'function') {
            await saveGameStateImmediateAndFlush();
        } else {
            if (typeof saveGameStateToSheet === 'function') {
                saveGameStateToSheet();
            }
            if (typeof flushDebouncedSaveState === 'function') {
                await flushDebouncedSaveState();
            }
        }
    } catch (err) {
        console.error("Erreur lors de la synchronisation du swap sur les tables :", err);
        tablesGenerees = snapshotTables;
        alert("⚠️ Impossible de confirmer le déplacement sur le serveur. Le placement a été rétabli.");
    } finally {
        isTableSwapInFlight = false;
        renderTablesUI();
    }
}
