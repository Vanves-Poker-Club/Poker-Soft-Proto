function isHCTournamentIdClient(tournoiId) {
    return String(tournoiId || "").trim().toLowerCase().startsWith("hc_");
}

function populateJoueursDropdown(selectedJoueur = "") {
    const selJ = document.getElementById('select-joueur');
    if (!selJ) return;
    selJ.innerHTML = '<option value="" disabled selected>-- Sélectionnez un joueur --</option>';
    const joueursTries = [...appData.joueurs].sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' }));
    joueursTries.forEach(j => {
        const isSel = (selectedJoueur && j === selectedJoueur) ? 'selected' : '';
        selJ.innerHTML += `<option value="${j}" ${isSel}>${j}</option>`;
    });
    if (selectedJoueur) {
        selJ.value = selectedJoueur;
    }
}

function populateDropdowns() {
    populateJoueursDropdown();

    const selT = document.getElementById('select-tournoi');
    if (!selT) return;

    const currentDomValue = selT.value;
    const tournoiIdsValides = new Set((appData.tournois || []).map(t => String(t.id)));

    if (currentDomValue && tournoiIdsValides.has(String(currentDomValue))) {
        activeTournoiId = currentDomValue;
    } else if (!activeTournoiId || !tournoiIdsValides.has(String(activeTournoiId))) {
        activeTournoiId = appData.prochainTournoiId || (appData.tournois[0] ? appData.tournois[0].id : null);
    }

    selT.innerHTML = '';
    (appData.tournois || []).forEach(t => {
        const isSelected = (String(t.id) === String(activeTournoiId)) ? 'selected' : '';
        selT.innerHTML += `<option value="${t.id}" ${isSelected}>${t.displayLabel}</option>`;
    });

    if (activeTournoiId) {
        selT.value = activeTournoiId;
    }

    updateInscritsUI();
}

function getSelectedTournoiId() {
    const selT = document.getElementById('select-tournoi');
    if (selT && selT.value) {
        activeTournoiId = selT.value;
    }
    return activeTournoiId;
}

function onTournoiChange() {
    activeTournoiId = document.getElementById('select-tournoi').value;

    if (appData.allStates && appData.allStates[activeTournoiId]) {
        restoreGameState(appData.allStates[activeTournoiId]);
    } else {
        resetLocalState();
    }
    updateInscritsUI();
    checkTournoiLockStatus();
}

function onToggleBlockLastMinute(checkbox) {
    if (!checkMastershipBeforeAction()) {
        checkbox.checked = !checkbox.checked;
        return;
    }
    bloquerLastMinute = checkbox.checked;
    saveGameStateToSheet();
}

async function ouvrirModalAjoutJoueur() {
    if (!hasValidSession12h()) {
        showLoginGate('spectator', 'Veuillez vous connecter pour ajouter un joueur.');
        return;
    }

    const tournoiCibleId = getSelectedTournoiId();
    const isHC = isHCTournamentIdClient(tournoiCibleId);
    const clubPassword = getStoredClubPassword();

    const nomNouveau = prompt(
        isHC
            ? "Entrez le pseudo de l'invité (Hors Championnat) :"
            : "Entrez le pseudo du nouveau joueur :"
    );
    if (!nomNouveau || nomNouveau.trim() === "") return;

    const cleanNom = nomNouveau.trim();
    if (!isHC && appData.joueurs.includes(cleanNom)) {
        alert("Ce joueur existe déjà dans la liste.");
        return;
    }

    if (tournoiCibleId) {
        activeTournoiId = tournoiCibleId;
        const selT = document.getElementById('select-tournoi');
        if (selT) selT.value = tournoiCibleId;
    }

    if (isHC) {
        if (!appData.inscriptions[tournoiCibleId]) appData.inscriptions[tournoiCibleId] = {};
        if (Array.isArray(appData.inscriptions[tournoiCibleId])) {
            if (!appData.inscriptions[tournoiCibleId].includes(cleanNom)) {
                appData.inscriptions[tournoiCibleId].push(cleanNom);
            }
        } else {
            appData.inscriptions[tournoiCibleId][cleanNom] = { present: false, isGuest: true };
        }
        lastLocalInscriptionTime = Date.now();
        updateInscritsUI();

        if (scriptUrl) {
            enqueuePostRequest({
                action: "ajouterInvite",
                tournoiId: tournoiCibleId,
                joueur: cleanNom,
                isGuest: true,
                token: sessionToken,
                clubPassword: clubPassword,
                masterToken: isMaster ? sessionToken : null
            });
        }
        return;
    }

    appData.joueurs.push(cleanNom);
    appData.joueurs.sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' }));

    populateJoueursDropdown(cleanNom);

    inscrireJoueurDirectSurTournoi(cleanNom, tournoiCibleId, clubPassword, false);

    if (scriptUrl) {
        enqueuePostRequest({
            action: "ajouterJoueur",
            tournoiId: tournoiCibleId,
            token: sessionToken,
            clubPassword: clubPassword,
            masterToken: isMaster ? sessionToken : null,
            joueur: cleanNom
        });
    }
}

