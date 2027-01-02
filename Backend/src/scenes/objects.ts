import type { ParameterDefinition } from "./catalog.js";

/*
 * The things in a scene that the assistant can work on freely: take away, bring back, recolour, resize, move and add.
 * Every action is an ordinary parameter ("water.visible", "walls.color"), so approval, expiry, the patient's stop, the log and
 * undo work exactly as for the other settings. The website doesn't list them among the settings: they are asked for in words.
 *
 * The Unity side is VR Scenes/Assets/Scripts/SceneObjects.cs. A new thing needs an entry in both (tests/contract.test.ts).
 * `harder` lists the values that count as harder for the patient. Every other new value is marked "May raise exposure", because
 * nobody can judge it beforehand. These are the developers' choice; no clinician has checked them.
 */

/** `arabic`: what therapists call it, only for the assistant. The website translates the label. */
type Thing = { id: string; label: string; arabic?: string };
const described = ({ label, arabic }: Thing) => (arabic ? `${label} (${arabic})` : label);
export const COLORS = [
  { value: "ORIGINAL", label: "Original" }, { value: "WHITE", label: "White" }, { value: "GREY", label: "Grey" }, { value: "BLACK", label: "Black" },
  { value: "RED", label: "Red" }, { value: "ORANGE", label: "Orange" }, { value: "YELLOW", label: "Yellow" }, { value: "GREEN", label: "Green" },
  { value: "TURQUOISE", label: "Turquoise" }, { value: "BLUE", label: "Blue" }, { value: "PURPLE", label: "Purple" }, { value: "PINK", label: "Pink" },
  { value: "BROWN", label: "Brown" }, { value: "BEIGE", label: "Beige" },
];
const DECK = [
  { value: "NEAR_PATIENT", label: "Near the patient" }, { value: "LEFT_SIDE", label: "Left side of the pool" },
  { value: "RIGHT_SIDE", label: "Right side of the pool" }, { value: "FAR_END", label: "Far end of the pool" },
];
const ON_WATER = { value: "ON_WATER", label: "On the water" };
const OPPRESSIVE = ["BLACK", "RED"];

const visible = (thing: Thing, harder: boolean[] = []): ParameterDefinition => ({ key: `${thing.id}.visible`, label: thing.label, description: described(thing), type: "boolean", default: true, object: true, harder });
const color = (thing: Thing, harder: string[] = OPPRESSIVE): ParameterDefinition => ({ key: `${thing.id}.color`, label: thing.label, description: described(thing), type: "enum", options: COLORS, default: "ORIGINAL", object: true, harder });
const size = (thing: Thing): ParameterDefinition => ({ key: `${thing.id}.size`, label: thing.label, description: described(thing), type: "number", min: 50, max: 200, step: 25, unit: "%", default: 100, object: true });
const place = (thing: Thing, options: { value: string; label: string }[]): ParameterDefinition => ({ key: `${thing.id}.place`, label: thing.label, description: described(thing), type: "enum", options, default: options[0]!.value, object: true });
/** Things that aren't there at first. */
const count = (thing: Thing): ParameterDefinition => ({ key: `${thing.id}.count`, label: thing.label, description: described(thing), type: "number", min: 0, max: 4, step: 1, default: 0, object: true });

export const POOL_OBJECTS: ParameterDefinition[] = [
  visible({ id: "water", label: "Water in the pool", arabic: "الماء، المياه" }, [true]),
  // Any other colour of the water can frighten.
  color({ id: "water", label: "Colour of the water" }, COLORS.slice(1).map((c) => c.value)),
  color({ id: "walls", label: "Colour of the walls" }),
  color({ id: "ceiling", label: "Colour of the ceiling" }),
  color({ id: "floor", label: "Colour of the floor around the pool" }),
  color({ id: "lights", label: "Colour of the light", arabic: "لون الإضاءة، الضوء" }),
  visible({ id: "loungers", label: "Sun loungers (chairs)", arabic: "الكراسي" }),
  color({ id: "loungers", label: "Colour of the sun loungers (chairs)" }, []),
  size({ id: "loungers", label: "Size of the sun loungers (chairs)" }),
  place({ id: "loungers", label: "Place of the sun loungers (chairs)" }, [COLORS[0]!, ...DECK]),
  visible({ id: "plants", label: "Potted plants", arabic: "النباتات" }),
  size({ id: "plants", label: "Size of the potted plants" }),
  place({ id: "plants", label: "Place of the potted plants" }, [COLORS[0]!, ...DECK]),
  visible({ id: "palms", label: "Palm trees outside the window", arabic: "النخيل" }),
  // What the patient could hold on to or be rescued with: taking it away can make the scene harder.
  visible({ id: "lifebuoys", label: "Lifebuoys on the walls", arabic: "أطواق النجاة" }, [false]),
  visible({ id: "ladders", label: "Pool ladders", arabic: "السلالم" }, [false]),
  visible({ id: "handrails", label: "Handrails", arabic: "الدرابزين" }, [false]),
  visible({ id: "divingBoard", label: "Diving board", arabic: "منصة القفز، لوح الغطس" }, [true]),
  visible({ id: "flags", label: "Flags above the pool", arabic: "الأعلام" }),
  visible({ id: "signs", label: "Depth signs", arabic: "اللافتات" }),
  visible({ id: "lines", label: "Lines on the pool floor", arabic: "الخطوط" }),
  count({ id: "lifeguardChair", label: "Added lifeguard chairs", arabic: "كرسي منقذ" }), place({ id: "lifeguardChair", label: "Place of the added lifeguard chairs" }, DECK),
  count({ id: "bench", label: "Added benches", arabic: "مقعد طويل" }), place({ id: "bench", label: "Place of the added benches" }, DECK),
  count({ id: "beachBall", label: "Added beach balls", arabic: "كرة شاطئ" }), place({ id: "beachBall", label: "Place of the added beach balls" }, [...DECK, ON_WATER]),
  count({ id: "extraPlants", label: "Added potted plants", arabic: "نبات إضافي" }), place({ id: "extraPlants", label: "Place of the added potted plants" }, DECK),
  count({ id: "extraLoungers", label: "Added sun loungers (chairs)", arabic: "كرسي إضافي" }), place({ id: "extraLoungers", label: "Place of the added sun loungers (chairs)" }, DECK),
  count({ id: "extraLifebuoys", label: "Added lifebuoys", arabic: "طوق نجاة إضافي" }), place({ id: "extraLifebuoys", label: "Place of the added lifebuoys" }, [...DECK, ON_WATER]),
];
