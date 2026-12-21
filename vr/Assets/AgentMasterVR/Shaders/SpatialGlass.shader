Shader "AgentMasterVR/SpatialGlass"
{
    Properties
    {
        _BaseColor ("Top Fill Color", Color) = (0.075, 0.105, 0.185, 0.90)
        _SecondaryColor ("Bottom Fill Color", Color) = (0.043, 0.058, 0.105, 0.92)
        _BorderColor ("Border Color", Color) = (1.0, 1.0, 1.0, 0.14)
        _GlowColor ("Accent Glow Color", Color) = (0.22, 0.74, 0.97, 0.45)
        _RectSize ("Rect Size (m)", Vector) = (0.60, 0.45, 0.0, 0.0)
        _CornerRadius ("Corner Radius (m)", Float) = 0.024
        _BorderWidth ("Border Width (m)", Float) = 0.0022
        _TopHighlight ("Top Highlight", Range(0.0, 1.0)) = 0.85
        _GlowStrength ("Glow Strength", Range(0.0, 1.0)) = 0.0
    }

    SubShader
    {
        Tags
        {
            "RenderType" = "Transparent"
            "Queue" = "Transparent-10"
            "IgnoreProjector" = "True"
            "RenderPipeline" = "UniversalPipeline"
        }

        Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
        ZWrite Off
        ZTest LEqual
        Cull Off

        Pass
        {
            Name "SpatialGlassForward"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma target 3.0
            #pragma vertex vert
            #pragma fragment frag

            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

            struct Attributes
            {
                float4 positionOS : POSITION;
                float2 uv : TEXCOORD0;
                UNITY_VERTEX_INPUT_INSTANCE_ID
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float2 uv : TEXCOORD0;
                UNITY_VERTEX_INPUT_INSTANCE_ID
                UNITY_VERTEX_OUTPUT_STEREO
            };

            CBUFFER_START(UnityPerMaterial)
                float4 _BaseColor;
                float4 _SecondaryColor;
                float4 _BorderColor;
                float4 _GlowColor;
                float4 _RectSize;
                float _CornerRadius;
                float _BorderWidth;
                float _TopHighlight;
                float _GlowStrength;
            CBUFFER_END

            Varyings vert(Attributes input)
            {
                Varyings output = (Varyings)0;
                UNITY_SETUP_INSTANCE_ID(input);
                UNITY_TRANSFER_INSTANCE_ID(input, output);
                UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);

                VertexPositionInputs vertexInput = GetVertexPositionInputs(input.positionOS.xyz);
                output.positionCS = vertexInput.positionCS;
                output.uv = input.uv;
                return output;
            }

            half4 frag(Varyings input) : SV_Target
            {
                UNITY_SETUP_INSTANCE_ID(input);
                UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);

                float2 size = max(_RectSize.xy, float2(0.004, 0.004));
                float radius = clamp(_CornerRadius, 0.0005, min(size.x, size.y) * 0.495);

                float2 p = (input.uv - 0.5) * size;
                float2 halfExtents = size * 0.5 - radius;
                float2 q = abs(p) - halfExtents;
                float dist = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;

                float aa = max(fwidth(dist), 0.00045);
                float outerMask = 1.0 - smoothstep(-aa, aa, dist);
                if (outerMask < 0.002)
                    discard;

                float gradT = smoothstep(0.0, 1.0, input.uv.y);
                half4 fill = lerp(_SecondaryColor, _BaseColor, gradT);

                // Subtle VisionOS inner radial sheen near upper center + accent aura near edges.
                float2 sheenOffset = float2(input.uv.x - 0.5, (input.uv.y - 0.88) * 1.4);
                float sheen = exp(-dot(sheenOffset, sheenOffset) * 4.5) * _TopHighlight * 0.065;
                float innerGlow = exp(-max(-dist, 0.0) * 42.0) * _GlowStrength;

                half3 rgb = fill.rgb + sheen + _GlowColor.rgb * (innerGlow * 0.45);
                half alpha = fill.a;

                float borderW = max(_BorderWidth, 0.0004);
                float borderMask = smoothstep(-borderW - aa, -borderW + aa, dist);
                float topRim = smoothstep(0.55, 1.0, input.uv.y) * _TopHighlight * 0.22;

                half3 borderRgb = _BorderColor.rgb + topRim;
                half borderAlpha = saturate(_BorderColor.a + topRim * 0.5);

                rgb = lerp(rgb, borderRgb, borderMask * borderAlpha);
                alpha = max(alpha, borderAlpha * borderMask * 0.85);
                alpha *= outerMask;

                return half4(rgb, saturate(alpha));
            }
            ENDHLSL
        }
    }

    FallBack "Universal Render Pipeline/Unlit"
}
