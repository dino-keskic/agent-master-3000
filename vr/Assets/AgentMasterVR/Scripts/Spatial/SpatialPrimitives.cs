using System;
using System.Collections.Generic;
using Oculus.Interaction;
using Oculus.Interaction.Surfaces;
using TMPro;
using UnityEngine;

namespace AgentMasterVR.Spatial
{
    public sealed class TactileButtonHandle
    {
        public GameObject Root;
        public Transform Visual;
        public Renderer GlassRenderer;
        public Renderer DotRenderer;
        public Renderer StatusBgRenderer;
        public TextMeshPro StatusLabel;
        public TextMeshPro Label;
        public TextMeshPro Sublabel;

        public Vector2 Size;
        public float CornerRadius;
        public Color BaseColor;
        public Color SecondaryColor;
        public Color HoverColor;
        public Color BorderColor;
        public Color HoverBorderColor;
        public Color GlowColor;

        public Action OnClick;
        public int Hovers;
        public bool Highlighted;
        public float HoverBlend;
        public float BaseZ;
    }

    public sealed class PillHandle
    {
        public GameObject Root;
        public Renderer BgRenderer;
        public TextMeshPro Label;
        public Vector2 Size;
        public float CornerRadius;
    }

    /// <summary>
    /// VisionOS-inspired dark-glass primitives, shared mesh/material cache, crisp dynamic
    /// typography, tactile poke/ray pills & cards, and bottom drag-handle windows.
    /// Palette mirrors `src/theme.css` (`#080a14` obsidian navy, `#38bdf8` sky, `#2dd4bf` teal).
    /// </summary>
    public static class SpatialPrimitives
    {
        static readonly int BaseColorId = Shader.PropertyToID("_BaseColor");
        static readonly int SecondaryColorId = Shader.PropertyToID("_SecondaryColor");
        static readonly int BorderColorId = Shader.PropertyToID("_BorderColor");
        static readonly int GlowColorId = Shader.PropertyToID("_GlowColor");
        static readonly int RectSizeId = Shader.PropertyToID("_RectSize");
        static readonly int CornerRadiusId = Shader.PropertyToID("_CornerRadius");
        static readonly int BorderWidthId = Shader.PropertyToID("_BorderWidth");
        static readonly int TopHighlightId = Shader.PropertyToID("_TopHighlight");
        static readonly int GlowStrengthId = Shader.PropertyToID("_GlowStrength");
        static readonly int EmissionColorId = Shader.PropertyToID("_EmissionColor");

        static Mesh cubeMesh;
        static Mesh quadMesh;
        static Mesh sphereMesh;
        static Mesh cylinderMesh;
        static Mesh torusMesh;

        static Material panelMat;
        static Material litMat;
        static Material glowMat;
        static Material domeMat;
        static Material glassMat;
        static Material orbMat;

        static readonly List<TactileButtonHandle> AnimatedButtons = new();

        // Dark-glass surface ladder aligned with `src/theme.css`
        public static readonly Color GlassWindowTop = new(0.095f, 0.130f, 0.235f, 0.90f);
        public static readonly Color GlassWindowBottom = new(0.043f, 0.058f, 0.112f, 0.94f);
        public static readonly Color GlassWellTop = new(0.036f, 0.048f, 0.088f, 0.93f);
        public static readonly Color GlassWellBottom = new(0.025f, 0.034f, 0.064f, 0.95f);
        public static readonly Color GlassCardIdle = new(0.098f, 0.135f, 0.228f, 0.86f);
        public static readonly Color GlassCardBottom = new(0.072f, 0.100f, 0.175f, 0.90f);
        public static readonly Color GlassCardHover = new(0.145f, 0.205f, 0.345f, 0.94f);
        public static readonly Color GlassCardSelected = new(0.130f, 0.228f, 0.415f, 0.94f);

        public static readonly Color GlassBorderSubtle = new(1f, 1f, 1f, 0.14f);
        public static readonly Color GlassBorderStrong = new(0.490f, 0.784f, 1f, 0.48f);

        public static readonly Color PanelDark = new(0.043f, 0.058f, 0.110f, 1f);
        public static readonly Color PanelCard = GlassCardIdle;
        public static readonly Color PanelHeader = new(0.075f, 0.105f, 0.185f, 1f);
        public static readonly Color ButtonBase = new(0.115f, 0.160f, 0.270f, 0.88f);
        public static readonly Color ButtonHover = new(0.170f, 0.245f, 0.400f, 0.95f);

