// --- GOOGLE APPS SERVICE BACKEND SÉCURISÉ ---

function doGet(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(5000);
  } catch (err) {}

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    
    const sheetJoueurs = ss.getSheetByName("Joueurs");
    let joueurs = [];
    if (sheetJoueurs && sheetJoueurs.getLastRow() >= 2) {
      const dataJoueurs = sheetJoueurs.getRange("A2:A" + sheetJoueurs.getLastRow()).getValues();
      joueurs = dataJoueurs.map(row => row[0]).filter(j => j !== "" && j !== undefined);
    }

    function readCalendar(sheetName, typePrefix) {
      const sheet = ss.getSheetByName(sheetName);
      const list = [];
      if (!sheet) return list;
      const lastRow = sheet.getLastRow();
      if (lastRow < 2) return list;
      for (let i = 2; i <= lastRow; i++) {
        const num = sheet.getRange(i, 1).getValue();
        const dateStr = sheet.getRange(i, 2).getDisplayValue().trim();
        const intitule = sheet.getRange(i, 3).getValue();

        if (num !== "" && intitule !== "") {
          let dateObj = null;
          let dateFormatted = "";

          if (dateStr.includes('/')) {
            const parts = dateStr.split('/');
            if (parts.length === 3) {
              const day = parseInt(parts[0], 10);
              const month = parseInt(parts[1], 10) - 1;
              let year = parseInt(parts[2], 10);
              if (year < 100) year += 2000;
              dateObj = new Date(year, month, day);
              dateFormatted = dateStr;
            }
          }

          const labelPrefix = typePrefix === "mtt" ? "MTT" : "SNG";
          const displayStr = dateFormatted ? `${intitule} - ${dateFormatted}` : `${intitule} (Date non définie)`;

          list.push({
            id: typePrefix + "_" + num.toString(),
            rawId: num.toString(),
            type: labelPrefix,
            intitule: intitule,
            date: dateFormatted,
            displayLabel: `[${labelPrefix}] ${displayStr}`,
            dateObj: dateObj
          });
        }
      }
      return list;
    }

    const mttTournois = readCalendar("Calendrier MTT", "mtt");
    const sngTournois = readCalendar("Calendrier SNG", "sng");
    const tournois = [...mttTournois, ...sngTournois];

    tournois.sort((a, b) => {
      if (a.dateObj && b.dateObj) {
        return a.dateObj.getTime() - b.dateObj.getTime();
      }
      if (a.dateObj) return -1;
      if (b.dateObj) return 1;
      return a.id.localeCompare(b.id);
    });

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    let minDiff = Infinity;
    let prochainTournoiId = null;

    tournois.forEach(t => {
      if (t.dateObj && !isNaN(t.dateObj.getTime())) {
        t.dateObj.setHours(0, 0, 0, 0);
        const diff = t.dateObj.getTime() - today.getTime();
        if (diff >= 0 && diff < minDiff) {
          minDiff = diff;
          prochainTournoiId = t.id;
        }
      }
    });

    if (!prochainTournoiId && tournois.length > 0) {
      prochainTournoiId = tournois[0].id;
    }

    function readStructure(sheetName) {
      let maxJoueursParTable = 6;
      let startingStack = 20000;
      let dureeNiveauMinutesDefaut = 20;
      let structuresDynamiques = {};

      try {
        const sheetStruct = ss.getSheetByName(sheetName);
        if (sheetStruct) {
          const valB2 = sheetStruct.getRange("B2").getValue();
          if (valB2 !== "" && !isNaN(valB2) && Number(valB2) > 0) {
            dureeNiveauMinutesDefaut = parseFloat(valB2);
          }

          const valI3 = sheetStruct.getRange("I3").getValue();
          if (valI3 !== "" && !isNaN(valI3)) {
            maxJoueursParTable = parseInt(valI3, 10);
          }

          const structData = sheetStruct.getDataRange().getValues();
          for (let r = 0; r < structData.length; r++) {
            for (let c = 0; c < structData[r].length; c++) {
              const cellStr = String(structData[r][c]).toLowerCase();
              if (cellStr.includes("starting stack") || cellStr.includes("jetons départ") || cellStr.includes("stack départ")) {
                if (c + 1 < structData[r].length && !isNaN(structData[r][c+1]) && structData[r][c+1] !== "") {
                  startingStack = parseFloat(structData[r][c+1]);
                }
              }
            }
          }

          for (let i = 4; i < structData.length; i++) {
            const row = structData[i];
            const valNiveau = String(row[0]).trim();
            if (valNiveau === "" || valNiveau.toLowerCase() === "total" || valNiveau.toLowerCase() === "moyenne") break;

            const isPause = valNiveau.toLowerCase().includes("pause") || valNiveau.toLowerCase().includes("break");
            const sb = parseFloat(row[1]) || 0;
            const bb = parseFloat(row[2]) || 0;
            const ante = parseFloat(row[3]) || 0;
            
            let indexNiveau = i - 3;
            structuresDynamiques[indexNiveau] = {
              label: isPause ? "Pause" : `Niveau ${valNiveau}`,
              sb: sb,
              bb: bb,
              ante: ante,
              duree: dureeNiveauMinutesDefaut * 60,
              isPause: isPause
            };
          }
        }
      } catch (err) {}

      if (Object.keys(structuresDynamiques).length === 0) {
        structuresDynamiques[1] = { label: "Niveau 1", sb: 25, bb: 50, ante: 25, duree: dureeNiveauMinutesDefaut * 60 };
      }

      return { maxJoueursParTable, startingStack, structures: structuresDynamiques };
    }

    const structMTT = readStructure("Structure MTT");
    const structSNG = readStructure("Structure SNG");

    let sheetInsc = ss.getSheetByName("Inscriptions");
    if (!sheetInsc) {
      sheetInsc = ss.insertSheet("Inscriptions");
      sheetInsc.appendRow(["TournoiID", "Joueur", "Present", "DateInscription"]);
    }
    const dataInsc = sheetInsc.getDataRange().getValues();
    const inscriptions = {};
    
    for (let i = 1; i < dataInsc.length; i++) {
      const tId = dataInsc[i][0].toString();
      const jNom = dataInsc[i][1];
      const isPresent = dataInsc[i][2] === true || String(dataInsc[i][2]).toLowerCase() === "true";
      
      if (tId && jNom) {
        if (!inscriptions[tId]) inscriptions[tId] = {};
        inscriptions[tId][jNom] = { present: isPresent };
        verifierEtAjouterJoueur(ss, jNom, joueurs);
      }
    }

    const mttData = getCachedClassementData(ss, "Classement MTT", mttTournois, "MTT");
    const sngData = getCachedClassementData(ss, "Classement SNG", sngTournois, "SNG");
    
    mttData.classementGeneral.forEach(row => verifierEtAjouterJoueur(ss, row.joueur, joueurs));
    sngData.classementGeneral.forEach(row => verifierEtAjouterJoueur(ss, row.joueur, joueurs));

    const tournoisTermines = { ...mttData.tournoisTermines, ...sngData.tournoisTermines };

    let allStates = {};
    let sheetState = ss.getSheetByName("State");
    if (sheetState) {
      const rawState = sheetState.getRange("A1").getValue();
      if (rawState) {
        try { allStates = JSON.parse(rawState); } catch (e) {}
      }
    }

    const result = {
      serverTime: Date.now(),
      joueurs: joueurs,
      tournois: tournois,
      prochainTournoiId: prochainTournoiId,
      inscriptions: inscriptions,
      maxJoueursParTable: structMTT.maxJoueursParTable,
      startingStack: structMTT.startingStack,
      maxJoueursParTableSNG: structSNG.maxJoueursParTable,
      startingStackSNG: structSNG.startingStack,
      structures: {
        MTT: structMTT.structures,
        SNG: structSNG.structures
      },
      allStates: allStates,
      tournoisTermines: tournoisTermines,
      classementGeneralMTT: mttData.classementGeneral,
      classementGeneralSNG: sngData.classementGeneral
    };

    return ContentService.createTextOutput(JSON.stringify(result))
      .setMimeType(ContentService.MimeType.JSON);

  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ error: err.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ 
      status: "error", 
      message: "Serveur occupé, veuillez réitérer l'action." 
    })).setMimeType(ContentService.MimeType.JSON);
  }

  try {
    const data = JSON.parse(e.postData.contents);
    const tournoiId = data.tournoiId;
    const action = data.action;
    const ss = SpreadsheetApp.getActiveSpreadsheet();

    if (action === "loginMaster") {
      const username = data.username;
      const password = data.password;
      const expectedUser = PropertiesService.getScriptProperties().getProperty('ADMIN_USER') || "BureauVPC";
      const expectedPassword = PropertiesService.getScriptProperties().getProperty('MASTER_PASSWORD');

      if (!expectedPassword) {
        return ContentService.createTextOutput(JSON.stringify({ 
          status: "error", 
          message: "Propriété MASTER_PASSWORD non configurée dans Apps Script." 
        })).setMimeType(ContentService.MimeType.JSON);
      }

      if (username === expectedUser && password === expectedPassword) {
        const masterToken = 'token_master_' + Math.random().toString(36).substr(2, 12);
        PropertiesService.getScriptProperties().setProperty('ACTIVE_MASTER_TOKEN', masterToken);
        return ContentService.createTextOutput(JSON.stringify({ 
          status: "success", 
          masterToken: masterToken 
        })).setMimeType(ContentService.MimeType.JSON);
      } else {
        return ContentService.createTextOutput(JSON.stringify({ 
          status: "error", 
          message: "Identifiant ou mot de passe Administrateur incorrect." 
        })).setMimeType(ContentService.MimeType.JSON);
      }
    }

    if (action === "verifyClubPassword") {
      const clubPasswordSaisi = data.clubPassword;
      const expectedClubPassword = PropertiesService.getScriptProperties().getProperty('CLUB_PASSWORD');

      if (!expectedClubPassword) {
        return ContentService.createTextOutput(JSON.stringify({ 
          status: "error", 
          message: "Propriété CLUB_PASSWORD non configurée dans Apps Script." 
        })).setMimeType(ContentService.MimeType.JSON);
      }

      if (clubPasswordSaisi === expectedClubPassword) {
        return ContentService.createTextOutput(JSON.stringify({ status: "success" })).setMimeType(ContentService.MimeType.JSON);
      } else {
        return ContentService.createTextOutput(JSON.stringify({ 
          status: "error", 
          message: "Code secret du club incorrect." 
        })).setMimeType(ContentService.MimeType.JSON);
      }
    }

    const adminActions = ["generateTables", "saveState", "reintegrer", "updateClassementBatch", "resetTournament"];
    if (adminActions.includes(action)) {
      const clientToken = data.masterToken;
      const serverToken = PropertiesService.getScriptProperties().getProperty('ACTIVE_MASTER_TOKEN');

      if (!clientToken || clientToken !== serverToken) {
        return ContentService.createTextOutput(JSON.stringify({ 
          status: "error", 
          message: "Accès refusé : Authentification Administrateur requise." 
        })).setMimeType(ContentService.MimeType.JSON);
      }
    }

    const playerActions = ["inscrire", "desinscrire", "present", "ajouterJoueur", "eliminer"];
    if (playerActions.includes(action)) {
      const clientToken = data.masterToken;
      const serverToken = PropertiesService.getScriptProperties().getProperty('ACTIVE_MASTER_TOKEN');
      const isMasterAction = clientToken && clientToken === serverToken;

      if (!isMasterAction) {
        const clubPasswordSaisi = data.clubPassword;
        const expectedClubPassword = PropertiesService.getScriptProperties().getProperty('CLUB_PASSWORD');

        if (expectedClubPassword && clubPasswordSaisi !== expectedClubPassword) {
          return ContentService.createTextOutput(JSON.stringify({ 
            status: "error", 
            code: "INVALID_CLUB_PASSWORD",
            message: "Code secret du club incorrect. Action refusée." 
          })).setMimeType(ContentService.MimeType.JSON);
        }
      }
    }

    if (action === "generateTables") {
      const genResult = generateTablesServer(ss, tournoiId, {
        autoriserSurnombre: data.autoriserSurnombre !== false,
        bloquerLastMinute: !!data.bloquerLastMinute,
        masterClientId: data.masterClientId || null,
        niveauActuel: data.niveauActuel || 1,
        secondesRestantes: data.secondesRestantes
      });
      return ContentService.createTextOutput(JSON.stringify(genResult))
        .setMimeType(ContentService.MimeType.JSON);
    }

    if (action === "ajouterJoueur") {
      const nouveauJoueur = data.joueur;
      let sheetJoueurs = ss.getSheetByName("Joueurs");
      if (!sheetJoueurs) sheetJoueurs = ss.insertSheet("Joueurs");
      
      let joueursActuels = sheetJoueurs.getLastRow() >= 2 ? sheetJoueurs.getRange("A2:A" + sheetJoueurs.getLastRow()).getValues().flat() : [];
      verifierEtAjouterJoueur(ss, nouveauJoueur, joueursActuels);
      return ContentService.createTextOutput(JSON.stringify({ status: "success" })).setMimeType(ContentService.MimeType.JSON);
    }

    if (action === "updateClassementBatch") {
      const classementMap = data.classementMap || {};
      const isSNG = tournoiId && tournoiId.startsWith("sng_");
      const sheetName = isSNG ? "Classement SNG" : "Classement MTT";
      const rawId = tournoiId.replace(/^(mtt_|sng_)/, "");

      const sheetClassement = ss.getSheetByName(sheetName);
      if (sheetClassement) {
        const rows = sheetClassement.getDataRange().getValues();
        let jCol = -1, targetCol = -1;

        if (isSNG) {
          let intituleTournoi = "SNG " + rawId;
          const sheetCalSNG = ss.getSheetByName("Calendrier SNG");
          if (sheetCalSNG) {
            const calData = sheetCalSNG.getDataRange().getValues();
            for (let i = 1; i < calData.length; i++) {
              if (String(calData[i][0]).trim() === String(rawId).trim()) {
                intituleTournoi = String(calData[i][2]).trim();
                break;
              }
            }
          }
          const prefixTarget = data.tableNum ? `${intituleTournoi} - Table ${data.tableNum}` : `${intituleTournoi} - Table`;
          for (let r = 0; r < rows.length; r++) {
            for (let c = 0; c < rows[r].length; c++) {
              const val = String(rows[r][c]).trim();
              if (val === "Joueur" && jCol === -1) jCol = c;
              if (targetCol === -1 && (val === prefixTarget || (!data.tableNum && val.startsWith(prefixTarget)))) {
                targetCol = c;
              }
            }
          }
        } else {
          for (let r = 0; r < rows.length; r++) {
            for (let c = 0; c < rows[r].length; c++) {
              const val = String(rows[r][c]).trim();
              if (val === "Joueur" && jCol === -1) jCol = c;
              if (val === `MTT ${rawId}` && targetCol === -1) targetCol = c;
            }
          }
        }

        if (jCol !== -1 && targetCol !== -1) {
          for (let r = 0; r < rows.length; r++) {
            const nomJoueur = String(sheetClassement.getRange(r + 1, jCol + 1).getValue()).trim();
            if (classementMap.hasOwnProperty(nomJoueur)) {
              sheetClassement.getRange(r + 1, targetCol + 1).setValue(classementMap[nomJoueur]);
            }
          }
        }
      }

      let sheetState = ss.getSheetByName("State");
      if (sheetState && tournoiId) {
        let allStates = {};
        const rawState = sheetState.getRange("A1").getValue();
        if (rawState) {
          try { allStates = JSON.parse(rawState); } catch (e) {}
        }
        if (allStates[tournoiId]) {
          const st = allStates[tournoiId];
          if (Array.isArray(st.joueursEliminesHistorique)) {
            st.joueursEliminesHistorique = st.joueursEliminesHistorique.map(item => {
              if (classementMap.hasOwnProperty(item.joueur)) {
                return Object.assign({}, item, { classement: classementMap[item.joueur] });
              }
              return item;
            });
          }
          const nowEventAt = Date.now();
          st.eventAt = Math.max(Number(st.eventAt) || 0, nowEventAt);
          st.eventId = 'evt_' + nowEventAt + '_' + Math.random().toString(36).substr(2, 6);
          allStates[tournoiId] = st;
          sheetState.getRange("A1").setValue(JSON.stringify(allStates));
        }
      }

      clearClassementCache();
      return ContentService.createTextOutput(JSON.stringify({ status: "success" })).setMimeType(ContentService.MimeType.JSON);
    }

    if (action === "resetTournament") {
      let sheetState = ss.getSheetByName("State");
      if (sheetState) {
        let allStates = {};
        let raw = sheetState.getRange("A1").getValue();
        if (raw) { try { allStates = JSON.parse(raw); } catch (e) {} }
        delete allStates[tournoiId];
        sheetState.getRange("A1").setValue(JSON.stringify(allStates));
      }

      const isSNG = tournoiId && tournoiId.startsWith("sng_");
      const sheetName = isSNG ? "Classement SNG" : "Classement MTT";
      const rawId = tournoiId.replace(/^(mtt_|sng_)/, "");
      
      const sheetClassement = ss.getSheetByName(sheetName);
      if (sheetClassement) {
        const rows = sheetClassement.getDataRange().getValues();
        if (isSNG) {
          let intituleTournoi = "SNG " + rawId;
          const sheetCalSNG = ss.getSheetByName("Calendrier SNG");
          if (sheetCalSNG) {
            const calData = sheetCalSNG.getDataRange().getValues();
            for (let i = 1; i < calData.length; i++) {
              if (String(calData[i][0]).trim() === String(rawId).trim()) {
                intituleTournoi = String(calData[i][2]).trim();
                break;
              }
            }
          }
          const prefixTarget = `${intituleTournoi} - Table`;
          for (let c = 0; c < rows[0].length; c += 2) {
            const cellVal = String(rows[0][c]).trim();
            if (cellVal.startsWith(prefixTarget)) {
              sheetClassement.getRange(5, c + 1, sheetClassement.getLastRow() - 4, 1).clearContent();
              sheetClassement.getRange(1, c + 1).setValue("");
            }
          }
        } else {
          let colIndex = -1;
          for (let r = 0; r < rows.length; r++) {
            for (let c = 0; c < rows[r].length; c++) {
              if (String(rows[r][c]).trim() === `MTT ${rawId}`) {
                colIndex = c;
                break;
              }
            }
            if (colIndex !== -1) break;
          }
          if (colIndex !== -1) {
            const lastRow = sheetClassement.getLastRow();
            if (lastRow >= 5) {
              sheetClassement.getRange(5, colIndex + 1, lastRow - 4, 1).clearContent();
            }
          }
        }
      }
      clearClassementCache();
      return ContentService.createTextOutput(JSON.stringify({ status: "success" })).setMimeType(ContentService.MimeType.JSON);
    }

    if (action === "saveState") {
      let sheetState = ss.getSheetByName("State");
      if (!sheetState) sheetState = ss.insertSheet("State");
      
      let allStates = {};
      let raw = sheetState.getRange("A1").getValue();
      if (raw) { try { allStates = JSON.parse(raw); } catch (e) {} }

      const existing = allStates[tournoiId];
      const existingAt = existing ? (Number(existing.eventAt) || 0) : 0;
      const incomingAt = data.state ? (Number(data.state.eventAt) || 0) : 0;
      if (existingAt > 0 && incomingAt > 0 && incomingAt < existingAt) {
        return ContentService.createTextOutput(JSON.stringify({ status: "ignored_stale" })).setMimeType(ContentService.MimeType.JSON);
      }
      
      allStates[tournoiId] = data.state;
      sheetState.getRange("A1").setValue(JSON.stringify(allStates));
      return ContentService.createTextOutput(JSON.stringify({ status: "success" })).setMimeType(ContentService.MimeType.JSON);
    }

    if (action === "eliminer") {
      const elimResult = processEliminationServer(ss, tournoiId, data.joueur);
      return ContentService.createTextOutput(JSON.stringify(elimResult))
        .setMimeType(ContentService.MimeType.JSON);
    }

    if (action === "reintegrer") {
      const joueur = data.joueur;
      const eliminationsFutures = data.eliminationsFutures || [];
      const isSNG = tournoiId && tournoiId.startsWith("sng_");
      const sheetName = isSNG ? "Classement SNG" : "Classement MTT";
      const rawId = tournoiId.replace(/^(mtt_|sng_)/, "");
      const colPrefix = isSNG ? "SNG" : "MTT";

      const sheetClassement = ss.getSheetByName(sheetName);
      if (sheetClassement) {
        const rows = sheetClassement.getDataRange().getValues();
        let jCol = -1, targetCol = -1;

        for (let r = 0; r < rows.length; r++) {
          for (let c = 0; c < rows[r].length; c++) {
            const val = String(rows[r][c]).trim();
            if (val === "Joueur" && jCol === -1) jCol = c;
            if (!isSNG && val === `${colPrefix} ${rawId}` && targetCol === -1) targetCol = c;
          }
        }

        if (isSNG) {
          let intituleTournoi = "SNG " + rawId;
          const sheetCalSNG = ss.getSheetByName("Calendrier SNG");
          if (sheetCalSNG) {
            const calData = sheetCalSNG.getDataRange().getValues();
            for (let i = 1; i < calData.length; i++) {
              if (String(calData[i][0]).trim() === String(rawId).trim()) {
                intituleTournoi = String(calData[i][2]).trim();
                break;
              }
            }
          }
          const prefixTarget = `${intituleTournoi} - Table`;
          for (let r = 0; r < rows.length; r++) {
            const cellVal = String(sheetClassement.getRange(r + 1, jCol + 1).getValue()).trim();
            if (cellVal.toLowerCase() === String(joueur).trim().toLowerCase()) {
              for (let c = 0; c < rows[0].length; c += 2) {
                if (String(rows[0][c]).trim().startsWith(prefixTarget)) {
                  sheetClassement.getRange(r + 1, c + 1).setValue("");
                }
              }
              break;
            }
          }
        } else if (jCol !== -1 && targetCol !== -1) {
          for (let r = 0; r < rows.length; r++) {
            const nomJ = String(sheetClassement.getRange(r + 1, jCol + 1).getValue()).trim();
            if (nomJ === String(joueur).trim()) {
              sheetClassement.getRange(r + 1, targetCol + 1).setValue("");
              break;
            }
          }
          eliminationsFutures.forEach(item => {
            for (let r = 0; r < rows.length; r++) {
              const nomJ = String(sheetClassement.getRange(r + 1, jCol + 1).getValue()).trim();
              if (nomJ === String(item.joueur).trim()) {
                sheetClassement.getRange(r + 1, targetCol + 1).setValue(item.nouveauClassement);
                break;
              }
            }
          });
        }
      }
      clearClassementCache();
      return ContentService.createTextOutput(JSON.stringify({ status: "success" })).setMimeType(ContentService.MimeType.JSON);
    }

    let sheetInsc = ss.getSheetByName("Inscriptions");
    if (!sheetInsc) {
      sheetInsc = ss.insertSheet("Inscriptions");
      sheetInsc.appendRow(["TournoiID", "Joueur", "Present", "DateInscription"]);
    }
    const rows = sheetInsc.getDataRange().getValues();

    if (action === "inscrire") {
      let sheetState = ss.getSheetByName("State");
      if (sheetState) {
        let rawState = sheetState.getRange("A1").getValue();
        if (rawState) {
          try {
            let allStates = JSON.parse(rawState);
            let tState = allStates[tournoiId];
            if (tState && tState.tablesGenerees && tState.bloquerLastMinute) {
              return ContentService.createTextOutput(JSON.stringify({ 
                status: "error", 
                message: "Les inscriptions de dernière minute sont bloquées pour ce tournoi." 
              })).setMimeType(ContentService.MimeType.JSON);
            }
          } catch(e){}
        }
      }

      let existe = false;
      for (let i = 1; i < rows.length; i++) {
        if (rows[i][0].toString() === tournoiId.toString() && rows[i][1] === data.joueur) {
          existe = true; break;
        }
      }
      if (!existe) sheetInsc.appendRow([tournoiId, data.joueur, false, new Date()]);
      
      let sheetJoueurs = ss.getSheetByName("Joueurs");
      let joueursList = sheetJoueurs && sheetJoueurs.getLastRow() >= 2 ? sheetJoueurs.getRange("A2:A" + sheetJoueurs.getLastRow()).getValues().flat() : [];
      verifierEtAjouterJoueur(ss, data.joueur, joueursList);

    } else if (action === "desinscrire") {
      for (let i = rows.length - 1; i >= 1; i--) {
        if (rows[i][0].toString() === tournoiId.toString() && rows[i][1] === data.joueur) {
          sheetInsc.deleteRow(i + 1);
        }
      }
    } else if (action === "present") {
      for (let i = 1; i < rows.length; i++) {
        if (rows[i][0].toString() === tournoiId.toString() && rows[i][1] === data.joueur) {
          sheetInsc.getRange(i + 1, 3).setValue(data.present);
          break;
        }
      }
    }

    return ContentService.createTextOutput(JSON.stringify({ status: "success" })).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ status: "error", message: err.toString() })).setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

