# Segue

**An AI DJ that finds the best moment to mix two songs, performs the transition for you, and teaches you to do it yourself.**

Segue listens to two tracks the way a DJ does (tempo, beat grid, key, phrases, sections, energy), scores every possible switch point, and picks the best one using models trained on what professional DJs actually do. Then it either:

- **Auto DJ:** performs the transition with a real DJ technique (EQ bass swap, filter sweep, echo out or drop cut), rendered beat-matched and sample-accurate, with the mixer animating every move; or
- **Teacher:** walks you through the same transition beat by beat, lets you perform it live on the decks with ghost guides on every knob and fader, and grades you like a DJ instructor.

## Quick start (Mac)

```bash
./run.sh
```

Then open **http://localhost:8765**. The first run creates the Python environment and builds the web app.

Optional: put `ANTHROPIC_API_KEY=...` in a `.env` file to turn on the AI coach's written commentary. Without it, Segue uses the engine's own explanations.

## Music sources

| Source | What you get |
| --- | --- |
| **Import folder / Add files** | Your own full tracks. Any format: MP3, WAV, FLAC, AIFF, OGG, M4A/AAC/ALAC and more (converted automatically). |
| **Audius** | Full-length tracks, free to stream, searchable in the app. |
| **Deezer / Apple** | Official 30-second previews of almost any commercial song. |

Spotify and Apple Music don't let third-party apps mix their audio, so full commercial tracks come from your own files.

## How it works

```
audio ─► analysis ─────────► candidates ─► ranker ──────► technique ─► renderer ─► Auto DJ mix
         tempo + beat grid    every phrase   expert prior   bass swap               (stereo, 44.1 kHz)
         downbeats            pair A→B,      + cue model    filter sweep
         key (Camelot)        13 features    + pair model   echo out    ─► lanes ─► Teacher ghost guides
         sections, energy                    + your ratings drop cut                + live grading
         3-band waveform
```

| Module | Role |
| --- | --- |
| `segue/engine/analysis.py` | Beat tracking fitted to a constant grid, low-frequency downbeat detection, bar-level chroma/MFCC/energy, **Foote novelty on a self-similarity matrix** to align 8-bar phrases, section labels (intro, build, drop, breakdown, groove, outro), key via Krumhansl + Temperley profiles with confidence, 3-band colour waveform. |
| `segue/engine/candidates.py` | Every (exit A, enter B) phrase pair, described by 13 features: energy match and flow, Camelot fit, tempo fit, exit/entry timing and section, bass and vocal room, and three learned signals. |
| `segue/engine/ranker.py` | Explainable logistic model. Starts from expert weights, refits with scikit-learn from your star ratings, blended with the prior by sample size. Every score breaks down into per-feature contributions (the "Why this moment" bars). |
| `segue/engine/techniques.py` | Each technique is written as automation lanes (fader, 3-band EQ, filter, echo per deck, by beat). The same lanes drive the renderer, the animated mixer, the Teacher ghost guides and the grader. |
| `segue/engine/renderer.py` | Phase-vocoder time-stretch to A's grid, Linkwitz-style 3-band EQ, time-varying filter, tempo-synced echo, equal-power faders, gain trim, soft limiter. Also renders the plain-crossfade baseline. |
| `segue/engine/performance.py` | Grades a live Teacher run on timing, beatmatch, bass clash, volume flow, technique and clean exit. |
| `segue/ml/` | Dataset builders, training and inference for the learned models (below). |
| `segue/services/`, `segue/api/` | Library with background analysis, catalog search, coach, blind tests; FastAPI server. |
| `web/` | React + TypeScript + Web Audio app: two decks, a 2-channel mixer with real EQ/filter/echo, scrolling 3-band waveforms with beat grids and phrase markers. |

## The machine learning

Both models are trained on what real DJs did and tested on data they never saw. Their metrics are on the **Lab** screen.

1. **Cue point model:** trained on **EDM-CUE** (Argüello, Lanzendörfer & Wattenhofer, 2024; MIT), with 21,705 cue points placed by four professional DJs on 4,710 tracks. Gradient-boosted trees predict which bars a DJ would mix in or out on. On held-out tracks it lands within one bar of a real DJ cue **74.5%** of the time, against 46% for an "every 16 bars" rule and 10% for random picks (ROC AUC 0.979).
2. **DJ pair model:** trained on **1,502** back-to-back transitions from 120 real DJ sets in the **DJ Mix Dataset** (Kim et al., ISMIR 2020 / DAFx 2022), using audio features of 1,950 tracks from their 30-second previews, against random pairings drawn from the same sets. With 5-fold cross-validation grouped by mix (no set in both training and testing), gradient-boosted trees reach **ROC AUC 0.68**, against 0.61 for a key-and-tempo rule and 0.50 for chance. That's a modest score, but an honest one: the random pairs come from the same DJs' crates, so they're often plausible matches too.
3. **Your ranker:** combines the hand-built and learned signals, and keeps learning from your 1-5 star ratings.

Retrain from scratch:

```bash
.venv/bin/python -m segue.ml.datasets cues && .venv/bin/python -m segue.ml.train cues
.venv/bin/python -m segue.ml.datasets pairs --mixes 120 && .venv/bin/python -m segue.ml.train pairs
```

(The dataset files go in `data/datasets/`: `edm-cue-{train,valid,test}.parquet` from huggingface.co/datasets/disco-eth/edm-cue and `djmix-dataset.json` from github.com/mir-aidj/djmix-dataset.)

## Evaluation

- **Blind listening test** (Auto DJ → Blind test): Segue vs. a plain crossfade in random order. The Lab screen shows the win rate with a 95% Wilson interval.
- **Model metrics** on held-out data (Lab screen).
- **Teacher grades** over repeated attempts.

## Research basis

- Kim, Choi, Sacks, Yang & Nam, *A Computational Analysis of Real-World DJ Mixes using Mix-To-Track Subsequence Alignment*, ISMIR 2020. Analysed 20,765 transitions and found that transition lengths cluster on phrase lengths.
- Argüello, Lanzendörfer & Wattenhofer, *Cue Point Estimation using Object Detection*, 2024 (EDM-CUE). DJs cue on 16- and 8-bar phrase boundaries.
- Zehren, Alunno & Bientinesi, *Automatic Detection of Cue Points for DJ Mixing*, 2020.
- Chen et al., *Automatic DJ Transitions with Differentiable Audio Effects and GANs*, 2021.
- DJ practice: phrase-aligned mixing, harmonic mixing on the Camelot wheel, energy management, and never two basslines at once (Native Instruments, Digital DJ Tips, MusicRadar guides).

`analysis/` holds the original command-line prototype (v0).
