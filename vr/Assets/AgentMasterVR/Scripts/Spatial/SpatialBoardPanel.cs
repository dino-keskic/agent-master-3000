using System;
using System.Collections.Generic;
using AgentMasterVR.Net;
using TMPro;
using UnityEngine;

namespace AgentMasterVR.Spatial
{
    /// <summary>
    /// VisionOS frosted obsidian Kanban board showing priority-sorted OpenCode tasks
    /// as rounded glass cards with clean right-aligned status pills (`NEEDS YOU`,
    /// `RUNNING`, `ERROR`, `IDLE`), hairline dividers, and tactile pagination pills.
    /// </summary>
    public sealed class SpatialBoardPanel : MonoBehaviour
    {
        public const float Width = 0.62f;
        public const float Height = 0.48f;
        const int PageSize = 5;

        BoardClient client;
        Action<string> onSelectTask;
        string focusedTaskId;
        int page;

        TextMeshPro headerMeta;
        TextMeshPro pageLabel;
        readonly List<TactileButtonHandle> cardButtons = new();
        readonly List<string> cardTaskIds = new();

        public void Init(BoardClient boardClient, Action<string> onTaskSelected)
        {
            client = boardClient;
            onSelectTask = onTaskSelected;
            Build();
            if (client != null) client.BoardChanged += Refresh;
            Refresh();
        }

        void OnDestroy()
        {
            if (client != null) client.BoardChanged -= Refresh;
        }

        public void SetFocusedTask(string taskId)
        {
            focusedTaskId = taskId;
            Refresh();
        }

        void Build()
        {
            SpatialPrimitives.CreateGlassRect("WindowGlass", transform, Vector3.zero,
                new Vector2(Width, Height), 0.024f,
                SpatialPrimitives.GlassWindowTop, SpatialPrimitives.GlassWindowBottom,
                SpatialPrimitives.GlassBorderSubtle, borderWidth: 0.0022f, topHighlight: 0.9f, sortingOrder: 0);

            SpatialPrimitives.CreateSphere("BrandDot", transform, SpatialPrimitives.GlowMaterial,
                new Vector3(-Width * 0.5f + 0.030f, 0.204f, -0.0025f), Vector3.one * 0.010f, SpatialPrimitives.AccentTeal);

            var title = SpatialPrimitives.CreateText("BoardTitle", transform,
                new Vector3(-Width * 0.5f + 0.044f + 0.135f, 0.204f, -0.003f),
                new Vector2(0.27f, 0.032f), 0.155f, SpatialPrimitives.TextPrimary, TextAlignmentOptions.MidlineLeft, false, sortingOrder: 10);
            title.text = "<b>Agent Master 3000</b>";

            headerMeta = SpatialPrimitives.CreateText("BoardMeta", transform,
                new Vector3(Width * 0.5f - 0.026f - 0.145f, 0.204f, -0.003f),
                new Vector2(0.29f, 0.028f), 0.105f, SpatialPrimitives.TextMuted, TextAlignmentOptions.MidlineRight, false, sortingOrder: 10);

            SpatialPrimitives.CreateDivider("HeaderDivider", transform, new Vector3(0f, 0.174f, -0.0015f), Width - 0.044f);

            var plane = SpatialPrimitives.CreatePanelPlane(transform, Vector3.zero);

            const float startY = 0.128f;
            const float rowH = 0.062f;
            const float gap = 0.008f;

            for (var i = 0; i < PageSize; i++)
            {
                var idx = i;
                var y = startY - i * (rowH + gap);
                var btn = SpatialPrimitives.CreateButton($"TaskCard_{i}", transform, plane,
                    new Vector3(0f, y, 0f), new Vector2(Width - 0.044f, rowH),
                    "—", () => OnCardPressed(idx),
                    SpatialPrimitives.GlassCardIdle, SpatialPrimitives.TextMuted, 0.122f, " ",
                    cornerRadius: 0.014f, includeStatusPill: true, sortingOrder: 4);
                cardButtons.Add(btn);
                cardTaskIds.Add(null);
            }

            var footerY = -Height * 0.5f + 0.030f;
            SpatialPrimitives.CreateButton("PrevPage", transform, plane, new Vector3(-0.220f, footerY, 0f),
                new Vector2(0.112f, 0.032f), "< Prev", () => TurnPage(-1),
                SpatialPrimitives.ButtonBase, null, fontSize: 0.108f);
            pageLabel = SpatialPrimitives.CreateText("PageLabel", transform, new Vector3(0f, footerY, -0.003f),
                new Vector2(0.16f, 0.028f), 0.112f, SpatialPrimitives.TextMuted, TextAlignmentOptions.Center, false, sortingOrder: 10);
            SpatialPrimitives.CreateButton("NextPage", transform, plane, new Vector3(0.220f, footerY, 0f),
                new Vector2(0.112f, 0.032f), "Next >", () => TurnPage(1),
                SpatialPrimitives.ButtonBase, null, fontSize: 0.108f);
        }

