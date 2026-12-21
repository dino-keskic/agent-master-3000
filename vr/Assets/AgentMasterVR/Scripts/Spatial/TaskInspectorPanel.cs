using System;
using System.Collections.Generic;
using System.Text;
using AgentMasterVR.Core;
using AgentMasterVR.Net;
using AgentMasterVR.Visuals;
using AgentMasterVR.Voice;
using TMPro;
using UnityEngine;

namespace AgentMasterVR.Spatial
{
    /// <summary>
    /// VisionOS frosted-glass Task Inspector with segmented Stream/Diff reading well
    /// (monospace font on diffs), glowing awaiting-input approval card, voice scope
    /// toggle (`VOICE:MGR` / `VOICE:TASK`), and one-tap 3D visual projector.
    /// </summary>
    public sealed class TaskInspectorPanel : MonoBehaviour
    {
        public const float Width = 0.66f;
        public const float Height = 0.48f;

        enum InspectorTab
        {
            Stream,
            Diff
        }

        BoardClient client;
        VrVoiceController voice;
        VisualStageManager stage;

        string taskId;
        InspectorTab activeTab = InspectorTab.Stream;
        int scrollLines;
        List<DiffWorkspaceData> cachedDiffs = new();
        string diffError;
        bool diffLoading;

        TextMeshPro titleText;
        TextMeshPro metaText;
        TextMeshPro bodyText;
        TextMeshPro askText;
        Renderer readingWellRenderer;
        GameObject askBanner;
        TactileButtonHandle scopeBtn;
        TactileButtonHandle streamTabBtn;
        TactileButtonHandle diffTabBtn;
        TactileButtonHandle visualizeBtn;
        readonly List<TactileButtonHandle> askButtons = new();
        readonly List<Action> askActions = new();

        public void Init(BoardClient boardClient, VrVoiceController voiceController, VisualStageManager visualStage)
        {
            client = boardClient;
            voice = voiceController;
            stage = visualStage;
            Build();

            if (client != null) client.BoardChanged += Refresh;
            if (voice != null) voice.StateChanged += Refresh;
            Refresh();
        }

        void OnDestroy()
        {
            if (client != null) client.BoardChanged -= Refresh;
            if (voice != null) voice.StateChanged -= Refresh;
        }

        public void ShowTask(string id)
        {
            if (string.IsNullOrEmpty(id)) return;
            taskId = id;
            scrollLines = 0;
            cachedDiffs.Clear();
            diffError = null;
            client?.FetchTaskDetail(id);
            if (activeTab == InspectorTab.Diff)
                LoadDiff();
            Refresh();
        }

