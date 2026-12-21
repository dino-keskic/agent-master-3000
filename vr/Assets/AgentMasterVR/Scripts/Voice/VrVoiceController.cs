using System;
using System.Collections;
using System.Collections.Generic;
using AgentMasterVR.Core;
using AgentMasterVR.Net;
using UnityEngine;

namespace AgentMasterVR.Voice
{
    public enum VoicePhase
    {
        Idle,
        Listening,
        Transcribing,
        Thinking,
        Speaking
    }

    /// <summary>
    /// Spatial voice conversation loop for Meta Quest 3:
    /// supports hold-to-talk (release after 0.35s to send), quick tap-to-talk
    /// (with post-speech silence auto-commit so you never get stuck in a 20s clip),
    /// continuous Auto-VAD, adaptive hardware sample-rate capture + 16 kHz resampling,
    /// native Quest keyboard/mic fallback (`OpenKeyboardDictation`), and streaming TTS
    /// with instant barge-in.
    /// </summary>
    [RequireComponent(typeof(AudioSource))]
    public sealed class VrVoiceController : MonoBehaviour
    {
        const int TargetSampleRate = 16000;
        const int BufferSeconds = 30;
        const float HoldCommitThresholdSeconds = 0.35f;
        const float PostSpeechAutoCommitSeconds = 1.45f;
        const float AutoVadSilenceCommitSeconds = 1.15f;
        const float MaxUtteranceSeconds = 20f;
        const float MinSpeechSeconds = 0.25f;

        BoardClient client;
        AudioSource speaker;

        public VoicePhase Phase { get; private set; } = VoicePhase.Idle;
        public bool AutoVadEnabled { get; private set; }
        public bool ScopeToFocusedTask { get; set; }
        public string FocusedTaskId { get; set; }
        public List<string> OpenTaskIds { get; } = new();
        public float CurrentAudioLevel { get; private set; }
        public float ListeningProgress => Phase == VoicePhase.Listening ? Mathf.Clamp01(listenElapsed / MaxUtteranceSeconds) : 0f;
        public bool HasSpeechDetected => heardSpeech;
        public string LastUserTranscript { get; private set; } = "";
        public string LastAssistantReply { get; private set; } = "";
        public string LastError { get; private set; } = "";
        public string StatusCaption { get; private set; } = "Hold/tap A or poke SPEAK (B to type)";

        public event Action StateChanged;

        AudioClip micClip;
        string micDevice;
        int recordingRate = TargetSampleRate;
        int micCursor;
        readonly List<float> capturedSamples = new();
        readonly float[] readScratch = new float[2048];
        readonly float[] outputScratch = new float[256];

        float noiseFloor = 0.006f;
        bool heardSpeech;
        float speechElapsed;
        float silenceElapsed;
        float listenElapsed;
        float peakRms;
        float talkDownTime = -1f;
        bool committedOnCurrentPress;

        TouchScreenKeyboard activeKeyboard;
        string activeTargetTaskId = "MANAGER";
        string activeStreamLogId;
        int spokenCursor;
        readonly Queue<string> ttsQueue = new();
        bool ttsLoopRunning;
        bool cancelSpeech;

        void Awake()
        {
            speaker = GetComponent<AudioSource>();
            speaker.spatialize = false;
            speaker.spatialBlend = 0f;
            speaker.playOnAwake = false;
        }

        public void Bind(BoardClient boardClient)
        {
            if (client != null)
            {
                client.TaskLogReceived -= OnTaskLog;
                client.BoardChanged -= OnBoardChanged;
                client.SpeechStatusChanged -= OnSpeechStatusChanged;
            }
            client = boardClient;
            if (client != null)
            {
                client.TaskLogReceived += OnTaskLog;
                client.BoardChanged += OnBoardChanged;
                client.SpeechStatusChanged += OnSpeechStatusChanged;
            }
        }

