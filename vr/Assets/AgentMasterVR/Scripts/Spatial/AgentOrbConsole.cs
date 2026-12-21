using System;
using AgentMasterVR.Net;
using AgentMasterVR.Voice;
using Oculus.Interaction;
using Oculus.Interaction.Surfaces;
using TMPro;
using UnityEngine;

namespace AgentMasterVR.Spatial
{
    /// <summary>
    /// VisionOS Voice Companion Dock & Luminous Fresnel Plasma Orb:
    /// clickable holographic orb with gyroscopic halos and 24-bar audio equalizer,
    /// anchored above a +22° up-tilted dark-glass console displaying live STT/connection
    /// status, animated VU meter, live captions, and rounded pill controls.
    /// </summary>
    public sealed class AgentOrbConsole : MonoBehaviour
    {
        public const float Width = 0.59f;
        public const float Height = 0.225f;
        const int SpectrumBarCount = 24;
        const float VuFullWidth = 0.112f;

        static readonly int BaseColorId = Shader.PropertyToID("_BaseColor");
        static readonly int SecondaryColorId = Shader.PropertyToID("_SecondaryColor");
        static readonly int AudioLevelId = Shader.PropertyToID("_AudioLevel");
        static readonly int IntensityId = Shader.PropertyToID("_Intensity");

        BoardClient client;
        VrVoiceController voice;
        WorkspaceRig rig;

        Transform orbPivot;
        Transform orbCore;
        Transform ringInner;
        Transform ringOuter;
        Renderer orbRenderer;
        Renderer ringInnerRenderer;
        Renderer ringOuterRenderer;
        readonly Transform[] spectrumBars = new Transform[SpectrumBarCount];
        readonly Renderer[] spectrumRenderers = new Renderer[SpectrumBarCount];

        Renderer phaseDot;
        TextMeshPro phaseBadge;
        PillHandle statusPill;
        TextMeshPro liveStatusText;
        Transform vuFill;
        Renderer vuFillRenderer;
        TextMeshPro captionText;

        TactileButtonHandle talkBtn;
        TactileButtonHandle vadBtn;
        TactileButtonHandle typeBtn;
        TactileButtonHandle modeBtn;
        TactileButtonHandle roomBtn;

        MaterialPropertyBlock orbPropBlock;

        public void Init(BoardClient boardClient, VrVoiceController voiceController, WorkspaceRig workspaceRig)
        {
            orbPropBlock ??= new MaterialPropertyBlock();
            client = boardClient;
            voice = voiceController;
            rig = workspaceRig;

            Build();

            if (voice != null) voice.StateChanged += Refresh;
            if (client != null)
            {
                client.StatusChanged += _ => Refresh();
                client.SpeechStatusChanged += Refresh;
                client.BoardChanged += Refresh;
            }
            Refresh();
        }

        void OnDestroy()
        {
            if (voice != null) voice.StateChanged -= Refresh;
            if (client != null)
            {
                client.SpeechStatusChanged -= Refresh;
                client.BoardChanged -= Refresh;
            }
        }

