using System;
using System.Collections.Generic;
using AgentMasterVR.Core;
using AgentMasterVR.Spatial;
using Oculus.Interaction;
using Oculus.Interaction.Surfaces;
using TMPro;
using UnityEngine;

namespace AgentMasterVR.Visuals
{
    /// <summary>
    /// Interactive 3D node-link architecture hologram inside a floating spatial volume:
    /// layered 3D topology, Fresnel `HoloOrb` nodes with selection halo ring, glowing
    /// edge beams with flow pulse sparks, and a frosted glass inspection pill.
    /// </summary>
    public sealed class GraphVisual3D : MonoBehaviour
    {
        static readonly int BaseColorId = Shader.PropertyToID("_BaseColor");
        static readonly int SecondaryColorId = Shader.PropertyToID("_SecondaryColor");
        static readonly int IntensityId = Shader.PropertyToID("_Intensity");

        sealed class NodeInstance
        {
            public VrGraphNodeData Data;
            public Transform Root;
            public Renderer SphereRenderer;
            public Transform SelectionHalo;
            public TextMeshPro Label;
            public Vector3 BaseLocalPos;
            public float PhaseOffset;
        }

        sealed class EdgeInstance
        {
            public string From;
            public string To;
            public Renderer CylinderRenderer;
            public Transform PulseBead;
            public Vector3 Start;
            public Vector3 End;
            public float Speed;
            public float Phase;
        }

        readonly Dictionary<string, NodeInstance> nodes = new(StringComparer.Ordinal);
        readonly List<EdgeInstance> edges = new();
        PillHandle detailPill;
        Transform mainCamera;
        string selectedNodeId;

