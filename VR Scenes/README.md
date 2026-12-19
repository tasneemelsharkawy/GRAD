# VR Scenes

The Unity project that runs MindWell's VR exposure scenes on Meta Quest. It connects to this repository's backend
with a pairing code (see [docs/VR_INTEGRATION.md](../docs/VR_INTEGRATION.md)).

## Open it

1. Install Unity **6000.6.7f1** (Unity Hub) with Android Build Support for Quest.
2. In Unity Hub choose **Add project from disk** and select this `VR Scenes` folder.
3. Open `Assets/Aquaphobia/Scenes/AquaticCenter.unity` and press Play (keyboard and mouse work without a headset).

Unity creates `Library/`, `Temp/`, `Logs/` and `UserSettings/` on first open; they are ignored by git.

## Scenes

- **Aquaphobia: indoor pool** (`AquaticCenter.unity`, scene id `aquaphobia-poolside`): 11-stage hierarchy from
  watching at a distance to deep water with a float and diving; the therapist opens stages, the patient chooses
  to move. Emergency exit: hold the menu button (Esc) for one second, works offline.

## Testing without the website

Menu **MindWell → Command Console** in Play Mode stands in for the therapist (stage buttons, pause, stop).
To connect to a local backend, use the panel to the right of the main menu and enter the session's pairing code.

More detail: `Docs/MindWell-VR-Protocol.md`. Code: runtime scripts in `Assets/Scripts`, editor tools in `Assets/Editor`.