        void Build()
        {
            // Floating Plasma Orb centered comfortably above the docked glass console.
            orbPivot = new GameObject("VoiceOrb").transform;
            orbPivot.SetParent(transform, false);
            orbPivot.localPosition = new Vector3(0f, 0.222f, 0.01f);

            orbCore = SpatialPrimitives.CreateSphere("Core", orbPivot, SpatialPrimitives.OrbMaterial,
                Vector3.zero, Vector3.one * 0.092f, SpatialPrimitives.AccentCyan);
            orbRenderer = orbCore.GetComponent<Renderer>();

            // Make the glowing Orb itself directly clickable (controller ray + hand poke).
            var orbInteractive = new GameObject("OrbInteractive");
            orbInteractive.SetActive(false);
            orbInteractive.transform.SetParent(orbPivot, false);
            var orbCol = orbInteractive.AddComponent<SphereCollider>();
            orbCol.radius = 0.058f;
            var colSurf = orbInteractive.AddComponent<ColliderSurface>();
            colSurf.InjectAllColliderSurface(orbCol);
            var orbRay = orbInteractive.AddComponent<RayInteractable>();
            orbRay.InjectAllRayInteractable(colSurf);
            orbRay.WhenPointerEventRaised += e => { if (e.Type == PointerEventType.Select) voice?.ToggleTalk(); };

            var orbPokeGo = new GameObject("OrbPoke");
            orbPokeGo.SetActive(false);
            orbPokeGo.transform.SetParent(orbInteractive.transform, false);
            var pokePlane = orbPokeGo.AddComponent<PlaneSurface>();
            pokePlane.InjectAllPlaneSurface(PlaneSurface.NormalFacing.Backward, false);
            var clipper = orbPokeGo.AddComponent<BoundsClipper>();
            clipper.Size = new Vector3(0.11f, 0.11f, 0.11f);
            var clipped = orbPokeGo.AddComponent<ClippedPlaneSurface>();
            clipped.InjectAllClippedPlaneSurface(pokePlane, new IBoundsClipper[] { clipper });
            var orbPoke = orbPokeGo.AddComponent<PokeInteractable>();
            orbPoke.InjectAllPokeInteractable(clipped);
            orbPoke.WhenPointerEventRaised += e => { if (e.Type == PointerEventType.Select) voice?.ToggleTalk(); };
            orbPokeGo.SetActive(true);
            orbInteractive.SetActive(true);

            ringInner = SpatialPrimitives.CreateTorusRing("RingInner", orbPivot, SpatialPrimitives.GlowMaterial,
                Vector3.zero, 0.142f, SpatialPrimitives.AccentCyan);
            ringInnerRenderer = ringInner.GetComponent<Renderer>();
            ringInner.localRotation = Quaternion.Euler(26f, 0f, 16f);

            ringOuter = SpatialPrimitives.CreateTorusRing("RingOuter", orbPivot, SpatialPrimitives.GlowMaterial,
                Vector3.zero, 0.174f, SpatialPrimitives.AccentViolet);
            ringOuterRenderer = ringOuter.GetComponent<Renderer>();
            ringOuter.localRotation = Quaternion.Euler(-30f, 18f, -18f);

            for (var i = 0; i < SpectrumBarCount; i++)
            {
                var angle = (i / (float)SpectrumBarCount) * Mathf.PI * 2f;
                var pos = new Vector3(Mathf.Cos(angle) * 0.082f, -0.054f, Mathf.Sin(angle) * 0.082f);
                var bar = SpatialPrimitives.CreateBox($"SpecBar_{i}", orbPivot, SpatialPrimitives.GlowMaterial,
                    pos, new Vector3(0.0045f, 0.009f, 0.0045f), SpatialPrimitives.AccentCyan);
                spectrumBars[i] = bar;
                spectrumRenderers[i] = bar.GetComponent<Renderer>();
            }

            // Sleek VisionOS frosted glass dock tilted +22° UPWARD to face the wearer's eyes.
            var deck = new GameObject("ConsoleDeck").transform;
            deck.SetParent(transform, false);
            deck.localPosition = Vector3.zero;
            deck.localRotation = Quaternion.Euler(22f, 0f, 0f);

            SpatialPrimitives.CreateGlassRect("DeckGlass", deck, Vector3.zero,
                new Vector2(Width, Height), 0.024f,
                SpatialPrimitives.GlassWindowTop, SpatialPrimitives.GlassWindowBottom,
                SpatialPrimitives.GlassBorderSubtle, borderWidth: 0.0022f, topHighlight: 0.9f, sortingOrder: 0);

            // Row 1: Header (Phase badge + STT/Live pill)
            phaseDot = SpatialPrimitives.CreateSphere("PhaseDot", deck, SpatialPrimitives.GlowMaterial,
                new Vector3(-Width * 0.5f + 0.026f, 0.086f, -0.0025f), Vector3.one * 0.009f, SpatialPrimitives.AccentCyan)
                .GetComponent<Renderer>();

            phaseBadge = SpatialPrimitives.CreateText("PhaseBadge", deck,
                new Vector3(-Width * 0.5f + 0.042f + 0.11f, 0.086f, -0.003f), new Vector2(0.22f, 0.026f),
                0.112f, SpatialPrimitives.AccentCyan, TextAlignmentOptions.MidlineLeft, false, sortingOrder: 10);

            statusPill = SpatialPrimitives.CreatePillBadge("StatusPill", deck,
                new Vector3(0.172f, 0.086f, -0.002f), new Vector2(0.185f, 0.023f),
                "LIVE", new Color(0.07f, 0.22f, 0.20f, 0.9f), SpatialPrimitives.AccentTeal, SpatialPrimitives.AccentTeal, 0.088f, sortingOrder: 4);

            SpatialPrimitives.CreateDivider("HeaderDivider", deck, new Vector3(0f, 0.066f, -0.0015f), Width - 0.048f);

            // Row 2: Always-visible Live Status / Error Strip + VU Energy Bar
            liveStatusText = SpatialPrimitives.CreateText("LiveStatus", deck,
                new Vector3(-0.070f, 0.046f, -0.003f), new Vector2(0.39f, 0.024f),
                0.098f, SpatialPrimitives.TextSecondary, TextAlignmentOptions.MidlineLeft, false, sortingOrder: 10);

            SpatialPrimitives.CreateGlassRect("VuTrack", deck, new Vector3(0.205f, 0.046f, -0.0015f),
                new Vector2(VuFullWidth, 0.008f), 0.004f,
                SpatialPrimitives.GlassWellTop, SpatialPrimitives.GlassWellBottom,
                SpatialPrimitives.GlassBorderSubtle, borderWidth: 0.001f, topHighlight: 0f, sortingOrder: 2);

            var vuGo = SpatialPrimitives.CreateBox("VuFill", deck, SpatialPrimitives.GlowMaterial,
                new Vector3(0.205f - VuFullWidth * 0.5f, 0.046f, -0.0025f),
                new Vector3(0.004f, 0.006f, 0.002f), SpatialPrimitives.AccentCyan);
            vuFill = vuGo;
            vuFillRenderer = vuGo.GetComponent<Renderer>();

            // Row 3: Recessed Obsidian Transcript Well
            SpatialPrimitives.CreateGlassRect("CaptionWell", deck, new Vector3(0f, -0.006f, -0.001f),
                new Vector2(Width - 0.044f, 0.068f), 0.013f,
                SpatialPrimitives.GlassWellTop, SpatialPrimitives.GlassWellBottom,
                new Color(1f, 1f, 1f, 0.08f), borderWidth: 0.0014f, topHighlight: 0.25f, sortingOrder: 2);

            captionText = SpatialPrimitives.CreateText("Captions", deck,
                new Vector3(0f, -0.006f, -0.0035f), new Vector2(Width - 0.068f, 0.056f),
                0.105f, SpatialPrimitives.TextPrimary, TextAlignmentOptions.TopLeft, true, sortingOrder: 10);

            // Row 4: Sleek Rounded Pill Action Bar (7 spaced pills inside 0.59m width)
            var plane = SpatialPrimitives.CreatePanelPlane(deck, Vector3.zero);
            const float btnY = -0.072f;
            const float btnH = 0.036f;

            talkBtn = SpatialPrimitives.CreateButton("TalkBtn", deck, plane, new Vector3(-0.212f, btnY, 0f),
                new Vector2(0.106f, btnH), "SPEAK", () => voice?.ToggleTalk(),
                new Color(0.11f, 0.20f, 0.34f, 0.92f), SpatialPrimitives.AccentCyan, 0.118f);

            vadBtn = SpatialPrimitives.CreateButton("VadBtn", deck, plane, new Vector3(-0.116f, btnY, 0f),
                new Vector2(0.068f, btnH), "AUTO", () => voice?.ToggleAutoVad(),
                SpatialPrimitives.ButtonBase, SpatialPrimitives.TextMuted, 0.104f);

            typeBtn = SpatialPrimitives.CreateButton("TypeBtn", deck, plane, new Vector3(-0.042f, btnY, 0f),
                new Vector2(0.066f, btnH), "TYPE", () => voice?.OpenKeyboardDictation(),
                SpatialPrimitives.ButtonBase, SpatialPrimitives.AccentCyan, 0.104f);

            SpatialPrimitives.CreateButton("VisualBtn", deck, plane, new Vector3(0.028f, btnY, 0f),
                new Vector2(0.058f, btnH), "3D", () => client?.CycleDemoVisual(),
                SpatialPrimitives.ButtonBase, SpatialPrimitives.AccentViolet, 0.108f);

            roomBtn = SpatialPrimitives.CreateButton("RoomBtn", deck, plane, new Vector3(0.096f, btnY, 0f),
                new Vector2(0.064f, btnH), "ROOM", () => rig?.TogglePassthrough(),
                SpatialPrimitives.ButtonBase, SpatialPrimitives.AccentAmber, 0.104f);

            modeBtn = SpatialPrimitives.CreateButton("ModeBtn", deck, plane, new Vector3(0.166f, btnY, 0f),
                new Vector2(0.062f, btnH), "LIVE", () => client?.ToggleLiveOrDemo(),
                SpatialPrimitives.ButtonBase, SpatialPrimitives.AccentGreen, 0.104f);

            SpatialPrimitives.CreateButton("RecenterBtn", deck, plane, new Vector3(0.236f, btnY, 0f),
                new Vector2(0.064f, btnH), "RESET", () => rig?.RecenterNow(),
                SpatialPrimitives.ButtonBase, null, 0.102f);
        }