        public void Render(VrVisualData data)
        {
            var cam = Camera.main;
            mainCamera = cam != null ? cam.transform : null;

            detailPill = SpatialPrimitives.CreatePillBadge("NodeDetailPill", transform,
                new Vector3(0f, -0.174f, -0.005f), new Vector2(0.54f, 0.032f),
                "Tap or point at any 3D node to inspect its connections",
                SpatialPrimitives.GlassWellTop, SpatialPrimitives.GlassBorderStrong, SpatialPrimitives.AccentCyan, 0.095f, sortingOrder: 4);

            if (data.Nodes == null || data.Nodes.Count == 0) return;

            var positions = ComputeLayeredPositions(data.Nodes, data.Edges);
            for (var i = 0; i < data.Nodes.Count; i++)
            {
                var nodeData = data.Nodes[i];
                var pos = positions[nodeData.Id];
                var nodeGo = new GameObject($"Node_{nodeData.Id}");
                nodeGo.SetActive(false);
                nodeGo.transform.SetParent(transform, false);
                nodeGo.transform.localPosition = pos;

                var color = SpatialPrimitives.StatusColor(nodeData.Status);
                var sphere = SpatialPrimitives.CreateSphere("Sphere", nodeGo.transform, SpatialPrimitives.OrbMaterial,
                    Vector3.zero, Vector3.one * 0.036f, color);
                var sphereRend = sphere.GetComponent<Renderer>();
                SetNodeOrbStyle(sphereRend, color, SpatialPrimitives.AccentViolet, 1.3f);

                var halo = SpatialPrimitives.CreateTorusRing("SelectHalo", nodeGo.transform, SpatialPrimitives.GlowMaterial,
                    Vector3.zero, 0.056f, SpatialPrimitives.AccentAmber);
                halo.localRotation = Quaternion.Euler(24f, 0f, 12f);
                halo.gameObject.SetActive(false);

                var label = SpatialPrimitives.CreateText("Label", nodeGo.transform,
                    new Vector3(0f, 0.034f, -0.005f), new Vector2(0.24f, 0.028f),
                    0.092f, SpatialPrimitives.TextPrimary, TextAlignmentOptions.Center, false, sortingOrder: 12);
                SpatialPrimitives.SetText(label, $"<b>{nodeData.Label}</b>");

                var collider = nodeGo.AddComponent<SphereCollider>();
                collider.radius = 0.034f;
                var colSurface = nodeGo.AddComponent<ColliderSurface>();
                colSurface.InjectAllColliderSurface(collider);

                var ray = nodeGo.AddComponent<RayInteractable>();
                ray.InjectAllRayInteractable(colSurface);

                var pokeGo = new GameObject("PokeTarget");
                pokeGo.SetActive(false);
                pokeGo.transform.SetParent(nodeGo.transform, false);
                var plane = pokeGo.AddComponent<PlaneSurface>();
                plane.InjectAllPlaneSurface(PlaneSurface.NormalFacing.Backward, false);
                var clipper = pokeGo.AddComponent<BoundsClipper>();
                clipper.Size = new Vector3(0.068f, 0.068f, 0.068f);
                var clipped = pokeGo.AddComponent<ClippedPlaneSurface>();
                clipped.InjectAllClippedPlaneSurface(plane, new IBoundsClipper[] { clipper });
                var poke = pokeGo.AddComponent<PokeInteractable>();
                poke.InjectAllPokeInteractable(clipped);
                pokeGo.SetActive(true);

                var capturedId = nodeData.Id;
                ray.WhenPointerEventRaised += e => { if (e.Type == PointerEventType.Select) SelectNode(capturedId); };
                poke.WhenPointerEventRaised += e => { if (e.Type == PointerEventType.Select) SelectNode(capturedId); };

                nodeGo.SetActive(true);
                nodes[nodeData.Id] = new NodeInstance
                {
                    Data = nodeData,
                    Root = nodeGo.transform,
                    SphereRenderer = sphereRend,
                    SelectionHalo = halo,
                    Label = label,
                    BaseLocalPos = pos,
                    PhaseOffset = i * 0.9f
                };
            }

            if (data.Edges != null)
            {
                for (var i = 0; i < data.Edges.Count; i++)
                {
                    var e = data.Edges[i];
                    if (!nodes.TryGetValue(e.From, out var fromNode) || !nodes.TryGetValue(e.To, out var toNode))
                        continue;

                    var a = fromNode.BaseLocalPos;
                    var b = toNode.BaseLocalPos;
                    var dir = b - a;
                    var len = dir.magnitude;
                    if (len < 0.001f) continue;

                    var mid = (a + b) * 0.5f;
                    var cyl = SpatialPrimitives.CreateCylinder($"Edge_{e.From}_{e.To}", transform, SpatialPrimitives.GlowMaterial,
                        mid, new Vector3(0.0038f, len * 0.5f, 0.0038f), new Color(0.22f, 0.62f, 0.86f, 0.85f));
                    cyl.localRotation = Quaternion.FromToRotation(Vector3.up, dir.normalized);

                    var bead = SpatialPrimitives.CreateSphere($"Pulse_{i}", transform, SpatialPrimitives.GlowMaterial,
                        a, Vector3.one * 0.010f, SpatialPrimitives.AccentTeal);

                    if (!string.IsNullOrEmpty(e.Label))
                    {
                        var eLabel = SpatialPrimitives.CreateText($"EdgeLbl_{i}", transform,
                            mid + new Vector3(0f, 0.015f, -0.005f), new Vector2(0.14f, 0.02f),
                            0.078f, SpatialPrimitives.TextMuted, TextAlignmentOptions.Center, false, sortingOrder: 11);
                        SpatialPrimitives.SetText(eLabel, e.Label);
                    }

                    edges.Add(new EdgeInstance
                    {
                        From = e.From,
                        To = e.To,
                        CylinderRenderer = cyl.GetComponent<Renderer>(),
                        PulseBead = bead,
                        Start = a,
                        End = b,
                        Speed = 0.55f + (i % 3) * 0.12f,
                        Phase = (i * 0.23f) % 1f
                    });
                }
            }
        }

        void SelectNode(string id)
        {
            selectedNodeId = id;
            if (!nodes.TryGetValue(id, out var node)) return;

            var detail = !string.IsNullOrEmpty(node.Data.Detail) ? node.Data.Detail : $"Status: {node.Data.Status}";
            SpatialPrimitives.SetPillStyle(detailPill, $"{node.Data.Label} — {detail}",
                new Color(0.18f, 0.14f, 0.06f, 0.92f), SpatialPrimitives.AccentAmber, SpatialPrimitives.AccentAmber);

            foreach (var kv in nodes)
            {
                var c = SpatialPrimitives.StatusColor(kv.Value.Data.Status);
                var isSelected = kv.Key == id;
                SetNodeOrbStyle(kv.Value.SphereRenderer,
                    isSelected ? SpatialPrimitives.AccentAmber : c,
                    SpatialPrimitives.AccentViolet,
                    isSelected ? 1.85f : 1.25f);
                if (kv.Value.SelectionHalo != null)
                    kv.Value.SelectionHalo.gameObject.SetActive(isSelected);
            }

            foreach (var e in edges)
            {
                var connected = e.From == id || e.To == id;
                SpatialPrimitives.SetRendererColor(e.CylinderRenderer,
                    connected ? SpatialPrimitives.AccentAmber : new Color(0.20f, 0.56f, 0.78f, 0.85f));
            }
        }