function getDefaultServerTableMeta(tNum) {
  const palette = [
    { label: "Rouge", hex: "#ef4444" },
    { label: "Bleu", hex: "#3b82f6" },
    { label: "Jaune", hex: "#eab308" },
    { label: "Vert", hex: "#10b981" },
    { label: "Orange", hex: "#f97316" },
    { label: "Violet", hex: "#a855f7" },
    { label: "Cyan", hex: "#06b6d4" },
    { label: "Rose", hex: "#ec4899" }
  ];
  const idx = Math.max(0, (parseInt(tNum, 10) || 1) - 1);
  const item = palette[idx % palette.length];
  return { name: `Table ${item.label}`, color: item.hex };
}

function buildServerTablesSansSurnombre(listeJoueurs, maxPerTable, finalTableSize, isSNG) {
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
    tables: tables,
    nbTables: nbTables,
    seatsCount: seatsCount,
    isDirectFinalTable: isDirectFinalTable,
    siegesVides: siegesVides,
    joueursEnSurnombre: 0,
    usedSurnombre: false
  };
}

function buildServerTablesAvecSurnombre(listeJoueurs, maxPerTable, finalTableSize, isSNG) {
  const totalJoueurs = listeJoueurs.length;
  const sansSurnombre = buildServerTablesSansSurnombre(listeJoueurs, maxPerTable, finalTableSize, isSNG);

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
    tables: tables,
    nbTables: nbTablesSurnombre,
    seatsCount: Math.max(...capacitesParTable),
    isDirectFinalTable: false,
    siegesVides: 0,
    joueursEnSurnombre: joueursEnSurnombre,
    usedSurnombre: joueursEnSurnombre > 0
  };
}

