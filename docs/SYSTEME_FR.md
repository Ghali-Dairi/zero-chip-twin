# Bouclier 2.0 et Carte vivante des pièges — SCADA, jumeau numérique, IA

**Auteurs : Ghali DAIRI & Abdelghafour Boutayeb**

Problème : pendant le surfaçage du plan de joint, des copeaux d'aluminium tombent dans les orifices du circuit d'eau de la culasse ; une partie y reste malgré le lavage.
Le produit repose sur **deux solutions complémentaires**, réunies dans un seul système (simulation MuJoCo, ESP32, SCADA, jumeau numérique, IA, visuels Blender) :

| | Solution | Ce qu'elle fait | Où |
|---|---|---|---|
| 1 | **Bouclier 2.0** | Empêche les copeaux d'entrer : un pion d'appui creux remplit le circuit pendant le surfaçage, débit réglé colonne par colonne et établi avant l'arrivée de la fraise. Signature hydraulique de chaque culasse (passage bouché, fuite au pion). | OP20, usinage |
| 2 | **Carte vivante des pièges** | Montre où les copeaux resteraient et d'où ils viennent ; règle le lavage (orientations, impulsions) sur le jumeau ; le comptage au rinçage (tamis filmé, traceurs-témoins) la met à jour, et une culasse n'est libérée qu'à zéro. | OP30 lavage, OP40 comptage |

Chacune couvre la défaillance de l'autre : avec 2 copeaux tombés par pièce, ≈ 174 000 ppm de pièces sales aujourd'hui, ≈ 1 800 avec le Bouclier seul (un joint peut fuir), ≈ 1 000 avec la Carte seule (les copeaux entrent toujours), **≈ 10 avec les deux**, pour +24 s au lavage et 0 s à l'usinage.

```
 ESP32 du montage (firmware/)              SCADA (server/)                                   IHM web (server/public/)
 ┌───────────────────────────┐  MQTT  ┌──────────────────────────────────────────┐  WS/HTTP  ┌────────────────────────────┐
 │ débit · pression 4–20 mA  │ ─────► │ liaison MQTT · qualité GOOD/UNCERTAIN/BAD│ ────────► │ vue d'ensemble (P&ID ISA)  │
 │ turbidité · compteur IR   │        │ historian SQLite (5 Hz → 1 s, 30 j)      │           │ jumeau 3D · jumeau de ligne│
 │ vanne prop. · régul. 50 Hz│ ◄───── │ alarmes ISA-18.2 · audit · rôles         │ ◄──────── │ carte vivante des pièges   │
 │ signature hydraulique     │  cmd   │ jumeau : P(entrée) MuJoCo par orifice     │           │ Bouclier 2.0 · les deux    │
 │ Modbus TCP :502 (automate)│  +ack  │ IA : scanner, optimiseur, simulateur,     │           │ solutions · tendances ·    │
 └───────────────────────────┘        │      assistant vocal, rapports PDF        │           │ alarmes · pièces · audit   │
        ▲ appareil virtuel            │ Blender : regénère pion, scène, rendus    │           │ assistant IA (voix)        │
        └─ même protocole ──────────► └──────────────────────────────────────────┘           └────────────────────────────┘
```

## Démarrer

```sh
./start.sh                 # broker MQTT + SCADA, IHM sur http://127.0.0.1:8095
cd server && npm test      # 13 tests : jumeau, loi de consigne, optimiseur, scanner, alarmes, simulateur de ligne, rapport…
```
Comptes de démonstration (créés au premier démarrage dans `server/data/users.json`) : `operateur/op2026`, `ingenieur/ing2026`, `admin/admin2026`.
Sans ESP32 branché, un **appareil virtuel** parle exactement le protocole du firmware ; dès qu'un ESP32 réel est en ligne, il devient l'équipement actif.
Accès privé sur téléphone : `tailscale serve --bg --https=10000 http://127.0.0.1:8095` (réseau Tailscale uniquement).

## Les vues de l'IHM

