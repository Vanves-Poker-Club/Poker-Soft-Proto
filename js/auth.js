const STORAGE_CLUB_PASSWORD_KEY = 'poker_club_password';
const STORAGE_AUTH_SESSION_KEY = 'poker_auth_session_12h_v1';
const STORAGE_THEME_KEY = 'poker_theme_mode_v1';

const APP_SCRIPT_URLS = [
    'js/state.js?v=8',
    'js/queue.js?v=7',
    'js/inscriptions.js?v=7',
    'js/tables.js?v=9',
    'js/live.js?v=10',
    'js/classement.js?v=5',
    'js/app.js?v=12'
];

let scriptUrl = "";
let sheetUrl = "";
let gidClassementMTT = "";
let gidClassementSNG = "";
let configLoadedPromise = null;

let sessionToken = null;
let sessionRole = null;
let sessionExpiresAt = 0;
let isMaster = false;
let masterToken = null;
let isHandlingUnauthorizedSession = false;

let appScriptsLoaded = false;
let appScriptsLoadingPromise = null;
let appInitializedOnce = false;

function initGateThemeMode() {
    let savedMode = 'dark';
    try {
        const stored = localStorage.getItem(STORAGE_THEME_KEY);
        if (stored === 'light' || stored === 'dark') {
            savedMode = stored;
        }
    } catch (e) {}
    document.body.classList.toggle('theme-light', savedMode === 'light');
}

function readStoredAuthSession() {
    try {
        const raw = localStorage.getItem(STORAGE_AUTH_SESSION_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || !parsed.token || !parsed.role || !parsed.expiresAt) return null;
        if (Number(parsed.expiresAt) <= Date.now()) {
            localStorage.removeItem(STORAGE_AUTH_SESSION_KEY);
            return null;
        }
        return {
            token: String(parsed.token),
            role: parsed.role === 'master' ? 'master' : 'spectator',
            expiresAt: Number(parsed.expiresAt)
        };
    } catch (e) {
        return null;
    }
}

function writeStoredAuthSession(role, token, expiresAt) {
    const exp = Number(expiresAt) || (Date.now() + 12 * 60 * 60 * 1000);
    const normalizedRole = role === 'master' ? 'master' : 'spectator';
    const sessionObj = {
        role: normalizedRole,
        token: String(token),
        expiresAt: exp
    };
    try {
        localStorage.setItem(STORAGE_AUTH_SESSION_KEY, JSON.stringify(sessionObj));
    } catch (e) {}
    sessionToken = sessionObj.token;
    sessionRole = sessionObj.role;
    sessionExpiresAt = sessionObj.expiresAt;
    isMaster = (sessionObj.role === 'master');
    masterToken = isMaster ? sessionObj.token : null;
}

function clearStoredAuthSession() {
    try {
        localStorage.removeItem(STORAGE_AUTH_SESSION_KEY);
        sessionStorage.removeItem('poker_is_master');
        sessionStorage.removeItem('poker_master_token');
    } catch (e) {}
    sessionToken = null;
    sessionRole = null;
    sessionExpiresAt = 0;
    isMaster = false;
    masterToken = null;
}

function getStoredClubPassword() {
    try {
        return sessionStorage.getItem(STORAGE_CLUB_PASSWORD_KEY) || "";
    } catch (e) {
        return "";
    }
}

function setStoredClubPassword(pwd) {
    try {
        if (pwd) {
            sessionStorage.setItem(STORAGE_CLUB_PASSWORD_KEY, pwd);
        } else {
            sessionStorage.removeItem(STORAGE_CLUB_PASSWORD_KEY);
        }
    } catch (e) {}
}

function clearStoredClubPassword() {
    setStoredClubPassword("");
}

function hasValidSession12h() {
    const sess = readStoredAuthSession();
    if (!sess) {
        sessionToken = null;
        sessionRole = null;
        sessionExpiresAt = 0;
        isMaster = false;
        masterToken = null;
        return false;
    }
    sessionToken = sess.token;
    sessionRole = sess.role;
    sessionExpiresAt = sess.expiresAt;
    isMaster = (sess.role === 'master');
    masterToken = isMaster ? sess.token : null;
    return true;
}