function getDureeNiveauDefautFromSheet(ss, isSNG) {
  try {
    const sheetStruct = ss.getSheetByName(isSNG ? "Structure SNG" : "Structure MTT");
    if (sheetStruct) {
      const valB2 = sheetStruct.getRange("B2").getValue();
      if (valB2 !== "" && !isNaN(valB2) && Number(valB2) > 0) {
        return parseFloat(valB2) * 60;
      }
    }
  } catch (e) {}
  return 1200;
}

function generateTablesServer(ss, tournoiId, options) {
  if (!tournoiId) {
    return { status: "error", message: "Tournoi non spécifié." };
  }

  let sheetState = ss.getSheetByName("State");
  if (!sheetState) sheetState = ss.insertSheet("State");

  let allStates = {};
  const rawState = sheetState.getRange("A1").getValue();
  if (rawState) {
    try { allStates = JSON.parse(rawState); } catch (e) {}
  }

  const existingState = allStates[tournoiId];
  if (existingState && existingState.tablesGenerees) {
    return {
      status: "success",
      serverTime: Date.now(),
      alreadyGenerated: true,
      state: existingState
    };
  }

  const sheetInsc = ss.getSheetByName("Inscriptions");
  const presentsSet = new Set();
  const inscritsSet = new Set();

  if (sheetInsc && sheetInsc.getLastRow() >= 2) {
    const dataInsc = sheetInsc.getDataRange().getValues();
    for (let i = 1; i < dataInsc.length; i++) {
      const tId = String(dataInsc[i][0] || "").trim();
      const jNom = String(dataInsc[i][1] || "").trim();
      const isPresent = dataInsc[i][2] === true || String(dataInsc[i][2]).toLowerCase() === "true";
      if (tId === String(tournoiId).trim() && jNom !== "") {
        inscritsSet.add(jNom);
        if (isPresent) presentsSet.add(jNom);
      }
    }
  }

  const inscritsNoms = Array.from(inscritsSet);
  if (inscritsNoms.length === 0) {
    return { status: "error", message: "Aucun joueur inscrit pour ce tournoi." };
  }

  let presents = inscritsNoms.filter(j => presentsSet.has(j));
  let absents = inscritsNoms.filter(j => !presentsSet.has(j));

  presents.sort(() => Math.random() - 0.5);
  absents.sort(() => Math.random() - 0.5);

  const joueursOrdonnes = [...presents, ...absents];
  const totalJoueurs = inscritsNoms.length;

  const isSNG = String(tournoiId).startsWith("sng_");
  const maxPerTable = getMaxJoueursParTableFromSheet(ss, isSNG);
  const finalTableSize = isSNG ? maxPerTable : getServerFinalTableSize(maxPerTable);
  const autoriserSurnombre = options && options.autoriserSurnombre !== false;

  const plan = autoriserSurnombre
    ? buildServerTablesAvecSurnombre(joueursOrdonnes, maxPerTable, finalTableSize, isSNG)
    : buildServerTablesSansSurnombre(joueursOrdonnes, maxPerTable, finalTableSize, isSNG);

  const tables = plan.tables;
  const tablesMeta = {};
  for (let t = 1; t <= plan.nbTables; t++) {
    tablesMeta[t] = getDefaultServerTableMeta(t);
  }

  Object.keys(tables).forEach(tId => {
    const joueursTable = tables[tId].map(s => s.player).filter(p => p !== null);
    joueursTable.sort(() => Math.random() - 0.5);
    tables[tId].forEach((s, idx) => {
      s.player = joueursTable[idx] !== undefined ? joueursTable[idx] : null;
    });
  });

  const nowEventAt = Date.now();
  const niveauInit = (options && options.niveauActuel) ? Number(options.niveauActuel) : 1;
  const secInit = (options && options.secondesRestantes !== undefined && options.secondesRestantes !== null)
    ? Math.max(0, Number(options.secondesRestantes))
    : getDureeNiveauDefautFromSheet(ss, isSNG);

  const surnombreInfo = plan.usedSurnombre ? ` · surnombre activé (${plan.joueursEnSurnombre} joueur(s))` : '';
  const state = {
    eventId: 'evt_' + nowEventAt + '_' + Math.random().toString(36).substr(2, 6),
    eventAt: nowEventAt,
    masterClientId: (options && options.masterClientId) || null,
    tablesGenerees: tables,
    tablesMeta: tablesMeta,
    totalJoueursInitial: totalJoueurs,
    joueursEliminesHistorique: [],
    liveActionHistory: [],
    bloquerLastMinute: !!(options && options.bloquerLastMinute),
    niveauActuel: niveauInit,
    secondesRestantes: secInit,
    chronoEndTime: null,
    chronoIsRunning: false,
    derniereAlerte: "Tournoi en cours. Toutes les tables sont équilibrées."
  };

  pushServerHistory(state, 'info', `🎲 Tables générées (${plan.nbTables} table(s) pour ${totalJoueurs} joueur(s)${surnombreInfo})`);

  allStates[tournoiId] = state;
  sheetState.getRange("A1").setValue(JSON.stringify(allStates));

  let statusMessage = `Tables générées avec succès (${plan.nbTables} tables réparties pour ${totalJoueurs} inscrits).`;
  if (plan.isDirectFinalTable) {
    statusMessage = `Table Finale directe générée (${totalJoueurs} joueurs réunis sur 1 table de ${plan.seatsCount}).`;
  } else if (plan.usedSurnombre) {
    statusMessage = `Tables générées avec surnombre (${plan.nbTables} tables pour ${totalJoueurs} inscrits, ${plan.joueursEnSurnombre} joueur(s) au-delà de ${maxPerTable}).`;
  }

  return {
    status: "success",
    serverTime: nowEventAt,
    statusMessage: statusMessage,
    state: state
  };
}

