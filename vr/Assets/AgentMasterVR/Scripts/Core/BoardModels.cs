using System;
using System.Collections.Generic;

namespace AgentMasterVR.Core
{
    public sealed class BoardColumnData
    {
        public string Id;
        public string Title;

        public static BoardColumnData FromDict(Dictionary<string, object> dict)
        {
            if (dict == null) return null;
            var id = dict.GetOptionalString("id");
            if (string.IsNullOrEmpty(id)) return null;
            return new BoardColumnData
            {
                Id = id,
                Title = dict.GetString("title", id)
            };
        }
    }

    public sealed class ChangeSummaryData
    {
        public int Files;
        public int Additions;
        public int Deletions;

        public static ChangeSummaryData FromDict(Dictionary<string, object> dict)
        {
            if (dict == null) return null;
            return new ChangeSummaryData
            {
                Files = dict.GetInt("files"),
                Additions = dict.GetInt("additions"),
                Deletions = dict.GetInt("deletions")
            };
        }
    }

    public sealed class PermissionOptionData
    {
        public string OptionId;
        public string Name;
        public string Kind;

        public static PermissionOptionData FromDict(Dictionary<string, object> dict)
        {
            if (dict == null) return null;
            var optionId = dict.GetOptionalString("optionId");
            if (string.IsNullOrEmpty(optionId)) return null;
            return new PermissionOptionData
            {
                OptionId = optionId,
                Name = dict.GetString("name", optionId),
                Kind = dict.GetString("kind", "allow_once")
            };
        }
    }

    public sealed class QuestionOptionData
    {
        public string Value;
        public string Label;

        public static QuestionOptionData FromDict(Dictionary<string, object> dict)
        {
            if (dict == null) return null;
            var value = dict.GetOptionalString("value");
            if (string.IsNullOrEmpty(value)) return null;
            return new QuestionOptionData
            {
                Value = value,
                Label = dict.GetString("label", value)
            };
        }
    }

    public sealed class QuestionFieldData
    {
        public string Name;
        public string Type;
        public string Title;
        public bool Required;
        public List<QuestionOptionData> Options = new();

        public static QuestionFieldData FromDict(Dictionary<string, object> dict)
        {
            if (dict == null) return null;
            var name = dict.GetOptionalString("name");
            if (string.IsNullOrEmpty(name)) return null;
            var field = new QuestionFieldData
            {
                Name = name,
                Type = dict.GetString("type", "string"),
                Title = dict.GetString("title", name),
                Required = dict.GetBool("required")
            };
            var opts = dict.GetList("options");
            if (opts != null)
            {
                foreach (var raw in opts)
                {
                    var opt = QuestionOptionData.FromDict(raw as Dictionary<string, object>);
                    if (opt != null) field.Options.Add(opt);
                }
            }
            return field;
        }
    }

    public sealed class PendingRequestData
    {
        public string Type; // "permission" | "question"
        public string RequestId;
        public string Message;
        public string ToolName;
        public string ToolCommand;
        public List<PermissionOptionData> PermissionOptions = new();
        public List<QuestionFieldData> QuestionFields = new();

        public static PendingRequestData FromDict(Dictionary<string, object> dict)
        {
            if (dict == null) return null;
            var requestId = dict.GetOptionalString("requestId");
            var type = dict.GetString("type", "");
            if (string.IsNullOrEmpty(requestId) || string.IsNullOrEmpty(type)) return null;

            var req = new PendingRequestData
            {
                Type = type,
                RequestId = requestId,
                Message = dict.GetString("message", "")
            };

            var toolCall = dict.GetDict("toolCall");
            if (toolCall != null)
            {
                req.ToolName = toolCall.GetString("name", "tool");
                var rawInput = toolCall.GetDict("rawInput");
                if (rawInput != null)
                {
                    req.ToolCommand = rawInput.GetOptionalString("command")
                        ?? rawInput.GetOptionalString("cmd")
                        ?? rawInput.GetOptionalString("path")
                        ?? rawInput.GetOptionalString("filePath")
                        ?? rawInput.GetOptionalString("file_path");
                }
            }

            var permOpts = dict.GetList("options");
            if (permOpts != null)
            {
                foreach (var raw in permOpts)
                {
                    var opt = PermissionOptionData.FromDict(raw as Dictionary<string, object>);
                    if (opt != null) req.PermissionOptions.Add(opt);
                }
            }

            var fields = dict.GetList("fields");
            if (fields != null)
            {
                foreach (var raw in fields)
                {
                    var f = QuestionFieldData.FromDict(raw as Dictionary<string, object>);
                    if (f != null) req.QuestionFields.Add(f);
                }
            }

            return req;
        }
    }

