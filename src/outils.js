// Petites fonctions utiles partagées par le serveur.

// Transforme un nombre écrit "à la TikTok" en vrai nombre.
// "1914" -> 1914, "1 914" -> 1914, "1.914" -> 1914, "1,9K" -> 1900, "2M" -> 2000000.
// Renvoie null si ce n'est pas un nombre (ex : "GAMING").
function lireNombre(valeur) {
    if (valeur === null || valeur === undefined) return null;
    let s = String(valeur).trim().toLowerCase().replace(/[\s  ]/g, '');
    if (s === '') return null;

    // Séparateurs de milliers : 1.914 / 1,914 / 12.345.678
    if (/^\d{1,3}([.,]\d{3})+$/.test(s)) return Number(s.replace(/[.,]/g, ''));

    const m = s.match(/^(\d+(?:[.,]\d+)?)([km])?$/);
    if (!m) return null;
    const base = Number(m[1].replace(',', '.'));
    const mult = m[2] === 'k' ? 1000 : m[2] === 'm' ? 1000000 : 1;
    return Math.round(base * mult);
}

// Vérifie un texte reçu d'un formulaire : renvoie le texte nettoyé,
// ou lève une erreur lisible si c'est trop long / obligatoire et vide.
function texte(valeur, { nom, max = 200, obligatoire = false } = {}) {
    const s = valeur === undefined || valeur === null ? '' : String(valeur).trim();
    if (obligatoire && s === '') throw new ErreurValidation(`Le champ « ${nom} » est obligatoire.`);
    if (s.length > max) throw new ErreurValidation(`Le champ « ${nom} » est trop long (${max} caractères maximum).`);
    return s;
}

function entier(valeur, { nom, min = -Infinity, max = Infinity, defaut } = {}) {
    if ((valeur === undefined || valeur === null || valeur === '') && defaut !== undefined) return defaut;
    const n = Number(valeur);
    if (!Number.isInteger(n) || n < min || n > max) {
        throw new ErreurValidation(`Le champ « ${nom} » doit être un nombre entier entre ${min} et ${max}.`);
    }
    return n;
}

class ErreurValidation extends Error {}

// Extrait l'identifiant d'une vidéo YouTube depuis un lien (ou l'ID seul).
// Gère : youtube.com/watch?v=, youtu.be/, youtube.com/shorts/, /embed/, /live/, m.youtube.com, music.youtube.com.
function idYoutube(lien) {
    if (!lien) return null;
    const s = String(lien).trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;

    let url;
    try {
        url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    } catch {
        return null;
    }
    const hote = url.hostname.replace(/^(www|m|music)\./, '');
    let id = null;
    if (hote === 'youtu.be') {
        id = url.pathname.split('/')[1];
    } else if (hote === 'youtube.com' || hote === 'youtube-nocookie.com') {
        if (url.pathname === '/watch') id = url.searchParams.get('v');
        else {
            const m = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/?#]+)/);
            if (m) id = m[1];
        }
    }
    return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

// Fusion profonde : les valeurs enregistrées remplacent celles par défaut,
// mais un réglage ajouté plus tard dans le code garde sa valeur par défaut.
function fusionner(defaut, enregistre) {
    if (Array.isArray(defaut)) return Array.isArray(enregistre) ? enregistre : defaut;
    if (defaut && typeof defaut === 'object') {
        const resultat = { ...defaut };
        if (enregistre && typeof enregistre === 'object' && !Array.isArray(enregistre)) {
            for (const cle of Object.keys(enregistre)) {
                resultat[cle] = cle in defaut ? fusionner(defaut[cle], enregistre[cle]) : enregistre[cle];
            }
        }
        return resultat;
    }
    return enregistre === undefined ? defaut : enregistre;
}

module.exports = { lireNombre, texte, entier, idYoutube, fusionner, ErreurValidation };
