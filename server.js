const { creerApp } = require('./src/app');
const { creerPool, migrer } = require('./src/db');

const PORT = process.env.PORT || 3000;

if (!process.env.ADMIN_PASSWORD) {
    console.warn("⚠️  ADMIN_PASSWORD n'est pas réglé : la page admin est désactivée (le reste du site fonctionne).");
}

const pool = creerPool();
const app = creerApp({ pool });

migrer(pool)
    .then(() => {
        app.listen(PORT, () => {
            console.log(`Serveur démarré sur le port ${PORT}`);
        });
    })
    .catch((err) => {
        console.error('Erreur de connexion à la base de données :', err);
        process.exit(1);
    });
