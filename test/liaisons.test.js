// Tests de la liaison alertes-cadeaux -> site (ajout automatique au mur des légendes),
// contre une vraie base PostgreSQL (même base de test que api.test.js, vidée au début).
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.PGSSL = process.env.PGSSL || 'false';
const URL_BASE = process.env.TEST_DATABASE_URL || 'postgres://postgres@localhost:5433/site_test';

const { creerPool, migrer } = require('../src/db');
const { creerApp } = require('../src/app');

const MOT_DE_PASSE = 'mot-de-passe-de-test';
const SECRET = 'secret-de-liaison-de-test';
let pool;
let serveur;
let base;
let horloge = Date.now();
let ipCompteur = 1;
let jeton;
let baseDisponible = true;
let numeroEvenement = 0;

async function appel(methode, chemin, { corps, jeton: j, ip, brut, url = base } = {}) {
    const headers = { 'X-Forwarded-For': ip || `10.1.0.${ipCompteur++ % 250}` };
    if (j) headers.Authorization = `Bearer ${j}`;
    if (corps !== undefined || brut !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${url}${chemin}`, {
        method: methode,
        headers,
        body: brut !== undefined ? brut : corps !== undefined ? JSON.stringify(corps) : undefined,
    });
    let donnees = null;
    const texte = await res.text();
    try { donnees = JSON.parse(texte); } catch { donnees = texte; }
    return { statut: res.status, donnees, res };
}

// Une alerte conforme au contrat (on peut remplacer n'importe quel champ).
function alerte(champs = {}) {
    numeroEvenement += 1;
    return {
        eventId: `evt-${numeroEvenement}`,
        pseudo: 'kevin_25',
        nomAffiche: 'Kevin',
        cadeau: 'Galaxy',
        nombre: 1,
        diamants: 1000,
        date: '2026-12-09T20:30:00.000Z',
        ...champs,
    };
}

const envoyer = (corps, options = {}) => appel('POST', '/api/legendes/auto', { corps, jeton: SECRET, ...options });
const legendes = async () => (await appel('GET', '/api/legendes')).donnees;

async function demarrer(options) {
    const app = creerApp({ pool, motDePasse: MOT_DE_PASSE, maintenant: () => horloge, ...options });
    const s = await new Promise((ok) => { const srv = app.listen(0, () => ok(srv)); });
    return { serveur: s, url: `http://127.0.0.1:${s.address().port}` };
}

test.before(async () => {
    pool = creerPool(URL_BASE);
    try {
        await pool.query('SELECT 1');
    } catch (err) {
        baseDisponible = false;
        console.warn(`Base de test injoignable (${URL_BASE}) : tests de liaison ignorés. ${err.message}`);
        return;
    }
    // Base "comme sur Render avant la V2" : seulement l'ancienne table stats.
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
    await migrer(pool);

    const d = await demarrer({ liaisonSecret: SECRET });
    serveur = d.serveur;
    base = d.url;
    jeton = (await appel('POST', '/api/login', { corps: { password: MOT_DE_PASSE } })).donnees.token;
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

siBase('migrations : nouvelles colonnes, Jean-Guy reste une carte manuelle, relance sans erreur', async () => {
    const { rows } = await pool.query(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'legendes'
         AND column_name IN ('source', 'tiktok_id', 'total_diamants', 'meilleur_diamants') ORDER BY column_name`,
    );
    assert.deepEqual(rows.map((r) => r.column_name), ['meilleur_diamants', 'source', 'tiktok_id', 'total_diamants']);
    const liste = await legendes();
    assert.equal(liste.length, 1);
    assert.equal(liste[0].pseudo, 'Jean-Guy');
    assert.equal(liste[0].source, 'manuel');
    assert.equal(liste[0].tiktok_id, null);
    assert.equal(liste[0].total_diamants, null);
    await migrer(pool); // une troisième fois, avec des données : toujours rien de cassé
    assert.equal((await legendes()).length, 1);
});

siBase('secret absent sur le serveur = 503, faux ou manquant = 401', async () => {
    const sansSecret = await demarrer({ liaisonSecret: '' });
    try {
        const r = await appel('POST', '/api/legendes/auto', { corps: alerte(), jeton: SECRET, url: sansSecret.url });
        assert.equal(r.statut, 503);
        assert.match(r.donnees.error, /LIAISON_SECRET/);
    } finally {
        await new Promise((ok) => sansSecret.serveur.close(ok));
    }
    assert.equal((await appel('POST', '/api/legendes/auto', { corps: alerte() })).statut, 401, 'sans en-tête');
    assert.equal((await envoyer(alerte(), { jeton: 'mauvais-secret' })).statut, 401);
    assert.equal((await envoyer(alerte(), { jeton: `${SECRET}x` })).statut, 401);
    // Le jeton admin n'est pas le secret de liaison
    assert.equal((await envoyer(alerte(), { jeton })).statut, 401);
    assert.equal((await legendes()).length, 1, 'rien n’a été ajouté');
});

siBase('corps invalides = 400', async () => {
    const invalides = [
        ['sans eventId', alerte({ eventId: undefined })],
        ['eventId pas texte', alerte({ eventId: 42 })],
        ['eventId trop long', alerte({ eventId: 'x'.repeat(201) })],
        ['sans pseudo', alerte({ pseudo: '' })],
        ['pseudo avec espace', alerte({ pseudo: 'kevin 25' })],
        ['sans cadeau', alerte({ cadeau: undefined })],
        ['nombre 0', alerte({ nombre: 0 })],
        ['nombre texte', alerte({ nombre: '2' })],
        ['nombre décimal', alerte({ nombre: 1.5 })],
        ['diamants négatifs', alerte({ diamants: -5 })],
        ['diamants absents', alerte({ diamants: undefined })],
        ['date invalide', alerte({ date: 'hier soir' })],
        ['date absente', alerte({ date: undefined })],
        ['nomAffiche pas texte', alerte({ nomAffiche: { a: 1 } })],
    ];
    for (const [nom, corps] of invalides) {
        assert.equal((await envoyer(corps)).statut, 400, nom);
    }
    assert.equal((await envoyer([alerte()])).statut, 400, 'tableau');
    assert.equal((await appel('POST', '/api/legendes/auto', { brut: '{pas du json', jeton: SECRET })).statut, 400, 'JSON cassé');
    assert.equal((await legendes()).length, 1, 'rien n’a été ajouté');
});

siBase('nouveau donateur ajouté en fin de mur, même alerte renvoyée = deja_recu', async () => {
    const a = alerte({ eventId: 'galaxie-kevin-1', diamants: 2000, nombre: 2, champInconnu: 'ignoré' });
    let r = await envoyer(a);
    assert.equal(r.statut, 200);
    assert.deepEqual(r.donnees, { ok: true, action: 'ajoute' });

    let liste = await legendes();
    assert.deepEqual(liste.map((l) => l.pseudo), ['Jean-Guy', 'Kevin']);
    const kevin = liste[1];
    assert.equal(kevin.source, 'auto');
    assert.equal(kevin.tiktok_id, 'kevin_25');
    assert.equal(kevin.cadeau, 'Galaxy');
    assert.equal(kevin.total_diamants, 2000);
    assert.equal(kevin.message, '');
    assert.equal(kevin.date_don, '2026-12-09');

    // Renvoi de la même alerte (ex : le PC a réessayé) : rien ne change
    r = await envoyer(a);
    assert.deepEqual(r.donnees, { ok: true, action: 'deja_recu' });
    liste = await legendes();
    assert.equal(liste.length, 2);
    assert.equal(liste[1].total_diamants, 2000);
});

siBase('donateur déjà présent : total cumulé, plus gros cadeau gardé, date du dernier', async () => {
    // 1000 roses d'un coup (valeur d'une rose : 1 diamant) -> le cadeau reste la Galaxie
    let r = await envoyer(alerte({ cadeau: 'Rose', nombre: 1000, diamants: 1000, date: '2026-12-10T23:30:00Z' }));
    assert.deepEqual(r.donnees, { ok: true, action: 'mis_a_jour' });
    let kevin = (await legendes()).find((l) => l.tiktok_id === 'kevin_25');
    assert.equal(kevin.total_diamants, 3000);
    assert.equal(kevin.cadeau, 'Galaxy', 'une rose ne remplace pas une galaxie');
    assert.equal(kevin.date_don, '2026-12-11', 'date de Paris (23h30 UTC = 00h30 à Paris)');

    // Plus gros cadeau -> il remplace
    r = await envoyer(alerte({ pseudo: 'KEVIN_25', nomAffiche: 'Kev le boss', cadeau: 'TikTok Universe', nombre: 1, diamants: 34999 }));
    assert.equal(r.donnees.action, 'mis_a_jour', 'retrouvé même avec une autre casse');
    kevin = (await legendes()).find((l) => l.tiktok_id === 'kevin_25');
    assert.equal(kevin.total_diamants, 37999);
    assert.equal(kevin.cadeau, 'TikTok Universe');
    assert.equal(kevin.pseudo, 'Kevin', 'le pseudo affiché ne change pas');
    assert.equal((await legendes()).length, 2, 'toujours une seule carte pour Kevin');
});

siBase('carte écrite à la main (Jean-Guy) : reliée, total ajouté, texte jamais écrasé', async () => {
    const avant = (await legendes()).find((l) => l.pseudo === 'Jean-Guy');
    let r = await envoyer(alerte({ pseudo: 'jeanguy.officiel', nomAffiche: 'jean-guy', cadeau: 'Lion', diamants: 29999, date: '2026-12-12T20:00:00Z' }));
    assert.deepEqual(r.donnees, { ok: true, action: 'mis_a_jour' });
    let jg = (await legendes()).find((l) => l.id === avant.id);
    assert.equal(jg.tiktok_id, 'jeanguy.officiel');
    assert.equal(jg.total_diamants, 29999);
    assert.equal(jg.source, 'manuel');
    assert.equal(jg.pseudo, avant.pseudo);
    assert.equal(jg.cadeau, avant.cadeau, 'son cadeau écrit à la main reste');
    assert.equal(jg.message, avant.message, 'son message écrit à la main reste');
    assert.equal(jg.date_don, avant.date_don);

    // Ensuite il est retrouvé par son compte TikTok, même s'il change de nom affiché
    r = await envoyer(alerte({ pseudo: 'jeanguy.officiel', nomAffiche: 'JG 🌌', diamants: 1000 }));
    assert.equal(r.donnees.action, 'mis_a_jour');
    jg = (await legendes()).find((l) => l.id === avant.id);
    assert.equal(jg.total_diamants, 30999);
    assert.equal((await legendes()).length, 2, 'pas de doublon');

    // L'admin peut toujours modifier sa carte sans casser la liaison
    assert.equal((await appel('PUT', `/api/legendes/${avant.id}`, { jeton, corps: { pseudo: 'Jean-Guy', cadeau: 'Galaxie 🌌', message: 'Le boss' } })).statut, 200);
    jg = (await legendes()).find((l) => l.id === avant.id);
    assert.equal(jg.tiktok_id, 'jeanguy.officiel');
    assert.equal(jg.total_diamants, 30999);
});

siBase('carte auto supprimée : le donateur revient à sa prochaine grosse alerte', async () => {
    const kevin = (await legendes()).find((l) => l.tiktok_id === 'kevin_25');
    assert.equal((await appel('DELETE', `/api/legendes/${kevin.id}`, { jeton })).statut, 200);
    const r = await envoyer(alerte({ diamants: 1500 }));
    assert.equal(r.donnees.action, 'ajoute');
    const nouveau = (await legendes()).find((l) => l.tiktok_id === 'kevin_25');
    assert.notEqual(nouveau.id, kevin.id);
    assert.equal(nouveau.total_diamants, 1500, 'le total repart de zéro');
});

siBase('alertes simultanées du même donateur : une seule carte, total exact', async () => {
    const reponses = await Promise.all(
        Array.from({ length: 8 }, () => envoyer(alerte({ pseudo: 'sarah.fn', nomAffiche: 'Sarah', diamants: 1000 }))),
    );
    assert.deepEqual(reponses.map((r) => r.statut), Array(8).fill(200));
    assert.equal(reponses.filter((r) => r.donnees.action === 'ajoute').length, 1);
    const cartes = (await legendes()).filter((l) => l.tiktok_id === 'sarah.fn');
    assert.equal(cartes.length, 1);
    assert.equal(cartes[0].total_diamants, 8000);
});

siBase('interrupteur dans l’admin : désactivé = 503, réactivé = accepté', async () => {
    let r = await appel('GET', '/api/reglages/legendes-auto', { jeton });
    assert.deepEqual(r.donnees, { actif: true, secretConfigure: true }, 'activé par défaut');

    assert.equal((await appel('PUT', '/api/reglages/legendes-auto', { jeton, corps: { actif: 'non' } })).statut, 400);
    r = await appel('PUT', '/api/reglages/legendes-auto', { jeton, corps: { actif: false } });
    assert.equal(r.statut, 200);
    assert.equal(r.donnees.actif, false);

    const nb = (await legendes()).length;
    r = await envoyer(alerte({ pseudo: 'nouveau', nomAffiche: 'Nouveau' }));
    assert.equal(r.statut, 503);
    assert.equal((await legendes()).length, nb);

    await appel('PUT', '/api/reglages/legendes-auto', { jeton, corps: { actif: true } });
    r = await envoyer(alerte({ pseudo: 'nouveau', nomAffiche: 'Nouveau' }));
    assert.equal(r.donnees.action, 'ajoute');

    // Sans jeton admin, on ne touche pas à l'interrupteur
    assert.equal((await appel('PUT', '/api/reglages/legendes-auto', { corps: { actif: false } })).statut, 401);
    assert.equal((await appel('GET', '/api/reglages/legendes-auto')).statut, 401);

    // Serveur sans LIAISON_SECRET : l'admin le signale
    const sansSecret = await demarrer({ liaisonSecret: '' });
    try {
        const j = (await appel('POST', '/api/login', { corps: { password: MOT_DE_PASSE }, url: sansSecret.url })).donnees.token;
        r = await appel('GET', '/api/reglages/legendes-auto', { jeton: j, url: sansSecret.url });
        assert.equal(r.donnees.secretConfigure, false);
    } finally {
        await new Promise((ok) => sansSecret.serveur.close(ok));
    }
});

siBase('limite de débit : trop d’envois ou trop de faux secrets = 429', async () => {
    // Trop de faux secrets depuis la même IP : même le bon secret est bloqué ensuite
    const ipPirate = '198.51.100.20';
    for (let i = 0; i < 10; i += 1) {
        assert.equal((await envoyer(alerte(), { jeton: `faux-${i}`, ip: ipPirate })).statut, 401);
    }
    let r = await envoyer(alerte(), { ip: ipPirate });
    assert.equal(r.statut, 429);
    assert.ok(Number(r.res.headers.get('retry-after')) > 0);
    // Une autre IP n'est pas touchée
    assert.equal((await envoyer(alerte({ pseudo: 'autre_ip' }), { ip: '198.51.100.21' })).statut, 200);

    // Plus de 120 envois en une minute depuis la même IP
    const ip = '198.51.100.30';
    let dernier;
    for (let i = 0; i < 121; i += 1) {
        dernier = await envoyer(alerte({ pseudo: 'spam', diamants: 1000 }), { ip });
        if (i < 120) assert.equal(dernier.statut, 200, `envoi ${i + 1}`);
    }
    assert.equal(dernier.statut, 429);

    // Une minute plus tard, c'est reparti (et 15 min plus tard pour les faux secrets)
    horloge += 16 * 60 * 1000;
    assert.equal((await envoyer(alerte({ pseudo: 'spam' }), { ip })).statut, 200);
    assert.equal((await envoyer(alerte({ pseudo: 'spam' }), { ip: ipPirate })).statut, 200);
});

siBase('page publique : total de diamants et badge live visibles dans l’API', async () => {
    const liste = await legendes();
    const sarah = liste.find((l) => l.tiktok_id === 'sarah.fn');
    assert.equal(sarah.source, 'auto');
    assert.equal(sarah.total_diamants, 8000);
    // Les cartes manuelles jamais reliées n'ont pas de total
    await appel('POST', '/api/legendes', { jeton, corps: { pseudo: 'Manon', cadeau: 'Cœur' } });
    const manon = (await legendes()).find((l) => l.pseudo === 'Manon');
    assert.equal(manon.source, 'manuel');
    assert.equal(manon.total_diamants, null);
    assert.equal((await appel('GET', '/legendes')).statut, 200);
});