        void OnDestroy()
        {
            if (client != null)
            {
                client.TaskLogReceived -= OnTaskLog;
                client.BoardChanged -= OnBoardChanged;
                client.SpeechStatusChanged -= OnSpeechStatusChanged;
            }
            StopMic();
        }

        void OnSpeechStatusChanged()
        {
            if (client != null && client.SpeechState == "error" && Phase == VoicePhase.Idle && string.IsNullOrEmpty(LastError))
            {
                StatusCaption = "Mac STT error — use TYPE or B for Quest mic";
            }
            StateChanged?.Invoke();
        }

        public void HandleTalkButtonDown()
        {
            talkDownTime = Time.unscaledTime;
            committedOnCurrentPress = false;

            if (Phase == VoicePhase.Listening)
            {
                committedOnCurrentPress = true;
                CommitListening();
            }
            else if (Phase == VoicePhase.Speaking)
            {
                InterruptSpeech();
                StartListening();
            }
            else if (Phase == VoicePhase.Idle)
            {
                StartListening();
            }
        }

        public void HandleTalkButtonUp()
        {
            if (talkDownTime < 0f || committedOnCurrentPress)
            {
                talkDownTime = -1f;
                return;
            }

            var heldSeconds = Time.unscaledTime - talkDownTime;
            talkDownTime = -1f;

            // Holding A/X >= 0.35s acts as true Push-to-Talk; quick taps stay armed until pause or second tap.
            if (Phase == VoicePhase.Listening && heldSeconds >= HoldCommitThresholdSeconds)
                CommitListening();
        }

        public void ToggleTalk()
        {
            if (Phase == VoicePhase.Listening)
                CommitListening();
            else if (Phase == VoicePhase.Speaking)
            {
                InterruptSpeech();
                StartListening();
            }
            else if (Phase == VoicePhase.Idle)
                StartListening();
        }

        public void ToggleAutoVad()
        {
            AutoVadEnabled = !AutoVadEnabled;
            if (AutoVadEnabled && Phase == VoicePhase.Idle)
                StartListening();
            else if (!AutoVadEnabled && Phase == VoicePhase.Listening)
                CancelListening();
            else
                StateChanged?.Invoke();
        }

        public void ToggleScope()
        {
            if (string.IsNullOrEmpty(FocusedTaskId))
                ScopeToFocusedTask = false;
            else
                ScopeToFocusedTask = !ScopeToFocusedTask;
            StateChanged?.Invoke();
        }

        public void OpenKeyboardDictation()
        {
            if (Phase == VoicePhase.Listening)
                CancelListening();
            InterruptSpeech();

            if (!TouchScreenKeyboard.isSupported)
            {
                if (client != null && client.IsDemoMode)
                    SubmitTranscribedPrompt("Show me the architecture and current board status");
                else
                {
                    LastError = "On-screen keyboard unavailable here";
                    StatusCaption = LastError;
                    StateChanged?.Invoke();
                }
                return;
            }

            Debug.Log("[AgentMasterVR] Voice: Opening Quest TouchScreenKeyboard for voice/text input.");
            activeKeyboard = TouchScreenKeyboard.Open(
                "",
                TouchScreenKeyboardType.Default,
                autocorrection: true,
                multiline: false,
                secure: false,
                alert: false,
                "Speak with Quest mic key or type prompt...");
            StatusCaption = "Type or dictate on Quest keyboard...";
            StateChanged?.Invoke();
        }

        public void InterruptSpeech()
        {
            cancelSpeech = true;
            ttsQueue.Clear();
            if (speaker != null && speaker.isPlaying)
                speaker.Stop();
            if (Phase == VoicePhase.Speaking)
                SetPhase(VoicePhase.Idle, "Interrupted — ready");
        }

