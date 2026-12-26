const SUPABASE_URL = 'https://ssqmpzptapglvyyserok.supabase.co';
const SUPABASE_KEY = 'sb_publishable_DMl-vFYAKxX8BS1IR_3X0Q_KOey2ARr';

const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: window.location.protocol !== 'file:' }
});

let utilisateurConnecte = null;
let estProfesseur = false;
let CONTENU_SITE = {};
let progressionEleve = {};
let sectionActuelle = "algebre";
let statsSite = {};
let pageStatsActive = false;
let minuteurExercice = null;

// Une section sans champ "mode" appartient aux Olympiades
const MODES = { olympiades: 'Olympiades', college: 'Collège' };
// En mode Collège, une section est un niveau et ses catégories sont les onglets du menu
let categorieActuelle = 0;
let pageNiveauxActive = false;

// Variables pour l'éditeur visuel du professeur
let adminFullData = null;
let admSec = null;
let admCatIdx = 0;
let admChapIdx = 0;

// Au chargement, vérifier si une session est active
window.addEventListener('DOMContentLoaded', async () => {
    const { data: { session } } = await db.auth.getSession();
    if (session) initialiserSession(session.user);
});

let editeurModifie = false;

// Retour / Suivant du navigateur : chaque page du site a sa propre adresse
window.addEventListener('popstate', () => {
    if (!utilisateurConnecte) return;
    if (editeurModifie) {
        if (!confirm("Les modifications non enregistrées seront perdues. Quitter l'éditeur ?")) {
            // L'adresse a déjà changé : on remet celle de l'éditeur, resté affiché
            history.pushState(null, '', '#/prof/edition');
            return;
        }
        editeurModifie = false;
    }
    afficherRoute();
});

// Fermeture de l'onglet ou rechargement pendant une modification
window.addEventListener('beforeunload', e => {
    if (!editeurModifie) return;
    e.preventDefault();
    e.returnValue = '';
});

// Réponses cachées des cours (<span class="reponse-cachee">) : un clic ou un toucher les révèle.
document.addEventListener('click', e => {
    const cachee = e.target.closest?.('.reponse-cachee');
    if (cachee) cachee.classList.add('revelee');
});

function suivreModificationsEditeur() {
    editeurModifie = false;
    const container = document.getElementById('main-container');
    container.oninput = container.onchange = () => {
        if (location.hash === '#/prof/edition') editeurModifie = true;
    };
}

function changerRoute(route) {
    // Toute autre page affichée a remplacé l'éditeur
    if (route !== '#/prof/edition') editeurModifie = false;
    if (location.hash === route) return;
    history.pushState(null, '', route);
    window.scrollTo(0, 0);
}

