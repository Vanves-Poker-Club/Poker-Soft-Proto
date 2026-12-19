const PALETTE_COULEURS_CLUB = [
    { label: "Rouge", hex: "#ef4444" },
    { label: "Bleue", hex: "#3b82f6" },
    { label: "Jaune", hex: "#eab308" },
    { label: "Verte", hex: "#10b981" },
    { label: "Orange", hex: "#f97316" },
    { label: "Violette", hex: "#a855f7" },
    { label: "Cyan", hex: "#06b6d4" },
    { label: "Rose", hex: "#ec4899" },
    { label: "Noire", hex: "#111827" }
];

const MAX_LIVE_HISTORY_ITEMS = 12;
const SESSION_DURATION_MS = 12 * 60 * 60 * 1000;
const STORAGE_MUSIC_VOLUME_KEY = 'poker_music_volume_v1';
const STORAGE_MUSIC_MUTED_KEY = 'poker_music_muted_v1';

// Remplace ces 4 chemins par tes 4 fichiers MP3 placés dans assets/music/
const MUSIC_TRACKS = [
    "assets/music/LeClubdeVanves.mp3",
    "assets/music/V.A.N.V.E.S.mp3",
    "assets/music/DonkeyDonkMan8.mp3",
    "assets/music/Alinstinct.mp3"
];

function getSheetTabUrl(gid) {
    if (!sheetUrl || !gid) return "#";
    const baseUrl = sheetUrl.split('#')[0].split('?')[0];
    return `${baseUrl}#gid=${encodeURIComponent(String(gid).trim())}`;
}

let myClientId = localStorage.getItem('poker_client_id');
if (!myClientId) {
    myClientId = 'client_' + Math.random().toString(36).substr(2, 9);
    localStorage.setItem('poker_client_id', myClientId);
}

let appData = {
    joueurs: [],
    tournois: [],
    hcTournois: [],
    prochainTournoiId: null,
    inscriptions: {},
    invitesByTournoi: {},
    maxJoueursParTable: 6,
    startingStack: 20000,
    maxJoueursParTableSNG: 6,
    startingStackSNG: 20000,
    maxJoueursParTableHC: 6,
    startingStackHC: 20000,
    structures: { MTT: {}, SNG: {}, HC: {} },
    allStates: {},
    tournoisTermines: {},
    classementGeneralMTT: [],
    classementGeneralSNG: [],
    resultatsHorsChampionnat: {}
};

let activeTournoiId = null;
let tablesGenerees = null;
let tablesMeta = {}; // { [tNum]: { name: "Table Rouge", color: "#ef4444" } }
let totalJoueursInitial = 0;
let joueursEliminesHistorique = [];
let liveActionHistory = []; // [{ id, time, type, html }]
let bloquerLastMinute = false;
let autoriserSurnombre = true;
let alerteIgnoree = false;
let lastLocalInscriptionTime = 0;
let isDraggingClassement = false;
let draggedPlayerName = null;

// Horodatage & identifiant du dernier événement d'état connu pour le tournoi actif
let lastEventId = null;
let lastEventAt = 0;
// Décalage estimé : (heureServeur - heureLocale) en ms
let clockOffsetMs = 0;

let niveauActuel = 1;
let dureeNiveauSec = 1200;
let secondesRestantes = 1200;
let chronoEndTime = null;
let chronoIsRunning = false;
let chronoTimer = null;
let globalSyncTimer = null;
let retryQueueTimer = null;
let autoPausedFinalTable = false;
let autoPausedFinalTableAt = 0;

function getEstimatedNowMs() {
    return Date.now() + (Number(clockOffsetMs) || 0);
}

function isHCTournament(tournoiOrId) {
    if (!tournoiOrId) return false;
    if (typeof tournoiOrId === 'object') {
        if (String(tournoiOrId.type || '').toUpperCase() === 'HC') return true;
        return String(tournoiOrId.id || '').trim().toLowerCase().startsWith('hc_');
    }
    return String(tournoiOrId).trim().toLowerCase().startsWith('hc_');
}

function getActiveTournoi() {
    const found = (appData.tournois || []).find(t => String(t.id) === String(activeTournoiId));
    if (found) return found;
    if (!activeTournoiId) return null;
    const idStr = String(activeTournoiId);
    const isHC = isHCTournament(idStr);
    const isSNG = idStr.toLowerCase().startsWith('sng_');
    return {
        id: idStr,
        rawId: idStr.replace(/^(mtt_|sng_|hc_)/i, ''),
        type: isHC ? 'HC' : (isSNG ? 'SNG' : 'MTT'),
        intitule: idStr,
        date: '',
        displayLabel: idStr
    };
}

function getDeadlineClassementLundi23h(dateStr) {
    if (!dateStr || !dateStr.includes('/')) return null;
    const parts = dateStr.split('/');
    if (parts.length !== 3) return null;

    const day = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10) - 1;
    let year = parseInt(parts[2], 10);
    if (year < 100) year += 2000;

    const d = new Date(year, month, day, 23, 0, 0, 0);
    const dayOfWeek = d.getDay();
    const daysUntilMonday = (dayOfWeek === 1) ? 0 : (8 - dayOfWeek) % 7;
    d.setDate(d.getDate() + daysUntilMonday);
    return d.getTime();
}

function getFinalTableSize(maxPerTable) {
    if (maxPerTable === 6 || maxPerTable === 7) {
        return maxPerTable + 1;
    }
    return maxPerTable;
}

function getDureeStructureSec(numNiveau) {
    const tournoi = getActiveTournoi();
    let type = 'MTT';
    if (tournoi && tournoi.type === 'SNG') type = 'SNG';
    else if (tournoi && tournoi.type === 'HC') type = 'HC';

    const structs = (appData.structures && appData.structures[type]) ? appData.structures[type] : {};
    const structActuelle = structs[numNiveau] || {};
    if (structActuelle.duree && !isNaN(structActuelle.duree) && Number(structActuelle.duree) > 0) {
        return parseFloat(structActuelle.duree);
    }
    if (structActuelle.dureeMinutes && !isNaN(structActuelle.dureeMinutes) && Number(structActuelle.dureeMinutes) > 0) {
        return parseFloat(structActuelle.dureeMinutes) * 60;
    }
    return 1200;
}
