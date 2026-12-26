# Workout

Trainings-Tracker als Web-App für den Home-Bildschirm. Läuft ohne Server und ohne Konto, auch offline.

Trainingsplan, Gewichte und Trainings werden nur im Browser des Geräts gespeichert (IndexedDB) und nirgendwohin übertragen. Unter „Verlauf“ → „Sicherung“ lassen sie sich als Datei sichern und wieder einspielen.

- `src/`: Oberfläche, Logik und Übungskatalog
- `store.js`: Speicher auf dem Gerät
- `build.py`: erzeugt `docs/`, das GitHub Pages ausliefert (`python3 build.py`)

Schrift: Barlow, SIL Open Font License (`fonts/OFL.txt`).