function getServerTableDisplayName(state, tId) {
  if (state && state.tablesMeta && state.tablesMeta[tId] && state.tablesMeta[tId].name) {
    return state.tablesMeta[tId].name;
  }
  const palette = ["Rouge", "Bleu", "Jaune", "Vert", "Orange", "Violet", "Cyan", "Rose"];
  const idx = Math.max(0, (parseInt(tId, 10) || 1) - 1);
  return `Table ${palette[idx % palette.length]}`;
}

function getServerTableColor(state, tId) {
  if (state && state.tablesMeta && state.tablesMeta[tId] && state.tablesMeta[tId].color) {
    return state.tablesMeta[tId].color;
  }
  const palette = ["#ef4444", "#3b82f6", "#eab308", "#10b981", "#f97316", "#a855f7", "#06b6d4", "#ec4899"];
  const idx = Math.max(0, (parseInt(tId, 10) || 1) - 1);
  return palette[idx % palette.length];
}

function formatServerTableSpan(state, tId, extraText) {
  const name = getServerTableDisplayName(state, tId);
  const color = getServerTableColor(state, tId);
  return `<span style="color:${color}; font-weight:800;">${name}${extraText || ''}</span>`;
}

function formatServerHeureAction() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "Europe/Paris", "HH:mm:ss");
}