        public void StartListening()
        {
#if UNITY_ANDROID && !UNITY_EDITOR
            if (!UnityEngine.Android.Permission.HasUserAuthorizedPermission(UnityEngine.Android.Permission.Microphone))
            {
                UnityEngine.Android.Permission.RequestUserPermission(UnityEngine.Android.Permission.Microphone);
                LastError = "Microphone permission needed";
                StatusCaption = "Allow microphone permission, then tap SPEAK";
                StateChanged?.Invoke();
                return;
            }
#endif
            InterruptSpeech();
            LastError = "";

            if (Microphone.devices.Length == 0)
            {
                if (client != null && client.IsDemoMode)
                {
                    SubmitTranscribedPrompt("Show me the architecture and board status");
                    return;
                }
                LastError = "No Quest microphone detected";
                StatusCaption = LastError;
                StateChanged?.Invoke();
                return;
            }

            micDevice = Microphone.devices[0];
            recordingRate = ChooseRecordingRate(micDevice);
            micClip = Microphone.Start(micDevice, true, BufferSeconds, recordingRate);
            if (micClip == null)
            {
                micDevice = null;
                recordingRate = ChooseRecordingRate(null);
                micClip = Microphone.Start(null, true, BufferSeconds, recordingRate);
            }

            if (micClip == null)
            {
                LastError = "Could not open Quest microphone";
                StatusCaption = LastError;
                Debug.LogWarning("[AgentMasterVR] Voice: Microphone.Start returned null.");
                StateChanged?.Invoke();
                return;
            }

            micCursor = 0;
            capturedSamples.Clear();
            heardSpeech = false;
            speechElapsed = 0f;
            silenceElapsed = 0f;
            listenElapsed = 0f;
            peakRms = 0f;

            Debug.Log($"[AgentMasterVR] Voice: Listening device='{micDevice ?? "default"}' rate={recordingRate}Hz autoVad={AutoVadEnabled}");
            SetPhase(VoicePhase.Listening, AutoVadEnabled
                ? "Hands-free listening..."
                : "Listening — release or pause to send");
        }

        public void CancelListening()
        {
            StopMic();
            capturedSamples.Clear();
            SetPhase(VoicePhase.Idle, "Hold/tap A or poke SPEAK (B to type)");
        }

        public void CommitListening()
        {
            if (Phase != VoicePhase.Listening) return;
            DrainMicSamples();
            StopMic();

            var minSamples = (int)(recordingRate * MinSpeechSeconds);
            var tooShort = capturedSamples.Count < minSamples;
            var isDemo = client != null && client.IsDemoMode;
            Debug.Log($"[AgentMasterVR] Voice: Commit samples={capturedSamples.Count} ({recordingRate}Hz) heardSpeech={heardSpeech} peakRms={peakRms:F4}");

            if (tooShort || (!heardSpeech && peakRms < 0.005f && !isDemo))
            {
                capturedSamples.Clear();
                if (AutoVadEnabled)
                {
                    StartListening();
                    return;
                }
                var reason = tooShort
                    ? "Too short — hold A while speaking"
                    : "No voice heard — speak closer or tap TYPE";
                SetPhase(VoicePhase.Idle, reason);
                return;
            }

            var raw = capturedSamples.ToArray();
            capturedSamples.Clear();
            var mono16k = WavCodec.DownsampleMono(raw, recordingRate, TargetSampleRate);
            var wav = WavCodec.EncodePcm16Mono(mono16k, TargetSampleRate);
            StartCoroutine(TranscribeAndRouteRoutine(wav));
        }

        void Update()
        {
            PollKeyboard();

            if (Phase == VoicePhase.Listening)
            {
                UpdateListening();
            }
            else if (Phase == VoicePhase.Speaking && speaker != null && speaker.isPlaying)
            {
                speaker.GetOutputData(outputScratch, 0);
                var rms = ComputeRms(outputScratch, outputScratch.Length);
                CurrentAudioLevel = Mathf.Lerp(CurrentAudioLevel, Mathf.Clamp01(rms * 6.0f), Time.unscaledDeltaTime * 18f);
            }
            else
            {
                CurrentAudioLevel = Mathf.Lerp(CurrentAudioLevel, 0f, Time.unscaledDeltaTime * 10f);
            }
        }

