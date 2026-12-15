PART MINUS FOR MAC

Double-click Start-Part-Minus.command in the unzipped folder. Keep the Terminal window open while using the app. Press Control-C there to stop the local service. If you prefer Terminal, run "node start.cjs" from this folder. This personal app is unsigned.

The launcher needs Node.js 18 or newer with its standard modules. No npm installation or API key is needed. If you do not have Node, get a release compatible with your Mac from https://nodejs.org/ or open Part-Minus.html for the filters and local comparison alone.

PDF SCORE RECOGNITION

Install Audiveris from https://github.com/Audiveris/audiveris/releases and open it once so macOS can authorize it. In Part Minus, choose a PDF or scanned score using the usual score control. Recognition runs locally; the resulting MusicXML is parsed automatically. If Audiveris is installed elsewhere, set AUDIVERIS_BIN to its executable before launching from Terminal. MusicXML remains available without Audiveris. Optical recognition can be imperfect: check the detected parts and matched passage.

AUTOMATIC TUNING

Load both files and open Automatic tuning under Matched passage. Part Minus measures the recording, checks the pitch against the score and follows each player's intonation through the shared passage. The graph shows the estimated A4 over time. All five passes use this local analysis. The original pitch and tempo stay intact. Tuning estimates stay on this Mac.

USING CHATGPT

1. Load a recording and matching score. Choose the part, the reduction level and a representative 20-second passage.
2. Click Compare passes and Test all five locally. The results describe spectral peaks where the chosen part plays, the others play or their harmonics overlap. A high reading in the first column and a low reading in the second are desirable. Shared peaks are ambiguous.
3. To get advice, click Continue with ChatGPT and authorize ChatGPT plan usage if eligible. Return to the app. Select your preferred model and goal. Then click Send measurements to ChatGPT.
4. Review the recommendation before applying it. Compare by ear with Preview 20 s and then Create MP3.

The five filters and all MP3 work run locally. The advice request sends the number of players, reduction setting, three peak counts, up to fifteen dB measurements and your preference. It includes no audio, score, filenames or note sequence. Your plan may use credits. The app never requests your password or an API key. Sign-in and account approval happen on OpenAI's website. Account information and renewable credentials are stored locally in a user-only file under ~/Library/Application Support/Part Minus. Use Sign out to clear the selected account's credentials. Registration identifiers remain for reuse. You can also manage the connection at https://chatgpt.com/settings/usage.

This is an optional recommendation based on a sample. It can help choose how much filtering to apply. A single stereo mix does not guarantee clean removal during unisons or room reverberation. Use the local controls if you prefer to work offline.

The app listens only on 127.0.0.1 port 18371. Do not expose that port to other devices. This folder includes all local runtime source and the self-contained web page.
