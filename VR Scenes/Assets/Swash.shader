// The thin sheet of water a wave pushes up the beach (the swash): a lacy foam line at the front and a clear,
// glossy film behind it that thins out as the water drains back. Unlit apart from the sun's colour; URP,
// single-pass stereo. Driven by BeachSwash (vertex alpha = film thickness, uv.y = 0 at the front edge).
Shader "Aquaphobia/Swash"
{
    Properties
    {
        _FoamTex ("Foam Noise", 2D) = "white" {}
        _FoamScale ("Foam Scale (1/m)", Float) = 0.9
        _FilmColor ("Film Colour", Color) = (0.62, 0.74, 0.74, 1)
        _FoamColor ("Foam Colour", Color) = (0.97, 0.98, 0.98, 1)
    }

    SubShader
    {
        Tags { "RenderType" = "Transparent" "Queue" = "Transparent-20" "RenderPipeline" = "UniversalPipeline" }

        Pass
        {
            Name "Swash"
            Tags { "LightMode" = "UniversalForward" }
            Blend SrcAlpha OneMinusSrcAlpha
            ZWrite Off
            Cull Off

            HLSLPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma multi_compile_fog
            #pragma multi_compile_instancing
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"

            TEXTURE2D(_FoamTex); SAMPLER(sampler_FoamTex);
            CBUFFER_START(UnityPerMaterial)
                float4 _FoamTex_ST;
                float _FoamScale;
                half4 _FilmColor;
                half4 _FoamColor;
            CBUFFER_END

            struct Attributes
            {
                float4 positionOS : POSITION;
                float2 uv : TEXCOORD0;
                half4 color : COLOR;
                UNITY_VERTEX_INPUT_INSTANCE_ID
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float3 positionWS : TEXCOORD0;
                float2 uv : TEXCOORD1;
                half4 color : COLOR;
                half fogFactor : TEXCOORD2;
                UNITY_VERTEX_OUTPUT_STEREO
            };

            Varyings vert(Attributes IN)
            {
                Varyings OUT;
                UNITY_SETUP_INSTANCE_ID(IN);
                ZERO_INITIALIZE(Varyings, OUT);
                UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(OUT);
                OUT.positionWS = TransformObjectToWorld(IN.positionOS.xyz);
                OUT.positionCS = TransformWorldToHClip(OUT.positionWS);
                OUT.uv = IN.uv;
                OUT.color = IN.color;
                OUT.fogFactor = ComputeFogFactor(OUT.positionCS.z);
                return OUT;
            }

            half4 frag(Varyings IN) : SV_Target
            {
                UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(IN);
                float2 wuv = IN.positionWS.xz * _FoamScale;
                half n1 = SAMPLE_TEXTURE2D(_FoamTex, sampler_FoamTex, wuv).r;
                half n2 = SAMPLE_TEXTURE2D(_FoamTex, sampler_FoamTex, wuv * 2.7 + float2(0.31, 0.17)).r;
                half lace = saturate(n1 * 0.65 + n2 * 0.55);

                // foam: a ragged band at the front edge, plus a few streaks trailing behind it
                half front = 1.0 - smoothstep(0.0, 0.09, IN.uv.y);
                half streaks = smoothstep(0.78, 0.92, lace) * (1.0 - smoothstep(0.08, 0.4, IN.uv.y)) * 0.35;
                half foam = saturate(front * smoothstep(0.35, 0.7, lace) * 1.3 + streaks);

                Light sun = GetMainLight();
                half3 light = sun.color * saturate(sun.direction.y * 0.8 + 0.25) + half3(0.35, 0.38, 0.42);
                half3 col = lerp(_FilmColor.rgb, _FoamColor.rgb, foam) * light;
                half alpha = IN.color.a * saturate(foam * 0.9 + 0.12);
                col = MixFog(col, IN.fogFactor);
                return half4(col, alpha);
            }
            ENDHLSL
        }
    }
}
