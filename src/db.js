const { Pool } = require('pg');
const { lireNombre } = require('./outils');

// Connexion à PostgreSQL.
// Sur Render, la base demande du SSL : c'est le comportement par défaut.
// En local, mets PGSSL=false pour s'en passer.
function creerPool(connectionString = process.env.DATABASE_URL) {
    const sansSsl = String(process.env.PGSSL || '').toLowerCase() === 'false';
    return new Pool({
        connectionString,
        ssl: sansSsl ? false : { rejectUnauthorized: false },
    });
}

// Réglages par défaut (modifiables depuis l'admin, stockés dans la table "reglages").
const REGLAGES_PAR_DEFAUT = {
    overlay: {
        objectif: {
            titre: 'Objectif abonnés',
            cible: 2000,
            messageAtteint: 'Objectif atteint, merci la commu ! 🎉',
        },
        ecrans: {
            debut: {
                titre: 'Le live commence',
                sousTitre: 'Installe-toi, ça va chauffer sur Fortnite 🔥',
                finCompteARebours: null, // date ISO, réglée depuis l'admin
            },
            pause: {
                titre: 'Je reviens',
                sousTitre: 'Petite pause, ne bouge pas 🎮',
            },
            fin: {
                titre: 'Fin du live',
                sousTitre: 'Merci d\'être passé ! Abonne-toi pour le prochain 💙',
            },
        },
    },
    kitmedia: {
        accroche: 'Streamer Fortnite en live sur TikTok et YouTube. Des games intenses, une commu soudée et une bonne ambiance à chaque live.',
        contenu: 'Lives Fortnite réguliers (Battle Royale, défis, parties avec la commu), clips et moments forts publiés sur TikTok et YouTube.',
        audience: 'Une communauté francophone de joueurs et de fans de Fortnite, active dans le chat des lives et sur Discord.',
        offres: [
            { titre: 'Placement en live', description: 'Présentation de votre produit ou service pendant un live, avec un lien mis en avant.' },
            { titre: 'Vidéo dédiée', description: 'Une vidéo TikTok ou YouTube construite autour de votre marque.' },
            { titre: 'Concours / code créateur', description: 'Un concours avec la commu ou la mise en avant de votre code promo.' },
        ],
        tarifs: 'Tarifs sur demande, selon le projet.',
    },
    // Ajout automatique des gros donateurs sur le mur pendant les lives.
    legendes_auto: {
        actif: true,
    },
};

