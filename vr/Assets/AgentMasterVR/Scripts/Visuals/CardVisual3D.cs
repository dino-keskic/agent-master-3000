using System;
using System.Text;
using AgentMasterVR.Core;
using AgentMasterVR.Spatial;
using TMPro;
using UnityEngine;

namespace AgentMasterVR.Visuals
{
    /// <summary>
    /// VisionOS frosted-glass briefing / KPI summary card with glowing rounded
    /// metric tiles and crisp bullet callouts.
    /// </summary>
    public sealed class CardVisual3D : MonoBehaviour
    {
        public void Render(VrVisualData data)
        {
            SpatialPrimitives.CreateGlassRect("CardGlass", transform,
                new Vector3(0f, -0.005f, 0.002f), new Vector2(0.64f, 0.355f), 0.020f,
                SpatialPrimitives.GlassWindowTop, SpatialPrimitives.GlassWindowBottom,
                SpatialPrimitives.GlassBorderSubtle, borderWidth: 0.0020f, topHighlight: 0.7f, sortingOrder: 0);

            var y = 0.144f;
            if (!string.IsNullOrEmpty(data.CardSubtitle))
            {
                var sub = SpatialPrimitives.CreateText("Subtitle", transform,
                    new Vector3(0f, y, -0.003f), new Vector2(0.58f, 0.026f),
                    0.108f, SpatialPrimitives.AccentCyan, TextAlignmentOptions.MidlineLeft, false, sortingOrder: 10);
                SpatialPrimitives.SetText(sub, data.CardSubtitle);
                y -= 0.036f;
            }

            if (data.CardMetrics != null && data.CardMetrics.Count > 0)
            {
                var count = Math.Min(data.CardMetrics.Count, 4);
                var w = 0.58f / count - 0.012f;
                for (var i = 0; i < count; i++)
                {
                    var m = data.CardMetrics[i];
                    var x = -0.29f + (0.58f / count) * (i + 0.5f);

                    SpatialPrimitives.CreateGlassRect($"Tile_{i}", transform,
                        new Vector3(x, y - 0.024f, 0.000f), new Vector2(w, 0.056f), 0.012f,
                        SpatialPrimitives.GlassCardIdle, SpatialPrimitives.GlassCardBottom,
                        new Color(SpatialPrimitives.AccentGreen.r, SpatialPrimitives.AccentGreen.g, SpatialPrimitives.AccentGreen.b, 0.42f),
                        borderWidth: 0.0016f, topHighlight: 0.6f, sortingOrder: 3);

                    var val = SpatialPrimitives.CreateText($"Val_{i}", transform,
                        new Vector3(x, y - 0.014f, -0.003f), new Vector2(w - 0.01f, 0.026f),
                        0.130f, SpatialPrimitives.AccentGreen, TextAlignmentOptions.Center, false, sortingOrder: 10);
                    SpatialPrimitives.SetText(val, $"<b>{m.Value}</b>");

                    var lbl = SpatialPrimitives.CreateText($"Lbl_{i}", transform,
                        new Vector3(x, y - 0.037f, -0.003f), new Vector2(w - 0.01f, 0.020f),
                        0.086f, SpatialPrimitives.TextMuted, TextAlignmentOptions.Center, false, sortingOrder: 10);
                    SpatialPrimitives.SetText(lbl, m.Label);
                }
                y -= 0.076f;
            }

            var sb = new StringBuilder();
            if (!string.IsNullOrEmpty(data.CardBody))
                sb.AppendLine(SpatialFonts.SanitizeText(data.CardBody));
            if (data.CardHighlights != null && data.CardHighlights.Count > 0)
            {
                sb.AppendLine();
                foreach (var h in data.CardHighlights)
                    sb.AppendLine($"<color=#38BDF8>·</color> {SpatialFonts.SanitizeText(h)}");
            }

            var bodyH = Mathf.Max(0.12f, y + 0.16f);
            var body = SpatialPrimitives.CreateText("CardBody", transform,
                new Vector3(0f, y - bodyH * 0.5f, -0.003f), new Vector2(0.58f, bodyH),
                0.108f, SpatialPrimitives.TextPrimary, TextAlignmentOptions.TopLeft, true, sortingOrder: 10);
            body.text = sb.ToString();
        }
    }
}
