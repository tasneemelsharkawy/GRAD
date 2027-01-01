# Versions

The one place that says which version of what MindScene uses. The technical guide names only the major versions; when the two
differ, this page is right. `npm run check:docs` in `Backend` compares every row with the files, so an upgrade that forgets
this page fails.

"Installed" is the exact version from the lock file: what `npm ci` and Unity really use.

| Part | What | Installed | Read from |
|---|---|---|---|
| Website and API | typescript | 7.0.2 | `Backend/package-lock.json`, `Frontend/Frontend/package-lock.json` |
| API | express | 5.3.0 | `Backend/package-lock.json` |
| API | zod | 4.6.7 | `Backend/package-lock.json` |
| API | prisma | 7.10.1 | `Backend/package-lock.json` |
| API | @prisma/client | 7.10.1 | `Backend/package-lock.json` |
| API | pg | 8.23.1 | `Backend/package-lock.json` |
| API | nodemailer | 10.6.11 | `Backend/package-lock.json` |
| API | tsx | 4.23.15 | `Backend/package-lock.json` |
| API (tests) | fast-check | 3.23.2 | `Backend/package-lock.json` |
| Website | react | 19.3.1 | `Frontend/Frontend/package-lock.json` |
| Website | vite | 8.4.2 | `Frontend/Frontend/package-lock.json` |
| Website | three | 0.187.0 | `Frontend/Frontend/package-lock.json` |
| Website | leaflet | 1.9.4 | `Frontend/Frontend/package-lock.json` |
| VR app | Unity editor | 6000.6.7f1 | `VR Scenes/ProjectSettings/ProjectVersion.txt` |
| VR app | com.unity.render-pipelines.universal | 17.6.0 | `VR Scenes/Packages/packages-lock.json` |
| VR app | com.unity.xr.openxr | 1.19.0 | `VR Scenes/Packages/packages-lock.json` |
| VR app | com.unity.xr.management | 4.7.0 | `VR Scenes/Packages/packages-lock.json` |
| VR app | com.unity.inputsystem | 1.20.1 | `VR Scenes/Packages/packages-lock.json` |
| VR app | com.unity.test-framework | 1.8.0 | `VR Scenes/Packages/packages-lock.json` |

Not pinned by a file: **Node.js** 20 or newer to run it (the tests need 22 or newer; last run with 24.15) and **PostgreSQL** (last
tested with 19.0).

## Upgrading something
1. Read the release notes, above all "breaking changes".
2. Upgrade one thing at a time, then run `npm run test:all` in `Backend`. For Unity packages also the EditMode tests.
3. Change the row here. After a change of Unity, URP or OpenXR the headset test must be done again
   ([HEADSET_TEST.md](HEADSET_TEST.md)): these decide how the picture and the buttons work.

Known and left alone on purpose: nodemailer 11 came out only days before email was added (December 2026), so MindScene starts with
the settled version 10. Prisma 8 is out. It is a major version, so moving to it is a task of its own.