        void Build()
        {
            SpatialPrimitives.CreateGlassRect("WindowGlass", transform, Vector3.zero,
                new Vector2(Width, Height), 0.024f,
                SpatialPrimitives.GlassWindowTop, SpatialPrimitives.GlassWindowBottom,
                SpatialPrimitives.GlassBorderSubtle, borderWidth: 0.0022f, topHighlight: 0.9f, sortingOrder: 0);

            titleText = SpatialPrimitives.CreateText("TaskTitle", transform,
                new Vector3(-0.105f, 0.212f, -0.003f), new Vector2(0.395f, 0.026f),
                0.145f, SpatialPrimitives.TextPrimary, TextAlignmentOptions.MidlineLeft, false, sortingOrder: 10);

            metaText = SpatialPrimitives.CreateText("TaskMeta", transform,
                new Vector3(-0.105f, 0.190f, -0.003f), new Vector2(0.395f, 0.022f),
                0.100f, SpatialPrimitives.TextMuted, TextAlignmentOptions.MidlineLeft, false, sortingOrder: 10);

            var plane = SpatialPrimitives.CreatePanelPlane(transform, Vector3.zero);

            visualizeBtn = SpatialPrimitives.CreateButton("Visualize3D", transform, plane,
                new Vector3(0.148f, 0.202f, 0f), new Vector2(0.096f, 0.034f),
                "3D VIEW", OnVisualizePressed,
                SpatialPrimitives.ButtonBase, SpatialPrimitives.AccentViolet, 0.102f);

            scopeBtn = SpatialPrimitives.CreateButton("VoiceScope", transform, plane,
                new Vector3(0.256f, 0.202f, 0f), new Vector2(0.100f, 0.034f),
                "VOICE:MGR", () => voice?.ToggleScope(),
                SpatialPrimitives.ButtonBase, SpatialPrimitives.AccentCyan, 0.098f);

            SpatialPrimitives.CreateDivider("HeaderDivider", transform, new Vector3(0f, 0.172f, -0.0015f), Width - 0.048f);

            // Segmented Stream / Diff control track + Scroll pills
            const float tabY = 0.144f;
            SpatialPrimitives.CreateGlassRect("SegTrack", transform, new Vector3(-0.192f, tabY, -0.001f),
                new Vector2(0.228f, 0.034f), 0.015f,
                SpatialPrimitives.GlassWellTop, SpatialPrimitives.GlassWellBottom,
                SpatialPrimitives.GlassBorderSubtle, borderWidth: 0.0014f, topHighlight: 0.2f, sortingOrder: 2);

            streamTabBtn = SpatialPrimitives.CreateButton("TabStream", transform, plane,
                new Vector3(-0.247f, tabY, 0f), new Vector2(0.108f, 0.028f), "Stream",
                () => SwitchTab(InspectorTab.Stream), SpatialPrimitives.ButtonBase, null, fontSize: 0.108f, sortingOrder: 5);
            diffTabBtn = SpatialPrimitives.CreateButton("TabDiff", transform, plane,
                new Vector3(-0.137f, tabY, 0f), new Vector2(0.108f, 0.028f), "Diff",
                () => SwitchTab(InspectorTab.Diff), SpatialPrimitives.ButtonBase, null, fontSize: 0.108f, sortingOrder: 5);

            SpatialPrimitives.CreateButton("ScrollUp", transform, plane,
                new Vector3(0.158f, tabY, 0f), new Vector2(0.088f, 0.030f), "Older",
                () => ScrollBy(5), SpatialPrimitives.ButtonBase, null, fontSize: 0.102f);
            SpatialPrimitives.CreateButton("ScrollDown", transform, plane,
                new Vector3(0.256f, tabY, 0f), new Vector2(0.088f, 0.030f), "Newer",
                () => ScrollBy(-5), SpatialPrimitives.ButtonBase, null, fontSize: 0.102f);

            // Elevated Amber Glass Attention Card (shown when awaiting_input)
            askBanner = new GameObject("AskBanner");
            askBanner.transform.SetParent(transform, false);
            askBanner.transform.localPosition = new Vector3(0f, 0.074f, -0.002f);

            SpatialPrimitives.CreateGlassRect("AskGlass", askBanner.transform, Vector3.zero,
                new Vector2(Width - 0.048f, 0.088f), 0.014f,
                new Color(0.26f, 0.18f, 0.04f, 0.90f), new Color(0.18f, 0.12f, 0.03f, 0.92f),
                new Color(SpatialPrimitives.AccentAmber.r, SpatialPrimitives.AccentAmber.g, SpatialPrimitives.AccentAmber.b, 0.58f),
                borderWidth: 0.0020f, topHighlight: 0.7f, glowColor: SpatialPrimitives.AccentAmber, glowStrength: 0.35f, sortingOrder: 3);

            askText = SpatialPrimitives.CreateText("AskPrompt", askBanner.transform,
                new Vector3(0f, 0.021f, -0.003f), new Vector2(Width - 0.076f, 0.032f),
                0.108f, SpatialPrimitives.AccentAmber, TextAlignmentOptions.MidlineLeft, true, sortingOrder: 10);

            for (var i = 0; i < 3; i++)
            {
                var idx = i;
                var bx = -0.192f + i * 0.192f;
                var b = SpatialPrimitives.CreateButton($"AskOpt_{i}", askBanner.transform, plane,
                    new Vector3(bx, -0.020f, -0.001f), new Vector2(0.178f, 0.030f),
                    "Allow", () => TriggerAskAction(idx),
                    new Color(0.10f, 0.28f, 0.20f, 0.92f), SpatialPrimitives.AccentGreen, 0.102f, sortingOrder: 6);
                askButtons.Add(b);
                askActions.Add(null);
            }
            askBanner.SetActive(false);

            // Recessed Obsidian Reading Well
            readingWellRenderer = SpatialPrimitives.CreateGlassRect("ReadingWell", transform,
                new Vector3(0f, -0.048f, -0.001f), new Vector2(Width - 0.048f, 0.336f), 0.014f,
                SpatialPrimitives.GlassWellTop, SpatialPrimitives.GlassWellBottom,
                new Color(1f, 1f, 1f, 0.08f), borderWidth: 0.0014f, topHighlight: 0.2f, sortingOrder: 2);

            bodyText = SpatialPrimitives.CreateText("BodyText", transform,
                new Vector3(0f, -0.048f, -0.0035f), new Vector2(Width - 0.074f, 0.312f),
                0.106f, SpatialPrimitives.TextPrimary, TextAlignmentOptions.TopLeft, true, sortingOrder: 10);
        }

