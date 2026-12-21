using System;
using System.Collections.Generic;

namespace AgentMasterVR.Core
{
    /// <summary>
    /// Self-contained interactive workspace data and 3D visual presets used when
    /// running offline, in the Meta XR Simulator without a Mac server, or when
    /// toggling Demo Mode on Quest.
    /// </summary>
    public static class DemoData
    {
        public static void PopulateDemoBoard(BoardStateReducer reducer)
        {
            reducer.ClearAll();
            var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

            var cols = new List<object>
            {
                new Dictionary<string, object> { ["id"] = "plan", ["title"] = "Plan" },
                new Dictionary<string, object> { ["id"] = "build", ["title"] = "In Progress" },
                new Dictionary<string, object> { ["id"] = "review", ["title"] = "Review" }
            };

            var tasks = new List<object>
            {
                new Dictionary<string, object>
                {
                    ["id"] = "MANAGER",
                    ["title"] = "Board Manager",
                    ["columnId"] = "plan",
                    ["runState"] = "idle",
                    ["model"] = "claude-sonnet-4",
                    ["agent"] = "manager",
                    ["updatedAt"] = now,
                    ["turnLastMessage"] = "All tasks are healthy. Two items are ready for your decision while the VR audio pipeline builds.",
                    ["logs"] = new List<object>
                    {
                        new Dictionary<string, object>
                        {
                            ["id"] = "m1",
                            ["timestamp"] = now - 25000,
                            ["type"] = "agent_say",
                            ["text"] = "I'm synced with your Agent Master board. Ask about any task, or tell me to visualize an architecture diagram, diff, or spend chart in 3D."
                        }
                    }
                },
                new Dictionary<string, object>
                {
                    ["id"] = "TASK-101",
                    ["title"] = "Spatial Auth Middleware",
                    ["columnId"] = "build",
                    ["runState"] = "awaiting_input",
                    ["model"] = "claude-sonnet-4",
                    ["agent"] = "build",
                    ["projectName"] = "acp-board",
                    ["worktreeLabel"] = "feat/vr-auth",
                    ["updatedAt"] = now - 2000,
                    ["cost"] = 0.42,
                    ["changeSummary"] = new Dictionary<string, object> { ["files"] = 3, ["additions"] = 68, ["deletions"] = 14 },
                    ["lastMessage"] = "Need permission to run the integration test suite with ephemeral token rotation.",
                    ["pendingRequest"] = new Dictionary<string, object>
                    {
                        ["type"] = "permission",
                        ["requestId"] = "perm-demo-101",
                        ["toolCall"] = new Dictionary<string, object>
                        {
                            ["name"] = "bash",
                            ["rawInput"] = new Dictionary<string, object> { ["command"] = "npm test -- tests/server/http/requestGuard.test.ts" }
                        },
                        ["options"] = new List<object>
                        {
                            new Dictionary<string, object> { ["optionId"] = "allow_once", ["name"] = "Allow once", ["kind"] = "allow_once" },
                            new Dictionary<string, object> { ["optionId"] = "allow_always", ["name"] = "Always allow", ["kind"] = "allow_always" },
                            new Dictionary<string, object> { ["optionId"] = "reject_once", ["name"] = "Deny", ["kind"] = "reject_once" }
                        }
                    },
                    ["logs"] = new List<object>
                    {
                        new Dictionary<string, object> { ["id"] = "l1", ["timestamp"] = now - 60000, ["type"] = "user_say", ["text"] = "Verify bearer token validation for Quest clients." },
                        new Dictionary<string, object> { ["id"] = "l2", ["timestamp"] = now - 40000, ["type"] = "tool_call", ["text"] = "read server/http/requestGuard.ts", ["toolCall"] = new Dictionary<string, object> { ["name"] = "read", ["status"] = "completed" } },
                        new Dictionary<string, object> { ["id"] = "l3", ["timestamp"] = now - 10000, ["type"] = "agent_say", ["text"] = "Updated `requestGuard` to preserve strict SameSite cookies while validating Quest bearer headers. Ready to run the test suite." }
                    }
                },
                new Dictionary<string, object>
                {
                    ["id"] = "TASK-102",
                    ["title"] = "TTS Streaming Pipeline",
                    ["columnId"] = "build",
                    ["runState"] = "running",
                    ["model"] = "claude-sonnet-4",
                    ["agent"] = "build",
                    ["projectName"] = "acp-board",
                    ["worktreeLabel"] = "feat/kokoro-stream",
                    ["updatedAt"] = now - 1000,
                    ["cost"] = 0.28,
                    ["changeSummary"] = new Dictionary<string, object> { ["files"] = 2, ["additions"] = 94, ["deletions"] = 18 },
                    ["lastMessage"] = "Benchmarking Kokoro 82M sentence chunk latency across Apple Silicon.",
                    ["logs"] = new List<object>
                    {
                        new Dictionary<string, object> { ["id"] = "l21", ["timestamp"] = now - 50000, ["type"] = "user_say", ["text"] = "Stream each spoken sentence as soon as punctuation lands." },
                        new Dictionary<string, object> { ["id"] = "l22", ["timestamp"] = now - 20000, ["type"] = "tool_call", ["text"] = "edit server/speech/tts.ts", ["toolCall"] = new Dictionary<string, object> { ["name"] = "edit", ["status"] = "in_progress" } },
                        new Dictionary<string, object> { ["id"] = "l23", ["timestamp"] = now - 3000, ["type"] = "agent_say", ["text"] = "Sentence chunking drops time-to-first-audio from 1.9s down to 310ms on M3 Max." }
                    }
                },
                new Dictionary<string, object>
                {
                    ["id"] = "TASK-103",
                    ["title"] = "Deploy Target Selection",
                    ["columnId"] = "plan",
                    ["runState"] = "awaiting_input",
                    ["model"] = "claude-sonnet-4",
                    ["agent"] = "plan",
                    ["projectName"] = "vr-workspace",
                    ["updatedAt"] = now - 5000,
                    ["cost"] = 0.09,
                    ["lastMessage"] = "Waiting on your choice of spatial streaming transport.",
                    ["pendingRequest"] = new Dictionary<string, object>
                    {
                        ["type"] = "question",
                        ["requestId"] = "q-demo-103",
                        ["message"] = "Which transport should Quest default to when discovering the Mac board?",
                        ["fields"] = new List<object>
                        {
                            new Dictionary<string, object>
                            {
                                ["name"] = "transport",
                                ["type"] = "string",
                                ["title"] = "Transport",
                                ["required"] = true,
                                ["options"] = new List<object>
                                {
                                    new Dictionary<string, object> { ["value"] = "adb_usb", ["label"] = "USB adb reverse (zero-config)" },
                                    new Dictionary<string, object> { ["value"] = "tailscale", ["label"] = "Tailscale HTTPS" },
                                    new Dictionary<string, object> { ["value"] = "lan_wifi", ["label"] = "Local Wi-Fi LAN" }
                                }
                            }
                        }
                    },
                    ["logs"] = new List<object>
                    {
                        new Dictionary<string, object> { ["id"] = "l31", ["timestamp"] = now - 15000, ["type"] = "agent_say", ["text"] = "I can configure default discovery for USB adb reverse, Tailscale Serve HTTPS, or Wi-Fi LAN." }
                    }
                },
                new Dictionary<string, object>
                {
                    ["id"] = "TASK-104",
                    ["title"] = "ACP Event Architecture",
                    ["columnId"] = "review",
                    ["runState"] = "idle",
                    ["model"] = "claude-opus-4",
                    ["agent"] = "review",
                    ["projectName"] = "acp-board",
                    ["updatedAt"] = now - 9000,
                    ["cost"] = 0.61,
                    ["changeSummary"] = new Dictionary<string, object> { ["files"] = 4, ["additions"] = 142, ["deletions"] = 31 },
                    ["lastMessage"] = "Mapped the full ACP -> LiveHub -> Quest 3D Visuals flow.",
                    ["logs"] = new List<object>
                    {
                        new Dictionary<string, object> { ["id"] = "l41", ["timestamp"] = now - 80000, ["type"] = "user_say", ["text"] = "Diagram how OpenCode agents stream updates and 3D visuals into the Quest." },
                        new Dictionary<string, object>
                        {
                            ["id"] = "l42",
                            ["timestamp"] = now - 12000,
                            ["type"] = "agent_say",
                            ["text"] = "Here is the live data path:\n\n```mermaid\ngraph LR\n  OC[OpenCode ACP] -->|JSON-RPC| SV[Board Server]\n  SV -->|MCP Tools| OC\n  SV -->|WebSocket /ws| VR[Quest 3 Cockpit]\n  VR -->|Mic WAV| STT[Parakeet STT]\n  SV -->|Kokoro WAV| VR\n```\nTap 3D Visualize to spawn this diagram in space."
                        }
                    }
                }
            };

            reducer.ApplyBoardSnapshot(new Dictionary<string, object>
            {
                ["tasks"] = tasks,
                ["settings"] = new Dictionary<string, object> { ["columns"] = cols }
            });

            reducer.UpsertVisual(ShowcaseVisuals()[0]);
        }

