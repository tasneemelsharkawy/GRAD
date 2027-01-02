// Aquaphobia pool water (URP, Forward and Forward+, single-pass stereo for Meta Quest).
//
// Seen from above: refraction of the pool floor through the opaque texture, depth-based colour absorption,
// caustics, a Fresnel reflection of the hall from the reflection probes (box projected, so walls, windows and
// ceiling panels line up), and specular glints of the sun and every ceiling light.
// Seen from below: Snell's window (the bright hall overhead inside ~48 degrees) and total internal reflection
// outside it, so the surface reads as water rather than glass.
// Ripples come from a generated tileable normal map (_NormalMap, set by WaterLook at runtime) sampled twice at
// different scales and directions, with an analytic fallback when no map is assigned.
Shader "Aquaphobia/AquaWater"
{
    Properties
    {
        _ShallowColor ("Shallow Colour", Color) = (0.08, 0.42, 0.55, 1)
        _DeepColor ("Deep Colour", Color) = (0.008, 0.035, 0.09, 1)
        _UnderColor ("Underside Colour", Color) = (0.03, 0.18, 0.26, 1)
        _Dye ("Dyed Water (0 = natural)", Range(0, 1)) = 0
        _ReflectionTint ("Reflection Tint", Color) = (0, 0, 0, 1)
        [NoScaleOffset] _ReflectionCube ("Reflection Cubemap (legacy, unused)", Cube) = "" {}
        _WaterAlbedo ("Water Albedo", 2D) = "white" {}
        _AlbedoStrength ("Albedo Detail", Range(0, 0.4)) = 0.18
        [NoScaleOffset] _NormalMap ("Ripple Normal Map", 2D) = "bump" {}
        _NormalTiling ("Ripple Tiling (m)", Float) = 3.5
        _Clarity ("Clarity", Range(0, 1)) = 0.85
        _Reflectivity ("Reflectivity", Range(0, 1)) = 0.5
        _WaveStrength ("Ripple Strength", Range(0, 1)) = 0.25
        _WaveScale ("Ripple Scale", Float) = 1.0
        _WaveSpeed ("Ripple Speed", Float) = 0.5
        _RefractionStrength ("Refraction", Range(0, 0.1)) = 0.03
        _CausticStrength ("Caustics", Range(0, 2)) = 0.5
        _SpecularStrength ("Light Glints", Range(0, 4)) = 1.4
        _Gloss ("Surface Gloss", Range(0.5, 1)) = 0.93
        _WaterLevelY ("Water Level Y (caustics pass)", Float) = -0.15
        _CausticScale ("Caustic Pattern Size (m)", Float) = 2.2
        [Header(Open sea)]
        _SwellHeight ("Swell Height (m, 0 = flat pool)", Range(0, 1.5)) = 0
        _SwellLength ("Swell Wavelength (m)", Float) = 16
        _ShoreZ ("Shoreline World Z", Float) = -10000
        _FoamStrength ("Shore Foam", Range(0, 1)) = 0
        _BreakerHeight ("Breaking Wave Height (m, 0 = none)", Range(0, 1.5)) = 0
        _BreakerPeriod ("Breaking Wave Period (s)", Float) = 7.5
        _BreakerLength ("Breaking Wave Spacing (m)", Float) = 16
        _ShoreBend ("Curved Shoreline (beach)", Range(0, 1)) = 0
    }

    SubShader
    {
        Tags { "RenderType" = "Transparent" "Queue" = "Transparent" "RenderPipeline" = "UniversalPipeline" }

        HLSLINCLUDE
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

            CBUFFER_START(UnityPerMaterial)
                half4 _ShallowColor;
                half4 _DeepColor;
                half4 _UnderColor;
                half4 _ReflectionTint;
                half _Dye;
                float4 _WaterAlbedo_ST;
                half _AlbedoStrength;
                float _NormalTiling;
                half _Clarity;
                half _Reflectivity;
                half _WaveStrength;
                half _WaveScale;
                half _WaveSpeed;
                half _RefractionStrength;
                half _CausticStrength;
                half _SpecularStrength;
                half _Gloss;
                float _WaterLevelY;
                float _CausticScale;
                float _SwellHeight;
                float _SwellLength;
                float _ShoreZ;
                half _FoamStrength;
                float _BreakerHeight;
                float _BreakerPeriod;
                float _BreakerLength;
                float _ShoreBend;
            CBUFFER_END

            // The beach's shoreline curves out to sea towards the headlands (BeachShape.ShoreOffset, same numbers).
            float ShoreCurve(float x)
            {
                float u = clamp(x / 70.0, -1.3, 1.3);
                float wobble = (sin(x * 0.083 + 0.7) + 1.5 * sin(x * 0.031 + 2.1) + 2.5) * 0.6 * smoothstep(8.0, 30.0, abs(x));
                return 9.0 * u * u + wobble;
            }

            // metres out to sea from the shoreline
            float ShoreDist(float2 p) { return p.y - _ShoreZ - _ShoreBend * ShoreCurve(p.x); }

            // Open-sea swell rolling in towards the shore (-Z): three long waves. Returns the height and its slope.
            // It fades out over the last metres before the shoreline, so the water meets the sand exactly.
            float SeaSwell(float2 p, float t, out float2 grad)
            {
                grad = 0;
                if (_SwellHeight <= 0.0001) return 0;
                float L = max(2.0, _SwellLength);
                float shore = saturate(ShoreDist(p) / 10.0);
                float amp = _SwellHeight * 0.5 * shore;
                float2 dirs[3] = { normalize(float2(0.25, -1.0)), normalize(float2(-0.55, -1.0)), normalize(float2(0.9, -1.0)) };
                float lens[3] = { 1.0, 0.53, 0.31 };
                float amps[3] = { 0.62, 0.26, 0.12 };
                float h = 0;
                [unroll] for (int i = 0; i < 3; i++)
                {
                    float k = 6.2831853 / (L * lens[i]);
                    float w = sqrt(9.81 * k);                       // deep-water dispersion: long waves travel faster
                    float ph = dot(p, dirs[i]) * k - w * t;
                    h += amps[i] * amp * sin(ph);
                    grad += dirs[i] * (amps[i] * amp * k * cos(ph));
                }
                return h;
            }

            // Waves breaking on the beach: a train of crests rolling in towards the shoreline (-Z), one every
            // _BreakerPeriod seconds, every crest a slightly different size. They grow as the seabed shoals, their
            // shoreward face steepens, they break into whitewater about 4-9 m out and run out as the swash on the sand
            // (BeachSwash uses the same timing). Mirrored on the CPU in WaterController.BreakerAt.
            float BreakerHash(float n) { return frac(sin(n * 12.9898) * 43758.5453); }

            float Breaker(float2 p, float t, out float foam)
            {
                foam = 0;
                if (_BreakerHeight <= 0.0001) return 0;
                // distance from the shoreline, with curved crest lines whose bend drifts slowly
                float d = ShoreDist(p) + sin(p.x * 0.045) * 1.2 + sin(p.x * 0.11 + 1.3) * 0.4 + sin(p.x * 0.021 + t * 0.045) * 1.8;
                if (d < 0.0 || d > 30.0) return 0;
                float L = max(4.0, _BreakerLength);
                float P = max(3.0, _BreakerPeriod);
                float u = d / L + t / P;
                float v = frac(u);                                   // 0 at a crest, rising seawards
                float id = floor(u) + (v > 0.85 ? 1.0 : 0.0);        // the crest this point belongs to
                // each wave peaks in different places along its crest, so it breaks in sections, not one straight line
                float peaks = saturate(0.55 + 0.3 * sin(p.x * 0.05 + id * 2.39) + 0.25 * sin(p.x * 0.13 - id * 1.7));
                float size = (0.7 + 0.6 * BreakerHash(id)) * lerp(0.1, 1.2, peaks * peaks);
                float breaking = smoothstep(9.0, 4.0, d);
                float front = lerp(0.14, 0.06, breaking);            // the shoreward face gets steeper
                float shape = v < 1.0 - front ? pow(1.0 - v / (1.0 - front), 2.2) : smoothstep(1.0 - front, 1.0, v);
                float amp = _BreakerHeight * size * smoothstep(28.0, 10.0, d) * smoothstep(0.3, 3.5, d)
                          * (1.0 + 0.35 * smoothstep(10.0, 4.0, d));
                // whitewater: the curling face and a trail behind each breaking crest, then broken foam inshore
                float crest = smoothstep(1.0 - front * 1.3, 1.0, v) + (1.0 - smoothstep(0.0, 0.25, v));
                foam = saturate(breaking * crest * size * smoothstep(0.3, 2.0, d)
                       + smoothstep(4.5, 0.8, d) * 0.55 * (1.0 - smoothstep(0.0, 0.6, v)));
                return amp * shape;
            }

            float BreakerHeightOnly(float2 p, float t) { float f; return Breaker(p, t, f); }

            // Tileable caustic web (after joltz0r's well-known "Tileable Water Caustic"): uv in pattern tiles.
            float CausticPattern(float2 uv, float time)
            {
                const float TAU = 6.28318530718;
                float2 p = frac(uv) * TAU - 250.0;
                float2 i = p;
                float c = 1.0;
                const float inten = 0.005;
                [unroll] for (int n = 0; n < 4; n++)
                {
                    float t = time * (1.0 - (3.5 / float(n + 1)));
                    i = p + float2(cos(t - i.x) + sin(t + i.y), sin(t - i.y) + cos(t + i.x));
                    c += 1.0 / length(float2(p.x / (sin(i.x + t) / inten), p.y / (cos(i.y + t) / inten)));
                }
                c /= 4.0;
                c = 1.17 - pow(abs(c), 1.4);
                return saturate(pow(abs(c), 6.0) * 1.2);
            }
        ENDHLSL

        Pass
        {
            Name "ForwardLit"
            Tags { "LightMode" = "UniversalForward" }

            Blend SrcAlpha OneMinusSrcAlpha
            ZWrite Off
            Cull Off

            HLSLPROGRAM
            #pragma target 3.5
            #pragma vertex vert
            #pragma fragment frag

            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE _MAIN_LIGHT_SHADOWS_SCREEN
            #pragma multi_compile _ _ADDITIONAL_LIGHTS_VERTEX _ADDITIONAL_LIGHTS
            #pragma multi_compile_fragment _ _SHADOWS_SOFT _SHADOWS_SOFT_LOW _SHADOWS_SOFT_MEDIUM _SHADOWS_SOFT_HIGH
            #pragma multi_compile_fragment _ _REFLECTION_PROBE_BLENDING
            #pragma multi_compile_fragment _ _REFLECTION_PROBE_BOX_PROJECTION
            #pragma multi_compile_fragment _ _REFLECTION_PROBE_ATLAS
            #pragma multi_compile _ _CLUSTER_LIGHT_LOOP
            #pragma multi_compile _ _LIGHT_LAYERS
            #pragma multi_compile _ META_QUEST_LIGHTUNROLL
            #include_with_pragmas "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Fog.hlsl"
            #pragma multi_compile_instancing

            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareDepthTexture.hlsl"
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareOpaqueTexture.hlsl"


            TEXTURE2D(_WaterAlbedo);  SAMPLER(sampler_WaterAlbedo);
            TEXTURE2D(_NormalMap);    SAMPLER(sampler_NormalMap);
            float4 _NormalMap_TexelSize;

            struct Attributes
            {
                float4 positionOS : POSITION;
                float2 uv : TEXCOORD0;
                UNITY_VERTEX_INPUT_INSTANCE_ID
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float3 positionWS : TEXCOORD0;
                float4 screenPos  : TEXCOORD1;
                float2 uv         : TEXCOORD2;
                half   fogFactor  : TEXCOORD3;
                UNITY_VERTEX_OUTPUT_STEREO
            };

            Varyings vert(Attributes IN)
            {
                Varyings OUT;
                UNITY_SETUP_INSTANCE_ID(IN);
                ZERO_INITIALIZE(Varyings, OUT);
                UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(OUT);
                OUT.positionWS = TransformObjectToWorld(IN.positionOS.xyz);
                float2 swellGrad;
                OUT.positionWS.y += SeaSwell(OUT.positionWS.xz, _Time.y, swellGrad) + BreakerHeightOnly(OUT.positionWS.xz, _Time.y);
                OUT.positionCS = TransformWorldToHClip(OUT.positionWS);
                OUT.screenPos = ComputeScreenPos(OUT.positionCS);
                OUT.uv = TRANSFORM_TEX(IN.uv, _WaterAlbedo);
                OUT.fogFactor = ComputeFogFactor(OUT.positionCS.z);
                return OUT;
            }

            // ---------------------------------------------------------------- ripples

            float2 WaveGrad(float2 p, float2 dir, float freq, float speed, float amp, float t)
            {
                float phase = dot(p, dir) * freq + t * speed;
                return dir * (cos(phase) * amp * freq);
            }

            // slow, broad swell shared by both paths (very low amplitude: a calm indoor pool)
            float2 SwellGrad(float2 p, float t)
            {
                float2 g = 0;
                g += WaveGrad(p, normalize(float2(1.0, 0.35)), 0.55, 0.9, 0.020, t);
                g += WaveGrad(p, normalize(float2(-0.45, 1.0)), 0.83, 1.2, 0.014, t);
                return g;
            }

            float3 RippleNormal(float2 p, float dist)
            {
                float t = _Time.y * _WaveSpeed;
                float s = max(0.2, _WaveScale);
                float strength = _WaveStrength;
                // fewer, softer ripples in the distance: no shimmering stripes in a headset
                float far = saturate(dist / 30.0);
                strength *= lerp(1.0, 0.35, far);

                float2 g = SwellGrad(p, t) * 2.0;
                float2 seaGrad;
                SeaSwell(p, _Time.y, seaGrad);
                if (_NormalMap_TexelSize.z > 4.0)
                {
                    float tile = max(0.5, _NormalTiling) / s;
                    float2 uvA = p / tile + float2(0.031, 0.017) * t;
                    float2 uvB = p / (tile * 0.43) + float2(-0.021, 0.037) * t * 1.3;
                    float2 nA = UnpackNormal(SAMPLE_TEXTURE2D(_NormalMap, sampler_NormalMap, uvA)).xy;
                    float2 nB = UnpackNormal(SAMPLE_TEXTURE2D(_NormalMap, sampler_NormalMap, uvB)).xy;
                    g += (nA * 0.9 + nB * lerp(0.5, 0.15, far)) * 0.45;
                }
                else
                {
                    g += WaveGrad(p, normalize(float2(0.7, -0.8)), 3.7 * s, 3.1, 0.012, t);
                    g += WaveGrad(p, normalize(float2(-1.0, -0.5)), 7.3 * s, 4.7, 0.006, t);
                }
                g *= strength * 1.5;
                g += seaGrad;   // the open-sea swell is real geometry: its slope is not scaled by the ripple setting
                if (_BreakerHeight > 0.0001)
                {
                    const float e = 0.12;
                    float h0 = BreakerHeightOnly(p, _Time.y);
                    g += float2(BreakerHeightOnly(p + float2(e, 0), _Time.y) - h0, BreakerHeightOnly(p + float2(0, e), _Time.y) - h0) / e;
                }
                return normalize(float3(-g.x, 1.0, -g.y));
            }

            float3 ScenePosition(float2 uv)
            {
                float d = SampleSceneDepth(uv);
                #if !UNITY_REVERSED_Z
                    d = lerp(UNITY_NEAR_CLIP_VALUE, 1, d);
                #endif
                return ComputeWorldSpacePosition(uv, d, UNITY_MATRIX_I_VP);
            }

            // ---------------------------------------------------------------- lights on the surface

            half3 Glint(Light light, float3 N, float3 V, half power)
            {
                float3 H = SafeNormalize(light.direction + V);
                half nh = saturate(dot(N, H));
                // sharp sparkle, brightness capped: an uncapped highlight saturated to white and bloom turned it into blobs
                half spec = min(pow(nh, power) * (1.0 + power * 0.004), 2.5);
                return light.color * (spec * light.distanceAttenuation * light.shadowAttenuation);
            }

            half3 SurfaceLights(float3 positionWS, float3 N, float3 V, float2 screenUV)
            {
                half power = exp2(lerp(6.0, 11.0, _Gloss));   // 64 .. 2048
                half3 sum = 0;

                Light mainLight = GetMainLight(TransformWorldToShadowCoord(positionWS));
                sum += Glint(mainLight, N, V, power);

                #if defined(_ADDITIONAL_LIGHTS)
                    InputData inputData = (InputData)0;
                    inputData.positionWS = positionWS;
                    inputData.normalizedScreenSpaceUV = screenUV;
                    uint pixelLightCount = GetAdditionalLightsCount();
                    #if USE_CLUSTER_LIGHT_LOOP
                    [loop] for (uint lightIndex = 0; lightIndex < min(URP_FP_DIRECTIONAL_LIGHTS_COUNT, MAX_VISIBLE_LIGHTS); lightIndex++)
                    {
                        Light l = GetAdditionalLight(lightIndex, positionWS, half4(1, 1, 1, 1));
                        sum += Glint(l, N, V, power);
                    }
                    #endif
                    LIGHT_LOOP_BEGIN(pixelLightCount)
                        Light l = GetAdditionalLight(lightIndex, positionWS, half4(1, 1, 1, 1));
                        sum += Glint(l, N, V, power);
                    LIGHT_LOOP_END
                #endif
                return min(sum * _SpecularStrength, 2.0);
            }

            // ---------------------------------------------------------------- fragment

            half4 frag(Varyings IN, FRONT_FACE_TYPE face : FRONT_FACE_SEMANTIC) : SV_Target
            {
                UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(IN);
                bool front = IS_FRONT_VFACE(face, true, false);
                float3 camPos = GetCameraPositionWS();
                float dist = distance(camPos, IN.positionWS);
                float3 V = normalize(camPos - IN.positionWS);
                float3 N = RippleNormal(IN.positionWS.xz, dist);
                float2 screenUV = IN.screenPos.xy / IN.screenPos.w;

                // ------------------------------------------------ seen from below
                if (!front)
                {
                    float3 Nd = -N;                                   // surface normal facing the swimmer
                    float cosI = saturate(dot(Nd, V));
                    // Snell's window: critical angle for water ~48.6 deg (cos ~0.66)
                    float window = smoothstep(0.60, 0.72, cosI);
                    float2 uvR = screenUV + N.xz * (_RefractionStrength * 2.5);
                    half3 sky = SampleSceneColor(uvR) * 1.15;
                    half3 tir = _UnderColor.rgb * lerp(0.9, 1.6, _Clarity);   // mirrors the lit floor and walls
                    tir *= 1.0 + 0.25 * saturate(N.x * 6.0 + N.z * 4.0); // the mirrored surface still ripples
                    half3 col = lerp(tir, lerp(tir, sky, 0.85), window);
                    col += SurfaceLights(IN.positionWS, -Nd, V, screenUV) * 0.25 * window;
                    col = MixFog(col, IN.fogFactor);
                    return half4(col, 1.0);
                }

                // ------------------------------------------------ seen from above
                // refraction grows with the water depth behind the surface: shallow water barely bends the tiles
                float depth0 = max(0.0, IN.positionWS.y - ScenePosition(screenUV).y);
                float2 uvR = screenUV + N.xz * _RefractionStrength * saturate(0.25 + depth0 * 0.6);
                float3 scenePos = ScenePosition(uvR);
                // do not refract in things that are in front of the water surface
                if (distance(camPos, scenePos) < dist)
                {
                    uvR = screenUV;
                    scenePos = ScenePosition(uvR);
                }

                float below = step(scenePos.y, IN.positionWS.y + 0.001);
                float thickness = distance(scenePos, IN.positionWS) * below;

                half3 refracted = SampleSceneColor(uvR);   // already lit by the caustics pass on the pool surfaces

                // absorption: red fades first, so deep water looks blue-green. Clarity sets how fast.
                float absorb = lerp(2.2, 0.32, _Clarity);   // pool water is very clear; murk comes from the colours
                // dyed water hides its natural blue: every colour fades alike, and sooner
                absorb += _Dye * 1.1;
                float3 T = exp(-thickness * absorb * lerp(float3(1.0, 0.72, 0.48), float3(1.0, 1.0, 1.0), _Dye));
                half3 tint = lerp(_ShallowColor.rgb, _DeepColor.rgb, saturate(thickness / 4.5));
                half3 body = refracted * T + tint * (1.0 - T);
                half3 albedo = SAMPLE_TEXTURE2D(_WaterAlbedo, sampler_WaterAlbedo, IN.uv).rgb;
                half3 albedoVariation = albedo / half3(0.41, 0.78, 0.80);
                body *= lerp(1.0, albedoVariation, _AlbedoStrength);

                // reflection of the hall from the reflection probes (box projected)
                float3 R = reflect(-V, N);
                half perceptualRoughness = (1.0 - _Gloss) * 0.6;
                half3 env = GlossyEnvironmentReflection(R, IN.positionWS, perceptualRoughness, 1.0h, screenUV) + _ReflectionTint.rgb;
                env = lerp(env, env * (_ShallowColor.rgb + 0.15), _Dye * 0.8);
                float NoV = saturate(dot(N, V));
                float fres = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);
                float weight = saturate(fres * lerp(0.65, 1.35, _Reflectivity));
                half3 col = lerp(body, env, weight);

                // a breaking wave's face is thin water lit from behind: it glows green-blue, not dark
                float breakFoam = 0;
                float breakH = Breaker(IN.positionWS.xz, _Time.y, breakFoam);
                if (_BreakerHeight > 0.0001)
                {
                    // the whole raised face glows, not only its top (sqrt): no dark band along the crest
                    float lift = sqrt(saturate(breakH / max(0.05, 0.7 * _BreakerHeight)));
                    Light sunB = GetMainLight();
                    half3 glow = _ShallowColor.rgb * 1.9 * (0.6 + 0.4 * sunB.color) + half3(0.03, 0.08, 0.06);
                    col = lerp(col, glow, lift * 0.72);
                }

                // light glints, a touch of brightness along the walls where the water is thin
                col += SurfaceLights(IN.positionWS, N, V, screenUV) * (0.35 + 0.65 * fres);
                col += (1.0 - saturate(thickness / 0.12)) * below * 0.05;

                // open sea: lacy foam where the water thins out over the sand at the shoreline
                if (_FoamStrength > 0.001)
                {
                    float shoreFade = saturate(1.0 - ShoreDist(IN.positionWS.xz) / 6.0);
                    float thin = 1.0 - saturate(thickness / 0.07);
                    float2 fuv = IN.positionWS.xz * 0.35 + float2(0.0, _Time.y * 0.05);
                    float lace = 0.5;
                    if (_NormalMap_TexelSize.z > 4.0)
                    {
                        float2 n1 = UnpackNormal(SAMPLE_TEXTURE2D(_NormalMap, sampler_NormalMap, fuv)).xy;
                        float2 n2 = UnpackNormal(SAMPLE_TEXTURE2D(_NormalMap, sampler_NormalMap, fuv * 2.3 + 0.37)).xy;
                        lace = saturate(0.5 + (n1.x + n2.y) * 1.6);
                    }
                    float pulse = 0.65 + 0.35 * sin(_Time.y * 0.9 + IN.positionWS.x * 0.15);
                    float foam = saturate(thin * shoreFade * pulse * 1.3 - (1.0 - lace) * 1.1) * _FoamStrength;
                    // whitewater of the breaking waves, broken up by the same lace
                    foam = max(foam, saturate(breakFoam * (0.45 + 0.75 * lace) - 0.08));   // dense whitewater, mottled
                    Light sunL = GetMainLight();
                    half3 foamCol = sunL.color * (0.55 * saturate(sunL.direction.y + 0.2)) + half3(0.42, 0.45, 0.48);
                    col = lerp(col, foamCol, foam);
                }

                col = MixFog(col, IN.fogFactor);
                return half4(col, 1.0);
            }
            ENDHLSL
        }

        // Caustics on the pool floor, walls and steps. Used through a second material (queue 2050, this pass only)
        // added to the pool surfaces by AquaphobiaLook; on the water surface itself every fragment is discarded.
        // Rendered with the opaques, so the water above sees it through refraction and a swimmer sees it directly.
        Pass
        {
            Name "Caustics"
            Tags { "LightMode" = "SRPDefaultUnlit" }

            Blend DstColor One      // brightens the lit tiles in proportion to their colour
            ZWrite Off
            ZTest LEqual
            Offset -1, -1
            Cull Back

            HLSLPROGRAM
            #pragma target 3.5
            #pragma vertex vertC
            #pragma fragment fragC
            #include_with_pragmas "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Fog.hlsl"
            #pragma multi_compile_instancing

            struct AttributesC
            {
                float4 positionOS : POSITION;
                UNITY_VERTEX_INPUT_INSTANCE_ID
            };

            struct VaryingsC
            {
                float4 positionCS : SV_POSITION;
                float3 positionWS : TEXCOORD0;
                half   fogFactor  : TEXCOORD1;
                UNITY_VERTEX_OUTPUT_STEREO
            };

            VaryingsC vertC(AttributesC IN)
            {
                VaryingsC OUT;
                UNITY_SETUP_INSTANCE_ID(IN);
                ZERO_INITIALIZE(VaryingsC, OUT);
                UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(OUT);
                OUT.positionWS = TransformObjectToWorld(IN.positionOS.xyz);
                OUT.positionCS = TransformWorldToHClip(OUT.positionWS);
                OUT.fogFactor = ComputeFogFactor(OUT.positionCS.z);
                return OUT;
            }

            half4 fragC(VaryingsC IN) : SV_Target
            {
                UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(IN);
                float depth = _WaterLevelY - IN.positionWS.y;
                clip(depth - 0.02);
                // light focused by the ripples: sharp in shallow water, fainter and softer deeper down
                float scale = max(0.3, _CausticScale) * (1.0 + depth * 0.12);
                float t = _Time.y * 0.45 * max(0.2, _WaveSpeed * 2.0) + 23.0;
                float c = CausticPattern(IN.positionWS.xz / scale, t);
                // slight colour fringe like real caustics: cyan core, faintly warm edges
                half3 tint = lerp(half3(1.0, 0.9, 0.75), half3(0.75, 1.0, 1.0), c);
                float fade = saturate(depth / 0.12) * exp(-depth * 0.22);
                half3 add = tint * c * _CausticStrength * fade * 2.2;
                add *= ComputeFogIntensity(IN.fogFactor);   // no caustics glowing through underwater fog
                return half4(add, 1.0);
            }
            ENDHLSL
        }
    }
    Fallback Off
}
