using System;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Xml.Linq;
using AgentMasterVR.Net;
using AgentMasterVR.Spatial;
using AgentMasterVR.Visuals;
using AgentMasterVR.Voice;
using Oculus.Interaction;
using Oculus.Interaction.Editor.QuickActions;
using Oculus.Interaction.Grab;
using Oculus.Interaction.HandGrab;
using Oculus.Interaction.OVR.Editor.QuickActions;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.SceneManagement;
using UnityEditor.XR.Management;
using UnityEditor.XR.Management.Metadata;
using UnityEditor.XR.OpenXR.Features;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;
using UnityEngine.XR.Management;
using UnityEngine.XR.OpenXR;
using UnityEngine.XR.OpenXR.Features;
using Object = UnityEngine.Object;

namespace AgentMasterVR.EditorTools
{
    /// <summary>
    /// Idempotent Meta Quest 3 project configuration: Android ARM64 IL2CPP player settings,
    /// URP Forward pipeline, TextMeshPro essentials, OpenXR + Meta XR Core & Interaction SDK,
    /// shared materials, grabbable stage prefab, Android permissions, and `Main.unity`.
    /// </summary>
    public static class ProjectSetup
    {
        public const string ScenePath = "Assets/AgentMasterVR/Scenes/Main.unity";
        public const string StagePrefabPath = "Assets/AgentMasterVR/Resources/GrabbableStage.prefab";
        const string SettingsDir = "Assets/AgentMasterVR/Settings";
        const string MaterialsDir = "Assets/AgentMasterVR/Resources/Materials";
        const string ManifestPath = "Assets/Plugins/Android/AndroidManifest.xml";
        const string PackageId = "com.agentmaster3000.vr";
        const string MetaFeatureSetId = "com.meta.openxr.featureset.metaxr";
        const string TmpSettingsPath = "Assets/TextMesh Pro/Resources/TMP Settings.asset";
        const string TmpMobileSdfPath = "Assets/TextMesh Pro/Shaders/TMP_SDF-Mobile.shader";
        const string TmpMobileSdfName = "TextMeshPro/Mobile/Distance Field";

        static readonly string[] OpenXrFeatures =
        {
            "MetaQuestFeature",
            "MetaXRFeature",
            "OculusTouchControllerProfile",
            "MetaQuestTouchPlusControllerProfile",
            "MetaQuestTouchProControllerProfile",
        };

        static readonly string[] LocomotionObjects =
        {
            "Locomotor",
            "LocomotionHandInteractorGroup",
            "LocomotionControllerInteractorGroup",
            "MicroGesturesLocomotionHandInteractorGroup",
        };

        [MenuItem("Agent Master VR/Configure Project")]
        public static void Run()
        {
            Directory.CreateDirectory(SettingsDir);
            Directory.CreateDirectory(MaterialsDir);
            AssetDatabase.Refresh();

            ConfigurePlayer();
            ImportTextMeshProEssentials();
            IncludeAlwaysIncludedShaders();
            CreateSharedMaterials();
            ConfigureXr();
            ConfigureMetaProject();
            RunMetaProjectSetupFixes();
            ConfigureRenderPipeline();
            EnsureAndroidManifestPermissions();
            CreateGrabbableStagePrefab();

            AssetDatabase.SaveAssets();
            Debug.Log("[AgentMasterVR] Project configured.");
        }