        // Semantic accents from `src/theme.css`
        public static readonly Color AccentCyan = new(0.220f, 0.741f, 0.973f, 1f);   // sky-400 #38bdf8
        public static readonly Color AccentTeal = new(0.176f, 0.831f, 0.749f, 1f);   // teal-400 #2dd4bf
        public static readonly Color AccentGreen = new(0.204f, 0.827f, 0.600f, 1f);  // emerald-400 #34d399
        public static readonly Color AccentAmber = new(0.984f, 0.749f, 0.141f, 1f);  // amber-400 #fbbf24
        public static readonly Color AccentRed = new(0.957f, 0.247f, 0.369f, 1f);    // rose-500 #f43f5e
        public static readonly Color AccentViolet = new(0.655f, 0.545f, 0.980f, 1f); // violet-400 #a78bfa

        public static readonly Color TextPrimary = new(0.945f, 0.961f, 0.976f, 1f);  // slate-100 #f1f5f9
        public static readonly Color TextSecondary = new(0.722f, 0.765f, 0.831f, 1f);// #b8c3d4
        public static readonly Color TextMuted = new(0.533f, 0.584f, 0.667f, 1f);    // #8895aa

        public static Mesh CubeMesh => cubeMesh ??= PrimitiveMesh(PrimitiveType.Cube);
        public static Mesh QuadMesh => quadMesh ??= PrimitiveMesh(PrimitiveType.Quad);
        public static Mesh SphereMesh => sphereMesh ??= PrimitiveMesh(PrimitiveType.Sphere);
        public static Mesh CylinderMesh => cylinderMesh ??= PrimitiveMesh(PrimitiveType.Cylinder);
        public static Mesh TorusMesh => torusMesh ??= CreateTorusMesh(0.5f, 0.0075f, 64, 12);

        public static Material PanelMaterial =>
            panelMat ??= LoadOrCreateMaterial("Materials/GlassPanel", "Universal Render Pipeline/Lit", PanelDark);

        public static Material LitMaterial =>
            litMat ??= LoadOrCreateMaterial("Materials/HoloLit", "Universal Render Pipeline/Lit", Color.white);

        public static Material GlowMaterial =>
            glowMat ??= LoadOrCreateMaterial("Materials/HoloGlow", "Universal Render Pipeline/Unlit", AccentCyan);

        public static Material DomeMaterial =>
            domeMat ??= LoadOrCreateMaterial("Materials/StudioDome", "Universal Render Pipeline/Unlit", new Color(0.025f, 0.036f, 0.068f, 1f));

        public static Material GlassMaterial =>
            glassMat ??= LoadOrCreateMaterial("Materials/SpatialGlass", "AgentMasterVR/SpatialGlass", GlassWindowTop);

        public static Material OrbMaterial =>
            orbMat ??= LoadOrCreateMaterial("Materials/HoloOrb", "AgentMasterVR/HoloOrb", AccentCyan);

        public static void TickButtons()
        {
            var dt = Time.unscaledDeltaTime;
            for (var i = AnimatedButtons.Count - 1; i >= 0; i--)
            {
                var h = AnimatedButtons[i];
                if (h?.Root == null)
                {
                    AnimatedButtons.RemoveAt(i);
                    continue;
                }

                var active = h.Hovers > 0;
                var target = active ? 1f : 0f;
                if (Mathf.Approximately(h.HoverBlend, target))
                    continue;

                h.HoverBlend = Mathf.MoveTowards(h.HoverBlend, target, dt * 14f);
                if (h.Visual != null)
                {
                    h.Visual.localPosition = new Vector3(0f, 0f, Mathf.Lerp(0f, -0.0045f, h.HoverBlend));
                    h.Visual.localScale = Vector3.one * Mathf.Lerp(1f, 1.022f, h.HoverBlend);
                }
                ApplyButtonVisualState(h);
            }
        }

