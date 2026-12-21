using System;
using System.Collections.Generic;
using AgentMasterVR.Core;
using AgentMasterVR.Spatial;
using TMPro;
using UnityEngine;

namespace AgentMasterVR.Visuals
{
    /// <summary>
    /// Animated 3D rounded-column chart floating above a dark frosted-glass spatial stage.
    /// </summary>
    public sealed class ChartVisual3D : MonoBehaviour
    {
        sealed class BarAnim
        {
            public Transform Bar;
            public float TargetHeight;
            public float BaseY;
        }

        readonly List<BarAnim> bars = new();
        float progress;

        public void Render(VrVisualData data)
        {
            SpatialPrimitives.CreateGlassRect("ChartStage", transform,
                new Vector3(0f, -0.155f, 0.02f), new Vector2(0.62f, 0.044f), 0.016f,
                SpatialPrimitives.GlassWellTop, SpatialPrimitives.GlassWellBottom,
                SpatialPrimitives.GlassBorderSubtle, borderWidth: 0.0018f, topHighlight: 0.7f, sortingOrder: 1);

            var series = data.ChartSeries;
            if (series == null || series.Count == 0) return;

            var maxVal = 0.0001f;
            foreach (var item in series)
            {
                var candidate = item.Max > 0f ? item.Max : Math.Abs(item.Value);
                if (candidate > maxVal) maxVal = candidate;
            }

            const float usableW = 0.52f;
            const float maxH = 0.23f;
            const float baseY = -0.132f;
            var step = usableW / Math.Max(1, series.Count);
            var barW = Mathf.Clamp(step * 0.56f, 0.024f, 0.064f);
            var colMesh = SpatialPrimitives.CreateRoundedColumnMesh(barW, 1f, barW, barW * 0.22f);

            var palette = new[]
            {
                SpatialPrimitives.AccentCyan,
                SpatialPrimitives.AccentTeal,
                SpatialPrimitives.AccentViolet,
                SpatialPrimitives.AccentAmber,
                SpatialPrimitives.AccentGreen
            };

            for (var i = 0; i < series.Count; i++)
            {
                var item = series[i];
                var x = -usableW * 0.5f + step * (i + 0.5f);
                var norm = Mathf.Clamp01(Math.Abs(item.Value) / maxVal);
                var h = Mathf.Max(0.016f, norm * maxH);
                var color = palette[i % palette.Length];

                var barGo = new GameObject($"Bar_{i}");
                barGo.transform.SetParent(transform, false);
                barGo.transform.localPosition = new Vector3(x, baseY + 0.004f, 0.02f);
                barGo.transform.localScale = new Vector3(1f, 0.008f, 1f);
                barGo.AddComponent<MeshFilter>().sharedMesh = colMesh;
                var rend = barGo.AddComponent<MeshRenderer>();
                rend.sharedMaterial = SpatialPrimitives.LitMaterial;
                SpatialPrimitives.SetRendererColor(rend, color, color * 0.25f);

                var valTxt = SpatialPrimitives.CreateText($"Val_{i}", transform,
                    new Vector3(x, baseY + h + 0.022f, 0.005f), new Vector2(step + 0.02f, 0.028f),
                    0.105f, SpatialPrimitives.TextPrimary, TextAlignmentOptions.Center, false, sortingOrder: 10);
                var unit = string.IsNullOrEmpty(item.Unit) ? "" : item.Unit;
                SpatialPrimitives.SetText(valTxt, unit == "$" ? $"<b>${item.Value:0.##}</b>" : $"<b>{item.Value:0.##}{unit}</b>");

                var lblTxt = SpatialPrimitives.CreateText($"Lbl_{i}", transform,
                    new Vector3(x, -0.155f, -0.004f), new Vector2(step + 0.015f, 0.028f),
                    0.095f, SpatialPrimitives.TextSecondary, TextAlignmentOptions.Center, false, sortingOrder: 10);
                SpatialPrimitives.SetText(lblTxt, item.Label);

                bars.Add(new BarAnim { Bar = barGo.transform, TargetHeight = h, BaseY = baseY });
            }
        }

        void Update()
        {
            if (progress >= 1f) return;
            progress = Mathf.MoveTowards(progress, 1f, Time.unscaledDeltaTime * 2.2f);
            var eased = 1f - Mathf.Pow(1f - progress, 3f);
            foreach (var b in bars)
            {
                var h = Mathf.Lerp(0.008f, b.TargetHeight, eased);
                var s = b.Bar.localScale;
                b.Bar.localScale = new Vector3(s.x, h, s.z);
                var p = b.Bar.localPosition;
                b.Bar.localPosition = new Vector3(p.x, b.BaseY + h * 0.5f, p.z);
            }
        }
    }
}
