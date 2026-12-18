let isSavingClassement = false;
let classementSyncStatus = "";

function setClassementSavingState(saving, statusText = "") {
    isSavingClassement = !!saving;
    classementSyncStatus = statusText || "";
    renderClassementUI();
}

function recomputeReverseRankingsForSNGTable(tableId) {
    const tIdStr = String(tableId);
    const seats = (tablesGenerees && tablesGenerees[tIdStr]) ? tablesGenerees[tIdStr] : [];
    const activePlayers = seats.filter(s => s.player !== null).map(s => s.player);

    const tableElims = joueursEliminesHistorique.filter(item => String(item.origTableId) === tIdStr);
    const totalTablePlayers = Math.max(
        seats.length,
        activePlayers.length + tableElims.length
    );

    if (totalTablePlayers <= 0) return;

    const sortedElims = [...tableElims].sort((a, b) => {
        const rankA = Number(a.classement) || 0;
        const rankB = Number(b.classement) || 0;
        return rankB - rankA;
    });

    let nextRank = totalTablePlayers;
    sortedElims.forEach(item => {
        if (item.classement === 1 && activePlayers.length === 0) {
            item.classement = 1;
        } else {
            item.classement = Math.max(1, nextRank);
            nextRank--;
        }
    });
}

function recomputeAllReverseRankings() {
    const tour = getActiveTournoi();
    const isSNG = (tour && tour.type === 'SNG');

    if (isSNG) {
        const tableIds = new Set();
        if (tablesGenerees) {
            Object.keys(tablesGenerees).forEach(id => tableIds.add(String(id)));
        }
        joueursEliminesHistorique.forEach(item => {
            if (item.origTableId) tableIds.add(String(item.origTableId));
        });
        tableIds.forEach(tId => recomputeReverseRankingsForSNGTable(tId));
        return;
    }

    const uniquesMap = new Map();
    joueursEliminesHistorique.forEach(item => {
        if (!uniquesMap.has(item.joueur)) {
            uniquesMap.set(item.joueur, item);
        }
    });
    const sorted = Array.from(uniquesMap.values()).sort((a, b) => a.classement - b.classement);
    let actifsRestants = 0;
    if (tablesGenerees) {
        for (const seats of Object.values(tablesGenerees)) {
            actifsRestants += seats.filter(s => s.player !== null).length;
        }
    }
    const rangDepart = actifsRestants + 1;
    sorted.forEach((item, idx) => {
        item.classement = rangDepart + idx;
    });
    joueursEliminesHistorique = sorted;
}

