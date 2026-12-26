// Tracking post-processing settings. TUNED values were fitted on ground-truth motion capture seen through a
// virtual camera; `npm run accuracy` measures them.
export const DEFAULTS = {
  smoothSec: 0.037,          // zero-lag Gaussian smoothing of joint paths (s)
  mppSmoothSec: 0.1,         // smoothing of the image scale (metres per pixel) (s)
  depthSmoothSec: 0.1,       // extra smoothing of the model's depth (z), which jitters far more than image position (s)
  swapRatio: 0.6,            // swap left/right when the swapped match costs < ratio × the unswapped one
  headingSmoothSec: 0.1,     // smoothing of the face/feet heading (s)
  headingAgreeDeg: 60,       // hip/shoulder line kept when it agrees with the heading within this angle
  lockMinTravel: 1.5,        // foot-lock used only when it finds at least this much travel (m)
  lockRatio: 1.3,            // …and this many times the image-based travel
  groundHalfSec: 0.4,        // rolling ground envelope half-window (s)
  groundSmoothSec: 0.12,     // smoothing of the ground level (s)
  levelMinTravel: 1.5,       // the floor's slope is estimated only when the athlete travels at least this far (m)
  groundStillSpeed: 1.5,     // a foot slower than this counts as ground evidence (m/s)
  plantMaxSpeed: 0.25,       // a foot slower than this in the picture is planted (m/s)
  plantMinSec: 0.2,          // …when it stays that slow for at least this long (s)
  plantHeightTol: 0.1,       // …and is within this height of the lower foot (m)
  plantSmoothSec: 0.05,      // smoothing of the floor correction (s)
  contactHeightTol: 0.045,   // a foot within this of its own low point can be in contact (m)
  contactMaxHeight: 0.2,     // …and below this height (m)
  contactMaxSpeed: 2.2,      // …and slower than this (m/s)
  contactStillSpeed: 0.9,    // a nearly stationary foot is planted regardless of small height errors (m/s)
  contactStillMaxHeight: 0.25,
  contactOwnHalfSec: 0.5,    // window for each foot's own low point (s)
  contactMinRunSec: 0.06,    // shortest contact or gap kept (s)
};

export const TUNED = {
  depthSmoothSec: 0.06,
  swapRatio: 0.75,
  headingAgreeDeg: 35,
  lockRatio: 2,
  groundHalfSec: 0.6,
  groundStillSpeed: 2.5,
  contactHeightTol: 0.08,
  contactMaxSpeed: 3,
  contactStillSpeed: 0.5,
  contactOwnHalfSec: 0.3,
  contactMinRunSec: 0.1
};

export const TRACKING = { ...DEFAULTS, ...TUNED };