        void SwitchTab(InspectorTab tab)
        {
            activeTab = tab;
            scrollLines = 0;
            if (tab == InspectorTab.Diff)
                LoadDiff();
            Refresh();
        }

        void ScrollBy(int delta)
        {
            scrollLines = Math.Max(0, scrollLines + delta);
            Refresh();
        }

        void LoadDiff()
        {
            if (client == null || string.IsNullOrEmpty(taskId)) return;
            diffLoading = true;
            diffError = null;
            client.FetchTaskDiff(taskId, "uncommitted", (workspaces, err) =>
            {
                diffLoading = false;
                cachedDiffs = workspaces ?? new List<DiffWorkspaceData>();
                diffError = err;
                Refresh();
            });
        }

        void TriggerAskAction(int idx)
        {
            if (idx < 0 || idx >= askActions.Count) return;
            askActions[idx]?.Invoke();
        }

        void OnVisualizePressed()
        {
            if (client == null || stage == null || string.IsNullOrEmpty(taskId)) return;
            var task = client.Reducer.GetTask(taskId);
            if (task == null) return;

            for (var i = task.Logs.Count - 1; i >= 0; i--)
            {
                if (MermaidGraphParser.TryExtractFromMarkdown(task.Logs[i].Text, $"mermaid-{task.Id}", $"{task.Title} Diagram", task.Id, out var diagram))
                {
                    client.PresentVisual(diagram);
                    return;
                }
            }

            if (cachedDiffs.Count > 0 && cachedDiffs[0].Files.Count > 0)
            {
                var file = cachedDiffs[0].Files[0];
                var codeVisual = new VrVisualData
                {
                    Id = $"diff-{task.Id}",
                    Kind = "code",
                    Title = $"{task.Id}: {file.Path}",
                    Summary = $"+{file.Additions} -{file.Deletions}",
                    TaskId = task.Id,
                    Slot = "center",
                    UpdatedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                    CodeFilePath = file.Path
                };
                foreach (var l in file.Lines)
                {
                    if (codeVisual.CodeLines.Count >= 40) break;
                    codeVisual.CodeLines.Add(new VrCodeLineData
                    {
                        Kind = l.Kind == "add" || l.Kind == "del" ? l.Kind : "ctx",
                        Text = l.Kind == "add" ? "+ " + l.Text : l.Kind == "del" ? "- " + l.Text : "  " + l.Text,
                        LineNumber = l.NewLine > 0 ? l.NewLine : l.OldLine
                    });
                }
                client.PresentVisual(codeVisual);
                return;
            }

            var card = new VrVisualData
            {
                Id = $"card-{task.Id}",
                Kind = "card",
                Title = task.Title,
                Summary = task.TurnLastMessage ?? task.LastMessage ?? task.Prompt,
                TaskId = task.Id,
                Slot = "center",
                UpdatedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                CardSubtitle = $"{task.Id} · {task.Agent} · {task.Model}",
                CardBody = task.TurnLastMessage ?? task.LastMessage ?? task.Prompt ?? "No messages yet."
            };
            card.CardMetrics.Add(new VrMetricData { Label = "State", Value = task.RunState });
            card.CardMetrics.Add(new VrMetricData { Label = "Cost", Value = $"${task.Cost:F2}" });
            if (task.ChangeSummary != null)
                card.CardMetrics.Add(new VrMetricData { Label = "Changes", Value = $"+{task.ChangeSummary.Additions} -{task.ChangeSummary.Deletions}" });
            client.PresentVisual(card);
        }