        static void ConfigurePlayer()
        {
            if (EditorUserBuildSettings.activeBuildTarget != BuildTarget.Android)
                EditorUserBuildSettings.SwitchActiveBuildTarget(BuildTargetGroup.Android, BuildTarget.Android);

            var android = NamedBuildTarget.Android;
            PlayerSettings.companyName = "Agent Master 3000";
            PlayerSettings.productName = "Agent Master VR";
            PlayerSettings.SetApplicationIdentifier(android, PackageId);
            PlayerSettings.SetScriptingBackend(android, ScriptingImplementation.IL2CPP);
            PlayerSettings.Android.targetArchitectures = AndroidArchitecture.ARM64;
            PlayerSettings.Android.minSdkVersion = AndroidSdkVersions.AndroidApiLevel32;
            PlayerSettings.colorSpace = ColorSpace.Linear;
            PlayerSettings.SetUseDefaultGraphicsAPIs(BuildTarget.Android, false);
            PlayerSettings.SetGraphicsAPIs(BuildTarget.Android, new[] { GraphicsDeviceType.Vulkan });
            PlayerSettings.defaultInterfaceOrientation = UIOrientation.LandscapeLeft;

            var player = new SerializedObject(Unsupported.GetSerializedAssetInterfaceSingleton("PlayerSettings"));
            player.FindProperty("activeInputHandler").intValue = 2; // Both Input Manager + Input System
            player.ApplyModifiedPropertiesWithoutUndo();
        }

        static void ConfigureRenderPipeline()
        {
            var rendererPath = $"{SettingsDir}/QuestRenderer.asset";
            var pipelinePath = $"{SettingsDir}/QuestPipeline.asset";

            var renderer = AssetDatabase.LoadAssetAtPath<UniversalRendererData>(rendererPath);
            if (renderer == null)
            {
                renderer = ScriptableObject.CreateInstance<UniversalRendererData>();
                AssetDatabase.CreateAsset(renderer, rendererPath);
            }
            renderer.renderingMode = RenderingMode.Forward;
            renderer.postProcessData = null;
            EditorUtility.SetDirty(renderer);

            var pipeline = AssetDatabase.LoadAssetAtPath<UniversalRenderPipelineAsset>(pipelinePath);
            if (pipeline == null)
            {
                pipeline = UniversalRenderPipelineAsset.Create(renderer);
                AssetDatabase.CreateAsset(pipeline, pipelinePath);
            }

            pipeline.msaaSampleCount = 2;
            pipeline.supportsHDR = false;
            pipeline.renderScale = 1.6f;
            pipeline.shadowDistance = 4f;
            pipeline.supportsCameraDepthTexture = false;
            pipeline.supportsCameraOpaqueTexture = false;
            EditorUtility.SetDirty(pipeline);

            GraphicsSettings.defaultRenderPipeline = pipeline;
            var current = QualitySettings.GetQualityLevel();
            for (var i = 0; i < QualitySettings.names.Length; i++)
            {
                QualitySettings.SetQualityLevel(i, false);
                QualitySettings.renderPipeline = pipeline;
            }
            QualitySettings.SetQualityLevel(current, false);
        }

        static void ImportTextMeshProEssentials()
        {
            if (File.Exists(TmpSettingsPath))
                return;

            var ugui = UnityEditor.PackageManager.PackageInfo.FindForAssetPath("Packages/com.unity.ugui");
            if (ugui == null)
                throw new InvalidOperationException("com.unity.ugui (TextMeshPro) isn't installed.");
            var package = Path.Combine(ugui.resolvedPath, "Package Resources", "TMP Essential Resources.unitypackage");
            AssetDatabase.ImportPackage(package, interactive: false);
            AssetDatabase.Refresh();
        }

        static void IncludeAlwaysIncludedShaders()
        {
            IncludeShader(AssetDatabase.LoadAssetAtPath<Shader>(TmpMobileSdfPath) ?? Shader.Find(TmpMobileSdfName));
            IncludeShader(Shader.Find("Universal Render Pipeline/Lit"));
            IncludeShader(Shader.Find("Universal Render Pipeline/Unlit"));
            IncludeShader(AssetDatabase.LoadAssetAtPath<Shader>("Assets/AgentMasterVR/Shaders/SpatialGlass.shader") ?? Shader.Find("AgentMasterVR/SpatialGlass"));
            IncludeShader(AssetDatabase.LoadAssetAtPath<Shader>("Assets/AgentMasterVR/Shaders/HoloOrb.shader") ?? Shader.Find("AgentMasterVR/HoloOrb"));
        }