        void PollKeyboard()
        {
            if (activeKeyboard == null) return;
            if (activeKeyboard.status == TouchScreenKeyboard.Status.Done)
            {
                var entered = (activeKeyboard.text ?? "").Trim();
                activeKeyboard = null;
                if (!string.IsNullOrEmpty(entered))
                    SubmitTranscribedPrompt(entered);
                else
                    SetPhase(Phase, "Hold/tap A or poke SPEAK (B to type)");
            }
            else if (activeKeyboard.status != TouchScreenKeyboard.Status.Visible)
            {
                activeKeyboard = null;
                if (Phase == VoicePhase.Idle)
                    SetPhase(VoicePhase.Idle, "Hold/tap A or poke SPEAK (B to type)");
            }
        }

        void UpdateListening()
        {
            if (micClip == null) return;
            var newSamples = DrainMicSamples();
            listenElapsed += Time.unscaledDeltaTime;

            if (newSamples > 0)
            {
                var tailCount = Math.Min(newSamples, readScratch.Length);
                var startIdx = capturedSamples.Count - tailCount;
                var sumSq = 0f;
                for (var i = 0; i < tailCount; i++)
                {
                    var s = capturedSamples[startIdx + i];
                    sumSq += s * s;
                }
                var rms = Mathf.Sqrt(sumSq / tailCount);
                if (rms > peakRms) peakRms = rms;
                CurrentAudioLevel = Mathf.Lerp(CurrentAudioLevel, Mathf.Clamp01(rms * 11f), Time.unscaledDeltaTime * 20f);

                var threshold = Mathf.Max(0.011f, noiseFloor * 2.4f);
                var dtChunk = (float)newSamples / recordingRate;
                if (rms > threshold)
                {
                    heardSpeech = true;
                    speechElapsed += dtChunk;
                    silenceElapsed = 0f;
                }
                else
                {
                    noiseFloor = Mathf.Lerp(noiseFloor, Mathf.Min(rms, 0.035f), 0.04f);
                    if (heardSpeech)
                        silenceElapsed += dtChunk;
                }
            }

            // Auto-commit cleanly when the speaker pauses — prevents "stuck recording 20s" on tap!
            var silenceLimit = AutoVadEnabled ? AutoVadSilenceCommitSeconds : PostSpeechAutoCommitSeconds;
            var userIsHoldingButton = talkDownTime >= 0f;
            if (!userIsHoldingButton && heardSpeech && speechElapsed >= MinSpeechSeconds && silenceElapsed >= silenceLimit)
            {
                CommitListening();
            }
            else if (listenElapsed >= MaxUtteranceSeconds)
            {
                if (heardSpeech)
                    CommitListening();
                else if (AutoVadEnabled)
                    StartListening();
                else
                {
                    StopMic();
                    capturedSamples.Clear();
                    SetPhase(VoicePhase.Idle, "No speech detected — tap SPEAK or B");
                }
            }
        }

        static int ChooseRecordingRate(string device)
        {
            Microphone.GetDeviceCaps(device, out var minFreq, out var maxFreq);
            if (minFreq == 0 && maxFreq == 0) return TargetSampleRate;
            if (TargetSampleRate >= minFreq && TargetSampleRate <= maxFreq) return TargetSampleRate;
            return Mathf.Clamp(48000, minFreq, maxFreq);
        }

        int DrainMicSamples()
        {
            if (micClip == null) return 0;
            var pos = Microphone.GetPosition(micDevice);
            if (pos < 0 || pos == micCursor) return 0;

            var total = micClip.samples;
            var delta = pos >= micCursor ? pos - micCursor : (total - micCursor) + pos;
            var added = 0;

            while (delta > 0)
            {
                var chunk = Math.Min(delta, readScratch.Length);
                var contiguous = Math.Min(chunk, total - micCursor);
                micClip.GetData(readScratch, micCursor);
                for (var i = 0; i < contiguous; i++)
                    capturedSamples.Add(readScratch[i]);
                micCursor = (micCursor + contiguous) % total;
                delta -= contiguous;
                added += contiguous;
            }
            return added;
        }