- **Vue d'ensemble** : synoptique du Bouclier 2.0, vitesse de sortie par orifice (bleu = protégé), alarmes, dernières pièces.
- **Jumeau 3D** : scène Blender du poste OP20 animée par la télémétrie (fraise, jets, copeaux repoussés).
- **Jumeau de ligne 3D** : toute la ligne dans un simulateur. *Direct* : chaque culasse sortie d'OP20 traverse le lavage guidé et le comptage avec sa vraie décision (libérée, renvoyée au lavage, retenue par sa signature). *Simulation* : n'importe quel réglage des deux solutions sur 100 à 20 000 pièces (Monte-Carlo calé MuJoCo), résultats et relecture 3D accélérée.
- **Carte vivante des pièges** : balayage IA (10 zones, sévérité, orifices d'origine, action de la carte), état vivant mis à jour à chaque pièce.
- **Bouclier 2.0** : optimiseur (débit par colonne, anticipation vérifiée en boucle fermée sur le jumeau dynamique, alésage du pion), coupe cotée, reconstruction Blender, envoi de la recette à l'ESP32.
- **Les deux solutions** : chaque solution seule, les deux ensemble, tous les réglages évalués, application à la ligne.
- **Tendances, Alarmes (ISA-18.2), Pièces & signatures, Équipements ESP32, Rapport IA, Journal d'audit.**

## Assistant IA (voix, graphiques, images, scans, PDF)

Bouton **Assistant IA** et bouton **Expliquer** dans chaque vue : réponses à voix haute en français, dictée (navigateurs compatibles), et sur demande :
explication de la vue avec les chiffres du moment ; balayage de la carte avec rendu Blender des zones ; optimisation du Bouclier ; résultat des deux solutions ensemble ; simulation de la ligne ; 13 graphiques ; images (rendus Blender existants ou relancés, capture 3D) ; **rapport PDF** (Bouclier 2.0, Carte vivante : zones, lavage guidé, comptage ; résultat ; limites).
Moteur : **Claude Opus 5.5** avec appels d'outils si `ANTHROPIC_API_KEY` est défini, sinon moteur local qui appelle les mêmes outils. Aucune action sur la machine sans confirmation d'un ingénieur ; chaque question est tracée dans l'audit.

## D'où viennent les chiffres

| Donnée | Source | Fichier |
|---|---|---|
| Copeaux restés après lavage, par orifice d'origine (la carte) | MuJoCo 4.0.1 dans le volume réel du circuit (voxels 3 mm), 1 000 copeaux alu 5×2×0,6 mm, écoulement potentiel imposé | `simulation/trapmap_ports.py` → `server/data/trapmap_ports.json` |
| P(entrée) d'un copeau selon la vitesse de sortie locale ; répartition du débit entre orifices (0,38× à 2,2× la moyenne) | balayage MuJoCo 0 → 0,6 m/s | `simulation/sweep_bouclier.py` → `server/data/bouclier_sweep.json` |
| Rétention selon le réglage du lavage guidé ; part sortie par le comptage au rinçage | MuJoCo, 1 000 copeaux par réglage | `simulation/scenarios_sim.py` → `server/data/scenarios_sim.json` |
| Entrée avec le Bouclier en fonctionnement (vanne, régulation, anticipation) | jumeau dynamique = même loi que le firmware | `server/src/virtualDevice.js`, `server/src/ai/optimizer.js` |
| Pression au pion | pertes de charge K·ρv²/2 | `server/src/twin/model.js` |

Deux enseignements de la simulation, intégrés au produit : un débit constant ne suffit pas (≈ 200 copeaux sur 1 000 passent : l'orifice le plus éloigné ne reçoit que 0,38× la moyenne), d'où le débit **par colonne** ; des impulsions de lavage symétriques font pire que le lavage actuel (37 % de rétention contre 10 %), d'où l'**aller long / retour court** (0 resté sur 946).

## Contenu

| Dossier | Rôle |
|---|---|
| `docs/INTERFACES.md` | contrat MQTT / Modbus / recette / brochage / repère géométrique (source unique) |
| `docs/MATERIEL.md` | nomenclature banc et version ligne, câblage, alimentation 24 V, sécurité |
| `firmware/` | ESP32 (PlatformIO) : Wi-Fi ou Ethernet (ESP32-POE-ISO), régulation, signature, MQTT, Modbus TCP, mode simulé |
| `server/` | SCADA Node.js + IHM ; `npm test` |
| `blender/` | scène du poste, pion paramétrique (`bouclier_params.json`), ligne complète, rendus à la demande |
| `simulation/` | scripts MuJoCo qui produisent les données du jumeau |
| `video/` | vidéo de défense (5 min) : script, voix off, montage, rendu |
| `deploy/` | Docker Compose (broker TLS + ACL, SCADA), configuration Mosquitto |

## Vidéo de défense

```sh
cd video
node capture_clips.mjs vue ligne carte assistant   # tournage des séquences sur le vrai SCADA (Chrome headless + GPU)
./remake.sh                                         # voix off → rendu image par image → Bouclier2_defense.mp4 (+ sous-titres .srt)
```
Voix : la meilleure voix française installée (`Audrey (Premium)` ou `Thomas (Premium)` si présentes : Réglages Système → Accessibilité → Contenu énoncé → Voix du système → Gérer les voix). **Voix humaine** : déposer un enregistrement par scène dans `video/voix/<scène>.m4a` (noms des scènes dans `scenes.json`) ; le montage se cale sur sa durée. Aperçu interactif : `http://127.0.0.1:8780/stage/index.html?play`.

## Prêt pour l'industrie : ce qui est fait, ce qui reste

Fait : protocole versionné et documenté (UNS ISA-95, Modbus pour l'automate), qualité des données et détection de perte de communication, commandes avec accusé, autonomie du nœud si le réseau tombe (recette en NVS), alarmes ISA-18.2, IHM haute performance ISA-101, rôles et journal d'audit, historian avec rétention, TLS + ACL par équipement côté broker, conteneurs, tests automatisés, fonctionnement 100 % hors ligne.

Avant une mise en service sur ligne :
- **Recaler la carte sur une vraie culasse** : géométrie générique ici ; 5 culasses et des traceurs colorés, puis seuil d'entrée par essai.
- **Sécurité machine** : l'arrêt d'urgence reste câblé (relais de sécurité) ; l'ESP32 ne fait que le surveiller. Analyse de risques par l'automaticien.
- **Démarrage du Bouclier** : la boucle de débit met ≈ 3 s à s'établir ; le Bouclier démarre avec la broche (voir `docs/INTERFACES.md` §4).
- **Matériel** : version ligne (ESP32-POE-ISO en boîtier IP65 rail DIN, capteurs 4–20 mA industriels, vanne proportionnelle 24 V) ; essais CEM. Le firmware compile mais n'a pas encore tourné sur une carte réelle.
- **Comptes et certificats** : changer les mots de passe de démonstration, certificats de la PKI usine.
- **Validation** : 30 pièces avec contrôle endoscopique pour confirmer « 0 copeau » et la sensibilité de la signature.