function pushServerHistory(state, type, htmlMessage, dedupKey) {
  if (!Array.isArray(state.liveActionHistory)) state.liveActionHistory = [];
  if (dedupKey && state.liveActionHistory.length > 0 && state.liveActionHistory[0].dedupKey === dedupKey) {
    return;
  }
  state.liveActionHistory.unshift({
    id: 'hist_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
    time: formatServerHeureAction(),
    type: type || 'info',
    html: htmlMessage,
    dedupKey: dedupKey || null
  });
  if (state.liveActionHistory.length > 12) {
    state.liveActionHistory = state.liveActionHistory.slice(0, 12);
  }
}

function getServerFinalTableSize(maxPerTable) {
  if (maxPerTable === 6 || maxPerTable === 7) {
    return maxPerTable + 1;
  }
  return maxPerTable;
}

function getMaxJoueursParTableFromSheet(ss, isSNG) {
  let maxPerTable = 6;
  try {
    const sheetStruct = ss.getSheetByName(isSNG ? "Structure SNG" : "Structure MTT");
    if (sheetStruct) {
      const valI3 = sheetStruct.getRange("I3").getValue();
      if (valI3 !== "" && !isNaN(valI3)) {
        maxPerTable = parseInt(valI3, 10);
      }
    }
  } catch (e) {}
  return maxPerTable;
}

