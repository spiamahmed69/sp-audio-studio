# SP Audio Studio

Record your voice, open an audio file, trim it, add fades, normalise the volume and export a WAV — entirely in your browser. No sign-up, no server, no upload.

Live site: https://spiamahmed69.github.io/sp-audio-studio/

## What it does

- **Voice recorder** — record from your microphone (MediaRecorder), with a live level meter, a timer, playback and download. The format shown is the one your browser actually records in (usually WebM/Opus).
- **Audio file tools** — open MP3, WAV, OGG, WebM or M4A files, play with seek, volume and playback speed (0.5×–2×), and see a waveform.
- **Trim & export WAV** — pick start and end times, apply fade in / fade out and normalise, then download a real WAV file. MP3 export is not offered, because browsers cannot encode MP3 without an external library.
- **Clip history** — recordings and trimmed clips from this tab, with play and download buttons.

## Privacy

All audio work happens on your device. Nothing is uploaded anywhere. Clips are kept only in the current tab — they are not saved to localStorage and they disappear when you close the tab. Only your settings (volume, speed, fade and normalise choices) are remembered on your device.

## How to use it

Open `index.html` in a browser, or visit the live site above. Allow microphone access when you want to record; the file tools work without a microphone.

## Technology

HTML5 + CSS3 + Vanilla JavaScript (ES6+). Web Audio API, MediaRecorder API, Canvas for the waveform and level meter. No build step, no libraries, no network requests for the tool itself.

## Developer

Developed by **SP Siam Ahmed** — Full Stack Web Developer, CEO Nlith Agency.
Project by Nlith Agency — https://nlith-agency.netlify.app/

Part of the SP Siam Ahmed Projects collection.