        public void Refresh()
        {
            if (titleText == null || client == null) return;

            if (string.IsNullOrEmpty(taskId))
            {
                var list = client.Reducer.GetSortedTasks(false);
                if (list.Count > 0) taskId = list[0].Id;
            }

            var task = client.Reducer.GetTask(taskId);
            if (task == null)
            {
                titleText.text = "Select a task";
                metaText.text = "";
                bodyText.text = "Tap any card on the board to inspect its live transcript and diffs.";
                askBanner.SetActive(false);
                return;
            }

            titleText.text = $"<b>{SpatialFonts.SanitizeText(task.Title)}</b>";
            var col = client.Reducer.ColumnTitle(task.ColumnId);
            var stateColor = ColorUtility.ToHtmlStringRGB(SpatialPrimitives.RunStateColor(task.RunState));
            metaText.text = SpatialFonts.SanitizeText($"<color=#{stateColor}>{task.RunState.ToUpperInvariant()}</color> · {task.Id} · {col} · {task.Model}");

            if (voice != null)
            {
                var onTask = voice.ScopeToFocusedTask;
                scopeBtn.Label.text = onTask ? "VOICE:TASK" : "VOICE:MGR";
                SpatialPrimitives.SetButtonColors(scopeBtn, SpatialPrimitives.ButtonBase,
                    accentColor: onTask ? SpatialPrimitives.AccentGreen : SpatialPrimitives.AccentCyan);
            }

            streamTabBtn.Highlighted = activeTab == InspectorTab.Stream;
            diffTabBtn.Highlighted = activeTab == InspectorTab.Diff;
            SpatialPrimitives.SetButtonColors(streamTabBtn,
                activeTab == InspectorTab.Stream ? SpatialPrimitives.GlassCardSelected : SpatialPrimitives.ButtonBase,
                accentColor: activeTab == InspectorTab.Stream ? SpatialPrimitives.AccentCyan : SpatialPrimitives.TextMuted);
            SpatialPrimitives.SetButtonColors(diffTabBtn,
                activeTab == InspectorTab.Diff ? SpatialPrimitives.GlassCardSelected : SpatialPrimitives.ButtonBase,
                accentColor: activeTab == InspectorTab.Diff ? SpatialPrimitives.AccentCyan : SpatialPrimitives.TextMuted);

            var targetFont = activeTab == InspectorTab.Diff ? SpatialFonts.MonoFont : SpatialFonts.UiFont;
            if (targetFont != null && bodyText.font != targetFont)
                bodyText.font = targetFont;
            bodyText.fontSize = activeTab == InspectorTab.Diff ? 0.094f : 0.106f;

            UpdatePendingBanner(task);
            UpdateBody(task);
        }

