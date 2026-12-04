# Voix off — Bouclier 2.0 et Carte vivante des pièges (durée cible 4:49, limite 5:00)

Lire à un rythme posé. Chaque scène a une durée cible ; si votre enregistrement est plus long ou plus court, le montage s'adapte.
Donner soit un fichier par scène dans le dossier video/voix/ (nommé comme la scène, par exemple accroche.m4a), soit un seul fichier pour toute la vidéo.

## accroche · 0:00 → 0:13 (13 s)

Cinq millimètres d'aluminium. C'est la taille du copeau qui peut coûter un moteur. S'il reste dans le circuit d'eau d'une culasse, il part chez le client. Et il finit dans une pompe à eau.

## constat · 0:13 → 0:36 (23 s) · Le problème

Aujourd'hui, pendant le surfaçage, le circuit d'eau est vide, et ouvert. Les copeaux y tombent. Nous l'avons simulé, dans le volume réel du circuit. Sur mille copeaux qui tombent dans les orifices, neuf cent quarante-six entrent. Après le lavage, quatre-vingt-quinze y sont encore. Autrement dit : on lave, et on espère.

## these · 0:36 → 0:53 (17 s) · Deux solutions

Nous proposons de ne plus espérer. Deux solutions, qui se complètent. La première empêche le copeau d'entrer : le Bouclier 2.0. La seconde sait où il se cacherait, l'en déloge, et prouve qu'il n'y est plus : la Carte vivante des pièges.

## bouclier · 0:53 → 1:18 (25 s) · Solution 1 · Bouclier 2.0

Le Bouclier, d'abord. Le principe tient en une phrase : un circuit plein ne se remplit pas. Pendant le surfaçage, un pion d'appui du montage, creux, alimente le circuit avec le liquide de coupe filtré. Le liquide ressort par tous les orifices. Un copeau qui arrive est repoussé. Pas de pompe en plus. Pas de pièce mobile. Pas une seconde de cycle ajoutée.

## bouclier_preuve · 1:18 → 1:52 (34 s) · Solution 1 · Bouclier 2.0

Encore faut-il le régler juste. L'eau se répartit mal : l'orifice le plus éloigné reçoit moins de quarante pour cent de la moyenne. À débit constant, deux cents copeaux sur mille passent encore. Le Bouclier 2.0 règle donc le débit colonne par colonne, au rythme de la fraise, et l'établit avant qu'elle n'arrive. Résultat : plus aucun copeau n'entre. Avec un tiers de liquide en moins, sous trois dixièmes de bar. Et chaque culasse laisse sa signature hydraulique : un passage bouché par un reste de noyau se voit tout de suite.

## carte · 1:52 → 2:09 (17 s) · Solution 2 · Carte vivante des pièges

Deuxième solution : la Carte vivante des pièges. Parce qu'aucune barrière n'est parfaite, il faut savoir où un copeau resterait. La carte le montre : dix zones, dont une critique. Et pour chacune, l'orifice par lequel le copeau est entré.

## carte_lavage · 2:09 → 2:34 (25 s) · Solution 2 · Carte vivante des pièges

Elle sert d'abord à régler le lavage, avant de toucher à la ligne. Et elle nous a évité une erreur : des impulsions symétriques font pire que le lavage actuel. Avec un aller long et un retour court, dans quatre orientations, il ne reste plus un seul copeau. Ensuite, elle vit. Au rinçage, chaque copeau qui sort est compté, et la carte se met à jour. Une culasse n'est libérée qu'à zéro.

## ensemble · 2:34 → 2:59 (25 s) · Pourquoi les deux

Pourquoi les deux ? Parce que chacune couvre la faiblesse de l'autre. Le Bouclier seul dépend d'un joint. S'il fuit une fois sur cent, il reste mille huit cents pièces sales par million. La Carte seule laisse les copeaux entrer : mille par million. Ensemble : dix. Contre cent soixante-quatorze mille aujourd'hui. Pour vingt-quatre secondes au lavage. Et zéro à l'usinage.

## valeur · 2:59 → 3:12 (13 s) · Pourquoi les deux

Le coût ? Un pion creux, un débitmètre, un capteur, une vanne et un boîtier, sur l'arrosage et le montage existants. Le gain : des culasses propres, et tracées une par une.

## demo_vue · 3:12 → 3:30 (17 s) · Le système en fonctionnement

Et ce n'est pas une maquette : le système tourne. Sur le montage, un ESP32 mesure le débit et la pression, et règle la vanne cinquante fois par seconde. À la supervision, les huit orifices sont bleus, donc protégés, pendant que la fraise avance.

## demo_ligne · 3:30 → 3:45 (15 s) · Le système en fonctionnement

Toute la ligne vit dans un jumeau numérique. On y lance mille culasses : l'usinage sous bouclier, le lavage guidé par la carte, le comptage. Chaque pièce suit sa décision : libérée, renvoyée au lavage, ou retenue.

## demo_carte · 3:45 → 3:51 (6 s) · Le système en fonctionnement

La carte se balaye en un clic, zone par zone, avec le traitement de chacune.

## demo_assistant · 3:51 → 3:57 (6 s) · Le système en fonctionnement

Et un assistant répond à voix haute, trace les courbes, et rédige le rapport complet.

## objections · 3:57 → 4:19 (22 s) · Vos questions

Vos questions, nous nous les sommes posées. Si le joint du pion fuit ? La signature le détecte, et la pièce est retenue. Si le réseau tombe ? L'ESP32 continue seul, avec sa dernière recette. Et la sécurité ? L'arrêt d'urgence reste câblé, et rien ne change sur la machine sans la validation d'un ingénieur.

## demande · 4:19 → 4:39 (20 s) · La suite

Soyons précis sur ce qui reste à faire. Ces chiffres viennent de la simulation, sur une culasse générique. Ce que nous demandons, c'est une vraie pièce. Cinq culasses et des traceurs colorés : en une semaine, la carte est recalée sur votre géométrie. Puis trente pièces, pour valider le pion.

## fin · 4:39 → 4:49 (10 s)

Bouclier 2.0. Carte vivante des pièges. Le copeau n'entre plus. Et nous le prouvons.

