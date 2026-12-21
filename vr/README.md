# Agent Master VR (Meta Quest 3)

A mixed-reality / VR spatial workspace for **Agent Master 3000**, built in Unity `6000.5.7f1` (URP + OpenXR + Meta XR Core & Interaction SDK 207.0.1).

Talk directly to the **Voice Manager** or individual **OpenCode** task agents while watching live board status, approving permissions, reviewing diffs, and inspecting interactive 3D architecture graphs, code/diff slabs, 3D bar charts, checklists, and summary cards spawned in front of you while you work.

## What Is Inside

- **3D Voice Companion Orb (`AgentOrbConsole`)**: Gyroscopic holographic orb with a 16-bar live audio spectrum ring pulsing with your mic and Kokoro/macOS speech playback. Supports **Push-to-Talk** (button or Right Controller `A`) and **Auto-VAD Hands-Free** mode.
- **Grabbable Spatial Board (`SpatialBoardPanel`)**: Priority-sorted task cards (`awaiting_input` and `error` first, then `running`, then `idle`). Poke or ray-click any card to focus it.
- **Task Inspector (`TaskInspectorPanel`)**: Live transcript stream, color-coded git diff viewer, interactive **Allow / Always Allow / Deny** permission & question resolution, **Manager vs. This Task** voice routing toggle, and one-tap **3D Visualize** for Mermaid diagrams and diffs.
- **Interactive 3D Visual Stage (`VisualStageManager`)**: Receives live `present_visual` / `dismiss_visual` updates over WebSocket (`/ws`) from OpenCode agents and the Voice Manager:
  - `graph`: Interactive 3D node-link architecture hologram with directional pulse beads; tap any node to inspect details and highlight connections.
  - `code`: High-contrast spatial diff/code slab with scroll controls.
  - `chart`: Animated 3D prism bar chart.
  - `checklist`: Spatial progress tracker with live completion bar.
  - `card`: Briefing card with KPI metric tiles and highlights.
- **Passthrough & Studio Mode**: Toggle between Quest 3 color passthrough (`ROOM`) and a sleek dark spatial studio (`VR`).
- **Offline / Simulator Demo Mode**: Automatically falls back to a rich interactive demo workspace if no Mac server is reachable (or switch anytime via the `LIVE / DEMO` toggle).

## Toolchain

| Tool | Path |
| --- | --- |
| Unity | `/Volumes/MagicStuff/unity/6000.5.7f1/Unity.app/Contents/MacOS/Unity` |
| ADB | `/Volumes/MagicStuff/unity/6000.5.7f1/PlaybackEngines/AndroidPlayer/SDK/platform-tools/adb` |
| Meta XR Simulator | `/Applications/MetaXRSimulator.app/Contents/Resources/MetaXRSimulator/meta_openxr_simulator.json` |

## Build & Test

From `/Volumes/MagicStuff/projects/acp-board/vr`:

```bash
./Tools/build.sh setup   # Configure Android, URP, OpenXR, Meta XR, TMP, and shaders
./Tools/build.sh scene   # Generate GrabbableStage.prefab and Main.unity
./Tools/build.sh test    # Run EditMode unit tests
./Tools/build.sh sim     # Run scripted Meta XR Simulator pass & capture screenshots to Logs/Sim/
./Tools/build.sh apk     # Build Build/AgentMasterVR.apk (ARM64 IL2CPP)
```

Or run the full pipeline at once:

```bash
./Tools/build.sh all
```

## Deploy to Meta Quest 3

### Option 1: USB Tethering (Zero-Config `adb reverse`)

Connect your Quest 3 via USB with Developer Mode enabled, then run:

```bash
./Tools/deploy.sh --port 3001
```

This installs `Build/AgentMasterVR.apk`, grants `RECORD_AUDIO`, binds `adb reverse tcp:3001 tcp:3001`, writes `board_config.json` pointing at `http://127.0.0.1:3001`, and launches the app.

### Option 2: Wireless over Wi-Fi / Tailscale Remote Access

Enable **Remote Access** in Agent Master 3000 on your Mac to get your LAN/Tailscale URL and token, then push the endpoint config to the headset:

```bash
./Tools/deploy.sh --url http://192.168.1.50:3002 --token YOUR_BOARD_TOKEN
```

## Controls (Hands & Controllers)

| Action | Input |
| --- | --- |
| Interact with cards, buttons & 3D graph nodes | Pinch/Ray from a distance or directly Poke with index finger |
| Move / resize any panel or 3D hologram | Palm grab (hand) or Grip trigger (controller); two-hand grab to scale |
| Talk to Voice Manager / focused task | Tap **TALK**, hold/press Right Controller **A**, or enable **VAD** |
| Recenter cockpit in front of you | Tap **RECENTER** or press Left Controller **Y** / **Menu** |
| Toggle Passthrough / Dark Studio | Tap **ROOM / VR** |
