using System;
using System.Collections;
using System.IO;
using System.Text;
using AgentMasterVR.Net;
using AgentMasterVR.Spatial;
using AgentMasterVR.Visuals;
using AgentMasterVR.Voice;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.XR;

namespace AgentMasterVR.EditorTools
{
    /// <summary>
    /// Plays `Main.unity` against the Meta XR Simulator using an in-scene runtime
    /// `MonoBehaviour` coroutine driver (immune to Editor `HostView` / `SearchWindow`
    /// update interference), verifies components and renderers, captures left-eye PNG
    /// screenshots into `Logs/Sim/`, writes `Logs/Sim/report.txt`, and exits cleanly.
    /// </summary>
    [InitializeOnLoad]
    public static class SimulatorRun
    {
        const string PrimarySimPath = "/Applications/MetaXRSimulator.app/Contents/Resources/MetaXRSimulator";
        const string FallbackSimPath = "/Volumes/MagicStuff/Applications/MetaXRSimulator.app/Contents/Resources/MetaXRSimulator";
        const string OutputDir = "Logs/Sim";
        const string ScriptedKey = "AgentMasterVR.SimulatorRun.Scripted";

        static SimulatorRun()
        {
            EditorApplication.playModeStateChanged += change =>
            {
                if (change == PlayModeStateChange.EnteredPlayMode && SessionState.GetBool(ScriptedKey, false))
                    LaunchRunner();
                if (change == PlayModeStateChange.EnteredEditMode && SessionState.GetBool(ScriptedKey, false))
                {
                    SessionState.EraseBool(ScriptedKey);
                    var ok = File.Exists(Path.Combine(OutputDir, "report.txt"));
                    if (!ok)
                        Debug.LogError("[Sim] PlayMode ended before SimulatorRun completed.");
                    EditorApplication.Exit(ok ? 0 : 1);
                }
            };
        }

        [MenuItem("Agent Master VR/Play in XR Simulator")]
        public static void Play() => Enter(scripted: false);

        public static void Run() => Enter(scripted: true);

        static void Enter(bool scripted)
        {
            UseSimulator();
            if (scripted)
                Environment.SetEnvironmentVariable("AGENT_MASTER_VR_STUDIO", "1");
            EditorSettings.asyncShaderCompilation = false;
            EditorSceneManager.OpenScene(ProjectSetup.ScenePath);
            SessionState.SetBool(ScriptedKey, scripted);
            EditorApplication.EnterPlaymode();
        }

        static void UseSimulator()
        {
            var root = Directory.Exists(PrimarySimPath) ? PrimarySimPath : FallbackSimPath;
            var runtime = Path.Combine(root, "meta_openxr_simulator.json");
            if (!File.Exists(runtime))
                throw new FileNotFoundException("Meta XR Simulator isn't installed.", runtime);
            Environment.SetEnvironmentVariable("XR_RUNTIME_JSON", runtime);
            Environment.SetEnvironmentVariable("XR_SELECTED_RUNTIME_JSON", runtime);
            Environment.SetEnvironmentVariable("META_XRSIM_CONFIG_JSON",
                Path.Combine(root, "config", "sim_core_configuration.json"));
        }

        static void LaunchRunner()
        {
            Directory.CreateDirectory(OutputDir);
            foreach (var old in Directory.GetFiles(OutputDir))
                File.Delete(old);

            var host = new GameObject("SimRunner");
            UnityEngine.Object.DontDestroyOnLoad(host);
            host.AddComponent<SimRunner>();
        }

        sealed class SimRunner : MonoBehaviour
        {
            readonly StringBuilder report = new();

            void Start() => StartCoroutine(RunRoutine());

