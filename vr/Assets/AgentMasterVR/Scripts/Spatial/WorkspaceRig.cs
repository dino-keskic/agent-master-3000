using System.Collections;
using AgentMasterVR.Net;
using AgentMasterVR.Visuals;
using AgentMasterVR.Voice;
using UnityEngine;

namespace AgentMasterVR.Spatial
{
    /// <summary>
    /// Root orchestrator for the Meta Quest 3 mixed-reality VisionOS cockpit:
    /// wires `BoardClient`, `VrVoiceController`, `AgentOrbConsole`,
    /// `SpatialBoardPanel`, `TaskInspectorPanel`, `VisualStageManager`,
    /// Passthrough / Studio Dome switching, Quest controller shortcuts, and recentering.
    /// </summary>
    [DefaultExecutionOrder(-500)]
    public sealed class WorkspaceRig : MonoBehaviour
    {
        const float TrackingTimeout = 3f;

        BoardClient client;
        VrVoiceController voice;
        VisualStageManager stage;

        OVRCameraRig cameraRig;
        OVRManager ovrManager;
        Transform eyes;

        GameObject studioEnvironment;
        AgentOrbConsole orbConsole;
        SpatialBoardPanel boardPanel;
        TaskInspectorPanel inspectorPanel;
        GameObject orbFrame;
        GameObject boardFrame;
        GameObject inspectorFrame;

        public bool PassthroughEnabled { get; private set; } = true;

        bool placed;
        float settleUntil;
        Vector3 placedFrom;

        void Awake()
        {
            if (System.Environment.GetEnvironmentVariable("AGENT_MASTER_VR_STUDIO") == "1")
                PassthroughEnabled = false;

            client = GetComponent<BoardClient>() ?? gameObject.AddComponent<BoardClient>();
            voice = GetComponent<VrVoiceController>() ?? gameObject.AddComponent<VrVoiceController>();
            stage = GetComponent<VisualStageManager>() ?? gameObject.AddComponent<VisualStageManager>();

            voice.Bind(client);
            stage.Bind(client);

            BuildStudioEnvironment();
            cameraRig = FindAnyObjectByType<OVRCameraRig>();
            ovrManager = cameraRig != null ? cameraRig.GetComponent<OVRManager>() : FindAnyObjectByType<OVRManager>();
            eyes = cameraRig != null ? cameraRig.centerEyeAnchor : Camera.main != null ? Camera.main.transform : null;
            ApplyEnvironmentMode();
            BuildCockpit();
        }

        IEnumerator Start()
        {
            if (cameraRig == null)
                cameraRig = FindAnyObjectByType<OVRCameraRig>();
            if (ovrManager == null)
                ovrManager = cameraRig != null ? cameraRig.GetComponent<OVRManager>() : FindAnyObjectByType<OVRManager>();
            if (eyes == null)
                eyes = cameraRig != null ? cameraRig.centerEyeAnchor : Camera.main != null ? Camera.main.transform : null;

            if (OVRManager.display != null)
                OVRManager.display.RecenteredPose += OnRecentered;

            ApplyEnvironmentMode();

            for (var waited = 0f; waited < TrackingTimeout && !OVRPlugin.GetNodePositionTracked(OVRPlugin.Node.Head); waited += Time.unscaledDeltaTime)
                yield return null;
            yield return null;
            PlaceCockpit();
        }

        void OnDestroy()
        {
            if (OVRManager.display != null)
                OVRManager.display.RecenteredPose -= OnRecentered;
        }

        void Update()
        {
            SpatialPrimitives.TickButtons();

            if (placed && eyes != null && Time.unscaledTime < settleUntil && Vector3.Distance(eyes.position, placedFrom) > 0.3f)
                PlaceCockpit();

            // Quest Touch controller shortcuts:
            // Right A (or Left X): hold >=0.35s to release-send, or quick tap -> auto-stop on silence
            if (OVRInput.GetDown(OVRInput.Button.One, OVRInput.Controller.RTouch) ||
                OVRInput.GetDown(OVRInput.Button.One, OVRInput.Controller.LTouch))
                voice?.HandleTalkButtonDown();
            if (OVRInput.GetUp(OVRInput.Button.One, OVRInput.Controller.RTouch) ||
                OVRInput.GetUp(OVRInput.Button.One, OVRInput.Controller.LTouch))
                voice?.HandleTalkButtonUp();

            // Right B: native Quest keyboard + on-device dictation fallback
            if (OVRInput.GetDown(OVRInput.Button.Two, OVRInput.Controller.RTouch))
                voice?.OpenKeyboardDictation();

            // Left Y or Menu button: recenter spatial cockpit
            if (OVRInput.GetDown(OVRInput.Button.Two, OVRInput.Controller.LTouch) ||
                OVRInput.GetDown(OVRInput.Button.Start, OVRInput.Controller.LTouch))
                RecenterNow();
        }

