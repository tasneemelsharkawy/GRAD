# Test on a real headset

Do this before a patient uses a new build. Use a test patient and a colleague in the headset. Write down the build, the
headset model and the date; every line must pass.

**Before:** open `VR Scenes` in Unity 6000.6.7f1. The console must show no compile errors. Build for the Quest and set
the server address (`mindwell_link.json`).

## A normal session
- [ ] Pair with the code. The page shows "Connected" and the planned scene opens in the headset.
- [ ] Start. Distress ratings and the level appear on the page within a few seconds.
- [ ] Pause, resume, ease and raise from the page. Each change shows "Applied", and the headset shows it.
- [ ] The picture stays smooth, and the wearer reports no discomfort.

## Safety
- [ ] Hold the menu button: the scene eases at once. The page shows the stop, and that level is closed again.
- [ ] Turn Wi-Fi off, then hold the menu button: it still works.
- [ ] Turn Wi-Fi off: the page shows the lost connection within about 30 seconds.
- [ ] Raise the level on the page and turn Wi-Fi off at the same moment. After Wi-Fi returns the level has **not** gone up by itself.

## Nothing gets lost
- [ ] Offline, give two ratings. Turn Wi-Fi on: both appear once.
- [ ] Offline, give a rating and force the app to close. Start it again and pair with the same session: the rating appears once.
- [ ] Offline, give a rating while the therapist completes the session. Turn Wi-Fi on within 15 minutes: the report includes it.

## After
- [ ] The report matches what happened: times, levels, ratings, stops.
- [ ] Repeat the first section with each scene.
