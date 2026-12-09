// Console d'administration du site.
(function () {
    const CLE_JETON = 'titidu-admin-jeton';
    const FUSEAU = 'Europe/Paris';
    const $ = (id) => document.getElementById(id);
    const nf = new Intl.NumberFormat('fr-FR');

    // ---------- Petits outils ----------
    function el(balise, attributs, ...enfants) {
        const e = document.createElement(balise);
        for (const [cle, val] of Object.entries(attributs || {})) {
            if (val === null || val === undefined || val === false) continue;
            if (cle === 'class') e.className = val;
            else if (cle === 'text') e.textContent = val;
            else if (cle.startsWith('on')) e.addEventListener(cle.slice(2), val);
            else e.setAttribute(cle, val);
        }
        for (const enfant of enfants) {
            if (enfant === null || enfant === undefined) continue;
            e.append(enfant instanceof Node ? enfant : document.createTextNode(String(enfant)));
        }
        return e;
    }

    let minuteurToast;
    function toast(message, ok = true) {
        const t = $('toast');
        t.textContent = message;
        t.className = `toast visible ${ok ? 'ok' : 'ko'}`;
        clearTimeout(minuteurToast);
        minuteurToast = setTimeout(() => { t.className = 'toast'; }, 3200);
    }

    class ErreurApi extends Error {
        constructor(message, statut) { super(message); this.statut = statut; }
    }

    async function api(methode, url, corps) {
        const options = { method: methode, headers: { Accept: 'application/json' } };
        const jeton = sessionStorage.getItem(CLE_JETON);
        if (jeton) options.headers.Authorization = `Bearer ${jeton}`;
        if (corps !== undefined) {
            options.headers['Content-Type'] = 'application/json';
            options.body = JSON.stringify(corps);
        }
        let res;
        try {
            res = await fetch(url, options);
        } catch (err) {
            throw new ErreurApi('Erreur réseau, vérifie ta connexion.', 0);
        }
        let donnees = null;
        try { donnees = await res.json(); } catch { /* réponse vide */ }
        if (res.status === 401 && url !== '/api/login') {
            deconnecter('Session expirée, reconnecte-toi.');
            throw new ErreurApi('Session expirée.', 401);
        }
        if (!res.ok) throw new ErreurApi((donnees && donnees.error) || `Erreur ${res.status}`, res.status);
        return donnees;
    }

    // Envoie un formulaire en désactivant son bouton pendant l'envoi.
    async function envoyer(bouton, action, messageOk) {
        bouton.disabled = true;
        try {
            await action();
            if (messageOk) toast(messageOk);
            return true;
        } catch (err) {
            if (err.statut !== 401) toast(err.message, false);
            return false;
        } finally {
            bouton.disabled = false;
        }
    }

    function dateCourte(iso) {
        return new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: FUSEAU });
    }
    function dateHeure(iso) {
        const d = new Date(iso);
        return `${d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: FUSEAU })} à ${d
            .toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: FUSEAU }).replace(':', 'h')}`;
    }
    // Date ISO -> valeur pour <input type="datetime-local"> (heure locale du navigateur).
    function versChampLocal(iso) {
        const d = new Date(iso);
        const p = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
    }

    // ---------- Connexion ----------
    function afficherConsole() {
        $('login-screen').hidden = true;
        $('admin-content').hidden = false;
        chargerTout();
    }

    function deconnecter(message) {
        sessionStorage.removeItem(CLE_JETON);
        $('admin-content').hidden = true;
        $('login-screen').hidden = false;
        $('login-erreur').textContent = message || '';
        $('password').value = '';
    }

    $('login-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const bouton = $('btn-login');
        bouton.disabled = true;
        bouton.textContent = 'Vérification...';
        $('login-erreur').textContent = '';
        try {
            const r = await api('POST', '/api/login', { password: $('password').value });
            sessionStorage.setItem(CLE_JETON, r.token);
            $('password').value = '';
            afficherConsole();
        } catch (err) {
            $('login-erreur').textContent = err.statut === 401 ? 'Mot de passe incorrect ❌' : err.message;
        } finally {
            bouton.disabled = false;
            bouton.textContent = 'Connexion';
        }
    });

    $('btn-logout').addEventListener('click', () => deconnecter());

    async function demarrer() {
        try {
            const etat = await api('GET', '/api/admin/etat');
            if (!etat.actif) {
                $('login-desactive').hidden = false;
                $('login-form').hidden = true;
                return;
            }
        } catch { /* on tente quand même */ }
        if (sessionStorage.getItem(CLE_JETON)) {
            try {
                await api('GET', '/api/admin/verifier');
                afficherConsole();
            } catch { /* jeton expiré : l'écran de connexion reste affiché */ }
        }
    }

    // ---------- Onglets ----------
    const boutonsOnglets = document.querySelectorAll('.onglets button');
    boutonsOnglets.forEach((b) => b.addEventListener('click', () => {
        boutonsOnglets.forEach((x) => {
            x.classList.toggle('actif', x === b);
            x.setAttribute('aria-selected', x === b ? 'true' : 'false');
        });
        document.querySelectorAll('.panneau').forEach((p) => { p.hidden = p.id !== `panneau-${b.dataset.onglet}`; });
        if (b.dataset.onglet === 'stats') dessinerGraphiques(); // la largeur a pu changer
    }));

    function chargerTout() {
        chargerStats();
        chargerHistorique();
        chargerLegendes();
        chargerAutoLegendes();
        chargerLives();
        chargerClips();
        chargerOverlay();
        chargerKit();
    }

    // ---------- Stats + courbe ----------
    async function chargerStats() {
        try {
            const s = await api('GET', '/api/stats');
            $('followers').value = s.followers || '';
            $('likes').value = s.likes || '';
            $('domaine').value = s.domaine || '';
        } catch (err) {
            toast('Impossible de charger les statistiques.', false);
        }
    }

    $('form-stats').addEventListener('submit', async (e) => {
        e.preventDefault();
        const ok = await envoyer(e.submitter || e.target.querySelector('button'), () => api('POST', '/api/stats', {
            followers: $('followers').value,
            likes: $('likes').value,
            domaine: $('domaine').value,
        }), 'Statistiques mises à jour ✅');
        if (ok) chargerHistorique();
    });

    let historique = [];
    async function chargerHistorique() {
        try {
            historique = await api('GET', '/api/stats/historique');
        } catch {
            historique = [];
        }
        dessinerGraphiques();
        const tbody = $('table-historique').querySelector('tbody');
        tbody.replaceChildren(...historique.slice().reverse().map((h) => el('tr', {},
            el('td', { text: dateCourte(h.cree_le) }),
            el('td', { text: h.abonnes === null ? '—' : nf.format(h.abonnes) }),
            el('td', { text: h.jaime === null ? '—' : nf.format(h.jaime) }))));
    }

    function dessinerGraphiques() {
        // Deux petits graphiques séparés (abonnés et j'aime n'ont pas la même échelle).
        graphiqueLigne($('graph-abonnes'), historique, 'abonnes', { titre: 'Abonnés', couleur: '#0aa6b8' });
        graphiqueLigne($('graph-jaime'), historique, 'jaime', { titre: "J'aime", couleur: '#fe2c55' });
    }

    function bornesPropres(min, max) {
        if (min === max) { min -= 1; max += 1; }
        const brut = (max - min) / 4;
        const puissance = 10 ** Math.floor(Math.log10(brut));
        const pas = [1, 2, 2.5, 5, 10].map((m) => m * puissance).find((p) => p >= brut) || brut;
        return { bas: Math.floor(min / pas) * pas, haut: Math.ceil(max / pas) * pas, pas };
    }
    function formatAxe(n) {
        if (Math.abs(n) >= 10000) return `${nf.format(Math.round(n / 100) / 10)}K`;
        return nf.format(n);
    }

    function graphiqueLigne(conteneur, donnees, champ, { titre, couleur }) {
        const points = donnees
            .filter((d) => d[champ] !== null && d[champ] !== undefined)
            .map((d) => ({ t: new Date(d.cree_le).getTime(), v: Number(d[champ]), iso: d.cree_le }));
        const NS = 'http://www.w3.org/2000/svg';
        const s = (balise, attrs) => {
            const n = document.createElementNS(NS, balise);
            for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
            return n;
        };

        const dernier = points[points.length - 1];
        let evolution = '';
        if (points.length >= 2) {
            const diff = dernier.v - points[0].v;
            evolution = `${diff >= 0 ? '+' : ''}${nf.format(diff)} depuis le ${dateCourte(points[0].iso)}`;
        }
        const entete = el('div', { class: 'titre-graph' }, el('b', { text: titre }), el('span', { text: evolution }));

        if (points.length < 2) {
            conteneur.replaceChildren(entete, el('div', {
                class: 'vide-admin',
                text: points.length === 1
                    ? `${nf.format(dernier.v)} pour l'instant — la courbe apparaîtra à la prochaine mise à jour.`
                    : 'Pas encore de données chiffrées.',
            }));
            return;
        }

        const L = Math.max(280, conteneur.clientWidth || 600);
        const H = 220;
        const m = { haut: 14, droite: 64, bas: 26, gauche: 46 };
        const tMin = points[0].t;
        const tMax = dernier.t;
        const valeurs = points.map((p) => p.v);
        const { bas, haut, pas } = bornesPropres(Math.min(...valeurs), Math.max(...valeurs));
        const x = (t) => m.gauche + (tMax === tMin ? 0.5 : (t - tMin) / (tMax - tMin)) * (L - m.gauche - m.droite);
        const y = (v) => m.haut + (1 - (v - bas) / (haut - bas)) * (H - m.haut - m.bas);

        const svg = s('svg', { viewBox: `0 0 ${L} ${H}`, role: 'img', 'aria-label': `Évolution des ${titre.toLowerCase()}` });

        // Grille horizontale discrète + graduations
        for (let v = bas; v <= haut + pas / 2; v += pas) {
            svg.append(s('line', { x1: m.gauche, x2: L - m.droite, y1: y(v), y2: y(v), stroke: '#26262a', 'stroke-width': 1 }));
            const txt = s('text', { x: m.gauche - 8, y: y(v) + 4, 'text-anchor': 'end', fill: '#8e8e93', 'font-size': 11 });
            txt.textContent = formatAxe(v);
            svg.append(txt);
        }
        // Dates : début et fin
        [[points[0], 'start'], [dernier, 'end']].forEach(([p, ancre]) => {
            const txt = s('text', { x: x(p.t), y: H - 6, 'text-anchor': ancre, fill: '#8e8e93', 'font-size': 11 });
            txt.textContent = dateCourte(p.iso);
            svg.append(txt);
        });

        // Aire (voile léger) + ligne
        const chemin = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
        svg.append(s('path', {
            d: `${chemin} L${x(dernier.t).toFixed(1)},${y(bas)} L${x(tMin).toFixed(1)},${y(bas)} Z`,
            fill: couleur, 'fill-opacity': 0.1, stroke: 'none',
        }));
        svg.append(s('path', { d: chemin, fill: 'none', stroke: couleur, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));

        // Point final + valeur
        svg.append(s('circle', { cx: x(dernier.t), cy: y(dernier.v), r: 4, fill: couleur, stroke: '#121214', 'stroke-width': 2 }));
        const etiquette = s('text', { x: x(dernier.t) + 9, y: y(dernier.v) + 4, fill: '#ffffff', 'font-size': 12, 'font-weight': 700 });
        etiquette.textContent = nf.format(dernier.v);
        svg.append(etiquette);

        // Survol : ligne verticale + point + bulle
        const repere = s('line', { y1: m.haut, y2: H - m.bas, stroke: '#5a5a60', 'stroke-width': 1, opacity: 0 });
        const pointSurvol = s('circle', { r: 5, fill: couleur, stroke: '#121214', 'stroke-width': 2, opacity: 0 });
        const zone = s('rect', { x: m.gauche, y: 0, width: L - m.gauche - m.droite + 12, height: H, fill: 'transparent' });
        svg.append(repere, pointSurvol, zone);

        const bulle = el('div', { class: 'bulle' });
        function survol(evt) {
            const rect = svg.getBoundingClientRect();
            const xs = ((evt.clientX - rect.left) / rect.width) * L;
            let proche = points[0];
            for (const p of points) if (Math.abs(x(p.t) - xs) < Math.abs(x(proche.t) - xs)) proche = p;
            const px = x(proche.t);
            const py = y(proche.v);
            repere.setAttribute('x1', px); repere.setAttribute('x2', px); repere.setAttribute('opacity', 1);
            pointSurvol.setAttribute('cx', px); pointSurvol.setAttribute('cy', py); pointSurvol.setAttribute('opacity', 1);
            bulle.replaceChildren(el('b', { text: `${nf.format(proche.v)} ${titre.toLowerCase()}` }), el('span', { class: 'date', text: dateCourte(proche.iso) }));
            const echelle = rect.width / L;
            bulle.style.left = `${px * echelle}px`;
            bulle.style.top = `${py * echelle + 30}px`;
            bulle.style.opacity = 1;
        }
        function sortie() {
            repere.setAttribute('opacity', 0);
            pointSurvol.setAttribute('opacity', 0);
            bulle.style.opacity = 0;
        }
        zone.addEventListener('pointermove', survol);
        zone.addEventListener('pointerdown', survol);
        zone.addEventListener('pointerleave', sortie);

        conteneur.replaceChildren(entete, svg, bulle);
    }

    let minuteurRedim;
    window.addEventListener('resize', () => {
        clearTimeout(minuteurRedim);
        minuteurRedim = setTimeout(dessinerGraphiques, 150);
    });

    // ---------- Listes avec ordre (légendes, clips) ----------
    function boutonsOrdre(liste, index, urlOrdre, recharger) {
        const deplacer = async (dir) => {
            const ids = liste.map((x) => x.id);
            const j = index + dir;
            if (j < 0 || j >= ids.length) return;
            [ids[index], ids[j]] = [ids[j], ids[index]];
            try {
                await api('POST', urlOrdre, { ids });
                recharger();
            } catch (err) {
                if (err.statut !== 401) toast(err.message, false);
            }
        };
        return [
            el('button', { type: 'button', class: 'secondaire', title: 'Monter', text: '▲', disabled: index === 0 ? 'disabled' : null, onclick: () => deplacer(-1) }),
            el('button', { type: 'button', class: 'secondaire', title: 'Descendre', text: '▼', disabled: index === liste.length - 1 ? 'disabled' : null, onclick: () => deplacer(1) }),
        ];
    }

    function boutonSupprimer(question, url, recharger) {
        return el('button', {
            type: 'button',
            class: 'danger',
            text: 'Supprimer',
            onclick: async () => {
                if (!confirm(question)) return;
                try {
                    await api('DELETE', url);
                    toast('Supprimé 🗑️');
                    recharger();
                } catch (err) {
                    if (err.statut !== 401) toast(err.message, false);
                }
            },
        });
    }

    // Formulaire réutilisable en mode "ajout" ou "modification".
    function gererFormulaire({ form, champId, titre, bouton, annuler, texteAjout, texteModif, titreAjout, titreModif, lire, envoyerAjout, envoyerModif, apres }) {
        function reinitialiser() {
            form.reset();
            champId.value = '';
            titre.textContent = titreAjout;
            bouton.textContent = texteAjout;
            annuler.hidden = true;
        }
        annuler.addEventListener('click', reinitialiser);
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const id = champId.value;
            const donnees = lire();
            const ok = await envoyer(bouton, () => (id ? envoyerModif(id, donnees) : envoyerAjout(donnees)), id ? 'Modifié ✅' : 'Ajouté ✅');
            if (ok) { reinitialiser(); apres(); }
        });
        return {
            modifier(id) {
                champId.value = id;
                titre.textContent = titreModif;
                bouton.textContent = texteModif;
                annuler.hidden = false;
                form.scrollIntoView({ behavior: 'smooth', block: 'center' });
            },
        };
    }

    // ---------- Légendes ----------
    const formLegende = gererFormulaire({
        form: $('form-legende'), champId: $('legende-id'), titre: $('titre-form-legende'),
        bouton: $('btn-legende'), annuler: $('btn-legende-annuler'),
        texteAjout: 'Ajouter', texteModif: 'Enregistrer', titreAjout: 'Ajouter une légende', titreModif: 'Modifier une légende',
        lire: () => ({
            pseudo: $('legende-pseudo').value,
            cadeau: $('legende-cadeau').value,
            message: $('legende-message').value,
            date_don: $('legende-date').value,
        }),
        envoyerAjout: (d) => api('POST', '/api/legendes', d),
        envoyerModif: (id, d) => api('PUT', `/api/legendes/${id}`, d),
        apres: () => chargerLegendes(),
    });

    async function chargerLegendes() {
        const conteneur = $('liste-legendes');
        let legendes;
        try { legendes = await api('GET', '/api/legendes'); } catch { return; }
        if (legendes.length === 0) {
            conteneur.replaceChildren(el('div', { class: 'vide-admin', text: 'Aucune légende pour l’instant.' }));
            return;
        }
        conteneur.replaceChildren(...legendes.map((l, i) => {
            const details = [
                l.cadeau,
                Number.isInteger(l.total_diamants) && l.total_diamants > 0 ? `💎 ${nf.format(l.total_diamants)}` : null,
                l.tiktok_id ? `@${l.tiktok_id}` : null,
                l.message,
            ].filter(Boolean).join(' · ') || '—';
            const question = l.source === 'auto'
                ? `Supprimer ${l.pseudo} du mur ? (S'il refait un gros cadeau en live, il reviendra tout seul.)`
                : `Supprimer ${l.pseudo} du mur ?`;
            return el('div', { class: 'element' },
                el('div', { class: 'infos' },
                    el('div', { class: 'principal' },
                        `${i + 1}. ${l.pseudo}`,
                        l.source === 'auto' ? el('span', { class: 'badge-auto', title: 'Ajouté automatiquement pendant un live', text: 'auto' }) : null),
                    el('div', { class: 'secondaire-txt', text: details })),
                el('div', { class: 'outils' },
                    ...boutonsOrdre(legendes, i, '/api/legendes/ordre', chargerLegendes),
                    el('button', {
                        type: 'button', class: 'secondaire', text: 'Modifier',
                        onclick: () => {
                            $('legende-pseudo').value = l.pseudo;
                            $('legende-cadeau').value = l.cadeau || '';
                            $('legende-message').value = l.message || '';
                            $('legende-date').value = l.date_don || '';
                            formLegende.modifier(l.id);
                        },
                    }),
                    boutonSupprimer(question, `/api/legendes/${l.id}`, chargerLegendes)));
        }));
    }

    // ---------- Ajout automatique au mur (liaison avec les alertes cadeaux) ----------
    function afficherEtatAuto({ actif, secretConfigure }) {
        $('legendes-auto').checked = !!actif;
        const etat = $('legendes-auto-etat');
        if (!secretConfigure) {
            etat.textContent = 'Pas encore relié : ajoute la variable LIAISON_SECRET sur Render (voir le README), puis le même secret dans les alertes cadeaux.';
            etat.className = 'etat-auto alerte';
        } else if (actif) {
            etat.textContent = 'Activé : les gros cadeaux reçus en live ajoutent le donateur sur le mur tout seul (une carte par personne, son total de diamants s’additionne).';
            etat.className = 'etat-auto';
        } else {
            etat.textContent = 'Désactivé : les alertes cadeaux ne touchent plus au mur.';
            etat.className = 'etat-auto';
        }
    }

    async function chargerAutoLegendes() {
        try { afficherEtatAuto(await api('GET', '/api/reglages/legendes-auto')); } catch { /* jeton expiré : géré ailleurs */ }
    }

    $('legendes-auto').addEventListener('change', async (e) => {
        const caseAuto = e.target;
        const voulu = caseAuto.checked;
        caseAuto.disabled = true;
        try {
            afficherEtatAuto(await api('PUT', '/api/reglages/legendes-auto', { actif: voulu }));
            toast(voulu ? 'Ajout automatique activé ⚡' : 'Ajout automatique désactivé');
        } catch (err) {
            caseAuto.checked = !voulu;
            if (err.statut !== 401) toast(err.message, false);
        } finally {
            caseAuto.disabled = false;
        }
    });

    // ---------- Planning ----------
    const formLive = gererFormulaire({
        form: $('form-live'), champId: $('live-id'), titre: $('titre-form-live'),
        bouton: $('btn-live'), annuler: $('btn-live-annuler'),
        texteAjout: 'Ajouter au planning', texteModif: 'Enregistrer', titreAjout: 'Programmer un live', titreModif: 'Modifier un live',
        lire: () => ({
            titre: $('live-titre').value,
            // La valeur du champ est en heure locale du navigateur : on la convertit en date universelle.
            debut: $('live-debut').value ? new Date($('live-debut').value).toISOString() : '',
            plateforme: $('live-plateforme').value,
        }),
        envoyerAjout: (d) => api('POST', '/api/lives', d),
        envoyerModif: (id, d) => api('PUT', `/api/lives/${id}`, d),
        apres: () => chargerLives(),
    });

    async function chargerLives() {
        const conteneur = $('liste-lives');
        let lives;
        try { lives = await api('GET', '/api/lives'); } catch { return; }
        if (lives.length === 0) {
            conteneur.replaceChildren(el('div', { class: 'vide-admin', text: 'Aucun live programmé.' }));
            return;
        }
        conteneur.replaceChildren(...lives.map((l) => el('div', { class: 'element' },
            el('div', { class: 'infos' },
                el('div', { class: 'principal', text: l.titre }),
                el('div', { class: 'secondaire-txt', text: `${dateHeure(l.debut)} · ${l.plateforme}` })),
            el('div', { class: 'outils' },
                el('button', {
                    type: 'button', class: 'secondaire', text: 'Modifier',
                    onclick: () => {
                        $('live-titre').value = l.titre;
                        $('live-debut').value = versChampLocal(l.debut);
                        $('live-plateforme').value = l.plateforme;
                        formLive.modifier(l.id);
                    },
                }),
                boutonSupprimer(`Supprimer le live « ${l.titre} » ?`, `/api/lives/${l.id}`, chargerLives)))));
    }

    // ---------- Clips ----------
    const formClip = gererFormulaire({
        form: $('form-clip'), champId: $('clip-id'), titre: $('titre-form-clip'),
        bouton: $('btn-clip'), annuler: $('btn-clip-annuler'),
        texteAjout: 'Ajouter', texteModif: 'Enregistrer', titreAjout: 'Ajouter un clip', titreModif: 'Modifier un clip',
        lire: () => ({ titre: $('clip-titre').value, lien: $('clip-lien').value }),
        envoyerAjout: (d) => api('POST', '/api/clips', d),
        envoyerModif: (id, d) => api('PUT', `/api/clips/${id}`, d),
        apres: () => chargerClips(),
    });

    async function chargerClips() {
        const conteneur = $('liste-clips');
        let clips;
        try { clips = await api('GET', '/api/clips'); } catch { return; }
        if (clips.length === 0) {
            conteneur.replaceChildren(el('div', { class: 'vide-admin', text: 'Aucun clip pour l’instant.' }));
            return;
        }
        conteneur.replaceChildren(...clips.map((c, i) => el('div', { class: 'element' },
            el('img', { class: 'vignette', src: `https://i.ytimg.com/vi/${encodeURIComponent(c.video_id)}/mqdefault.jpg`, alt: '' }),
            el('div', { class: 'infos' },
                el('div', { class: 'principal', text: c.titre }),
                el('div', { class: 'secondaire-txt', text: `youtu.be/${c.video_id}` })),
            el('div', { class: 'outils' },
                ...boutonsOrdre(clips, i, '/api/clips/ordre', chargerClips),
                el('button', {
                    type: 'button', class: 'secondaire', text: 'Modifier',
                    onclick: () => {
                        $('clip-titre').value = c.titre;
                        $('clip-lien').value = `https://youtu.be/${c.video_id}`;
                        formClip.modifier(c.id);
                    },
                }),
                boutonSupprimer(`Supprimer le clip « ${c.titre} » ?`, `/api/clips/${c.id}`, chargerClips)))));
    }

    // ---------- Overlays ----------
    let reglageOverlay = null;

    function afficherUrls() {
        const base = location.origin;
        const urls = [
            ['Objectif abonnés', `${base}/overlay/objectif`],
            ['Objectif (en haut)', `${base}/overlay/objectif?position=haut`],
            ['Écran début', `${base}/overlay/ecran?type=debut`],
            ['Écran pause', `${base}/overlay/ecran?type=pause`],
            ['Écran fin', `${base}/overlay/ecran?type=fin`],
        ];
        $('urls-overlay').replaceChildren(...urls.map(([nom, url]) => {
            const champ = el('input', { type: 'text', value: url, readonly: 'readonly' });
            return el('div', { class: 'url-ligne' },
                el('span', { class: 'nom', text: nom }),
                champ,
                el('button', {
                    type: 'button', class: 'secondaire', text: 'Copier',
                    onclick: async () => {
                        try { await navigator.clipboard.writeText(url); } catch { champ.select(); document.execCommand('copy'); }
                        toast('Adresse copiée 📋');
                    },
                }),
                el('a', { class: 'lien-discret', href: url, target: '_blank', text: 'voir ↗' }));
        }));
    }

    function afficherEtatCompte() {
        const fin = reglageOverlay && reglageOverlay.ecrans.debut.finCompteARebours;
        const reste = fin ? new Date(fin).getTime() - Date.now() : 0;
        $('etat-compte').textContent = reste > 0
            ? `⏱️ Compte à rebours en cours : fin à ${new Date(fin).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: FUSEAU })}.`
            : 'Aucun compte à rebours en cours : l’écran affiche « Ça commence très vite… ».';
    }
    setInterval(afficherEtatCompte, 15000);

    async function chargerOverlay() {
        afficherUrls();
        try { reglageOverlay = await api('GET', '/api/reglages/overlay'); } catch { return; }
        const o = reglageOverlay;
        $('ov-obj-titre').value = o.objectif.titre;
        $('ov-obj-cible').value = o.objectif.cible;
        $('ov-obj-message').value = o.objectif.messageAtteint;
        $('ov-debut-titre').value = o.ecrans.debut.titre;
        $('ov-debut-sous').value = o.ecrans.debut.sousTitre;
        $('ov-pause-titre').value = o.ecrans.pause.titre;
        $('ov-pause-sous').value = o.ecrans.pause.sousTitre;
        $('ov-fin-titre').value = o.ecrans.fin.titre;
        $('ov-fin-sous').value = o.ecrans.fin.sousTitre;
        afficherEtatCompte();
    }

    function lireOverlay(finCompteARebours) {
        return {
            objectif: { titre: $('ov-obj-titre').value, cible: $('ov-obj-cible').value, messageAtteint: $('ov-obj-message').value },
            ecrans: {
                debut: { titre: $('ov-debut-titre').value, sousTitre: $('ov-debut-sous').value, finCompteARebours },
                pause: { titre: $('ov-pause-titre').value, sousTitre: $('ov-pause-sous').value },
                fin: { titre: $('ov-fin-titre').value, sousTitre: $('ov-fin-sous').value },
            },
        };
    }

    async function enregistrerOverlay(bouton, finCompteARebours, message) {
        return envoyer(bouton, async () => {
            const r = await api('PUT', '/api/reglages/overlay', lireOverlay(finCompteARebours));
            reglageOverlay = r.reglage;
            afficherEtatCompte();
        }, message);
    }

    $('form-overlay').addEventListener('submit', (e) => {
        e.preventDefault();
        const finActuelle = reglageOverlay ? reglageOverlay.ecrans.debut.finCompteARebours : null;
        enregistrerOverlay(e.submitter || e.target.querySelector('button[type=submit]'), finActuelle, 'Overlays enregistrés ✅');
    });
    $('btn-lancer-compte').addEventListener('click', (e) => {
        const minutes = Math.min(180, Math.max(1, Number($('ov-minutes').value) || 5));
        const fin = new Date(Date.now() + minutes * 60000).toISOString();
        enregistrerOverlay(e.currentTarget, fin, `Compte à rebours lancé : ${minutes} min ⏱️`);
    });
    $('btn-stop-compte').addEventListener('click', (e) => {
        enregistrerOverlay(e.currentTarget, null, 'Compte à rebours arrêté');
    });

    // ---------- Kit média ----------
    function ligneOffre(offre = { titre: '', description: '' }) {
        const bloc = el('div', { class: 'offre-admin' },
            el('div', { class: 'entete-offre' },
                el('span', { text: 'Offre' }),
                el('button', { type: 'button', class: 'danger petit', text: 'Retirer', onclick: () => { bloc.remove(); majBoutonOffre(); } })),
            el('div', { class: 'form-group' },
                el('label', { text: 'Titre' }),
                el('input', { type: 'text', maxlength: 60, class: 'offre-titre', value: offre.titre })),
            el('div', { class: 'form-group', style: 'margin-bottom:0' },
                el('label', { text: 'Description' }),
                el('textarea', { maxlength: 300, rows: 2, class: 'offre-description' }, offre.description)));
        return bloc;
    }
    function majBoutonOffre() {
        $('btn-ajout-offre').hidden = $('kit-offres').children.length >= 8;
    }
    $('btn-ajout-offre').addEventListener('click', () => {
        $('kit-offres').append(ligneOffre());
        majBoutonOffre();
    });

    async function chargerKit() {
        let kit;
        try { kit = await api('GET', '/api/kitmedia'); } catch { return; }
        $('kit-accroche').value = kit.accroche || '';
        $('kit-contenu').value = kit.contenu || '';
        $('kit-audience').value = kit.audience || '';
        $('kit-tarifs').value = kit.tarifs || '';
        $('kit-offres').replaceChildren(...(kit.offres || []).map(ligneOffre));
        majBoutonOffre();
    }

    $('form-kit').addEventListener('submit', (e) => {
        e.preventDefault();
        const offres = [...$('kit-offres').querySelectorAll('.offre-admin')].map((b) => ({
            titre: b.querySelector('.offre-titre').value,
            description: b.querySelector('.offre-description').value,
        }));
        envoyer(e.submitter || e.target.querySelector('button[type=submit]'), () => api('PUT', '/api/reglages/kitmedia', {
            accroche: $('kit-accroche').value,
            contenu: $('kit-contenu').value,
            audience: $('kit-audience').value,
            tarifs: $('kit-tarifs').value,
            offres,
        }), 'Kit média enregistré ✅');
    });

    demarrer();
})();
