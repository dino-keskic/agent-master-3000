using System;
using System.Collections.Generic;

namespace AgentMasterVR.Core
{
    public enum SocketEventKind
    {
        None,
        BoardChanged,
        TaskLog,
        TaskDeleted,
        VisualUpdated,
        VisualDismissed,
        VisualsCleared,
        ConfigUpdated
    }

    public sealed class SocketApplyResult
    {
        public SocketEventKind Kind;
        public string TaskId;
        public LogEntryData Log;
        public VrVisualData Visual;
        public string VisualId;
    }

    /// <summary>
    /// Pure in-memory board and VR visual state reducer matching `acp-board`'s
    /// snapshot + delta WebSocket protocol (`logsOmitted` preservation and
    /// in-place `TASK_LOG` updates by entry id).
    /// </summary>
    public sealed class BoardStateReducer
    {
        readonly Dictionary<string, TaskData> tasksById = new(StringComparer.Ordinal);
        readonly Dictionary<string, string> columnTitlesById = new(StringComparer.Ordinal);
        readonly List<BoardColumnData> columns = new();
        readonly Dictionary<string, VrVisualData> visualsById = new(StringComparer.Ordinal);

        public IReadOnlyList<BoardColumnData> Columns => columns;

        public TaskData GetTask(string taskId) =>
            !string.IsNullOrEmpty(taskId) && tasksById.TryGetValue(taskId, out var t) ? t : null;

        public VrVisualData GetVisual(string visualId) =>
            !string.IsNullOrEmpty(visualId) && visualsById.TryGetValue(visualId, out var v) ? v : null;

        public string ColumnTitle(string columnId) =>
            !string.IsNullOrEmpty(columnId) && columnTitlesById.TryGetValue(columnId, out var title)
                ? title
                : columnId ?? "";

        public List<TaskData> GetSortedTasks(bool includeManager = false)
        {
            var list = new List<TaskData>();
            foreach (var task in tasksById.Values)
            {
                if (!includeManager && string.Equals(task.Id, "MANAGER", StringComparison.OrdinalIgnoreCase))
                    continue;
                list.Add(task);
            }
            list.Sort((a, b) =>
            {
                var p = PriorityOf(a).CompareTo(PriorityOf(b));
                if (p != 0) return p;
                return b.UpdatedAt.CompareTo(a.UpdatedAt);
            });
            return list;
        }

        public List<VrVisualData> GetVisuals()
        {
            var list = new List<VrVisualData>(visualsById.Values);
            list.Sort((a, b) => a.UpdatedAt.CompareTo(b.UpdatedAt));
            return list;
        }

        public void ClearAll()
        {
            tasksById.Clear();
            columns.Clear();
            columnTitlesById.Clear();
            visualsById.Clear();
        }

        public void ApplyBoardSnapshot(Dictionary<string, object> boardDict)
        {
            if (boardDict == null) return;

            var settings = boardDict.GetDict("settings");
            var colList = settings?.GetList("columns");
            if (colList != null)
            {
                columns.Clear();
                columnTitlesById.Clear();
                foreach (var raw in colList)
                {
                    var col = BoardColumnData.FromDict(raw as Dictionary<string, object>);
                    if (col == null) continue;
                    columns.Add(col);
                    columnTitlesById[col.Id] = col.Title;
                }
            }

            var incomingTasks = boardDict.GetList("tasks");
            if (incomingTasks != null)
            {
                var seenIds = new HashSet<string>(StringComparer.Ordinal);
                foreach (var raw in incomingTasks)
                {
                    var task = TaskData.FromDict(raw as Dictionary<string, object>);
                    if (task == null) continue;
                    seenIds.Add(task.Id);
                    MergeTaskSnapshot(task);
                }

                var stale = new List<string>();
                foreach (var id in tasksById.Keys)
                {
                    if (!seenIds.Contains(id)) stale.Add(id);
                }
                foreach (var id in stale) tasksById.Remove(id);
            }
        }

        public void ApplyVisualsSnapshot(List<object> rawVisuals)
        {
            visualsById.Clear();
            if (rawVisuals == null) return;
            foreach (var raw in rawVisuals)
            {
                var v = VrVisualData.FromDict(raw as Dictionary<string, object>);
                if (v != null) visualsById[v.Id] = v;
            }
        }