        void StopMic()
        {
            if (Microphone.IsRecording(micDevice))
                Microphone.End(micDevice);
            micClip = null;
        }

        IEnumerator TranscribeAndRouteRoutine(byte[] wav)
        {
            SetPhase(VoicePhase.Transcribing, "Transcribing on Mac...");
            string transcript = null;
            string err = null;
            yield return client.TranscribeWav(wav, (t, e) => { transcript = t; err = e; });

            if (!string.IsNullOrEmpty(err))
            {
                LastError = ShortError(err);
                SetPhase(VoicePhase.Idle, $"STT error: {LastError} (tap TYPE / B)");
                if (AutoVadEnabled) AutoVadEnabled = false;
                StateChanged?.Invoke();
                yield break;
            }

            if (string.IsNullOrWhiteSpace(transcript))
            {
                SetPhase(VoicePhase.Idle, "Didn't catch words — try again or tap TYPE");
                if (AutoVadEnabled) StartListening();
                yield break;
            }

            SubmitTranscribedPrompt(transcript.Trim());
        }

        public void SubmitTranscribedPrompt(string transcript)
        {
            if (client == null || string.IsNullOrWhiteSpace(transcript)) return;

            LastError = "";
            LastUserTranscript = transcript;
            activeStreamLogId = null;
            spokenCursor = 0;
            cancelSpeech = false;
            ttsQueue.Clear();

            var useTask = ScopeToFocusedTask && !string.IsNullOrEmpty(FocusedTaskId);
            activeTargetTaskId = useTask ? FocusedTaskId : "MANAGER";
            Debug.Log($"[AgentMasterVR] Voice: Sending prompt to {activeTargetTaskId}: '{transcript}'");
            SetPhase(VoicePhase.Thinking, useTask ? $"Asking {FocusedTaskId}..." : "Manager thinking...");

            if (useTask)
                client.SendTaskPrompt(FocusedTaskId, transcript, OnPromptSent);
            else
                client.SendManagerPrompt(transcript, FocusedTaskId, OpenTaskIds, OnPromptSent);
        }

        void OnPromptSent(bool ok, string err)
        {
            if (!ok)
            {
                LastError = ShortError(err);
                SetPhase(VoicePhase.Idle, $"Send failed: {LastError}");
                Debug.LogWarning($"[AgentMasterVR] Voice: Send failed: {err}");
            }
        }

        void OnTaskLog(string taskId, LogEntryData log)
        {
            if (log == null || log.Type != "agent_say") return;
            if (!string.Equals(taskId, activeTargetTaskId, StringComparison.OrdinalIgnoreCase)) return;
            if (Phase != VoicePhase.Thinking && Phase != VoicePhase.Speaking) return;

            if (activeStreamLogId != log.Id)
            {
                activeStreamLogId = log.Id;
                spokenCursor = 0;
            }

            if (VoiceReplyFilter.IsIgnoreReply(log.Text))
            {
                SetPhase(VoicePhase.Idle, "Ignored ambient noise");
                if (AutoVadEnabled) StartListening();
                return;
            }

            var spokenPreview = VoiceReplyFilter.ExtractSpokenText(log.Text);
            if (!string.IsNullOrEmpty(spokenPreview))
                LastAssistantReply = spokenPreview;

            var sentences = VoiceReplyFilter.PopSpeakableSentences(log.Text, ref spokenCursor, flushAll: false);
            EnqueueSentences(sentences);
        }

