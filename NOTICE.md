# Third-party notices

Kinesis is licensed under the GNU AGPL v3.0 or later (see `LICENSE`). The `kinesis-pose` library in `lib/`, and the
source files it is built from, are also available under the MIT licence (see `lib/LICENSE`). It uses or ships the
following third-party work, each under its own licence.

| Component | Where | Licence |
|---|---|---|
| [three.js](https://github.com/mrdoob/three.js) 0.170.0 | npm dependency, bundled | MIT |
| [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) 0.10.14 | npm dependency; wasm runtime copied to `public/mediapipe` by `npm run setup:tracking` | Apache-2.0 |
| MediaPipe Pose Landmarker model (full) | downloaded to `public/models/*.task` by `npm run setup:tracking`, not in the repository | Apache-2.0 (Google model card) |
| [Vite](https://github.com/vitejs/vite) | development only | MIT |
| Human base mesh from [Blender Studio](https://studio.blender.org/) | rigged and exported to `public/models/athlete.glb` | CC0 1.0 |
| [CMU Graphics Lab Motion Capture Database](http://mocap.cs.cmu.edu/), BVH conversion by B. Hahne via [sfd158/cmu-mocap](https://github.com/sfd158/cmu-mocap) | `assets/mocap/*.bvh`, converted to `public/mocap/*.json` | Free for research and commercial use; please credit “mocap.cs.cmu.edu”, created with funding from NSF EIA-0196217 |
| Pose landmarks tracked from a Pexels video by RDNE Stock project | `tests/fixtures/sprint-start-landmarks.json` (coordinates only, no images) | Derived from footage under the Pexels License |

Body-segment proportions and masses follow Winter and Dempster; they are cited in the code where they are used.