function inscrireJoueurDirectSurTournoi(joueur, targetTournoiId, clubPassword, isGuest = false) {
    const tournoiCible = targetTournoiId || getSelectedTournoiId();
    if (!joueur || !tournoiCible) return;

    const guestFlag = Boolean(isGuest || isHCTournamentIdClient(tournoiCible));

    if (!appData.inscriptions[tournoiCible]) appData.inscriptions[tournoiCible] = {};
    const tournoiInsc = appData.inscriptions[tournoiCible];

    if (Array.isArray(tournoiInsc)) {
        if (!tournoiInsc.includes(joueur)) appData.inscriptions[tournoiCible].push(joueur);
    } else {
        appData.inscriptions[tournoiCible][joueur] = { present: false, isGuest: guestFlag };
    }

    lastLocalInscriptionTime = Date.now();
    activeTournoiId = tournoiCible;
    const selT = document.getElementById('select-tournoi');
    if (selT) selT.value = tournoiCible;
    updateInscritsUI();

    if (scriptUrl) {
        enqueuePostRequest({
            tournoiId: tournoiCible,
            joueur: joueur,
            action: "inscrire",
            isGuest: guestFlag,
            token: sessionToken,
            clubPassword: clubPassword,
            masterToken: isMaster ? sessionToken : null
        });
    }
}

function isCurrentUserPseudo(playerName) {
    if (!playerName || typeof currentUserPseudo === 'undefined' || !currentUserPseudo) {
        return false;
    }
    const normPlayer = String(playerName)
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .trim();
    const normCurrent = String(currentUserPseudo)
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .trim();
    return !!normPlayer && normPlayer === normCurrent;
}