        void OnCardPressed(int slot)
        {
            if (slot < 0 || slot >= cardTaskIds.Count) return;
            var id = cardTaskIds[slot];
            if (!string.IsNullOrEmpty(id))
                onSelectTask?.Invoke(id);
        }

        void TurnPage(int delta)
        {
            page = Math.Max(0, page + delta);
            Refresh();
        }

        public void Refresh()
        {
            if (client == null || headerMeta == null) return;
            var tasks = client.Reducer.GetSortedTasks(false);
            var totalPages = Math.Max(1, Mathf.CeilToInt(tasks.Count / (float)PageSize));
            page = Mathf.Clamp(page, 0, totalPages - 1);

            var waiting = 0;
            var running = 0;
            foreach (var t in tasks)
            {
                if (t.RunState == "awaiting_input") waiting++;
                if (t.RunState == "running") running++;
            }
            headerMeta.text = $"{tasks.Count} tasks · {running} active · {waiting} waiting";
            pageLabel.text = $"{page + 1} / {totalPages}";

            var start = page * PageSize;
            for (var i = 0; i < PageSize; i++)
            {
                var btn = cardButtons[i];
                var idx = start + i;
                if (idx >= tasks.Count)
                {
                    cardTaskIds[i] = null;
                    btn.Root.SetActive(false);
                    continue;
                }

                btn.Root.SetActive(true);
                var task = tasks[idx];
                cardTaskIds[i] = task.Id;

                var accent = SpatialPrimitives.RunStateColor(task.RunState);
                var isSelected = task.Id == focusedTaskId;
                btn.Highlighted = isSelected;

                var bg = isSelected ? SpatialPrimitives.GlassCardSelected : SpatialPrimitives.GlassCardIdle;
                SpatialPrimitives.SetButtonColors(btn, bg, SpatialPrimitives.GlassCardHover, accent);

                var stateTag = task.RunState switch
                {
                    "awaiting_input" => "NEEDS YOU",
                    "running" => "RUNNING",
                    "error" => "ERROR",
                    _ => "IDLE"
                };
                SpatialPrimitives.SetCardStatusPill(btn, stateTag, accent);
                btn.Label.text = $"<b>{SpatialFonts.SanitizeText(task.Title)}</b>";

                var col = client.Reducer.ColumnTitle(task.ColumnId);
                var diff = task.ChangeSummary != null && task.ChangeSummary.Files > 0
                    ? $" · +{task.ChangeSummary.Additions} -{task.ChangeSummary.Deletions}"
                    : "";
                var preview = task.PendingRequest != null
                    ? (task.PendingRequest.ToolCommand ?? task.PendingRequest.Message ?? "Waiting on input")
                    : (task.TurnLastMessage ?? task.LastMessage ?? "");
                preview = SpatialFonts.SanitizeText(preview.Replace("\r", " ").Replace("\n", " "));
                if (preview.Length > 48) preview = preview.Substring(0, 45) + "...";
                btn.Sublabel.text = SpatialFonts.SanitizeText($"{task.Id} · {col}{diff} — {preview}");
            }
        }
    }
}