// Crée / met à jour les tables. Peut être relancé autant de fois qu'on veut
// sans rien casser ni effacer (tout est en "IF NOT EXISTS").
async function migrer(pool) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        // Verrou pour que deux démarrages simultanés ne migrent pas en même temps.
        await client.query('SELECT pg_advisory_xact_lock(250525)');

        // Table historique du site (inchangée : followers = thème, likes = abonnés, domaine = j'aime).
        await client.query(`
            CREATE TABLE IF NOT EXISTS stats (
                id INTEGER PRIMARY KEY DEFAULT 1,
                followers TEXT NOT NULL DEFAULT 'GAMING',
                likes TEXT NOT NULL DEFAULT '1709',
                domaine TEXT NOT NULL DEFAULT '1136'
            );
        `);
        await client.query(`INSERT INTO stats (id, followers, likes, domaine) VALUES (1, 'GAMING', '1709', '1136') ON CONFLICT (id) DO NOTHING`);

        await client.query(`
            CREATE TABLE IF NOT EXISTS stats_historique (
                id SERIAL PRIMARY KEY,
                abonnes INTEGER,
                jaime INTEGER,
                cree_le TIMESTAMPTZ NOT NULL DEFAULT now()
            );
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS legendes (
                id SERIAL PRIMARY KEY,
                pseudo TEXT NOT NULL,
                cree_le TIMESTAMPTZ NOT NULL DEFAULT now()
            );
        `);
        await client.query(`ALTER TABLE legendes ADD COLUMN IF NOT EXISTS cadeau TEXT NOT NULL DEFAULT ''`);
        await client.query(`ALTER TABLE legendes ADD COLUMN IF NOT EXISTS message TEXT NOT NULL DEFAULT ''`);
        await client.query(`ALTER TABLE legendes ADD COLUMN IF NOT EXISTS date_don DATE`);
        await client.query(`ALTER TABLE legendes ADD COLUMN IF NOT EXISTS ordre INTEGER NOT NULL DEFAULT 0`);
        // Liaison avec les alertes cadeaux (ajout automatique pendant les lives) :
        // - source : 'manuel' (écrite dans l'admin) ou 'auto' (créée pendant un live) ;
        // - tiktok_id : pseudo TikTok (uniqueId, en minuscules) du donateur, une seule carte par donateur ;
        // - total_diamants : cumul des grosses alertes reçues ; meilleur_diamants : valeur de son plus gros cadeau.
        await client.query(`ALTER TABLE legendes ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manuel'`);
        await client.query(`ALTER TABLE legendes ADD COLUMN IF NOT EXISTS tiktok_id TEXT`);
        await client.query(`ALTER TABLE legendes ADD COLUMN IF NOT EXISTS total_diamants INTEGER`);
        await client.query(`ALTER TABLE legendes ADD COLUMN IF NOT EXISTS meilleur_diamants INTEGER`);
        await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS legendes_tiktok_id_unique ON legendes (tiktok_id) WHERE tiktok_id IS NOT NULL`);

        // Alertes déjà reçues (évite de compter deux fois la même si elle est renvoyée).
        await client.query(`
            CREATE TABLE IF NOT EXISTS legendes_evenements (
                event_id TEXT PRIMARY KEY,
                recu_le TIMESTAMPTZ NOT NULL DEFAULT now()
            );
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS lives (
                id SERIAL PRIMARY KEY,
                titre TEXT NOT NULL,
                debut TIMESTAMPTZ NOT NULL,
                cree_le TIMESTAMPTZ NOT NULL DEFAULT now()
            );
        `);
        await client.query(`ALTER TABLE lives ADD COLUMN IF NOT EXISTS plateforme TEXT NOT NULL DEFAULT 'TikTok'`);

        await client.query(`
            CREATE TABLE IF NOT EXISTS clips (
                id SERIAL PRIMARY KEY,
                titre TEXT NOT NULL,
                video_id TEXT NOT NULL,
                cree_le TIMESTAMPTZ NOT NULL DEFAULT now()
            );
        `);
        await client.query(`ALTER TABLE clips ADD COLUMN IF NOT EXISTS ordre INTEGER NOT NULL DEFAULT 0`);

        await client.query(`
            CREATE TABLE IF NOT EXISTS reglages (
                cle TEXT PRIMARY KEY,
                valeur JSONB NOT NULL
            );
        `);

        // Première installation du mur des légendes : on y met Jean-Guy et sa Galaxie.
        // Le drapeau évite de le remettre si tu vides le mur plus tard.
        const premiereFois = await client.query(
            `INSERT INTO reglages (cle, valeur) VALUES ('legendes_initialisees', 'true') ON CONFLICT (cle) DO NOTHING RETURNING cle`,
        );
        if (premiereFois.rowCount === 1) {
            const { rows } = await client.query('SELECT count(*)::int AS n FROM legendes');
            if (rows[0].n === 0) {
                await client.query(
                    `INSERT INTO legendes (pseudo, cadeau, message, ordre) VALUES ($1, $2, $3, 0)`,
                    ['Jean-Guy', 'Galaxie 🌌', 'Merci pour la Galaxie, légende absolue ! 🌹'],
                );
            }
        }

        // Point de départ de la courbe : les stats actuelles.
        const histo = await client.query('SELECT count(*)::int AS n FROM stats_historique');
        if (histo.rows[0].n === 0) {
            const { rows } = await client.query('SELECT likes, domaine FROM stats WHERE id = 1');
            if (rows[0]) {
                await client.query('INSERT INTO stats_historique (abonnes, jaime) VALUES ($1, $2)', [
                    lireNombre(rows[0].likes),
                    lireNombre(rows[0].domaine),
                ]);
            }
        }

        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}

module.exports = { creerPool, migrer, REGLAGES_PAR_DEFAUT };
