using System;
using System.Collections;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Net.WebSockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using AgentMasterVR.Core;
using UnityEngine;
using UnityEngine.Networking;

namespace AgentMasterVR.Net
{
    public enum ConnectionStatus
    {
        Connecting,
        Live,
        Demo,
        Offline
    }

    /// <summary>
    /// Live REST + WebSocket client for `acp-board`, with automatic fallback to
    /// an interactive Demo Workspace when no Mac server is reachable.
    /// </summary>
    public sealed class BoardClient : MonoBehaviour
    {
        const float RequestTimeoutSeconds = 12f;
        const float SpeechTimeoutSeconds = 30f;

        public BoardStateReducer Reducer { get; } = new();
        public BoardConnectionConfig Config { get; private set; }
        public ConnectionStatus Status { get; private set; } = ConnectionStatus.Connecting;
        public bool IsDemoMode => Status == ConnectionStatus.Demo;
        public string LastError { get; private set; }
        public string SpeechState { get; private set; } = "unknown";
        public string SpeechDetail { get; private set; } = "";

        public event Action BoardChanged;
        public event Action<string, LogEntryData> TaskLogReceived;
        public event Action<VrVisualData> VisualReceived;
        public event Action<string> VisualDismissed;
        public event Action VisualsCleared;
        public event Action<ConnectionStatus> StatusChanged;
        public event Action SpeechStatusChanged;

        readonly ConcurrentQueue<string> incomingSocketMessages = new();
        CancellationTokenSource socketCts;
        Task socketTask;
        int demoVisualCycle;

        void Awake()
        {
            Config = BoardConnectionConfig.Load();
        }

        void Start()
        {
            if (Config.PreferDemo)
            {
                EnterDemoMode();
            }
            else
            {
                StartCoroutine(ConnectLiveRoutine());
            }
        }

        void Update()
        {
            var processed = 0;
            while (processed < 32 && incomingSocketMessages.TryDequeue(out var raw))
            {
                processed++;
                HandleSocketRaw(raw);
            }
        }

        void OnDestroy()
        {
            StopWebSocket();
        }

        public void ConnectLive()
        {
            Config.PreferDemo = false;
            Config.Save();
            StopWebSocket();
            StartCoroutine(ConnectLiveRoutine());
        }

        public void EnterDemoMode()
        {
            StopWebSocket();
            DemoData.PopulateDemoBoard(Reducer);
            SpeechState = "ready";
            SpeechDetail = "Demo";
            SetStatus(ConnectionStatus.Demo);
            SpeechStatusChanged?.Invoke();
            BoardChanged?.Invoke();
            foreach (var v in Reducer.GetVisuals())
                VisualReceived?.Invoke(v);
        }

        public void ToggleLiveOrDemo()
        {
            if (IsDemoMode)
                ConnectLive();
            else
                EnterDemoMode();
        }

        public void UpdateEndpoint(string url, string token)
        {
            Config.Url = url;
            Config.Token = token ?? "";
            Config.PreferDemo = false;
            Config.Save();
            ConnectLive();
        }

        IEnumerator ConnectLiveRoutine()
        {
            SetStatus(ConnectionStatus.Connecting);
            LastError = null;

            var boardOk = false;
            yield return FetchBoardInternal(ok => boardOk = ok);

            if (!boardOk)
            {
                Debug.LogWarning($"[AgentMasterVR] Board server unreachable at {Config.HttpBaseUrl}; switching to interactive Demo Mode.");
                EnterDemoMode();
                yield break;
            }

            yield return FetchVisualsInternal();
            SetStatus(ConnectionStatus.Live);
            StartWebSocket();
            StartCoroutine(RefreshSpeechAndWarmRoutine());
        }

        public void RefreshSpeechStatus()
        {
            if (!IsDemoMode)
                StartCoroutine(RefreshSpeechAndWarmRoutine());
        }

