Shader "AgentMasterVR/HoloOrb"
{
    Properties
    {
        _BaseColor ("Primary Color", Color) = (0.22, 0.74, 0.97, 1.0)
        _SecondaryColor ("Secondary Accent", Color) = (0.65, 0.55, 0.98, 1.0)
        _AudioLevel ("Audio Level", Range(0.0, 1.0)) = 0.0
        _Intensity ("Intensity", Range(0.5, 3.0)) = 1.35
    }

    SubShader
    {
        Tags
        {
            "RenderType" = "Transparent"
            "Queue" = "Transparent-5"
            "IgnoreProjector" = "True"
            "RenderPipeline" = "UniversalPipeline"
        }

        Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
        ZWrite On
        ZTest LEqual
        Cull Back

        Pass
        {
            Name "HoloOrbForward"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma target 3.0
            #pragma vertex vert
            #pragma fragment frag

            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

            struct Attributes
            {
                float4 positionOS : POSITION;
                float3 normalOS : NORMAL;
                UNITY_VERTEX_INPUT_INSTANCE_ID
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float3 normalWS : TEXCOORD0;
                float3 viewDirWS : TEXCOORD1;
                float3 posOS : TEXCOORD2;
                UNITY_VERTEX_INPUT_INSTANCE_ID
                UNITY_VERTEX_OUTPUT_STEREO
            };

            CBUFFER_START(UnityPerMaterial)
                float4 _BaseColor;
                float4 _SecondaryColor;
                float _AudioLevel;
                float _Intensity;
            CBUFFER_END

            Varyings vert(Attributes input)
            {
                Varyings output = (Varyings)0;
                UNITY_SETUP_INSTANCE_ID(input);
                UNITY_TRANSFER_INSTANCE_ID(input, output);
                UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(output);

                VertexPositionInputs vertexInput = GetVertexPositionInputs(input.positionOS.xyz);
                VertexNormalInputs normalInput = GetVertexNormalInputs(input.normalOS);

                output.positionCS = vertexInput.positionCS;
                output.normalWS = normalInput.normalWS;
                output.viewDirWS = GetWorldSpaceViewDir(vertexInput.positionWS);
                output.posOS = input.positionOS.xyz;
                return output;
            }

            half4 frag(Varyings input) : SV_Target
            {
                UNITY_SETUP_INSTANCE_ID(input);
                UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(input);

                float3 N = normalize(input.normalWS);
                float3 V = normalize(input.viewDirWS);
                float ndotv = saturate(dot(N, V));
                float fresnel = pow(1.0 - ndotv, 2.2);

                float t = _Time.y * (1.15 + _AudioLevel * 2.8);
                float3 p = normalize(input.posOS) * 4.5;
                float waveA = sin(p.x * 1.4 + t) * cos(p.y * 1.7 - t * 0.8);
                float waveB = sin(p.z * 2.1 + t * 1.3 + waveA * 1.1);
                float plasma = saturate(0.5 + 0.35 * waveA + 0.25 * waveB);

                half3 coreColor = lerp(_BaseColor.rgb * 0.32, _SecondaryColor.rgb * 0.65, plasma);
                half3 hotCenter = lerp(_BaseColor.rgb, half3(1.0, 1.0, 1.0), 0.35) * pow(ndotv, 3.0) * (0.45 + _AudioLevel * 0.55);
                half3 rimGlow = lerp(_BaseColor.rgb, half3(0.95, 0.98, 1.0), 0.45) * fresnel * (1.25 + _AudioLevel * 0.9);

                half3 rgb = (coreColor + hotCenter + rimGlow) * _Intensity;
                half alpha = saturate(0.76 + fresnel * 0.24);
                return half4(rgb, alpha);
            }
            ENDHLSL
        }
    }

    FallBack "Universal Render Pipeline/Unlit"
}
