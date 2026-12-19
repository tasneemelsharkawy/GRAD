using System.Collections.Generic;

namespace Aquaphobia
{
    /// <summary>Where a stage places the patient when they accept it, or when exposure is lowered for them.</summary>
    public enum StageSpot
    {
        HallFar,        // shallow-end deck, about 5 m from the water
        HallNear,       // shallow-end deck, about 2.5 m from the water
        PoolEdge,       // standing at the shallow-end edge
        EdgeSeat,       // sitting at the west edge next to the steps, legs over the water
        StepsTop,       // top of the entry steps, still on the deck
        // shark scene (squalophobia-sharks)
        Pictures,       // aquarium corridor, in front of the shark pictures
        TankFar,        // aquarium hall, about 6 m from the tank's glass
        TankNear,       // right at the tank's glass
        Tunnel          // inside the glass tunnel through the tank
    }

    /// <summary>What the sharks do at a stage of the shark scene.</summary>
    public enum SharkMode { None, Pictures, Tank, Tunnel, Sea }

    /// <summary>
    /// One step of the graded aquaphobia hierarchy (research brief, section 6.1). Stages are a menu for the
    /// therapist, not a sequence: any stage can be selected for an individual patient. Depth caps match this pool's
    /// geometry (water 0.15 m below the deck, steps at 0.19 / 0.53 / 0.87 m depth, shallow floor 1.20 m, then a
    /// slope down to the 4.85 m deep end), so each cap stops at a real standing spot.
    ///
    /// A stage sets four "derived" settings: closest approach, deepest water, deep water with a float, and the
    /// optional underwater view. Water, light and sound settings are independent of the stage.
    ///
    /// Basis: graded exposure from general phobia research and CBT practice. None of these depths or steps has been
    /// validated for aquaphobia specifically (research brief, sections 6 and 7): evidence-informed, not evidence-based.
    /// </summary>
    public class AquaphobiaStage
    {
        public int id;
        public string name;
        public string description;
        /// <summary>Shown to the patient when they arrive at the stage, if safety reminders are on (brief 6.8).</summary>
        public string reminder;
        public StageSpot spot;
        public float minDistanceFromWater;
        /// <summary>Deepest water the patient can stand in; 0 = stays on the deck (steps closed).</summary>
        public float waterDepth;
        public bool deepWaterFloat;
        public bool submergedView;
        public bool sitting;
        /// <summary>Seated at the edge with the legs in the water (shown as legs, ripples and lapping sound).</summary>
        public bool feetInWater;
        /// <summary>The patient is invited to reach down and touch the water.</summary>
        public bool touchInvitation;
        // shark scene only
        public SharkMode sharkMode;
        public int sharkCount;
        public string sharkSize = "SMALL";
        /// <summary>No shark ever comes closer to the patient than this (metres).</summary>
        public float sharkDistance = 100f;

        public bool AllowsWaterEntry => waterDepth > 0.001f;

        /// <summary>The stage list of the scene that is open: the beach's when it has an AquaphobiaSite, otherwise the pool's.</summary>
        public static IReadOnlyList<AquaphobiaStage> All =>
            AquaphobiaSite.Current == null ? Pool
            : AquaphobiaSite.Current.stageSet == StageSet.Beach ? Beach
            : AquaphobiaSite.Current.stageSet == StageSet.DeepSea ? DeepSea
            : AquaphobiaSite.Current.stageSet == StageSet.Sharks ? Sharks : Pool;

