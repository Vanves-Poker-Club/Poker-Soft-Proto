const STORAGE_CLUB_PASSWORD_KEY = 'poker_club_password';
const STORAGE_AUTH_SESSION_KEY = 'poker_auth_session_12h_v1';
const STORAGE_THEME_KEY = 'poker_theme_mode_v1';
const FIREBASE_SDK_VERSION = '10.14.1';

const APP_SCRIPT_URLS = [
    'js/state.js?v=8',
    'js/queue.js?v=7',
    'js/inscriptions.js?v=8',
    'js/tables.js?v=10',
    'js/live.js?v=10',
    'js/classement.js?v=6',
    'js/app.js?v=13'
];

let scriptUrl = "";
let sheetUrl = "";
let gidClassementMTT = "";
let gidClassementSNG = "";
let firebaseConfig = null;
let configLoadedPromise = null;

let firebaseModules = null;
let firebaseApp = null;
let firebaseAuth = null;
let firebaseDb = null;
let firebaseInitPromise = null;

let currentFirebaseUser = null;
let currentUserPseudo = "";
let trueFirebaseRole = "player";
let pendingGoogleUser = null;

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
            pseudo: parsed.pseudo ? String(parsed.pseudo) : "",
            trueRole: parsed.trueRole ? String(parsed.trueRole) : (parsed.role === 'master' ? 'master' : 'player'),
            expiresAt: Number(parsed.expiresAt)
        };
    } catch (e) {
        return null;
    }
}

function writeStoredAuthSession(role, token, expiresAt, meta = {}) {
    const exp = Number(expiresAt) || (Date.now() + 12 * 60 * 60 * 1000);
    const normalizedRole = role === 'master' ? 'master' : 'spectator';
    const pseudo = meta.pseudo !== undefined ? String(meta.pseudo) : currentUserPseudo;
    const tr = meta.trueRole !== undefined ? String(meta.trueRole) : (trueFirebaseRole || (normalizedRole === 'master' ? 'master' : 'player'));

    const sessionObj = {
        role: normalizedRole,
        trueRole: tr,
        pseudo: pseudo,
        token: String(token),
        expiresAt: exp
    };
    try {
        localStorage.setItem(STORAGE_AUTH_SESSION_KEY, JSON.stringify(sessionObj));
    } catch (e) {}
    sessionToken = sessionObj.token;
    sessionRole = sessionObj.role;
    sessionExpiresAt = sessionObj.expiresAt;
    currentUserPseudo = pseudo;
    trueFirebaseRole = tr;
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
    currentUserPseudo = "";
    trueFirebaseRole = "player";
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
    currentUserPseudo = sess.pseudo || currentUserPseudo;
    trueFirebaseRole = sess.trueRole || trueFirebaseRole;
    isMaster = (sess.role === 'master');
    masterToken = isMaster ? sess.token : null;
    return true;
}

function getAuthTokenForRequests() {
    if (!hasValidSession12h()) return null;
    return sessionToken;
}