            IEnumerator RunRoutine()
            {
                yield return new WaitForSecondsRealtime(3.0f);

                var failed = false;
                BoardClient client = null;
                WorkspaceRig rig = null;
                VrVoiceController voice = null;
                AgentOrbConsole orb = null;
                SpatialBoardPanel board = null;
                TaskInspectorPanel inspector = null;
                VisualStageManager stage = null;
                OVRCameraRig ovrRig = null;

                try
                {
                    client = FindAnyObjectByType<BoardClient>();
                    rig = FindAnyObjectByType<WorkspaceRig>();
                    voice = FindAnyObjectByType<VrVoiceController>();
                    orb = FindAnyObjectByType<AgentOrbConsole>();
                    board = FindAnyObjectByType<SpatialBoardPanel>();
                    inspector = FindAnyObjectByType<TaskInspectorPanel>();
                    stage = FindAnyObjectByType<VisualStageManager>();
                    ovrRig = FindAnyObjectByType<OVRCameraRig>();

                    if (client == null || rig == null || orb == null || board == null || inspector == null || stage == null || ovrRig == null)
                        throw new InvalidOperationException("Workspace components missing in Main scene.");

                    client.EnterDemoMode();
                    rig.RecenterNow();
                }
                catch (Exception e)
                {
                    failed = true;
                    Log($"FAILED: {e}");
                }

                if (!failed)
                {
                    yield return new WaitForSecondsRealtime(1.0f);

                    try
                    {
                        var hologram = FindAnyObjectByType<VisualHologram>();
                        if (hologram == null)
                            throw new InvalidOperationException("Expected at least one VisualHologram after EnterDemoMode.");

                        Log($"XR device '{XRSettings.loadedDeviceName}', HMD present {OVRManager.isHmdPresent}, head tracked {OVRPlugin.GetNodePositionTracked(OVRPlugin.Node.Head)}");
                        Log($"Board tasks {client.Reducer.GetSortedTasks(false).Count}, visuals {client.Reducer.GetVisuals().Count}");
                        Log($"Active renderers: orb={ActiveRenderers(orb.gameObject)}, board={ActiveRenderers(board.gameObject)}, inspector={ActiveRenderers(inspector.gameObject)}, hologram={ActiveRenderers(hologram.gameObject)}");
                    }
                    catch (Exception e)
                    {
                        failed = true;
                        Log($"FAILED: {e}");
                    }
                }

                if (!failed)
                {
                    yield return CaptureAndWait("1-cockpit-graph");

                    client.CycleDemoVisual();
                    inspector.ShowTask("TASK-101");
                    yield return new WaitForSecondsRealtime(1.0f);
                    yield return CaptureAndWait("2-code-diff-and-ask");

                    client.CycleDemoVisual();
                    inspector.ShowTask("TASK-102");
                    yield return new WaitForSecondsRealtime(1.0f);
                    yield return CaptureAndWait("3-spend-chart");

                    client.CycleDemoVisual();
                    voice?.SubmitTranscribedPrompt("Show me the release checklist status");
                    yield return new WaitForSecondsRealtime(1.5f);
                    yield return CaptureAndWait("4-checklist-and-voice");

                    var lastPng = Path.Combine(OutputDir, "4-checklist-and-voice.png");
                    var deadline = Time.realtimeSinceStartup + 3.0f;
                    while (Time.realtimeSinceStartup < deadline)
                    {
                        if (File.Exists(lastPng) && new FileInfo(lastPng).Length > 0)
                            break;
                        yield return null;
                    }
                    Log($"Final capture exists: {File.Exists(lastPng)}");
                }

                File.WriteAllText(Path.Combine(OutputDir, "report.txt"), report.ToString());
                EditorApplication.ExitPlaymode();
            }

            IEnumerator CaptureAndWait(string name)
            {
                yield return new WaitForEndOfFrame();
                var path = Path.Combine(OutputDir, name + ".png");
                ScreenCapture.CaptureScreenshot(path, ScreenCapture.StereoScreenCaptureMode.LeftEye);
                yield return new WaitForEndOfFrame();
                yield return new WaitForSecondsRealtime(0.4f);
                Log($"Captured {name}.png");
            }

            static int ActiveRenderers(GameObject root)
            {
                var count = 0;
                foreach (var r in root.GetComponentsInChildren<Renderer>(false))
                {
                    if (r.enabled && r.gameObject.activeInHierarchy)
                        count++;
                }
                return count;
            }

            void Log(string line)
            {
                report.AppendLine(line);
                Debug.Log($"[Sim] {line}");
            }
        }
    }
}
