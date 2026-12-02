# CHECKLIST_REEL.md — Vérification manuelle sur vrai Google Sheet
## مجلس v4.0.0 — 10 étapes de validation sur appareil réel

> **Comment utiliser cette checklist :**
> Ouvrez l'application sur deux appareils (téléphone + ordinateur).
> Cochez chaque étape. Notez le résultat : ✅ OK | ❌ Problème | ⚠️ Partiel
>
> **Prérequis :**
> - `dist.zip` déployé sur Netlify
> - `Code.gs` copié dans Apps Script avec `migrate()` exécutée puis `repairTimeAndDateColumns()`
> - Connexion Internet active sur les deux appareils

---

## Étape 1 — Connexion et pull initial

| Action | Résultat attendu | Votre résultat |
|--------|------------------|----------------|
| Ouvrir l'app sur **ordinateur** | Page de connexion visible | |
| Se connecter (HIMA / 0000) | Tableau de bord مجالسي | |
| Vérifier l'indicateur de sync (puce en haut) | Couleur verte, texte « متزامن » | |
| Ouvrir l'app sur **téléphone** | Même connexion automatique | |
| Vérifier que les mجالس sont identiques sur les deux | Même nombre de مجالس | |

---

## Étape 2 — Modification sur téléphone → visible sur ordinateur

| Action | Résultat attendu | Votre résultat |
|--------|------------------|----------------|
| Sur **téléphone** : ouvrir un مجلس → Jلسات → Pointage | Écran de pointage s'affiche | |
| Marquer un membre « حاضر » | Bouton devient vert | |
| Attendre 30 secondes | — | |
| Sur **ordinateur** : recharger la même page | Le pointage « حاضر » apparaît | |
| Toast « تم تحديث البيانات من جهاز آخر » sur ordinateur | Toast bleu discret | |

---

## Étape 3 — Heure d'arrivée d'un retardataire (Problème 1.2)

| Action | Résultat attendu | Votre résultat |
|--------|------------------|----------------|
| Marquer un membre « متأخر » | Champ « وقت الوصول » s'affiche | |
| Saisir une heure (ex: 19:23) | Champ accepte la saisie | |
| Attendre 1 seconde (sans cliquer ailleurs) | Toast « تم حفظ وقت الوصول » | |
| Recharger la page | L'heure 19:23 est toujours là | |
| Vérifier dans Google Sheets → ورقة الحضور | Colonne « وقت الوصول » = 19:23 (texte, pas Date) | |
| Sur l'autre appareil : vérifier après 30s | Heure 19:23 visible | |

---

## Étape 4 — Heure de séance affichée correctement (Problème 1.3)

| Action | Résultat attendu | Votre résultat |
|--------|------------------|----------------|
| Ouvrir un مجلس → Jلسات | Liste des séances | |
| Vérifier l'heure affichée (ex: séance à 19:00) | Affiche « 19:00 » ou « 7:00 م » | |
| **Jamais** « 1899-12-30 » ni chiffres éclatés | Zéro occurrence de 1899 | |
| Dans les إعدادات : changer format 12/24h | L'heure se met à jour partout | |

---

## Étape 5 — Comptage des séances (Problème 1.4)

| Action | Résultat attendu | Votre résultat |
|--------|------------------|----------------|
| Ouvrir un مجلس → onglet « نظرة عامة » | Tuile « الجلسات المنعقدة » | |
| Compter manuellement les séances passées avec pointage | Nombre = N | |
| Vérifier que la tuile affiche bien N | Pas N+futures ni N+annulées | |
| Ouvrir الإحصائيات → choisir « منذ البداية » | Dénominateur = sessions منعقدة uniquement | |
| Vérifier que les séances annulées / futures n'entrent pas dans le %حضور | % correct | |

---

## Étape 6 — Mode hors-ligne puis retour réseau