        IEnumerator RefreshSpeechAndWarmRoutine()
        {
            using var req = CreateRequest($"{Config.HttpBaseUrl}/api/speech", "GET");
            yield return req.SendWebRequest();
            if (req.result != UnityWebRequest.Result.Success)
            {
                SpeechState = "unavailable";
                SpeechDetail = req.error;
                SpeechStatusChanged?.Invoke();
                yield break;
            }

            var dict = MiniJson.DeserializeObject(req.downloadHandler.text);
            SpeechState = dict?.GetString("state", "unknown") ?? "unknown";
            SpeechDetail = dict?.GetOptionalString("detail") ?? "";
            var model = dict?.GetOptionalString("model") ?? "";
            Debug.Log($"[AgentMasterVR] Speech STT status={SpeechState} model={model} detail={SpeechDetail}");
            SpeechStatusChanged?.Invoke();

            if (SpeechState == "idle")
            {
                yield return PostJsonRoutine($"{Config.HttpBaseUrl}/api/speech/warm", new Dictionary<string, object>(), null);
                yield return PostJsonRoutine($"{Config.HttpBaseUrl}/api/speech/tts/warm", new Dictionary<string, object>(), null);
            }
            else if (SpeechState == "ready" || SpeechState == "starting")
            {
                yield return PostJsonRoutine($"{Config.HttpBaseUrl}/api/speech/tts/warm", new Dictionary<string, object>(), null);
            }
        }

        public void RefreshBoard()
        {
            if (IsDemoMode)
            {
                BoardChanged?.Invoke();
                return;
            }
            StartCoroutine(FetchBoardInternal(_ => { }));
        }

        IEnumerator FetchBoardInternal(Action<bool> onComplete)
        {
            using var req = CreateRequest($"{Config.HttpBaseUrl}/api/board", "GET");
            yield return req.SendWebRequest();
            if (req.result != UnityWebRequest.Result.Success)
            {
                LastError = req.error;
                onComplete?.Invoke(false);
                yield break;
            }

            var dict = MiniJson.DeserializeObject(req.downloadHandler.text);
            if (dict == null)
            {
                LastError = "Invalid /api/board JSON response";
                onComplete?.Invoke(false);
                yield break;
            }

            Reducer.ApplyBoardSnapshot(dict);
            BoardChanged?.Invoke();
            onComplete?.Invoke(true);
        }

        IEnumerator FetchVisualsInternal()
        {
            using var req = CreateRequest($"{Config.HttpBaseUrl}/api/vr/visuals", "GET");
            yield return req.SendWebRequest();
            if (req.result != UnityWebRequest.Result.Success)
                yield break;

            var dict = MiniJson.DeserializeObject(req.downloadHandler.text);
            var list = dict?.GetList("visuals");
            Reducer.ApplyVisualsSnapshot(list);
            foreach (var v in Reducer.GetVisuals())
                VisualReceived?.Invoke(v);
        }

        public void FetchTaskDetail(string taskId, Action<TaskData> onDone = null)
        {
            if (string.IsNullOrEmpty(taskId)) return;
            if (IsDemoMode)
            {
                onDone?.Invoke(Reducer.GetTask(taskId));
                return;
            }
            StartCoroutine(FetchTaskDetailRoutine(taskId, onDone));
        }

        IEnumerator FetchTaskDetailRoutine(string taskId, Action<TaskData> onDone)
        {
            using var req = CreateRequest($"{Config.HttpBaseUrl}/api/tasks/{Uri.EscapeDataString(taskId)}", "GET");
            yield return req.SendWebRequest();
            if (req.result == UnityWebRequest.Result.Success)
            {
                var dict = MiniJson.DeserializeObject(req.downloadHandler.text);
                var task = TaskData.FromDict(dict);
                if (task != null)
                {
                    Reducer.ApplyTaskDetail(task);
                    BoardChanged?.Invoke();
                    onDone?.Invoke(task);
                    yield break;
                }
            }
            onDone?.Invoke(Reducer.GetTask(taskId));
        }

        public void FetchTaskDiff(string taskId, string scope, Action<List<DiffWorkspaceData>, string> onDone)
        {
            if (IsDemoMode)
            {
                onDone?.Invoke(DemoData.DemoDiffForTask(taskId), null);
                return;
            }
            StartCoroutine(FetchTaskDiffRoutine(taskId, scope, onDone));
        }

