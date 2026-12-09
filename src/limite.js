// Limite de débit simple, en mémoire, par clé (ex : adresse IP).
// Fenêtre fixe : au plus `max` actions par `fenetreMs`.
class LimiteDebit {
    constructor({ max, fenetreMs, maintenant = Date.now }) {
        this.max = max;
        this.fenetreMs = fenetreMs;
        this.maintenant = maintenant;
        this.compteurs = new Map(); // cle -> { n, debut }
    }

    // Secondes à attendre si la clé a dépassé la limite, sinon 0 (sans rien compter).
    attente(cle) {
        const c = this.compteurs.get(cle);
        if (!c) return 0;
        const ecoule = this.maintenant() - c.debut;
        if (ecoule >= this.fenetreMs) {
            this.compteurs.delete(cle);
            return 0;
        }
        return c.n >= this.max ? Math.ceil((this.fenetreMs - ecoule) / 1000) : 0;
    }

    // Compte une action pour la clé.
    noter(cle) {
        const c = this.compteurs.get(cle);
        if (!c || this.maintenant() - c.debut >= this.fenetreMs) {
            this.compteurs.set(cle, { n: 1, debut: this.maintenant() });
        } else {
            c.n += 1;
        }
        // Ménage pour que la table ne grossisse pas indéfiniment.
        if (this.compteurs.size > 5000) {
            for (const [k, v] of this.compteurs) {
                if (this.maintenant() - v.debut >= this.fenetreMs) this.compteurs.delete(k);
            }
        }
    }

    // Compte une action et renvoie l'attente (0 = autorisé).
    essayer(cle) {
        const attente = this.attente(cle);
        if (attente > 0) return attente;
        this.noter(cle);
        return 0;
    }
}

module.exports = { LimiteDebit };