        static void ApplyButtonVisualState(TactileButtonHandle h)
        {
            if (h?.GlassRenderer == null) return;
            var idleFill = h.Highlighted ? GlassCardSelected : h.BaseColor;
            var targetFill = Color.Lerp(idleFill, h.HoverColor, h.HoverBlend);
            var bottomFill = Color.Lerp(targetFill * new Color(0.84f, 0.86f, 0.90f, 1f), targetFill, 0.2f);
            bottomFill.a = targetFill.a;

            var border = Color.Lerp(h.Highlighted ? h.HoverBorderColor : h.BorderColor, h.HoverBorderColor, h.HoverBlend);
            var glowStrength = h.Highlighted ? Mathf.Max(0.28f, h.HoverBlend * 0.65f) : h.HoverBlend * 0.65f;

            SetGlassStyle(h.GlassRenderer, h.Size, h.CornerRadius, targetFill, bottomFill, border,
                borderWidth: h.Highlighted ? 0.0024f : 0.0018f,
                topHighlight: 0.72f + h.HoverBlend * 0.28f,
                glowColor: h.GlowColor,
                glowStrength: glowStrength);
        }

        public static Renderer CreateGlassRect(
            string name,
            Transform parent,
            Vector3 localPos,
            Vector2 size,
            float cornerRadius,
            Color topColor,
            Color bottomColor,
            Color borderColor,
            float borderWidth = 0.0022f,
            float topHighlight = 0.85f,
            Color? glowColor = null,
            float glowStrength = 0f,
            int sortingOrder = 0)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.transform.localPosition = localPos;
            go.transform.localScale = new Vector3(size.x, size.y, 1f);
            go.AddComponent<MeshFilter>().sharedMesh = QuadMesh;
            var renderer = go.AddComponent<MeshRenderer>();
            renderer.sharedMaterial = GlassMaterial;
            renderer.sortingOrder = sortingOrder;
            SetGlassStyle(renderer, size, cornerRadius, topColor, bottomColor, borderColor, borderWidth, topHighlight, glowColor, glowStrength);
            return renderer;
        }

        public static void SetGlassStyle(
            Renderer renderer,
            Vector2 size,
            float cornerRadius,
            Color topColor,
            Color bottomColor,
            Color borderColor,
            float borderWidth = 0.0022f,
            float topHighlight = 0.85f,
            Color? glowColor = null,
            float glowStrength = 0f)
        {
            if (renderer == null) return;
            var block = new MaterialPropertyBlock();
            renderer.GetPropertyBlock(block);
            block.SetColor(BaseColorId, topColor);
            block.SetColor(SecondaryColorId, bottomColor);
            block.SetColor(BorderColorId, borderColor);
            block.SetColor(GlowColorId, glowColor ?? borderColor);
            block.SetVector(RectSizeId, new Vector4(size.x, size.y, 0f, 0f));
            block.SetFloat(CornerRadiusId, cornerRadius);
            block.SetFloat(BorderWidthId, borderWidth);
            block.SetFloat(TopHighlightId, topHighlight);
            block.SetFloat(GlowStrengthId, glowStrength);
            renderer.SetPropertyBlock(block);
        }

        public static Renderer CreateDivider(string name, Transform parent, Vector3 localPos, float width, Color? color = null)
        {
            var c = color ?? new Color(1f, 1f, 1f, 0.11f);
            return CreateGlassRect(name, parent, localPos, new Vector2(width, 0.0014f), 0.0007f,
                c, c, new Color(1f, 1f, 1f, 0.05f), borderWidth: 0.0004f, topHighlight: 0f, sortingOrder: 3);
        }

        public static PillHandle CreatePillBadge(
            string name,
            Transform parent,
            Vector3 localPos,
            Vector2 size,
            string text,
            Color bgColor,
            Color borderColor,
            Color textColor,
            float fontSize = 0.095f,
            int sortingOrder = 5)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.transform.localPosition = localPos;

            var r = size.y * 0.48f;
            var bg = CreateGlassRect("PillBg", go.transform, Vector3.zero, size, r, bgColor, bgColor * 0.9f,
                borderColor, borderWidth: 0.0016f, topHighlight: 0.6f, sortingOrder: sortingOrder);

            var lbl = CreateText("PillLabel", go.transform, new Vector3(0f, 0f, -0.002f),
                new Vector2(size.x - 0.01f, size.y), fontSize, textColor, TextAlignmentOptions.Center, wrap: false, sortingOrder: sortingOrder + 4);
            lbl.text = text;