        void BuildStudioEnvironment()
        {
            studioEnvironment = new GameObject("StudioEnvironment");

            // Inverted deep obsidian sky sphere + subtle glowing horizon rings
            var dome = SpatialPrimitives.CreateSphere("SkyDome", studioEnvironment.transform, SpatialPrimitives.DomeMaterial,
                Vector3.zero, Vector3.one * 24f, new Color(0.022f, 0.030f, 0.058f, 1f));
            var mesh = dome.GetComponent<MeshFilter>().mesh;
            var tris = mesh.triangles;
            for (var i = 0; i < tris.Length; i += 3)
            {
                (tris[i], tris[i + 1]) = (tris[i + 1], tris[i]);
            }
            mesh.triangles = tris;
            mesh.RecalculateNormals();

            SpatialPrimitives.CreateTorusRing("HorizonOuter", studioEnvironment.transform, SpatialPrimitives.GlowMaterial,
                new Vector3(0f, -0.02f, 0f), 4.4f, new Color(0.10f, 0.24f, 0.42f, 0.45f));
            SpatialPrimitives.CreateTorusRing("HorizonInner", studioEnvironment.transform, SpatialPrimitives.GlowMaterial,
                new Vector3(0f, -0.015f, 0f), 2.3f, new Color(0.18f, 0.56f, 0.78f, 0.55f));

            studioEnvironment.SetActive(false);
        }

        void BuildCockpit()
        {
            orbFrame = SpatialPrimitives.CreateGrabbableWindow("AgentOrbConsole",
                AgentOrbConsole.Width, AgentOrbConsole.Height);
            orbConsole = orbFrame.AddComponent<AgentOrbConsole>();
            orbConsole.Init(client, voice, this);

            boardFrame = SpatialPrimitives.CreateGrabbableWindow("SpatialBoard",
                SpatialBoardPanel.Width, SpatialBoardPanel.Height);
            boardPanel = boardFrame.AddComponent<SpatialBoardPanel>();
            boardPanel.Init(client, OnSelectTask);

            inspectorFrame = SpatialPrimitives.CreateGrabbableWindow("TaskInspector",
                TaskInspectorPanel.Width, TaskInspectorPanel.Height);
            inspectorPanel = inspectorFrame.AddComponent<TaskInspectorPanel>();
            inspectorPanel.Init(client, voice, stage);
        }

        void OnSelectTask(string taskId)
        {
            voice.FocusedTaskId = taskId;
            voice.OpenTaskIds.Clear();
            voice.OpenTaskIds.Add(taskId);
            boardPanel.SetFocusedTask(taskId);
            inspectorPanel.ShowTask(taskId);
            orbConsole.Refresh();
        }

        public void TogglePassthrough()
        {
            PassthroughEnabled = !PassthroughEnabled;
            ApplyEnvironmentMode();
            orbConsole?.Refresh();
        }

        void ApplyEnvironmentMode()
        {
            if (ovrManager != null)
                ovrManager.isInsightPassthroughEnabled = PassthroughEnabled;
            var passthroughLayer = FindAnyObjectByType<OVRPassthroughLayer>(FindObjectsInactive.Include);
            if (passthroughLayer != null)
                passthroughLayer.enabled = PassthroughEnabled;
            if (studioEnvironment != null)
                studioEnvironment.SetActive(!PassthroughEnabled);

            var eyeCam = cameraRig != null && cameraRig.centerEyeAnchor != null
                ? cameraRig.centerEyeAnchor.GetComponent<Camera>()
                : Camera.main;
            if (eyeCam != null)
            {
                eyeCam.clearFlags = CameraClearFlags.SolidColor;
                eyeCam.backgroundColor = PassthroughEnabled ? Color.clear : new Color(0.022f, 0.030f, 0.058f, 1f);
            }
        }

        public void RecenterNow() => PlaceCockpit();

        void OnRecentered() => StartCoroutine(PlaceAfterRecenter());

        IEnumerator PlaceAfterRecenter()
        {
            yield return null;
            yield return null;
            PlaceCockpit();
        }

        void PlaceCockpit()
        {
            var origin = eyes != null ? eyes.position : new Vector3(0f, 1.35f, 0f);
            var rawForward = eyes != null ? Vector3.ProjectOnPlane(eyes.forward, Vector3.up) : Vector3.forward;
            var forward = rawForward.sqrMagnitude > 0.0001f ? rawForward.normalized : Vector3.forward;
            var yaw = Quaternion.LookRotation(forward, Vector3.up);

            // Center lower ergonomic arm-reach deck + floating plasma orb
            if (orbFrame != null)
            {
                orbFrame.transform.SetPositionAndRotation(
                    origin + yaw * new Vector3(0f, -0.265f, 0.76f),
                    yaw);
            }

            // Left curved wing: Spatial Kanban Board
            if (boardFrame != null)
            {
                var leftRot = yaw * Quaternion.Euler(0f, -27.5f, 0f);
                boardFrame.transform.SetPositionAndRotation(
                    origin + leftRot * new Vector3(0f, 0.05f, 1.34f),
                    leftRot);
            }

            // Right curved wing: Focused Task Inspector
            if (inspectorFrame != null)
            {
                var rightRot = yaw * Quaternion.Euler(0f, 27.5f, 0f);
                inspectorFrame.transform.SetPositionAndRotation(
                    origin + rightRot * new Vector3(0f, 0.05f, 1.34f),
                    rightRot);
            }

            // Upper-center stage anchor for 3D holograms
            if (stage != null)
            {
                stage.SetAnchor(origin, yaw);
            }

            if (!placed)
                settleUntil = Time.unscaledTime + 4f;
            placed = true;
            placedFrom = origin;
        }
    }
}
