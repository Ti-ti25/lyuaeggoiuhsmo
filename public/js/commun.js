// Fonctions partagées par les pages publiques.
(function () {
    const FUSEAU = 'Europe/Paris';

    // Crée un élément HTML en toute sécurité (le texte n'est jamais interprété comme du HTML).
    function el(balise, attributs, ...enfants) {
        const e = document.createElement(balise);
        for (const [cle, val] of Object.entries(attributs || {})) {
            if (val === null || val === undefined || val === false) continue;
            if (cle === 'class') e.className = val;
            else if (cle === 'text') e.textContent = val;
            else e.setAttribute(cle, val);
        }
        for (const enfant of enfants) {
            if (enfant === null || enfant === undefined) continue;
            e.append(enfant instanceof Node ? enfant : document.createTextNode(String(enfant)));
        }
        return e;
    }

    async function api(url) {
        const res = await fetch(url, { headers: { Accept: 'application/json' } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
    }

    // "samedi 12 décembre à 20h30"
    function dateLive(iso) {
        const d = new Date(iso);
        const jour = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: FUSEAU });
        const heure = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: FUSEAU }).replace(':', 'h');
        return `${jour} à ${heure}`;
    }

    // Découpe une durée en { j, h, m, s }
    function decomposer(ms) {
        const total = Math.max(0, Math.floor(ms / 1000));
        return {
            j: Math.floor(total / 86400),
            h: Math.floor((total % 86400) / 3600),
            m: Math.floor((total % 3600) / 60),
            s: total % 60,
        };
    }

    const LIENS_LIVE = {
        TikTok: 'https://www.tiktok.com/@titidu25050/live',
        YouTube: 'https://www.youtube.com/@titidu-ix7yf/live',
    };

    // Plateformes d'un live : « TikTok et YouTube » = live sur les deux en même temps.
    function plateformesLive(plateforme) {
        if (plateforme === 'TikTok et YouTube') return ['TikTok', 'YouTube'];
        return LIENS_LIVE[plateforme] ? [plateforme] : ['TikTok'];
    }

    // Un live est "en cours" pendant 3 h après son heure de début.
    const DUREE_LIVE_MS = 3 * 60 * 60 * 1000;
    function enCours(live, maintenant = Date.now()) {
        const debut = new Date(live.debut).getTime();
        return maintenant >= debut && maintenant < debut + DUREE_LIVE_MS;
    }

    window.Titi = { el, api, dateLive, decomposer, LIENS_LIVE, plateformesLive, enCours, FUSEAU };
})();