        static void IncludeShader(Shader shader)
        {
            if (shader == null) return;
            var graphics = new SerializedObject(GraphicsSettings.GetGraphicsSettings());
            var included = graphics.FindProperty("m_AlwaysIncludedShaders");
            for (var i = 0; i < included.arraySize; i++)
            {
                if (included.GetArrayElementAtIndex(i).objectReferenceValue == shader)
                    return;
            }
            included.InsertArrayElementAtIndex(included.arraySize);
            included.GetArrayElementAtIndex(included.arraySize - 1).objectReferenceValue = shader;
            graphics.ApplyModifiedPropertiesWithoutUndo();
        }

        static void CreateSharedMaterials()
        {
            EnsureMaterial($"{MaterialsDir}/GlassPanel.mat", "Universal Render Pipeline/Lit", new Color(0.06f, 0.09f, 0.14f, 1f), smoothness: 0.35f);
            EnsureMaterial($"{MaterialsDir}/HoloLit.mat", "Universal Render Pipeline/Lit", Color.white, smoothness: 0.45f, enableEmission: true);
            EnsureMaterial($"{MaterialsDir}/HoloGlow.mat", "Universal Render Pipeline/Unlit", new Color(0.22f, 0.78f, 0.96f, 1f));
            EnsureMaterial($"{MaterialsDir}/StudioDome.mat", "Universal Render Pipeline/Unlit", new Color(0.03f, 0.05f, 0.09f, 1f));
            EnsureCustomMaterial($"{MaterialsDir}/SpatialGlass.mat", "Assets/AgentMasterVR/Shaders/SpatialGlass.shader", "AgentMasterVR/SpatialGlass");
            EnsureCustomMaterial($"{MaterialsDir}/HoloOrb.mat", "Assets/AgentMasterVR/Shaders/HoloOrb.shader", "AgentMasterVR/HoloOrb");
        }

        static void EnsureCustomMaterial(string path, string shaderAssetPath, string shaderName)
        {
            var shader = AssetDatabase.LoadAssetAtPath<Shader>(shaderAssetPath) ?? Shader.Find(shaderName);
            if (shader == null)
            {
                Debug.LogWarning($"[AgentMasterVR] Shader not found: {shaderName}");
                return;
            }
            var mat = AssetDatabase.LoadAssetAtPath<Material>(path);
            if (mat == null)
            {
                mat = new Material(shader);
                AssetDatabase.CreateAsset(mat, path);
            }
            else if (mat.shader != shader)
            {
                mat.shader = shader;
            }
            EditorUtility.SetDirty(mat);
        }

        static void EnsureMaterial(string path, string shaderName, Color color, float smoothness = 0.2f, bool enableEmission = false)
        {
            var mat = AssetDatabase.LoadAssetAtPath<Material>(path);
            if (mat == null)
            {
                var shader = Shader.Find(shaderName) ?? Shader.Find("Universal Render Pipeline/Unlit");
                mat = new Material(shader);
                AssetDatabase.CreateAsset(mat, path);
            }
            mat.SetColor("_BaseColor", color);
            if (mat.HasProperty("_Smoothness"))
                mat.SetFloat("_Smoothness", smoothness);
            if (enableEmission)
            {
                mat.EnableKeyword("_EMISSION");
                mat.SetColor("_EmissionColor", Color.black);
            }
            EditorUtility.SetDirty(mat);
        }