function processEliminationServer(ss, tournoiId, joueur) {
  if (!tournoiId || !joueur) {
    return { status: "error", message: "Paramètres manquants pour l'élimination." };
  }

  let sheetState = ss.getSheetByName("State");
  if (!sheetState) sheetState = ss.insertSheet("State");

  let allStates = {};
  const rawState = sheetState.getRange("A1").getValue();
  if (rawState) {
    try { allStates = JSON.parse(rawState); } catch (e) {}
  }

  const state = allStates[tournoiId];
  if (!state || !state.tablesGenerees) {
    return { status: "error", message: "Les tables ne sont pas encore générées pour ce tournoi." };
  }

  if (!Array.isArray(state.joueursEliminesHistorique)) {
    state.joueursEliminesHistorique = [];
  }

  const joueurClean = cleanStr(joueur);
  const dejaElimine = state.joueursEliminesHistorique.some(item => cleanStr(item.joueur) === joueurClean);
  if (dejaElimine) {
    return {
      status: "already_eliminated",
      serverTime: Date.now(),
      message: `${joueur} a déjà été éliminé.`,
      state: state
    };
  }

  let restantsCount = 0;
  let origTableId = null;
  let origSeat = null;
  let exactPlayerName = joueur;

  Object.keys(state.tablesGenerees).forEach(tId => {
    const seats = state.tablesGenerees[tId] || [];
    seats.forEach(s => {
      if (s.player) {
        restantsCount++;
        if (cleanStr(s.player) === joueurClean) {
          origTableId = String(tId);
          origSeat = s.seat;
          exactPlayerName = s.player;
        }
      }
    });
  });

  if (!origTableId) {
    return {
      status: "already_eliminated",
      serverTime: Date.now(),
      message: `${joueur} n'est plus actif sur les tables.`,
      state: state
    };
  }

  const isSNG = String(tournoiId).startsWith("sng_");
  let classementAttribue = Math.max(1, restantsCount);
  let dernierJoueurTableSNG = null;
  let dernierSeatTableSNG = null;

  if (isSNG) {
    const tableSeats = state.tablesGenerees[origTableId] || [];
    const autresActifs = tableSeats.filter(s => s.player !== null && cleanStr(s.player) !== joueurClean);
    classementAttribue = autresActifs.length + 1;
    if (autresActifs.length === 1) {
      dernierJoueurTableSNG = autresActifs[0].player;
      dernierSeatTableSNG = autresActifs[0].seat;
    }
  }

  const seatObj = state.tablesGenerees[origTableId].find(s => s.seat == origSeat);
  if (seatObj) seatObj.player = null;

  state.joueursEliminesHistorique.push({
    joueur: exactPlayerName,
    classement: classementAttribue,
    origTableId: origTableId,
    origSeat: origSeat
  });

  updateClassementSheet(ss, tournoiId, exactPlayerName, classementAttribue, origTableId);

  const tableSuffix = origTableId ? ` (${formatServerTableSpan(state, origTableId)})` : '';
  pushServerHistory(state, 'elim', `❌ Élimination : <b>${exactPlayerName}</b> · Place <b>#${classementAttribue}</b>${tableSuffix}`);

  let winnerMTT = null;
  let tableAlertTriggered = false;

  if (isSNG) {
    state.derniereAlerte = "Tournoi SNG en cours. Tables fixes, pas de rééquilibrage.";
    if (dernierJoueurTableSNG) {
      const dejaPremier = state.joueursEliminesHistorique.some(item => cleanStr(item.joueur) === cleanStr(dernierJoueurTableSNG));
      if (!dejaPremier) {
        state.joueursEliminesHistorique.push({
          joueur: dernierJoueurTableSNG,
          classement: 1,
          origTableId: origTableId,
          origSeat: dernierSeatTableSNG
        });
        updateClassementSheet(ss, tournoiId, dernierJoueurTableSNG, 1, origTableId);
        pushServerHistory(
          state,
          'info',
          `🏆 Vainqueur ${formatServerTableSpan(state, origTableId)} : <b>${dernierJoueurTableSNG}</b> (#1)`,
          `sng_win_${origTableId}_${dernierJoueurTableSNG}`
        );
      }
      const lastSeatObj = state.tablesGenerees[origTableId].find(s => s.seat == dernierSeatTableSNG);
      if (lastSeatObj) lastSeatObj.player = null;
    }
  } else {
    const maxPerTable = getMaxJoueursParTableFromSheet(ss, false);
    const finalTableSize = getServerFinalTableSize(maxPerTable);

    let tablesActivesIds = [];
    let totalJoueursActifs = 0;

    Object.keys(state.tablesGenerees).forEach(tId => {
      const count = (state.tablesGenerees[tId] || []).filter(s => s.player !== null).length;
      if (count > 0) {
        tablesActivesIds.push(tId);
        totalJoueursActifs += count;
      }
    });

    if (totalJoueursActifs === 1) {
      let dernierJoueur = null;
      let winnerTableId = null;
      let winnerSeat = null;

      Object.keys(state.tablesGenerees).forEach(tId => {
        if (dernierJoueur) return;
        const s = (state.tablesGenerees[tId] || []).find(seat => seat.player !== null);
        if (s) {
          dernierJoueur = s.player;
          winnerTableId = tId;
          winnerSeat = s;
        }
      });

      if (dernierJoueur) {
        if (state.chronoIsRunning) {
          state.chronoIsRunning = false;
          state.chronoEndTime = null;
        }
        const dejaClasse = state.joueursEliminesHistorique.some(item => cleanStr(item.joueur) === cleanStr(dernierJoueur));
        if (!dejaClasse) {
          state.joueursEliminesHistorique.push({
            joueur: dernierJoueur,
            classement: 1,
            origTableId: String(winnerTableId),
            origSeat: winnerSeat.seat
          });
        }
        winnerSeat.player = null;
        updateClassementSheet(ss, tournoiId, dernierJoueur, 1, winnerTableId);
        winnerMTT = dernierJoueur;

        state.derniereAlerte = `🏆 <b>TOURNOI TERMINÉ !</b><br>Vainqueur : <b>${dernierJoueur}</b>`;
        pushServerHistory(state, 'info', `🏆 <b>Tournoi terminé !</b> Vainqueur : <b>${dernierJoueur}</b> (#1)`, `mtt_win_${dernierJoueur}`);
      }
    } else if (totalJoueursActifs > 1) {
      const nbTablesNecessaires = (totalJoueursActifs <= finalTableSize) ? 1 : Math.ceil(totalJoueursActifs / maxPerTable);

      if (nbTablesNecessaires < tablesActivesIds.length) {
        const isFinalTableBreak = (nbTablesNecessaires === 1);
        const randIndex = Math.floor(Math.random() * tablesActivesIds.length);
        const tableAFermerId = tablesActivesIds[randIndex];
        const joueursAFermer = state.tablesGenerees[tableAFermerId].filter(s => s.player !== null).map(s => s.player);

        if (isFinalTableBreak) {
          const tableFinaleId = tablesActivesIds.find(id => id !== tableAFermerId);
          if (tableFinaleId && state.tablesGenerees[tableFinaleId].length < finalTableSize) {
            for (let s = state.tablesGenerees[tableFinaleId].length + 1; s <= finalTableSize; s++) {
              state.tablesGenerees[tableFinaleId].push({ seat: s, player: null });
            }
          }
        }

        let siegesLibres = [];
        tablesActivesIds.forEach(tId => {
          if (tId !== tableAFermerId) {
            state.tablesGenerees[tId].forEach(s => {
              if (s.player === null) {
                siegesLibres.push({ tableId: tId, seat: s.seat });
              }
            });
          }
        });

        siegesLibres.sort(() => Math.random() - 0.5);
        const closedTableColored = formatServerTableSpan(state, tableAFermerId);

        let consignes = isFinalTableBreak
          ? `🏆 <b>TABLE FINALE (${totalJoueursActifs} joueurs) — La ${closedTableColored} casse :</b><br>`
          : `🚨 <b>La ${closedTableColored} casse :</b><br>`;

        let movesSummary = [];
        joueursAFermer.forEach((j, idx) => {
          if (siegesLibres[idx]) {
            const destination = siegesLibres[idx];
            const destColored = formatServerTableSpan(state, destination.tableId, ` · Siège ${destination.seat}`);
            consignes += `• <b>${j}</b> ➔ ${destColored}<br>`;
            movesSummary.push(`<b>${j}</b> ➔ ${destColored}`);

            state.tablesGenerees[tableAFermerId].find(s => s.player === j).player = null;
            state.tablesGenerees[destination.tableId].find(s => s.seat === destination.seat).player = j;
          }
        });

        state.derniereAlerte = consignes;
        tableAlertTriggered = true;
        const histHeader = isFinalTableBreak
          ? `🏆 <b>Table Finale</b> (la ${closedTableColored} casse) : `
          : `🚨 <b>La ${closedTableColored} casse</b> : `;
        pushServerHistory(state, 'move', histHeader + movesSummary.join(', '));
      } else {
        let minJoueurs = Infinity, maxJoueurs = -1;
        let tablePlusPetiteId = null, tablePlusGrandeId = null;

        tablesActivesIds.forEach(tId => {
          const count = state.tablesGenerees[tId].filter(s => s.player !== null).length;
          if (count < minJoueurs) { minJoueurs = count; tablePlusPetiteId = tId; }
          if (count > maxJoueurs) { maxJoueurs = count; tablePlusGrandeId = tId; }
        });

        if (maxJoueurs - minJoueurs >= 2 && tablePlusGrandeId && tablePlusPetiteId) {
          const joueursGrandeTable = state.tablesGenerees[tablePlusGrandeId].filter(s => s.player !== null).map(s => s.player);
          const joueurADeplacer = joueursGrandeTable[Math.floor(Math.random() * joueursGrandeTable.length)];
          const siegeLibre = state.tablesGenerees[tablePlusPetiteId].find(s => s.player === null);
          if (siegeLibre) {
            const dstColored = formatServerTableSpan(state, tablePlusPetiteId, ` · Siège ${siegeLibre.seat}`);
            state.tablesGenerees[tablePlusGrandeId].find(s => s.player === joueurADeplacer).player = null;
            siegeLibre.player = joueurADeplacer;

            state.derniereAlerte = `⚠️ <b>Rééquilibrage :</b><br>• <b>${joueurADeplacer}</b> ➔ ${dstColored}`;
            tableAlertTriggered = true;
            pushServerHistory(state, 'move', `⚠️ <b>Rééquilibrage</b> : <b>${joueurADeplacer}</b> ➔ ${dstColored}`);
          }
        } else {
          state.derniereAlerte = "Tournoi en cours. Toutes les tables sont parfaitement équilibrées.";
        }
      }
    }
  }

  const nowEventAt = Date.now();
  state.lastEliminationAt = nowEventAt;
  state.lastEliminationPlayer = exactPlayerName;
  if (tableAlertTriggered) {
    state.lastTableAlertAt = nowEventAt;
  }
  state.eventAt = nowEventAt;
  state.eventId = 'evt_' + nowEventAt + '_' + Math.random().toString(36).substr(2, 6);

  allStates[tournoiId] = state;
  sheetState.getRange("A1").setValue(JSON.stringify(allStates));
  clearClassementCache();

  return {
    status: "success",
    serverTime: nowEventAt,
    eliminatedPlayer: exactPlayerName,
    classement: classementAttribue,
    winnerMTT: winnerMTT,
    state: state
  };
}