            return new PillHandle
            {
                Root = go,
                BgRenderer = bg,
                Label = lbl,
                Size = size,
                CornerRadius = r
            };
        }

        public static void SetPillStyle(PillHandle pill, string text, Color bgColor, Color borderColor, Color textColor)
        {
            if (pill == null) return;
            if (pill.BgRenderer != null)
                SetGlassStyle(pill.BgRenderer, pill.Size, pill.CornerRadius, bgColor, bgColor * 0.9f, borderColor, borderWidth: 0.0016f, topHighlight: 0.6f);
            if (pill.Label != null)
            {
                pill.Label.color = textColor;
                pill.Label.text = SpatialFonts.SanitizeText(text);
            }
        }

        public static Transform CreateDragHandleVisual(Transform parent, Vector3 localPos, float width = 0.16f)
        {
            var r = CreateGlassRect("DragBar", parent, localPos, new Vector2(width, 0.009f), 0.0045f,
                new Color(1f, 1f, 1f, 0.48f), new Color(0.85f, 0.92f, 1f, 0.34f),
                new Color(1f, 1f, 1f, 0.62f), borderWidth: 0.001f, topHighlight: 1f, sortingOrder: 6);
            return r.transform;
        }

        public static Mesh CreateRoundedColumnMesh(float width, float height, float depth, float radius, int segments = 4)
        {
            var mesh = new Mesh { name = "RoundedColumn" };
            segments = Mathf.Max(2, segments);
            radius = Mathf.Clamp(radius, 0.001f, Mathf.Min(width, depth) * 0.46f);

            var hx = width * 0.5f;
            var hy = height * 0.5f;
            var hz = depth * 0.5f;

            var corners = new[]
            {
                new Vector2(hx - radius, hz - radius),
                new Vector2(-hx + radius, hz - radius),
                new Vector2(-hx + radius, -hz + radius),
                new Vector2(hx - radius, -hz + radius)
            };

            var perim = segments * 4;
            var xz = new Vector2[perim];
            var n2 = new Vector2[perim];
            var idx = 0;
            for (var c = 0; c < 4; c++)
            {
                var start = c * 90f * Mathf.Deg2Rad;
                for (var s = 0; s < segments; s++)
                {
                    var ang = start + (s / (float)segments) * 90f * Mathf.Deg2Rad;
                    var dir = new Vector2(Mathf.Cos(ang), Mathf.Sin(ang));
                    n2[idx] = dir;
                    xz[idx] = corners[c] + dir * radius;
                    idx++;
                }
            }

            var verts = new Vector3[2 + perim * 4];
            var norms = new Vector3[verts.Length];
            var tris = new List<int>(perim * 12);

            verts[0] = new Vector3(0f, hy, 0f);
            norms[0] = Vector3.up;
            verts[1] = new Vector3(0f, -hy, 0f);
            norms[1] = Vector3.down;

            var topStart = 2;
            var botStart = 2 + perim;
            var sideTopStart = 2 + perim * 2;
            var sideBotStart = 2 + perim * 3;

            for (var i = 0; i < perim; i++)
            {
                verts[topStart + i] = new Vector3(xz[i].x, hy, xz[i].y);
                norms[topStart + i] = Vector3.up;

                verts[botStart + i] = new Vector3(xz[i].x, -hy, xz[i].y);
                norms[botStart + i] = Vector3.down;

                var sideNorm = new Vector3(n2[i].x, 0f, n2[i].y);
                verts[sideTopStart + i] = new Vector3(xz[i].x, hy, xz[i].y);
                norms[sideTopStart + i] = sideNorm;
                verts[sideBotStart + i] = new Vector3(xz[i].x, -hy, xz[i].y);
                norms[sideBotStart + i] = sideNorm;
            }

            for (var i = 0; i < perim; i++)
            {
                var next = (i + 1) % perim;
                tris.Add(0); tris.Add(topStart + next); tris.Add(topStart + i);
                tris.Add(1); tris.Add(botStart + i); tris.Add(botStart + next);

                tris.Add(sideTopStart + i); tris.Add(sideTopStart + next); tris.Add(sideBotStart + i);
                tris.Add(sideTopStart + next); tris.Add(sideBotStart + next); tris.Add(sideBotStart + i);
            }

            mesh.vertices = verts;
            mesh.normals = norms;
            mesh.triangles = tris.ToArray();
            mesh.RecalculateBounds();
            return mesh;
        }

        static Mesh CreateTorusMesh(float majorRadius, float minorRadius, int majorSegments, int minorSegments)
        {
            var mesh = new Mesh { name = "HoloTorus" };
            var verts = new Vector3[(majorSegments + 1) * (minorSegments + 1)];
            var norms = new Vector3[verts.Length];
            var tris = new int[majorSegments * minorSegments * 6];

            var idx = 0;
            for (var i = 0; i <= majorSegments; i++)
            {
                var u = (i / (float)majorSegments) * Mathf.PI * 2f;
                var cu = Mathf.Cos(u);
                var su = Mathf.Sin(u);
                var center = new Vector3(cu * majorRadius, 0f, su * majorRadius);

                for (var j = 0; j <= minorSegments; j++)
                {
                    var v = (j / (float)minorSegments) * Mathf.PI * 2f;
                    var cv = Mathf.Cos(v);
                    var sv = Mathf.Sin(v);
                    var offset = new Vector3(cu * cv * minorRadius, sv * minorRadius, su * cv * minorRadius);
                    verts[idx] = center + offset;
                    norms[idx] = offset.normalized;
                    idx++;
                }
            }

            var t = 0;
            for (var i = 0; i < majorSegments; i++)
            {
                for (var j = 0; j < minorSegments; j++)
                {
                    var a = i * (minorSegments + 1) + j;
                    var b = (i + 1) * (minorSegments + 1) + j;
                    var c = (i + 1) * (minorSegments + 1) + (j + 1);
                    var d = i * (minorSegments + 1) + (j + 1);
                    tris[t++] = a; tris[t++] = d; tris[t++] = b;
                    tris[t++] = b; tris[t++] = d; tris[t++] = c;
                }
            }

            mesh.vertices = verts;
            mesh.normals = norms;
            mesh.triangles = tris;
            return mesh;
        }

        public static Transform CreateTorusRing(string name, Transform parent, Material mat, Vector3 localPos, float diameter, Color color)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.transform.localPosition = localPos;
            go.transform.localScale = Vector3.one * diameter;
            go.AddComponent<MeshFilter>().sharedMesh = TorusMesh;
            var renderer = go.AddComponent<MeshRenderer>();
            renderer.sharedMaterial = mat;
            SetRendererColor(renderer, color);
            return go.transform;
        }

        static Mesh PrimitiveMesh(PrimitiveType type)
        {
            var tmp = GameObject.CreatePrimitive(type);
            var mesh = tmp.GetComponent<MeshFilter>().sharedMesh;
            UnityEngine.Object.DestroyImmediate(tmp);
            return mesh;
        }

        static Material LoadOrCreateMaterial(string resourcePath, string shaderName, Color color)
        {
            var mat = Resources.Load<Material>(resourcePath);
            if (mat != null) return mat;

            var shader = Shader.Find(shaderName) ?? Shader.Find("Universal Render Pipeline/Unlit") ?? Shader.Find("Sprites/Default");
            mat = new Material(shader);
            mat.SetColor(BaseColorId, color);
            return mat;
        }

        public static void SetRendererColor(Renderer renderer, Color color, Color? emission = null)
        {
            if (renderer == null) return;
            var block = new MaterialPropertyBlock();
            renderer.GetPropertyBlock(block);
            block.SetColor(BaseColorId, color);
            if (emission.HasValue)
                block.SetColor(EmissionColorId, emission.Value);
            renderer.SetPropertyBlock(block);
        }

        public static Transform CreateBox(string name, Transform parent, Material mat, Vector3 localPos, Vector3 scale, Color color, Color? emission = null)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.transform.localPosition = localPos;
            go.transform.localScale = scale;
            go.AddComponent<MeshFilter>().sharedMesh = CubeMesh;
            var renderer = go.AddComponent<MeshRenderer>();
            renderer.sharedMaterial = mat;
            SetRendererColor(renderer, color, emission);
            return go.transform;
        }

        public static Transform CreateSphere(string name, Transform parent, Material mat, Vector3 localPos, Vector3 scale, Color color, Color? emission = null)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.transform.localPosition = localPos;
            go.transform.localScale = scale;
            go.AddComponent<MeshFilter>().sharedMesh = SphereMesh;
            var renderer = go.AddComponent<MeshRenderer>();
            renderer.sharedMaterial = mat;
            SetRendererColor(renderer, color, emission);
            return go.transform;
        }

        public static Transform CreateCylinder(string name, Transform parent, Material mat, Vector3 localPos, Vector3 scale, Color color)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.transform.localPosition = localPos;
            go.transform.localScale = scale;
            go.AddComponent<MeshFilter>().sharedMesh = CylinderMesh;
            var renderer = go.AddComponent<MeshRenderer>();
            renderer.sharedMaterial = mat;
            SetRendererColor(renderer, color);
            return go.transform;
        }

        public static TextMeshPro CreateText(
            string name,
            Transform parent,
            Vector3 localPos,
            Vector2 rectSize,
            float fontSize,
            Color color,
            TextAlignmentOptions alignment = TextAlignmentOptions.MidlineLeft,
            bool wrap = true,
            bool mono = false,
            int sortingOrder = 10)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.transform.localPosition = localPos;

            var tmp = go.AddComponent<TextMeshPro>();
            var font = mono ? SpatialFonts.MonoFont : SpatialFonts.UiFont;
            if (font != null)
                tmp.font = font;
            tmp.rectTransform.sizeDelta = rectSize;
            tmp.fontSize = fontSize;
            tmp.color = color;
            tmp.alignment = alignment;
            tmp.textWrappingMode = wrap ? TextWrappingModes.Normal : TextWrappingModes.NoWrap;
            tmp.overflowMode = TextOverflowModes.Ellipsis;
            tmp.richText = true;
            tmp.sortingOrder = sortingOrder;
            return tmp;
        }

        public static void SetText(TextMeshPro tmp, string text)
        {
            if (tmp != null)
                tmp.text = SpatialFonts.SanitizeText(text);
        }

        public static PlaneSurface CreatePanelPlane(Transform parent, Vector3 localPos = default)
        {
            var face = new GameObject("PanelSurface");
            face.SetActive(false);
            face.transform.SetParent(parent, false);
            face.transform.localPosition = localPos;
            var plane = face.AddComponent<PlaneSurface>();
            plane.InjectAllPlaneSurface(PlaneSurface.NormalFacing.Backward, false);
            face.SetActive(true);
            return plane;
        }

        public static TactileButtonHandle CreateButton(
            string name,
            Transform parent,
            PlaneSurface plane,
            Vector3 localPos,
            Vector2 size,
            string label,
            Action onClick,
            Color? baseColor = null,
            Color? accentColor = null,
            float fontSize = 0.135f,
            string sublabel = null,
            float? cornerRadius = null,
            bool includeStatusPill = false,
            int sortingOrder = 4)
        {
            var go = new GameObject(name);
            go.SetActive(false);
            go.transform.SetParent(parent, false);
            go.transform.localPosition = localPos;

            var border = accentColor.HasValue
                ? new Color(accentColor.Value.r, accentColor.Value.g, accentColor.Value.b, 0.42f)
                : GlassBorderSubtle;
            var hoverBorder = accentColor.HasValue
                ? new Color(accentColor.Value.r, accentColor.Value.g, accentColor.Value.b, 0.85f)
                : GlassBorderStrong;
            var r = cornerRadius ?? Mathf.Min(size.x, size.y) * 0.45f;
            var baseCol = baseColor ?? ButtonBase;

            var handle = new TactileButtonHandle
            {
                Root = go,
                Size = size,
                CornerRadius = r,
                BaseColor = baseCol,
                SecondaryColor = new Color(baseCol.r * 0.82f, baseCol.g * 0.85f, baseCol.b * 0.90f, baseCol.a),
                HoverColor = ButtonHover,
                BorderColor = border,
                HoverBorderColor = hoverBorder,
                GlowColor = accentColor ?? AccentCyan,
                OnClick = onClick,
                BaseZ = localPos.z
            };

            var visual = new GameObject("Visual").transform;
            visual.SetParent(go.transform, false);
            handle.Visual = visual;

            handle.GlassRenderer = CreateGlassRect("Glass", visual, Vector3.zero, size, r,
                handle.BaseColor, handle.SecondaryColor, handle.BorderColor,
                borderWidth: 0.0018f, topHighlight: 0.72f, glowColor: handle.GlowColor, glowStrength: 0f,
                sortingOrder: sortingOrder);

            var isCard = !string.IsNullOrEmpty(sublabel);
            if (!isCard)
            {
                var xCenter = 0f;
                var txtWidth = size.x - 0.018f;
                if (accentColor.HasValue && size.x >= 0.11f)
                {
                    var dot = CreateSphere("Dot", visual, GlowMaterial,
                        new Vector3(-size.x * 0.5f + 0.015f, 0f, -0.002f), Vector3.one * 0.0085f, accentColor.Value);
                    handle.DotRenderer = dot.GetComponent<Renderer>();
                    xCenter = 0.007f;
                    txtWidth -= 0.016f;
                }

                handle.Label = CreateText("Label", visual, new Vector3(xCenter, 0f, -0.003f),
                    new Vector2(txtWidth, size.y - 0.004f), fontSize, TextPrimary,
                    TextAlignmentOptions.Center, wrap: false, sortingOrder: sortingOrder + 6);
                handle.Label.text = SpatialFonts.SanitizeText(label);
            }
            else
            {
                // Structured 2-line spatial card with optional top-right glowing status pill.
                var badgeWidth = includeStatusPill ? 0.095f : 0f;
                var leftMargin = 0.020f;
                var rightMargin = 0.018f;
                var usableTitleW = size.x - leftMargin - rightMargin - (includeStatusPill ? badgeWidth + 0.012f : 0f);
                var titleX = -size.x * 0.5f + leftMargin + usableTitleW * 0.5f;

                var dot = CreateSphere("Dot", visual, GlowMaterial,
                    new Vector3(-size.x * 0.5f + 0.013f, size.y * 0.21f, -0.0025f),
                    Vector3.one * 0.008f, accentColor ?? AccentCyan);
                handle.DotRenderer = dot.GetComponent<Renderer>();

                handle.Label = CreateText("Label", visual, new Vector3(titleX + 0.008f, size.y * 0.21f, -0.003f),
                    new Vector2(usableTitleW - 0.008f, size.y * 0.42f), fontSize, TextPrimary,
                    TextAlignmentOptions.MidlineLeft, wrap: false, sortingOrder: sortingOrder + 6);
                handle.Label.text = SpatialFonts.SanitizeText(label);

                var subW = size.x - leftMargin - rightMargin;
                handle.Sublabel = CreateText("Sublabel", visual, new Vector3(-size.x * 0.5f + leftMargin + subW * 0.5f, -size.y * 0.21f, -0.003f),
                    new Vector2(subW, size.y * 0.38f), fontSize * 0.78f, TextMuted,
                    TextAlignmentOptions.MidlineLeft, wrap: false, sortingOrder: sortingOrder + 6);
                handle.Sublabel.text = SpatialFonts.SanitizeText(sublabel);

                if (includeStatusPill)
                {
                    var pillPos = new Vector3(size.x * 0.5f - rightMargin - badgeWidth * 0.5f, size.y * 0.21f, -0.0018f);
                    var pill = CreatePillBadge("StatusPill", visual, pillPos, new Vector2(badgeWidth, 0.021f),
                        "IDLE", new Color(0.18f, 0.24f, 0.34f, 0.85f), GlassBorderSubtle, TextMuted, 0.082f, sortingOrder + 2);
                    handle.StatusBgRenderer = pill.BgRenderer;
                    handle.StatusLabel = pill.Label;
                }
            }

            var clipper = go.AddComponent<BoundsClipper>();
            clipper.Size = new Vector3(size.x, size.y, 0.03f);
            var surface = go.AddComponent<ClippedPlaneSurface>();
            surface.InjectAllClippedPlaneSurface(plane, new IBoundsClipper[] { clipper });

            var poke = go.AddComponent<PokeInteractable>();
            poke.InjectAllPokeInteractable(surface);
            var ray = go.AddComponent<RayInteractable>();
            ray.InjectAllRayInteractable(surface);

            poke.WhenPointerEventRaised += e => HandlePointer(handle, e);
            ray.WhenPointerEventRaised += e => HandlePointer(handle, e);

            go.SetActive(true);
            AnimatedButtons.Add(handle);
            return handle;
        }

        public static void SetButtonColors(TactileButtonHandle btn, Color baseColor, Color? hoverColor = null, Color? accentColor = null)
        {
            if (btn == null) return;
            btn.BaseColor = baseColor;
            btn.SecondaryColor = new Color(baseColor.r * 0.82f, baseColor.g * 0.85f, baseColor.b * 0.90f, baseColor.a);
            if (hoverColor.HasValue) btn.HoverColor = hoverColor.Value;
            if (accentColor.HasValue)
            {
                btn.BorderColor = new Color(accentColor.Value.r, accentColor.Value.g, accentColor.Value.b, 0.42f);
                btn.HoverBorderColor = new Color(accentColor.Value.r, accentColor.Value.g, accentColor.Value.b, 0.90f);
                btn.GlowColor = accentColor.Value;
                if (btn.DotRenderer != null)
                    SetRendererColor(btn.DotRenderer, accentColor.Value);
            }
            ApplyButtonVisualState(btn);
        }

        public static void SetCardStatusPill(TactileButtonHandle btn, string text, Color accent)
        {
            if (btn?.StatusLabel == null || btn.StatusBgRenderer == null) return;
            var bg = new Color(accent.r * 0.22f, accent.g * 0.22f, accent.b * 0.22f, 0.90f);
            var bd = new Color(accent.r, accent.g, accent.b, 0.55f);
            SetGlassStyle(btn.StatusBgRenderer, new Vector2(0.095f, 0.021f), 0.010f, bg, bg, bd, borderWidth: 0.0014f, topHighlight: 0.5f);
            btn.StatusLabel.color = accent;
            btn.StatusLabel.text = SpatialFonts.SanitizeText(text);
        }

        static void HandlePointer(TactileButtonHandle handle, PointerEvent e)
        {
            switch (e.Type)
            {
                case PointerEventType.Hover:
                    handle.Hovers++;
                    ApplyButtonVisualState(handle);
                    break;
                case PointerEventType.Unhover:
                case PointerEventType.Cancel:
                    handle.Hovers = Math.Max(0, handle.Hovers - 1);
                    ApplyButtonVisualState(handle);
                    break;
                case PointerEventType.Select:
                    handle.OnClick?.Invoke();
                    break;
            }
        }

        /// <summary>
        /// Instantiates a VisionOS-style grabbable window whose Interaction SDK collider lives
        /// strictly on its bottom Drag Bar pill so face buttons never fight with grabs.
        /// </summary>
        public static GameObject CreateGrabbableWindow(string name, float windowWidth, float windowHeight, Transform parent = null)
        {
            var handleWidth = Mathf.Clamp(windowWidth * 0.42f, 0.18f, 0.28f);
            var handlePos = new Vector3(0f, -windowHeight * 0.5f - 0.024f, -0.004f);
            var root = CreateGrabbableRoot(
                name,
                handlePos,
                new Vector3(handleWidth + 0.04f, 0.046f, 0.065f),
                parent);
            CreateDragHandleVisual(root.transform, handlePos, handleWidth);
            return root;
        }

        public static GameObject CreateGrabbableRoot(string name, Vector3 colliderCenter, Vector3 colliderSize, Transform parent = null)
        {
            var prefab = Resources.Load<GameObject>("GrabbableStage");
            GameObject go;
            if (prefab != null)
            {
                go = UnityEngine.Object.Instantiate(prefab, parent);
                go.name = name;
            }
            else
            {
                go = new GameObject(name);
                if (parent != null) go.transform.SetParent(parent, false);
                go.AddComponent<BoxCollider>();
                var rb = go.AddComponent<Rigidbody>();
                rb.isKinematic = true;
                rb.useGravity = false;
            }

            var box = go.GetComponent<BoxCollider>();
            if (box != null)
            {
                box.center = colliderCenter;
                box.size = colliderSize;
            }
            return go;
        }

        public static Color RunStateColor(string runState) => runState switch
        {
            "awaiting_input" => AccentAmber,
            "error" => AccentRed,
            "running" => AccentTeal,
            _ => TextMuted
        };

        public static Color StatusColor(string status) => status switch
        {
            "running" => AccentTeal,
            "in_progress" => AccentCyan,
            "done" => AccentGreen,
            "warn" => AccentAmber,
            "error" => AccentRed,
            "failed" => AccentRed,
            _ => TextMuted
        };
    }
}