    public sealed class LogEntryData
    {
        public string Id;
        public long Timestamp;
        public string Type;
        public string Title;
        public string Text;
        public string ToolName;
        public string ToolStatus;
        public string SessionId;

        public static LogEntryData FromDict(Dictionary<string, object> dict)
        {
            if (dict == null) return null;
            var id = dict.GetOptionalString("id");
            if (string.IsNullOrEmpty(id)) return null;

            var entry = new LogEntryData
            {
                Id = id,
                Timestamp = dict.GetLong("timestamp"),
                Type = dict.GetString("type", "info"),
                Title = dict.GetOptionalString("title"),
                Text = dict.GetString("text", ""),
                SessionId = dict.GetOptionalString("sessionId")
            };

            var tc = dict.GetDict("toolCall");
            if (tc != null)
            {
                entry.ToolName = tc.GetOptionalString("name");
                entry.ToolStatus = tc.GetOptionalString("status");
            }
            return entry;
        }
    }

    public sealed class TaskData
    {
        public string Id;
        public string Title;
        public string Prompt;
        public string ColumnId;
        public string RunState;
        public string Model;
        public string Agent;
        public string ProjectName;
        public string WorktreeLabel;
        public string LastMessage;
        public string TurnLastMessage;
        public string LastUserMessage;
        public string Error;
        public double Cost;
        public long TokenCount;
        public long UpdatedAt;
        public bool LogsOmitted;
        public ChangeSummaryData ChangeSummary;
        public PendingRequestData PendingRequest;
        public List<LogEntryData> Logs = new();

        public static TaskData FromDict(Dictionary<string, object> dict)
        {
            if (dict == null) return null;
            var id = dict.GetOptionalString("id");
            if (string.IsNullOrEmpty(id)) return null;

            var task = new TaskData
            {
                Id = id,
                Title = dict.GetString("title", id),
                Prompt = dict.GetString("prompt", ""),
                ColumnId = dict.GetString("columnId", ""),
                RunState = dict.GetString("runState", "idle"),
                Model = dict.GetString("model", ""),
                Agent = dict.GetString("agent", ""),
                ProjectName = dict.GetOptionalString("projectName"),
                WorktreeLabel = dict.GetOptionalString("worktreeLabel"),
                LastMessage = dict.GetOptionalString("lastMessage"),
                TurnLastMessage = dict.GetOptionalString("turnLastMessage"),
                LastUserMessage = dict.GetOptionalString("lastUserMessage"),
                Error = dict.GetOptionalString("error"),
                Cost = dict.GetDouble("cost"),
                TokenCount = dict.GetLong("tokenCount"),
                UpdatedAt = dict.GetLong("updatedAt"),
                LogsOmitted = dict.GetBool("logsOmitted"),
                ChangeSummary = ChangeSummaryData.FromDict(dict.GetDict("changeSummary")),
                PendingRequest = PendingRequestData.FromDict(dict.GetDict("pendingRequest"))
            };

            var logs = dict.GetList("logs");
            if (logs != null)
            {
                foreach (var raw in logs)
                {
                    var item = LogEntryData.FromDict(raw as Dictionary<string, object>);
                    if (item != null) task.Logs.Add(item);
                }
            }
            return task;
        }
    }

    public sealed class DiffLineData
    {
        public string Kind; // add | del | ctx | meta
        public string Text;
        public int OldLine;
        public int NewLine;

        public static DiffLineData FromDict(Dictionary<string, object> dict)
        {
            if (dict == null) return null;
            return new DiffLineData
            {
                Kind = dict.GetString("kind", "ctx"),
                Text = dict.GetString("text", ""),
                OldLine = dict.GetInt("oldLine"),
                NewLine = dict.GetInt("newLine")
            };
        }
    }