        void UpdatePendingBanner(TaskData task)
        {
            var req = task.PendingRequest;
            var wellW = Width - 0.048f;
            if (req == null)
            {
                askBanner.SetActive(false);
                readingWellRenderer.transform.localPosition = new Vector3(0f, -0.048f, -0.001f);
                readingWellRenderer.transform.localScale = new Vector3(wellW, 0.336f, 1f);
                SpatialPrimitives.SetGlassStyle(readingWellRenderer, new Vector2(wellW, 0.336f), 0.014f,
                    SpatialPrimitives.GlassWellTop, SpatialPrimitives.GlassWellBottom, new Color(1f, 1f, 1f, 0.08f), 0.0014f, 0.2f);
                bodyText.rectTransform.sizeDelta = new Vector2(Width - 0.074f, 0.312f);
                bodyText.transform.localPosition = new Vector3(0f, -0.048f, -0.0035f);
                return;
            }

            askBanner.SetActive(true);
            readingWellRenderer.transform.localPosition = new Vector3(0f, -0.098f, -0.001f);
            readingWellRenderer.transform.localScale = new Vector3(wellW, 0.236f, 1f);
            SpatialPrimitives.SetGlassStyle(readingWellRenderer, new Vector2(wellW, 0.236f), 0.014f,
                SpatialPrimitives.GlassWellTop, SpatialPrimitives.GlassWellBottom, new Color(1f, 1f, 1f, 0.08f), 0.0014f, 0.2f);
            bodyText.rectTransform.sizeDelta = new Vector2(Width - 0.074f, 0.214f);
            bodyText.transform.localPosition = new Vector3(0f, -0.098f, -0.0035f);

            for (var i = 0; i < askButtons.Count; i++)
            {
                askButtons[i].Root.SetActive(false);
                askActions[i] = null;
            }

            if (req.Type == "permission")
            {
                SpatialPrimitives.SetText(askText, $"Approval ({req.ToolName}): {req.ToolCommand ?? "Execute tool"}");
                var count = Math.Min(askButtons.Count, req.PermissionOptions.Count);
                for (var i = 0; i < count; i++)
                {
                    var opt = req.PermissionOptions[i];
                    var btn = askButtons[i];
                    btn.Root.SetActive(true);
                    btn.Label.text = SpatialFonts.SanitizeText(opt.Name);
                    var isReject = opt.Kind.StartsWith("reject", StringComparison.OrdinalIgnoreCase);
                    SpatialPrimitives.SetButtonColors(btn,
                        isReject ? new Color(0.28f, 0.10f, 0.14f, 0.94f) : new Color(0.08f, 0.28f, 0.20f, 0.94f),
                        accentColor: isReject ? SpatialPrimitives.AccentRed : SpatialPrimitives.AccentGreen);
                    var reqId = req.RequestId;
                    var optId = opt.OptionId;
                    askActions[i] = () => client?.RespondToPermission(task.Id, reqId, optId);
                }
            }
            else
            {
                SpatialPrimitives.SetText(askText, string.IsNullOrEmpty(req.Message) ? "Agent is asking a question" : req.Message);
                if (req.QuestionFields.Count > 0 && req.QuestionFields[0].Options.Count > 0)
                {
                    var field = req.QuestionFields[0];
                    var count = Math.Min(askButtons.Count, field.Options.Count);
                    for (var i = 0; i < count; i++)
                    {
                        var opt = field.Options[i];
                        var btn = askButtons[i];
                        btn.Root.SetActive(true);
                        btn.Label.text = SpatialFonts.SanitizeText(opt.Label);
                        SpatialPrimitives.SetButtonColors(btn, new Color(0.11f, 0.22f, 0.36f, 0.94f), accentColor: SpatialPrimitives.AccentCyan);
                        var reqId = req.RequestId;
                        var fieldName = field.Name;
                        var val = opt.Value;
                        askActions[i] = () => client?.RespondToQuestion(task.Id, reqId, "accept", new Dictionary<string, object> { [fieldName] = val });
                    }
                }
                else
                {
                    askButtons[0].Root.SetActive(true);
                    askButtons[0].Label.text = "Decline";
                    SpatialPrimitives.SetButtonColors(askButtons[0], new Color(0.28f, 0.10f, 0.14f, 0.94f), accentColor: SpatialPrimitives.AccentRed);
                    var reqId = req.RequestId;
                    askActions[0] = () => client?.RespondToQuestion(task.Id, reqId, "decline", null);
                }
            }
        }