        IEnumerator FetchTaskDiffRoutine(string taskId, string scope, Action<List<DiffWorkspaceData>, string> onDone)
        {
            var s = string.IsNullOrEmpty(scope) ? "uncommitted" : scope;
            using var req = CreateRequest($"{Config.HttpBaseUrl}/api/tasks/{Uri.EscapeDataString(taskId)}/diff?scope={s}", "GET");
            yield return req.SendWebRequest();
            if (req.result != UnityWebRequest.Result.Success)
            {
                onDone?.Invoke(new List<DiffWorkspaceData>(), req.error);
                yield break;
            }

            var dict = MiniJson.DeserializeObject(req.downloadHandler.text);
            var list = dict?.GetList("workspaces");
            var workspaces = new List<DiffWorkspaceData>();
            if (list != null)
            {
                foreach (var raw in list)
                {
                    var ws = DiffWorkspaceData.FromDict(raw as Dictionary<string, object>);
                    if (ws != null) workspaces.Add(ws);
                }
            }
            onDone?.Invoke(workspaces, null);
        }

        public void SendManagerPrompt(string prompt, string focusedTaskId, List<string> openTaskIds, Action<bool, string> onDone = null)
        {
            if (string.IsNullOrWhiteSpace(prompt)) return;

            if (IsDemoMode)
            {
                StartCoroutine(SimulateDemoReplyRoutine("MANAGER", prompt, onDone));
                return;
            }

            var body = new Dictionary<string, object>
            {
                ["prompt"] = prompt.Trim(),
                ["voice"] = true
            };
            if (!string.IsNullOrEmpty(focusedTaskId))
                body["focusedTaskId"] = focusedTaskId;
            if (openTaskIds != null && openTaskIds.Count > 0)
                body["openTaskIds"] = new List<object>(openTaskIds);

            StartCoroutine(PostJsonRoutine($"{Config.HttpBaseUrl}/api/manager", body, onDone));
        }

        public void SendTaskPrompt(string taskId, string prompt, Action<bool, string> onDone = null)
        {
            if (string.IsNullOrEmpty(taskId) || string.IsNullOrWhiteSpace(prompt)) return;

            if (IsDemoMode)
            {
                StartCoroutine(SimulateDemoReplyRoutine(taskId, prompt, onDone));
                return;
            }

            var body = new Dictionary<string, object> { ["prompt"] = prompt.Trim() };
            StartCoroutine(PostJsonRoutine($"{Config.HttpBaseUrl}/api/tasks/{Uri.EscapeDataString(taskId)}/prompt", body, onDone));
        }

        public void RespondToPermission(string taskId, string requestId, string optionId, Action<bool, string> onDone = null)
        {
            if (IsDemoMode)
            {
                var task = Reducer.GetTask(taskId);
                if (task != null)
                {
                    task.PendingRequest = null;
                    task.RunState = optionId.StartsWith("reject", StringComparison.OrdinalIgnoreCase) ? "idle" : "running";
                    task.LastMessage = optionId.StartsWith("reject", StringComparison.OrdinalIgnoreCase)
                        ? "Permission denied from Quest cockpit."
                        : "Allowed from Quest cockpit — running check now.";
                    BoardChanged?.Invoke();
                }
                onDone?.Invoke(true, null);
                return;
            }

            var body = new Dictionary<string, object>
            {
                ["kind"] = "permission",
                ["requestId"] = requestId,
                ["optionId"] = optionId
            };
            StartCoroutine(PostJsonRoutine($"{Config.HttpBaseUrl}/api/tasks/{Uri.EscapeDataString(taskId)}/respond", body, onDone));
        }

        public void RespondToQuestion(string taskId, string requestId, string action, Dictionary<string, object> answers, Action<bool, string> onDone = null)
        {
            if (IsDemoMode)
            {
                var task = Reducer.GetTask(taskId);
                if (task != null)
                {
                    task.PendingRequest = null;
                    task.RunState = "running";
                    task.LastMessage = "Answer received from Quest — continuing task.";
                    BoardChanged?.Invoke();
                }
                onDone?.Invoke(true, null);
                return;
            }

            var body = new Dictionary<string, object>
            {
                ["kind"] = "question",
                ["requestId"] = requestId,
                ["action"] = string.IsNullOrEmpty(action) ? "accept" : action
            };
            if (answers != null) body["content"] = answers;
            StartCoroutine(PostJsonRoutine($"{Config.HttpBaseUrl}/api/tasks/{Uri.EscapeDataString(taskId)}/respond", body, onDone));
        }

