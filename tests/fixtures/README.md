# Test fixtures

`sprint-start-landmarks.json` holds MediaPipe pose landmarks (joint coordinates only, no images) tracked from
"A Man Running in the Soccer Field" by RDNE Stock project on Pexels
(https://www.pexels.com/video/a-man-running-in-the-soccer-field-7187058/), 8.3–11.6 s at 24 fps.
It drives the real-footage regression test. The video itself is not included in this repository.

`squat-model-side-landmarks.json` and `squat-model-front-landmarks.json` hold landmarks tracked from computer-made videos
of Kinesis's own 3D body squatting. No person is involved. They check that someone moving on one spot isn't tilted and
keeps their feet on the floor.
