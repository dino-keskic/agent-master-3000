using System.Collections.Generic;
using AgentMasterVR.Core;
using NUnit.Framework;

namespace AgentMasterVR.Tests
{
    public class BoardStateReducerTests
    {
        [Test]
        public void PreservesExistingLogsOnStrippedSnapshotAndMergesLogDeltas()
        {
            var reducer = new BoardStateReducer();
            reducer.ApplyTaskDetail(TaskData.FromDict(new Dictionary<string, object>
            {
                ["id"] = "TASK-1",
                ["title"] = "Build VR",
                ["runState"] = "running",
                ["logs"] = new List<object>
                {
                    new Dictionary<string, object> { ["id"] = "log-1", ["type"] = "agent_say", ["text"] = "Starting" }
                }
            }));

            reducer.ApplySocketMessage(new Dictionary<string, object>
            {
                ["type"] = "TASK_UPDATED",
                ["taskId"] = "TASK-1",
                ["task"] = new Dictionary<string, object>
                {
                    ["id"] = "TASK-1",
                    ["title"] = "Build VR",
                    ["runState"] = "running",
                    ["logsOmitted"] = true,
                    ["logs"] = new List<object>()
                }
            });

            Assert.That(reducer.GetTask("TASK-1").Logs.Count, Is.EqualTo(1));

            reducer.ApplySocketMessage(new Dictionary<string, object>
            {
                ["type"] = "TASK_LOG",
                ["taskId"] = "TASK-1",
                ["log"] = new Dictionary<string, object>
                {
                    ["id"] = "log-1",
                    ["type"] = "agent_say",
                    ["text"] = "Starting and streaming more words."
                }
            });

            Assert.That(reducer.GetTask("TASK-1").Logs.Count, Is.EqualTo(1));
            Assert.That(reducer.GetTask("TASK-1").Logs[0].Text, Is.EqualTo("Starting and streaming more words."));
        }

        [Test]
        public void HandlesVrVisualSocketLifecycle()
        {
            var reducer = new BoardStateReducer();
            var res = reducer.ApplySocketMessage(new Dictionary<string, object>
            {
                ["type"] = "VR_VISUAL_UPDATED",
                ["visual"] = new Dictionary<string, object>
                {
                    ["id"] = "vis-1",
                    ["kind"] = "chart",
                    ["title"] = "Spend",
                    ["chart"] = new Dictionary<string, object>
                    {
                        ["series"] = new List<object>
                        {
                            new Dictionary<string, object> { ["label"] = "Mon", ["value"] = 2.5 }
                        }
                    }
                }
            });

            Assert.That(res.Kind, Is.EqualTo(SocketEventKind.VisualUpdated));
            Assert.That(reducer.GetVisuals().Count, Is.EqualTo(1));
            Assert.That(reducer.GetVisual("vis-1").ChartSeries[0].Value, Is.EqualTo(2.5f).Within(0.01f));

            reducer.ApplySocketMessage(new Dictionary<string, object>
            {
                ["type"] = "VR_VISUAL_DISMISSED",
                ["visualId"] = "vis-1"
            });
            Assert.That(reducer.GetVisuals().Count, Is.EqualTo(0));
        }
    }
}
