using System;
using System.IO;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEngine;

namespace AgentMasterVR.EditorTools
{
    /// <summary>
    /// Headless Quest 3 APK builder (`Build/AgentMasterVR.apk`).
    /// </summary>
    public static class BuildTools
    {
        public const string ApkPath = "Build/AgentMasterVR.apk";

        [MenuItem("Agent Master VR/Build APK")]
        public static void Build()
        {
            ProjectSetup.EnsureAndroidManifestPermissions();
            Directory.CreateDirectory(Path.GetDirectoryName(ApkPath));

            var development = Environment.GetEnvironmentVariable("AGENT_MASTER_VR_DEV") == "1";
            var report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
            {
                scenes = new[] { ProjectSetup.ScenePath },
                locationPathName = ApkPath,
                target = BuildTarget.Android,
                targetGroup = BuildTargetGroup.Android,
                options = development
                    ? BuildOptions.Development | BuildOptions.ConnectWithProfiler
                    : BuildOptions.None
            });

            var summary = report.summary;
            Debug.Log($"[AgentMasterVR] Build {summary.result}: {summary.outputPath} " +
                      $"({summary.totalSize / (1024 * 1024)} MB, {summary.totalErrors} errors)");

            if (summary.result != BuildResult.Succeeded && Application.isBatchMode)
                EditorApplication.Exit(1);
        }
    }
}