async function afficherRoute() {
    const [page, a, b, c] = location.hash.replace(/^#\//, '').split('/');

    if (page === 'prof' && estProfesseur) {
        // Un éditeur fermé n'est pas rouvert : on revient au tableau de bord
        if (a === 'edition') history.replaceState(null, '', '#/prof');
        if (!adminFullData) await chargerDonneesProf();
        construireBarreNavigation();
        if (a === 'suivi') return b ? afficherSuiviEleve(b) : afficherSuiviElevesProf();
        return afficherTableauDeBordProf();
    }
    if (page === 'stats') return afficherStatistiques();

    const chap = CONTENU_SITE[a] ? trouverObjetChapitre(a, b) : null;
    if (page === 'theorie' && chap?.theorie?.some(th => th.id === c)) return afficherTheorie(a, b, c);
    if (page === 'exercice' && chap?.exercices?.some(exo => exo.id === c)
        && (!chap.prerequis || chapitreEstComplete(chap.prerequis))) {
        return afficherExercice(a, b, c);
    }

    const sectionDemandee = page === 'section' && CONTENU_SITE[a];
    const niveauAChoisir = !sectionDemandee && modeActuel() === 'college' && !niveauMemorise();
    if (page === 'niveaux' || niveauAChoisir) {
        history.replaceState(null, '', '#/niveaux');
        return afficherNiveaux();
    }
    const secKey = sectionDemandee ? a : sectionActuelle;
    const catIdx = indexCategorieValide(secKey, sectionDemandee ? parseInt(b) : categorieActuelle);
    history.replaceState(null, '', routeSection(secKey, catIdx));
    afficherSection(secKey, catIdx);
}

async function tentativeConnexion(e) {
    if (e) e.preventDefault();
    const loginError = document.getElementById('login-error');
    const btn = document.getElementById('login-btn');
    loginError.style.display = 'none';
    btn.textContent = "Vérification en cours...";

    let idSaisi = document.getElementById('login-id').value.trim().toLowerCase();
    const pwdSaisi = document.getElementById('login-pwd').value;
    const emailInterne = idSaisi.includes('@') ? idSaisi : `${idSaisi}@maths.local`;

    const { data, error } = await db.auth.signInWithPassword({
        email: emailInterne,
        password: pwdSaisi
    });

    btn.textContent = "Accéder à l'entraînement";
    if (error) {
        loginError.innerHTML = `Identifiant ou mot de passe incorrect.`;
        loginError.style.display = "block";
    } else if (data?.user) {
        initialiserSession(data.user);
    }
}

async function initialiserSession(user) {
    utilisateurConnecte = user;
    const identifiantCourt = user.email.split('@')[0];
    // La liste des comptes prof est sur le serveur (private.profs).
    const { data: prof } = await db.rpc('est_prof');
    estProfesseur = prof === true;

    document.getElementById('user-display').textContent = `👤 ${identifiantCourt}`;
    if (estProfesseur) {
        document.getElementById('btn-admin').style.display = 'inline-block';
    }

    document.getElementById('login-screen').style.display = 'none';
    document.getElementById('app-screen').style.display = 'block';

    await rechargerSiteEleve();

    if (Object.keys(CONTENU_SITE).length === 0) {
        if (estProfesseur) {
            ouvrirPanneauProf();
        } else {
            document.getElementById('main-container').innerHTML = `<div class="content-box">Le professeur n'a pas encore publié les chapitres.</div>`;
        }
        return;
    }

    const modeMemorise = localStorage.getItem('mode');
    sectionActuelle = (modeMemorise === 'college' && niveauMemorise())
        || sectionsDuMode(modeMemorise)[0] || Object.keys(CONTENU_SITE)[0];
    await Promise.all([chargerProgressionEleve(), chargerStatistiques()]);
    await afficherRoute();
}

async function rechargerSiteEleve() {
    const { data: siteData } = await db.rpc('charger_site_eleve');
    CONTENU_SITE = siteData || {};
}

async function seDeconnecter() {
    await db.auth.signOut();
    history.replaceState(null, '', location.pathname);
    window.location.reload();
}

// =========================================================================
// PARTIE ÉLÈVE : NAVIGATION, COURS ET EXERCICES
// =========================================================================
async function chargerProgressionEleve() {
    const { data } = await db
        .from('reponses_eleves')
        .select('question_id, reponse_donnee, est_correct')
        .eq('user_id', utilisateurConnecte.id)
        .order('created_at', { ascending: true });

    progressionEleve = {};
    if (data) {
        data.forEach(row => {
            const dejaReussi = progressionEleve[row.question_id]?.est_correct || false;
            progressionEleve[row.question_id] = {
                est_correct: dejaReussi || row.est_correct,
                reponse: row.reponse_donnee
            };
        });
    }
    mettreAJourScore();
}

function modeDeSection(section) {
    return section?.mode === 'college' ? 'college' : 'olympiades';
}

function modeActuel() {
    return modeDeSection(CONTENU_SITE[sectionActuelle]);
}

function sectionsDuMode(mode) {
    return Object.keys(CONTENU_SITE).filter(key => modeDeSection(CONTENU_SITE[key]) === mode);
}

// Dernier niveau ouvert par l'élève, s'il existe toujours
function niveauMemorise() {
    const niveau = localStorage.getItem('niveau');
    return sectionsDuMode('college').includes(niveau) ? niveau : null;
}

function indexCategorieValide(secKey, catIdx) {
    return CONTENU_SITE[secKey]?.categories?.[catIdx] ? catIdx : 0;
}

function routeSection(secKey, catIdx) {
    const college = modeDeSection(CONTENU_SITE[secKey]) === 'college';
    return college ? `#/section/${secKey}/${catIdx}` : `#/section/${secKey}`;
}

function retourAccueil() {
    if (pageNiveauxActive) afficherNiveaux();
    else afficherSection(sectionActuelle);
}

function changerMode(mode) {
    if (mode === 'college') {
        const niveau = niveauMemorise();
        return niveau ? afficherSection(niveau) : afficherNiveaux();
    }
    const premiere = sectionsDuMode(mode)[0];
    if (premiere) afficherSection(premiere);
}

// Chaque mode a son propre total de points
function mettreAJourScore() {
    let totalPoints = 0;
    for (const secKey of sectionsDuMode(modeActuel())) {
        (CONTENU_SITE[secKey].categories || []).forEach(cat => {
            (cat.chapitres || []).forEach(chap => {
                (chap.exercices || []).forEach(exo => {
                    if (progressionEleve[exo.id]?.est_correct) totalPoints += exo.points;
                });
            });
        });
    }
    document.getElementById('score-display').textContent = `${totalPoints} pts`;
}

function construireBarreNavigation() {
    const nav = document.getElementById('nav-sections');
    nav.innerHTML = '';
    const mode = modeActuel();
    localStorage.setItem('mode', mode);
    document.getElementById('nav-modes').innerHTML = Object.keys(MODES)
        .filter(m => sectionsDuMode(m).length > 0)
        .map(m => `<button class="mode-btn ${m === mode ? 'active' : ''}" onclick="changerMode('${m}')">${MODES[m]}</button>`)
        .join('');
    mettreAJourScore();
    // Les onglets d'un niveau sont nombreux : ils occupent leur propre ligne
    document.querySelector('.navbar').classList.toggle('mode-college', mode === 'college');

    const ajouterOnglet = (texte, actif, action) => {
        const btn = document.createElement('button');
        btn.className = `nav-btn ${actif ? 'active' : ''}`;
        btn.textContent = texte;
        btn.onclick = action;
        nav.appendChild(btn);
        return btn;
    };

    // Pas de classement en mode Collège
    if (mode === 'college') {
        const titre = pageNiveauxActive ? 'Choix du niveau' : `Niveau : ${CONTENU_SITE[sectionActuelle].titre}`;
        ajouterOnglet(titre, pageNiveauxActive, afficherNiveaux).classList.add('nav-niveau');
        if (pageNiveauxActive) return;
        localStorage.setItem('niveau', sectionActuelle);
        (CONTENU_SITE[sectionActuelle].categories || []).forEach((cat, idx) => {
            ajouterOnglet(cat.nom, idx === categorieActuelle, () => afficherSection(sectionActuelle, idx));
        });
        return;
    }

    for (const key of sectionsDuMode(mode)) {
        ajouterOnglet(CONTENU_SITE[key].titre, key === sectionActuelle && !pageStatsActive, () => afficherSection(key));
    }
    ajouterOnglet('Statistiques', pageStatsActive, afficherStatistiques);
}

function afficherNiveaux() {
    const niveaux = sectionsDuMode('college');
    if (niveaux.length === 0) return;
    if (modeActuel() !== 'college') sectionActuelle = niveaux[0];
    pageStatsActive = false;
    pageNiveauxActive = true;
    changerRoute('#/niveaux');
    construireBarreNavigation();
    document.getElementById('main-container').innerHTML = `
        <h1 class="page-title">Choisissez un niveau</h1>
        <p>Tous les niveaux sont ouverts : vous pouvez en changer à tout moment.</p>
        <div class="niveaux">
            ${niveaux.map(key => {
                const exercices = (CONTENU_SITE[key].categories || [])
                    .flatMap(cat => cat.chapitres || [])
                    .flatMap(chap => chap.exercices || []);
                const resolus = exercices.filter(exo => progressionEleve[exo.id]?.est_correct).length;
                return `
                    <button class="niveau-carte" onclick="afficherSection('${key}')">
                        <b>${CONTENU_SITE[key].titre}</b>
                        <span>${exercices.length === 0 ? 'Bientôt disponible' : `Résolus : ${resolus}/${exercices.length}`}</span>
                    </button>
                `;
            }).join('')}
        </div>
    `;
}

function chapitreEstComplete(chapId) {
    for (const secKey in CONTENU_SITE) {
        for (const cat of (CONTENU_SITE[secKey].categories || [])) {
            for (const chap of (cat.chapitres || [])) {
                if (chap.id === chapId) {
                    if (!chap.exercices || chap.exercices.length === 0) return true;
                    return chap.exercices.every(exo => progressionEleve[exo.id]?.est_correct);
                }
            }
        }
    }
    // Un prérequis supprimé ne doit pas verrouiller le chapitre pour toujours
    return true;
}

function trouverTitreChapitre(chapId) {
    for (const secKey in CONTENU_SITE) {
        for (const cat of (CONTENU_SITE[secKey].categories || [])) {
            for (const chap of (cat.chapitres || [])) {
                if (chap.id === chapId) return chap.titre;
            }
        }
    }
    return chapId;
}

function afficherSection(secKey, catIdx) {
    if (!CONTENU_SITE[secKey]) secKey = Object.keys(CONTENU_SITE)[0];
    if (!secKey) return;
    // Sans onglet précisé, on garde celui du niveau déjà ouvert
    categorieActuelle = indexCategorieValide(secKey, catIdx ?? (secKey === sectionActuelle ? categorieActuelle : 0));
    sectionActuelle = secKey;
    pageStatsActive = false;
    pageNiveauxActive = false;
    changerRoute(routeSection(secKey, categorieActuelle));
    construireBarreNavigation();
    const section = CONTENU_SITE[secKey];
    const container = document.getElementById('main-container');
    const college = modeActuel() === 'college';
    const categories = college ? (section.categories || []).slice(categorieActuelle, categorieActuelle + 1) : (section.categories || []);
    const aucunChapitre = !categories.some(cat => (cat.chapitres || []).length > 0);
    const titrePage = college
        ? `<span class="page-title-parent">Collège &gt; <a onclick="afficherNiveaux()">${section.titre}</a> &gt;</span> ${categories[0]?.nom || ''}`
        : `<span class="page-title-parent">Théorie &gt;</span> ${section.titre}`;

    let html = `
        <h1 class="page-title">${titrePage}</h1>
        ${section.intro ? `<h3>Introduction</h3><p>${section.intro}</p>` : ''}
        <h3>Chapitres</h3>
        ${college && aucunChapitre ? `<p class="module-vide">Les exercices de cette section arrivent bientôt.</p>` : ''}
    `;

    categories.forEach(cat => {
        // En mode Collège, le nom de la catégorie est déjà le titre de la page
        html += `${college ? '' : `<h4 class="category-title">${cat.nom}</h4>`}<p>${cat.sousTitre || ''}</p>`;
        (cat.chapitres || []).forEach(chap => {
            const prerequisOk = !chap.prerequis || chapitreEstComplete(chap.prerequis);
            const exercices = chap.exercices || [];
            const resolus = exercices.filter(exo => progressionEleve[exo.id]?.est_correct);
            const couleur = !prerequisOk ? 'greyy' : (exercices.length > 0 && resolus.length === exercices.length ? 'greeny' : 'yellowy');
            const points = resolus.reduce((total, exo) => total + exo.points, 0);
            const pointsTotal = exercices.reduce((total, exo) => total + exo.points, 0);
            // En mode Collège, le cours est facultatif : sans cours, la carte ne montre que les exercices
            const sansCours = college && (chap.theorie || []).length === 0;

            html += `
                <div class="chapter-card ${couleur}">
                    <div class="chapter-title-bar">
                        <a class="chapter-title" onclick="ouvrirChapitre('${secKey}', '${chap.id}')">${chap.titre}</a>
                    </div>
                    <div class="chapter-body">
                        <p>${chap.description || ''}</p>
                        ${!prerequisOk ? `<p><b>Pour pouvoir accéder aux exercices de ce chapitre, vous devez d'abord compléter : <i>${trouverTitreChapitre(chap.prerequis)}</i></b></p>` : ''}
                        <div class="chapter-modules ${sansCours ? 'sans-cours' : ''}">
                            ${sansCours ? '' : `<div class="module">
                                <h5>Théorie</h5>
                                ${(chap.theorie || []).length === 0 ? `<p class="module-vide">Aucun cours pour le moment</p>` : `
                                    <ul>
                                        ${chap.theorie.map(th => `<li><a onclick="afficherTheorie('${secKey}', '${chap.id}', '${th.id}')">${th.titre}</a></li>`).join('')}
                                    </ul>
                                `}
                            </div>`}
                            <div class="module">
                                <h5>Exercices</h5>
                                ${exercices.length === 0 ? `<p class="module-vide">Aucun exercice</p>` : `
                                    <div class="exo-pills">
                                        ${exercices.map(exo => {
                                            const statut = progressionEleve[exo.id];
                                            const classeStatut = !prerequisOk ? 'locked' : (statut?.est_correct ? 'solved' : (statut ? 'failed' : ''));
                                            const actionClic = prerequisOk ? `onclick="afficherExercice('${secKey}', '${chap.id}', '${exo.id}')"` : `title="Terminez d'abord : ${echapperAttr(trouverTitreChapitre(chap.prerequis))}"`;
                                            return `<div class="exo-pill ${classeStatut}" ${actionClic}>${exo.numero}</div>`;
                                        }).join('')}
                                    </div>
                                `}
                            </div>
                            <div class="module">
                                <h5>Ma progression</h5>
                                <p>Résolus : <b>${resolus.length}/${exercices.length}</b></p>
                                <p>Points : <b>${points}/${pointsTotal}</b></p>
                            </div>
                        </div>
                    </div>
                </div>
            `;
        });
    });

    container.innerHTML = html;
    rendreLatex();
}

function ouvrirChapitre(secKey, chapId) {
    const chap = trouverObjetChapitre(secKey, chapId);
    const prerequisOk = !chap.prerequis || chapitreEstComplete(chap.prerequis);
    if ((chap.theorie || []).length > 0) afficherTheorie(secKey, chapId, chap.theorie[0].id);
    else if (prerequisOk && (chap.exercices || []).length > 0) afficherExercice(secKey, chapId, chap.exercices[0].id);
}

function menuChapitre(secKey, chap, idActif) {
    const prerequisOk = !chap.prerequis || chapitreEstComplete(chap.prerequis);
    const theorie = (chap.theorie || []).map(th => `
        <a class="side-item ${th.id === idActif ? 'active' : ''}" onclick="afficherTheorie('${secKey}', '${chap.id}', '${th.id}')">${th.titre}</a>
    `).join('');
    const exercices = (chap.exercices || []).map(exo => {
        if (!prerequisOk) return `<span class="side-item locked">🔒 Exercice ${exo.numero}</span>`;
        const statut = progressionEleve[exo.id];
        const classeStatut = statut?.est_correct ? 'solved' : (statut ? 'failed' : '');
        return `<a class="side-item ${classeStatut} ${exo.id === idActif ? 'active' : ''}" onclick="afficherExercice('${secKey}', '${chap.id}', '${exo.id}')">Exercice ${exo.numero}</a>`;
    }).join('');

    return `
        ${theorie ? `<h5>Points théoriques</h5><div class="side-list">${theorie}</div>` : ''}
        ${exercices ? `<h5>Exercices</h5><div class="side-list">${exercices}</div>` : ''}
    `;
}

function afficherPageChapitre(secKey, chap, idActif, contenu) {
    const section = CONTENU_SITE[secKey];
    sectionActuelle = secKey;
    categorieActuelle = Math.max(0, section.categories.findIndex(cat => (cat.chapitres || []).includes(chap)));
    pageStatsActive = false;
    pageNiveauxActive = false;
    construireBarreNavigation();
    const parents = modeActuel() === 'college'
        ? `Collège &gt; <a onclick="afficherNiveaux()">${section.titre}</a> &gt; <a onclick="afficherSection('${secKey}', ${categorieActuelle})">${section.categories[categorieActuelle].nom}</a> &gt;`
        : `Théorie &gt; <a onclick="afficherSection('${secKey}')">${section.titre}</a> &gt;`;
    document.getElementById('main-container').innerHTML = `
        <h1 class="page-title">
            <span class="page-title-parent">${parents}</span>
            ${chap.titre}
        </h1>
        <div class="chapter-layout">
            <aside id="chapter-menu">${menuChapitre(secKey, chap, idActif)}</aside>
            <div class="chapter-main">${contenu}</div>
        </div>
    `;
    rendreLatex();
}

function afficherTheorie(secKey, chapId, thId) {
    const chap = trouverObjetChapitre(secKey, chapId);
    const th = chap.theorie.find(t => t.id === thId);
    changerRoute(`#/theorie/${secKey}/${chapId}/${thId}`);
    afficherPageChapitre(secKey, chap, thId, th.contenu);
}

function pastillesExercice(exo) {
    const stats = statsSite.exos?.[exo.id];
    return `
        <span class="pill pill-grey">${exo.points} point${exo.points > 1 ? 's' : ''}</span>
        ${stats ? `
            <span class="pill pill-blue">Résolu ${stats.resolus} fois</span>
            <span class="pill pill-green">${stats.taux}% au 1<sup>er</sup> essai</span>
        ` : ''}
    `;
}

// Détache le calcul du mot "Calculer" qui le précède
function aererEnonce(enonce) {
    return enonce.replace(/Calculer\s+\$/g, () => 'Calculer&emsp;$');
}

// Une équation peut n'avoir aucune solution, ou tous les réels pour solutions.
// Les raccourcis sont proposés pour toutes les équations du Collège, pour ne pas trahir ces cas.
const ENSEMBLES_SOLUTIONS = { v: '\\varnothing', r: '\\mathbb{R}' };

function estEquationCollege(secKey, exo) {
    return modeDeSection(CONTENU_SITE[secKey]) === 'college' && exo.type === 'latex' && /résoudre[\s\S]*équation/i.test(exo.enonce);
}

function boutonsEnsembles() {
    return `
        <div class="ensembles-solutions">
            <button type="button" class="btn-ensemble" data-lettre="v">Aucune solution&ensp;$\\varnothing$</button>
            <button type="button" class="btn-ensemble" data-lettre="r">Tous les réels&ensp;$\\mathbb{R}$</button>
            <span>ou tapez <kbd>v</kbd> (vide) ou <kbd>r</kbd> (réels)</span>
        </div>
    `;
}

function attacherEnsembles() {
    const mf = document.getElementById('reponse-eleve');
    // Seulement si la lettre est seule dans la zone de réponse
    mf.addEventListener('input', () => {
        const symbole = ENSEMBLES_SOLUTIONS[(mf.value || '').trim().toLowerCase()];
        if (symbole) mf.value = symbole;
    });
    document.querySelectorAll('.btn-ensemble').forEach(btn => btn.addEventListener('click', () => {
        mf.value = ENSEMBLES_SOLUTIONS[btn.dataset.lettre];
        mf.focus();
    }));
}

function afficherExercice(secKey, chapId, exoId) {
    const chap = trouverObjetChapitre(secKey, chapId);
    const exo = chap.exercices.find(e => e.id === exoId);
    changerRoute(`#/exercice/${secKey}/${chapId}/${exoId}`);
    // Un exercice résolu reste ouvert : l'élève repart d'une zone vide pour s'entraîner
    const dejaReussi = progressionEleve[exo.id]?.est_correct || false;

    let zoneInteraction = '';
    if (exo.type === 'latex') {
        zoneInteraction = `
            <label class="answer-label">Votre réponse</label>
            <math-field id="reponse-eleve"></math-field>
            ${estEquationCollege(secKey, exo) ? boutonsEnsembles() : ''}
        `;
    } else if (exo.type === 'qcm') {
        const lettres = ['A', 'B', 'C', 'D', 'E', 'F'];
        zoneInteraction = `
            <label class="answer-label">Votre réponse</label>
            <div class="options-list">
                ${(exo.options || []).map((opt, idx) => `
                    <div class="option-item" data-index="${idx}">
                        <div class="option-letter">${lettres[idx] || (idx + 1)}</div>
                        <div class="option-content">${opt.texte}</div>
                    </div>
                `).join('')}
            </div>
        `;
    }

    afficherPageChapitre(secKey, chap, exoId, `
        <div class="exo-header">
            <h2>Exercice ${exo.numero}</h2>
            <div class="pills" id="exo-pastilles">${pastillesExercice(exo)}</div>
        </div>
        <div class="exo-enonce">${aererEnonce(exo.enonce)}</div>
        ${zoneInteraction}
        <button class="btn-primary btn-soumettre" id="btn-valider-exo">Soumettre</button>
        <span id="exo-tentatives" class="exo-tentatives"></span>
        <div id="feedback-exo" class="feedback-box ${dejaReussi ? 'correct' : ''}" style="${dejaReussi ? 'display:block' : ''}">
            ${dejaReussi ? '✨ Vous avez déjà résolu cet exercice avec succès ! Vous pouvez y répondre à nouveau pour vous entraîner (sans points supplémentaires).' : ''}
        </div>
        <div id="solution-exo" data-exo="${exo.id}"></div>
    `);

    attacherEvenementsExercice(secKey, chap, exo);
    if (dejaReussi) chargerSolutionExercice(exo.id);
    else chargerEtatExercice(exo.id);
}

// Le corrigé n'est jamais envoyé avec le site : le serveur ne le donne qu'après une bonne réponse.
async function chargerSolutionExercice(exoId) {
    const { data } = await db.rpc('solution_exercice', { p_exo_id: exoId });
    afficherSolution(exoId, data);
}

function afficherSolution(exoId, solution) {
    const zone = document.getElementById('solution-exo');
    // L'élève a pu changer d'exercice pendant le chargement
    if (!zone || zone.dataset.exo !== exoId || !solution) return;
    zone.innerHTML = `
        <div class="solution-box">
            <h3>Solution</h3>
            <div class="solution-contenu">${solution}</div>
        </div>
    `;
    if (window.renderMathInElement) {
        renderMathInElement(zone, {
            delimiters: [{left: '$$', right: '$$', display: true}, {left: '$', right: '$', display: false}]
        });
    }
}

async function chargerEtatExercice(exoId) {
    const { data } = await db.rpc('etat_exercice', { p_exo_id: exoId });
    if (data) appliquerEtatExercice(exoId, data);
}

function formaterAttente(secondes) {
    const heures = Math.floor(secondes / 3600);
    const minutes = Math.floor(secondes / 60) % 60;
    if (heures > 0) return `${heures} h ${minutes} min`;
    if (minutes > 0) return `${minutes} min ${secondes % 60} s`;
    return `${secondes} s`;
}

function appliquerEtatExercice(exoId, etat) {
    const btnValider = document.getElementById('btn-valider-exo');
    const info = document.getElementById('exo-tentatives');
    clearInterval(minuteurExercice);
    if (!btnValider || !info) return;

    btnValider.disabled = !!etat.bloque;
    if (!etat.bloque) {
        const restantes = etat.tentatives_restantes;
        info.textContent = restantes ? `${restantes} tentative${restantes > 1 ? 's' : ''} avant la prochaine attente` : '';
        return;
    }

    const fin = Date.now() + etat.secondes_restantes * 1000;
    const actualiser = () => {
        // L'élève a quitté la page de l'exercice
        if (!info.isConnected) return clearInterval(minuteurExercice);
        const secondes = Math.ceil((fin - Date.now()) / 1000);
        if (secondes <= 0) {
            clearInterval(minuteurExercice);
            return chargerEtatExercice(exoId);
        }
        info.textContent = `⏳ Prochaine tentative dans ${formaterAttente(secondes)}`;
    };
    actualiser();
    minuteurExercice = setInterval(actualiser, 1000);
}

async function chargerStatistiques() {
    const { data } = await db.rpc('statistiques_site');
    statsSite = data || {};
}

async function afficherStatistiques() {
    // Le classement ne concerne que les Olympiades
    if (modeActuel() === 'college') sectionActuelle = sectionsDuMode('olympiades')[0] || sectionActuelle;
    pageStatsActive = true;
    pageNiveauxActive = false;
    changerRoute('#/stats');
    construireBarreNavigation();
    await chargerStatistiques();
    const podium = statsSite.podium || [];
    const formater = nombre => (nombre || 0).toLocaleString('fr-FR');

    document.getElementById('main-container').innerHTML = `
        <h1 class="page-title">Statistiques</h1>
        <div class="stats-box">
            <div><b>${formater(statsSite.eleves_classes)}</b> élèves classés</div>
            <div><b>${formater(statsSite.exercices_resolus)}</b> exercices résolus</div>
            <div><b>${formater(statsSite.points_distribues)}</b> points distribués</div>
        </div>
        <h3>Meilleurs scores</h3>
        <p>Le classement est anonyme : seul ton propre score est signalé.</p>
        ${podium.length === 0 ? `<p class="module-vide">Aucun score pour le moment.</p>` : `
            <table class="score-table">
                <thead><tr><th>Rang</th><th>Élève</th><th>Score</th></tr></thead>
                <tbody>
                    ${podium.map(ligne => `
                        <tr class="${ligne.moi ? 'score-moi' : ''}">
                            <td>${ligne.rang}</td>
                            <td>${ligne.moi ? 'Toi' : 'Élève anonyme'}</td>
                            <td>${formater(ligne.score)} pts</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        `}
        <p>${statsSite.mon_rang ? `Ton rang : <b>${statsSite.mon_rang}</b> sur ${formater(statsSite.eleves_classes)}` : `Résous un exercice pour entrer dans le classement.`}</p>
    `;
}

function attacherEvenementsExercice(secKey, chap, exo) {
    const btnValider = document.getElementById('btn-valider-exo');
    const feedback = document.getElementById('feedback-exo');
    let indexQcmChoisi = null;

    if (estEquationCollege(secKey, exo)) attacherEnsembles();

    if (exo.type === 'qcm') {
        const items = document.querySelectorAll('.option-item');
        items.forEach(item => {
            item.addEventListener('click', () => {
                items.forEach(i => i.classList.remove('selected'));
                item.classList.add('selected');
                indexQcmChoisi = parseInt(item.getAttribute('data-index'));
                feedback.style.display = 'none';
            });
        });
    }

    btnValider.addEventListener('click', async () => {
        let reponseBrute = "";
        let reponseClean = "";

        if (exo.type === 'latex') {
            const mf = document.getElementById('reponse-eleve');
            reponseBrute = mf.value || "";
            reponseClean = nettoyerLatex(reponseBrute);
            if (!reponseClean) return afficherFeedback(feedback, "Veuillez entrer une réponse.", false);
        } else if (exo.type === 'qcm') {
            if (indexQcmChoisi === null) return afficherFeedback(feedback, "Veuillez sélectionner une proposition.", false);
            reponseBrute = `Choix_${indexQcmChoisi}`;
            reponseClean = indexQcmChoisi.toString();
        }

        // Lu avant l'envoi : la progression est rechargée juste après la correction
        const dejaReussi = progressionEleve[exo.id]?.est_correct || false;
        btnValider.textContent = "Vérification en cours...";
        const { data: res, error } = await db.rpc('verifier_reponse_serveur', {
            p_exo_id: exo.id,
            p_reponse_clean: reponseClean,
            p_reponse_brute: reponseBrute
        });
        btnValider.textContent = "Soumettre";

        if (error || !res) {
            return afficherFeedback(feedback, "Erreur lors de la vérification.", false);
        }
        if (res.error) {
            return afficherFeedback(feedback, res.error, false);
        }
        appliquerEtatExercice(exo.id, res.etat || {});
        if (res.bloque) {
            return afficherFeedback(feedback, "Trop de tentatives : votre réponse n'a pas été prise en compte.", false);
        }

        if (res.est_correct) {
            afficherFeedback(feedback, dejaReussi
                ? `✨ Bravo ! C'est exact (exercice déjà résolu : pas de points supplémentaires).`
                : `✨ Bravo ! C'est exact (+${res.points} points).`, true);
            afficherSolution(exo.id, res.solution);
        } else {
            // Le serveur n'envoie l'indice qu'à partir du deuxième essai faux
            const complement = res.indice
                ? '<br>💡 <b>Indice :</b> ' + res.indice
                : (res.indice_bientot ? '<br>💡 Un indice vous sera proposé si votre prochain essai est faux.' : '');
            afficherFeedback(feedback, `Ce n'est pas la bonne réponse. ${complement}`, false);
        }

        await Promise.all([chargerProgressionEleve(), chargerStatistiques()]);
        document.getElementById('chapter-menu').innerHTML = menuChapitre(secKey, chap, exo.id);
        document.getElementById('exo-pastilles').innerHTML = pastillesExercice(exo);
        rendreLatex();
    });
}

// =========================================================================
// ESPACE PROFESSEUR VISUEL (ZÉRO JSON À MANIPULER !)
// =========================================================================
async function ouvrirPanneauProf() {
    await chargerDonneesProf();
    admCatIdx = 0;
    admChapIdx = 0;

    afficherTableauDeBordProf();
}

async function chargerDonneesProf() {
    const { data: configRow } = await db.from('configuration_site').select('data').eq('id', 1).single();
    if (configRow && configRow.data && Object.keys(configRow.data).length > 0) {
        adminFullData = configRow.data;
    } else {
        adminFullData = obtenirModeleInitial();
        await sauvegarderSilence();
    }

    if (!admSec || !adminFullData[admSec]) admSec = Object.keys(adminFullData)[0];
}

function retourTableauProf() {
    if (location.hash === '#/prof/edition') history.back();
    else afficherTableauDeBordProf();
}

async function sauvegarderSilence() {
    const { error } = await db.from('configuration_site').upsert({ id: 1, data: adminFullData });
    if (error) {
        alert("Erreur lors de la sauvegarde sur Supabase : " + error.message);
        return false;
    }
    await rechargerSiteEleve();
    construireBarreNavigation();
    return true;
}

async function afficherTableauDeBordProf() {
    changerRoute('#/prof');
    const container = document.getElementById('main-container');
    
    // Sécuriser les index sélectionnés
    const secKeys = Object.keys(adminFullData);
    if (!admSec || !adminFullData[admSec]) admSec = secKeys[0];
    const secObj = adminFullData[admSec];
    if (!secObj.categories) secObj.categories = [];
    if (admCatIdx >= secObj.categories.length) admCatIdx = Math.max(0, secObj.categories.length - 1);
    const catObj = secObj.categories[admCatIdx] || null;
    if (catObj && !catObj.chapitres) catObj.chapitres = [];
    if (catObj && admChapIdx >= catObj.chapitres.length) admChapIdx = Math.max(0, catObj.chapitres.length - 1);
    const chapObj = (catObj && catObj.chapitres[admChapIdx]) ? catObj.chapitres[admChapIdx] : null;

    // Liste de tous les chapitres pour le menu "Prérequis"
    const tousLesChapitres = [];
    for (const k in adminFullData) {
        (adminFullData[k].categories || []).forEach(c => {
            (c.chapitres || []).forEach(ch => {
                if (!chapObj || ch.id !== chapObj.id) {
                    tousLesChapitres.push({ id: ch.id, titre: `${adminFullData[k].titre} > ${ch.titre}` });
                }
            });
        });
    }

    container.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:20px;">
            <button class="back-btn" style="margin:0;" onclick="afficherSection(sectionActuelle)">← Quitter le Mode Prof</button>
            <div style="display:flex; gap:10px;">
                <button class="nav-btn active" onclick="afficherTableauDeBordProf()">📚 Gérer les Cours & Exos</button>
                <button class="nav-btn" onclick="afficherSuiviElevesProf()">📊 Résultats des Élèves</button>
            </div>
        </div>

        <!-- 1. SÉLECTEUR D'ARBORESCENCE (Section > Catégorie > Chapitre) -->
        <div class="content-box" style="margin-bottom:25px; padding:25px 30px;">
            <div class="breadcrumb">1. Choisissez où travailler</div>
            <div style="display:grid; grid-template-columns: 1fr 1fr 1fr; gap:18px; margin-top:12px;">
                
                <!-- Colonne Section -->
                <div style="background:var(--bg-subtle); padding:15px; border-radius:10px; border:1px solid var(--border-color);">
                    <label style="font-size:0.8rem; color:var(--text-muted); font-weight:600; text-transform:uppercase;">1. Domaine (Section)</label>
                    <select class="form-input" style="margin:8px 0;" onchange="changerSelectionProf('sec', this.value)">
                        ${Object.keys(MODES).map(m => `
                            <optgroup label="${MODES[m]}">
                                ${secKeys.filter(k => modeDeSection(adminFullData[k]) === m).map(k => `<option value="${k}" ${k === admSec ? 'selected' : ''}>${adminFullData[k].titre}</option>`).join('')}
                            </optgroup>
                        `).join('')}
                    </select>
                    <div style="display:flex; gap:6px;">
                        <button class="back-btn" style="margin:0; flex:1; padding:6px; font-size:0.8rem;" onclick="creerOuModifierSection(true)">+ Nouveau</button>
                        <button class="back-btn" style="margin:0; flex:1; padding:6px; font-size:0.8rem;" onclick="creerOuModifierSection(false)">✏️ Texte</button>
                    </div>
                </div>

                <!-- Colonne Catégorie -->
                <div style="background:var(--bg-subtle); padding:15px; border-radius:10px; border:1px solid var(--border-color);">
                    <label style="font-size:0.8rem; color:var(--text-muted); font-weight:600; text-transform:uppercase;">2. Palier (Catégorie)</label>
                    <select class="form-input" style="margin:8px 0;" onchange="changerSelectionProf('cat', this.value)">
                        ${secObj.categories.map((c, i) => `<option value="${i}" ${i === admCatIdx ? 'selected' : ''}>${c.nom}</option>`).join('')}
                    </select>
                    <div style="display:flex; gap:6px;">
                        <button class="back-btn" style="margin:0; flex:1; padding:6px; font-size:0.8rem;" onclick="creerOuModifierCategorie(true)">+ Nouveau</button>
                        ${catObj ? `<button class="back-btn" style="margin:0; flex:1; padding:6px; font-size:0.8rem;" onclick="creerOuModifierCategorie(false)">✏️ Renommer</button>` : ''}
                    </div>
                </div>

                <!-- Colonne Chapitre -->
                <div style="background:var(--bg-subtle); padding:15px; border-radius:10px; border:1px solid var(--border-color);">
                    <label style="font-size:0.8rem; color:var(--text-muted); font-weight:600; text-transform:uppercase;">3. Chapitre</label>
                    <select class="form-input" style="margin:8px 0;" onchange="changerSelectionProf('chap', this.value)">
                        ${catObj && catObj.chapitres.length > 0 
                            ? catObj.chapitres.map((ch, i) => `<option value="${i}" ${i === admChapIdx ? 'selected' : ''}>${ch.titre}</option>`).join('')
                            : `<option value="">(Aucun chapitre)</option>`}
                    </select>
                    <div style="display:flex; gap:6px;">
                        <button class="back-btn" style="margin:0; flex:1; padding:6px; font-size:0.8rem;" onclick="creerNouveauChapitre()">+ Nouveau chapitre</button>
                        ${chapObj ? `<button class="logout-btn" style="padding:6px 10px;" onclick="supprimerChapitreActuel()" title="Supprimer ce chapitre">🗑️</button>` : ''}
                    </div>
                </div>

            </div>
        </div>

        <!-- 2. CONTENU DU CHAPITRE SÉLECTIONNÉ -->
        ${!chapObj ? `
            <div class="content-box" style="text-align:center; padding:50px;">
                <p style="color:var(--text-muted);">Aucun chapitre dans cette catégorie. Cliquez sur <b>"+ Nouveau chapitre"</b> ci-dessus pour commencer.</p>
            </div>
        ` : `
            <div class="content-box" style="margin-bottom:25px; padding:25px 30px;">
                <div class="breadcrumb">2. Réglages du chapitre : ${chapObj.titre}</div>
                <div style="display:grid; grid-template-columns: 1fr 1fr; gap:15px; margin-top:10px;">
                    <div class="form-group" style="margin:0;">
                        <label>Titre du chapitre</label>
                        <input type="text" id="edit-chap-titre" class="form-input" value="${echapperAttr(chapObj.titre)}" onchange="sauverInfosChapitre()">
                    </div>
                    <div class="form-group" style="margin:0;">
                        <label>🔒 Chapitre prérequis (pour débloquer les exercices)</label>
                        <select id="edit-chap-prereq" class="form-input" onchange="sauverInfosChapitre()">
                            <option value="">Aucun prérequis (Toujours débloqué)</option>
                            ${tousLesChapitres.map(c => `<option value="${c.id}" ${chapObj.prerequis === c.id ? 'selected' : ''}>${c.titre}</option>`).join('')}
                        </select>
                    </div>
                </div>
                <div class="form-group" style="margin-top:12px; margin-bottom:0;">
                    <label>Courte description du chapitre (affichée sur la carte)</label>
                    <input type="text" id="edit-chap-desc" class="form-input" value="${echapperAttr(chapObj.description || '')}" onchange="sauverInfosChapitre()">
                </div>
            </div>

            <!-- GRILLE : COURS À GAUCHE / EXERCICES À DROITE -->
            <div style="display:grid; grid-template-columns: 1fr 1fr; gap:25px;">
                
                <!-- LISTE DES COURS -->
                <div class="content-box" style="padding:25px;">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:15px;">
                        <h3 style="margin:0;">📘 Points théoriques (${(chapObj.theorie || []).length})</h3>
                        <button class="btn-primary" style="width:auto; padding:8px 14px; font-size:0.85rem;" onclick="ouvrirEditeurCours(-1)">+ Ajouter un cours</button>
                    </div>
                    <div style="display:flex; flex-direction:column; gap:10px;">
                        ${(chapObj.theorie || []).length === 0 ? `<p style="color:var(--text-muted); font-size:0.9rem;">Aucun point théorique dans ce chapitre.</p>` : ''}
                        ${(chapObj.theorie || []).map((th, idx) => `
                            <div style="background:var(--bg-subtle); border:1px solid var(--border-color); border-radius:10px; padding:12px 15px; display:flex; justify-content:space-between; align-items:center;">
                                <span style="font-weight:500; font-size:0.95rem;">${th.titre}</span>
                                <div style="display:flex; gap:6px;">
                                    <button class="back-btn" style="margin:0; padding:4px 8px;" onclick="deplacerElement('theorie', ${idx}, -1)" title="Monter">↑</button>
                                    <button class="back-btn" style="margin:0; padding:4px 8px;" onclick="deplacerElement('theorie', ${idx}, 1)" title="Descendre">↓</button>
                                    <button class="back-btn" style="margin:0; padding:4px 10px; color:var(--link); border-color:var(--link);" onclick="ouvrirEditeurCours(${idx})">✏️ Modifier</button>
                                    <button class="logout-btn" style="padding:4px 8px;" onclick="supprimerElement('theorie', ${idx})">🗑️</button>
                                </div>
                            </div>
                        `).join('')}
                    </div>
                </div>

                <!-- LISTE DES EXERCICES -->
                <div class="content-box" style="padding:25px;">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:15px;">
                        <h3 style="margin:0;">🎯 Exercices (${(chapObj.exercices || []).length})</h3>
                        <button class="btn-primary" style="width:auto; padding:8px 14px; font-size:0.85rem;" onclick="ouvrirEditeurExercice(-1)">+ Ajouter un exercice</button>
                    </div>
                    <div style="display:flex; flex-direction:column; gap:10px;">
                        ${(chapObj.exercices || []).length === 0 ? `<p style="color:var(--text-muted); font-size:0.9rem;">Aucun exercice dans ce chapitre.</p>` : ''}
                        ${(chapObj.exercices || []).map((exo, idx) => `
                            <div style="background:var(--bg-subtle); border:1px solid var(--border-color); border-radius:10px; padding:12px 15px; display:flex; justify-content:space-between; align-items:center; gap:10px;">
                                <div style="overflow:hidden;">
                                    <div style="display:flex; align-items:center; gap:8px; margin-bottom:4px;">
                                        <span class="score-badge" style="padding:2px 8px; font-size:0.75rem;">Exo ${exo.numero} (${exo.points} pts)</span>
                                        <span style="font-size:0.75rem; color:var(--text-muted); text-transform:uppercase;">${exo.type === 'qcm' ? '☑️ QCM' : '✍️ LaTeX'}</span>
                                    </div>
                                    <div style="font-size:0.85rem; color:var(--text-muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:240px;">
                                        ${exo.enonce.replace(/<[^>]*>?/gm, '')}
                                    </div>
                                </div>
                                <div style="display:flex; gap:6px; flex-shrink:0;">
                                    <button class="back-btn" style="margin:0; padding:4px 8px;" onclick="deplacerElement('exercices', ${idx}, -1)" title="Monter">↑</button>
                                    <button class="back-btn" style="margin:0; padding:4px 8px;" onclick="deplacerElement('exercices', ${idx}, 1)" title="Descendre">↓</button>
                                    <button class="back-btn" style="margin:0; padding:4px 10px; color:var(--link); border-color:var(--link);" onclick="ouvrirEditeurExercice(${idx})">✏️ Modifier</button>
                                    <button class="logout-btn" style="padding:4px 8px;" onclick="supprimerElement('exercices', ${idx})">🗑️</button>
                                </div>
                            </div>
                        `).join('')}
                    </div>
                </div>

            </div>
        `}

        <!-- 3. SAUVEGARDE / EXPORT SUR L'ORDINATEUR -->
        <div style="margin-top:30px; text-align:right;">
            <button class="back-btn" style="font-size:0.8rem;" onclick="exporterSauvegardeJson()">⬇️ Télécharger une copie de sauvegarde (.json)</button>
        </div>
    `;

    rendreLatex();
}

function changerSelectionProf(type, val) {
    if (type === 'sec') { admSec = val; admCatIdx = 0; admChapIdx = 0; }
    if (type === 'cat') { admCatIdx = parseInt(val); admChapIdx = 0; }
    if (type === 'chap') { admChapIdx = parseInt(val); }
    afficherTableauDeBordProf();
}

async function sauverInfosChapitre() {
    const chap = adminFullData[admSec].categories[admCatIdx].chapitres[admChapIdx];
    chap.titre = document.getElementById('edit-chap-titre').value.trim() || "Chapitre sans titre";
    chap.prerequis = document.getElementById('edit-chap-prereq').value || null;
    chap.description = document.getElementById('edit-chap-desc').value.trim();
    await sauvegarderSilence();
}

// Création / Modification de Sections, Catégories, Chapitres
async function creerOuModifierSection(nouveau) {
    if (nouveau) {
        // La nouvelle section rejoint le mode de celle qui est sélectionnée
        const mode = modeDeSection(adminFullData[admSec]);
        const titre = prompt(`Nom de la nouvelle section du mode ${MODES[mode]} :`);
        if (!titre) return;
        const cle = titre.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "") + "_" + Date.now().toString().slice(-3);
        const intro = prompt("Texte d'introduction de cette section :", "") || "";
        adminFullData[cle] = {
            titre: titre,
            intro: intro,
            ...(mode === 'college' ? { mode } : {}),
            categories: [{ nom: "Les essentiels", sousTitre: "Les bases indispensables.", chapitres: [] }]
        };
        admSec = cle; admCatIdx = 0; admChapIdx = 0;
    } else {
        const sec = adminFullData[admSec];
        const titre = prompt("Modifier le titre de la section :", sec.titre);
        if (!titre) return;
        const intro = prompt("Modifier le texte d'introduction :", sec.intro || "");
        sec.titre = titre;
        if (intro !== null) sec.intro = intro;
    }
    await sauvegarderSilence();
    afficherTableauDeBordProf();
}

async function creerOuModifierCategorie(nouveau) {
    const sec = adminFullData[admSec];
    if (nouveau) {
        const nom = prompt("Nom du nouveau palier (ex: Les classiques, Niveau Olympiades...) :");
        if (!nom) return;
        const sousTitre = prompt("Sous-titre descriptif :", "") || "";
        sec.categories.push({ nom, sousTitre, chapitres: [] });
        admCatIdx = sec.categories.length - 1;
        admChapIdx = 0;
    } else {
        const cat = sec.categories[admCatIdx];
        const nom = prompt("Renommer ce palier :", cat.nom);
        if (!nom) return;
        const sousTitre = prompt("Modifier le sous-titre :", cat.sousTitre || "");
        cat.nom = nom;
        if (sousTitre !== null) cat.sousTitre = sousTitre;
    }
    await sauvegarderSilence();
    afficherTableauDeBordProf();
}

async function creerNouveauChapitre() {
    const titre = prompt("Titre du nouveau chapitre :");
    if (!titre) return;
    const cat = adminFullData[admSec].categories[admCatIdx];
    cat.chapitres.push({
        id: 'chap_' + Date.now(),
        titre: titre,
        prerequis: null,
        description: "Description du chapitre...",
        theorie: [],
        exercices: []
    });
    admChapIdx = cat.chapitres.length - 1;
    await sauvegarderSilence();
    afficherTableauDeBordProf();
}

async function supprimerChapitreActuel() {
    const chap = adminFullData[admSec].categories[admCatIdx].chapitres[admChapIdx];
    if (!confirm(`Voulez-vous vraiment supprimer le chapitre "${chap.titre}" et tout son contenu ?`)) return;
    adminFullData[admSec].categories[admCatIdx].chapitres.splice(admChapIdx, 1);
    admChapIdx = 0;
    await sauvegarderSilence();
    afficherTableauDeBordProf();
}

async function deplacerElement(typeListe, idx, direction) {
    const chap = adminFullData[admSec].categories[admCatIdx].chapitres[admChapIdx];
    const liste = chap[typeListe];
    const nouvIdx = idx + direction;
    if (nouvIdx < 0 || nouvIdx >= liste.length) return;
    const temp = liste[idx];
    liste[idx] = liste[nouvIdx];
    liste[nouvIdx] = temp;
    // Renuméroter les exercices automatiquement (1, 2, 3...)
    if (typeListe === 'exercices') {
        liste.forEach((e, i) => e.numero = i + 1);
    }
    await sauvegarderSilence();
    afficherTableauDeBordProf();
}

async function supprimerElement(typeListe, idx) {
    const chap = adminFullData[admSec].categories[admCatIdx].chapitres[admChapIdx];
    if (!confirm("Confirmer la suppression ?")) return;
    chap[typeListe].splice(idx, 1);
    if (typeListe === 'exercices') {
        chap.exercices.forEach((e, i) => e.numero = i + 1);
    }
    await sauvegarderSilence();
    afficherTableauDeBordProf();
}

// =========================================================================
// ÉDITEUR VISUEL DE COURS (AVEC APERÇU LATEX EN DIRECT)
// =========================================================================
function ouvrirEditeurCours(idx) {
    changerRoute('#/prof/edition');
    suivreModificationsEditeur();
    const chap = adminFullData[admSec].categories[admCatIdx].chapitres[admChapIdx];
    const estNouveau = (idx === -1);
    const th = estNouveau ? {
        id: 'th_' + Date.now(),
        titre: `${(chap.theorie || []).length + 1}. Titre du point théorique`,
        contenu: `<h2>Titre principal</h2>\n<p>Écrivez votre cours ici. Utilisez $x^2 + 1$ pour des maths dans le texte, ou :</p>\n<div class="theorem-box">\n  <strong>Théorème :</strong> Pour tout réel $x$, on a :\n  $$x^2 \\ge 0$$\n</div>`
    } : chap.theorie[idx];

    const container = document.getElementById('main-container');
    container.innerHTML = `
        <button class="back-btn" onclick="retourTableauProf()">← Annuler et revenir au chapitre</button>
        <div class="content-box">
            <div class="breadcrumb">${chap.titre} — ${estNouveau ? 'Nouveau Cours' : 'Modification du cours'}</div>
            
            <div class="form-group">
                <label>Titre du point théorique (affiché dans la liste du chapitre)</label>
                <input type="text" id="ed-th-titre" class="form-input" value="${echapperAttr(th.titre)}">
            </div>

            <!-- Barres d'outils rapides pour insérer des boîtes sans connaître le HTML -->
            <div style="margin-bottom:8px; display:flex; gap:8px; flex-wrap:wrap;">
                <span style="font-size:0.8rem; color:var(--text-muted); align-self:center;">Insérer rapidement :</span>
                <button type="button" class="back-btn" style="margin:0; padding:4px 10px; font-size:0.8rem;" onclick="insererBaliseCours('<h2>Sous-titre</h2>\\n')">Sous-titre</button>
                <button type="button" class="back-btn" style="margin:0; padding:4px 10px; font-size:0.8rem;" onclick="insererBaliseCours('<p>Paragraphe...</p>\\n')">Paragraphe</button>
                <button type="button" class="back-btn" style="margin:0; padding:4px 10px; font-size:0.8rem; color:var(--link);" onclick="insererBaliseCours('<div class=\\'theorem-box\\'>\\n  <strong>Théorème :</strong> ...\\n</div>\\n')">Boîte Théorème / Propriété</button>
                <button type="button" class="back-btn" style="margin:0; padding:4px 10px; font-size:0.8rem;" onclick="insererBaliseCours('$$\\n  a^2 + b^2 = c^2\\n$$\\n')">Formule centrée $$...$$</button>
            </div>

            <!-- Éditeur Côte à Côte -->
            <div style="display:grid; grid-template-columns: 1fr 1fr; gap:20px; align-items:stretch;">
                <div>
                    <label style="font-size:0.8rem; color:var(--text-muted);">Texte LaTeX / HTML :</label>
                    <textarea id="ed-th-contenu" class="admin-textarea" style="height:360px; margin-top:6px;" oninput="majApercuCours()">${echapperHtml(th.contenu)}</textarea>
                </div>
                <div>
                    <label style="font-size:0.8rem; color:var(--text-muted);">Aperçu élève en direct :</label>
                    <div id="ed-th-apercu" style="height:360px; overflow-y:auto; background:var(--bg-dark); border:1px solid var(--border-color); border-radius:8px; padding:20px; margin-top:6px;"></div>
                </div>
            </div>

            <button class="btn-primary" style="margin-top:15px;" onclick="enregistrerCours(${idx}, '${th.id}')">💾 Enregistrer ce cours</button>
        </div>
    `;

    majApercuCours();
}

function insererBaliseCours(code) {
    const ta = document.getElementById('ed-th-contenu');
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    ta.value = ta.value.substring(0, start) + code + ta.value.substring(end);
    ta.focus();
    majApercuCours();
}

function majApercuCours() {
    const code = document.getElementById('ed-th-contenu').value;
    const apercu = document.getElementById('ed-th-apercu');
    apercu.innerHTML = code;
    if (window.renderMathInElement) {
        renderMathInElement(apercu, {
            delimiters: [{left: '$$', right: '$$', display: true}, {left: '$', right: '$', display: false}]
        });
    }
}

async function enregistrerCours(idx, idExistant) {
    const chap = adminFullData[admSec].categories[admCatIdx].chapitres[admChapIdx];
    const titre = document.getElementById('ed-th-titre').value.trim();
    const contenu = document.getElementById('ed-th-contenu').value;
    if (!titre) return alert("Veuillez donner un titre au cours.");

    const objetCours = { id: idExistant, titre, contenu };
    if (idx === -1) chap.theorie.push(objetCours);
    else chap.theorie[idx] = objetCours;

    await sauvegarderSilence();
    editeurModifie = false;
    retourTableauProf();
}

// =========================================================================
// ÉDITEUR VISUEL D'EXERCICE (LATEX OU QCM + APERÇU EN DIRECT)
// =========================================================================
function ouvrirEditeurExercice(idx) {
    changerRoute('#/prof/edition');
    suivreModificationsEditeur();
    const chap = adminFullData[admSec].categories[admCatIdx].chapitres[admChapIdx];
    const estNouveau = (idx === -1);
    const exo = estNouveau ? {
        id: 'exo_' + Date.now(),
        numero: (chap.exercices || []).length + 1,
        points: 5,
        type: 'latex',
        enonce: "Factoriser dans $\\mathbb{R}$ l'expression $x^2 - 16$.",
        reponsesValides: ["(x-4)(x+4)", "(x+4)(x-4)"],
        options: [
            { texte: "Réponse A", correct: true },
            { texte: "Réponse B", correct: false },
            { texte: "Réponse C", correct: false }
        ],
        indiceErreur: "Utilisez l'identité remarquable $a^2 - b^2$."
    } : chap.exercices[idx];

    const optionsQcm = exo.options || [
        { texte: "Proposition A", correct: true },
        { texte: "Proposition B", correct: false },
        { texte: "Proposition C", correct: false },
        { texte: "Proposition D", correct: false },
        { texte: "Proposition E", correct: false }
    ];
    while (optionsQcm.length < 5) optionsQcm.push({ texte: "", correct: false });

    const container = document.getElementById('main-container');
    container.innerHTML = `
        <button class="back-btn" onclick="retourTableauProf()">← Annuler et revenir au chapitre</button>
        <div class="content-box">
            <div class="breadcrumb">${chap.titre} — ${estNouveau ? 'Nouvel Exercice' : `Modification de l'exercice ${exo.numero}`}</div>
            
            <div style="display:grid; grid-template-columns: 1fr 1fr; gap:15px; margin-bottom:15px;">
                <div class="form-group" style="margin:0;">
                    <label>Format de l'exercice</label>
                    <select id="ed-exo-type" class="form-input" onchange="basculerFormatExo()">
                        <option value="latex" ${exo.type === 'latex' ? 'selected' : ''}>✍️ Boîte de réponse mathématique (LaTeX)</option>
                        <option value="qcm" ${exo.type === 'qcm' ? 'selected' : ''}>☑️ QCM (Choix multiples)</option>
                    </select>
                </div>
                <div class="form-group" style="margin:0;">
                    <label>Nombre de points attribués</label>
                    <input type="number" id="ed-exo-pts" class="form-input" value="${exo.points || 5}">
                </div>
            </div>

            <!-- Énoncé Côte à Côte avec Aperçu -->
            <div style="display:grid; grid-template-columns: 1fr 1fr; gap:20px; align-items:end; margin-bottom:20px;">
                <div>
                    <label style="font-size:0.85rem; color:var(--text-muted);">Énoncé de l'exercice (LaTeX $...$ et $$...$$ acceptés) :</label>
                    <textarea id="ed-exo-enonce" class="admin-textarea" style="display:block; height:130px; margin:6px 0 0;" oninput="majApercuExo()">${echapperHtml(exo.enonce)}</textarea>
                </div>
                <div>
                    <label style="font-size:0.85rem; color:var(--text-muted);">Aperçu de l'énoncé en direct :</label>
                    <div id="ed-exo-apercu" style="height:130px; overflow-y:auto; background:var(--bg-dark); border:1px solid var(--border-color); border-radius:8px; padding:15px; margin-top:6px;"></div>
                </div>
            </div>

            <!-- ZONE SPÉCIFIQUE : LATEX -->
            <div id="zone-ed-latex" style="display:${exo.type === 'latex' ? 'block' : 'none'}; background:var(--bg-subtle); padding:20px; border-radius:12px; margin-bottom:20px;">
                <label style="font-weight:600; color:var(--link); display:block; margin-bottom:6px;">Réponses mathématiques acceptées (1 par ligne)</label>
                <p style="font-size:0.8rem; color:var(--text-muted); margin-top:0;">Les espaces et signes de multiplication sont automatiquement ignorés, et <code>\\frac{1}{2}</code> équivaut à <code>\\frac12</code>. Les virgules sont conservées : <code>1,5</code> ou <code>(1,2)</code> restent une seule réponse.</p>
                <textarea id="ed-exo-reponses" class="admin-textarea" style="min-height:80px; margin-bottom:0;">${echapperHtml((exo.reponsesValides || []).join('\n'))}</textarea>
            </div>

            <!-- ZONE SPÉCIFIQUE : QCM -->
            <div id="zone-ed-qcm" style="display:${exo.type === 'qcm' ? 'block' : 'none'}; background:var(--bg-subtle); padding:20px; border-radius:12px; margin-bottom:20px;">
                <label style="font-weight:600; color:var(--link); display:block; margin-bottom:10px;">Propositions du QCM (Cochez la bonne réponse à gauche, laissez vides les lignes inutilisées)</label>
                ${optionsQcm.map((opt, i) => `
                    <div style="display:flex; align-items:center; gap:10px; margin-bottom:10px;">
                        <input type="radio" name="qcm-correct" value="${i}" ${opt.correct ? 'checked' : ''} style="transform:scale(1.3); cursor:pointer;">
                        <span style="font-weight:600; width:22px;">${['A','B','C','D','E'][i]}</span>
                        <input type="text" class="form-input qcm-opt-input" value="${echapperAttr(opt.texte)}" placeholder="Texte ou formule LaTeX $...$ de l'option ${['A','B','C','D','E'][i]}">
                    </div>
                `).join('')}
            </div>

            <div class="form-group">
                <label>💡 Indice affiché à l'élève s'il se trompe (LaTeX accepté)</label>
                <input type="text" id="ed-exo-indice" class="form-input" value="${echapperAttr(exo.indiceErreur || '')}" placeholder="Ex: Pensez à calculer le discriminant Δ = b² - 4ac...">
            </div>

            <!-- Corrigé Côte à Côte avec Aperçu -->
            <label style="display:block; font-size:0.9rem; margin-bottom:6px;">📝 Solution (facultatif) : affichée sous l'exercice une fois qu'il est réussi</label>
            <div style="display:grid; grid-template-columns: 1fr 1fr; gap:20px; align-items:end; margin-bottom:20px;">
                <div>
                    <label style="font-size:0.85rem; color:var(--text-muted);">Rédaction (HTML et LaTeX acceptés) :</label>
                    <textarea id="ed-exo-solution" class="admin-textarea" style="display:block; height:160px; margin:6px 0 0;" oninput="majApercuExo()">${echapperHtml(exo.solution || '')}</textarea>
                </div>
                <div>
                    <label style="font-size:0.85rem; color:var(--text-muted);">Aperçu de la solution :</label>
                    <div id="ed-exo-apercu-solution" style="height:160px; overflow-y:auto; background:var(--bg-dark); border:1px solid var(--border-color); border-radius:8px; padding:15px; margin-top:6px;"></div>
                </div>
            </div>

            <button class="btn-primary" onclick="enregistrerExercice(${idx}, '${exo.id}', ${exo.numero})">💾 Enregistrer cet exercice</button>
        </div>
    `;

    majApercuExo();
}

function basculerFormatExo() {
    const type = document.getElementById('ed-exo-type').value;
    document.getElementById('zone-ed-latex').style.display = (type === 'latex') ? 'block' : 'none';
    document.getElementById('zone-ed-qcm').style.display = (type === 'qcm') ? 'block' : 'none';
}

function majApercuExo() {
    [['ed-exo-enonce', 'ed-exo-apercu'], ['ed-exo-solution', 'ed-exo-apercu-solution']].forEach(([idCode, idApercu]) => {
        const apercu = document.getElementById(idApercu);
        apercu.innerHTML = document.getElementById(idCode).value;
        if (window.renderMathInElement) {
            renderMathInElement(apercu, {
                delimiters: [{left: '$$', right: '$$', display: true}, {left: '$', right: '$', display: false}]
            });
        }
    });
}

async function enregistrerExercice(idx, idExistant, numeroExistant) {
    const chap = adminFullData[admSec].categories[admCatIdx].chapitres[admChapIdx];
    const type = document.getElementById('ed-exo-type').value;
    const points = parseInt(document.getElementById('ed-exo-pts').value) || 5;
    const enonce = document.getElementById('ed-exo-enonce').value.trim();
    const indiceErreur = document.getElementById('ed-exo-indice').value.trim();
    const solution = document.getElementById('ed-exo-solution').value.trim();

    if (!enonce) return alert("Veuillez écrire un énoncé.");

    const nouvelExo = { id: idExistant, numero: numeroExistant, points, type, enonce, indiceErreur };
    if (solution) nouvelExo.solution = solution;

    if (type === 'latex') {
        const rawReps = document.getElementById('ed-exo-reponses').value;
        const reponsesValides = rawReps.split(/\n+/).map(r => r.trim()).filter(Boolean);
        if (reponsesValides.length === 0) return alert("Veuillez indiquer au moins une réponse valide.");
        nouvelExo.reponsesValides = reponsesValides;
    } else {
        const inputs = document.querySelectorAll('.qcm-opt-input');
        const radios = document.querySelectorAll('input[name="qcm-correct"]');
        const options = [];
        inputs.forEach((inp, i) => {
            if (inp.value.trim() !== "") {
                options.push({ texte: inp.value.trim(), correct: radios[i].checked });
            }
        });
        if (options.length < 2) return alert("Veuillez remplir au moins 2 propositions pour le QCM.");
        if (!options.some(o => o.correct)) options[0].correct = true;
        nouvelExo.options = options;
    }

    if (idx === -1) chap.exercices.push(nouvelExo);
    else chap.exercices[idx] = nouvelExo;

    await sauvegarderSilence();
    editeurModifie = false;
    retourTableauProf();
}

// =========================================================================
// SUIVI DES ÉLÈVES & EXPORT DE SAUVEGARDE
// =========================================================================
let suiviEleves = [];
let suiviPerimetre = null;

function entetesProf() {
    return `
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:20px;">
            <button class="back-btn" style="margin:0;" onclick="afficherSection(sectionActuelle)">← Quitter le Mode Prof</button>
            <div style="display:flex; gap:10px;">
                <button class="nav-btn" onclick="afficherTableauDeBordProf()">📚 Gérer les Cours & Exos</button>
                <button class="nav-btn active" onclick="afficherSuiviElevesProf()">📊 Résultats des Élèves</button>
            </div>
        </div>
    `;
}

// Périmètres du suivi : chaque niveau du Collège, puis les Olympiades en entier
function perimetresSuivi() {
    return [
        ...sectionsDuMode('college').map(key => ({ id: key, titre: `Collège ${CONTENU_SITE[key].titre}`, sections: [key] })),
        { id: 'olympiades', titre: 'Olympiades', sections: sectionsDuMode('olympiades') }
    ];
}

// Chapitres du périmètre qui ont des exercices, avec la section à laquelle ils appartiennent
function chapitresDuPerimetre(perimetre) {
    return perimetre.sections.flatMap(key => (CONTENU_SITE[key].categories || []).flatMap(cat =>
        (cat.chapitres || [])
            .filter(chap => (chap.exercices || []).length > 0)
            .map(chap => ({ chap, groupe: modeDeSection(CONTENU_SITE[key]) === 'college' ? cat.nom : CONTENU_SITE[key].titre }))
    ));
}

function bilanSuivi(eleve, exercices) {
    const faits = exercices.map(exo => eleve.exos[exo.id]).filter(Boolean);
    const premierEssai = faits.filter(f => f.reussi && f.essais === 1).length;
    return {
        total: exercices.length,
        tentes: faits.length,
        reussis: faits.filter(f => f.reussi).length,
        taux: faits.length ? Math.round(100 * premierEssai / faits.length) : null,
        derniere: faits.map(f => f.derniere).sort((a, b) => new Date(b) - new Date(a))[0] || null
    };
}

function classeTaux(taux) {
    if (taux === null) return '';
    return taux >= 70 ? 'suivi-bon' : (taux >= 40 ? 'suivi-moyen' : 'suivi-faible');
}

function celluleBilan(bilan) {
    if (bilan.tentes === 0) return `<td class="suivi-vide">—</td>`;
    return `<td class="${classeTaux(bilan.taux)}"><b>${bilan.reussis}/${bilan.total}</b><br><small>${bilan.taux}% au 1<sup>er</sup> essai</small></td>`;
}

function dateSuivi(date) {
    return date ? new Date(date).toLocaleDateString('fr-FR') : '—';
}

function choisirPerimetreSuivi(id, eleveId) {
    suiviPerimetre = id;
    if (eleveId) afficherSuiviEleve(eleveId);
    else afficherSuiviElevesProf();
}

function selecteurPerimetre(eleveId) {
    const perimetres = perimetresSuivi();
    if (!perimetres.some(p => p.id === suiviPerimetre)) {
        suiviPerimetre = (perimetres.find(p => chapitresDuPerimetre(p).length > 0) || perimetres[0]).id;
    }
    return `
        <select class="form-input" style="width:auto;" onchange="choisirPerimetreSuivi(this.value, '${eleveId || ''}')">
            ${perimetres.map(p => `<option value="${p.id}" ${p.id === suiviPerimetre ? 'selected' : ''}>${p.titre}</option>`).join('')}
        </select>
    `;
}

async function chargerSuivi() {
    const { data, error } = await db.rpc('suivi_eleves');
    suiviEleves = data || [];
    if (!error) return true;
    document.getElementById('main-container').innerHTML = `${entetesProf()}<div class="content-box">Impossible de charger le suivi : ${echapperHtml(error.message)}</div>`;
    return false;
}

function lignesTentatives(tentatives, avecEleve) {
    return `
        <table class="admin-table">
            <thead><tr>${avecEleve ? '<th>Élève</th>' : ''}<th>Exercice</th><th>Réponse tapée</th><th>Statut</th><th>Date & Heure</th></tr></thead>
            <tbody>
                ${(tentatives || []).map(h => `
                    <tr>
                        ${avecEleve ? `<td><b>👤 ${echapperHtml(h.identifiant_eleve)}</b></td>` : ''}
                        <td>${echapperHtml(trouverTitreExercice(h.question_id))}</td>
                        <td><code>${echapperHtml(h.reponse_donnee)}</code></td>
                        <td style="color:${h.est_correct ? '#34d399' : '#f87171'}; font-weight:600;">${h.est_correct ? '✔ Réussi' : '✘ Essai faux'}</td>
                        <td style="color:var(--text-muted);">${new Date(h.created_at).toLocaleString('fr-FR')}</td>
                    </tr>
                `).join('')}
            </tbody>
        </table>
    `;
}

async function afficherSuiviElevesProf() {
    changerRoute('#/prof/suivi');
    const [charge, { data: historique }] = await Promise.all([
        chargerSuivi(),
        db.from('reponses_eleves').select('*').order('created_at', { ascending: false }).limit(100)
    ]);
    // Le prof a pu changer de page pendant le chargement
    if (!charge || location.hash !== '#/prof/suivi') return;

    const selecteur = selecteurPerimetre();
    const chapitres = chapitresDuPerimetre(perimetresSuivi().find(p => p.id === suiviPerimetre));
    const tousLesExercices = chapitres.flatMap(c => c.chap.exercices);

    document.getElementById('main-container').innerHTML = `
        ${entetesProf()}
        <div class="content-box" style="margin-bottom:25px;">
            <div class="suivi-titre"><h2>Suivi par élève</h2>${selecteur}</div>
            <p class="suivi-legende">
                Exercices réussis, et part des exercices tentés qui ont été réussis du premier coup :
                <span class="suivi-bon">70 % et plus</span> <span class="suivi-moyen">40 à 69 %</span> <span class="suivi-faible">moins de 40 %</span>.
                Cliquez sur un élève pour voir le détail.
            </p>
            ${chapitres.length === 0 ? `<p class="module-vide">Aucun exercice à ce niveau pour le moment.</p>` : `
                <div class="suivi-defilement">
                    <table class="suivi-table">
                        <thead><tr>
                            <th>Élève</th><th>Total</th><th>Dernière activité</th>
                            ${chapitres.map(c => `<th><small>${c.groupe}</small><br>${c.chap.titre}</th>`).join('')}
                        </tr></thead>
                        <tbody>
                            ${suiviEleves.map(eleve => {
                                const total = bilanSuivi(eleve, tousLesExercices);
                                return `
                                    <tr>
                                        <th><a onclick="afficherSuiviEleve('${eleve.id}')">${echapperHtml(eleve.identifiant)}</a></th>
                                        ${celluleBilan(total)}
                                        <td>${dateSuivi(total.derniere)}</td>
                                        ${chapitres.map(c => celluleBilan(bilanSuivi(eleve, c.chap.exercices))).join('')}
                                    </tr>
                                `;
                            }).join('')}
                        </tbody>
                    </table>
                </div>
            `}
        </div>

        <div class="content-box">
            <h2>Les 100 dernières tentatives</h2>
            ${lignesTentatives(historique, true)}
        </div>
    `;
    rendreLatex();
}

async function afficherSuiviEleve(eleveId) {
    const route = `#/prof/suivi/${eleveId}`;
    changerRoute(route);
    const [charge, { data: historique }] = await Promise.all([
        chargerSuivi(),
        db.from('reponses_eleves').select('*').eq('user_id', eleveId).order('created_at', { ascending: false }).limit(50)
    ]);
    if (!charge || location.hash !== route) return;
    const eleve = suiviEleves.find(e => e.id === eleveId);
    if (!eleve) return afficherSuiviElevesProf();

    const selecteur = selecteurPerimetre(eleveId);
    const chapitres = chapitresDuPerimetre(perimetresSuivi().find(p => p.id === suiviPerimetre));
    const tousLesExercices = chapitres.flatMap(c => c.chap.exercices);
    const total = bilanSuivi(eleve, tousLesExercices);
    // Au Collège, les points d'un exercice sont sa difficulté
    const difficultes = suiviPerimetre === 'olympiades' ? [] : [...new Set(tousLesExercices.map(exo => exo.points))].sort((a, b) => a - b);

    document.getElementById('main-container').innerHTML = `
        ${entetesProf()}
        <div class="content-box" style="margin-bottom:25px;">
            <a onclick="afficherSuiviElevesProf()">← Tous les élèves</a>
            <div class="suivi-titre"><h2>👤 ${echapperHtml(eleve.identifiant)}</h2>${selecteur}</div>
            ${tousLesExercices.length === 0 ? `<p class="module-vide">Aucun exercice à ce niveau pour le moment.</p>` : `
                <p>Réussis : <b>${total.reussis}/${total.total}</b> · Au 1<sup>er</sup> essai : <b>${total.taux === null ? '—' : `${total.taux}%`}</b> · Dernière activité : <b>${dateSuivi(total.derniere)}</b></p>
                ${difficultes.length === 0 ? '' : `
                    <h3>Par difficulté</h3>
                    <div class="suivi-defilement">
                        <table class="suivi-table">
                            <thead><tr>${difficultes.map(d => `<th>${d} point${d > 1 ? 's' : ''}</th>`).join('')}</tr></thead>
                            <tbody><tr>${difficultes.map(d => celluleBilan(bilanSuivi(eleve, tousLesExercices.filter(exo => exo.points === d)))).join('')}</tr></tbody>
                        </table>
                    </div>
                `}
                ${chapitres.map(c => `
                    <h3>${c.groupe} &gt; ${c.chap.titre}</h3>
                    <div class="suivi-exos">
                        ${c.chap.exercices.map(exo => {
                            const f = eleve.exos[exo.id];
                            const classe = !f ? 'suivi-vide' : (!f.reussi ? 'suivi-faible' : (f.essais === 1 ? 'suivi-bon' : 'suivi-moyen'));
                            const texte = !f ? 'pas tenté' : `${f.reussi ? '✔' : '✘'} ${f.essais} essai${f.essais > 1 ? 's' : ''}`;
                            return `<div class="suivi-exo ${classe}"><b>Exo ${exo.numero}</b><small>${exo.points} pt${exo.points > 1 ? 's' : ''}</small><span>${texte}</span></div>`;
                        }).join('')}
                    </div>
                `).join('')}
            `}
        </div>

        <div class="content-box">
            <h2>Ses 50 dernières tentatives</h2>
            ${(historique || []).length === 0 ? `<p class="module-vide">Aucune tentative pour le moment.</p>` : lignesTentatives(historique, false)}
        </div>
    `;
    rendreLatex();
}

function trouverTitreExercice(exoId) {
    for (const secKey in adminFullData) {
        for (const cat of (adminFullData[secKey].categories || [])) {
            for (const chap of (cat.chapitres || [])) {
                const exo = (chap.exercices || []).find(e => e.id === exoId);
                if (exo) {
                    const niveau = modeDeSection(adminFullData[secKey]) === 'college' ? `${adminFullData[secKey].titre} — ` : '';
                    return `${niveau}${chap.titre} — Exo ${exo.numero}`;
                }
            }
        }
    }
    return exoId;
}

function exporterSauvegardeJson() {
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(adminFullData, null, 2));
    const dlAnchor = document.createElement('a');
    dlAnchor.setAttribute("href", dataStr);
    dlAnchor.setAttribute("download", "sauvegarde_olympiades_" + new Date().toISOString().slice(0,10) + ".json");
    document.body.appendChild(dlAnchor);
    dlAnchor.click();
    dlAnchor.remove();
}

function echapperAttr(str) {
    return (str || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

function echapperHtml(str) {
    return (str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function obtenirModeleInitial() {
    return {
        "algebre": {
            titre: "Algèbre",
            intro: "L'algèbre est un pilier des Olympiades de 4e/3e et du Concours Général.",
            categories: [{
                nom: "Les essentiels",
                sousTitre: "Les techniques de calcul indispensables.",
                chapitres: [{
                    id: "chap_identites",
                    titre: "Calcul littéral & Factorisations",
                    prerequis: null,
                    description: "Factoriser une somme pour la transformer en produit.",
                    theorie: [{
                        id: "th_id_rem",
                        titre: "1. Identités remarquables",
                        contenu: "<h2>Identités remarquables</h2><div class='theorem-box'>$$(a+b)^2 = a^2 + 2ab + b^2$$$$(a-b)(a+b) = a^2 - b^2$$</div>"
                    }],
                    exercices: [{
                        id: "exo_alg_1",
                        numero: 1,
                        points: 5,
                        type: "latex",
                        enonce: "Factoriser dans $\\mathbb{R}$ le polynôme $x^2+x-6$.",
                        reponsesValides: ["(x-2)(x+3)", "(x-2)(3+x)", "(-2+x)(x+3)", "(-2+x)(3+x)", "(x+3)(x-2)", "(3+x)(x-2)", "(x+3)(-2+x)", "(3+x)(-2+x)"],
                        indiceErreur: "Cherchez deux nombres dont le produit vaut -6 et la somme vaut 1."
                    }]
                }]
            }]
        }
    };
}

function afficherFeedback(el, message, succes) {
    el.innerHTML = message;
    el.className = `feedback-box ${succes ? 'correct' : 'incorrect'}`;
    el.style.display = 'block';
    rendreLatex();
}

function nettoyerLatex(raw) {
    return raw
        .replace(/\\left/g, '').replace(/\\right/g, '').replace(/\\mleft/g, '').replace(/\\mright/g, '')
        .replace(/\\,/g, '').replace(/\\:/g, '').replace(/\\;/g, '').replace(/\\ /g, '')
        .replace(/\s+/g, '').replace(/\\cdot/g, '').replace(/\\times/g, '').replace(/\*/g, '')
        .replace(/\{/g, '').replace(/\}/g, '').replace(/^1\(/, '(').toLowerCase();
}

function trouverObjetChapitre(secKey, chapId) {
    for (const cat of (CONTENU_SITE[secKey]?.categories || [])) {
        for (const chap of (cat.chapitres || [])) {
            if (chap.id === chapId) return chap;
        }
    }
    return null;
}

function rendreLatex() {
    if (window.renderMathInElement) {
        renderMathInElement(document.body, {
            delimiters: [{left: '$$', right: '$$', display: true}, {left: '$', right: '$', display: false}]
        });
    }
}