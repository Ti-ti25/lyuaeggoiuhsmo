const express = require('express');
const path = require('path');
const { Auth } = require('./auth');
const { REGLAGES_PAR_DEFAUT } = require('./db');
const { lireNombre, texte, entier, idYoutube, fusionner, ErreurValidation } = require('./outils');

const DOSSIER_PUBLIC = path.join(__dirname, '..', 'public');
const PLATEFORMES = ['TikTok', 'YouTube'];
// Un live reste affiché 3 h après son heure de début (il est peut-être encore en cours).
const DUREE_AFFICHAGE_LIVE = '3 hours';

// Enveloppe les routes async pour que les erreurs arrivent au gestionnaire d'erreurs.
const route = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function creerApp({ pool, motDePasse = process.env.ADMIN_PASSWORD, secret = process.env.ADMIN_SECRET, maintenant } = {}) {
    const app = express();
    const auth = new Auth({ motDePasse, secret, maintenant });
    const admin = auth.exigerAdmin();

    app.set('trust proxy', 1); // Render passe par un proxy : nécessaire pour avoir la vraie IP.
    app.disable('x-powered-by');
    app.use(express.json({ limit: '100kb' }));

    app.use((req, res, next) => {
        res.set('X-Content-Type-Options', 'nosniff');
        res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
        if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
        next();
    });

    // Seul le dossier public/ est servi : server.js, package.json, etc. restent privés.
    app.use(express.static(DOSSIER_PUBLIC, { extensions: ['html'] }));

    // ---------- Réglages (overlay, kit média) ----------
    async function lireReglage(cle) {
        const { rows } = await pool.query('SELECT valeur FROM reglages WHERE cle = $1', [cle]);
        return fusionner(REGLAGES_PAR_DEFAUT[cle], rows[0] ? rows[0].valeur : undefined);
    }
    async function ecrireReglage(cle, valeur) {
        await pool.query(
            `INSERT INTO reglages (cle, valeur) VALUES ($1, $2::jsonb)
             ON CONFLICT (cle) DO UPDATE SET valeur = EXCLUDED.valeur`,
            [cle, JSON.stringify(valeur)],
        );
    }
    async function lireStats() {
        const { rows } = await pool.query('SELECT followers, likes, domaine FROM stats WHERE id = 1');
        return rows[0] || { followers: '', likes: '', domaine: '' };
    }

    // ---------- Connexion admin ----------
    app.get('/api/admin/etat', (req, res) => {
        res.json({ actif: auth.actif });
    });

    app.post('/api/login', (req, res) => {
        if (!auth.actif) {
            return res.status(503).json({ ok: false, error: "L'admin est désactivé : règle la variable ADMIN_PASSWORD sur Render." });
        }
        const ip = req.ip || 'inconnue';
        const attente = auth.attenteAvantEssai(ip);
        if (attente > 0) {
            res.set('Retry-After', String(attente));
            return res.status(429).json({ ok: false, error: `Trop d'essais. Réessaie dans ${Math.ceil(attente / 60)} min.` });
        }
        const { password } = req.body || {};
        if (!auth.verifierMotDePasse(password)) {
            auth.noterEchec(ip);
            return res.status(401).json({ ok: false, error: 'Mot de passe incorrect.' });
        }
        auth.noterSucces(ip);
        const { jeton, expire } = auth.creerJeton();
        res.json({ ok: true, token: jeton, expiresAt: expire });
    });

    app.get('/api/admin/verifier', admin, (req, res) => res.json({ ok: true }));

    // ---------- Stats ----------
    app.get('/api/stats', route(async (req, res) => {
        res.json(await lireStats());
    }));

    app.post('/api/stats', admin, route(async (req, res) => {
        const followers = texte(req.body.followers, { nom: 'Thème', max: 40 });
        const likes = texte(req.body.likes, { nom: 'Abonnés', max: 40 });
        const domaine = texte(req.body.domaine, { nom: "J'aime", max: 40 });

        await pool.query('UPDATE stats SET followers = $1, likes = $2, domaine = $3 WHERE id = 1', [followers, likes, domaine]);

        // On ajoute un point à la courbe seulement si les chiffres ont bougé.
        const abonnes = lireNombre(likes);
        const jaime = lireNombre(domaine);
        const { rows } = await pool.query('SELECT abonnes, jaime FROM stats_historique ORDER BY cree_le DESC, id DESC LIMIT 1');
        const dernier = rows[0];
        if (!dernier || dernier.abonnes !== abonnes || dernier.jaime !== jaime) {
            await pool.query('INSERT INTO stats_historique (abonnes, jaime) VALUES ($1, $2)', [abonnes, jaime]);
        }
        res.json({ message: 'OK' });
    }));

    app.get('/api/stats/historique', admin, route(async (req, res) => {
        const { rows } = await pool.query(
            `SELECT abonnes, jaime, cree_le FROM (
                SELECT * FROM stats_historique ORDER BY cree_le DESC, id DESC LIMIT 500
             ) t ORDER BY cree_le ASC, id ASC`,
        );
        res.json(rows);
    }));

    // ---------- Mur des légendes ----------
    function lireLegende(body) {
        const date = texte(body.date_don, { nom: 'Date', max: 10 });
        if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ErreurValidation('La date doit être au format AAAA-MM-JJ.');
        return {
            pseudo: texte(body.pseudo, { nom: 'Pseudo', max: 60, obligatoire: true }),
            cadeau: texte(body.cadeau, { nom: 'Cadeau', max: 80 }),
            message: texte(body.message, { nom: 'Message', max: 300 }),
            date_don: date || null,
        };
    }

    app.get('/api/legendes', route(async (req, res) => {
        const { rows } = await pool.query(
            `SELECT id, pseudo, cadeau, message, to_char(date_don, 'YYYY-MM-DD') AS date_don, ordre
             FROM legendes ORDER BY ordre ASC, id ASC`,
        );
        res.json(rows);
    }));

    app.post('/api/legendes', admin, route(async (req, res) => {
        const l = lireLegende(req.body);
        const { rows } = await pool.query(
            `INSERT INTO legendes (pseudo, cadeau, message, date_don, ordre)
             VALUES ($1, $2, $3, $4, COALESCE((SELECT max(ordre) + 1 FROM legendes), 0)) RETURNING id`,
            [l.pseudo, l.cadeau, l.message, l.date_don],
        );
        res.status(201).json({ id: rows[0].id });
    }));

    app.put('/api/legendes/:id', admin, route(async (req, res) => {
        const id = entier(req.params.id, { nom: 'id', min: 1 });
        const l = lireLegende(req.body);
        const r = await pool.query(
            'UPDATE legendes SET pseudo = $1, cadeau = $2, message = $3, date_don = $4 WHERE id = $5',
            [l.pseudo, l.cadeau, l.message, l.date_don, id],
        );
        if (r.rowCount === 0) return res.status(404).json({ error: 'Légende introuvable.' });
        res.json({ ok: true });
    }));

    app.delete('/api/legendes/:id', admin, route(async (req, res) => {
        const id = entier(req.params.id, { nom: 'id', min: 1 });
        const r = await pool.query('DELETE FROM legendes WHERE id = $1', [id]);
        if (r.rowCount === 0) return res.status(404).json({ error: 'Légende introuvable.' });
        res.json({ ok: true });
    }));

    // ---------- Ordre (légendes et clips) ----------
    function routeOrdre(table) {
        return route(async (req, res) => {
            const ids = Array.isArray(req.body.ids) ? req.body.ids.map((v) => entier(v, { nom: 'id', min: 1 })) : null;
            if (!ids || ids.length > 1000) throw new ErreurValidation('Liste "ids" manquante ou trop longue.');
            const client = await pool.connect();
            try {
                await client.query('BEGIN');
                for (let i = 0; i < ids.length; i += 1) {
                    await client.query(`UPDATE ${table} SET ordre = $1 WHERE id = $2`, [i, ids[i]]);
                }
                await client.query('COMMIT');
            } catch (err) {
                await client.query('ROLLBACK').catch(() => {});
                throw err;
            } finally {
                client.release();
            }
            res.json({ ok: true });
        });
    }
    app.post('/api/legendes/ordre', admin, routeOrdre('legendes'));
    app.post('/api/clips/ordre', admin, routeOrdre('clips'));

    // ---------- Planning des lives ----------
    function lireLive(body) {
        const titre = texte(body.titre, { nom: 'Titre', max: 100, obligatoire: true });
        const debutTexte = texte(body.debut, { nom: 'Date et heure', max: 40, obligatoire: true });
        const debut = new Date(debutTexte);
        if (Number.isNaN(debut.getTime())) throw new ErreurValidation('Date et heure invalides.');
        const plateforme = texte(body.plateforme, { nom: 'Plateforme', max: 20 }) || 'TikTok';
        if (!PLATEFORMES.includes(plateforme)) throw new ErreurValidation('Plateforme inconnue (TikTok ou YouTube).');
        return { titre, debut: debut.toISOString(), plateforme };
    }

    app.get('/api/lives', route(async (req, res) => {
        const { rows } = await pool.query(
            `SELECT id, titre, debut, plateforme FROM lives
             WHERE debut > now() - interval '${DUREE_AFFICHAGE_LIVE}'
             ORDER BY debut ASC LIMIT 50`,
        );
        res.json(rows);
    }));

    app.post('/api/lives', admin, route(async (req, res) => {
        const l = lireLive(req.body);
        const { rows } = await pool.query('INSERT INTO lives (titre, debut, plateforme) VALUES ($1, $2, $3) RETURNING id', [l.titre, l.debut, l.plateforme]);
        // Ménage : on oublie les lives terminés depuis plus de 30 jours.
        await pool.query(`DELETE FROM lives WHERE debut < now() - interval '30 days'`);
        res.status(201).json({ id: rows[0].id });
    }));

    app.put('/api/lives/:id', admin, route(async (req, res) => {
        const id = entier(req.params.id, { nom: 'id', min: 1 });
        const l = lireLive(req.body);
        const r = await pool.query('UPDATE lives SET titre = $1, debut = $2, plateforme = $3 WHERE id = $4', [l.titre, l.debut, l.plateforme, id]);
        if (r.rowCount === 0) return res.status(404).json({ error: 'Live introuvable.' });
        res.json({ ok: true });
    }));

    app.delete('/api/lives/:id', admin, route(async (req, res) => {
        const id = entier(req.params.id, { nom: 'id', min: 1 });
        const r = await pool.query('DELETE FROM lives WHERE id = $1', [id]);
        if (r.rowCount === 0) return res.status(404).json({ error: 'Live introuvable.' });
        res.json({ ok: true });
    }));

    // ---------- Clips ----------
    function lireClip(body) {
        const titre = texte(body.titre, { nom: 'Titre', max: 100, obligatoire: true });
        const lien = texte(body.lien, { nom: 'Lien YouTube', max: 300, obligatoire: true });
        const videoId = idYoutube(lien);
        if (!videoId) throw new ErreurValidation('Lien YouTube non reconnu (watch, youtu.be ou shorts).');
        return { titre, videoId };
    }

    app.get('/api/clips', route(async (req, res) => {
        const { rows } = await pool.query('SELECT id, titre, video_id, ordre FROM clips ORDER BY ordre ASC, id ASC');
        res.json(rows);
    }));

    app.post('/api/clips', admin, route(async (req, res) => {
        const c = lireClip(req.body);
        const { rows } = await pool.query(
            `INSERT INTO clips (titre, video_id, ordre) VALUES ($1, $2, COALESCE((SELECT max(ordre) + 1 FROM clips), 0)) RETURNING id`,
            [c.titre, c.videoId],
        );
        res.status(201).json({ id: rows[0].id, video_id: c.videoId });
    }));

    app.put('/api/clips/:id', admin, route(async (req, res) => {
        const id = entier(req.params.id, { nom: 'id', min: 1 });
        const c = lireClip(req.body);
        const r = await pool.query('UPDATE clips SET titre = $1, video_id = $2 WHERE id = $3', [c.titre, c.videoId, id]);
        if (r.rowCount === 0) return res.status(404).json({ error: 'Clip introuvable.' });
        res.json({ ok: true, video_id: c.videoId });
    }));

    app.delete('/api/clips/:id', admin, route(async (req, res) => {
        const id = entier(req.params.id, { nom: 'id', min: 1 });
        const r = await pool.query('DELETE FROM clips WHERE id = $1', [id]);
        if (r.rowCount === 0) return res.status(404).json({ error: 'Clip introuvable.' });
        res.json({ ok: true });
    }));

    // ---------- Overlays OBS ----------
    app.get('/api/overlay', route(async (req, res) => {
        const [reglage, stats] = await Promise.all([lireReglage('overlay'), lireStats()]);
        res.json({ abonnes: lireNombre(stats.likes), ...reglage, maintenant: new Date().toISOString() });
    }));

    app.get('/api/reglages/overlay', admin, route(async (req, res) => {
        res.json(await lireReglage('overlay'));
    }));

    app.put('/api/reglages/overlay', admin, route(async (req, res) => {
        const b = req.body || {};
        const o = b.objectif || {};
        const e = b.ecrans || {};
        const ecran = (x, nom) => ({
            titre: texte((x || {}).titre, { nom: `Titre ${nom}`, max: 80 }),
            sousTitre: texte((x || {}).sousTitre, { nom: `Sous-titre ${nom}`, max: 160 }),
        });
        let fin = null;
        const finTexte = texte(((e.debut || {}).finCompteARebours) || '', { nom: 'Fin du compte à rebours', max: 40 });
        if (finTexte) {
            const d = new Date(finTexte);
            if (Number.isNaN(d.getTime())) throw new ErreurValidation('Heure de fin du compte à rebours invalide.');
            fin = d.toISOString();
        }
        const valeur = {
            objectif: {
                titre: texte(o.titre, { nom: "Titre de l'objectif", max: 60 }),
                cible: entier(o.cible, { nom: 'Objectif abonnés', min: 1, max: 1000000000 }),
                messageAtteint: texte(o.messageAtteint, { nom: 'Message objectif atteint', max: 120 }),
            },
            ecrans: {
                debut: { ...ecran(e.debut, 'début'), finCompteARebours: fin },
                pause: ecran(e.pause, 'pause'),
                fin: ecran(e.fin, 'fin'),
            },
        };
        await ecrireReglage('overlay', valeur);
        res.json({ ok: true, reglage: await lireReglage('overlay') });
    }));

    // ---------- Kit média ----------
    app.get('/api/kitmedia', route(async (req, res) => {
        const [reglage, stats] = await Promise.all([lireReglage('kitmedia'), lireStats()]);
        res.json({ ...reglage, stats });
    }));

    app.put('/api/reglages/kitmedia', admin, route(async (req, res) => {
        const b = req.body || {};
        const offres = Array.isArray(b.offres) ? b.offres : [];
        if (offres.length > 8) throw new ErreurValidation('8 offres maximum.');
        const valeur = {
            accroche: texte(b.accroche, { nom: 'Accroche', max: 400 }),
            contenu: texte(b.contenu, { nom: 'Contenu', max: 600 }),
            audience: texte(b.audience, { nom: 'Audience', max: 600 }),
            offres: offres
                .map((o, i) => ({
                    titre: texte((o || {}).titre, { nom: `Titre de l'offre ${i + 1}`, max: 60 }),
                    description: texte((o || {}).description, { nom: `Description de l'offre ${i + 1}`, max: 300 }),
                }))
                .filter((o) => o.titre || o.description),
            tarifs: texte(b.tarifs, { nom: 'Tarifs', max: 200 }),
        };
        await ecrireReglage('kitmedia', valeur);
        res.json({ ok: true });
    }));

    // ---------- Erreurs ----------
    app.use('/api', (req, res) => res.status(404).json({ error: 'Route inconnue.' }));

    // eslint-disable-next-line no-unused-vars
    app.use((err, req, res, next) => {
        if (err instanceof ErreurValidation) return res.status(400).json({ error: err.message });
        if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Données JSON invalides.' });
        if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'Données trop volumineuses.' });
        console.error(err);
        res.status(500).json({ error: 'Erreur du serveur.' });
    });

    return app;
}

module.exports = { creerApp };