        public static readonly IReadOnlyList<AquaphobiaStage> Pool = new List<AquaphobiaStage>
        {
            new AquaphobiaStage { id = 1, name = "Watch the pool from a distance", spot = StageSpot.HallFar,
                minDistanceFromWater = 4.5f,
                description = "On the deck about 5 m from the water. Cannot walk closer than 4.5 m.",
                reminder = "You are on the deck, far from the water. You are safe here. You are only looking at the pool." },
            new AquaphobiaStage { id = 2, name = "Approach the pool", spot = StageSpot.HallNear,
                minDistanceFromWater = 2f,
                description = "Can walk to within 2 m of the water.",
                reminder = "You can walk closer if you want, up to 2 metres from the water. The floor is dry, and you can step back whenever you like." },
            new AquaphobiaStage { id = 3, name = "Stand at the edge", spot = StageSpot.PoolEdge,
                minDistanceFromWater = 0f,
                description = "Can stand at the water's edge. The steps stay closed.",
                reminder = "You can stand right at the edge. The steps are closed, so you cannot end up in the water." },
            new AquaphobiaStage { id = 4, name = "Sit at the edge with feet in the water", spot = StageSpot.EdgeSeat,
                sitting = true, feetInWater = true,
                description = "Seated at the edge beside the steps, lower legs in the water (about 0.25 m). The steps stay closed.",
                reminder = "You are sitting at the edge with your feet in calm, shallow water. Notice how it feels. You can stand up and step back whenever you like." },
            new AquaphobiaStage { id = 5, name = "Touch the water", spot = StageSpot.EdgeSeat,
                sitting = true, feetInWater = true, touchInvitation = true,
                description = "Seated at the edge; the patient is invited to reach down and touch the surface.",
                reminder = "If you want to, reach down and touch the water. Notice the temperature and how it moves. Nothing can pull you in." },
            new AquaphobiaStage { id = 6, name = "Stand in ankle-deep water", spot = StageSpot.StepsTop,
                waterDepth = 0.25f,
                description = "The steps can be opened. Wading is limited to the first step (about 0.2 m).",
                reminder = "The first step is about 20 centimetres deep. The steps are solid and the rail is beside you. You can step out at any time." },
            new AquaphobiaStage { id = 7, name = "Wade to knee depth", spot = StageSpot.StepsTop,
                waterDepth = 0.55f,
                description = "Wading limited to the second step (about 0.5 m).",
                reminder = "Knee-deep water, about half a metre. Your feet are on a solid step. Breathe slowly and take your time." },
            new AquaphobiaStage { id = 8, name = "Wade toward waist depth", spot = StageSpot.StepsTop,
                waterDepth = 0.9f,
                description = "Wading limited to the third step (about 0.9 m).",
                reminder = "Up to 90 centimetres deep. You cannot go deeper than this, and the steps are right behind you." },
            new AquaphobiaStage { id = 9, name = "Look into deeper water", spot = StageSpot.StepsTop,
                waterDepth = 1.25f,
                description = "Can stand on the shallow floor (1.2 m) and look toward the deep end. Cannot walk down the slope.",
                reminder = "You are standing on the shallow floor, 1.2 metres deep. You can look toward the deep end, but you cannot walk down the slope." },
            new AquaphobiaStage { id = 10, name = "Deep water holding a float", spot = StageSpot.StepsTop,
                waterDepth = 1.25f, deepWaterFloat = true,
                description = "A float lies by the steps. While holding it the patient can float into the deep end (no floor beneath). The head always stays above water; sinking and diving are impossible.",
                reminder = "Take the float by the steps if you want to go into the deep water. While you hold it, your head always stays above the water. You cannot sink." },
            new AquaphobiaStage { id = 11, name = "Therapist-approved challenge", spot = StageSpot.StepsTop,
                waterDepth = 1.25f, deepWaterFloat = true, submergedView = true,
                description = "Deep water and diving: in the deep end the head rests above the surface; the patient dives under only while holding the dive button and rises again on release (no breath limit, back up automatically after 20 s). The float stays available. Combine with livelier or murkier water only as agreed with the patient.",
                reminder = "This is the step you agreed on with your therapist. In the deep water, hold the dive button to go under and let go to come back up. Nothing can go wrong under the water, and you can return to the steps at any time." },
        };