        public void PresentVisual(VrVisualData visual, Action<bool, string> onDone = null)
        {
            if (visual == null) return;
            if (IsDemoMode)
            {
                Reducer.UpsertVisual(visual);
                VisualReceived?.Invoke(visual);
                onDone?.Invoke(true, null);
                return;
            }

            StartCoroutine(PostJsonRoutine($"{Config.HttpBaseUrl}/api/vr/visuals", visual.ToPayloadDict(), onDone));
        }

        public void DismissVisual(string visualId)
        {
            if (string.IsNullOrEmpty(visualId)) return;
            Reducer.RemoveVisual(visualId);
            VisualDismissed?.Invoke(visualId);

            if (!IsDemoMode)
                StartCoroutine(DeleteRoutine($"{Config.HttpBaseUrl}/api/vr/visuals/{Uri.EscapeDataString(visualId)}"));
        }

        public void CycleDemoVisual()
        {
            var presets = DemoData.ShowcaseVisuals();
            if (presets.Count == 0) return;

            var prev = presets[demoVisualCycle % presets.Count];
            if (Reducer.RemoveVisual(prev.Id))
                VisualDismissed?.Invoke(prev.Id);

            demoVisualCycle = (demoVisualCycle + 1) % presets.Count;
            var next = presets[demoVisualCycle];
            next.Slot = "center";
            Reducer.UpsertVisual(next);
            VisualReceived?.Invoke(next);
        }

        public IEnumerator TranscribeWav(byte[] wavBytes, Action<string, string> onDone)
        {
            if (IsDemoMode)
            {
                yield return new WaitForSeconds(0.25f);
                onDone?.Invoke("Show me the architecture and current board status", null);
                yield break;
            }

            var req = new UnityWebRequest($"{Config.HttpBaseUrl}/api/speech/transcribe", "POST")
            {
                uploadHandler = new UploadHandlerRaw(wavBytes) { contentType = "audio/wav" },
                downloadHandler = new DownloadHandlerBuffer(),
                timeout = (int)SpeechTimeoutSeconds
            };
            ApplyAuthHeaders(req);
            yield return req.SendWebRequest();

            if (req.result != UnityWebRequest.Result.Success)
            {
                var err = ExtractServerError(req.downloadHandler?.text, req.error);
                Debug.LogWarning($"[AgentMasterVR] STT POST {req.responseCode}: {err}");
                if (req.responseCode == 503)
                {
                    SpeechState = "error";
                    SpeechDetail = err;
                    SpeechStatusChanged?.Invoke();
                }
                onDone?.Invoke(null, err);
                req.Dispose();
                yield break;
            }

            var dict = MiniJson.DeserializeObject(req.downloadHandler.text);
            var text = dict?.GetString("text", "") ?? "";
            Debug.Log($"[AgentMasterVR] STT ok ({text.Length} chars): {text}");
            if (SpeechState != "ready")
            {
                SpeechState = "ready";
                SpeechDetail = "";
                SpeechStatusChanged?.Invoke();
            }
            req.Dispose();
            onDone?.Invoke(text, null);
        }

        public IEnumerator SynthesizeSpeech(string text, Action<byte[], string> onDone)
        {
            if (IsDemoMode || string.IsNullOrWhiteSpace(text))
            {
                onDone?.Invoke(null, IsDemoMode ? "demo" : "empty");
                yield break;
            }

            var json = MiniJson.Serialize(new Dictionary<string, object> { ["text"] = text.Trim() });
            var req = new UnityWebRequest($"{Config.HttpBaseUrl}/api/speech/speak", "POST")
            {
                uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(json)) { contentType = "application/json" },
                downloadHandler = new DownloadHandlerBuffer(),
                timeout = (int)SpeechTimeoutSeconds
            };
            ApplyAuthHeaders(req);
            yield return req.SendWebRequest();