| Action | Résultat attendu | Votre résultat |
|--------|------------------|----------------|
| Couper le Wi-Fi sur **téléphone** | Indicateur passe à « دون اتصال » (rouge) | |
| Marquer un membre « غائب » | Toast « تم الحفظ » local | |
| Rétablir le Wi-Fi | Indicateur passe à « جارٍ المزامنة » puis « متزامن » | |
| Vérifier sur **ordinateur** après 30s | Le pointage « غائب » est apparu | |

---

## Étape 7 — Synchronisation au retour d'onglet

| Action | Résultat attendu | Votre résultat |
|--------|------------------|----------------|
| Sur **téléphone** : changer de tab navigateur | — | |
| Pendant ce temps, faire un pointage sur **ordinateur** | Pointage sauvegardé | |
| Revenir sur l'onglet du **téléphone** | Pull automatique déclenché en < 2s | |
| Vérifier que le nouveau pointage apparaît | Données à jour sans rechargement manuel | |

---

## Étape 8 — Sécurité : aucune donnée personnelle dans le JS

| Action | Résultat attendu | Votre résultat |
|--------|------------------|----------------|
| Dans le navigateur, afficher la source (Ctrl+U) | — | |
| Chercher (Ctrl+F) un prénom réel d'un membre | Aucun résultat | |
| Chercher un numéro de téléphone (06, +212) | Aucun résultat | |
| Chercher le mot de passe « 0000 » | Aucun résultat | |

---

## Étape 9 — Icônes visibles partout

| Action | Résultat attendu | Votre résultat |
|--------|------------------|----------------|
| Barre de navigation inférieure (mobile) | 4 icônes SVG visibles + libellés | |
| Bouton ⋮ (menu) | Icône ⋮ visible (3 points), cible ≥ 48px | |
| Bouton central doré « تسجيل الحضور » | Icône visible + libellé | |
| Appuyer sur un bouton et lâcher | Pas de halo/hover collant | |
| Vérifier les écrans à 320px et 430px | Aucun débordement horizontal | |

---

## Étape 10 — Réparation des données Sheets (repairTimeAndDateColumns)

| Action | Résultat attendu | Votre résultat |
|--------|------------------|----------------|
| Dans Apps Script Editor | — | |
| Exécuter `repairTimeAndDateColumns()` | Message de rapport dans les logs | |
| Vérifier ورقة الجلسات : colonne « وقت البداية » | Valeurs texte « 19:00 » (non Date) | |
| Vérifier ورقة الحضور : colonne « وقت الوصول » | Valeurs texte « HH:mm » | |
| Relancer l'app et vérifier les heures affichées | Plus de « 1899-12-30 » | |

---

## Résumé des résultats

| Étape | Statut | Notes |
|-------|--------|-------|
| 1. Connexion et pull | | |
| 2. Sync téléphone → ordinateur | | |
| 3. Heure d'arrivée | | |
| 4. Heure séance (1899 fix) | | |
| 5. Comptage séances | | |
| 6. Mode hors-ligne | | |
| 7. Retour d'onglet | | |
| 8. Sécurité | | |
| 9. Icônes | | |
| 10. repairTimeAndDateColumns | | |

---

## Guide de mise à jour Google Apps Script

**Après chaque nouvelle version de Code.gs :**

1. Ouvrir [script.google.com](https://script.google.com) → votre projet
2. **Coller** le nouveau contenu de `Code.gs` dans l'éditeur
3. **Exécuter** `migrate()` → autorise les permissions si demandé
4. **Exécuter** `repairTimeAndDateColumns()` → corrige les heures en Sheets
5. **Déployer** : Déployer → Gérer les déploiements → Modifier → Nouvelle version → Déployer
6. **Vérifier** que l'URL du déploiement est identique (ne pas changer le `SCRIPT_URL` dans `config.js`)
7. **Tester** avec le bouton « اختبار الاتصال » dans les إعدادات de l'app
