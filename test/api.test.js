// Tests de l'API contre une vraie base PostgreSQL.
// Base utilisée : TEST_DATABASE_URL (par défaut postgres://postgres@localhost:5433/site_test, sans SSL).
// ⚠️ Cette base est vidée au début des tests : n'y mets jamais la vraie base de Render.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.PGSSL = process.env.PGSSL || 'false';
const URL_BASE = process.env.TEST_DATABASE_URL || 'postgres://postgres@localhost:5433/site_test';

const { creerPool, migrer } = require('../src/db');
const { creerApp } = require('../src/app');

const MOT_DE_PASSE = 'mot-de-passe-de-test';
let pool;
let serveur;
let base;
let horloge = Date.now();
let ipCompteur = 1;
let jeton;
let baseDisponible = true;

// Chaque appel utilise une IP différente (via X-Forwarded-For), sauf si on en impose une.
async function appel(methode, chemin, { corps, jeton: j, ip, brut } = {}) {
    const headers = { 'X-Forwarded-For': ip || `10.0.0.${ipCompteur++ % 250}` };
    if (j) headers.Authorization = `Bearer ${j}`;
    if (corps !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${base}${chemin}`, {
        method: methode,
        headers,
        body: brut !== undefined ? brut : corps !== undefined ? JSON.stringify(corps) : undefined,
    });
    let donnees = null;
    const texte = await res.text();
    try { donnees = JSON.parse(texte); } catch { donnees = texte; }
    return { statut: res.status, donnees, res };
}

test.before(async () => {
    pool = creerPool(URL_BASE);
    try {
        await pool.query('SELECT 1');
    } catch (err) {
        baseDisponible = false;
        console.warn(`Base de test injoignable (${URL_BASE}) : tests API ignorés. ${err.message}`);
        return;
    }
    // On repart d'une base "comme sur Render aujourd'hui" : seulement l'ancienne table stats.
    await pool.query('DROP TABLE IF EXISTS stats, stats_historique, legendes, legendes_evenements, lives, clips, reglages CASCADE');
    await pool.query(`
        CREATE TABLE stats (
            id INTEGER PRIMARY KEY DEFAULT 1,
            followers TEXT NOT NULL DEFAULT 'GAMING',
            likes TEXT NOT NULL DEFAULT '1709',
            domaine TEXT NOT NULL DEFAULT '1136'
        )`);
    await pool.query(`INSERT INTO stats (id, followers, likes, domaine) VALUES (1, 'GAMING', '1914', '1167')`);

    await migrer(pool);
    await migrer(pool); // relancer la migration ne doit rien casser ni dupliquer

    const app = creerApp({ pool, motDePasse: MOT_DE_PASSE, maintenant: () => horloge });
    await new Promise((ok) => { serveur = app.listen(0, ok); });
    base = `http://127.0.0.1:${serveur.address().port}`;

    const r = await appel('POST', '/api/login', { corps: { password: MOT_DE_PASSE } });
    jeton = r.donnees.token;
});

test.after(async () => {
    if (serveur) await new Promise((ok) => serveur.close(ok));
    if (pool) await pool.end();
});

function siBase(nom, fn) {
    test(nom, async (t) => {
        if (!baseDisponible) return t.skip('base de test indisponible');
        await fn(t);
    });
}

siBase('migrations : anciennes données gardées, rien de dupliqué', async () => {
    const stats = await appel('GET', '/api/stats');
    assert.deepEqual(stats.donnees, { followers: 'GAMING', likes: '1914', domaine: '1167' });

    const legendes = await appel('GET', '/api/legendes');
    assert.equal(legendes.donnees.length, 1);
    assert.equal(legendes.donnees[0].pseudo, 'Jean-Guy');

    const { rows } = await pool.query('SELECT abonnes, jaime FROM stats_historique');
    assert.deepEqual(rows, [{ abonnes: 1914, jaime: 1167 }]);

    // Mur vidé puis nouvelle migration : Jean-Guy ne revient pas tout seul.
    const id = legendes.donnees[0].id;
    await pool.query('DELETE FROM legendes');
    await migrer(pool);
    assert.equal((await appel('GET', '/api/legendes')).donnees.length, 0);
    await pool.query(`INSERT INTO legendes (id, pseudo, cadeau, message, ordre) VALUES ($1, 'Jean-Guy', 'Galaxie 🌌', '', 0)`, [id]);
});

