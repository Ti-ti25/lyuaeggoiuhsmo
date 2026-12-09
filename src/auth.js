const crypto = require('crypto');

const DUREE_SESSION_MS = 12 * 60 * 60 * 1000; // 12 h
const ESSAIS_MAX = 5;
const FENETRE_ESSAIS_MS = 15 * 60 * 1000; // 15 min

function empreinte(texte) {
    return crypto.createHash('sha256').update(String(texte), 'utf8').digest();
}

// Compare deux textes en temps constant (on compare leurs empreintes, qui ont
// toujours la même longueur), pour ne rien laisser deviner via le temps de réponse.
function egalEnTempsConstant(a, b) {
    return crypto.timingSafeEqual(empreinte(a), empreinte(b));
}

function base64url(buffer) {
    return Buffer.from(buffer).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

// Gestion de l'accès admin : mot de passe, jetons de session signés, limite d'essais.
class Auth {
    constructor({ motDePasse, secret, maintenant = Date.now } = {}) {
        this.motDePasse = motDePasse || '';
        this.actif = this.motDePasse.length > 0;
        // Sans ADMIN_SECRET, la clé de signature est dérivée du mot de passe :
        // changer le mot de passe déconnecte donc toutes les sessions ouvertes.
        this.cle = empreinte(`titidu-site:${secret || this.motDePasse}`);
        this.maintenant = maintenant;
        this.essais = new Map(); // ip -> { echecs, debut }
    }

    verifierMotDePasse(saisie) {
        if (!this.actif || typeof saisie !== 'string') return false;
        return egalEnTempsConstant(saisie, this.motDePasse);
    }

    signer(contenu) {
        return base64url(crypto.createHmac('sha256', this.cle).update(contenu).digest());
    }

    creerJeton() {
        const expire = this.maintenant() + DUREE_SESSION_MS;
        const contenu = base64url(JSON.stringify({ exp: expire, n: crypto.randomBytes(8).toString('hex') }));
        return { jeton: `${contenu}.${this.signer(contenu)}`, expire };
    }

    verifierJeton(jeton) {
        if (!this.actif || typeof jeton !== 'string') return false;
        const [contenu, signature, reste] = jeton.split('.');
        if (!contenu || !signature || reste !== undefined) return false;
        const attendue = this.signer(contenu);
        if (!egalEnTempsConstant(signature, attendue)) return false;
        try {
            const { exp } = JSON.parse(Buffer.from(contenu.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
            return typeof exp === 'number' && exp > this.maintenant();
        } catch {
            return false;
        }
    }

    // Limite d'essais : renvoie le nombre de secondes à attendre si l'IP est bloquée, sinon 0.
    attenteAvantEssai(ip) {
        const e = this.essais.get(ip);
        if (!e) return 0;
        const ecoule = this.maintenant() - e.debut;
        if (ecoule >= FENETRE_ESSAIS_MS) {
            this.essais.delete(ip);
            return 0;
        }
        return e.echecs >= ESSAIS_MAX ? Math.ceil((FENETRE_ESSAIS_MS - ecoule) / 1000) : 0;
    }

    noterEchec(ip) {
        const e = this.essais.get(ip);
        if (!e || this.maintenant() - e.debut >= FENETRE_ESSAIS_MS) {
            this.essais.set(ip, { echecs: 1, debut: this.maintenant() });
        } else {
            e.echecs += 1;
        }
        // Ménage pour que la table ne grossisse pas indéfiniment.
        if (this.essais.size > 5000) {
            for (const [cle, val] of this.essais) {
                if (this.maintenant() - val.debut >= FENETRE_ESSAIS_MS) this.essais.delete(cle);
            }
        }
    }

    noterSucces(ip) {
        this.essais.delete(ip);
    }

    // Middleware Express : laisse passer seulement avec un jeton valide.
    exigerAdmin() {
        return (req, res, next) => {
            if (!this.actif) {
                return res.status(503).json({ error: "L'admin est désactivé : la variable ADMIN_PASSWORD n'est pas réglée sur le serveur." });
            }
            const entete = req.get('authorization') || '';
            const jeton = entete.startsWith('Bearer ') ? entete.slice(7).trim() : '';
            if (!this.verifierJeton(jeton)) {
                return res.status(401).json({ error: 'Session expirée ou invalide, reconnecte-toi.' });
            }
            next();
        };
    }
}

module.exports = { Auth, ESSAIS_MAX, FENETRE_ESSAIS_MS, DUREE_SESSION_MS, egalEnTempsConstant };
