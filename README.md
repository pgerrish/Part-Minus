# Part Minus

[Open Part Minus](https://pgerrish.github.io/Part-Minus/) · [Player’s guide](assets/guide/Part-Minus.pdf) · [Offline HTML](https://pgerrish.github.io/Part-Minus/Part-Minus.html) · [Mac edition](https://pgerrish.github.io/Part-Minus/Part-Minus-Mac.zip)

Make a practice track from a string trio or quartet by reducing one part in an MP3 with the help of the full MusicXML score. Click **About** to read the illustrated guide.

To run a local checkout, open `docs/index.html` in Chrome. The Python build script regenerates the web, offline and Mac editions in `docs/`.

Open the hosted app or its **Save offline** download in a recent desktop Chrome. No install, microphone or connection is needed for the downloaded HTML. Run **Try a sample quartet** to open an original, computer-performed exercise. Choose an MP3 and a compressed or uncompressed partwise MusicXML score for your own session. Each player needs a separate part. Select the part to reduce, check the start and end times, then preview a 20-second passage or render the full match.

## Signal path

1. The score reader resolves MXL archives, divisions, multiple voices, chords, rests, ties, accidentals as written pitches, and transposition. It tests alternatives for observed and omitted common repeats and numbered endings.
2. A worker streams the MP3 into a reduced-rate mono analysis signal. It estimates tuning from spectral peaks and builds pitch features from candidate fundamentals and overtones. A local dynamic time warp allows both files to have unmatched beginnings or endings. A second pass refines local timing at 25 frames per second. The match is screened for coverage, similarity and contrast against displaced audio.
3. The worker decodes the shared passage at the native MP3 sample rate. It estimates each player's frequency-dependent stereo image from unshared peaks. In each analysis frame it tracks the expected pitches and computes soft gains from competing harmonic envelopes and stereo evidence. A real gain applied to both channels preserves the local phase relationships. Hann synthesis uses normalized overlap-add.
4. A second pass uses another frequency resolution on the floating-point residual. An optional third pass also reduces bow noise in exposed passages when the other players rest. No pass re-encodes the audio until final delivery. The player compares the aligned original, the filtered signal and their difference. Output is MP3 with brief edge fades and a peak safety adjustment if needed.

The score never supplies synthesized notes to the output. Audio and scores are kept in the tab. For large recordings, only the matched portion is retained in full-resolution stereo. A long matched section can still require substantial memory.

## Automatic tuning

The first scan calculates a local pitch reference over 12-second windows. A440 is the coordinate origin used for equal-tempered pitch arithmetic. Circular averaging of pitch deviations resolves fractions of a semitone. If the primary grid produces a weak match, the score matcher also tries the adjacent semitones. This lets it recognize recordings around A415 and A466. A transposed score and a change in concert pitch can be indistinguishable.

After the first match, the engine compares the recorded peaks with the expected harmonic ratios of the sounding notes and excludes ambiguous overlaps. It refines timing using the tuning in the shared passage. It then builds robust pitch estimates for the ensemble, each player, and individual notes with enough evidence. Weak evidence falls back to surrounding notes. Stereo analysis, pass comparisons and all five filters use this calibration from the original recording. The audio keeps its pitch, speed and sample rate.

Expand **Automatic tuning** in **Matched passage** for the pitch graph. It displays a smoothed A4 equivalent inferred from many notes. Vibrato, temperament, room sound and the player's intonation all affect the estimate. The graph cannot identify which pitch the musicians used before the performance. Low-confidence matches omit the graph.

## Limits

String sections can play the same pitch, share partials and overlap in the room. This is attenuation, with possible leakage and loss of other sound. The reduction percentage controls the filter. Matching is heuristic. Check the proposed range, especially with very short excerpts, unusual intonation, different editions, cuts, long pauses or cadenzas. A single contiguous shared passage is selected. General jump instructions, nested repeats and multipart scores on a shared staff are outside the intended use.

## Build and test

- Run `python3 build.py` from this directory to assemble the two identical self-contained HTML files. The worker, codecs, typefaces and sample are embedded. All dependencies for browser use are local.
- Run `node test/engine.cjs` using Node 22 or later. The test uses the bundled engine and a known parsed fixture for the sample score. Browser testing additionally exercises native MXL decompression and DOM parsing.
- Run `node test/tuning.cjs` to check seven pitch standards, independently shifted parts, drift, a differently tuned unmatched section, ambiguous unisons, and separation against a known accompaniment at A415. The forced A440 case is a test control.
- To replace a codec, put compatible builds in `vendor` before running the build. See the credits in the help dialog and the license files there.

## Five-pass comparison and personal Mac edition

Pass four uses a long analysis window and a guard around competing peaks. Pass five checks for shorter attacks and decays with stronger protection near the other voices. Compare passes runs all five once on the same segment and calculates energy changes at a fixed set of measured peaks. These aggregates are proxies for instrument separation, especially in reverberant recordings.

The optional Mac launcher serves the same HTML from a loopback port. It performs first-party ChatGPT sign-in in the system browser and only sends the small numeric comparison and chosen goal for advice on explicit request. The hosted and file-only pages offer the local comparison and a link to the Mac edition. See mac/README.txt. The public contract is documented at https://developers.openai.com/siwc/token-sharing-open-source. Run node test/connection.cjs to verify the local helper with synthetic OpenID responses and a simulated model. This test never signs in or consumes plan usage.

## Local PDF recognition (ScoreEngine)

Install and authorize Audiveris separately (AGPLv3; https://github.com/Audiveris/audiveris). Run `python3 build.py` and `node mac/start.cjs` from the checkout. The score chooser accepts PDF or image files and recognizes them with the local, headless Audiveris CLI, then imports the resulting MusicXML. Audio stays in the browser; score files are processed on the Mac and temporary working files are deleted after all MusicXML/MXL exports have been saved in `~/Music/Audiveris Exports/`. The static/offline edition still imports MusicXML but cannot launch Audiveris. `AUDIVERIS_BIN` optionally sets an explicit executable. Run `node --test test/score-engine.cjs` for the mocked CLI adapter test. Recognition accuracy needs verification with actual scores.

Audiveris reading progress displays completed sheets and recognition steps from its console log, with a moving indeterminate bar before a measurable fraction is available. The percentage is an estimate based on completed recognition stages, not elapsed time. The imported score is taken directly from the export; if multiple distinct movements are exported, all readable movements are imported automatically and can be selected in the application. Each conversion gets its own uniquely named export folder.