        void OnBoardChanged()
        {
            if (Phase != VoicePhase.Thinking && Phase != VoicePhase.Speaking) return;
            var task = client?.Reducer.GetTask(activeTargetTaskId);
            if (task == null || task.RunState == "running") return;

            var finalText = task.TurnLastMessage ?? task.LastMessage;
            if (string.IsNullOrWhiteSpace(finalText))
            {
                if (!ttsLoopRunning && ttsQueue.Count == 0)
                    FinishSpeakingTurn();
                return;
            }

            if (VoiceReplyFilter.IsIgnoreReply(finalText))
            {
                SetPhase(VoicePhase.Idle, "Listening ready");
                if (AutoVadEnabled) StartListening();
                return;
            }

            var spokenPreview = VoiceReplyFilter.ExtractSpokenText(finalText);
            if (!string.IsNullOrEmpty(spokenPreview))
                LastAssistantReply = spokenPreview;

            var remaining = VoiceReplyFilter.PopSpeakableSentences(finalText, ref spokenCursor, flushAll: true);
            EnqueueSentences(remaining);

            if (!ttsLoopRunning && ttsQueue.Count == 0 && Phase == VoicePhase.Thinking)
                FinishSpeakingTurn();
        }

        void EnqueueSentences(List<string> sentences)
        {
            if (sentences == null || sentences.Count == 0) return;
            foreach (var s in sentences)
            {
                if (!string.IsNullOrWhiteSpace(s))
                    ttsQueue.Enqueue(s);
            }
            if (!ttsLoopRunning && ttsQueue.Count > 0)
                StartCoroutine(PlayTtsQueueRoutine());
        }

        IEnumerator PlayTtsQueueRoutine()
        {
            ttsLoopRunning = true;
            SetPhase(VoicePhase.Speaking, "Speaking...");

            while (ttsQueue.Count > 0 && !cancelSpeech)
            {
                var sentence = ttsQueue.Dequeue();
                if (client != null && client.IsDemoMode)
                {
                    StatusCaption = sentence;
                    StateChanged?.Invoke();
                    var hold = Mathf.Clamp(sentence.Length * 0.04f, 1.0f, 3.0f);
                    var elapsed = 0f;
                    while (elapsed < hold && !cancelSpeech)
                    {
                        elapsed += Time.unscaledDeltaTime;
                        CurrentAudioLevel = 0.38f + 0.34f * Mathf.Abs(Mathf.Sin(elapsed * 9f));
                        yield return null;
                    }
                    continue;
                }

                byte[] wav = null;
                string err = null;
                yield return client.SynthesizeSpeech(sentence, (bytes, e) => { wav = bytes; err = e; });
                if (cancelSpeech) break;

                if (wav != null && WavCodec.TryDecodeWav(wav, out var samples, out var channels, out var sr))
                {
                    var frameCount = samples.Length / channels;
                    var clip = AudioClip.Create("tts", frameCount, channels, sr, false);
                    clip.SetData(samples, 0);
                    speaker.clip = clip;
                    speaker.Play();
                    while (speaker.isPlaying && !cancelSpeech)
                        yield return null;
                    Destroy(clip);
                }
                else if (!string.IsNullOrEmpty(err))
                {
                    Debug.LogWarning($"[AgentMasterVR] TTS skipped sentence: {err}");
                }
            }

            ttsLoopRunning = false;
            if (!cancelSpeech)
                FinishSpeakingTurn();
        }

        void FinishSpeakingTurn()
        {
            SetPhase(VoicePhase.Idle, "Hold/tap A or poke SPEAK (B to type)");
            if (AutoVadEnabled)
                StartListening();
        }

        void SetPhase(VoicePhase next, string caption)
        {
            Phase = next;
            StatusCaption = caption;
            StateChanged?.Invoke();
        }

        static string ShortError(string err)
        {
            if (string.IsNullOrWhiteSpace(err)) return "Unknown error";
            var clean = err.Replace("\r", " ").Replace("\n", " ").Trim();
            return clean.Length > 52 ? clean.Substring(0, 49) + "..." : clean;
        }

        static float ComputeRms(float[] buf, int count)
        {
            if (count <= 0) return 0f;
            var sum = 0f;
            for (var i = 0; i < count; i++)
                sum += buf[i] * buf[i];
            return Mathf.Sqrt(sum / count);
        }
    }
}