        static void ConfigureXr()
        {
            if (!EditorBuildSettings.TryGetConfigObject(XRGeneralSettings.k_SettingsKey,
                    out XRGeneralSettingsPerBuildTarget perTarget))
            {
                perTarget = ScriptableObject.CreateInstance<XRGeneralSettingsPerBuildTarget>();
                AssetDatabase.CreateAsset(perTarget, $"{SettingsDir}/XRGeneralSettingsPerBuildTarget.asset");
                EditorBuildSettings.AddConfigObject(XRGeneralSettings.k_SettingsKey, perTarget, true);
            }

            foreach (var group in new[] { BuildTargetGroup.Android, BuildTargetGroup.Standalone })
            {
                if (!perTarget.HasSettingsForBuildTarget(group))
                    perTarget.CreateDefaultSettingsForBuildTarget(group);
                if (!perTarget.HasManagerSettingsForBuildTarget(group))
                    perTarget.CreateDefaultManagerSettingsForBuildTarget(group);

                var settings = perTarget.SettingsForBuildTarget(group);
                settings.InitManagerOnStart = true;
                XRPackageMetadataStore.AssignLoader(settings.Manager, typeof(OpenXRLoader).FullName, group);
                EditorUtility.SetDirty(settings);

                var metaSet = OpenXRFeatureSetManager.GetFeatureSetWithId(group, MetaFeatureSetId);
                if (metaSet != null && !metaSet.isEnabled)
                {
                    metaSet.isEnabled = true;
                    OpenXRFeatureSetManager.SetFeaturesFromEnabledFeatureSets(group);
                }

                var openXr = OpenXRSettings.GetSettingsForBuildTargetGroup(group);
                foreach (var feature in openXr.GetFeatures<OpenXRFeature>())
                {
                    if (OpenXrFeatures.Contains(feature.GetType().Name))
                    {
                        feature.enabled = true;
                        EditorUtility.SetDirty(feature);
                    }
                }
                openXr.renderMode = OpenXRSettings.RenderMode.SinglePassInstanced;
                EditorUtility.SetDirty(openXr);
            }
        }

        static void ConfigureMetaProject()
        {
            var config = OVRProjectConfig.CachedProjectConfig;
            if (config == null)
            {
                config = (OVRProjectConfig)typeof(OVRProjectConfig)
                    .GetMethod("GetOrCreateProjectConfig", BindingFlags.NonPublic | BindingFlags.Static)
                    ?.Invoke(null, null);
            }
            if (config == null) return;

            config.targetDeviceTypes = new()
            {
                OVRProjectConfig.DeviceType.Quest2,
                OVRProjectConfig.DeviceType.QuestPro,
                OVRProjectConfig.DeviceType.Quest3,
                OVRProjectConfig.DeviceType.Quest3S,
            };
            config.handTrackingSupport = OVRProjectConfig.HandTrackingSupport.ControllersAndHands;
            config.insightPassthroughSupport = OVRProjectConfig.FeatureSupport.Required;
            config.sceneSupport = OVRProjectConfig.FeatureSupport.Supported;
            config.anchorSupport = OVRProjectConfig.AnchorSupport.Enabled;
            config.requiresSystemKeyboard = true;
            OVRProjectConfig.CommitProjectConfig(config);
        }

        static void RunMetaProjectSetupFixes()
        {
            try
            {
                var setup = typeof(OVRProjectSetup);
                var fixTasks = setup.GetMethod("FixTasks", BindingFlags.NonPublic | BindingFlags.Static);
                var logEnum = setup.GetNestedType("LogMessages", BindingFlags.NonPublic);
                if (fixTasks == null || logEnum == null) return;
                var logMessages = Enum.Parse(logEnum, "Changed");
                for (var pass = 0; pass < 3; pass++)
                    fixTasks.Invoke(null, new object[] { BuildTargetGroup.Android, null, logMessages, true, null, false });
            }
            catch (Exception ex)
            {
                Debug.LogWarning($"[AgentMasterVR] Meta Project Setup fixes skipped: {ex.Message}");
            }
        }