        void UpdateBody(TaskData task)
        {
            if (activeTab == InspectorTab.Stream)
            {
                var lines = new List<string>();
                foreach (var log in task.Logs)
                {
                    var text = SpatialFonts.SanitizeText((log.Text ?? "").Replace("\r", ""));
                    if (string.IsNullOrWhiteSpace(text)) continue;
                    var prefix = log.Type switch
                    {
                        "user_say" => "<color=#7DD3FC><b>You</b></color>  ",
                        "agent_say" => "<color=#34D399><b>Agent</b></color>  ",
                        "tool_call" => $"<color=#FBBF24><b>[{SpatialFonts.SanitizeText(log.ToolName ?? "tool")}]</b></color> ",
                        "error" => "<color=#FB7185><b>Error</b></color>  ",
                        _ => "<color=#8895AA><b>Info</b></color>  "
                    };
                    var clipped = text.Length > 240 ? text.Substring(0, 237) + "..." : text;
                    lines.Add(prefix + clipped);
                }

                if (lines.Count == 0)
                {
                    bodyText.text = SpatialFonts.SanitizeText(task.TurnLastMessage ?? task.LastMessage ?? "No transcript entries loaded yet.");
                    return;
                }

                var take = 9;
                var end = Math.Max(0, lines.Count - scrollLines);
                var start = Math.Max(0, end - take);
                var sb = new StringBuilder();
                for (var i = start; i < end; i++)
                    sb.AppendLine(lines[i]);
                bodyText.text = sb.ToString();
                return;
            }

            if (diffLoading)
            {
                bodyText.text = "Loading uncommitted diff...";
                return;
            }
            if (!string.IsNullOrEmpty(diffError))
            {
                bodyText.text = $"<color=#FB7185>Diff error: {SpatialFonts.SanitizeText(diffError)}</color>";
                return;
            }

            var diffLines = new List<string>();
            foreach (var ws in cachedDiffs)
            {
                if (!string.IsNullOrEmpty(ws.Error))
                {
                    diffLines.Add($"<color=#FBBF24>{SpatialFonts.SanitizeText(ws.Label)}: {SpatialFonts.SanitizeText(ws.Error)}</color>");
                    continue;
                }
                foreach (var f in ws.Files)
                {
                    diffLines.Add($"<b><color=#7DD3FC>{SpatialFonts.SanitizeText(f.Path)}</color></b> (+{f.Additions} -{f.Deletions})");
                    foreach (var l in f.Lines)
                    {
                        var safe = SpatialFonts.SanitizeText(l.Text).Replace("<", "&lt;").Replace(">", "&gt;");
                        diffLines.Add(l.Kind switch
                        {
                            "add" => $"<color=#34D399>+ {safe}</color>",
                            "del" => $"<color=#FB7185>- {safe}</color>",
                            "meta" => $"<color=#8895AA>{safe}</color>",
                            _ => $"  {safe}"
                        });
                    }
                }
            }

            if (diffLines.Count == 0)
            {
                bodyText.text = "Working tree is clean (no uncommitted changes).";
                return;
            }

            var maxShow = 14;
            var offset = Math.Min(scrollLines, Math.Max(0, diffLines.Count - maxShow));
            var count = Math.Min(maxShow, diffLines.Count - offset);
            var outSb = new StringBuilder();
            for (var i = 0; i < count; i++)
                outSb.AppendLine(diffLines[offset + i]);
            bodyText.text = outSb.ToString();
        }
    }
}