function verifierEtAjouterJoueur(ss, nomJoueur, listeActuelle) {
  if (!nomJoueur || String(nomJoueur).trim() === "") return;
  const cleanNom = String(nomJoueur).trim();
  const existe = listeActuelle.some(j => String(j).trim().toLowerCase() === cleanNom.toLowerCase());
  if (!existe) {
    let sheetJoueurs = ss.getSheetByName("Joueurs");
    if (!sheetJoueurs) sheetJoueurs = ss.insertSheet("Joueurs");
    sheetJoueurs.appendRow([cleanNom]);
    listeActuelle.push(cleanNom);
  }
}

function readClassement(ss, sheetName, relevantTournois, prefixType) {
  let classementGeneral = [];
  let tournoisTermines = {};
  const sheetClassement = ss.getSheetByName(sheetName);

  if (sheetClassement) {
    const lastRow = Math.max(sheetClassement.getLastRow(), 58);
    const rangeData = sheetClassement.getRange(5, 1, lastRow - 4, 8).getValues();
    
    for (let r = 0; r < rangeData.length; r++) {
      const row = rangeData[r];
      const joueurNom = String(row[1] || "").trim();
      
      if (joueurNom !== "" && joueurNom.toLowerCase() !== "joueur" && joueurNom.toLowerCase() !== "pseudo") {
        classementGeneral.push({
          classement: parseInt(row[2], 10) || 999,
          joueur: joueurNom,
          points: parseFloat(row[3]) || 0,
          pointsTous: parseFloat(row[4]) || 0,
          win: parseInt(row[5], 10) || 0,
          itm: parseInt(row[6], 10) || 0,
          participations: parseInt(row[7], 10) || 0
        });
      }
    }

    classementGeneral.sort((a, b) => a.classement - b.classement);

    const fullRows = sheetClassement.getDataRange().getValues();
    relevantTournois.forEach(t => {
      let colIndex = -1;
      let jColIndex = -1;
      const colHeader = prefixType === "MTT" ? `MTT ${t.rawId}` : `${t.intitule} - Table`;
      for (let r = 0; r < fullRows.length; r++) {
        for (let c = 0; c < fullRows[r].length; c++) {
          const val = String(fullRows[r][c]).trim();
          if (val === "Joueur" && jColIndex === -1) jColIndex = c;
          if (prefixType === "MTT" && val === colHeader && colIndex === -1) colIndex = c;
          if (prefixType === "SNG" && val.startsWith(`${t.intitule} - Table`) && colIndex === -1) colIndex = c;
        }
      }
      if (jColIndex !== -1 && colIndex !== -1) {
        for (let r = 0; r < fullRows.length; r++) {
          if (String(fullRows[r][colIndex]).trim() === "1") {
            tournoisTermines[t.id] = String(fullRows[r][jColIndex]).trim();
            break;
          }
        }
      }
    });
  }
  return { classementGeneral, tournoisTermines };
}