        void Update()
        {
            if (orbCore == null) return;
            var level = voice != null ? voice.CurrentAudioLevel : 0f;
            var phase = voice != null ? voice.Phase : VoicePhase.Idle;

            var breath = Mathf.Sin(Time.unscaledTime * 2.2f) * 0.0022f;
            var basePulse = 0.092f + breath + level * 0.024f;
            orbCore.localScale = Vector3.one * basePulse;

            var spin = phase == VoicePhase.Thinking ? 95f : phase == VoicePhase.Speaking ? 65f : phase == VoicePhase.Listening ? 50f : 20f;
            ringInner.Rotate(Time.unscaledDeltaTime * spin, Time.unscaledDeltaTime * spin * 0.7f, 0f, Space.Self);
            ringOuter.Rotate(-Time.unscaledDeltaTime * spin * 0.55f, Time.unscaledDeltaTime * spin * 0.38f, 0f, Space.Self);

            var phaseColor = PhaseColor(phase);
            var secondaryColor = phase == VoicePhase.Thinking ? SpatialPrimitives.AccentAmber : SpatialPrimitives.AccentViolet;

            if (orbRenderer != null)
            {
                orbPropBlock ??= new MaterialPropertyBlock();
                orbRenderer.GetPropertyBlock(orbPropBlock);
                orbPropBlock.SetColor(BaseColorId, phaseColor);
                orbPropBlock.SetColor(SecondaryColorId, secondaryColor);
                orbPropBlock.SetFloat(AudioLevelId, level);
                orbPropBlock.SetFloat(IntensityId, phase == VoicePhase.Idle ? 1.15f : 1.55f);
                orbRenderer.SetPropertyBlock(orbPropBlock);
            }

            for (var i = 0; i < SpectrumBarCount; i++)
            {
                var wave = 0.25f + 0.75f * Mathf.Abs(Mathf.Sin(Time.unscaledTime * 7.5f + i * 0.45f));
                var h = 0.007f + level * 0.044f * wave;
                var s = spectrumBars[i].localScale;
                spectrumBars[i].localScale = new Vector3(s.x, h, s.z);
                SpatialPrimitives.SetRendererColor(spectrumRenderers[i], phaseColor);
            }

            if (vuFill != null)
            {
                var norm = phase == VoicePhase.Listening
                    ? Mathf.Max(0.08f, level)
                    : phase == VoicePhase.Speaking
                        ? Mathf.Max(0.10f, level)
                        : phase == VoicePhase.Thinking || phase == VoicePhase.Transcribing
                            ? 0.35f + 0.30f * Mathf.Abs(Mathf.Sin(Time.unscaledTime * 5f))
                            : 0.04f;
                var w = Mathf.Max(0.005f, VuFullWidth * Mathf.Clamp01(norm));
                vuFill.localScale = new Vector3(w, 0.006f, 0.002f);
                vuFill.localPosition = new Vector3(0.205f - (VuFullWidth - w) * 0.5f, 0.046f, -0.0025f);
                SpatialPrimitives.SetRendererColor(vuFillRenderer, phaseColor);
            }
        }