        /// <summary>
        /// The same hierarchy on a beach (aquaphobia-sea). Spots: Boardwalk (HallFar), dry sand (HallNear), the
        /// waterline (PoolEdge), sitting on the wet sand where the waves run up (EdgeSeat), the waterline beside the float, ready
        /// to walk in (StepsTop). The seabed slopes gently: 0.25 m about 4 m out, 0.55 m at 9 m, 0.9 m at 13 m, 1.25 m at 18 m,
        /// then it drops away, so the depth cap stops the patient at a real standing spot.
        /// </summary>
        public static readonly IReadOnlyList<AquaphobiaStage> Beach = new List<AquaphobiaStage>
        {
            new AquaphobiaStage { id = 1, name = "Watch the sea from the boardwalk", spot = StageSpot.HallFar,
                minDistanceFromWater = 4.5f,
                description = "On the boardwalk at the top of the beach, about 6 m from the waves. Cannot walk closer than 4.5 m.",
                reminder = "You are on the boardwalk, well away from the water. You are safe here. You are only watching the sea." },
            new AquaphobiaStage { id = 2, name = "Walk onto the beach", spot = StageSpot.HallNear,
                minDistanceFromWater = 2f,
                description = "Can walk down the dry sand to within 2 m of where the waves run up.",
                reminder = "You can walk across the sand if you want, up to 2 metres from the waves. The sand is dry, and you can walk back whenever you like." },
            new AquaphobiaStage { id = 3, name = "Stand at the waterline", spot = StageSpot.PoolEdge,
                minDistanceFromWater = 0f,
                description = "Can stand on the wet sand at the water's edge. Cannot walk into the water.",
                reminder = "You can stand right where the waves end. You cannot walk into the water at this step." },
            new AquaphobiaStage { id = 4, name = "Sit at the waterline, waves over the feet", spot = StageSpot.EdgeSeat,
                sitting = true, feetInWater = true,
                description = "Seated on the wet sand; the end of each wave runs over the feet and back. Cannot walk into the water.",
                reminder = "You are sitting on the sand. The end of each wave runs over your feet and slides back. Notice how it feels. You can stand up and walk back whenever you like." },
            new AquaphobiaStage { id = 5, name = "Touch the water", spot = StageSpot.EdgeSeat,
                sitting = true, feetInWater = true, touchInvitation = true,
                description = "Seated at the waterline; the patient is invited to reach down and touch the water as a wave comes in.",
                reminder = "If you want to, reach down and touch the water when a wave comes in. Notice the temperature and how it moves. The waves here are tiny." },
            new AquaphobiaStage { id = 6, name = "Stand in ankle-deep water", spot = StageSpot.StepsTop,
                waterDepth = 0.25f,
                description = "Can walk into the shallows up to about 0.25 m (a few metres out).",
                reminder = "The water here is only ankle deep. The sand under your feet is firm and flat. You can walk back out at any time." },
            new AquaphobiaStage { id = 7, name = "Wade to knee depth", spot = StageSpot.StepsTop,
                waterDepth = 0.55f,
                description = "Wading limited to about 0.55 m.",
                reminder = "Knee-deep water, about half a metre. The beach is right behind you. Breathe slowly and take your time." },
            new AquaphobiaStage { id = 8, name = "Wade toward waist depth", spot = StageSpot.StepsTop,
                waterDepth = 0.9f,
                description = "Wading limited to about 0.9 m.",
                reminder = "Up to 90 centimetres deep. You cannot go deeper than this, and the beach is behind you." },
            new AquaphobiaStage { id = 9, name = "Look out over deeper water", spot = StageSpot.StepsTop,
                waterDepth = 1.25f,
                description = "Can wade out to chest depth (1.25 m) by the buoy line and look out to where the seabed drops away. Cannot go deeper.",
                reminder = "You are standing on firm sand, 1.25 metres deep. You can look out to the open sea, but you cannot go deeper." },
            new AquaphobiaStage { id = 10, name = "Deep water holding a float", spot = StageSpot.StepsTop,
                waterDepth = 1.25f, deepWaterFloat = true,
                description = "A float lies on the sand at the waterline. While holding it the patient can float out past the buoys where they cannot stand. The head always stays above water; sinking and diving are impossible.",
                reminder = "Take the float from the sand if you want to go into the deep water. While you hold it, your head always stays above the water. You cannot sink." },
            new AquaphobiaStage { id = 11, name = "Therapist-approved challenge", spot = StageSpot.StepsTop,
                waterDepth = 1.25f, deepWaterFloat = true, submergedView = true,
                description = "Deep sea water and diving: out of standing depth the head rests above the surface; the patient dives under only while holding the dive button and rises again on release (no breath limit, back up automatically after 20 s). The float stays available. Combine with bigger waves or murkier water only as agreed with the patient.",
                reminder = "This is the step you agreed on with your therapist. In the deep water, hold the dive button to go under and let go to come back up. Nothing can go wrong under the water, and you can walk back to the beach at any time." },
        };

