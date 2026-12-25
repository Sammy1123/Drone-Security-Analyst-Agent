# Architecture

```mermaid
flowchart LR
  T[Telemetry] --> L
  V[Video frame] --> P[Perceive<br>caption to objects]
  P --> L[Locate<br>pixel + pose to ground]
  L --> M[Remember<br>entities, visits, coverage]
  M --> J[Judge<br>rules + context]
  J --> A[Alert + recommendation]
  M --> D[(SQLite index)]
  J --> D
  M --> S[Steer<br>next place to look]
  S -. next target .-> T
  D --> Q[Answer questions<br>planner or language model]
```

| Stage | File | Notes |
|---|---|---|
| Simulate | `src/sim.js` | Drone, actors, noisy captions. Ground truth is kept away from the agent. |
| Perceive | `src/perceive.js` | Caption text to objects, attributes and behaviour. |
| Locate | `src/geo.js` | Projects pixels to the ground from position, altitude, heading and gimbal pitch. |
| Remember | `src/memory.js` | Identity, visits, dwell time, and when each 10 m cell was last seen. |
| Judge | `src/rules.js`, `src/agent.js` | Rules as data. Lesser repeats fold into the open alert. |
| Index | `src/store.js` | Frames, detections, entities, events, alerts, coverage, full-text captions. |
| Answer | `src/qa.js`, `src/llm.js` | Offline planner, plus a model that queries the index through two tools. |
| Model proxy | `api/agent.js` | Holds the key. Prompts and tools are fixed on the server. |

The agent core is plain ES modules with no browser or Node dependency, so tests, evaluation and dashboard run the same code.