function getAuthTokenForRequests() {
    if (!hasValidSession12h()) return null;
    return sessionToken;
}

function ensureAppConfigLoaded() {
    if (scriptUrl) return Promise.resolve();
    if (configLoadedPromise) return configLoadedPromise;

    configLoadedPromise = fetch('config.json')
        .then(res => {
            if (!res.ok) throw new Error("Fichier config.json introuvable.");
            return res.json();
        })
        .then(config => {
            scriptUrl = config.scriptUrl || "";
            sheetUrl = config.sheetUrl || "";
            gidClassementMTT = config.gidClassementMTT || "";
            gidClassementSNG = config.gidClassementSNG || "";
            if (!scriptUrl) {
                throw new Error("Propriété scriptUrl manquante dans config.json.");
            }
            if (typeof updateDetailClassementLinks === 'function') {
                updateDetailClassementLinks();
            }
        })
        .catch(err => {
            configLoadedPromise = null;
            throw err;
        });

    return configLoadedPromise;
}

function loadSingleScript(src) {
    return new Promise((resolve, reject) => {
        const existing = document.querySelector(`script[data-app-src="${src}"]`);
        if (existing) {
            if (existing.dataset.loaded === '1') {
                resolve();
                return;
            }
            existing.addEventListener('load', () => resolve(), { once: true });
            existing.addEventListener('error', () => reject(new Error(`Impossible de charger ${src}`)), { once: true });
            return;
        }

        const script = document.createElement('script');
        script.src = src;
        script.async = false;
        script.dataset.appSrc = src;
        script.onload = () => {
            script.dataset.loaded = '1';
            resolve();
        };
        script.onerror = () => reject(new Error(`Impossible de charger ${src}`));
        document.body.appendChild(script);
    });
}

async function ensureAppScriptsLoaded() {
    if (!hasValidSession12h()) {
        throw new Error("Session non authentifiée.");
    }
    if (appScriptsLoaded) {
        return;
    }
    if (!appScriptsLoadingPromise) {
        appScriptsLoadingPromise = (async () => {
            for (const src of APP_SCRIPT_URLS) {
                await loadSingleScript(src);
            }
            appScriptsLoaded = true;
        })().catch(err => {
            appScriptsLoadingPromise = null;
            throw err;
        });
    }
    await appScriptsLoadingPromise;
}

function setAppShellVisibility(visible) {
    const shell = document.getElementById('app-shell');
    if (shell) {
        shell.classList.toggle('hidden', !visible);
    }
}

function stopBackgroundLoopsIfPresent() {
    if (typeof globalSyncTimer !== 'undefined' && globalSyncTimer) {
        clearInterval(globalSyncTimer);
        globalSyncTimer = null;
    }
    if (typeof currentGlobalSyncIntervalMs !== 'undefined') {
        currentGlobalSyncIntervalMs = null;
    }
    if (typeof retryQueueTimer !== 'undefined' && retryQueueTimer) {
        clearInterval(retryQueueTimer);
        retryQueueTimer = null;
    }
    if (typeof chronoTimer !== 'undefined' && chronoTimer) {
        clearInterval(chronoTimer);
        chronoTimer = null;
    }
}

async function activateAuthenticatedApp({ reloadData = true } = {}) {
    if (!hasValidSession12h()) {
        showLoginGate('spectator', '');
        return;
    }

    setAppShellVisibility(true);
    hideLoginGate();

    const loader = document.getElementById('global-loader');
    if (loader && reloadData) {
        loader.style.display = 'flex';
    }

    try {
        await ensureAppConfigLoaded();
        await ensureAppScriptsLoaded();

        if (!appInitializedOnce && typeof initAuthenticatedApp === 'function') {
            appInitializedOnce = true;
            initAuthenticatedApp();
        }

        if (typeof mettreAJourBoutonMasterUI === 'function') {
            mettreAJourBoutonMasterUI();
        }

        if (reloadData) {
            if (typeof flushPendingQueue === 'function') {
                flushPendingQueue();
            }
            if (typeof loadDataFromSheet === 'function') {
                loadDataFromSheet();
            }
        } else if (loader) {
            loader.style.display = 'none';
        }
    } catch (err) {
        console.error("Erreur lors du chargement de l'application :", err);
        if (loader) {
            loader.style.display = 'flex';
            loader.innerHTML = `<div style="color:#f43f5e; text-align:center; padding:2rem;">Erreur de chargement de l'application.<br><br>${err.message}</div>`;
        }
    }
}