function renderClassementUI() {
    const container = document.getElementById('classement-container');
    container.innerHTML = '';

    const tour = getActiveTournoi();
    const isSNG = (tour && tour.type === 'SNG');
    const canDragNow = !!(isMaster && !isSavingClassement);

    const statusBanner = isSavingClassement
        ? `<div class="alert alert-action" style="margin-bottom:1rem;">🔒 ${classementSyncStatus || "Enregistrement du classement en cours sur le serveur..."}</div>`
        : '';

    if (isSNG) {
        if (!tablesGenerees && joueursEliminesHistorique.length === 0) {
            container.innerHTML = `${statusBanner}<p class="muted-text" style="font-style:italic;">Aucune table générée pour ce SNG.</p>`;
            return;
        }

        let tablesIds = new Set();
        if (tablesGenerees) {
            Object.keys(tablesGenerees).forEach(id => tablesIds.add(String(id)));
        }
        joueursEliminesHistorique.forEach(item => {
            if (item.origTableId) tablesIds.add(String(item.origTableId));
        });

        let html = `${statusBanner}<p class="muted-text" style="font-size:0.75rem; margin-bottom:1rem;">Classement à rebours par table. Glissez-déposez un joueur uniquement au sein de <b>sa propre table</b> pour ajuster son rang.</p>`;

        Array.from(tablesIds).sort((a, b) => Number(a) - Number(b)).forEach(tNum => {
            let eliminesTable = joueursEliminesHistorique.filter(item => String(item.origTableId) === String(tNum));
            eliminesTable.sort((a, b) => a.classement - b.classement);
            const tColor = getTableColor(tNum);
            const tablePill = (typeof buildTableBadgeHtml === 'function')
                ? buildTableBadgeHtml(tNum, '', { compact: true })
                : `<span style="color:${tColor}; font-weight:800;">${getTableDisplayName(tNum)}</span>`;

            html += `<div class="card" style="margin-bottom:1rem; border-left: 4px solid ${tColor};">
                <h3 class="gold-heading" style="margin-top:0; font-size:1.05rem; display:flex; align-items:center; gap:0.45rem; flex-wrap:wrap;">${tablePill} <span>- Classement</span></h3>`;

            if (eliminesTable.length === 0) {
                html += `<p class="muted-text" style="font-style:italic; font-size:0.875rem;">Aucun joueur classé sur cette table pour le moment.</p>`;
            } else {
                html += `<div style="margin-top:0.5rem;">`;
                eliminesTable.forEach(item => {
                    const safePlayer = item.joueur.replace(/'/g, "\\'");
                    const draggableAttr = canDragNow
                        ? `draggable="true" ondragstart="onDragClassementStart(event, '${safePlayer}')" ondragend="onDragClassementEnd()" ondragover="onDragClassementOver(event)" ondragleave="onDragClassementLeave(event)" ondrop="onDropClassement(event, '${safePlayer}')"`
                        : `draggable="false"`;
                    const rankBadge = item.classement === 1 ? `🏆 #1` : `#${item.classement}`;
                    const isMe = isCurrentUserPseudo(item.joueur);
                    const meClass = isMe ? ' current-user-highlight' : '';
                    const nameClass = isMe ? ' class="current-user-name"' : '';
                    const meBadge = isMe ? '<span class="current-user-tag">Moi</span>' : '';
                    const lockedStyle = isSavingClassement ? 'opacity:0.55; cursor:not-allowed;' : '';
                    const hintText = isSavingClassement
                        ? 'Enregistrement...'
                        : (isMaster ? 'Glisser (même table)' : '');

                    html += `
                        <div class="classement-item${meClass} ${canDragNow ? '' : 'no-drag'}" style="${lockedStyle}" ${draggableAttr}>
                            <span class="gold-heading" style="font-weight:bold; width:55px;">${rankBadge}</span>
                            <span style="flex-grow:1; font-weight:500;"><span${nameClass}>${item.joueur}</span>${meBadge}</span>
                            <span class="muted-text" style="font-size:0.75rem;">${hintText}</span>
                        </div>
                    `;
                });
                html += `</div>`;
            }
            html += `</div>`;
        });
        container.innerHTML = html;
        return;
    }

    const uniquesMap = new Map();
    joueursEliminesHistorique.forEach(item => {
        if (!uniquesMap.has(item.joueur)) {
            uniquesMap.set(item.joueur, item);
        }
    });
    let eliminesTries = Array.from(uniquesMap.values()).sort((a, b) => a.classement - b.classement);

    if (eliminesTries.length === 0) {
        container.innerHTML = `${statusBanner}<p class="muted-text" style="font-style:italic;">Aucun joueur éliminé pour le moment.</p>`;
        return;
    }

    let mttHtml = `${statusBanner}<p class="muted-text" style="font-size:0.75rem; margin-bottom:1rem;">Classés du mieux placé au moins bien placé. Glissez-déposez pour réajuster l'ordre si besoin.</p>`;
    eliminesTries.forEach((item) => {
        const safePlayer = item.joueur.replace(/'/g, "\\'");
        const draggableAttr = canDragNow
            ? `draggable="true" ondragstart="onDragClassementStart(event, '${safePlayer}')" ondragend="onDragClassementEnd()" ondragover="onDragClassementOver(event)" ondragleave="onDragClassementLeave(event)" ondrop="onDropClassement(event, '${safePlayer}')"`
            : `draggable="false"`;
        const rankBadge = item.classement === 1 ? `🏆 #1` : `#${item.classement}`;
        const isMe = isCurrentUserPseudo(item.joueur);
        const meClass = isMe ? ' current-user-highlight' : '';
        const nameClass = isMe ? ' class="current-user-name"' : '';
        const meBadge = isMe ? '<span class="current-user-tag">Moi</span>' : '';
        const lockedStyle = isSavingClassement ? 'opacity:0.55; cursor:not-allowed;' : '';
        const hintText = isSavingClassement
            ? 'Enregistrement...'
            : (isMaster ? 'Glisser pour réordonner' : '');

        mttHtml += `
            <div class="classement-item${meClass} ${canDragNow ? '' : 'no-drag'}" style="${lockedStyle}" ${draggableAttr}>
                <span class="gold-heading" style="font-weight:bold; width:55px;">${rankBadge}</span>
                <span style="flex-grow:1; font-weight:500;"><span${nameClass}>${item.joueur}</span>${meBadge}</span>
                <span class="muted-text" style="font-size:0.75rem;">${hintText}</span>
            </div>
        `;
    });
    container.innerHTML = mttHtml;
}

function onDragClassementStart(event, playerName) {
    if (!isMaster || isSavingClassement) {
        if (event) event.preventDefault();
        return;
    }
    isDraggingClassement = true;
    draggedPlayerName = playerName;
    if (event && event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', playerName);
    }
}

function onDragClassementOver(event) {
    if (!isMaster || isSavingClassement || !isDraggingClassement || !draggedPlayerName) {
        if (event) {
            event.preventDefault();
            if (event.dataTransfer) {
                event.dataTransfer.dropEffect = 'none';
            }
        }
        return;
    }
    if (event) {
        event.preventDefault();
        if (event.dataTransfer) {
            event.dataTransfer.dropEffect = 'move';
        }
        if (event.currentTarget && event.currentTarget.classList) {
            event.currentTarget.classList.add('drag-over');
        }
    }
}

function onDragClassementLeave(event) {
    if (event && event.currentTarget && event.currentTarget.classList) {
        event.currentTarget.classList.remove('drag-over');
    }
}

function onDragClassementEnd() {
    isDraggingClassement = false;
    draggedPlayerName = null;
    document.querySelectorAll('.classement-item.drag-over').forEach(el => {
        el.classList.remove('drag-over');
    });
}

async function onDropClassement(event, targetPlayerName) {
    if (event) {
        event.preventDefault();
        if (event.currentTarget && event.currentTarget.classList) {
            event.currentTarget.classList.remove('drag-over');
        }
    }
    isDraggingClassement = false;

    if (isSavingClassement) {
        draggedPlayerName = null;
        return;
    }

    if (!draggedPlayerName || draggedPlayerName === targetPlayerName || !checkMastershipBeforeAction()) {
        draggedPlayerName = null;
        return;
    }

    const tour = getActiveTournoi();
    const isSNG = (tour && tour.type === 'SNG');

    const uniquesMap = new Map();
    joueursEliminesHistorique.forEach(item => {
        if (!uniquesMap.has(item.joueur)) {
            uniquesMap.set(item.joueur, { ...item });
        }
    });
    const allItems = Array.from(uniquesMap.values());

    const srcItem = allItems.find(i => i.joueur === draggedPlayerName);
    const dstItem = allItems.find(i => i.joueur === targetPlayerName);
    draggedPlayerName = null;

    if (!srcItem || !dstItem) return;

    const snapshotElimines = JSON.parse(JSON.stringify(joueursEliminesHistorique));

    try {
        if (isSNG) {
            if (String(srcItem.origTableId) !== String(dstItem.origTableId)) {
                alert("❌ En mode SNG, le glisser-déposer n'est autorisé qu'à l'intérieur de la même table.");
                return;
            }

            const tableId = String(srcItem.origTableId);
            let tableList = allItems
                .filter(i => String(i.origTableId) === tableId)
                .sort((a, b) => a.classement - b.classement);

            const fromIdx = tableList.findIndex(i => i.joueur === srcItem.joueur);
            const toIdx = tableList.findIndex(i => i.joueur === dstItem.joueur);
            if (fromIdx === -1 || toIdx === -1) return;

            const [moved] = tableList.splice(fromIdx, 1);
            tableList.splice(toIdx, 0, moved);

            const existingRanks = tableList.map(i => Number(i.classement) || 0).sort((a, b) => a - b);
            tableList.forEach((item, idx) => {
                item.classement = existingRanks[idx] || (idx + 1);
            });

            const otherItems = allItems.filter(i => String(i.origTableId) !== tableId);
            joueursEliminesHistorique = [...otherItems, ...tableList];

            setClassementSavingState(true, `Enregistrement du classement de ${getTableDisplayName(tableId)}...`);

            if (typeof buildSaveStatePayload === 'function' && typeof cancelDebouncedSaveState === 'function' && typeof enqueuePostRequest === 'function') {
                cancelDebouncedSaveState(activeTournoiId);
                const statePayload = buildSaveStatePayload();
                if (statePayload) enqueuePostRequest(statePayload);
            } else if (typeof saveGameStateToSheet === 'function') {
                saveGameStateToSheet();
                if (typeof flushDebouncedSaveState === 'function') {
                    await flushDebouncedSaveState();
                }
            }

            if (scriptUrl && activeTournoiId) {
                const classementMap = {};
                tableList.forEach(item => { classementMap[item.joueur] = item.classement; });
                enqueuePostRequest({
                    tournoiId: activeTournoiId,
                    action: "updateClassementBatch",
                    masterToken: masterToken,
                    tableNum: tableId,
                    classementMap: classementMap
                });
                if (typeof flushPendingQueue === 'function') {
                    await flushPendingQueue();
                }
            }
            return;
        }

        let eliminesTries = allItems.sort((a, b) => a.classement - b.classement);
        const fromIndex = eliminesTries.findIndex(i => i.joueur === srcItem.joueur);
        const toIndex = eliminesTries.findIndex(i => i.joueur === dstItem.joueur);
        if (fromIndex === -1 || toIndex === -1) return;

        const [movedItem] = eliminesTries.splice(fromIndex, 1);
        eliminesTries.splice(toIndex, 0, movedItem);

        let actifsRestants = 0;
        if (tablesGenerees) {
            for (const seats of Object.values(tablesGenerees)) {
                actifsRestants += seats.filter(s => s.player !== null).length;
            }
        }
        const rangDepart = actifsRestants + 1;

        eliminesTries.forEach((item, idx) => {
            item.classement = rangDepart + idx;
        });

        joueursEliminesHistorique = eliminesTries;
        setClassementSavingState(true, "Enregistrement du classement du tournoi...");

        if (typeof buildSaveStatePayload === 'function' && typeof cancelDebouncedSaveState === 'function' && typeof enqueuePostRequest === 'function') {
            cancelDebouncedSaveState(activeTournoiId);
            const statePayload = buildSaveStatePayload();
            if (statePayload) enqueuePostRequest(statePayload);
        } else if (typeof saveGameStateToSheet === 'function') {
            saveGameStateToSheet();
            if (typeof flushDebouncedSaveState === 'function') {
                await flushDebouncedSaveState();
            }
        }

        let classementMap = {};
        joueursEliminesHistorique.forEach(item => {
            classementMap[item.joueur] = item.classement;
        });

        if (scriptUrl && activeTournoiId) {
            enqueuePostRequest({
                tournoiId: activeTournoiId,
                action: "updateClassementBatch",
                masterToken: masterToken,
                classementMap: classementMap
            });
            if (typeof flushPendingQueue === 'function') {
                await flushPendingQueue();
            }
        }
    } catch (err) {
        console.error("Erreur lors de la synchronisation du classement :", err);
        joueursEliminesHistorique = snapshotElimines;
        alert("⚠️ Impossible d'enregistrer le nouvel ordre du classement. L'ordre précédent a été rétabli.");
    } finally {
        setClassementSavingState(false, "");
    }
}

function renderClassementGeneralMTTUI() {
    const container = document.getElementById('general-container-mtt');
    const data = appData.classementGeneralMTT || [];

    if (data.length === 0) {
        container.innerHTML = `<p class="muted-text" style="font-style:italic;">Aucune donnée de classement général MTT disponible.</p>`;
        return;
    }

    let html = `
        <table class="table-general">
            <thead>
                <tr>
                    <th style="width:60px;">Place</th>
                    <th>Pseudo</th>
                    <th style="text-align:center;">Points</th>
                    <th style="text-align:center;">Points Tous</th>
                    <th style="text-align:center;">Win</th>
                    <th style="text-align:center;">ITM</th>
                    <th style="text-align:center;">Participations</th>
                </tr>
            </thead>
            <tbody>
    `;

    data.forEach((row) => {
        const isMe = isCurrentUserPseudo(row.joueur);
        const rowClass = isMe ? ' class="current-user-highlight"' : '';
        const nameClass = isMe ? ' class="current-user-name"' : '';
        const meBadge = isMe ? '<span class="current-user-tag">Moi</span>' : '';

        html += `
            <tr${rowClass}>
                <td class="gold-heading" style="font-weight:bold;">#${row.classement}</td>
                <td style="font-weight:500;"><span${nameClass}>${row.joueur}</span>${meBadge}</td>
                <td class="stat-accent-green" style="text-align:center;">${row.points}</td>
                <td class="stat-accent-blue" style="text-align:center;">${row.pointsTous}</td>
                <td style="text-align:center;">${row.win}</td>
                <td style="text-align:center;">${row.itm}</td>
                <td style="text-align:center;">${row.participations}</td>
            </tr>
        `;
    });

    html += `</tbody></table>`;
    container.innerHTML = html;
}

function renderClassementGeneralSNGUI() {
    const container = document.getElementById('general-container-sng');
    const data = appData.classementGeneralSNG || [];

    if (data.length === 0) {
        container.innerHTML = `<p class="muted-text" style="font-style:italic;">Aucune donnée de classement général SNG disponible.</p>`;
        return;
    }

    let html = `
        <table class="table-general">
            <thead>
                <tr>
                    <th style="width:60px;">Place</th>
                    <th>Pseudo</th>
                    <th style="text-align:center;">Points</th>
                    <th style="text-align:center;">Points Tous</th>
                    <th style="text-align:center;">Win</th>
                    <th style="text-align:center;">ITM</th>
                    <th style="text-align:center;">Participations</th>
                </tr>
            </thead>
            <tbody>
    `;

    data.forEach((row) => {
        const isMe = isCurrentUserPseudo(row.joueur);
        const rowClass = isMe ? ' class="current-user-highlight"' : '';
        const nameClass = isMe ? ' class="current-user-name"' : '';
        const meBadge = isMe ? '<span class="current-user-tag">Moi</span>' : '';

        html += `
            <tr${rowClass}>
                <td class="gold-heading" style="font-weight:bold;">#${row.classement}</td>
                <td style="font-weight:500;"><span${nameClass}>${row.joueur}</span>${meBadge}</td>
                <td class="stat-accent-green" style="text-align:center;">${row.points}</td>
                <td class="stat-accent-blue" style="text-align:center;">${row.pointsTous}</td>
                <td style="text-align:center;">${row.win}</td>
                <td style="text-align:center;">${row.itm}</td>
                <td style="text-align:center;">${row.participations}</td>
            </tr>
        `;
    });

    html += `</tbody></table>`;
    container.innerHTML = html;
}