siBase('fichiers privés non servis, pages publiques servies', async () => {
    for (const chemin of ['/server.js', '/package.json', '/src/app.js', '/src/auth.js', '/.env', '/test/api.test.js']) {
        assert.equal((await appel('GET', chemin)).statut, 404, chemin);
    }
    for (const chemin of ['/', '/index.html', '/admin.html', '/contact.html', '/legendes', '/planning', '/clips', '/kit-media',
        '/overlay/objectif', '/overlay/ecran?type=debut', '/voila.png', '/css/site.css', '/js/admin.js']) {
        assert.equal((await appel('GET', chemin)).statut, 200, chemin);
    }
});

siBase('connexion : mauvais mot de passe, bon mot de passe, limite d’essais', async () => {
    assert.equal((await appel('POST', '/api/login', { corps: { password: 'faux' } })).statut, 401);
    assert.equal((await appel('POST', '/api/login', { corps: { password: '1234' } })).statut, 401, 'plus de mot de passe par défaut');
    assert.equal((await appel('POST', '/api/login', { corps: {} })).statut, 401);

    const ok = await appel('POST', '/api/login', { corps: { password: MOT_DE_PASSE } });
    assert.equal(ok.statut, 200);
    assert.equal(typeof ok.donnees.token, 'string');
    assert.ok(ok.donnees.expiresAt > horloge);

    const ip = '203.0.113.7';
    for (let i = 0; i < 5; i += 1) {
        assert.equal((await appel('POST', '/api/login', { corps: { password: `faux${i}` }, ip })).statut, 401);
    }
    const bloque = await appel('POST', '/api/login', { corps: { password: MOT_DE_PASSE }, ip });
    assert.equal(bloque.statut, 429, 'même le bon mot de passe est refusé pendant le blocage');
    assert.ok(Number(bloque.res.headers.get('retry-after')) > 0);
    // Une autre IP n'est pas bloquée
    assert.equal((await appel('POST', '/api/login', { corps: { password: MOT_DE_PASSE }, ip: '203.0.113.8' })).statut, 200);

    // 15 min plus tard, c'est débloqué
    horloge += 16 * 60 * 1000;
    assert.equal((await appel('POST', '/api/login', { corps: { password: MOT_DE_PASSE }, ip })).statut, 200);
});

siBase('jeton : absent, faux ou expiré = refusé', async () => {
    const corps = { followers: 'GAMING', likes: '1', domaine: '1' };
    assert.equal((await appel('POST', '/api/stats', { corps })).statut, 401);
    assert.equal((await appel('POST', '/api/stats', { corps, jeton: 'faux.jeton' })).statut, 401);
    // L'ancienne méthode (mot de passe dans le corps) ne suffit plus
    assert.equal((await appel('POST', '/api/stats', { corps: { ...corps, password: MOT_DE_PASSE } })).statut, 401);
    assert.equal((await appel('GET', '/api/admin/verifier', { jeton })).statut, 200);

    const r = await appel('POST', '/api/login', { corps: { password: MOT_DE_PASSE } });
    const jetonCourt = r.donnees.token;
    horloge += 13 * 60 * 60 * 1000;
    assert.equal((await appel('GET', '/api/admin/verifier', { jeton: jetonCourt })).statut, 401);
    // On renouvelle le jeton principal pour la suite
    jeton = (await appel('POST', '/api/login', { corps: { password: MOT_DE_PASSE } })).donnees.token;

    // Toutes les routes d'écriture sont protégées
    for (const [methode, chemin] of [
        ['POST', '/api/legendes'], ['PUT', '/api/legendes/1'], ['DELETE', '/api/legendes/1'], ['POST', '/api/legendes/ordre'],
        ['POST', '/api/lives'], ['PUT', '/api/lives/1'], ['DELETE', '/api/lives/1'],
        ['POST', '/api/clips'], ['PUT', '/api/clips/1'], ['DELETE', '/api/clips/1'], ['POST', '/api/clips/ordre'],
        ['PUT', '/api/reglages/overlay'], ['GET', '/api/reglages/overlay'], ['PUT', '/api/reglages/kitmedia'],
        ['GET', '/api/stats/historique'], ['GET', '/api/reglages/legendes-auto'], ['PUT', '/api/reglages/legendes-auto'],
    ]) {
        assert.equal((await appel(methode, chemin, methode === "GET" ? {} : { corps: {} })).statut, 401, `${methode} ${chemin}`);
    }
});

