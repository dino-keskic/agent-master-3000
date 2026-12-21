using AgentMasterVR.Core;
using NUnit.Framework;

namespace AgentMasterVR.Tests
{
    public class MermaidGraphParserTests
    {
        [Test]
        public void ExtractsFencedMermaidGraphFromMarkdown()
        {
            var md = "Architecture overview:\n\n```mermaid\ngraph LR\n  OC[OpenCode ACP] -->|JSON-RPC| SV(Board Server)\n  SV --> VR[Quest 3]\n```\nDone.";

            Assert.That(MermaidGraphParser.TryExtractFromMarkdown(md, "m1", "Arch", "TASK-4", out var visual), Is.True);
            Assert.That(visual.Kind, Is.EqualTo("graph"));
            Assert.That(visual.Nodes.Count, Is.EqualTo(3));
            Assert.That(visual.Edges.Count, Is.EqualTo(2));
            Assert.That(visual.Edges[0].Label, Is.EqualTo("JSON-RPC"));
            Assert.That(visual.Nodes[0].Label, Is.EqualTo("OpenCode ACP"));
        }

        [Test]
        public void ReturnsFalseWhenNoMermaidFencePresent()
        {
            Assert.That(MermaidGraphParser.TryExtractFromMarkdown("Plain reply.", "m2", "T", "TASK-1", out _), Is.False);
        }
    }
}