function showLoginGate(defaultMode = 'spectator', errorMessage = '') {
    stopBackgroundLoopsIfPresent();
    setAppShellVisibility(false);

    const loader = document.getElementById('global-loader');
    if (loader) loader.style.display = 'none';

    const gate = document.getElementById('auth-gate');
    if (gate) gate.classList.remove('hidden');

    switchLoginGateMode(defaultMode);

    const errEl = document.getElementById('gate-error-msg');
    if (errEl) errEl.innerText = errorMessage || '';
}

function hideLoginGate() {
    const gate = document.getElementById('auth-gate');
    if (gate) gate.classList.add('hidden');
    const errEl = document.getElementById('gate-error-msg');
    if (errEl) errEl.innerText = '';
}

function switchLoginGateMode(mode) {
    const isMasterMode = (mode === 'master');
    const tabSpec = document.getElementById('gate-tab-spectator');
    const tabMast = document.getElementById('gate-tab-master');
    const panelSpec = document.getElementById('gate-panel-spectator');
    const panelMast = document.getElementById('gate-panel-master');

    if (tabSpec) {
        tabSpec.className = isMasterMode ? '' : 'btn-green';
        tabSpec.style.backgroundColor = isMasterMode ? '#334155' : '';
        tabSpec.style.color = '#ffffff';
    }
    if (tabMast) {
        tabMast.className = isMasterMode ? 'btn-purple' : '';
        tabMast.style.backgroundColor = isMasterMode ? '' : '#334155';
        tabMast.style.color = '#ffffff';
    }
    if (panelSpec) panelSpec.classList.toggle('hidden', isMasterMode);
    if (panelMast) panelMast.classList.toggle('hidden', !isMasterMode);

    setTimeout(() => {
        if (isMasterMode) {
            const u = document.getElementById('gate-master-user');
            if (u) u.focus();
        } else {
            const p = document.getElementById('gate-club-password');
            if (p) p.focus();
        }
    }, 20);
}

function bindGateEnterKeysOnce() {
    const pwdClub = document.getElementById('gate-club-password');
    if (pwdClub && !pwdClub.dataset.boundEnter) {
        pwdClub.dataset.boundEnter = '1';
        pwdClub.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') submitGateSpectatorLogin();
        });
    }
    const pwdMaster = document.getElementById('gate-master-password');
    if (pwdMaster && !pwdMaster.dataset.boundEnter) {
        pwdMaster.dataset.boundEnter = '1';
        pwdMaster.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') submitGateMasterLogin();
        });
    }
}

async function submitGateSpectatorLogin() {
    const inputPwd = document.getElementById('gate-club-password');
    const errEl = document.getElementById('gate-error-msg');
    const btn = document.getElementById('gate-btn-submit-spectator');
    const pwdSaisi = inputPwd ? inputPwd.value : '';

    if (!pwdSaisi) {
        if (errEl) errEl.innerText = "Veuillez saisir le code secret du club.";
        return;
    }

    if (btn) btn.disabled = true;
    if (errEl) errEl.innerText = "Connexion en cours...";

    try {
        await ensureAppConfigLoaded();

        const res = await fetch(scriptUrl, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({
                action: "loginSpectator",
                clubPassword: pwdSaisi
            })
        });
        const result = await res.json();

        if (result && result.status === "success" && result.token) {
            writeStoredAuthSession("spectator", result.token, result.expiresAt);
            setStoredClubPassword(pwdSaisi);
            if (inputPwd) inputPwd.value = '';
            await activateAuthenticatedApp({ reloadData: true });
        } else {
            if (errEl) errEl.innerText = (result && result.message) || "Code secret du club incorrect.";
        }
    } catch (err) {
        console.error("Erreur login joueur:", err);
        if (errEl) errEl.innerText = "Erreur de communication avec le serveur.";
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function submitGateMasterLogin() {
    const inputUser = document.getElementById('gate-master-user');
    const inputPwd = document.getElementById('gate-master-password');
    const errEl = document.getElementById('gate-error-msg');
    const btn = document.getElementById('gate-btn-submit-master');

    const userSaisi = inputUser ? inputUser.value.trim() : '';
    const pwdSaisi = inputPwd ? inputPwd.value : '';

    if (!userSaisi || !pwdSaisi) {
        if (errEl) errEl.innerText = "Veuillez remplir l'identifiant et le mot de passe.";
        return;
    }

    if (btn) btn.disabled = true;
    if (errEl) errEl.innerText = "Authentification Directeur...";

    try {
        await ensureAppConfigLoaded();

        const res = await fetch(scriptUrl, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({
                action: "loginMaster",
                username: userSaisi,
                password: pwdSaisi
            })
        });
        const result = await res.json();

        if (result && result.status === "success" && result.token) {
            writeStoredAuthSession("master", result.token, result.expiresAt);
            if (inputPwd) inputPwd.value = '';
            await activateAuthenticatedApp({ reloadData: true });
        } else {
            if (errEl) errEl.innerText = (result && result.message) || "Identifiant ou mot de passe incorrect.";
        }
    } catch (err) {
        console.error("Erreur login directeur:", err);
        if (errEl) errEl.innerText = "Erreur de communication avec le serveur.";
    } finally {
        if (btn) btn.disabled = false;
    }
}

