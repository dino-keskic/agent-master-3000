using System;
using System.Collections.Generic;
using System.IO;
using UnityEngine;

namespace AgentMasterVR.Net
{
    /// <summary>
    /// Persistent endpoint settings (`url`, `token`, `preferDemo`) stored in
    /// `Application.persistentDataPath/board_config.json` and `PlayerPrefs`.
    /// `Tools/deploy.sh` can push `board_config.json` directly over ADB.
    /// </summary>
    [Serializable]
    public sealed class BoardConnectionConfig
    {
        const string PrefUrlKey = "AgentMasterVR.BoardUrl";
        const string PrefTokenKey = "AgentMasterVR.BoardToken";
        const string PrefDemoKey = "AgentMasterVR.PreferDemo";
        const string FileName = "board_config.json";

        public string Url = "http://127.0.0.1:3001";
        public string Token = "";
        public bool PreferDemo;

        public string WebSocketUrl
        {
            get
            {
                var baseUrl = NormalizeHttpUrl(Url);
                if (baseUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
                    return "wss://" + baseUrl.Substring("https://".Length) + "/ws";
                if (baseUrl.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
                    return "ws://" + baseUrl.Substring("http://".Length) + "/ws";
                return "ws://" + baseUrl + "/ws";
            }
        }

        public string HttpBaseUrl => NormalizeHttpUrl(Url);

        public static BoardConnectionConfig Load()
        {
            var cfg = new BoardConnectionConfig
            {
                Url = PlayerPrefs.GetString(PrefUrlKey, "http://127.0.0.1:3001"),
                Token = PlayerPrefs.GetString(PrefTokenKey, ""),
                PreferDemo = PlayerPrefs.GetInt(PrefDemoKey, 0) == 1
            };

            try
            {
                var filePath = Path.Combine(Application.persistentDataPath, FileName);
                if (File.Exists(filePath))
                {
                    var raw = File.ReadAllText(filePath);
                    var dict = Core.MiniJson.DeserializeObject(raw);
                    if (dict != null)
                    {
                        var url = Core.JsonExtensions.GetOptionalString(dict, "url");
                        if (!string.IsNullOrEmpty(url)) cfg.Url = NormalizeHttpUrl(url);
                        if (dict.ContainsKey("token")) cfg.Token = Core.JsonExtensions.GetString(dict, "token", "");
                        if (dict.ContainsKey("preferDemo")) cfg.PreferDemo = Core.JsonExtensions.GetBool(dict, "preferDemo");
                    }
                }
            }
            catch (Exception ex)
            {
                Debug.LogWarning($"[AgentMasterVR] Could not read {FileName}: {ex.Message}");
            }

            cfg.Url = NormalizeHttpUrl(cfg.Url);
            return cfg;
        }

        public void Save()
        {
            Url = NormalizeHttpUrl(Url);
            PlayerPrefs.SetString(PrefUrlKey, Url);
            PlayerPrefs.SetString(PrefTokenKey, Token ?? "");
            PlayerPrefs.SetInt(PrefDemoKey, PreferDemo ? 1 : 0);
            PlayerPrefs.Save();

            try
            {
                Directory.CreateDirectory(Application.persistentDataPath);
                var payload = new Dictionary<string, object>
                {
                    ["url"] = Url,
                    ["token"] = Token ?? "",
                    ["preferDemo"] = PreferDemo
                };
                File.WriteAllText(Path.Combine(Application.persistentDataPath, FileName), Core.MiniJson.Serialize(payload));
            }
            catch (Exception ex)
            {
                Debug.LogWarning($"[AgentMasterVR] Could not save {FileName}: {ex.Message}");
            }
        }

        public static string NormalizeHttpUrl(string raw)
        {
            var clean = (raw ?? "").Trim().TrimEnd('/');
            if (string.IsNullOrEmpty(clean))
                return "http://127.0.0.1:3001";
            if (!clean.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
                !clean.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            {
                clean = "http://" + clean;
            }
            return clean;
        }
    }
}