function getCachedClassementData(ss, sheetName, relevantTournois, prefixType) {
  const cache = CacheService.getDocumentCache();
  const cacheKey = 'poker_classement_data_' + prefixType;
  const cachedData = cache.get(cacheKey);

  if (cachedData) {
    try {
      return JSON.parse(cachedData);
    } catch (e) {}
  }

  const data = readClassement(ss, sheetName, relevantTournois, prefixType);
  cache.put(cacheKey, JSON.stringify(data), 21600);
  return data;
}

function clearClassementCache() {
  const cache = CacheService.getDocumentCache();
  cache.remove('poker_classement_data_MTT');
  cache.remove('poker_classement_data_SNG');
}

function cleanStr(str) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function updateClassementSheet(ss, tournoiId, joueur, classement, tableNum) {
  const isSNG = tournoiId && tournoiId.startsWith("sng_");
  const sheetName = isSNG ? "Classement SNG" : "Classement MTT";
  const rawId = tournoiId.replace(/^(mtt_|sng_)/, "");

  const sheetClassement = ss.getSheetByName(sheetName);
  if (!sheetClassement) return;

  const rows = sheetClassement.getDataRange().getValues();
  let jCol = -1;
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < rows[r].length; c++) {
      if (String(rows[r][c]).trim() === "Joueur") {
        jCol = c;
        break;
      }
    }
    if (jCol !== -1) break;
  }
  if (jCol === -1) jCol = 1;

  if (isSNG) {
    let intituleTournoi = "SNG " + rawId;
    const sheetCalSNG = ss.getSheetByName("Calendrier SNG");
    if (sheetCalSNG) {
      const calData = sheetCalSNG.getDataRange().getValues();
      for (let i = 1; i < calData.length; i++) {
        if (String(calData[i][0]).trim() === String(rawId).trim()) {
          intituleTournoi = String(calData[i][2]).trim();
          break;
        }
      }
    }

    const targetHeader = `${intituleTournoi} - Table ${tableNum}`;
    let headerColIndex = -1;

    for (let c = 8; c < rows[0].length; c += 2) {
      if (String(rows[0][c]).trim() === targetHeader) {
        headerColIndex = c;
        break;
      }
    }

    if (headerColIndex === -1) {
      let c = 8;
      while (true) {
        let cellVal = "";
        if (c < rows[0].length) {
          cellVal = String(rows[0][c]).trim();
        }
        if (cellVal === "") {
          headerColIndex = c;
          break;
        }
        c += 2;
      }
      sheetClassement.getRange(1, headerColIndex + 1).setValue(targetHeader);
    }

    const joueurRecherche = cleanStr(joueur);
    let joueurTrouve = false;

    const currentValues = sheetClassement.getDataRange().getValues();
    for (let r = 0; r < currentValues.length; r++) {
      const cellRawValue = sheetClassement.getRange(r + 1, jCol + 1).getValue();
      const cellValueClean = cleanStr(cellRawValue);

      if (cellValueClean === joueurRecherche) {
        sheetClassement.getRange(r + 1, headerColIndex + 1).setValue(classement);
        joueurTrouve = true;
        break;
      }
    }

    if (!joueurTrouve) {
      const nextRow = Math.max(sheetClassement.getLastRow() + 1, 5);
      sheetClassement.getRange(nextRow, jCol + 1).setValue(joueur);
      sheetClassement.getRange(nextRow, headerColIndex + 1).setValue(classement);
    }

  } else {
    let mttCol = -1;
    for (let r = 0; r < rows.length; r++) {
      for (let c = 0; c < rows[r].length; c++) {
        if (String(rows[r][c]).trim() === `MTT ${rawId}`) {
          mttCol = c;
          break;
        }
      }
      if (mttCol !== -1) break;
    }

    if (jCol !== -1 && mttCol !== -1) {
      const joueurRecherche = cleanStr(joueur);
      let joueurTrouveMTT = false;
      for (let r = 0; r < rows.length; r++) {
        const cellRawValue = sheetClassement.getRange(r + 1, jCol + 1).getValue();
        const cellValueClean = cleanStr(cellRawValue);

        if (cellValueClean === joueurRecherche) {
          sheetClassement.getRange(r + 1, mttCol + 1).setValue(classement);
          joueurTrouveMTT = true;
          break;
        }
      }
      if (!joueurTrouveMTT) {
        const nextRow = Math.max(sheetClassement.getLastRow() + 1, 5);
        sheetClassement.getRange(nextRow, jCol + 1).setValue(joueur);
        sheetClassement.getRange(nextRow, mttCol + 1).setValue(classement);
      }
    }
  }
}