function handleUnauthorizedSession(reasonMessage) {
    if (isHandlingUnauthorizedSession) return;
    isHandlingUnauthorizedSession = true;
    try {
        clearStoredAuthSession();
        if (typeof clearPendingRequests === 'function') {
            clearPendingRequests();
        }
        if (typeof mettreAJourBoutonMasterUI === 'function') {
            mettreAJourBoutonMasterUI();
        }
        showLoginGate('spectator', reasonMessage || "Votre session a expiré. Veuillez vous reconnecter.");
    } finally {
        setTimeout(() => {
            isHandlingUnauthorizedSession = false;
        }, 300);
    }
}

async function deconnecterSession12h() {
    if (!confirm("Voulez-vous vous déconnecter et revenir à l'écran de connexion ?")) return;
    const tok = sessionToken;
    clearStoredAuthSession();
    if (typeof clearPendingRequests === 'function') {
        clearPendingRequests();
    }
    showLoginGate('spectator', '');

    if (scriptUrl && tok) {
        try {
            await fetch(scriptUrl, {
                method: "POST",
                headers: { "Content-Type": "text/plain;charset=utf-8" },
                body: JSON.stringify({ action: "logoutSession", token: tok })
            });
        } catch (e) {}
    }
}

function checkMastershipBeforeAction() {
    if (!hasValidSession12h() || !isMaster) {
        alert("⚠️ Action refusée : Vous devez être connecté en mode Directeur.");
        return false;
    }
    return true;
}

function lockLiveInterfaceForSpectator(lock) {
    const banner = document.getElementById('spectator-banner');
    if (banner) {
        banner.style.display = lock ? 'block' : 'none';
    }

    const showMaster = !lock;

    const chronoBox = document.getElementById('master-chrono-controls');
    if (chronoBox) {
        chronoBox.style.display = 'flex';
    }

    const chronoButtons = document.getElementById('master-chrono-buttons');
    if (chronoButtons) {
        chronoButtons.style.display = showMaster ? 'flex' : 'none';
    }

    ['btn-prev-level', 'btn-reset', 'btn-chrono', 'btn-next-level'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = showMaster ? '' : 'none';
    });

    const elimReintControls = document.getElementById('master-elim-reint-controls');
    if (elimReintControls) {
        elimReintControls.style.display = 'flex';
    }

    const btnElim = document.getElementById('btn-open-elim');
    if (btnElim) {
        btnElim.style.display = '';
        btnElim.innerText = showMaster ? 'Éliminer (X)' : 'Éliminer';
    }

    const btnReint = document.getElementById('btn-open-reint');
    if (btnReint) {
        btnReint.style.display = showMaster ? '' : 'none';
    }

    if (lock && typeof closeActionDropdowns === 'function') {
        const wrapReint = document.getElementById('dropdown-reint-wrapper');
        if (wrapReint) wrapReint.classList.add('hidden');
    }
}

