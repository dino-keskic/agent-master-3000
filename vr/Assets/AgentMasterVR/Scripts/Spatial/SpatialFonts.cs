using System.Collections.Generic;
using System.IO;
using System.Text;
using TMPro;
using UnityEngine;
using UnityEngine.TextCore.LowLevel;

namespace AgentMasterVR.Spatial
{
    /// <summary>
    /// Crisp runtime SDF typography loader (Roboto / Arial sans + DroidSansMono / Menlo)
    /// and glyph sanitizer so Quest Android builds never emit missing-glyph boxes (`□`)
    /// or log warnings on symbols like checkmarks or triangles.
    /// </summary>
    public static class SpatialFonts
    {
        const int SamplingPointSize = 64;
        const int AtlasPadding = 6;
        const int AtlasSize = 1024;
        const float FaceDilate = 0.06f;
        const int RegularWeight = 4;
        const int BoldWeight = 7;

        static readonly string[] UiRegularPaths =
        {
            "/system/fonts/Roboto-Regular.ttf",
            "/system/fonts/NotoSans-Regular.ttf",
            "/System/Library/Fonts/Supplemental/Arial.ttf",
            "/System/Library/Fonts/Helvetica.ttc",
            "C:/Windows/Fonts/segoeui.ttf"
        };

        static readonly string[] UiBoldPaths =
        {
            "/system/fonts/Roboto-Bold.ttf",
            "/system/fonts/Roboto-Medium.ttf",
            "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
            "C:/Windows/Fonts/segoeuib.ttf"
        };

        static readonly string[] MonoPaths =
        {
            "/system/fonts/DroidSansMono.ttf",
            "/system/fonts/RobotoMono-Regular.ttf",
            "/System/Library/Fonts/Supplemental/Courier New.ttf",
            "/System/Library/Fonts/Menlo.ttc",
            "C:/Windows/Fonts/consola.ttf"
        };

        static readonly string[] SymbolPaths =
        {
            "/system/fonts/NotoSansSymbols-Regular-Subsetted.ttf",
            "/system/fonts/NotoSansSymbols2-Regular.ttf",
            "/System/Library/Fonts/Apple Symbols.ttf"
        };

        static bool initialized;
        static TMP_FontAsset uiFont;
        static TMP_FontAsset monoFont;

        public static TMP_FontAsset UiFont
        {
            get
            {
                EnsureLoaded();
                return uiFont != null ? uiFont : DefaultFont();
            }
        }

        public static TMP_FontAsset MonoFont
        {
            get
            {
                EnsureLoaded();
                return monoFont != null ? monoFont : UiFont;
            }
        }

        static void EnsureLoaded()
        {
            if (initialized) return;
            initialized = true;

            uiFont = TryCreateFamily(UiRegularPaths, UiBoldPaths, "AgentMasterUI");
            if (uiFont != null)
            {
                uiFont.fallbackFontAssetTable ??= new List<TMP_FontAsset>();
                var symbols = TryLoadFirst(SymbolPaths, 512, "AgentMasterSymbols");
                if (symbols != null) uiFont.fallbackFontAssetTable.Add(symbols);
                var def = DefaultFont();
                if (def != null && def != uiFont) uiFont.fallbackFontAssetTable.Add(def);
            }

            monoFont = TryLoadFirst(MonoPaths, AtlasSize, "AgentMasterMono");
            if (monoFont != null)
            {
                monoFont.fallbackFontAssetTable ??= new List<TMP_FontAsset>();
                if (uiFont != null) monoFont.fallbackFontAssetTable.Add(uiFont);
                var def = DefaultFont();
                if (def != null && def != monoFont) monoFont.fallbackFontAssetTable.Add(def);
            }
        }

        /// <summary>
        /// Replaces box-prone Unicode characters (checkmarks, triangles, arrows, bullets)
        /// with crisp glyphs guaranteed to exist in LiberationSans / Roboto / Menlo SDF atlases.
        /// </summary>
        public static string SanitizeText(string text)
        {
            if (string.IsNullOrEmpty(text)) return "";
            var sb = new StringBuilder(text.Length);
            for (var i = 0; i < text.Length; i++)
            {
                var ch = text[i];
                switch (ch)
                {
                    case '\u2713': // ✓
                    case '\u2714': // ✔
                    case '\u2705': // ✅
                        sb.Append("[ok]");
                        break;
                    case '\u2715': // ✕
                    case '\u2716': // ✖
                    case '\u2717': // ✗
                    case '\u274C': // ❌
                        sb.Append("[x]");
                        break;
                    case '\u25B8': // ▸
                    case '\u25B6': // ▶
                    case '\u2023': // ‣
                        sb.Append(">");
                        break;
                    case '\u25C2': // ◂
                    case '\u25C0': // ◀
                        sb.Append("<");
                        break;
                    case '\u25CF': // ●
                    case '\u2022': // •
                    case '\u25E6': // ◦
                        sb.Append("·");
                        break;
                    case '\u2192': // →
                        sb.Append("->");
                        break;
                    case '\u2190': // ←
                        sb.Append("<-");
                        break;
                    case '\u2194': // ↔
                        sb.Append("<->");
                        break;
                    default:
                        // Strip surrogate pairs (emojis) and exotic non-BMP/box symbols above Latin/Punctuation ranges.
                        if (char.IsSurrogate(ch))
                        {
                            if (char.IsHighSurrogate(ch) && i + 1 < text.Length && char.IsLowSurrogate(text[i + 1]))
                                i++;
                            break;
                        }
                        if (ch < '\u0250' || ch == '\u2013' || ch == '\u2014' || ch == '\u2018' || ch == '\u2019' ||
                            ch == '\u201C' || ch == '\u201D' || ch == '\u2026' || ch == '\u00B7')
                        {
                            sb.Append(ch);
                        }
                        else
                        {
                            sb.Append(' ');
                        }
                        break;
                }
            }
            return sb.ToString();
        }

        static TMP_FontAsset TryCreateFamily(string[] regularPaths, string[] boldPaths, string assetName)
        {
            var regular = TryLoadFirst(regularPaths, AtlasSize, assetName);
            if (regular == null) return null;

            var bold = TryLoadFirst(boldPaths, AtlasSize, assetName + "-Bold");
            if (bold != null)
            {
                var weights = regular.fontWeightTable;
                if (weights != null && weights.Length > BoldWeight)
                    weights[BoldWeight].regularTypeface = bold;
            }
            return regular;
        }

        static TMP_FontAsset TryLoadFirst(string[] candidates, int atlasSize, string name)
        {
            foreach (var p in candidates)
            {
                if (!File.Exists(p)) continue;
                try
                {
                    var asset = TMP_FontAsset.CreateFontAsset(
                        p, 0, SamplingPointSize, AtlasPadding,
                        GlyphRenderMode.SDFAA, atlasSize, atlasSize);
                    if (asset == null) continue;
                    asset.name = name;
                    asset.hideFlags = HideFlags.DontSave;
                    if (asset.material != null)
                        asset.material.SetFloat(ShaderUtilities.ID_FaceDilate, FaceDilate);
                    return asset;
                }
                catch
                {
                    // Fall through to next candidate font
                }
            }
            return null;
        }

        static TMP_FontAsset DefaultFont() => TMP_Settings.instance != null ? TMP_Settings.defaultFontAsset : null;
    }
}
