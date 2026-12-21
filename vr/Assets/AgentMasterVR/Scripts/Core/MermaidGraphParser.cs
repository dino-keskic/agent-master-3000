using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;

namespace AgentMasterVR.Core
{
    /// <summary>
    /// Extracts Mermaid graph / flowchart blocks from agent transcripts and turns them
    /// into interactive 3D <see cref="VrVisualData"/> node-link holograms.
    /// </summary>
    public static class MermaidGraphParser
    {
        static readonly Regex FencedMermaid = new(
            @"```mermaid\s*\r?\n([\s\S]*?)```",
            RegexOptions.IgnoreCase | RegexOptions.Compiled);

        static readonly Regex EdgeLine = new(
            @"^\s*([A-Za-z0-9_\-\.]+(?:\s*(?:\[[^\]]+\]|\([^\)]+\)|\{[^\}]+\}))?)\s*(?:-->|==>|-.->|---)\s*(?:\|([^|]+)\|\s*)?([A-Za-z0-9_\-\.]+(?:\s*(?:\[[^\]]+\]|\([^\)]+\)|\{[^\}]+\}))?)",
            RegexOptions.Compiled);

        static readonly Regex NodeDecl = new(
            @"^\s*([A-Za-z0-9_\-\.]+)\s*(?:\[([^\]]+)\]|\(([^\)]+)\)|\{([^\}]+)\})\s*$",
            RegexOptions.Compiled);

        public static bool TryExtractFromMarkdown(string markdown, string visualId, string title, string taskId, out VrVisualData visual)
        {
            visual = null;
            if (string.IsNullOrWhiteSpace(markdown))
                return false;

            var match = FencedMermaid.Match(markdown);
            if (!match.Success)
                return false;

            return TryParseGraph(match.Groups[1].Value, visualId, title, taskId, out visual);
        }

        public static bool TryParseGraph(string mermaidBody, string visualId, string title, string taskId, out VrVisualData visual)
        {
            visual = null;
            if (string.IsNullOrWhiteSpace(mermaidBody))
                return false;

            var nodesById = new Dictionary<string, VrGraphNodeData>(StringComparer.Ordinal);
            var edges = new List<VrGraphEdgeData>();

            var lines = mermaidBody.Replace("\r\n", "\n").Split('\n');
            foreach (var rawLine in lines)
            {
                var line = rawLine.Trim();
                if (line.Length == 0 || line.StartsWith("%%") || line.StartsWith("graph ") || line.StartsWith("flowchart ") || line.StartsWith("subgraph ") || line == "end")
                    continue;

                var edgeMatch = EdgeLine.Match(line);
                if (edgeMatch.Success)
                {
                    var fromNode = ParseOrRegisterNode(edgeMatch.Groups[1].Value, nodesById);
                    var edgeLabel = edgeMatch.Groups[2].Success ? edgeMatch.Groups[2].Value.Trim() : null;
                    var toNode = ParseOrRegisterNode(edgeMatch.Groups[3].Value, nodesById);
                    if (fromNode != null && toNode != null)
                    {
                        edges.Add(new VrGraphEdgeData
                        {
                            From = fromNode.Id,
                            To = toNode.Id,
                            Label = string.IsNullOrEmpty(edgeLabel) ? null : edgeLabel
                        });
                    }
                    continue;
                }

                ParseOrRegisterNode(line.TrimEnd(';'), nodesById);
            }

            if (nodesById.Count == 0)
                return false;

            visual = new VrVisualData
            {
                Id = string.IsNullOrEmpty(visualId) ? "mermaid-1" : visualId,
                Kind = "graph",
                Title = string.IsNullOrEmpty(title) ? "Diagram" : title,
                Summary = $"{nodesById.Count} nodes · {edges.Count} connections",
                TaskId = taskId,
                Slot = "center",
                UpdatedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                Nodes = new List<VrGraphNodeData>(nodesById.Values),
                Edges = edges
            };
            return true;
        }

        static VrGraphNodeData ParseOrRegisterNode(string token, Dictionary<string, VrGraphNodeData> nodesById)
        {
            var trimmed = token.Trim();
            if (string.IsNullOrEmpty(trimmed))
                return null;

            string id;
            string label;

            var decl = NodeDecl.Match(trimmed);
            if (decl.Success)
            {
                id = decl.Groups[1].Value.Trim();
                label = decl.Groups[2].Success ? decl.Groups[2].Value
                    : decl.Groups[3].Success ? decl.Groups[3].Value
                    : decl.Groups[4].Value;
                label = label.Trim().Trim('"');
            }
            else
            {
                var splitIdx = trimmed.IndexOf(' ');
                id = splitIdx > 0 ? trimmed.Substring(0, splitIdx) : trimmed;
                label = id;
            }

            if (!nodesById.TryGetValue(id, out var existing))
            {
                existing = new VrGraphNodeData
                {
                    Id = id,
                    Label = string.IsNullOrEmpty(label) ? id : label,
                    Status = "idle"
                };
                nodesById[id] = existing;
            }
            else if (label != id && existing.Label == existing.Id)
            {
                existing.Label = label;
            }

            return existing;
        }
    }
}
