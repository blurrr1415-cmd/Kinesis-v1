# What changed

## 1.1.0

- **New: `kinesis-pose`**, the movement engine as a library for other apps, under the MIT licence. See [lib](lib/README.md).
- Knee, hip and ankle bend are left blank in videos filmed from the front or back, where they read far too low ([#1](https://github.com/blurrr1415-cmd/Kinesis-v1/issues/1)).
- The figure's feet stay on the floor in front-on videos, and a landing is no longer invented ([#2](https://github.com/blurrr1415-cmd/Kinesis-v1/issues/2)).
- Balance point height is left blank from the front, where it reads too high.
- Browsers without 3D graphics show a message and keep the numbers, instead of an empty page.

## 1.0.0

- First public version.