        public static void EnsureAndroidManifestPermissions()
        {
            Directory.CreateDirectory(Path.GetDirectoryName(ManifestPath));
            if (!File.Exists(ManifestPath))
            {
                File.WriteAllText(ManifestPath, DefaultManifestXml);
            }

            var doc = XDocument.Load(ManifestPath);
            var androidNs = XNamespace.Get("http://schemas.android.com/apk/res/android");
            var manifest = doc.Root;
            if (manifest == null) return;

            var app = manifest.Element("application");
            if (app != null)
            {
                app.SetAttributeValue(androidNs + "usesCleartextTraffic", "true");
            }

            EnsurePermission(manifest, androidNs, "android.permission.INTERNET");
            EnsurePermission(manifest, androidNs, "android.permission.RECORD_AUDIO");
            EnsurePermission(manifest, androidNs, "com.oculus.permission.HAND_TRACKING");

            doc.Save(ManifestPath);
            AssetDatabase.Refresh();
        }

        static void EnsurePermission(XElement manifest, XNamespace androidNs, string permName)
        {
            foreach (var el in manifest.Elements("uses-permission"))
            {
                if ((string)el.Attribute(androidNs + "name") == permName)
                    return;
            }
            manifest.Add(new XElement("uses-permission", new XAttribute(androidNs + "name", permName)));
        }

        public static void CreateGrabbableStagePrefab()
        {
            Directory.CreateDirectory(Path.GetDirectoryName(StagePrefabPath));
            var go = new GameObject("GrabbableStage");
            go.AddComponent<BoxCollider>().size = new Vector3(0.6f, 0.45f, 0.05f);
            var body = go.AddComponent<Rigidbody>();
            body.isKinematic = true;
            body.useGravity = false;

            QuickActionsAPI.AddGrabInteraction(go);
            var grabbable = go.GetComponent<Grabbable>();
            grabbable.InjectOptionalRigidbody(body);
            grabbable.InjectOptionalKinematicWhileSelected(false);
            grabbable.InjectOptionalThrowWhenUnselected(false);

            var transformer = go.AddComponent<GrabFreeTransformer>();
            var scaleRange = new TransformerUtils.ConstrainedAxis
            {
                ConstrainAxis = true,
                AxisRange = new TransformerUtils.FloatRange { Min = 0.45f, Max = 2.4f }
            };
            transformer.InjectOptionalScaleConstraints(new TransformerUtils.ScaleConstraints
            {
                ConstraintsAreRelative = false,
                XAxis = scaleRange,
                YAxis = scaleRange,
                ZAxis = scaleRange
            });
            grabbable.InjectOptionalOneGrabTransformer(transformer);
            grabbable.InjectOptionalTwoGrabTransformer(transformer);

            foreach (var handGrab in go.GetComponentsInChildren<HandGrabInteractable>())
            {
                handGrab.InjectSupportedGrabTypes(GrabTypeFlags.Palm);
                EditorUtility.SetDirty(handGrab);
            }

            PrefabUtility.SaveAsPrefabAsset(go, StagePrefabPath);
            Object.DestroyImmediate(go);
        }

        [MenuItem("Agent Master VR/Create Main Scene (overwrites)")]
        public static void CreateMainScene()
        {
            var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);

            OVRQuickActionsAPI.AddOVRInteractionRig(generateAsEditableCopy: false);
            var rig = Object.FindAnyObjectByType<OVRCameraRig>();
            foreach (var t in Object.FindObjectsByType<Transform>(FindObjectsInactive.Include, FindObjectsSortMode.None))
            {
                if (LocomotionObjects.Contains(t.name))
                    t.gameObject.SetActive(false);
            }

            var manager = rig.GetComponent<OVRManager>();
            manager.isInsightPassthroughEnabled = true;
            EditorUtility.SetDirty(manager);

            var eye = rig.centerEyeAnchor.GetComponent<Camera>();
            eye.clearFlags = CameraClearFlags.SolidColor;
            eye.backgroundColor = Color.clear;
            eye.nearClipPlane = 0.05f;

            var passthrough = AssetDatabase.LoadAssetAtPath<GameObject>(
                "Packages/com.meta.xr.sdk.core/Editor/BuildingBlocks/BlockData/Passthrough/Prefabs/PassthroughUnderlay.prefab");
            if (passthrough != null)
                PrefabUtility.InstantiatePrefab(passthrough, rig.transform);

