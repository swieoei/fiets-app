# Fiets

Eigen fiets-app als PWA: GPS-fietscomputer, ritten- en onderhoudslog en accu-planner.

- Live: https://swieoei.github.io/fiets-app/
- Start automatisch een rit zodra de gekoppelde fiets via Bluetooth verbindt (Chrome op Android).
- Thema kleurt mee met de ondersteuningsstand (Uit wit, Breeze groen, River blauw, Rocket roze-paars).
- Totaal-scherm met statistieken over alle ritten, en per week het gemiddelde en het gebruik per ondersteuningsstand (tik op een week, blader terug naar eerdere weken).
- Stopt de rit na 5 minuten stilstand; die stilstand telt niet mee.
- Gegevens staan alleen lokaal op het apparaat (back-up via export/import).

Bij een update: verhoog de cachenaam in `sw.js` (`fiets-app-v1` → `v2`).
- Weergave kiezen in het tabblad Accu: Display (zwart kleurendisplay) of Neon (neonkleuren, lichtgevende meter). Lettertype Kanit, SIL Open Font License 1.1 (zie `fonts/OFL.txt`).
- Weergave Lockscreen: grote cijfers en glazen ringen; achtergrond naar keuze (eigen foto blijft alleen op het toestel, in IndexedDB) of de standaard roze palmen. Lettertype Antonio, SIL Open Font License 1.1 (zie `fonts/OFL-Antonio.txt`).

## Vakantiefilm (`vakantiefilm/`)

Losse web-app op https://swieoei.github.io/fiets-app/vakantiefilm/ die van eigen muziek en videofragmenten een film op het ritme maakt (2 tot 4 minuten).

- Alles gebeurt in de browser: muziek en video's worden niet geüpload (Content-Security-Policy staat geen verbindingen naar buiten toe). Alleen de code staat in deze repo.
- Muziek: tempo, beats, eerste tel van de maat, energie en secties (`js/beats.js`).
- Fragmenten: per moment scherpte, beweging, kleur, belichting en geluid; de app kiest zelf de mooiste stukjes (`js/clips.js`).
- Draaiboek: knippen op de beat (kortere shots bij drukke muziek), overgangen (overvloeien, veeg, zoom, flits, via zwart), lichte zoom- en pulseffecten (`js/plan.js`).
- Foto's: tellen mee als shot van een keer per foto, met langzame zoom en schuif; HEIC werkt alleen in browsers die dat formaat kennen.
- Google Foto's: een gedownloade zip kan direct in de app; de volgorde gebruikt de opnamedatum uit de video (`js/invoer.js`). Geen directe koppeling, want Google staat videodownloads vanuit een webpagina niet toe zonder tussenserver.
- Verder werken: muziek, video's, keuzes en montage blijven als kopie in de browser op het apparaat staan (IndexedDB, `js/opslag.js`) tot je "Nieuwe montage" kiest.
- Opslaan: de film wordt in echte tijd opgenomen als mp4 (of webm) (`js/render.js`).

Bij een update: verhoog de cachenaam in `vakantiefilm/sw.js`.

## Android-app Scayo (meten op de achtergrond)

In `android/` staat de Android-app Scayo (Kotlin, geen extra bibliotheken) die dezelfde pagina toont in een WebView en zelf meet, ook met het scherm uit of de app dicht:

- Android meldt wanneer de gekoppelde fiets in de buurt komt (Companion Device Manager, `BikePresenceService`). De app start dan `RideService`, verbindt via Bluetooth met de Fazua-aandrijving (stand via dienst 0xFD6D, accu via 0x180F) en start de rit.
- Zolang de fiets verbonden is, telt wat de fiets zelf meet: snelheid en trip van de aandrijving (kanaal `fd6d-01`, ongeveer elke 0,4 s). Zo klopt de rit ook als Android op de achtergrond geen GPS geeft. Zonder die gegevens tellen GPS-afstand en rijtijd zoals in de web-app (`RideEngine`, met tests in `app/src/test`). Na 5 minuten stilstand stopt de rit; blijft de fiets aan, dan start een nieuwe rit zodra je weer rijdt.
- Afgeronde ritten wachten in de app tot de pagina ze overneemt in het logboek (`window.FietsNative`).
- Laadt de telefoon op terwijl de fiets verbindt (houder op de fiets), dan opent de app vanzelf.
- Motorlog per rit (`MotorLog`, laatste 30 ritten): alle ruwe waarden van de Fazua (dienst 0xFD6D, Cycling Power, Speed/Cadence, accu), GPS-snelheid zonder locatie en gebeurtenissen zoals verbinding en markeringen. De pagina ontcijfert ze: kilometerstand van de motor, trapvermogen, trapfrequentie, accuverbruik, en per rit een grafiek in het logboek. Met de vlag op het ritscherm markeer je een moment waarop de motor niet goed reageert.
- Analyse per markering: de pagina kijkt eerst of de motor wel een trapsignaal kreeg (trapkracht en cadans uit de aandrijving, met de crankteller als controle) en meldt het als dat wegviel of haperde. Daarna zoekt hij in de seconden ervoor naar een verklaring: snelheid (de hulp bouwt af vanaf ongeveer 24 km/u en stopt rond 27 km/u), motor op het maximum van de stand, lage trapfrequentie, optrekken, licht trappen, stand, verbinding weg, wielsensor, statuswijziging, accu. Kort na het tikken verschijnt de uitslag op het ritscherm; bij de rit staat per markering de volledige analyse en kun je inzoomen in de grafiek met snelheid, trapvermogen, trapfrequentie en motorvermogen. Totaal telt de gevonden oorzaken.

Bouwen en installeren (telefoon via USB):

```bash
cd android && ./gradlew testDebugUnitTest assembleDebug && adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Eerste keer: tik op het Bluetooth-icoon om de fiets te koppelen (fiets aan) en kies bij locatie "Altijd toestaan".