function updateInscritsUI() {
    const currentTournoiId = getSelectedTournoiId();
    const list = document.getElementById('list-inscrits');
    list.innerHTML = '';
    const tournoiInsc = appData.inscriptions[currentTournoiId] || {};

    let inscritsNoms = Array.isArray(tournoiInsc) ? [...tournoiInsc] : Object.keys(tournoiInsc);
    inscritsNoms.sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' }));

    inscritsNoms.forEach(j => {
        const info = (typeof tournoiInsc[j] === 'object' && tournoiInsc[j] !== null) ? tournoiInsc[j] : { present: false };
        const isPresent = info.present;
        const badgeClass = isPresent ? "badge badge-present" : "badge badge-absent";
        const badgeText = isPresent ? "Présent" : "Absent";
        const safePlayer = j.replace(/'/g, "\\'");
        const isMe = isCurrentUserPseudo(j);
        const rowClass = isMe ? ' class="current-user-highlight" style="padding-left:0.5rem; padding-right:0.5rem; border-radius:0.25rem;"' : '';
        const nameClass = isMe ? ' class="current-user-name"' : '';
        const meBadge = isMe ? '<span class="current-user-tag">Moi</span>' : '';

        list.innerHTML += `
            <li${rowClass}>
                <span><span${nameClass}>${j}</span>${meBadge}</span>
                <div style="display:flex; gap:0.5rem; align-items:center;">
                    <span class="${badgeClass}" onclick="togglePresence('${safePlayer}')">${badgeText}</span>
                    <button type="button" onclick="demanderAuthClubEtDesinscrire('${safePlayer}')" style="background:#e11d48; color:white; border:none; padding:0.25rem 0.5rem; border-radius:0.25rem; font-size:0.75rem; width:auto; margin:0;" title="Désinscrire">✕</button>
                </div>
            </li>
        `;
    });
    document.getElementById('count-inscrits').innerText = inscritsNoms.length;
    renderTablesUI();
}

function formaterTitreTournoiWhatsApp(tournoiObj, fallbackText) {
    const raw = (tournoiObj && tournoiObj.displayLabel) ? tournoiObj.displayLabel : (fallbackText || "");
    const dateMatch = raw.match(/(\d{2}\/\d{2}\/\d{4})/);
    if (dateMatch) {
        const dateStr = dateMatch[1];
        const idx = raw.lastIndexOf(dateStr);
        const beforeDate = raw.slice(0, idx);
        const afterDate = raw.slice(idx + dateStr.length);
        return `${beforeDate}*${dateStr}*${afterDate}`;
    }
    return raw;
}

function normaliserUrlHyperlienWhatsApp(rawHref) {
    let url = (rawHref || window.location.href || "").split('#')[0].split('?')[0].trim();
    if (url && !/^https?:\/\//i.test(url)) {
        url = `https://${url}`;
    }
    return url;
}

async function copierListeInscritsWhatsApp() {
    const currentTournoiId = getSelectedTournoiId();
    const tournoi = (appData.tournois || []).find(t => String(t.id) === String(currentTournoiId));
    const selT = document.getElementById('select-tournoi');
    const fallbackLabel = (selT && selT.selectedOptions && selT.selectedOptions[0])
        ? selT.selectedOptions[0].text
        : (currentTournoiId || "");
    const tournoiFormate = formaterTitreTournoiWhatsApp(tournoi, fallbackLabel);

    const tournoiInsc = appData.inscriptions[currentTournoiId] || {};
    const inscritsNoms = (Array.isArray(tournoiInsc) ? [...tournoiInsc] : Object.keys(tournoiInsc))
        .sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' }));

    const appUrl = normaliserUrlHyperlienWhatsApp(window.location.href);
    const listeTexte = inscritsNoms.length > 0
        ? inscritsNoms.join('\n')
        : "(Aucun inscrit pour le moment)";

    const message = [
        `♠️ *Inscriptions pour le tournoi ${tournoiFormate} ♥️*`,
        ``,
        `♣️ Pour s'inscrire, suivez le lien : ♦️`,
        `${appUrl}`,
        ``,
        `*Nombre d'inscrits : ${inscritsNoms.length}*`,
        listeTexte
    ].join('\n');

    let copieReussie = false;
    if (navigator.clipboard && window.isSecureContext) {
        try {
            await navigator.clipboard.writeText(message);
            copieReussie = true;
        } catch (e) {}
    }

    if (!copieReussie) {
        const textarea = document.createElement('textarea');
        textarea.value = message;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        try {
            copieReussie = document.execCommand('copy');
        } catch (e) {}
        document.body.removeChild(textarea);
    }

    const btn = document.getElementById('btn-copy-inscrits');
    if (btn && copieReussie) {
        const originalText = btn.innerText;
        btn.innerText = '✅ Copié !';
        btn.style.opacity = '1';
        setTimeout(() => {
            btn.innerText = originalText;
            btn.style.opacity = '0.8';
        }, 2000);
    } else if (!copieReussie) {
        alert("Impossible de copier automatiquement. Voici le texte :\n\n" + message);
    }
}

async function inscrireJoueur() {
    if (!hasValidSession12h()) {
        showLoginGate('spectator', 'Veuillez vous connecter pour vous inscrire.');
        return;
    }

    const tournoiCibleId = getSelectedTournoiId();
    const joueur = document.getElementById('select-joueur').value;
    if (!joueur) {
        alert("Veuillez sélectionner un joueur dans la liste.");
        return;
    }

    if (!appData.inscriptions[tournoiCibleId]) appData.inscriptions[tournoiCibleId] = {};
    const tournoiInsc = appData.inscriptions[tournoiCibleId];
    const isAlreadyInscrit = Array.isArray(tournoiInsc) ? tournoiInsc.includes(joueur) : tournoiInsc.hasOwnProperty(joueur);

    if (isAlreadyInscrit) {
        alert(`${joueur} est déjà inscrit à ce tournoi.`);
        return;
    }

    const clubPassword = getStoredClubPassword();
    lastLocalInscriptionTime = Date.now();

    if (tablesGenerees !== null) {
        if (bloquerLastMinute) {
            alert("❌ Les inscriptions de dernière minute sont bloquées pour ce tournoi.");
            return;
        }
        if (!checkMastershipBeforeAction()) return;
        inscrireDerniereMinute(joueur, clubPassword);
    } else {
        inscrireJoueurDirectSurTournoi(joueur, tournoiCibleId, clubPassword, isHCTournamentIdClient(tournoiCibleId));
    }
    document.getElementById('select-joueur').selectedIndex = 0;
}

async function desinscrireJoueurAction() {
    if (!hasValidSession12h()) {
        showLoginGate('spectator', 'Veuillez vous connecter pour gérer les inscriptions.');
        return;
    }

    const tournoiCibleId = getSelectedTournoiId();
    const joueur = document.getElementById('select-joueur').value;
    if (!joueur) {
        alert("Veuillez sélectionner un joueur dans la liste.");
        return;
    }

    if (!appData.inscriptions[tournoiCibleId]) appData.inscriptions[tournoiCibleId] = {};
    const tournoiInsc = appData.inscriptions[tournoiCibleId];
    const isAlreadyInscrit = Array.isArray(tournoiInsc) ? tournoiInsc.includes(joueur) : tournoiInsc.hasOwnProperty(joueur);

    if (!isAlreadyInscrit) {
        alert(`${joueur} n'est pas inscrit à ce tournoi.`);
        return;
    }

    const clubPassword = getStoredClubPassword();
    lastLocalInscriptionTime = Date.now();
    desinscrireJoueurDirect(joueur, clubPassword);
    document.getElementById('select-joueur').selectedIndex = 0;
}

async function inscrireJoueurWithPassword(clubPassword, targetTournoiId = null) {
    const joueur = document.getElementById('select-joueur').value;
    const tournoiCible = targetTournoiId || getSelectedTournoiId();
    inscrireJoueurDirectSurTournoi(joueur, tournoiCible, clubPassword, isHCTournamentIdClient(tournoiCible));
}

async function demanderAuthClubEtDesinscrire(joueur) {
    if (!hasValidSession12h()) {
        showLoginGate('spectator', 'Veuillez vous connecter pour désinscrire un joueur.');
        return;
    }
    const clubPassword = getStoredClubPassword();
    desinscrireJoueurDirect(joueur, clubPassword);
}

function inscrireDerniereMinute(joueur, clubPassword) {
    const tournoiCibleId = getSelectedTournoiId();
    const isHC = isHCTournamentIdClient(tournoiCibleId);
    if (!appData.inscriptions[tournoiCibleId]) appData.inscriptions[tournoiCibleId] = {};
    appData.inscriptions[tournoiCibleId][joueur] = { present: true, isGuest: isHC };
    totalJoueursInitial++;
    lastLocalInscriptionTime = Date.now();

    let plusPetiteTableId = null;
    let minJoueurs = Infinity;

    for (const [tId, seats] of Object.entries(tablesGenerees)) {
        const actifsCount = seats.filter(s => s.player !== null).length;
        const capaciteTable = seats.length;
        if (actifsCount < capaciteTable && actifsCount < minJoueurs) {
            minJoueurs = actifsCount;
            plusPetiteTableId = tId;
        }
    }

    if (plusPetiteTableId !== null) {
        const siegeLibre = tablesGenerees[plusPetiteTableId].find(s => s.player === null);
        if (siegeLibre) {
            siegeLibre.player = joueur;
            alert(`✅ ${joueur} a été ajouté à ${getTableDisplayName(plusPetiteTableId)} (Siège ${siegeLibre.seat}).`);
        }
    } else {
        const choix = prompt(`⚠️ Toutes les tables sont pleines !\n\nChoisissez une option :\n1. Réagencer les tables.\n2. Accepter en extra exceptionnel.\n3. Refuser l'inscription.\n\nTapez 1, 2 ou 3 :`, "1");

        if (choix === "1") {
            let tousActifs = [joueur];
            for (const seats of Object.values(tablesGenerees)) {
                seats.forEach(s => { if (s.player) tousActifs.push(s.player); });
            }
            repartirTablesRecalculees(tousActifs);
            alert(`🔄 Tables réagencées pour intégrer ${joueur}.`);
        } else if (choix === "2") {
            let cibleExtraId = null;
            let minActifs = Infinity;
            for (const [tId, seats] of Object.entries(tablesGenerees)) {
                const actifs = seats.filter(s => s.player !== null).length;
                if (seats.length < 9 && actifs < minActifs) {
                    minActifs = actifs;
                    cibleExtraId = tId;
                }
            }
            if (!cibleExtraId) {
                const ids = Object.keys(tablesGenerees);
                cibleExtraId = ids.reduce((best, id) => {
                    const cBest = tablesGenerees[best].filter(s => s.player !== null).length;
                    const cCur = tablesGenerees[id].filter(s => s.player !== null).length;
                    return cCur < cBest ? id : best;
                }, ids[0]);
            }
            const nextSeatNum = tablesGenerees[cibleExtraId].length + 1;
            tablesGenerees[cibleExtraId].push({ seat: nextSeatNum, player: joueur });
            alert(`➕ ${joueur} accepté en extra sur ${getTableDisplayName(cibleExtraId)} (Siège ${nextSeatNum}).`);
        } else {
            if (Array.isArray(appData.inscriptions[tournoiCibleId])) {
                appData.inscriptions[tournoiCibleId] = appData.inscriptions[tournoiCibleId].filter(x => x !== joueur);
            } else {
                delete appData.inscriptions[tournoiCibleId][joueur];
            }
            totalJoueursInitial--;
            alert(`❌ Inscription refusée.`);
            return;
        }
    }

    updateInscritsUI();
    saveGameStateToSheet();

    if (scriptUrl && tournoiCibleId) {
        enqueuePostRequest({
            tournoiId: tournoiCibleId,
            joueur: joueur,
            action: "inscrire",
            isGuest: isHC,
            token: sessionToken,
            clubPassword: clubPassword,
            masterToken: isMaster ? sessionToken : null
        });
        enqueuePostRequest({ tournoiId: tournoiCibleId, joueur: joueur, action: "present", present: true, token: sessionToken, masterToken: isMaster ? sessionToken : null });
    }
}

function desinscrireJoueurDirect(joueur, clubPassword) {
    const tournoiCibleId = getSelectedTournoiId();
    const isTournoiStarted = tablesGenerees !== null;

    if (isTournoiStarted && !isMaster) {
        alert("❌ Le tournoi a déjà démarré. Seul le Directeur du tournoi peut retirer un joueur.");
        return;
    }

    if (isTournoiStarted) {
        let trouveTable = false;
        for (const [tId, seats] of Object.entries(tablesGenerees)) {
            const seatObj = seats.find(s => s.player === joueur);
            if (seatObj) {
                seatObj.player = null;
                trouveTable = true;
                break;
            }
        }
        if (trouveTable) totalJoueursInitial--;
    }

    const tournoiInsc = appData.inscriptions[tournoiCibleId] || {};
    if (Array.isArray(tournoiInsc)) {
        appData.inscriptions[tournoiCibleId] = tournoiInsc.filter(x => x !== joueur);
    } else {
        delete tournoiInsc[joueur];
    }
    lastLocalInscriptionTime = Date.now();

    updateInscritsUI();
    if (isTournoiStarted && isMaster) {
        verifierEtReequilibrer();
        saveGameStateToSheet();
    }

    if (scriptUrl && tournoiCibleId) {
        enqueuePostRequest({
            tournoiId: tournoiCibleId,
            joueur: joueur,
            action: "desinscrire",
            token: sessionToken,
            clubPassword: clubPassword,
            masterToken: isMaster ? sessionToken : null
        });
    }
}

function togglePresence(joueur) {
    if (!hasValidSession12h()) {
        showLoginGate('spectator', 'Veuillez vous connecter pour pointer la présence.');
        return;
    }

    const tournoiCibleId = getSelectedTournoiId();
    if (!appData.inscriptions[tournoiCibleId]) appData.inscriptions[tournoiCibleId] = {};
    const tournoiInsc = appData.inscriptions[tournoiCibleId];

    if (typeof tournoiInsc[joueur] === 'undefined') {
        tournoiInsc[joueur] = { present: true };
    }

    const currentPresent = tournoiInsc[joueur].present || false;
    const newPresent = !currentPresent;
    tournoiInsc[joueur].present = newPresent;
    lastLocalInscriptionTime = Date.now();
    updateInscritsUI();

    if (scriptUrl && tournoiCibleId) {
        enqueuePostRequest({ tournoiId: tournoiCibleId, joueur: joueur, action: "present", present: newPresent, token: sessionToken, masterToken: isMaster ? sessionToken : null });
        if (tablesGenerees !== null && isMaster) {
            saveGameStateToSheet();
        }
    }
}