        /// <summary>
        /// Thalassophobia (thalassophobia-deep-sea): a swim platform moored far out at sea, open water all around
        /// and the seabed far below (its depth is a separate setting, seaDepth). Spots: the middle of the deck
        /// (HallFar), near the open front edge (HallNear), at the edge (PoolEdge), seated at the edge with the legs
        /// over the water (EdgeSeat), the top of the swim steps (StepsTop). The steps go down 0.2, 0.5 and 0.9 m to a
        /// landing 1.2 m deep; past the landing there is no floor in reach.
        /// </summary>
        public static readonly IReadOnlyList<AquaphobiaStage> DeepSea = new List<AquaphobiaStage>
        {
            new AquaphobiaStage { id = 1, name = "Watch the open sea from the middle of the platform", spot = StageSpot.HallFar,
                minDistanceFromWater = 4.5f,
                description = "In the middle of the deck, about 6 m from the open edge; railings on the other sides. Cannot walk closer than 4.5 m.",
                reminder = "You are standing on a solid platform, well away from the edge. You are safe here. You are only looking at the sea." },
            new AquaphobiaStage { id = 2, name = "Walk toward the edge", spot = StageSpot.HallNear,
                minDistanceFromWater = 2f,
                description = "Can walk to within 2 m of the open edge and see the water around the platform.",
                reminder = "You can walk closer if you want, up to 2 metres from the edge. The deck is firm and you can step back whenever you like." },
            new AquaphobiaStage { id = 3, name = "Stand at the edge and look down", spot = StageSpot.PoolEdge,
                minDistanceFromWater = 0f,
                description = "Can stand at the edge and look down into the deep water. The swim steps stay closed.",
                reminder = "You can stand at the edge and look down into the water. The steps are closed, so you cannot end up in the water." },
            new AquaphobiaStage { id = 4, name = "Sit at the edge, feet in the water", spot = StageSpot.EdgeSeat,
                sitting = true, feetInWater = true,
                description = "Seated at the edge with the lower legs in the water, deep water beneath. The steps stay closed.",
                reminder = "You are sitting on the deck with your feet in the water. The deck holds you. You can pull your feet up and stand whenever you like." },
            new AquaphobiaStage { id = 5, name = "Touch the water", spot = StageSpot.EdgeSeat,
                sitting = true, feetInWater = true, touchInvitation = true,
                description = "Seated at the edge; the patient is invited to reach down and touch the surface.",
                reminder = "If you want to, reach down and touch the water. Notice the temperature and how it moves. Nothing can pull you in." },
            new AquaphobiaStage { id = 6, name = "First swim step (ankle deep)", spot = StageSpot.StepsTop,
                waterDepth = 0.25f,
                description = "The swim steps can be opened. Limited to the first step (about 0.2 m).",
                reminder = "The first step is about 20 centimetres under the water. The steps are solid and the handrail is beside you. You can climb back up at any time." },
            new AquaphobiaStage { id = 7, name = "Knee deep on the steps", spot = StageSpot.StepsTop,
                waterDepth = 0.55f,
                description = "Limited to the second step (about 0.5 m).",
                reminder = "Knee-deep, about half a metre. Your feet are on a solid step and the platform is right behind you." },
            new AquaphobiaStage { id = 8, name = "Waist deep on the steps", spot = StageSpot.StepsTop,
                waterDepth = 0.9f,
                description = "Limited to the third step (about 0.9 m). Deep water starts just past the steps.",
                reminder = "Up to 90 centimetres deep. You cannot go further down, and the steps are right behind you." },
            new AquaphobiaStage { id = 9, name = "Stand on the landing over deep water", spot = StageSpot.StepsTop,
                waterDepth = 1.25f,
                description = "Can stand on the landing at the foot of the steps (1.2 m), with open deep water in front and below. Cannot step off it.",
                reminder = "You are standing on the landing, 1.2 metres deep. The deep water is in front of you, but you cannot step off the landing." },
            new AquaphobiaStage { id = 10, name = "Float over the deep water holding a float", spot = StageSpot.StepsTop,
                waterDepth = 1.25f, deepWaterFloat = true,
                description = "A float lies by the steps. While holding it the patient can float out over the deep sea. The head always stays above water; sinking and diving are impossible.",
                reminder = "Take the float by the steps if you want to go out over the deep water. While you hold it, your head always stays above the water. You cannot sink." },
            new AquaphobiaStage { id = 11, name = "Therapist-approved challenge", spot = StageSpot.StepsTop,
                waterDepth = 1.25f, deepWaterFloat = true, submergedView = true,
                description = "Looking down into the depth and diving: away from the steps the head rests above the surface; the patient goes under only while holding the dive button and rises on release (no breath limit, back up automatically after 20 s). Combine with a deeper sea, murkier water or dimmer light only as agreed with the patient.",
                reminder = "This is the step you agreed on with your therapist. Hold the dive button to look down into the deep water and let go to come back up. Nothing can go wrong under the water, and the steps are always close." },
        };