        public static List<VrVisualData> ShowcaseVisuals()
        {
            var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            return new List<VrVisualData>
            {
                new()
                {
                    Id = "demo-arch-graph",
                    Kind = "graph",
                    Title = "Agent Master 3D Architecture",
                    Summary = "Live ACP, Speech, and Spatial Visual pipeline",
                    TaskId = "TASK-104",
                    Slot = "center",
                    UpdatedAt = now,
                    Nodes = new List<VrGraphNodeData>
                    {
                        new() { Id = "quest", Label = "Quest 3 VR", Group = "client", Status = "running", Detail = "Mixed-reality cockpit + 3D visual stage" },
                        new() { Id = "hub", Label = "Board Server", Group = "server", Status = "done", Detail = "Express + WebSocket LiveHub on Mac" },
                        new() { Id = "stt", Label = "Parakeet STT", Group = "speech", Status = "done", Detail = "Local Apple Silicon speech-to-text" },
                        new() { Id = "tts", Label = "Kokoro TTS", Group = "speech", Status = "running", Detail = "Streaming neural speech synthesis" },
                        new() { Id = "acp", Label = "OpenCode ACP", Group = "agent", Status = "running", Detail = "Coding agent child processes" },
                        new() { Id = "mcp", Label = "Visual MCP", Group = "agent", Status = "done", Detail = "present_visual pushes 3D holograms" }
                    },
                    Edges = new List<VrGraphEdgeData>
                    {
                        new() { From = "quest", To = "stt", Label = "WAV" },
                        new() { From = "stt", To = "hub", Label = "Prompt" },
                        new() { From = "hub", To = "acp", Label = "ACP" },
                        new() { From = "acp", To = "mcp", Label = "Tool" },
                        new() { From = "mcp", To = "hub", Label = "POST" },
                        new() { From = "hub", To = "quest", Label = "WS 3D" },
                        new() { From = "hub", To = "tts", Label = "Speak" },
                        new() { From = "tts", To = "quest", Label = "Audio" }
                    }
                },
                new()
                {
                    Id = "demo-code-diff",
                    Kind = "code",
                    Title = "Bearer Guard Patch",
                    Summary = "server/http/requestGuard.ts (+4 -1)",
                    TaskId = "TASK-101",
                    Slot = "right",
                    UpdatedAt = now + 1,
                    CodeLanguage = "typescript",
                    CodeFilePath = "server/http/requestGuard.ts",
                    CodeLines = new List<VrCodeLineData>
                    {
                        new() { Kind = "ctx", LineNumber = 180, Text = "  if (config.token) {" },
                        new() { Kind = "del", LineNumber = 181, Text = "-   const presented = cookieValue(input.cookie, TOKEN_COOKIE);" },
                        new() { Kind = "add", LineNumber = 181, Text = "+   const presented = bearerToken(input.authorization)" },
                        new() { Kind = "add", LineNumber = 182, Text = "+     ?? cookieValue(input.cookie, TOKEN_COOKIE);" },
                        new() { Kind = "ctx", LineNumber = 183, Text = "    if (!presented || !sameSecret(presented, config.token)) {" },
                        new() { Kind = "add", LineNumber = 184, Text = "+     // Native Quest client presents Bearer token on REST + WS" },
                        new() { Kind = "ctx", LineNumber = 185, Text = "      return { ok: false, status: 401, reason: 'Token required' };" },
                        new() { Kind = "ctx", LineNumber = 186, Text = "    }" },
                        new() { Kind = "ctx", LineNumber = 187, Text = "  }" }
                    }
                },
                new()
                {
                    Id = "demo-spend-chart",
                    Kind = "chart",
                    Title = "Weekly Agent Spend",
                    Summary = "API cost across active projects",
                    TaskId = "MANAGER",
                    Slot = "left",
                    UpdatedAt = now + 2,
                    ChartSeries = new List<VrChartItemData>
                    {
                        new() { Label = "Mon", Value = 1.4f, Max = 5f, Unit = "$" },
                        new() { Label = "Tue", Value = 2.8f, Max = 5f, Unit = "$" },
                        new() { Label = "Wed", Value = 1.9f, Max = 5f, Unit = "$" },
                        new() { Label = "Thu", Value = 4.3f, Max = 5f, Unit = "$" },
                        new() { Label = "Fri", Value = 3.1f, Max = 5f, Unit = "$" }
                    }
                },
                new()
                {
                    Id = "demo-checklist",
                    Kind = "checklist",
                    Title = "Quest 3 Release Checklist",
                    Summary = "Spatial cockpit verification milestones",
                    TaskId = "TASK-103",
                    Slot = "float",
                    UpdatedAt = now + 3,
                    ChecklistItems = new List<VrChecklistItemData>
                    {
                        new() { Label = "OpenXR + Meta Hand Tracking", Status = "done", Detail = "Pinch, poke, ray & palm grab active" },
                        new() { Label = "Passthrough & Studio Dome", Status = "done", Detail = "Toggleable room / dark studio" },
                        new() { Label = "Full-Duplex Voice Orb", Status = "in_progress", Detail = "Mic WAV -> Parakeet -> Kokoro TTS" },
                        new() { Label = "3D Visual MCP Channel", Status = "done", Detail = "Graphs, diffs, charts, checklists" },
                        new() { Label = "ARM64 APK Build", Status = "pending", Detail = "IL2CPP Android API 32+" }
                    }
                }
            };
        }

