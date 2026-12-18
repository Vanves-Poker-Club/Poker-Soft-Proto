// File d'attente persistante des requêtes POST en cas d'erreur réseau/script
const STORAGE_QUEUE_KEY = 'poker_pending_requests_v1';
const MAX_QUEUE_ATTEMPTS = 8;
const SAVE_STATE_DEBOUNCE_MS = 600;

let pendingRequests = [];
let isFlushingQueue = false;
let activeFlushPromise = null;
let saveStateDebounceTimers = {};
let saveStatePendingPayloads = {};

function loadPendingQueue() {
    try {
        const raw = localStorage.getItem(STORAGE_QUEUE_KEY);
        pendingRequests = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(pendingRequests)) pendingRequests = [];
    } catch (e) {
        pendingRequests = [];
    }
    updateQueueIndicatorUI();
}

function persistPendingQueue() {
    try {
        localStorage.setItem(STORAGE_QUEUE_KEY, JSON.stringify(pendingRequests));
    } catch (e) {}
    updateQueueIndicatorUI();
}

function clearPendingRequests() {
    pendingRequests = [];
    persistPendingQueue();
}

function updateQueueIndicatorUI() {
    const el = document.getElementById('queue-indicator');
    if (!el) return;
    if (pendingRequests.length > 0) {
        el.innerText = `⏳ ${pendingRequests.length} synchro(s) en attente`;
    } else {
        el.innerText = '';
    }
}

function scheduleDebouncedSaveState(payload) {
    if (!payload || !payload.tournoiId) {
        enqueuePostRequest(payload);
        return;
    }
    const tId = String(payload.tournoiId);
    saveStatePendingPayloads[tId] = payload;

    if (saveStateDebounceTimers[tId]) {
        clearTimeout(saveStateDebounceTimers[tId]);
    }

    saveStateDebounceTimers[tId] = setTimeout(() => {
        const latest = saveStatePendingPayloads[tId];
        delete saveStatePendingPayloads[tId];
        delete saveStateDebounceTimers[tId];
        if (latest) {
            enqueuePostRequest(latest);
        }
    }, SAVE_STATE_DEBOUNCE_MS);
}

async function flushDebouncedSaveState() {
    const keys = Object.keys(saveStatePendingPayloads);
    if (keys.length > 0) {
        keys.forEach(tId => {
            if (saveStateDebounceTimers[tId]) {
                clearTimeout(saveStateDebounceTimers[tId]);
                delete saveStateDebounceTimers[tId];
            }
            const latest = saveStatePendingPayloads[tId];
            delete saveStatePendingPayloads[tId];
            if (latest) {
                enqueuePostRequest(latest);
            }
        });
    }

    await flushPendingQueue();
}

function cancelDebouncedSaveState(tournoiId) {
    const tId = String(tournoiId);
    if (saveStateDebounceTimers[tId]) {
        clearTimeout(saveStateDebounceTimers[tId]);
        delete saveStateDebounceTimers[tId];
    }
    delete saveStatePendingPayloads[tId];
    pendingRequests = pendingRequests.filter(item =>
        !(item.payload && item.payload.action === "saveState" && String(item.payload.tournoiId) === tId)
    );
    persistPendingQueue();
}

function enqueuePostRequest(payload, options = {}) {
    if (!hasValidSession12h()) return null;
    const reqId = options.requestId || ('req_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6));
    const currentTok = (typeof getAuthTokenForRequests === 'function') ? getAuthTokenForRequests() : sessionToken;
    const enrichedPayload = Object.assign({
        requestId: reqId,
        token: (payload && payload.token) || currentTok || null,
        masterToken: (payload && payload.masterToken) || (isMaster ? currentTok : null)
    }, payload);

    if (enrichedPayload.action === "saveState" && enrichedPayload.tournoiId) {
        pendingRequests = pendingRequests.filter(item =>
            !(item.payload && item.payload.action === "saveState" && String(item.payload.tournoiId) === String(enrichedPayload.tournoiId))
        );
    }

    pendingRequests.push({
        id: reqId,
        payload: enrichedPayload,
        notifyErrorOnce: !!options.notifyErrorOnce,
        notified: false,
        attempts: 0,
        nextRetryAt: Date.now()
    });
    persistPendingQueue();
    flushPendingQueue();
    return reqId;
}

async function flushPendingQueue() {
    if (!scriptUrl || pendingRequests.length === 0 || !hasValidSession12h()) return;

    if (isFlushingQueue && activeFlushPromise) {
        await activeFlushPromise;
        if (pendingRequests.length === 0 || !hasValidSession12h()) return;
    }

    isFlushingQueue = true;
    activeFlushPromise = (async () => {
        try {
            const now = Date.now();
            const remaining = [];
            let unauthorizedDetected = false;

            for (const item of pendingRequests) {
                if (item.nextRetryAt > now) {
                    remaining.push(item);
                    continue;
                }

                item.attempts = (item.attempts || 0) + 1;
                const latestTok = (typeof getAuthTokenForRequests === 'function') ? getAuthTokenForRequests() : sessionToken;
                if (latestTok) {
                    item.payload.token = latestTok;
                    if (isMaster) item.payload.masterToken = latestTok;
                }

                try {
                    const res = await fetch(scriptUrl, {
                        method: "POST",
                        headers: { "Content-Type": "text/plain;charset=utf-8" },
                        body: JSON.stringify(item.payload)
                    });
                    if (!res.ok) throw new Error("HTTP " + res.status);

                    const json = await res.json();
                    if (json && json.status === "error") {
                        if (json.code === "UNAUTHORIZED") {
                            unauthorizedDetected = true;
                            break;
                        }
                        throw new Error(json.message || "Erreur Apps Script");
                    }
                } catch (err) {
                    if (item.notifyErrorOnce && !item.notified) {
                        item.notified = true;
                        alert("⚠️ Erreur de script lors de l'enregistrement : l'action a été mise en file d'attente et sera réessayée automatiquement.");
                    }

                    if (item.attempts >= MAX_QUEUE_ATTEMPTS) {
                        console.warn("Requête abandonnée après " + item.attempts + " tentatives :", item);
                        continue;
                    }

                    const delay = Math.min(30000, 3000 * Math.pow(1.5, Math.min(item.attempts, 6)));
                    item.nextRetryAt = Date.now() + delay;
                    remaining.push(item);
                }
            }

            if (unauthorizedDetected) {
                if (typeof isTournamentInProgress === 'function' && isTournamentInProgress()) {
                    console.warn("Erreur auth ignorée pendant un tournoi actif ; requêtes conservées en file.");
                    pendingRequests = remaining;
                    persistPendingQueue();
                    return;
                }
                pendingRequests = [];
                persistPendingQueue();
                if (typeof handleUnauthorizedSession === 'function') {
                    handleUnauthorizedSession("Votre session a expiré. Veuillez vous reconnecter.");
                }
                return;
            }

            pendingRequests = remaining;
            persistPendingQueue();
        } finally {
            isFlushingQueue = false;
            activeFlushPromise = null;
        }
    })();

    return activeFlushPromise;
}

function startRetryQueueLoop() {
    if (retryQueueTimer) clearInterval(retryQueueTimer);
    if (!hasValidSession12h()) return;
    retryQueueTimer = setInterval(() => {
        if (pendingRequests.length > 0 && hasValidSession12h()) {
            flushPendingQueue();
        }
    }, 10000);
}