        /// <summary>
        /// Squalophobia (squalophobia-sharks): an aquarium, then the open sea. Pictures first, then live sharks
        /// behind thick glass (small and far, then larger and closer), a glass tunnel through the tank, and finally
        /// the beach with a shark's fin far out at sea. There is never any contact: every stage sets how close a
        /// shark may come, SharkDirector keeps every shark beyond it, and the patient only wades in the shallows.
        /// </summary>
        public static readonly IReadOnlyList<AquaphobiaStage> Sharks = new List<AquaphobiaStage>
        {
            new AquaphobiaStage { id = 1, name = "Look at pictures of sharks", spot = StageSpot.Pictures, sharkMode = SharkMode.Pictures,
                description = "In the aquarium's entrance corridor, in front of large photographs and drawings of sharks. No live sharks.",
                reminder = "These are only pictures. You can look at them for as long as you like, and look away whenever you want." },
            new AquaphobiaStage { id = 2, name = "Small sharks far away behind glass", spot = StageSpot.TankFar, sharkMode = SharkMode.Tank,
                sharkCount = 2, sharkSize = "SMALL", sharkDistance = 8f,
                description = "In the aquarium hall, about 6 m from the tank. Two small sharks (about 1.3 m) swim at the back of the tank, never closer than 8 m.",
                reminder = "The sharks are behind thick glass, far from you. They cannot reach you. Watch them swim if you can." },
            new AquaphobiaStage { id = 3, name = "Small sharks closer to the glass", spot = StageSpot.TankNear, sharkMode = SharkMode.Tank,
                sharkCount = 3, sharkSize = "SMALL", sharkDistance = 3f,
                description = "At the tank's glass. Small sharks may swim up to 3 m from the patient.",
                reminder = "You are at the glass. The sharks stay on the other side of it and never come closer than 3 metres." },
            new AquaphobiaStage { id = 4, name = "Larger sharks behind glass", spot = StageSpot.TankFar, sharkMode = SharkMode.Tank,
                sharkCount = 3, sharkSize = "MEDIUM", sharkDistance = 5f,
                description = "Back from the tank. Larger sharks (about 2.2 m), never closer than 5 m.",
                reminder = "These sharks are bigger, and they are still behind the glass and far from you. You are safe here." },
            new AquaphobiaStage { id = 5, name = "Larger sharks close to the glass", spot = StageSpot.TankNear, sharkMode = SharkMode.Tank,
                sharkCount = 4, sharkSize = "MEDIUM", sharkDistance = 2f,
                description = "At the glass. Larger sharks may pass 2 m from the patient, on the other side of the glass.",
                reminder = "The sharks pass close to the glass, but they cannot come through it. Notice how calmly they swim." },
            new AquaphobiaStage { id = 6, name = "Walk through the shark tunnel", spot = StageSpot.Tunnel, sharkMode = SharkMode.Tunnel,
                sharkCount = 4, sharkSize = "MEDIUM", sharkDistance = 1.8f,
                description = "Inside the glass tunnel through the tank. Sharks swim around and over the tunnel, never closer than 1.8 m.",
                reminder = "You are in a glass tunnel. The sharks swim around it, outside the glass. You can walk back out whenever you like." },
            new AquaphobiaStage { id = 7, name = "Big sharks over the tunnel", spot = StageSpot.Tunnel, sharkMode = SharkMode.Tunnel,
                sharkCount = 5, sharkSize = "LARGE", sharkDistance = 1.2f,
                description = "In the tunnel with large sharks (about 3.4 m) passing over and beside it, never closer than 1.2 m (always outside the glass).",
                reminder = "Big sharks are swimming over the tunnel. The glass is strong and they always stay outside it." },
            new AquaphobiaStage { id = 8, name = "Watch a shark's fin far out at sea", spot = StageSpot.PoolEdge, sharkMode = SharkMode.Sea,
                sharkCount = 1, sharkSize = "LARGE", sharkDistance = 80f,
                description = "On a calm beach at the waterline. A shark's fin moves slowly far out at sea, never closer than 80 m. The patient stays on the sand.",
                reminder = "The shark is far out at sea, and you are on the sand. It is not coming toward you." },
            new AquaphobiaStage { id = 9, name = "Stand knee-deep in the sea, fin far out", spot = StageSpot.StepsTop, sharkMode = SharkMode.Sea,
                sharkCount = 1, sharkSize = "LARGE", sharkDistance = 50f, waterDepth = 0.55f,
                description = "Can wade knee-deep (about 0.55 m) in calm water. The fin stays at least 50 m away.",
                reminder = "You are standing in calm, shallow water. The shark is far away and stays far away. The beach is right behind you." },
            new AquaphobiaStage { id = 10, name = "Waist-deep while a shark passes at a distance", spot = StageSpot.StepsTop, sharkMode = SharkMode.Sea,
                sharkCount = 1, sharkSize = "LARGE", sharkDistance = 25f, waterDepth = 0.9f,
                description = "Can wade toward waist depth (about 0.9 m). A shark swims past at least 25 m away, fin above the surface. No contact, ever.",
                reminder = "This is the step you agreed on with your therapist. The shark passes by at a distance and keeps going. You can walk back to the beach at any time." },
        };

        public static AquaphobiaStage Get(int id)
        {
            foreach (var s in All) if (s.id == id) return s;
            return null;
        }

        /// <summary>Closest stage to a configuration asset, so the dashboard shows a meaningful starting stage.</summary>
        public static int InferFrom(ExposureConfiguration c)
        {
            if (c == null) return 1;
            // free swimming/diving is beyond the hierarchy: report the highest stage so any stage command lowers it
            if (c.SwimmingEnabled || c.immersionMode == CameraImmersionMode.AllowSubmergedView) return 11;
            if (!c.WaterEntryEffectivelyAllowed)
            {
                if (c.minDistanceFromWater >= 4f) return 1;
                if (c.minDistanceFromWater >= 1.5f) return 2;
                return 3;
            }
            if (c.maxWadingDepth <= 0.3f) return 6;
            if (c.maxWadingDepth <= 0.6f) return 7;
            if (c.maxWadingDepth <= 0.95f) return 8;
            return 9;
        }
    }
}