        public static List<DiffWorkspaceData> DemoDiffForTask(string taskId)
        {
            return new List<DiffWorkspaceData>
            {
                new()
                {
                    Cwd = "/Volumes/MagicStuff/projects/acp-board",
                    Label = "acp-board",
                    Branch = taskId == "TASK-101" ? "feat/vr-auth" : "master",
                    Files = new List<DiffFileData>
                    {
                        new()
                        {
                            Path = "server/routes/vr.ts",
                            Status = "added",
                            Additions = 42,
                            Deletions = 0,
                            Lines = new List<DiffLineData>
                            {
                                new() { Kind = "meta", Text = "@@ -0,0 +1,6 @@ registerVrRoutes" },
                                new() { Kind = "add", NewLine = 1, Text = "app.post('/api/vr/visuals', (req, res) => {" },
                                new() { Kind = "add", NewLine = 2, Text = "  const normalized = normalizeVisualInput(req.body, Date.now(), newId());" },
                                new() { Kind = "add", NewLine = 3, Text = "  const { visual } = store.upsert(normalized.visual);" },
                                new() { Kind = "add", NewLine = 4, Text = "  ctx.publisher.vrVisualUpdated(visual);" },
                                new() { Kind = "add", NewLine = 5, Text = "  return res.status(201).json({ visual });" },
                                new() { Kind = "add", NewLine = 6, Text = "});" }
                            }
                        }
                    }
                }
            };
        }
    }
}