        public void Refresh()
        {
            if (phaseBadge == null) return;
            var phase = voice != null ? voice.Phase : VoicePhase.Idle;
            var phaseColor = PhaseColor(phase);

            SpatialPrimitives.SetRendererColor(phaseDot, phaseColor);
            SpatialPrimitives.SetRendererColor(ringInnerRenderer, phaseColor);
            SpatialPrimitives.SetRendererColor(ringOuterRenderer,
                phase == VoicePhase.Thinking ? SpatialPrimitives.AccentAmber : SpatialPrimitives.AccentViolet);

            var scopeLabel = voice != null && voice.ScopeToFocusedTask && !string.IsNullOrEmpty(voice.FocusedTaskId)
                ? voice.FocusedTaskId
                : "MANAGER";
            phaseBadge.color = phaseColor;
            SpatialPrimitives.SetText(phaseBadge, $"{PhaseVerb(phase)} · {scopeLabel}");

            if (client != null)
            {
                var tasks = client.Reducer.GetSortedTasks(false);
                var waiting = 0;
                foreach (var t in tasks)
                {
                    if (t.RunState == "awaiting_input") waiting++;
                }

                if (client.IsDemoMode)
                {
                    SpatialPrimitives.SetPillStyle(statusPill, "DEMO MODE",
                        new Color(0.26f, 0.19f, 0.06f, 0.92f),
                        new Color(SpatialPrimitives.AccentAmber.r, SpatialPrimitives.AccentAmber.g, SpatialPrimitives.AccentAmber.b, 0.55f),
                        SpatialPrimitives.AccentAmber);
                }
                else if (client.SpeechState == "error" || client.SpeechState == "unavailable")
                {
                    SpatialPrimitives.SetPillStyle(statusPill, "STT ERR · USE TYPE",
                        new Color(0.28f, 0.09f, 0.12f, 0.92f),
                        new Color(SpatialPrimitives.AccentRed.r, SpatialPrimitives.AccentRed.g, SpatialPrimitives.AccentRed.b, 0.55f),
                        SpatialPrimitives.AccentRed);
                }
                else
                {
                    var label = waiting > 0 ? $"LIVE · {waiting} WAIT" : "LIVE · READY";
                    SpatialPrimitives.SetPillStyle(statusPill, label,
                        new Color(0.06f, 0.22f, 0.18f, 0.92f),
                        new Color(SpatialPrimitives.AccentTeal.r, SpatialPrimitives.AccentTeal.g, SpatialPrimitives.AccentTeal.b, 0.50f),
                        SpatialPrimitives.AccentTeal);
                }
            }

            if (voice != null)
            {
                var hasErr = !string.IsNullOrEmpty(voice.LastError);
                liveStatusText.color = hasErr
                    ? SpatialPrimitives.AccentRed
                    : phase == VoicePhase.Idle
                        ? SpatialPrimitives.TextSecondary
                        : phaseColor;
                SpatialPrimitives.SetText(liveStatusText, voice.StatusCaption);

                if (!string.IsNullOrEmpty(voice.LastAssistantReply))
                {
                    var youLine = string.IsNullOrEmpty(voice.LastUserTranscript)
                        ? ""
                        : $"<color=#7DD3FC><b>You:</b> {SpatialFonts.SanitizeText(voice.LastUserTranscript)}</color>\n";
                    captionText.text = $"{youLine}<color=#F1F5F9>{SpatialFonts.SanitizeText(voice.LastAssistantReply)}</color>";
                }
                else if (!string.IsNullOrEmpty(voice.LastUserTranscript))
                {
                    captionText.text = $"<color=#7DD3FC><b>You:</b></color> {SpatialFonts.SanitizeText(voice.LastUserTranscript)}";
                }
                else
                {
                    captionText.text = "<color=#8895AA>Hold/tap right A or poke SPEAK to talk, or tap TYPE (B) for Quest keyboard dictation.</color>";
                }

                talkBtn.Label.text = phase == VoicePhase.Listening ? "SEND" : phase == VoicePhase.Speaking ? "STOP" : "SPEAK";
                SpatialPrimitives.SetButtonColors(talkBtn,
                    phase == VoicePhase.Listening
                        ? new Color(0.08f, 0.34f, 0.24f, 0.95f)
                        : phase == VoicePhase.Speaking
                            ? new Color(0.10f, 0.26f, 0.38f, 0.95f)
                            : new Color(0.11f, 0.20f, 0.34f, 0.92f),
                    accentColor: phaseColor);

                vadBtn.Label.text = voice.AutoVadEnabled ? "AUTO ON" : "AUTO";
                vadBtn.Highlighted = voice.AutoVadEnabled;
                SpatialPrimitives.SetButtonColors(vadBtn,
                    voice.AutoVadEnabled ? new Color(0.09f, 0.28f, 0.24f, 0.92f) : SpatialPrimitives.ButtonBase,
                    accentColor: voice.AutoVadEnabled ? SpatialPrimitives.AccentGreen : SpatialPrimitives.TextMuted);
            }

            if (client != null)
            {
                modeBtn.Label.text = client.IsDemoMode ? "DEMO" : "LIVE";
                SpatialPrimitives.SetButtonColors(modeBtn, SpatialPrimitives.ButtonBase,
                    accentColor: client.IsDemoMode ? SpatialPrimitives.AccentAmber : SpatialPrimitives.AccentGreen);
            }

            if (rig != null)
            {
                roomBtn.Label.text = rig.PassthroughEnabled ? "ROOM" : "VR";
            }
        }

        static string PhaseVerb(VoicePhase phase) => phase switch
        {
            VoicePhase.Listening => "LISTENING",
            VoicePhase.Transcribing => "TRANSCRIBING",
            VoicePhase.Thinking => "THINKING",
            VoicePhase.Speaking => "SPEAKING",
            _ => "READY"
        };

        static Color PhaseColor(VoicePhase phase) => phase switch
        {
            VoicePhase.Listening => SpatialPrimitives.AccentGreen,
            VoicePhase.Transcribing => SpatialPrimitives.AccentAmber,
            VoicePhase.Thinking => SpatialPrimitives.AccentViolet,
            VoicePhase.Speaking => SpatialPrimitives.AccentCyan,
            _ => SpatialPrimitives.AccentCyan
        };
    }
}
