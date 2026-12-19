# Repository Guidance

## Project
- Unity project using Editor version `6000.6.7f1` and C# 9 / .NET Standard 2.1.
- Runtime gameplay scripts live in `Assets/Scripts`; the main gameplay namespace is `Aquaphobia`.
- Unity package dependencies are declared in `Packages/manifest.json`.

## Editing
- Follow nearby C# style: four-space indentation, PascalCase for types and public properties, camelCase for methods and fields, and Unity lifecycle methods (`Awake`, `OnEnable`, `Start`, `Update`, etc.) as appropriate.
- Preserve serialized scene and prefab references when changing component fields or asset paths. Let Unity generate and maintain `.meta` files for new assets.
- Do not hand-edit generated solution/project files such as `*.csproj` or `*.slnx`; Unity regenerates them.
- Avoid editing Unity-generated or local state under `Library/`, `Temp/`, `Logs/`, and `UserSettings/`.
- Keep runtime code under `Assets/Scripts` and editor-only code under `Assets/Editor`.

## Validation
- No test source files or assembly definitions are currently present.
- For C# or asset changes, use the Unity Editor to check compilation and, when behavior changes, verify the affected scene or workflow in Play Mode.
- If Unity Editor validation is unavailable, state that explicitly; do not treat generated IDE project files as the source of truth.
