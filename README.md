# Reelpick

Shuffle your Letterboxd watchlist and pick tonight's film. Installable on iOS and Android, works offline.

**App:** https://fantom-png.github.io/reelpick/

1. iPhone: open in Safari, Share, Add to Home Screen. Android: open in Chrome, Install.
2. On letterboxd.com, go to Settings, Data, Export your data.
3. In the installed app, open Import and pick the .zip. The list stays on your device.

Posters and descriptions come from Wikipedia and Wikidata, looked up by film title from the device. Users can add their own TMDB key in the app for sharper posters; it is stored only on their device. Never commit a key here.

Static files, no build step. With every change bump `VERSION` and the `?v=` numbers in `sw.js` and `index.html` so installed apps update.

This product uses the TMDB API but is not endorsed or certified by TMDB. Not affiliated with Letterboxd.