    public sealed class DiffFileData
    {
        public string Path;
        public string Status;
        public int Additions;
        public int Deletions;
        public bool Binary;
        public List<DiffLineData> Lines = new();

        public static DiffFileData FromDict(Dictionary<string, object> dict)
        {
            if (dict == null) return null;
            var file = new DiffFileData
            {
                Path = dict.GetString("path", ""),
                Status = dict.GetString("status", "modified"),
                Additions = dict.GetInt("additions"),
                Deletions = dict.GetInt("deletions"),
                Binary = dict.GetBool("binary")
            };
            var hunks = dict.GetList("hunks");
            if (hunks != null)
            {
                foreach (var rawHunk in hunks)
                {
                    var hunk = rawHunk as Dictionary<string, object>;
                    if (hunk == null) continue;
                    var header = hunk.GetOptionalString("header");
                    var oldStart = hunk.GetInt("oldStart");
                    var newStart = hunk.GetInt("newStart");
                    file.Lines.Add(new DiffLineData
                    {
                        Kind = "meta",
                        Text = $"@@ -{oldStart} +{newStart} @@ {header ?? ""}".Trim()
                    });
                    var lines = hunk.GetList("lines");
                    if (lines == null) continue;
                    foreach (var rawLine in lines)
                    {
                        var line = DiffLineData.FromDict(rawLine as Dictionary<string, object>);
                        if (line != null) file.Lines.Add(line);
                    }
                }
            }
            return file;
        }
    }

    public sealed class DiffWorkspaceData
    {
        public string Cwd;
        public string Label;
        public string Branch;
        public string Error;
        public List<DiffFileData> Files = new();

        public static DiffWorkspaceData FromDict(Dictionary<string, object> dict)
        {
            if (dict == null) return null;
            var ws = new DiffWorkspaceData
            {
                Cwd = dict.GetString("cwd", ""),
                Label = dict.GetString("label", ""),
                Branch = dict.GetOptionalString("branch"),
                Error = dict.GetOptionalString("error")
            };
            var files = dict.GetList("files");
            if (files != null)
            {
                foreach (var raw in files)
                {
                    var f = DiffFileData.FromDict(raw as Dictionary<string, object>);
                    if (f != null) ws.Files.Add(f);
                }
            }
            return ws;
        }
    }

    public sealed class VrGraphNodeData
    {
        public string Id;
        public string Label;
        public string Group;
        public string Status;
        public string Detail;
    }

    public sealed class VrGraphEdgeData
    {
        public string From;
        public string To;
        public string Label;
    }

    public sealed class VrCodeLineData
    {
        public string Kind;
        public string Text;
        public int LineNumber;
    }

    public sealed class VrChartItemData
    {
        public string Label;
        public float Value;
        public float Max;
        public string Unit;
        public string Color;
    }

    public sealed class VrChecklistItemData
    {
        public string Label;
        public string Status;
        public string Detail;
    }

    public sealed class VrMetricData
    {
        public string Label;
        public string Value;
    }

    public sealed class VrVisualData
    {
        public string Id;
        public string Kind; // graph | code | chart | checklist | card
        public string Title;
        public string Summary;
        public string TaskId;
        public string Slot;
        public long UpdatedAt;

        public List<VrGraphNodeData> Nodes = new();
        public List<VrGraphEdgeData> Edges = new();
        public string CodeLanguage;
        public string CodeFilePath;
        public List<VrCodeLineData> CodeLines = new();
        public List<VrChartItemData> ChartSeries = new();
        public List<VrChecklistItemData> ChecklistItems = new();
        public string CardSubtitle;
        public string CardBody;
        public List<VrMetricData> CardMetrics = new();
        public List<string> CardHighlights = new();

