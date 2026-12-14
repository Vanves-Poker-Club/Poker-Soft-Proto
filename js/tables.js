let isGeneratingTables = false;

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

function updateTableName(tId, newName) {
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

    if (joueursEnSurnombre >= sansSurnombre.siegesVides) {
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
    const maxPerTable = isSNG ? (appData.maxJoueursParTableSNG || appData.maxJoueursParTable || 6) : (appData.maxJoueursParTable || 6);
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
    if (statusEl) {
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
            if (statusEl && tablesGenerees === null) {
                statusEl.innerText = "Tables non générées. Cliquez sur le bouton ci-dessus pour répartir les joueurs.";
            }
            return;
        }

        if (json.state && typeof applyAuthoritativeTournamentState === 'function') {
            applyAuthoritativeTournamentState(tournoiCibleId, json.state, json.serverTime);
        }

        if (statusEl && json.statusMessage) {
            statusEl.innerText = json.statusMessage;
        }

        checkTournoiLockStatus();
    } catch (err) {
        console.error("Erreur génération tables serveur :", err);
        alert("⚠️ Impossible de générer les tables côté serveur (" + err.message + ").");
        if (statusEl && tablesGenerees === null) {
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

function renderTablesUI() {
    syncSurnombreControlsUI();

    const container = document.getElementById('poker-tables-container');
    container.innerHTML = '';

    if (!tablesGenerees) {
        container.innerHTML = `<p class="muted-text" style="font-style:italic;">Aucune table générée pour le moment.</p>`;
        return;
    }

    ensureTablesMeta();
    const allowDrag = !!isMaster;

    let myAssignment = null;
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

    let myBannerHtml = '';
    if (typeof currentUserPseudo === 'string' && currentUserPseudo.trim() !== '') {
        if (myAssignment) {
            const cleanTableLabel = String(myAssignment.tableName || '').replace(/^table\s+/i, '').trim();
            const displayTablePart = cleanTableLabel ? `table ${cleanTableLabel}` : myAssignment.tableName;
            myBannerHtml = `
                <div class="my-table-banner" style="border-left-color:${myAssignment.color};">
                    Vous êtes à la <span class="my-table-accent" style="color:${myAssignment.color};">${displayTablePart}</span> siège <span class="my-table-accent" style="color:${myAssignment.color};">${myAssignment.seatNum}</span>
                </div>
            `;
        } else {
            const isEliminated = Array.isArray(joueursEliminesHistorique) &&
                joueursEliminesHistorique.some(item => isCurrentUserPseudo(item.joueur));
            myBannerHtml = isEliminated
                ? `<div class="my-table-banner" style="border-left-color:#f43f5e;">Vous êtes éliminé de ce tournoi.</div>`
                : `<div class="my-table-banner" style="border-left-color:#64748b;">Vous n'êtes pas assigné à une table sur ce tournoi.</div>`;
        }
    }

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
                ? `<span class="seat-player ${isMe ? 'current-user-name' : ''}">${s.player}${isMe ? '<span class="current-user-tag">Moi</span>' : ''}</span>`
                : `<span class="seat-empty">Siège vide</span>`;
            const safePlayer = s.player ? s.player.replace(/'/g, "\\'") : '';
            const draggableAttr = (s.player && allowDrag)
                ? `draggable="true" ondragstart="onDragStart(event, '${tNum}', '${s.seat}', '${safePlayer}')"`
                : `draggable="false"`;
            const dropAttrs = allowDrag
                ? `ondragover="onDragOver(event)" ondragleave="onDragLeave(event)" ondrop="onDrop(event, '${tNum}', '${s.seat}')"`
                : '';
            const cursorStyle = (s.player && allowDrag) ? 'cursor:grab;' : 'cursor:default;';
            const meSeatClass = isMe ? ' current-user-highlight' : '';

            seatsHtml += `
                <div class="seat-item${meSeatClass} ${allowDrag ? '' : 'no-drag'}" ${draggableAttr} ${dropAttrs} style="${cursorStyle}">
                    <span class="seat-num">Siège ${s.seat}</span>
                    ${playerDisplay}
                </div>
            `;
        });

        let customizerHtml = '';
        if (allowDrag) {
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
                    <span class="muted-text" style="font-size:0.75rem;">(${actifsCount} joueurs)</span>
                </div>
                ${customizerHtml}
                <div class="seat-list">${seatsHtml}</div>
            </div>
        `;
    }

    container.innerHTML = myBannerHtml + `<div class="poker-table-grid">${cardsHtml}</div>`;
}

let draggedData = null;
function onDragStart(event, tableNum, seatNum, playerName) {
    if (!isMaster) {
        if (event) event.preventDefault();
        return;
    }
    draggedData = { tableNum, seatNum, playerName };
    event.dataTransfer.setData('text/plain', playerName);
}

function onDragOver(event) {
    if (!isMaster) return;
    event.preventDefault();
    event.currentTarget.classList.add('drag-over');
}

function onDragLeave(event) {
    event.currentTarget.classList.remove('drag-over');
}

function onDrop(event, targetTableNum, targetSeatNum) {
    event.preventDefault();
    event.currentTarget.classList.remove('drag-over');
    if (!isMaster) {
        draggedData = null;
        return;
    }
    if (!draggedData || !checkMastershipBeforeAction()) return;

    const srcTable = draggedData.tableNum;
    const srcSeat = draggedData.seatNum;
    const movingPlayer = draggedData.playerName;

    const targetSeatObj = tablesGenerees[targetTableNum].find(s => s.seat == targetSeatNum);
    const targetPlayer = targetSeatObj.player;

    tablesGenerees[srcTable].find(s => s.seat == srcSeat).player = targetPlayer;
    targetSeatObj.player = movingPlayer;

    draggedData = null;
    const dstName = getTableDisplayName(targetTableNum);
    const srcName = getTableDisplayName(srcTable);
    if (targetPlayer) {
        addLiveHistoryEntry('move', `🔄 Échange manuel : <b>${movingPlayer}</b> (${srcName} S.${srcSeat}) ↔ <b>${targetPlayer}</b> (${dstName} S.${targetSeatNum})`);
    } else {
        addLiveHistoryEntry('move', `🔄 Déplacement manuel : <b>${movingPlayer}</b> (${srcName} S.${srcSeat} ➔ ${dstName} S.${targetSeatNum})`);
    }
    renderTablesUI();
    verifierEtReequilibrer();
    saveGameStateToSheet();
}
