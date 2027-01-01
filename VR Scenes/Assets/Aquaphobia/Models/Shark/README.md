# Shark model

`Shark.fbx` is the shark from **Fish Pack Animated** by **Quaternius**, released under **CC0 1.0** (public
domain: free for any use, commercial included, no credit required).

- Source: https://quaternius.itch.io/lowpoly-animated-fish (also https://poly.pizza/m/AyHTK3zUSG)
- Contents used: `FBX/Shark.fbx`: a rigged mesh (8 bones) with one looping clip, `Armature|Swim`.

**MindScene -> Build Shark Scene** prepares it automatically (Assets/Editor/SharkModelImport.cs): the import
settings, a matte countershaded skin, an Animator controller that loops the swim clip, a prefab at
`Assets/Aquaphobia/Sharks/SharkModel.prefab`, and the heading that turns its nose to +Z.

To use another model, replace `Shark.fbx` with it (or put a ready prefab here, which is used as it is). Prefer
under about 10,000 triangles for Quest, and record its source and licence here.
