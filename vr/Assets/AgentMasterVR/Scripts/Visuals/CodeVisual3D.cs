using System;
using System.Text;
using AgentMasterVR.Core;
using AgentMasterVR.Spatial;
using TMPro;
using UnityEngine;

namespace AgentMasterVR.Visuals
{
    /// <summary>
    /// Spatial VisionOS frosted-glass code / diff slab using crisp monospace typography,
    /// semantic diff highlights (`#34D399` / `#FB7185`), and tactile scroll pills.
    /// </summary>
    public sealed class CodeVisual3D : MonoBehaviour
    {
        const int VisibleLines = 15;

        VrVisualData visual;
        int offset;
        TextMeshPro pathLabel;
        TextMeshPro codeText;

        public void Render(VrVisualData data)
        {
            visual = data;
            offset = 0;

            SpatialPrimitives.CreateGlassRect("CodeGlass", transform,
                new Vector3(0f, -0.005f, 0.002f), new Vector2(0.64f, 0.355f), 0.020f,
                SpatialPrimitives.GlassWindowTop, SpatialPrimitives.GlassWindowBottom,
                SpatialPrimitives.GlassBorderSubtle, borderWidth: 0.0020f, topHighlight: 0.7f, sortingOrder: 0);

            SpatialPrimitives.CreateGlassRect("CodeWell", transform,
                new Vector3(0f, -0.025f, 0.000f), new Vector2(0.604f, 0.295f), 0.012f,
                SpatialPrimitives.GlassWellTop, SpatialPrimitives.GlassWellBottom,
                new Color(1f, 1f, 1f, 0.07f), borderWidth: 0.0014f, topHighlight: 0.2f, sortingOrder: 2);

            pathLabel = SpatialPrimitives.CreateText("PathLabel", transform,
                new Vector3(-0.075f, 0.144f, -0.003f), new Vector2(0.42f, 0.026f),
                0.100f, SpatialPrimitives.AccentCyan, TextAlignmentOptions.MidlineLeft, false, mono: true, sortingOrder: 10);
            SpatialPrimitives.SetText(pathLabel, $"{data.CodeFilePath ?? "snippet"} ({data.CodeLanguage ?? "text"})");

            var plane = SpatialPrimitives.CreatePanelPlane(transform, Vector3.zero);
            SpatialPrimitives.CreateButton("CodeUp", transform, plane,
                new Vector3(0.185f, 0.144f, 0f), new Vector2(0.076f, 0.028f), "Up",
                () => Scroll(-5), SpatialPrimitives.ButtonBase, null, fontSize: 0.098f, sortingOrder: 5);
            SpatialPrimitives.CreateButton("CodeDown", transform, plane,
                new Vector3(0.268f, 0.144f, 0f), new Vector2(0.076f, 0.028f), "Down",
                () => Scroll(5), SpatialPrimitives.ButtonBase, null, fontSize: 0.098f, sortingOrder: 5);

            codeText = SpatialPrimitives.CreateText("CodeBody", transform,
                new Vector3(0f, -0.025f, -0.003f), new Vector2(0.576f, 0.272f),
                0.088f, SpatialPrimitives.TextPrimary, TextAlignmentOptions.TopLeft, false, mono: true, sortingOrder: 10);

            Refresh();
        }

        void Scroll(int delta)
        {
            var maxOffset = Math.Max(0, (visual?.CodeLines.Count ?? 0) - VisibleLines);
            offset = Mathf.Clamp(offset + delta, 0, maxOffset);
            Refresh();
        }

        void Refresh()
        {
            if (visual == null || codeText == null) return;
            var lines = visual.CodeLines;
            var end = Math.Min(lines.Count, offset + VisibleLines);
            var sb = new StringBuilder();
            for (var i = offset; i < end; i++)
            {
                var l = lines[i];
                var safe = SpatialFonts.SanitizeText(l.Text ?? "").Replace("<", "&lt;").Replace(">", "&gt;");
                var num = l.LineNumber > 0 ? $"{l.LineNumber,3} " : "    ";
                sb.AppendLine(l.Kind switch
                {
                    "add" => $"<color=#34D399>{num}{safe}</color>",
                    "del" => $"<color=#FB7185>{num}{safe}</color>",
                    _ => $"<color=#CBD5E1>{num}{safe}</color>"
                });
            }
            codeText.text = sb.ToString();
        }
    }
}