function mettreAJourBoutonMasterUI() {
    hasValidSession12h();
    const btnMaster = document.getElementById('btn-master-toggle');
    if (!btnMaster) return;

    const masterContainer = document.getElementById('master-last-minute-container');
    if (masterContainer) {
        masterContainer.style.display = isMaster ? 'flex' : 'none';
    }

    if (isMaster) {
        btnMaster.innerText = "👑 Directeur (Actif)";
        btnMaster.style.backgroundColor = "#059669";
        lockLiveInterfaceForSpectator(false);
    } else {
        btnMaster.innerText = "👑 Connexion Directeur";
        btnMaster.style.backgroundColor = "#7c3aed";
        lockLiveInterfaceForSpectator(true);
    }

    if (typeof renderTablesUI === 'function') {
        renderTablesUI();
    }
}

function gererBoutonMaster() {
    if (isMaster) {
        if (confirm("Voulez-vous repasser en mode Joueur ?")) {
            if (sessionToken) {
                writeStoredAuthSession("spectator", sessionToken, sessionExpiresAt || (Date.now() + 12 * 60 * 60 * 1000));
            } else {
                clearStoredAuthSession();
            }
            mettreAJourBoutonMasterUI();
        }
    } else {
        showLoginGate('master', '');
    }
}

function ouvrirModalLoginMaster() {
    showLoginGate('master', '');
}

function fermerModalLogin() {
    hideLoginGate();
}

function demanderMotDePasseClubAsync(forcePrompt = false) {
    if (hasValidSession12h() && !forcePrompt) {
        return Promise.resolve(getStoredClubPassword() || "__SESSION_ACTIVE__");
    }

    return new Promise((resolve) => {
        const oldModal = document.getElementById('custom-modal-club');
        if (oldModal) oldModal.remove();

        const modalHtml = `
            <div id="custom-modal-club" class="modal-overlay">
                <div class="modal-box">
                    <h3>Code Secret du Club</h3>
                    <label>Entrez le mot de passe joueur :</label>
                    <input type="password" id="modal-club-password" placeholder="••••••••" autocomplete="current-password">
                    <div class="modal-buttons">
                        <button onclick="fermerModalClub(null)" style="background:#475569; width:auto; padding:0.5rem 1rem;">Annuler</button>
                        <button onclick="soumettreModalClub()" class="btn-green" style="width:auto; padding:0.5rem 1rem;">Valider</button>
                    </div>
                </div>
            </div>
        `;
        document.body.insertAdjacentHTML('beforeend', modalHtml);
        const inputPwd = document.getElementById('modal-club-password');
        inputPwd.focus();
        inputPwd.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') soumettreModalClub();
        });

        window._resolveClubPrompt = resolve;
    });
}

function fermerModalClub(valeur) {
    const modal = document.getElementById('custom-modal-club');
    if (modal) modal.remove();
    if (window._resolveClubPrompt) {
        window._resolveClubPrompt(valeur);
        window._resolveClubPrompt = null;
    }
}

async function soumettreModalClub() {
    const pwdSaisi = document.getElementById('modal-club-password').value;
    if (!pwdSaisi) {
        alert("Veuillez entrer le mot de passe.");
        return;
    }

    try {
        await ensureAppConfigLoaded();
        const response = await fetch(scriptUrl, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({
                action: "loginSpectator",
                clubPassword: pwdSaisi
            })
        });
        const result = await response.json();

        if (result && result.status === "success" && result.token) {
            writeStoredAuthSession("spectator", result.token, result.expiresAt);
            setStoredClubPassword(pwdSaisi);
            fermerModalClub(pwdSaisi);
        } else {
            clearStoredClubPassword();
            alert("❌ " + ((result && result.message) || "Code secret du club incorrect."));
        }
    } catch (err) {
        console.error("Erreur vérification code club:", err);
        alert("Erreur de communication avec le serveur.");
    }
}

window.addEventListener('DOMContentLoaded', () => {
    initGateThemeMode();
    bindGateEnterKeysOnce();
    if (hasValidSession12h()) {
        activateAuthenticatedApp({ reloadData: true });
    } else {
        showLoginGate('spectator', '');
    }
});