        void Update()
        {
            var t = Time.unscaledTime;
            foreach (var kv in nodes)
            {
                var n = kv.Value;
                var bob = Mathf.Sin(t * 1.4f + n.PhaseOffset) * 0.004f;
                n.Root.localPosition = n.BaseLocalPos + new Vector3(0f, bob, 0f);
                var targetScale = kv.Key == selectedNodeId ? 1.24f : 1f;
                n.Root.localScale = Vector3.Lerp(n.Root.localScale, Vector3.one * targetScale, Time.unscaledDeltaTime * 8f);
                if (n.SelectionHalo != null && n.SelectionHalo.gameObject.activeSelf)
                    n.SelectionHalo.Rotate(0f, Time.unscaledDeltaTime * 90f, 0f, Space.Self);
                if (mainCamera != null && n.Label != null)
                    n.Label.transform.rotation = Quaternion.LookRotation(n.Label.transform.position - mainCamera.position);
            }

            foreach (var e in edges)
            {
                e.Phase = (e.Phase + Time.unscaledDeltaTime * e.Speed) % 1f;
                e.PulseBead.localPosition = Vector3.Lerp(e.Start, e.End, e.Phase);
            }
        }

        static void SetNodeOrbStyle(Renderer renderer, Color primary, Color secondary, float intensity)
        {
            if (renderer == null) return;
            var block = new MaterialPropertyBlock();
            renderer.GetPropertyBlock(block);
            block.SetColor(BaseColorId, primary);
            block.SetColor(SecondaryColorId, secondary);
            block.SetFloat(IntensityId, intensity);
            renderer.SetPropertyBlock(block);
        }

        static Dictionary<string, Vector3> ComputeLayeredPositions(List<VrGraphNodeData> nodeList, List<VrGraphEdgeData> edgeList)
        {
            var layer = new Dictionary<string, int>(StringComparer.Ordinal);
            var inDegree = new Dictionary<string, int>(StringComparer.Ordinal);
            var adj = new Dictionary<string, List<string>>(StringComparer.Ordinal);
            foreach (var n in nodeList)
            {
                inDegree[n.Id] = 0;
                adj[n.Id] = new List<string>();
            }
            if (edgeList != null)
            {
                foreach (var e in edgeList)
                {
                    if (!adj.ContainsKey(e.From) || !adj.ContainsKey(e.To) || e.From == e.To) continue;
                    adj[e.From].Add(e.To);
                    inDegree[e.To]++;
                }
            }

            var queue = new Queue<string>();
            foreach (var n in nodeList)
            {
                if (inDegree[n.Id] == 0)
                {
                    layer[n.Id] = 0;
                    queue.Enqueue(n.Id);
                }
            }
            if (queue.Count == 0 && nodeList.Count > 0)
            {
                layer[nodeList[0].Id] = 0;
                queue.Enqueue(nodeList[0].Id);
            }
            while (queue.Count > 0)
            {
                var cur = queue.Dequeue();
                var nextLayer = layer[cur] + 1;
                foreach (var next in adj[cur])
                {
                    if (!layer.ContainsKey(next))
                    {
                        layer[next] = nextLayer;
                        queue.Enqueue(next);
                    }
                }
            }
            foreach (var n in nodeList)
            {
                if (!layer.ContainsKey(n.Id))
                    layer[n.Id] = 0;
            }

            var buckets = new Dictionary<int, List<VrGraphNodeData>>();
            var maxLayer = 0;
            foreach (var n in nodeList)
            {
                var l = layer[n.Id];
                if (l > maxLayer) maxLayer = l;
                if (!buckets.TryGetValue(l, out var list))
                {
                    list = new List<VrGraphNodeData>();
                    buckets[l] = list;
                }
                list.Add(n);
            }

            var positions = new Dictionary<string, Vector3>(StringComparer.Ordinal);
            foreach (var kv in buckets)
            {
                var l = kv.Key;
                var list = kv.Value;
                var x = maxLayer == 0 ? 0f : Mathf.Lerp(-0.26f, 0.26f, l / (float)maxLayer);
                for (var i = 0; i < list.Count; i++)
                {
                    var y = list.Count == 1 ? 0.02f : Mathf.Lerp(0.10f, -0.07f, i / (float)(list.Count - 1));
                    var z = ((l + i) % 2 == 0 ? -0.025f : 0.025f);
                    positions[list[i].Id] = new Vector3(x, y, z);
                }
            }
            return positions;
        }
    }
}
