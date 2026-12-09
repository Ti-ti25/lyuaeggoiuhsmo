const test = require('node:test');
const assert = require('node:assert/strict');
const { lireNombre, idYoutube, fusionner, texte, entier, ErreurValidation } = require('../src/outils');
const { Auth } = require('../src/auth');

test('lireNombre comprend les formats courants', () => {
    assert.equal(lireNombre('1914'), 1914);
    assert.equal(lireNombre('1 914'), 1914);
    assert.equal(lireNombre('1 914'), 1914);
    assert.equal(lireNombre('1.914'), 1914);
    assert.equal(lireNombre('12,345,678'), 12345678);
    assert.equal(lireNombre('1,9K'), 1900);
    assert.equal(lireNombre('2.5k'), 2500);
    assert.equal(lireNombre('2M'), 2000000);
    assert.equal(lireNombre('GAMING'), null);
    assert.equal(lireNombre(''), null);
    assert.equal(lireNombre(null), null);
});

test('idYoutube extrait l’ID de tous les formats de lien', () => {
    const id = 'dQw4w9WgXcQ';
    for (const lien of [
        `https://www.youtube.com/watch?v=${id}`,
        `https://youtube.com/watch?v=${id}&t=42s`,
        `https://m.youtube.com/watch?v=${id}`,
        `https://youtu.be/${id}`,
        `https://youtu.be/${id}?si=abc`,
        `https://www.youtube.com/shorts/${id}`,
        `https://www.youtube.com/embed/${id}`,
        `https://www.youtube.com/live/${id}`,
        `youtube.com/watch?v=${id}`,
        id,
    ]) {
        assert.equal(idYoutube(lien), id, lien);
    }
    assert.equal(idYoutube('https://www.tiktok.com/@titidu25050'), null);
    assert.equal(idYoutube('https://www.youtube.com/@titidu-ix7yf'), null);
    assert.equal(idYoutube('pas un lien'), null);
    assert.equal(idYoutube(''), null);
});

test('fusionner garde les nouvelles valeurs par défaut', () => {
    const defaut = { a: 1, b: { c: 2, d: 3 }, liste: [1, 2] };
    assert.deepEqual(fusionner(defaut, { b: { c: 9 } }), { a: 1, b: { c: 9, d: 3 }, liste: [1, 2] });
    assert.deepEqual(fusionner(defaut, { liste: [] }), { a: 1, b: { c: 2, d: 3 }, liste: [] });
    assert.deepEqual(fusionner(defaut, undefined), defaut);
});

test('texte et entier valident les champs', () => {
    assert.equal(texte('  salut  ', { nom: 'x' }), 'salut');
    assert.throws(() => texte('', { nom: 'x', obligatoire: true }), ErreurValidation);
    assert.throws(() => texte('a'.repeat(11), { nom: 'x', max: 10 }), ErreurValidation);
    assert.equal(entier('12', { nom: 'n', min: 1 }), 12);
    assert.throws(() => entier('1.5', { nom: 'n' }), ErreurValidation);
    assert.throws(() => entier('0', { nom: 'n', min: 1 }), ErreurValidation);
});

test('jetons de session : valides, falsifiés, expirés', () => {
    let maintenant = 1_000_000;
    const auth = new Auth({ motDePasse: 'secret', maintenant: () => maintenant });
    const { jeton } = auth.creerJeton();
    assert.equal(auth.verifierJeton(jeton), true);
    assert.equal(auth.verifierJeton(`${jeton}x`), false);
    assert.equal(auth.verifierJeton(jeton.replace(/^./, (c) => (c === 'a' ? 'b' : 'a'))), false);
    assert.equal(auth.verifierJeton('n.importe.quoi'), false);
    assert.equal(auth.verifierJeton(''), false);

    // Un autre mot de passe = une autre clé : l'ancien jeton ne marche plus.
    const autre = new Auth({ motDePasse: 'autre', maintenant: () => maintenant });
    assert.equal(autre.verifierJeton(jeton), false);

    maintenant += 13 * 60 * 60 * 1000;
    assert.equal(auth.verifierJeton(jeton), false, 'expiré après 12 h');
});

test('sans mot de passe, l’admin est désactivé', () => {
    const auth = new Auth({ motDePasse: '' });
    assert.equal(auth.actif, false);
    assert.equal(auth.verifierMotDePasse(''), false);
    assert.equal(auth.verifierMotDePasse('1234'), false);
});
