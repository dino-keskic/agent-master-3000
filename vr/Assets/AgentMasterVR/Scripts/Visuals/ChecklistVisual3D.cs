using System;
using AgentMasterVR.Core;
using AgentMasterVR.Spatial;
using TMPro;
using UnityEngine;

namespace AgentMasterVR.Visuals
{
    /// <summary>
    /// VisionOS frosted-glass progress checklist panel with capsule progress meter
    /// and rounded task cards with glowing status indicators.
    /// </summary>
    public sealed class ChecklistVisual3D : MonoBehaviour
    {
        public void Render(VrVisualData data)
        {
            SpatialPrimitives.CreateGlassRect("ChecklistGlass", transform,
                new Vector3(0f, -0.005f, 0.002f), new Vector2(0.64f, 0.355f), 0.020f,
                SpatialPrimitives.GlassWindowTop, SpatialPrimitives.GlassWindowBottom,
                SpatialPrimitives.GlassBorderSubtle, borderWidth: 0.0020f, topHighlight: 0.7f, sortingOrder: 0);

            var items = data.ChecklistItems;
            var done = 0;
            foreach (var it in items)
            {
                if (it.Status == "done") done++;
            }
            var ratio = items.Count > 0 ? done / (float)items.Count : 0f;

            SpatialPrimitives.CreateGlassRect("Track", transform,
                new Vector3(-0.042f, 0.144f, 0.000f), new Vector2(0.46f, 0.012f), 0.006f,
                SpatialPrimitives.GlassWellTop, SpatialPrimitives.GlassWellBottom,
                SpatialPrimitives.GlassBorderSubtle, borderWidth: 0.0012f, topHighlight: 0f, sortingOrder: 2);

            var fillW = Mathf.Max(0.016f, 0.46f * ratio);
            SpatialPrimitives.CreateGlassRect("Fill", transform,
                new Vector3(-0.042f - (0.46f - fillW) * 0.5f, 0.144f, -0.001f),
                new Vector2(fillW, 0.010f), 0.005f,
                SpatialPrimitives.AccentGreen, SpatialPrimitives.AccentTeal,
                SpatialPrimitives.AccentGreen, borderWidth: 0.001f, topHighlight: 0.8f, sortingOrder: 4);

            var pct = SpatialPrimitives.CreateText("Pct", transform,
                new Vector3(0.245f, 0.144f, -0.003f), new Vector2(0.10f, 0.026f),
                0.108f, SpatialPrimitives.TextPrimary, TextAlignmentOptions.MidlineRight, false, sortingOrder: 10);
            pct.text = $"<b>{done}/{items.Count}</b>";

            var showCount = Math.Min(items.Count, 7);
            const float startY = 0.096f;
            const float rowStep = 0.042f;
            for (var i = 0; i < showCount; i++)
            {
                var item = items[i];
                var y = startY - i * rowStep;
                var c = SpatialPrimitives.StatusColor(item.Status);

                SpatialPrimitives.CreateGlassRect($"RowBg_{i}", transform,
                    new Vector3(0f, y, 0.000f), new Vector2(0.588f, 0.036f), 0.010f,
                    SpatialPrimitives.GlassCardIdle, SpatialPrimitives.GlassCardBottom,
                    new Color(c.r, c.g, c.b, 0.35f), borderWidth: 0.0014f, topHighlight: 0.4f, sortingOrder: 3);

                SpatialPrimitives.CreateSphere($"Dot_{i}", transform, SpatialPrimitives.GlowMaterial,
                    new Vector3(-0.268f, y, -0.002f), Vector3.one * 0.011f, c);

                var lbl = SpatialPrimitives.CreateText($"Item_{i}", transform,
                    new Vector3(0.016f, y + (string.IsNullOrEmpty(item.Detail) ? 0f : 0.007f), -0.003f),
                    new Vector2(0.52f, 0.020f), 0.108f, SpatialPrimitives.TextPrimary, TextAlignmentOptions.MidlineLeft, false, sortingOrder: 10);
                SpatialPrimitives.SetText(lbl, $"<b>{item.Label}</b>");

                if (!string.IsNullOrEmpty(item.Detail))
                {
                    var det = SpatialPrimitives.CreateText($"Det_{i}", transform,
                        new Vector3(0.016f, y - 0.010f, -0.003f),
                        new Vector2(0.52f, 0.016f), 0.086f, SpatialPrimitives.TextMuted, TextAlignmentOptions.MidlineLeft, false, sortingOrder: 10);
                    SpatialPrimitives.SetText(det, item.Detail);
                }
            }
        }
    }
}
