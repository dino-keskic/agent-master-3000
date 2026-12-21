using System;
using System.Collections.Generic;
using AgentMasterVR.Core;
using AgentMasterVR.Net;
using AgentMasterVR.Spatial;
using UnityEngine;

namespace AgentMasterVR.Visuals
{
    /// <summary>
    /// Coordinates live 3D visual holograms (`graph`, `code`, `chart`, `checklist`,
    /// `card`) around the user's upper-center field of view. Updates existing
    /// visuals in place when an agent pushes the same id.
    /// </summary>
    public sealed class VisualStageManager : MonoBehaviour
    {
        BoardClient client;
        readonly Dictionary<string, VisualHologram> active = new(StringComparer.Ordinal);
        readonly List<string> order = new();

        Vector3 anchorOrigin = new(0f, 1.35f, 0f);
        Quaternion anchorYaw = Quaternion.identity;
        bool hasAnchor;

        public void Bind(BoardClient boardClient)
        {
            if (client != null)
            {
                client.VisualReceived -= ShowVisual;
                client.VisualDismissed -= OnVisualDismissed;
                client.VisualsCleared -= ClearAll;
            }
            client = boardClient;
            if (client != null)
            {
                client.VisualReceived += ShowVisual;
                client.VisualDismissed += OnVisualDismissed;
                client.VisualsCleared += ClearAll;
            }
        }

        void OnDestroy()
        {
            if (client != null)
            {
                client.VisualReceived -= ShowVisual;
                client.VisualDismissed -= OnVisualDismissed;
                client.VisualsCleared -= ClearAll;
            }
        }

        public void SetAnchor(Vector3 eyeOrigin, Quaternion yaw)
        {
            anchorOrigin = eyeOrigin;
            anchorYaw = yaw;
            hasAnchor = true;
            RepositionAll();
        }

        public void ShowVisual(VrVisualData data)
        {
            if (data == null || string.IsNullOrEmpty(data.Id)) return;

            if (active.TryGetValue(data.Id, out var existing))
            {
                existing.Render(data);
                return;
            }

            var frame = SpatialPrimitives.CreateGrabbableWindow($"Visual_{data.Id}", 0.66f, 0.44f);
            var holo = frame.AddComponent<VisualHologram>();
            holo.Init(data, id => client?.DismissVisual(id));

            active[data.Id] = holo;
            order.Add(data.Id);
            PositionHologram(holo, data.Slot, order.Count - 1);
        }

        void OnVisualDismissed(string visualId)
        {
            if (string.IsNullOrEmpty(visualId)) return;
            if (active.TryGetValue(visualId, out var holo))
            {
                active.Remove(visualId);
                order.Remove(visualId);
                if (holo != null) Destroy(holo.gameObject);
            }
        }

        public void ClearAll()
        {
            foreach (var kv in active)
            {
                if (kv.Value != null) Destroy(kv.Value.gameObject);
            }
            active.Clear();
            order.Clear();
        }

        void RepositionAll()
        {
            for (var i = 0; i < order.Count; i++)
            {
                if (active.TryGetValue(order[i], out var holo) && holo != null)
                    PositionHologram(holo, holo.CurrentSlot, i);
            }
        }

        void PositionHologram(VisualHologram holo, string slot, int index)
        {
            if (!hasAnchor)
            {
                anchorOrigin = new Vector3(0f, 1.35f, 0f);
                anchorYaw = Quaternion.identity;
            }

            var offsetAngle = slot switch
            {
                "left" => -30f,
                "right" => 30f,
                "float" => 0f,
                _ => ((index % 3) - 1) * 30f
            };
            if (index == 0 && (string.IsNullOrEmpty(slot) || slot == "center"))
                offsetAngle = 0f;

            var heightOffset = slot == "float" ? 0.68f : 0.45f + (index / 3) * 0.36f;
            var dist = slot == "float" ? 1.28f : 1.32f;

            var rot = anchorYaw * Quaternion.Euler(0f, offsetAngle, 0f);
            var pos = anchorOrigin + rot * new Vector3(0f, heightOffset, dist);
            holo.transform.SetPositionAndRotation(pos, rot);
        }
    }
}
