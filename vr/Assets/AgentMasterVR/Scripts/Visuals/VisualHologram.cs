using System;
using AgentMasterVR.Core;
using AgentMasterVR.Spatial;
using TMPro;
using UnityEngine;

namespace AgentMasterVR.Visuals
{
    /// <summary>
    /// VisionOS frosted-glass container around one 3D visual hologram: rounded pill header
    /// with colored kind pill, title, summary, rose `Close` pill, and smooth entrance easing.
    /// </summary>
    public sealed class VisualHologram : MonoBehaviour
    {
        public string VisualId { get; private set; }
        public string CurrentSlot { get; private set; } = "center";

        Action<string> onDismiss;
        PillHandle kindPill;
        TextMeshPro headerTitle;
        TextMeshPro headerSummary;
        Transform contentMount;

        float spawnAnim = 0.05f;

        public void Init(VrVisualData data, Action<string> dismissCallback)
        {
            VisualId = data.Id;
            onDismiss = dismissCallback;
            BuildChrome();
            Render(data);
        }

        void BuildChrome()
        {
            SpatialPrimitives.CreateGlassRect("HoloHeader", transform,
                new Vector3(0f, 0.205f, 0.002f), new Vector2(0.64f, 0.058f), 0.017f,
                SpatialPrimitives.GlassWindowTop, SpatialPrimitives.GlassWindowBottom,
                SpatialPrimitives.GlassBorderSubtle, borderWidth: 0.0020f, topHighlight: 0.9f, sortingOrder: 0);

            kindPill = SpatialPrimitives.CreatePillBadge("KindPill", transform,
                new Vector3(-0.256f, 0.205f, -0.001f), new Vector2(0.088f, 0.026f),
                "VISUAL", new Color(0.08f, 0.20f, 0.32f, 0.92f), SpatialPrimitives.AccentCyan, SpatialPrimitives.AccentCyan, 0.088f, sortingOrder: 4);

            headerTitle = SpatialPrimitives.CreateText("HoloTitle", transform,
                new Vector3(-0.005f, 0.214f, -0.003f), new Vector2(0.39f, 0.026f),
                0.138f, SpatialPrimitives.TextPrimary, TextAlignmentOptions.MidlineLeft, false, sortingOrder: 10);

            headerSummary = SpatialPrimitives.CreateText("HoloSummary", transform,
                new Vector3(-0.005f, 0.194f, -0.003f), new Vector2(0.39f, 0.020f),
                0.096f, SpatialPrimitives.TextMuted, TextAlignmentOptions.MidlineLeft, false, sortingOrder: 10);

            var plane = SpatialPrimitives.CreatePanelPlane(transform, new Vector3(0f, 0.205f, 0f));
            SpatialPrimitives.CreateButton("DismissBtn", transform, plane,
                new Vector3(0.258f, 0.205f, -0.001f), new Vector2(0.084f, 0.032f),
                "Close", () => onDismiss?.Invoke(VisualId),
                new Color(0.28f, 0.10f, 0.14f, 0.92f), SpatialPrimitives.AccentRed, 0.102f, sortingOrder: 5);

            contentMount = new GameObject("Content").transform;
            contentMount.SetParent(transform, false);
            contentMount.localPosition = new Vector3(0f, -0.015f, 0f);

            transform.localScale = Vector3.one * 0.05f;
        }

        void Update()
        {
            if (spawnAnim < 1f)
            {
                spawnAnim = Mathf.MoveTowards(spawnAnim, 1f, Time.unscaledDeltaTime * 4.5f);
                var eased = 1f - Mathf.Pow(1f - spawnAnim, 3f);
                transform.localScale = Vector3.one * Mathf.Lerp(0.05f, 1f, eased);
            }
        }

        public void Render(VrVisualData data)
        {
            VisualId = data.Id;
            CurrentSlot = string.IsNullOrEmpty(data.Slot) ? "center" : data.Slot;

            var (badgeText, badgeColor) = data.Kind switch
            {
                "graph" => ("GRAPH", SpatialPrimitives.AccentCyan),
                "code" => ("CODE", SpatialPrimitives.AccentGreen),
                "chart" => ("CHART", SpatialPrimitives.AccentAmber),
                "checklist" => ("PLAN", SpatialPrimitives.AccentViolet),
                _ => ("CARD", SpatialPrimitives.AccentCyan)
            };

            SpatialPrimitives.SetPillStyle(kindPill, badgeText,
                new Color(badgeColor.r * 0.22f, badgeColor.g * 0.22f, badgeColor.b * 0.22f, 0.92f),
                new Color(badgeColor.r, badgeColor.g, badgeColor.b, 0.6f),
                badgeColor);

            SpatialPrimitives.SetText(headerTitle, $"<b>{data.Title}</b>");
            SpatialPrimitives.SetText(headerSummary, data.Summary ?? data.TaskId ?? "");

            for (var i = contentMount.childCount - 1; i >= 0; i--)
                Destroy(contentMount.GetChild(i).gameObject);

            var bodyGo = new GameObject($"Body_{data.Kind}");
            bodyGo.transform.SetParent(contentMount, false);

            switch (data.Kind)
            {
                case "graph":
                    bodyGo.AddComponent<GraphVisual3D>().Render(data);
                    break;
                case "chart":
                    bodyGo.AddComponent<ChartVisual3D>().Render(data);
                    break;
                case "code":
                    bodyGo.AddComponent<CodeVisual3D>().Render(data);
                    break;
                case "checklist":
                    bodyGo.AddComponent<ChecklistVisual3D>().Render(data);
                    break;
                default:
                    bodyGo.AddComponent<CardVisual3D>().Render(data);
                    break;
            }
        }
    }
}