siBase('admin désactivé quand ADMIN_PASSWORD manque', async () => {
    const app = creerApp({ pool, motDePasse: '' });
    const s = await new Promise((ok) => { const srv = app.listen(0, () => ok(srv)); });
    const url = `http://127.0.0.1:${s.address().port}`;
    try {
        const etat = await (await fetch(`${url}/api/admin/etat`)).json();
        assert.equal(etat.actif, false);
        const login = await fetch(`${url}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: '1234' }) });
        assert.equal(login.status, 503);
        const ecriture = await fetch(`${url}/api/stats`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        assert.equal(ecriture.status, 503);
        assert.equal((await fetch(`${url}/api/stats`)).status, 200, 'le site public marche quand même');
    } finally {
        await new Promise((ok) => s.close(ok));
    }
});

siBase('stats : mise à jour et courbe de progression', async () => {
    let r = await appel('POST', '/api/stats', { jeton, corps: { followers: 'GAMING', likes: '2 000', domaine: '1,2K' } });
    assert.equal(r.statut, 200);
    assert.deepEqual((await appel('GET', '/api/stats')).donnees, { followers: 'GAMING', likes: '2 000', domaine: '1,2K' });

    // Mêmes chiffres : pas de nouveau point
    await appel('POST', '/api/stats', { jeton, corps: { followers: 'FORTNITE', likes: '2000', domaine: '1200' } });
    r = await appel('GET', '/api/stats/historique', { jeton });
    assert.deepEqual(r.donnees.map((h) => [h.abonnes, h.jaime]), [[1914, 1167], [2000, 1200]]);

    r = await appel('POST', '/api/stats', { jeton, corps: { followers: 'x'.repeat(41), likes: '1', domaine: '1' } });
    assert.equal(r.statut, 400);
});

siBase('légendes : ajout, modification, ordre, suppression, validation', async () => {
    let r = await appel('POST', '/api/legendes', { jeton, corps: { pseudo: 'Kevin', cadeau: 'Lion 🦁', message: 'Merci !', date_don: '2026-11-30' } });
    assert.equal(r.statut, 201);
    const idKevin = r.donnees.id;
    r = await appel('POST', '/api/legendes', { jeton, corps: { pseudo: 'Sarah' } });
    const idSarah = r.donnees.id;

    let liste = (await appel('GET', '/api/legendes')).donnees;
    assert.deepEqual(liste.map((l) => l.pseudo), ['Jean-Guy', 'Kevin', 'Sarah']);
    assert.equal(liste[1].date_don, '2026-11-30');

    assert.equal((await appel('PUT', `/api/legendes/${idKevin}`, { jeton, corps: { pseudo: 'Kévin', cadeau: 'Lion', message: '' } })).statut, 200);
    assert.equal((await appel('POST', '/api/legendes/ordre', { jeton, corps: { ids: [idSarah, liste[0].id, idKevin] } })).statut, 200);
    liste = (await appel('GET', '/api/legendes')).donnees;
    assert.deepEqual(liste.map((l) => l.pseudo), ['Sarah', 'Jean-Guy', 'Kévin']);
    assert.equal(liste[2].date_don, null);

    assert.equal((await appel('POST', '/api/legendes', { jeton, corps: { pseudo: '' } })).statut, 400);
    assert.equal((await appel('POST', '/api/legendes', { jeton, corps: { pseudo: 'x'.repeat(61) } })).statut, 400);
    assert.equal((await appel('POST', '/api/legendes', { jeton, corps: { pseudo: 'A', date_don: '30/11/2026' } })).statut, 400);
    assert.equal((await appel('POST', '/api/legendes/ordre', { jeton, corps: { ids: 'nope' } })).statut, 400);
    assert.equal((await appel('PUT', '/api/legendes/99999', { jeton, corps: { pseudo: 'A' } })).statut, 404);
    assert.equal((await appel('DELETE', '/api/legendes/abc', { jeton })).statut, 400);

    // Le texte est stocké tel quel (l'affichage utilise textContent, donc pas d'injection HTML)
    r = await appel('POST', '/api/legendes', { jeton, corps: { pseudo: '<img src=x onerror=alert(1)>' } });
    assert.equal(r.statut, 201);
    assert.equal((await appel('DELETE', `/api/legendes/${r.donnees.id}`, { jeton })).statut, 200);
    assert.equal((await appel('DELETE', `/api/legendes/${idSarah}`, { jeton })).statut, 200);
    assert.equal((await appel('DELETE', `/api/legendes/${idSarah}`, { jeton })).statut, 404);
});

siBase('planning : lives futurs, en cours, passés masqués', async () => {
    const dans = (h) => new Date(Date.now() + h * 3600 * 1000).toISOString();
    const ids = [];
    for (const [titre, debut, plateforme] of [
        ['Futur lointain', dans(48), 'TikTok et YouTube'],
        ['Bientôt', dans(2), 'TikTok'],
        ['En cours', dans(-1), 'TikTok'],
        ['Fini', dans(-5), 'TikTok'],
    ]) {
        const r = await appel('POST', '/api/lives', { jeton, corps: { titre, debut, plateforme } });
        assert.equal(r.statut, 201, titre);
        ids.push(r.donnees.id);
    }
    let lives = (await appel('GET', '/api/lives')).donnees;
    assert.deepEqual(lives.map((l) => l.titre), ['En cours', 'Bientôt', 'Futur lointain']);
    assert.equal(lives[2].plateforme, 'TikTok et YouTube');

    assert.equal((await appel('PUT', `/api/lives/${ids[1]}`, { jeton, corps: { titre: 'Bientôt (modifié)', debut: dans(3), plateforme: 'YouTube' } })).statut, 200);
    lives = (await appel('GET', '/api/lives')).donnees;
    assert.equal(lives[1].titre, 'Bientôt (modifié)');
    assert.equal(lives[1].plateforme, 'YouTube');

    assert.equal((await appel('POST', '/api/lives', { jeton, corps: { titre: 'X', debut: 'demain', plateforme: 'TikTok' } })).statut, 400);
    assert.equal((await appel('POST', '/api/lives', { jeton, corps: { titre: 'X', debut: dans(1), plateforme: 'Twitch' } })).statut, 400);
    assert.equal((await appel('POST', '/api/lives', { jeton, corps: { debut: dans(1) } })).statut, 400);

    for (const id of ids) assert.equal((await appel('DELETE', `/api/lives/${id}`, { jeton })).statut, 200);
    assert.deepEqual((await appel('GET', '/api/lives')).donnees, []);
});

siBase('clips : liens YouTube reconnus, ordre, refus des mauvais liens', async () => {
    let r = await appel('POST', '/api/clips', { jeton, corps: { titre: 'Top 1', lien: 'https://youtu.be/dQw4w9WgXcQ?si=xyz' } });
    assert.equal(r.statut, 201);
    assert.equal(r.donnees.video_id, 'dQw4w9WgXcQ');
    const a = r.donnees.id;
    r = await appel('POST', '/api/clips', { jeton, corps: { titre: 'Short', lien: 'https://www.youtube.com/shorts/abcdefghijk' } });
    const b = r.donnees.id;

    assert.equal((await appel('POST', '/api/clips', { jeton, corps: { titre: 'TikTok', lien: 'https://www.tiktok.com/@titidu25050/video/1' } })).statut, 400);
    assert.equal((await appel('POST', '/api/clips', { jeton, corps: { titre: '', lien: 'https://youtu.be/dQw4w9WgXcQ' } })).statut, 400);

    assert.equal((await appel('POST', '/api/clips/ordre', { jeton, corps: { ids: [b, a] } })).statut, 200);
    let clips = (await appel('GET', '/api/clips')).donnees;
    assert.deepEqual(clips.map((c) => c.titre), ['Short', 'Top 1']);

    r = await appel('PUT', `/api/clips/${a}`, { jeton, corps: { titre: 'Top 1 !', lien: 'https://www.youtube.com/watch?v=ZZZZZZZZZZZ' } });
    assert.equal(r.statut, 200);
    clips = (await appel('GET', '/api/clips')).donnees;
    assert.equal(clips[1].video_id, 'ZZZZZZZZZZZ');
});

siBase('overlays : valeurs par défaut, réglages, compte à rebours', async () => {
    let r = await appel('GET', '/api/overlay');
    assert.equal(r.statut, 200);
    assert.equal(r.donnees.abonnes, 2000);
    assert.equal(r.donnees.objectif.cible, 2000);
    assert.equal(r.donnees.ecrans.debut.titre, 'Le live commence');
    assert.equal(r.donnees.ecrans.debut.finCompteARebours, null);

    const fin = new Date(Date.now() + 5 * 60000).toISOString();
    const nouveau = {
        objectif: { titre: 'Objectif 2,5K', cible: '2500', messageAtteint: 'GG !' },
        ecrans: {
            debut: { titre: 'On démarre', sousTitre: 'Prêts ?', finCompteARebours: fin },
            pause: { titre: 'Pause', sousTitre: '2 min' },
            fin: { titre: 'Bye', sousTitre: 'À demain' },
        },
    };
    r = await appel('PUT', '/api/reglages/overlay', { jeton, corps: nouveau });
    assert.equal(r.statut, 200);
    r = await appel('GET', '/api/overlay');
    assert.equal(r.donnees.objectif.cible, 2500);
    assert.equal(r.donnees.ecrans.debut.finCompteARebours, fin);
    assert.equal(r.donnees.ecrans.fin.titre, 'Bye');

    assert.equal((await appel('PUT', '/api/reglages/overlay', { jeton, corps: { ...nouveau, objectif: { cible: 0 } } })).statut, 400);
    assert.equal((await appel('PUT', '/api/reglages/overlay', { jeton, corps: { ...nouveau, objectif: { cible: 'abc' } } })).statut, 400);
    nouveau.ecrans.debut.finCompteARebours = 'pas une date';
    assert.equal((await appel('PUT', '/api/reglages/overlay', { jeton, corps: nouveau })).statut, 400);
});

siBase('kit média : valeurs par défaut, enregistrement, limites', async () => {
    let r = await appel('GET', '/api/kitmedia');
    assert.equal(r.statut, 200);
    assert.equal(r.donnees.offres.length, 3);
    assert.equal(r.donnees.stats.likes, '2000');

    r = await appel('PUT', '/api/reglages/kitmedia', {
        jeton,
        corps: { accroche: 'Salut', contenu: 'Fortnite', audience: 'FR', tarifs: 'Sur devis', offres: [{ titre: 'Live', description: 'Placement' }, { titre: '', description: '' }] },
    });
    assert.equal(r.statut, 200);
    r = await appel('GET', '/api/kitmedia');
    assert.equal(r.donnees.accroche, 'Salut');
    assert.deepEqual(r.donnees.offres, [{ titre: 'Live', description: 'Placement' }], 'les offres vides sont retirées');

    const trop = Array.from({ length: 9 }, (_, i) => ({ titre: `O${i}`, description: '' }));
    assert.equal((await appel('PUT', '/api/reglages/kitmedia', { jeton, corps: { offres: trop } })).statut, 400);
});

siBase('erreurs propres : JSON invalide, route inconnue', async () => {
    const res = await fetch(`${base}/api/legendes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jeton}` },
        body: '{pas du json',
    });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, 'Données JSON invalides.');
    assert.equal((await appel('GET', '/api/nexistepas')).statut, 404);
});