            if (req.result != UnityWebRequest.Result.Success)
            {
                var err = ExtractServerError(req.downloadHandler?.text, req.error);
                Debug.LogWarning($"[AgentMasterVR] TTS POST {req.responseCode}: {err}");
                onDone?.Invoke(null, err);
                req.Dispose();
                yield break;
            }

            var data = req.downloadHandler.data;
            req.Dispose();
            onDone?.Invoke(data, null);
        }

        IEnumerator PostJsonRoutine(string url, Dictionary<string, object> payload, Action<bool, string> onDone)
        {
            var json = MiniJson.Serialize(payload);
            var req = new UnityWebRequest(url, "POST")
            {
                uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(json)) { contentType = "application/json" },
                downloadHandler = new DownloadHandlerBuffer(),
                timeout = (int)RequestTimeoutSeconds
            };
            ApplyAuthHeaders(req);
            yield return req.SendWebRequest();

            if (req.result != UnityWebRequest.Result.Success)
            {
                var err = ExtractServerError(req.downloadHandler?.text, req.error);
                LastError = err;
                onDone?.Invoke(false, err);
                req.Dispose();
                yield break;
            }

            var parsed = MiniJson.DeserializeObject(req.downloadHandler.text);
            var maybeTask = TaskData.FromDict(parsed);
            if (maybeTask != null)
            {
                Reducer.ApplyTaskDetail(maybeTask);
                BoardChanged?.Invoke();
            }
            req.Dispose();
            onDone?.Invoke(true, null);
        }

        IEnumerator DeleteRoutine(string url)
        {
            using var req = CreateRequest(url, "DELETE");
            yield return req.SendWebRequest();
        }

        IEnumerator SimulateDemoReplyRoutine(string taskId, string prompt, Action<bool, string> onDone)
        {
            var task = Reducer.GetTask(taskId);
            if (task != null)
            {
                task.RunState = "running";
                task.Logs.Add(new LogEntryData
                {
                    Id = Guid.NewGuid().ToString("N"),
                    Timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                    Type = "user_say",
                    Text = prompt
                });
                BoardChanged?.Invoke();
            }
            onDone?.Invoke(true, null);

            yield return new WaitForSeconds(0.65f);

            var lower = prompt.ToLowerInvariant();
            var presets = DemoData.ShowcaseVisuals();
            VrVisualData chosen = null;
            string reply;

            if (lower.Contains("chart") || lower.Contains("spend") || lower.Contains("cost"))
            {
                chosen = presets[2];
                reply = "Here is the weekly spend breakdown in 3D. Thursday peaked at four dollars and thirty cents while Friday is at three dollars and ten cents.";
            }
            else if (lower.Contains("diff") || lower.Contains("code") || lower.Contains("patch") || lower.Contains("auth"))
            {
                chosen = presets[1];
                reply = "I pulled up the bearer token middleware diff beside you. Native Quest requests validate against the bearer header while keeping browser cookies untouched.";
            }
            else if (lower.Contains("plan") || lower.Contains("checklist") || lower.Contains("step"))
            {
                chosen = presets[3];
                reply = "Displaying the Quest spatial checklist now. Hand tracking, passthrough, and the 3D visual MCP channel are done, and the voice orb pipeline is in progress.";
            }
            else
            {
                chosen = presets[0];
                reply = "Spatial Auth Middleware is waiting on a test permission, and Deploy Target Selection needs your transport choice. I opened the live 3D system graph in front of you.";
            }

            if (chosen != null)
            {
                Reducer.UpsertVisual(chosen);
                VisualReceived?.Invoke(chosen);
            }

            var replyLog = new LogEntryData
            {
                Id = Guid.NewGuid().ToString("N"),
                Timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                Type = "agent_say",
                Text = reply
            };
            if (task != null)
            {
                task.RunState = "idle";
                task.TurnLastMessage = reply;
                task.LastMessage = reply;
                task.Logs.Add(replyLog);
                BoardChanged?.Invoke();
            }
            TaskLogReceived?.Invoke(taskId, replyLog);
        }

        UnityWebRequest CreateRequest(string url, string method)
        {
            var req = new UnityWebRequest(url, method)
            {
                downloadHandler = new DownloadHandlerBuffer(),
                timeout = (int)RequestTimeoutSeconds
            };
            ApplyAuthHeaders(req);
            return req;
        }

        void ApplyAuthHeaders(UnityWebRequest req)
        {
            if (!string.IsNullOrEmpty(Config.Token))
                req.SetRequestHeader("Authorization", $"Bearer {Config.Token}");
        }

        void StartWebSocket()
        {
            StopWebSocket();
            socketCts = new CancellationTokenSource();
            var token = socketCts.Token;
            var wsUrl = Config.WebSocketUrl;
            var auth = Config.Token;
            socketTask = Task.Run(() => SocketLoopAsync(wsUrl, auth, token), token);
        }

        void StopWebSocket()
        {
            if (socketCts != null)
            {
                try { socketCts.Cancel(); } catch { }
                socketCts.Dispose();
                socketCts = null;
            }
            socketTask = null;
        }

        async Task SocketLoopAsync(string wsUrl, string authToken, CancellationToken ct)
        {
            var delayMs = 1000;
            while (!ct.IsCancellationRequested)
            {
                using var ws = new ClientWebSocket();
                if (!string.IsNullOrEmpty(authToken))
                    ws.Options.SetRequestHeader("Authorization", $"Bearer {authToken}");

                try
                {
                    await ws.ConnectAsync(new Uri(wsUrl), ct);
                    delayMs = 1000;
                    var buffer = new byte[64 * 1024];
                    using var ms = new MemoryStream();

                    while (ws.State == WebSocketState.Open && !ct.IsCancellationRequested)
                    {
                        ms.SetLength(0);
                        WebSocketReceiveResult result;
                        do
                        {
                            result = await ws.ReceiveAsync(new ArraySegment<byte>(buffer), ct);
                            if (result.MessageType == WebSocketMessageType.Close)
                            {
                                await ws.CloseAsync(WebSocketCloseStatus.NormalClosure, "", ct);
                                break;
                            }
                            ms.Write(buffer, 0, result.Count);
                        }
                        while (!result.EndOfMessage);

                        if (result.MessageType == WebSocketMessageType.Text && ms.Length > 0)
                        {
                            var text = Encoding.UTF8.GetString(ms.ToArray());
                            incomingSocketMessages.Enqueue(text);
                        }
                    }
                }
                catch (OperationCanceledException)
                {
                    break;
                }
                catch (Exception ex)
                {
                    Debug.LogWarning($"[AgentMasterVR] WS reconnect in {delayMs}ms: {ex.Message}");
                }

                try
                {
                    await Task.Delay(delayMs, ct);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
                delayMs = Math.Min(delayMs * 2, 8000);
            }
        }

        void HandleSocketRaw(string raw)
        {
            var dict = MiniJson.DeserializeObject(raw);
            if (dict == null) return;

            var applied = Reducer.ApplySocketMessage(dict);
            switch (applied.Kind)
            {
                case SocketEventKind.BoardChanged:
                    BoardChanged?.Invoke();
                    break;
                case SocketEventKind.TaskLog:
                    BoardChanged?.Invoke();
                    if (applied.Log != null)
                        TaskLogReceived?.Invoke(applied.TaskId, applied.Log);
                    break;
                case SocketEventKind.TaskDeleted:
                    BoardChanged?.Invoke();
                    break;
                case SocketEventKind.VisualUpdated:
                    if (applied.Visual != null)
                        VisualReceived?.Invoke(applied.Visual);
                    break;
                case SocketEventKind.VisualDismissed:
                    if (!string.IsNullOrEmpty(applied.VisualId))
                        VisualDismissed?.Invoke(applied.VisualId);
                    break;
                case SocketEventKind.VisualsCleared:
                    VisualsCleared?.Invoke();
                    break;
            }
        }

        void SetStatus(ConnectionStatus next)
        {
            if (Status == next) return;
            Status = next;
            StatusChanged?.Invoke(next);
        }

        static string ExtractServerError(string body, string fallback)
        {
            var dict = MiniJson.DeserializeObject(body);
            var err = dict?.GetOptionalString("error");
            return !string.IsNullOrEmpty(err) ? err : fallback;
        }
    }
}