            var keyLight = new GameObject("Key Light").AddComponent<Light>();
            keyLight.type = LightType.Directional;
            keyLight.color = new Color(0.96f, 0.98f, 1f);
            keyLight.intensity = 1.15f;
            keyLight.shadows = LightShadows.None;
            keyLight.transform.rotation = Quaternion.Euler(48f, -26f, 0f);

            var fillLight = new GameObject("Fill Light").AddComponent<Light>();
            fillLight.type = LightType.Directional;
            fillLight.color = new Color(0.45f, 0.68f, 0.92f);
            fillLight.intensity = 0.45f;
            fillLight.shadows = LightShadows.None;
            fillLight.transform.rotation = Quaternion.Euler(-20f, 145f, 0f);

            var workspace = new GameObject("AgentMasterWorkspace");
            workspace.AddComponent<BoardClient>();
            workspace.AddComponent<VrVoiceController>();
            workspace.AddComponent<VisualStageManager>();
            workspace.AddComponent<WorkspaceRig>();

            Directory.CreateDirectory(Path.GetDirectoryName(ScenePath));
            EditorSceneManager.SaveScene(scene, ScenePath);
            EditorBuildSettings.scenes = new[] { new EditorBuildSettingsScene(ScenePath, true) };
            Debug.Log($"[AgentMasterVR] Created {ScenePath}.");
        }

        const string DefaultManifestXml = @"<?xml version=""1.0"" encoding=""utf-8"" standalone=""no""?>
<manifest xmlns:android=""http://schemas.android.com/apk/res/android"" xmlns:tools=""http://schemas.android.com/tools"" android:installLocation=""auto"" xmlns:horizonos=""http://schemas.horizonos/sdk"">
  <application android:label=""@string/app_name"" android:icon=""@mipmap/app_icon"" android:allowBackup=""false"" android:usesCleartextTraffic=""true"">
    <activity android:theme=""@style/Theme.AppCompat.DayNight.NoActionBar"" android:configChanges=""locale|fontScale|keyboard|keyboardHidden|mcc|mnc|navigation|orientation|screenLayout|screenSize|smallestScreenSize|touchscreen|uiMode"" android:launchMode=""singleTask"" android:name=""com.unity3d.player.UnityPlayerGameActivity"" android:excludeFromRecents=""true"" android:exported=""true"">
      <intent-filter>
        <action android:name=""android.intent.action.MAIN"" />
        <category android:name=""android.intent.category.LAUNCHER"" />
        <category android:name=""com.oculus.intent.category.VR"" />
      </intent-filter>
      <meta-data android:name=""com.oculus.vr.focusaware"" android:value=""true"" />
    </activity>
    <meta-data android:name=""unityplayer.SkipPermissionsDialog"" android:value=""false"" />
    <meta-data android:name=""com.oculus.handtracking.frequency"" android:value=""LOW"" />
    <meta-data android:name=""com.oculus.ossplash.background"" android:value=""black"" />
    <meta-data android:name=""com.oculus.supportedDevices"" android:value=""quest2|questpro|quest3|quest3s"" tools:replace=""android:value"" />
  </application>
  <uses-feature android:name=""android.hardware.vr.headtracking"" android:version=""1"" android:required=""true"" />
  <uses-feature android:name=""oculus.software.handtracking"" android:required=""false"" />
  <uses-permission android:name=""android.permission.INTERNET"" />
  <uses-permission android:name=""android.permission.RECORD_AUDIO"" />
  <uses-permission android:name=""com.oculus.permission.HAND_TRACKING"" />
  <uses-feature android:name=""com.oculus.feature.PASSTHROUGH"" android:required=""true"" />
  <horizonos:uses-horizonos-sdk horizonos:minSdkVersion=""60"" horizonos:targetSdkVersion=""207"" />
</manifest>";
    }
}
