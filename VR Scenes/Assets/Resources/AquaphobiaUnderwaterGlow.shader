// Soft additive glow for underwater light shafts and drifting particles (URP, single-pass stereo for Quest).
// Shafts: _Mode 0, the quad's uv makes the shape (bright under the surface, fading downwards and at the sides).
// Particles: _Mode 1, the texture's alpha makes the shape. Vertex colour (rgb and alpha) scales both.
// Kept in Resources so it is always included in builds (UnderwaterAmbience loads it at runtime).
Shader "Aquaphobia/UnderwaterGlow"
{
    Properties
    {
        _MainTex ("Texture (particles)", 2D) = "white" {}
        _Color ("Colour", Color) = (0.6, 0.85, 0.9, 1)
        _Mode ("0 = shaft, 1 = particle", Float) = 0
    }
    SubShader
    {
        Tags { "RenderType" = "Transparent" "Queue" = "Transparent+10" "RenderPipeline" = "UniversalPipeline" "IgnoreProjector" = "True" }
        Pass
        {
            Name "Glow"
            Tags { "LightMode" = "SRPDefaultUnlit" }
            Blend One One
            ZWrite Off
            Cull Off

            HLSLPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma multi_compile_instancing
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include_with_pragmas "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Fog.hlsl"

            TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
            CBUFFER_START(UnityPerMaterial)
                float4 _MainTex_ST;
                half4 _Color;
                half _Mode;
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
                float2 uv : TEXCOORD0;
                half4 color : COLOR;
                half fogFactor : TEXCOORD1;
                UNITY_VERTEX_OUTPUT_STEREO
            };

            Varyings vert(Attributes IN)
            {
                Varyings OUT;
                UNITY_SETUP_INSTANCE_ID(IN);
                ZERO_INITIALIZE(Varyings, OUT);
                UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(OUT);
                OUT.positionCS = TransformObjectToHClip(IN.positionOS.xyz);
                OUT.uv = TRANSFORM_TEX(IN.uv, _MainTex);
                OUT.color = IN.color;
                OUT.fogFactor = ComputeFogFactor(OUT.positionCS.z);
                return OUT;
            }

            half4 frag(Varyings IN) : SV_Target
            {
                UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(IN);
                half shape;
                if (_Mode < 0.5)
                {
                    half side = sin(IN.uv.x * 3.14159);
                    shape = side * side * pow(saturate(1.0 - IN.uv.y), 1.6) * saturate(IN.uv.y * 8.0);
                }
                else
                {
                    shape = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, IN.uv).a;
                }
                half3 col = _Color.rgb * IN.color.rgb * (shape * IN.color.a * _Color.a);
                // additive: fades to nothing (not to the fog colour) in the murk
                col *= ComputeFogIntensity(IN.fogFactor);
                return half4(col, 1.0);
            }
            ENDHLSL
        }
    }
    Fallback Off
}
