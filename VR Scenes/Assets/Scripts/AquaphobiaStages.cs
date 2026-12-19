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
        StepsTop        // top of the entry steps, still on the deck
    }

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

        public bool AllowsWaterEntry => waterDepth > 0.001f;

        public static readonly IReadOnlyList<AquaphobiaStage> All = new List<AquaphobiaStage>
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