function ensureAppConfigLoaded() {
    if (scriptUrl && firebaseConfig) return Promise.resolve();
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
            firebaseConfig = config.firebase || null;
            if (!scriptUrl) {
                throw new Error("Propriété scriptUrl manquante dans config.json.");
            }
            if (!firebaseConfig || !firebaseConfig.apiKey || !firebaseConfig.projectId) {
                throw new Error("Configuration Firebase manquante dans config.json.");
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

async function ensureFirebaseInitialized() {
    if (firebaseAuth && firebaseDb && firebaseModules) return;
    if (firebaseInitPromise) return firebaseInitPromise;

    firebaseInitPromise = (async () => {
        await ensureAppConfigLoaded();

        const [appMod, authMod, fsMod] = await Promise.all([
            import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app.js`),
            import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-auth.js`),
            import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-firestore.js`)
        ]);

        firebaseModules = { ...appMod, ...authMod, ...fsMod };
        firebaseApp = appMod.getApps().length ? appMod.getApp() : appMod.initializeApp(firebaseConfig);
        firebaseAuth = authMod.getAuth(firebaseApp);
        firebaseDb = fsMod.getFirestore(firebaseApp);
    })().catch(err => {
        firebaseInitPromise = null;
        throw err;
    });

    return firebaseInitPromise;
}

function normalizePseudoKey(str) {
    return String(str || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .trim();
}

function setGateError(msg, isSuccess = false) {
    const errEl = document.getElementById('gate-error-msg');
    if (!errEl) return;
    errEl.style.color = isSuccess ? '#10b981' : '#f43f5e';
    errEl.innerText = msg || '';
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

async function exchangeFirebaseUserForAppSession(user, forceRefreshToken = false) {
    await ensureFirebaseInitialized();
    const { doc, getDoc } = firebaseModules;

    const pubSnap = await getDoc(doc(firebaseDb, 'publicProfiles', user.uid));
    if (!pubSnap.exists()) {
        return { needsOnboarding: true };
    }

    const pubData = pubSnap.data() || {};
    if (pubData.active === false) {
        throw new Error("Ce compte est désactivé. Contactez le Directeur du club.");
    }

    const idToken = await user.getIdToken(forceRefreshToken);
    const res = await fetch(scriptUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
            action: "loginFirebase",
            idToken: idToken,
            projectId: firebaseConfig.projectId,
			apiKey: firebaseConfig.apiKey
        })
    });
    const result = await res.json();

    if (!result || result.status !== "success" || !result.token) {
        if (result && result.code === "PROFILE_INCOMPLETE") {
            return { needsOnboarding: true };
        }
        throw new Error((result && result.message) || "Impossible d'ouvrir la session serveur.");
    }

    const firestoreRole = (pubData.role === 'master') ? 'master' : 'player';
    const sessionAppRole = (result.role === 'master') ? 'master' : 'spectator';
    const pseudo = pubData.pseudo || result.pseudo || user.displayName || user.email || "Joueur";

    currentFirebaseUser = user;
    trueFirebaseRole = firestoreRole;
    currentUserPseudo = pseudo;

    writeStoredAuthSession(sessionAppRole, result.token, result.expiresAt, {
        pseudo: pseudo,
        trueRole: firestoreRole
    });

    return { needsOnboarding: false, role: sessionAppRole, pseudo: pseudo };
}

async function activateAuthenticatedApp({ reloadData = true } = {}) {
    if (!hasValidSession12h()) {
        showLoginGate('login', '');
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

function showLoginGate(defaultView = 'login', errorMessage = '') {
    stopBackgroundLoopsIfPresent();
    setAppShellVisibility(false);

    const loader = document.getElementById('global-loader');
    if (loader) loader.style.display = 'none';

    const gate = document.getElementById('auth-gate');
    if (gate) gate.classList.remove('hidden');

    switchAuthGateView(defaultView === 'register' ? 'register' : 'login');
    setGateError(errorMessage || '');
}

function hideLoginGate() {
    const gate = document.getElementById('auth-gate');
    if (gate) gate.classList.add('hidden');
    setGateError('');
}

function switchAuthGateView(view) {
    const isRegister = (view === 'register');
    const tabLogin = document.getElementById('gate-tab-login');
    const tabReg = document.getElementById('gate-tab-register');
    const panelLogin = document.getElementById('gate-panel-login');
    const panelReg = document.getElementById('gate-panel-register');

    if (tabLogin) {
        tabLogin.className = isRegister ? '' : 'btn-green';
        tabLogin.style.backgroundColor = isRegister ? '#334155' : '';
        tabLogin.style.color = '#ffffff';
    }
    if (tabReg) {
        tabReg.className = isRegister ? 'btn-green' : '';
        tabReg.style.backgroundColor = isRegister ? '' : '#334155';
        tabReg.style.color = '#ffffff';
    }
    if (panelLogin) panelLogin.classList.toggle('hidden', isRegister);
    if (panelReg) panelReg.classList.toggle('hidden', !isRegister);

    setGateError('');

    if (isRegister) {
        configureRegistrationFormMode();
        chargerPseudosDisponiblesPourInscription();
    } else {
        setTimeout(() => {
            const idInput = document.getElementById('gate-login-identifier');
            if (idInput) idInput.focus();
        }, 20);
    }
}

function configureRegistrationFormMode() {
    const isGoogleOnboarding = !!pendingGoogleUser;
    const modeTabs = document.getElementById('gate-mode-tabs');
    const googleBanner = document.getElementById('gate-google-onboarding-banner');
    const googleEmailLabel = document.getElementById('gate-google-email-label');
    const emailPwdBlock = document.getElementById('gate-reg-email-password-fields');
    const cancelGoogleBtn = document.getElementById('gate-btn-cancel-google');

    if (modeTabs) modeTabs.classList.toggle('hidden', isGoogleOnboarding);
    if (googleBanner) googleBanner.classList.toggle('hidden', !isGoogleOnboarding);
    if (googleEmailLabel && pendingGoogleUser) {
        googleEmailLabel.innerText = pendingGoogleUser.email || '';
    }
    if (emailPwdBlock) emailPwdBlock.classList.toggle('hidden', isGoogleOnboarding);
    if (cancelGoogleBtn) cancelGoogleBtn.classList.toggle('hidden', !isGoogleOnboarding);
}

async function cancelPendingGoogleOnboarding() {
    pendingGoogleUser = null;
    try {
        await ensureFirebaseInitialized();
        await firebaseModules.signOut(firebaseAuth);
    } catch (e) {}
    configureRegistrationFormMode();
    switchAuthGateView('login');
}

function onRegPseudoSelectChange() {
    const sel = document.getElementById('gate-reg-pseudo-select');
    const customWrap = document.getElementById('gate-reg-pseudo-custom-wrap');
    const customInput = document.getElementById('gate-reg-pseudo-custom');
    if (!sel || !customWrap) return;

    const isCustom = (sel.value === '__CUSTOM__');
    customWrap.classList.toggle('hidden', !isCustom);
    if (isCustom && customInput) {
        customInput.focus();
    }
}

async function chargerPseudosDisponiblesPourInscription() {
    const sel = document.getElementById('gate-reg-pseudo-select');
    if (!sel) return;
    sel.innerHTML = '<option value="">Chargement des pseudos disponibles...</option>';

    try {
        await ensureFirebaseInitialized();
        const { collection, getDocs } = firebaseModules;

        const [sheetRes, pubSnap] = await Promise.all([
            fetch(scriptUrl, {
                method: "POST",
                headers: { "Content-Type": "text/plain;charset=utf-8" },
                body: JSON.stringify({ action: "getPublicPlayersPreAuth" })
            }).then(r => r.json()).catch(() => ({ joueurs: [] })),
            getDocs(collection(firebaseDb, 'publicProfiles')).catch(() => null)
        ]);

        const declaredNormalized = new Set();
        if (pubSnap) {
            pubSnap.forEach(d => {
                const data = d.data() || {};
                if (data.pseudo) declaredNormalized.add(normalizePseudoKey(data.pseudo));
                if (data.pseudoLower) declaredNormalized.add(normalizePseudoKey(data.pseudoLower));
            });
        }

        const sheetJoueurs = Array.isArray(sheetRes && sheetRes.joueurs) ? sheetRes.joueurs : [];
        const availablePseudos = sheetJoueurs
            .map(j => String(j || "").trim())
            .filter(j => j !== "" && !declaredNormalized.has(normalizePseudoKey(j)))
            .sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' }));

        sel.innerHTML = '<option value="" disabled selected>-- Choisissez votre pseudo ou saisissez-le --</option>';
        availablePseudos.forEach(p => {
            const opt = document.createElement('option');
            opt.value = p;
            opt.textContent = p;
            sel.appendChild(opt);
        });

        const customOpt = document.createElement('option');
        customOpt.value = '__CUSTOM__';
        customOpt.textContent = '✏️ Saisir un nouveau pseudo à la main...';
        sel.appendChild(customOpt);

        if (availablePseudos.length === 0) {
            sel.value = '__CUSTOM__';
        }
        onRegPseudoSelectChange();
    } catch (err) {
        console.error("Erreur chargement pseudos disponibles:", err);
        sel.innerHTML = '<option value="__CUSTOM__" selected>✏️ Saisir votre pseudo à la main</option>';
        onRegPseudoSelectChange();
    }
}

async function resolveIdentifierToEmail(identifier) {
    const raw = String(identifier || "").trim();
    if (!raw) return null;
    if (raw.includes('@')) return raw;

    await ensureFirebaseInitialized();
    const { collection, getDocs } = firebaseModules;
    const targetNorm = normalizePseudoKey(raw);

    try {
        const snap = await getDocs(collection(firebaseDb, 'publicProfiles'));
        let foundEmail = null;
        snap.forEach(d => {
            if (foundEmail) return;
            const data = d.data() || {};
            const pNorm = normalizePseudoKey(data.pseudoLower || data.pseudo);
            if (pNorm && pNorm === targetNorm && data.loginEmail) {
                foundEmail = String(data.loginEmail).trim();
            }
        });
        return foundEmail;
    } catch (err) {
        if (err && err.code === 'permission-denied') {
            throw new Error("Connexion par pseudo bloquée par les règles Firestore avant authentification. Connectez-vous avec votre adresse e-mail.");
        }
        throw err;
    }
}

function formatFirebaseAuthError(err) {
    const code = (err && err.code) ? String(err.code) : "";
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
        return "Pseudo/e-mail ou mot de passe incorrect.";
    }
    if (code === 'auth/email-already-in-use') {
        return "Cette adresse e-mail est déjà associée à un compte. Utilisez l'onglet Connexion.";
    }
    if (code === 'auth/weak-password') {
        return "Le mot de passe doit contenir au moins 6 caractères.";
    }
    if (code === 'auth/invalid-email') {
        return "L'adresse e-mail saisie n'est pas valide.";
    }
    if (code === 'auth/popup-closed-by-user') {
        return "Connexion Google annulée.";
    }
    if (code === 'auth/too-many-requests') {
        return "Trop de tentatives. Réessayez dans quelques minutes.";
    }
    return (err && err.message) ? err.message : "Erreur d'authentification.";
}

async function submitFirebaseLogin() {
    const identifierInput = document.getElementById('gate-login-identifier');
    const pwdInput = document.getElementById('gate-login-password');
    const btn = document.getElementById('gate-btn-submit-login');

    const identifier = identifierInput ? identifierInput.value.trim() : '';
    const password = pwdInput ? pwdInput.value : '';

    if (!identifier || !password) {
        setGateError("Veuillez saisir votre pseudo (ou e-mail) et votre mot de passe.");
        return;
    }

    if (btn) btn.disabled = true;
    setGateError("Connexion en cours...");

    try {
        await ensureFirebaseInitialized();
        const { signInWithEmailAndPassword } = firebaseModules;

        const emailToUse = await resolveIdentifierToEmail(identifier);
        if (!emailToUse) {
            setGateError("Pseudo introuvable. Si c'est votre première visite, utilisez « Créer un compte ».");
            return;
        }

        const cred = await signInWithEmailAndPassword(firebaseAuth, emailToUse, password);
        const sessionRes = await exchangeFirebaseUserForAppSession(cred.user, true);

        if (sessionRes.needsOnboarding) {
            pendingGoogleUser = cred.user;
            switchAuthGateView('register');
            setGateError("Votre compte existe mais votre profil club n'est pas encore complété.");
            return;
        }

        if (pwdInput) pwdInput.value = '';
        await activateAuthenticatedApp({ reloadData: true });
    } catch (err) {
        console.error("Erreur login Firebase:", err);
        setGateError(formatFirebaseAuthError(err));
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function submitFirebaseGoogleLogin() {
    const btn = document.getElementById('gate-btn-google');
    if (btn) btn.disabled = true;
    setGateError("Ouverture de la connexion Google...");

    try {
        await ensureFirebaseInitialized();
        const { GoogleAuthProvider, signInWithPopup } = firebaseModules;
        const provider = new GoogleAuthProvider();
        const cred = await signInWithPopup(firebaseAuth, provider);

        const sessionRes = await exchangeFirebaseUserForAppSession(cred.user, true);
        if (sessionRes.needsOnboarding) {
            pendingGoogleUser = cred.user;
            switchAuthGateView('register');
            const nameParts = (cred.user.displayName || "").trim().split(/\s+/);
            const prenomEl = document.getElementById('gate-reg-prenom');
            const nomEl = document.getElementById('gate-reg-nom');
            if (prenomEl && !prenomEl.value && nameParts[0]) prenomEl.value = nameParts[0];
            if (nomEl && !nomEl.value && nameParts.length > 1) nomEl.value = nameParts.slice(1).join(' ');
            setGateError("");
            return;
        }

        await activateAuthenticatedApp({ reloadData: true });
    } catch (err) {
        console.error("Erreur Google Sign-In:", err);
        setGateError(formatFirebaseAuthError(err));
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function submitForgotPassword() {
    const identifierInput = document.getElementById('gate-login-identifier');
    const identifier = identifierInput ? identifierInput.value.trim() : '';

    if (!identifier) {
        setGateError("Saisissez d'abord votre pseudo ou votre adresse e-mail dans le premier champ.");
        return;
    }

    try {
        await ensureFirebaseInitialized();
        const { sendPasswordResetEmail } = firebaseModules;
        const emailToUse = await resolveIdentifierToEmail(identifier);
        if (!emailToUse) {
            setGateError("Aucun compte trouvé avec ce pseudo ou cet e-mail.");
            return;
        }
        await sendPasswordResetEmail(firebaseAuth, emailToUse);
        setGateError(`✅ Un e-mail de réinitialisation a été envoyé à ${emailToUse}.`, true);
    } catch (err) {
        console.error("Erreur reset password:", err);
        setGateError(formatFirebaseAuthError(err));
    }
}

async function submitFirebaseRegister() {
    const btn = document.getElementById('gate-btn-submit-register');
    const clubCode = (document.getElementById('gate-reg-club-code')?.value || "").trim();
    const selPseudo = document.getElementById('gate-reg-pseudo-select')?.value || "";
    const customPseudo = (document.getElementById('gate-reg-pseudo-custom')?.value || "").trim();
    const prenom = (document.getElementById('gate-reg-prenom')?.value || "").trim();
    const nom = (document.getElementById('gate-reg-nom')?.value || "").trim();
    const telephone = (document.getElementById('gate-reg-phone')?.value || "").trim();

    const isGoogleOnboarding = !!pendingGoogleUser;
    const email = isGoogleOnboarding
        ? (pendingGoogleUser.email || "").trim()
        : (document.getElementById('gate-reg-email')?.value || "").trim();
    const password = document.getElementById('gate-reg-password')?.value || "";
    const passwordConfirm = document.getElementById('gate-reg-password-confirm')?.value || "";

    const pseudo = (selPseudo === '__CUSTOM__') ? customPseudo : selPseudo.trim();

    if (!clubCode) {
        setGateError("Veuillez saisir le Code Club.");
        return;
    }
    if (!pseudo) {
        setGateError("Veuillez sélectionner ou saisir votre pseudo.");
        return;
    }
    if (!prenom || !nom || !telephone) {
        setGateError("Prénom, Nom et Numéro de téléphone sont obligatoires.");
        return;
    }
    if (!isGoogleOnboarding) {
        if (!email || !password) {
            setGateError("Adresse e-mail et mot de passe sont obligatoires.");
            return;
        }
        if (password.length < 6) {
            setGateError("Le mot de passe doit contenir au moins 6 caractères.");
            return;
        }
        if (password !== passwordConfirm) {
            setGateError("La confirmation du mot de passe ne correspond pas.");
            return;
        }
    }

    if (btn) btn.disabled = true;
    setGateError("Vérification du Code Club et création du compte...");

    let createdNewEmailUser = false;
    try {
        await ensureFirebaseInitialized();
        const {
            createUserWithEmailAndPassword,
            updateProfile,
            collection,
            getDocs,
            doc,
            getDoc,
            setDoc,
            serverTimestamp,
            deleteUser
        } = firebaseModules;

        const verifyRes = await fetch(scriptUrl, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({
                action: "verifyClubPassword",
                clubPassword: clubCode
            })
        }).then(r => r.json());

        if (!verifyRes || verifyRes.status !== "success") {
            setGateError((verifyRes && verifyRes.message) || "Code Club incorrect.");
            return;
        }

        const currentUid = (pendingGoogleUser && pendingGoogleUser.uid)
            || (firebaseAuth && firebaseAuth.currentUser && firebaseAuth.currentUser.uid)
            || null;

        const targetNorm = normalizePseudoKey(pseudo);
        const pubSnap = await getDocs(collection(firebaseDb, 'publicProfiles'));
        let pseudoTaken = false;
        pubSnap.forEach(d => {
            if (currentUid && d.id === currentUid) return;
            const data = d.data() || {};
            if (normalizePseudoKey(data.pseudoLower || data.pseudo) === targetNorm) {
                pseudoTaken = true;
            }
        });
        if (pseudoTaken) {
            setGateError(`Le pseudo « ${pseudo} » est déjà rattaché à un compte. Choisissez-en un autre.`);
            return;
        }

        let user = pendingGoogleUser;
        if (!user) {
            const cred = await createUserWithEmailAndPassword(firebaseAuth, email, password);
            user = cred.user;
            createdNewEmailUser = true;
        }

        try {
            await updateProfile(user, { displayName: pseudo });
        } catch (e) {}

        let existingRole = 'player';
        if (user && user.uid) {
            try {
                const existingSnap = await getDoc(doc(firebaseDb, 'publicProfiles', user.uid));
                if (existingSnap.exists() && existingSnap.data().role === 'master') {
                    existingRole = 'master';
                }
            } catch (e) {}
        }

        try {
            await setDoc(doc(firebaseDb, 'publicProfiles', user.uid), {
                pseudo: pseudo,
                pseudoLower: targetNorm,
                role: existingRole,
                loginEmail: email,
                active: true,
                createdAt: serverTimestamp()
            }, { merge: true });

            await setDoc(doc(firebaseDb, 'privateProfiles', user.uid), {
                pseudo: pseudo,
                prenom: prenom,
                nom: nom,
                telephone: telephone,
                email: email,
                notes: '',
                updatedAt: serverTimestamp()
            }, { merge: true });
        } catch (fsErr) {
            if (createdNewEmailUser && user) {
                try { await deleteUser(user); } catch (e) {}
            }
            throw fsErr;
        }

        pendingGoogleUser = null;
        setStoredClubPassword(clubCode);

        const sessionRes = await exchangeFirebaseUserForAppSession(user, true);
        if (sessionRes.needsOnboarding) {
            setGateError("Profil enregistré dans Firestore, mais Apps Script n'a pas pu le lire (vérifiez le scope datastore et la version déployée).");
            return;
        }

        await activateAuthenticatedApp({ reloadData: true });
    } catch (err) {
        console.error("Erreur création de compte:", err);
        setGateError(formatFirebaseAuthError(err));
    } finally {
        if (btn) btn.disabled = false;
    }
}

function bindGateEnterKeysOnce() {
    const pwdLogin = document.getElementById('gate-login-password');
    if (pwdLogin && !pwdLogin.dataset.boundEnter) {
        pwdLogin.dataset.boundEnter = '1';
        pwdLogin.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') submitFirebaseLogin();
        });
    }
    const pwdRegConfirm = document.getElementById('gate-reg-password-confirm');
    if (pwdRegConfirm && !pwdRegConfirm.dataset.boundEnter) {
        pwdRegConfirm.dataset.boundEnter = '1';
        pwdRegConfirm.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') submitFirebaseRegister();
        });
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
        showLoginGate('login', reasonMessage || "Votre session a expiré. Veuillez vous reconnecter.");
    } finally {
        setTimeout(() => {
            isHandlingUnauthorizedSession = false;
        }, 300);
    }
}

async function deconnecterSession12h() {
    if (!confirm("Voulez-vous vous déconnecter et revenir à l'écran de connexion ?")) return;
    const tok = sessionToken;
    pendingGoogleUser = null;
    clearStoredAuthSession();
    clearStoredClubPassword();
    if (typeof clearPendingRequests === 'function') {
        clearPendingRequests();
    }

    try {
        await ensureFirebaseInitialized();
        await firebaseModules.signOut(firebaseAuth);
    } catch (e) {}

    showLoginGate('login', '');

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
        alert("⚠️ Action refusée : Vous devez être connecté avec un compte Directeur.");
        return false;
    }
    return true;
}

function lockLiveInterfaceForSpectator(lock) {
    const banner = document.getElementById('spectator-banner');
    if (banner) {
        banner.style.display = lock ? 'block' : 'none';
    }
    const playerLabel = document.getElementById('connected-player-label');
    if (playerLabel && currentUserPseudo) {
        playerLabel.innerText = currentUserPseudo;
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
    const btnMembres = document.getElementById('btn-membres');
    const masterContainer = document.getElementById('master-last-minute-container');

    if (masterContainer) {
        masterContainer.style.display = isMaster ? 'flex' : 'none';
    }
    if (btnMembres) {
        btnMembres.classList.toggle('hidden', !isMaster);
    }

    if (btnMaster) {
        if (isMaster) {
            btnMaster.classList.remove('hidden');
            btnMaster.innerText = `👑 Directeur (${currentUserPseudo || 'Actif'})`;
            btnMaster.style.backgroundColor = "#059669";
            lockLiveInterfaceForSpectator(false);
        } else if (trueFirebaseRole === 'master') {
            btnMaster.classList.remove('hidden');
            btnMaster.innerText = "👑 Repasser Directeur";
            btnMaster.style.backgroundColor = "#7c3aed";
            lockLiveInterfaceForSpectator(true);
        } else {
            btnMaster.classList.add('hidden');
            lockLiveInterfaceForSpectator(true);
        }
    }

    if (typeof renderTablesUI === 'function') {
        renderTablesUI();
    }
}

async function gererBoutonMaster() {
    if (trueFirebaseRole !== 'master') {
        alert("⚠️ Accès réservé au Directeur du club.");
        return;
    }

    if (isMaster) {
        if (confirm("Voulez-vous prévisualiser l'application en mode Joueur ?")) {
            writeStoredAuthSession("spectator", sessionToken, sessionExpiresAt, {
                pseudo: currentUserPseudo,
                trueRole: 'master'
            });
            mettreAJourBoutonMasterUI();
            if (typeof switchTab === 'function') switchTab('inscriptions');
        }
    } else {
        try {
            await ensureFirebaseInitialized();
            if (firebaseAuth && firebaseAuth.currentUser) {
                await exchangeFirebaseUserForAppSession(firebaseAuth.currentUser, true);
                mettreAJourBoutonMasterUI();
            } else {
                showLoginGate('login', '');
            }
        } catch (err) {
            alert("Erreur lors de la réactivation du mode Directeur : " + err.message);
        }
    }
}

async function chargerMembresFirestoreAdmin() {
    const container = document.getElementById('membres-admin-container');
    if (!container) return;

    if (!isMaster) {
        container.innerHTML = '<p style="color:#f43f5e;">Accès refusé : réservé au Directeur.</p>';
        return;
    }

    container.innerHTML = '<p class="muted-text">Chargement des fiches membres...</p>';

    try {
        await ensureFirebaseInitialized();
        const { collection, getDocs } = firebaseModules;

        const [pubSnap, privSnap] = await Promise.all([
            getDocs(collection(firebaseDb, 'publicProfiles')),
            getDocs(collection(firebaseDb, 'privateProfiles'))
        ]);

        const membersMap = {};
        pubSnap.forEach(d => {
            membersMap[d.id] = { uid: d.id, ...d.data() };
        });
        privSnap.forEach(d => {
            membersMap[d.id] = { ...(membersMap[d.id] || { uid: d.id }), ...d.data() };
        });

        const members = Object.values(membersMap).sort((a, b) =>
            String(a.pseudo || '').localeCompare(String(b.pseudo || ''), 'fr', { sensitivity: 'base' })
        );

        if (members.length === 0) {
            container.innerHTML = '<p class="muted-text">Aucun membre enregistré dans Firebase pour le moment.</p>';
            return;
        }

        let html = `
            <div style="overflow-x:auto;">
                <table style="width:100%; border-collapse:collapse; font-size:0.85rem;">
                    <thead>
                        <tr style="text-align:left; border-bottom:1px solid rgba(148,163,184,0.3);">
                            <th style="padding:0.5rem;">Pseudo</th>
                            <th style="padding:0.5rem;">Prénom</th>
                            <th style="padding:0.5rem;">Nom</th>
                            <th style="padding:0.5rem;">Téléphone</th>
                            <th style="padding:0.5rem;">E-mail</th>
                            <th style="padding:0.5rem;">Rôle</th>
                        </tr>
                    </thead>
                    <tbody>
        `;

        members.forEach(m => {
            const roleBadge = m.role === 'master' ? '👑 Directeur' : '🃏 Joueur';
            html += `
                <tr style="border-bottom:1px solid rgba(148,163,184,0.15);">
                    <td style="padding:0.5rem; font-weight:700;">${m.pseudo || '-'}</td>
                    <td style="padding:0.5rem;">${m.prenom || '-'}</td>
                    <td style="padding:0.5rem;">${m.nom || '-'}</td>
                    <td style="padding:0.5rem;">${m.telephone || '-'}</td>
                    <td style="padding:0.5rem;">${m.email || m.loginEmail || '-'}</td>
                    <td style="padding:0.5rem;">${roleBadge}</td>
                </tr>
            `;
        });

        html += `</tbody></table></div>`;
        container.innerHTML = html;
    } catch (err) {
        console.error("Erreur lecture membres Firestore:", err);
        container.innerHTML = `<p style="color:#f43f5e;">Erreur lors de la lecture des fiches membres : ${err.message}</p>`;
    }
}

window.addEventListener('DOMContentLoaded', async () => {
    initGateThemeMode();
    bindGateEnterKeysOnce();

    if (hasValidSession12h()) {
        activateAuthenticatedApp({ reloadData: true });
        return;
    }

    try {
        await ensureFirebaseInitialized();
        const { onAuthStateChanged } = firebaseModules;
        const unsubscribe = onAuthStateChanged(firebaseAuth, async (user) => {
            unsubscribe();
            if (user) {
                try {
                    const sessionRes = await exchangeFirebaseUserForAppSession(user, false);
                    if (sessionRes.needsOnboarding) {
                        pendingGoogleUser = user;
                        showLoginGate('register', '');
                    } else {
                        await activateAuthenticatedApp({ reloadData: true });
                    }
                } catch (e) {
                    showLoginGate('login', e.message || '');
                }
            } else {
                showLoginGate('login', '');
            }
        });
    } catch (err) {
        console.error("Erreur initialisation Firebase au démarrage:", err);
        showLoginGate('login', err.message || '');
    }
});