        public static VrVisualData FromDict(Dictionary<string, object> dict)
        {
            if (dict == null) return null;
            var id = dict.GetOptionalString("id");
            var kind = dict.GetOptionalString("kind");
            var title = dict.GetOptionalString("title");
            if (string.IsNullOrEmpty(id) || string.IsNullOrEmpty(kind) || string.IsNullOrEmpty(title))
                return null;

            var visual = new VrVisualData
            {
                Id = id,
                Kind = kind,
                Title = title,
                Summary = dict.GetOptionalString("summary"),
                TaskId = dict.GetOptionalString("taskId"),
                Slot = dict.GetString("slot", "center"),
                UpdatedAt = dict.GetLong("updatedAt")
            };

            var graph = dict.GetDict("graph");
            if (graph != null)
            {
                var nodes = graph.GetList("nodes");
                if (nodes != null)
                {
                    foreach (var raw in nodes)
                    {
                        var n = raw as Dictionary<string, object>;
                        if (n == null) continue;
                        var nodeId = n.GetOptionalString("id");
                        if (string.IsNullOrEmpty(nodeId)) continue;
                        visual.Nodes.Add(new VrGraphNodeData
                        {
                            Id = nodeId,
                            Label = n.GetString("label", nodeId),
                            Group = n.GetOptionalString("group"),
                            Status = n.GetString("status", "idle"),
                            Detail = n.GetOptionalString("detail")
                        });
                    }
                }
                var edges = graph.GetList("edges");
                if (edges != null)
                {
                    foreach (var raw in edges)
                    {
                        var e = raw as Dictionary<string, object>;
                        if (e == null) continue;
                        var from = e.GetOptionalString("from");
                        var to = e.GetOptionalString("to");
                        if (string.IsNullOrEmpty(from) || string.IsNullOrEmpty(to)) continue;
                        visual.Edges.Add(new VrGraphEdgeData
                        {
                            From = from,
                            To = to,
                            Label = e.GetOptionalString("label")
                        });
                    }
                }
            }

            var code = dict.GetDict("code");
            if (code != null)
            {
                visual.CodeLanguage = code.GetOptionalString("language");
                visual.CodeFilePath = code.GetOptionalString("filePath");
                var lines = code.GetList("lines");
                if (lines != null)
                {
                    foreach (var raw in lines)
                    {
                        var l = raw as Dictionary<string, object>;
                        if (l == null) continue;
                        visual.CodeLines.Add(new VrCodeLineData
                        {
                            Kind = l.GetString("kind", "ctx"),
                            Text = l.GetString("text", ""),
                            LineNumber = l.GetInt("lineNumber")
                        });
                    }
                }
            }

            var chart = dict.GetDict("chart");
            if (chart != null)
            {
                var series = chart.GetList("series");
                if (series != null)
                {
                    foreach (var raw in series)
                    {
                        var s = raw as Dictionary<string, object>;
                        if (s == null) continue;
                        var label = s.GetOptionalString("label");
                        if (string.IsNullOrEmpty(label)) continue;
                        visual.ChartSeries.Add(new VrChartItemData
                        {
                            Label = label,
                            Value = s.GetFloat("value"),
                            Max = s.GetFloat("max"),
                            Unit = s.GetOptionalString("unit"),
                            Color = s.GetOptionalString("color")
                        });
                    }
                }
            }

            var checklist = dict.GetDict("checklist");
            if (checklist != null)
            {
                var items = checklist.GetList("items");
                if (items != null)
                {
                    foreach (var raw in items)
                    {
                        var item = raw as Dictionary<string, object>;
                        if (item == null) continue;
                        var label = item.GetOptionalString("label");
                        if (string.IsNullOrEmpty(label)) continue;
                        visual.ChecklistItems.Add(new VrChecklistItemData
                        {
                            Label = label,
                            Status = item.GetString("status", "pending"),
                            Detail = item.GetOptionalString("detail")
                        });
                    }
                }
            }

            var card = dict.GetDict("card");
            if (card != null)
            {
                visual.CardSubtitle = card.GetOptionalString("subtitle");
                visual.CardBody = card.GetString("body", visual.Summary ?? "");
                var metrics = card.GetList("metrics");
                if (metrics != null)
                {
                    foreach (var raw in metrics)
                    {
                        var m = raw as Dictionary<string, object>;
                        if (m == null) continue;
                        var label = m.GetOptionalString("label");
                        var val = m.GetOptionalString("value");
                        if (!string.IsNullOrEmpty(label) && !string.IsNullOrEmpty(val))
                            visual.CardMetrics.Add(new VrMetricData { Label = label, Value = val });
                    }
                }
                var highlights = card.GetList("highlights");
                if (highlights != null)
                {
                    foreach (var raw in highlights)
                    {
                        if (raw is string h && !string.IsNullOrWhiteSpace(h))
                            visual.CardHighlights.Add(h.Trim());
                    }
                }
            }

            return visual;
        }