        public void UpsertVisual(VrVisualData visual)
        {
            if (visual == null || string.IsNullOrEmpty(visual.Id)) return;
            visualsById[visual.Id] = visual;
        }

        public bool RemoveVisual(string visualId) =>
            !string.IsNullOrEmpty(visualId) && visualsById.Remove(visualId);

        public void ApplyTaskDetail(TaskData fullTask) => MergeTaskSnapshot(fullTask);

        public SocketApplyResult ApplySocketMessage(Dictionary<string, object> msg)
        {
            var result = new SocketApplyResult { Kind = SocketEventKind.None };
            if (msg == null) return result;

            var type = msg.GetString("type", "");
            switch (type)
            {
                case "TASK_UPDATED":
                case "TASK_STATUS_CHANGED":
                case "TASK_AWAITING_INPUT":
                case "ERROR":
                {
                    var task = TaskData.FromDict(msg.GetDict("task"));
                    if (task != null)
                    {
                        MergeTaskSnapshot(task);
                        result.Kind = SocketEventKind.BoardChanged;
                        result.TaskId = task.Id;
                    }
                    break;
                }
                case "TASK_LOG":
                {
                    var taskId = msg.GetOptionalString("taskId");
                    var task = TaskData.FromDict(msg.GetDict("task"));
                    if (task != null)
                    {
                        MergeTaskSnapshot(task);
                        taskId ??= task.Id;
                    }
                    var log = LogEntryData.FromDict(msg.GetDict("log"));
                    if (!string.IsNullOrEmpty(taskId) && log != null)
                        MergeLogDelta(taskId, log);

                    result.Kind = SocketEventKind.TaskLog;
                    result.TaskId = taskId;
                    result.Log = log;
                    break;
                }
                case "TASK_DELETED":
                {
                    var taskId = msg.GetOptionalString("taskId");
                    if (!string.IsNullOrEmpty(taskId))
                    {
                        tasksById.Remove(taskId);
                        result.Kind = SocketEventKind.TaskDeleted;
                        result.TaskId = taskId;
                    }
                    break;
                }
                case "VR_VISUAL_UPDATED":
                {
                    var visual = VrVisualData.FromDict(msg.GetDict("visual"));
                    if (visual != null)
                    {
                        visualsById[visual.Id] = visual;
                        result.Kind = SocketEventKind.VisualUpdated;
                        result.Visual = visual;
                        result.VisualId = visual.Id;
                    }
                    break;
                }
                case "VR_VISUAL_DISMISSED":
                {
                    var visualId = msg.GetOptionalString("visualId");
                    if (!string.IsNullOrEmpty(visualId))
                    {
                        visualsById.Remove(visualId);
                        result.Kind = SocketEventKind.VisualDismissed;
                        result.VisualId = visualId;
                    }
                    break;
                }
                case "VR_VISUALS_CLEARED":
                    visualsById.Clear();
                    result.Kind = SocketEventKind.VisualsCleared;
                    break;
                case "CONFIG_UPDATED":
                    result.Kind = SocketEventKind.ConfigUpdated;
                    break;
            }

            return result;
        }

        void MergeTaskSnapshot(TaskData incoming)
        {
            if (incoming == null) return;
            if (tasksById.TryGetValue(incoming.Id, out var existing) && incoming.LogsOmitted)
                incoming.Logs = existing.Logs;
            tasksById[incoming.Id] = incoming;
        }

        void MergeLogDelta(string taskId, LogEntryData delta)
        {
            if (!tasksById.TryGetValue(taskId, out var task)) return;
            for (var i = 0; i < task.Logs.Count; i++)
            {
                if (task.Logs[i].Id == delta.Id)
                {
                    task.Logs[i] = delta;
                    return;
                }
            }
            task.Logs.Add(delta);
        }

        static int PriorityOf(TaskData t)
        {
            if (t.RunState == "awaiting_input") return 0;
            if (t.RunState == "error") return 1;
            if (t.RunState == "running") return 2;
            return 3;
        }
    }
}