        public Dictionary<string, object> ToPayloadDict()
        {
            var payload = new Dictionary<string, object>
            {
                ["id"] = Id,
                ["kind"] = Kind,
                ["title"] = Title
            };
            if (!string.IsNullOrEmpty(Summary)) payload["summary"] = Summary;
            if (!string.IsNullOrEmpty(TaskId)) payload["taskId"] = TaskId;
            if (!string.IsNullOrEmpty(Slot)) payload["slot"] = Slot;

            if (Kind == "graph")
            {
                var nodes = new List<object>();
                foreach (var n in Nodes)
                {
                    var d = new Dictionary<string, object> { ["id"] = n.Id, ["label"] = n.Label };
                    if (!string.IsNullOrEmpty(n.Group)) d["group"] = n.Group;
                    if (!string.IsNullOrEmpty(n.Status)) d["status"] = n.Status;
                    if (!string.IsNullOrEmpty(n.Detail)) d["detail"] = n.Detail;
                    nodes.Add(d);
                }
                var edges = new List<object>();
                foreach (var e in Edges)
                {
                    var d = new Dictionary<string, object> { ["from"] = e.From, ["to"] = e.To };
                    if (!string.IsNullOrEmpty(e.Label)) d["label"] = e.Label;
                    edges.Add(d);
                }
                payload["graph"] = new Dictionary<string, object> { ["nodes"] = nodes, ["edges"] = edges };
            }
            else if (Kind == "code")
            {
                var lines = new List<object>();
                foreach (var l in CodeLines)
                {
                    lines.Add(new Dictionary<string, object>
                    {
                        ["kind"] = l.Kind,
                        ["text"] = l.Text,
                        ["lineNumber"] = l.LineNumber
                    });
                }
                var codeDict = new Dictionary<string, object> { ["lines"] = lines };
                if (!string.IsNullOrEmpty(CodeLanguage)) codeDict["language"] = CodeLanguage;
                if (!string.IsNullOrEmpty(CodeFilePath)) codeDict["filePath"] = CodeFilePath;
                payload["code"] = codeDict;
            }
            else if (Kind == "chart")
            {
                var series = new List<object>();
                foreach (var s in ChartSeries)
                {
                    var d = new Dictionary<string, object> { ["label"] = s.Label, ["value"] = s.Value };
                    if (s.Max > 0f) d["max"] = s.Max;
                    if (!string.IsNullOrEmpty(s.Unit)) d["unit"] = s.Unit;
                    if (!string.IsNullOrEmpty(s.Color)) d["color"] = s.Color;
                    series.Add(d);
                }
                payload["chart"] = new Dictionary<string, object> { ["series"] = series };
            }
            else if (Kind == "checklist")
            {
                var items = new List<object>();
                foreach (var item in ChecklistItems)
                {
                    var d = new Dictionary<string, object> { ["label"] = item.Label, ["status"] = item.Status };
                    if (!string.IsNullOrEmpty(item.Detail)) d["detail"] = item.Detail;
                    items.Add(d);
                }
                payload["checklist"] = new Dictionary<string, object> { ["items"] = items };
            }
            else
            {
                var cardDict = new Dictionary<string, object> { ["body"] = CardBody ?? Summary ?? "" };
                if (!string.IsNullOrEmpty(CardSubtitle)) cardDict["subtitle"] = CardSubtitle;
                if (CardMetrics.Count > 0)
                {
                    var metrics = new List<object>();
                    foreach (var m in CardMetrics)
                        metrics.Add(new Dictionary<string, object> { ["label"] = m.Label, ["value"] = m.Value });
                    cardDict["metrics"] = metrics;
                }
                if (CardHighlights.Count > 0)
                    cardDict["highlights"] = new List<object>(CardHighlights);
                payload["card"] = cardDict;
            }

            return payload;
        }
    }
}
