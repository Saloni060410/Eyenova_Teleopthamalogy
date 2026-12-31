"""Step 2 photo rules: everything except finding the eye.

Each rule looks at the photo, the model's masks and the fitted cornea oval,
and returns (passed, message_key, value). Rules run in a fixed order. Every
rule is run and every failing one is listed; the first one that fails gives the
main message the health worker sees, so "move closer" comes before "too dark",
and so on.

Thresholds live in rules_config.json. They are starting values to tune on
real iPhone + macro lens photos.
"""
import math

import cv2
import numpy as np


class Photo:
    """One photo plus everything the rules need, at the photo's full resolution."""

    def __init__(self, bgr, masks, cornea, confidence):
        self.bgr = bgr
        self.gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
        self.h, self.w = self.gray.shape
        self.masks = masks          # dict of bool arrays: conjunctiva, cornea, pupil
        self.cornea = cornea        # dict cx, cy, major, minor, angle, or None
        self.confidence = confidence
        self._oval = None

    def oval(self):
        """Filled cornea oval (the whole cornea, also the part under a lid or off the photo edge)."""
        if self._oval is None:
            c = self.cornea
            self._oval = np.zeros((self.h, self.w), np.uint8)
            cv2.ellipse(self._oval, (round(c["cx"]), round(c["cy"])),
                        (round(c["major"] / 2), round(c["minor"] / 2)), c["angle"], 0, 360, 1, -1)
            self._oval = self._oval.astype(bool)
        return self._oval

    def iris(self):
        """Cornea oval without the pupil: where brightness, washed-out, shadow and glare are measured."""
        return self.oval() & ~self.masks["pupil"]


# ---------------------------------------------------------------- the rules

def eye_found(p, cfg):
    """Reject photos with no proper cornea (laptops, phones, faces, closed eyes)."""
    r = cfg["eye_found"]
    area = p.masks["cornea"].sum() / (p.h * p.w)
    ok = p.cornea is not None and area >= r["min_cornea_area_frac"] and p.confidence >= r["min_confidence"]
    return ok, "eye_found", {"cornea_area_frac": round(float(area), 4), "confidence": round(p.confidence, 3)}


def distance(p, cfg, lens):
    """Cornea width as a share of the photo's long side tells the distance for this lens.

    The long side, so the answer is the same whether the phone is held upright or sideways.
    Measured only, it never fails a photo: a sharp eye with enough pixels is fine at any distance.
    """
    return True, None, round(p.cornea["major"] / max(p.w, p.h), 3)


def resolution(p, cfg):
    """Cornea at least min_cornea_px pixels wide in the final photo."""
    px = p.cornea["major"]
    return px >= cfg["min_cornea_px"], "low_resolution", round(px)


def cornea_in(p, cfg):
    """How much of the cornea's width lies outside the left or right edge (a photo taken too close).

    Top and bottom are left out: the lids cover them anyway, and good close-ups fill the height. The anterior photo only.
    """
    c = p.cornea
    r = c["major"] / 2
    out = max(0, r - c["cx"], c["cx"] + r - p.w) / c["major"]
    return out <= cfg["max_cornea_cut"], "cut_off", round(out, 3)


def position(p, cfg):
    """Cornea centre inside the centre box of the photo (centre_box, both ways)."""
    lo, hi = cfg["centre_box"]
    x, y = p.cornea["cx"] / p.w, p.cornea["cy"] / p.h
    # Back camera, no mirroring: an eye left of centre in the picture means move the phone left.
    if x < lo:
        return False, "move_left", round(x, 3)
    if x > hi:
        return False, "move_right", round(x, 3)
    if y < lo:
        return False, "move_up", round(y, 3)
    if y > hi:
        return False, "move_down", round(y, 3)
    return True, None, [round(x, 3), round(y, 3)]


def straight(p, cfg):
    """A cornea seen straight on is round; a turned eye or tilted phone makes it an oval."""
    roundness = p.cornea["minor"] / p.cornea["major"]
    return roundness >= cfg["min_roundness"], "not_straight", round(roundness, 3)


def eyelid(p, cfg):
    """At least min_visible_cornea of the cornea visible.

    First guess, to verify on real photos: the eye opening is taken as the
    convex outline of the conjunctiva (the visible white), so the part of the
    cornea oval outside it counts as covered by a lid. A lid arches, so this
    leans towards calling the cornea covered.
    """
    conj = p.masks["conjunctiva"].astype(np.uint8)
    pts = cv2.findNonZero(conj)
    oval = p.oval()
    if pts is None:
        return False, "eyelid", 0.0
    opening = np.zeros_like(conj)
    cv2.fillConvexPoly(opening, cv2.convexHull(pts), 1)
    visible = (oval & opening.astype(bool)).sum() / max(oval.sum(), 1)
    return visible >= cfg["min_visible_cornea"], "eyelid", round(float(visible), 3)


def cut_start(v, s):
    """Where to cut at or a little before v, so that the enlarged pixels fall where they would in the whole photo."""
    best, off = 0, 2.0
    i = math.floor(v)
    while i > 0 and i > v - 65:
        e = abs(i * s - round(i * s))
        if e < off - 1e-9:
            best, off = i, e
        i -= 1
    return best


def focus(p, cfg):
    """Sharpness of the iris and the cornea edge: fine detail compared with coarse detail.

    Grain also is fine detail, so it is calmed first (small size, light blur).
    Comparing with coarse detail makes the number the same for dark and light
    eyes; focus.floor stops a very blurred, grainy photo from scoring high.
    The cornea is always resized to the same width, so the number does not
    change with photo resolution or distance.
    """
    f = cfg["focus"]
    c = p.cornea
    s = f["cornea_width_px"] / c["major"]
    # only the part around the cornea is resized: a small eye would blow the whole photo up to over 1 GB
    r = 0.75 * c["major"]
    x0, y0 = cut_start(c["cx"] - r, s), cut_start(c["cy"] - r, s)
    part = p.gray[y0:math.ceil(c["cy"] + r), x0:math.ceil(c["cx"] + r)]
    small = cv2.resize(part, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
    centre = (round((c["cx"] - x0) * s), round((c["cy"] - y0) * s))

    def oval(k):
        m = np.zeros_like(small)
        cv2.ellipse(m, centre, (round(c["major"] * s * k / 2), round(c["minor"] * s * k / 2)), c["angle"], 0, 360, 1, -1)
        return m > 0

    # light spots are left out: the edge of a spot is sharp even when the eye is not
    inside = oval(0.85)
    dark = float(np.median(small[inside])) if inside.any() else 0.0
    spots = small >= f["spot_level"]
    small = small.astype(np.float32)
    calm = cv2.GaussianBlur(small, (0, 0), f["fine_blur"])
    spots |= inside & (calm >= dark + f["spot_above_iris"])
    ring = oval(f["ring"][1]) & ~oval(f["ring"][0]) & (cv2.dilate(spots.astype(np.uint8), np.ones((13, 13), np.uint8)) == 0)
    if ring.sum() < 200:
        return False, "focus", 0.0
    fine, coarse = (float(cv2.Laplacian(g, cv2.CV_32F)[ring].astype(np.float64).var())
                    for g in (calm, cv2.GaussianBlur(small, (0, 0), f["coarse_blur"])))
    v = fine / (coarse + f["floor"])
    return v >= f["min_sharpness"], "focus", round(v, 1)


def brightness(p, cfg):
    """Average brightness of the eye (cornea and white), leaving out the pupil."""
    region = (p.oval() | p.masks["conjunctiva"]) & ~p.masks["pupil"]
    m = float(p.gray[region].mean()) if region.any() else 0.0
    lo, hi = cfg["brightness_range"]
    if m < lo:
        return False, "too_dark", round(m, 1)
    if m > hi:
        return False, "too_bright", round(m, 1)
    return True, None, round(m, 1)


def washed_out(p, cfg):
    """No more than washed_out.max_frac of the cornea washed out (near white)."""
    r, region = cfg["washed_out"], p.iris()
    frac = float((p.gray[region] >= r["level"]).mean()) if region.any() else 0.0
    return frac <= r["max_frac"], "too_bright", round(frac, 3)


def shadow(p, cfg):
    """A real shadow: much of the cornea is dark, and part of the white is dark too.

    A dark brown iris beside a bright white is only its own colour.
    Value: the dark part of the cornea, and the brightness of the darker quarter of the white.
    """
    r, region = cfg["shadow"], p.iris()
    frac = float((p.gray[region] <= r["level"]).mean()) if region.any() else 0.0
    white = p.masks["conjunctiva"] & ~p.oval()
    side = float(np.percentile(p.gray[white], 25, method="lower")) if white.sum() >= 100 else None
    ok = frac <= r["max_frac"] or (side is not None and side >= r["min_white"])
    return ok, "too_dark", [round(frac, 3), side]


def glare(p, cfg):
    """Bright white reflections on the cornea: no more than glare.max_frac of it."""
    r, region = cfg["glare"], p.oval()
    hsv = cv2.cvtColor(p.bgr, cv2.COLOR_BGR2HSV)
    spot = (hsv[..., 2] >= r["level"]) & (hsv[..., 1] <= r["max_saturation"])
    frac = float(spot[region].mean()) if region.any() else 0.0
    return frac <= r["max_frac"], "glare", round(frac, 3)


def colour(p, cfg):
    """The white of the eye should look neutral; a yellow or blue cast means a tinted bulb.

    A red eye is a finding, not a colour fault. So only the palest part counts: of the
    brighter half of the white, the quarter that is least red. Coloured light makes that part
    more yellow than red; blood makes it more red than yellow, and then the photo passes.
    Value: yellow (+) or blue (-), and red (+) or green (-).
    """
    white = p.masks["conjunctiva"] & ~p.oval()
    if white.sum() < 100:
        return True, None, None  # not enough white visible to judge
    lab = cv2.cvtColor(p.bgr, cv2.COLOR_BGR2LAB)
    L, a, b = (lab[..., i][white].astype(np.int32) for i in range(3))
    bright = L >= np.median(L)
    a, b = a[bright] - 128, b[bright] - 128
    pale = a <= np.percentile(a, 25, method="lower")
    red, yellow = float(a[pale].mean()), float(b[pale].mean())
    ok = abs(yellow) <= cfg["colour"]["max_abs_b"] or 0 < yellow <= red
    return ok, "colour", [round(yellow, 1), round(red, 1)]


# Fixed order: find the eye, frame it, then image quality.
RULES = [
    ("eye_found", eye_found),
    ("distance", distance),
    ("resolution", resolution),
    ("cornea_in", cornea_in),
    ("position", position),
    ("straight", straight),
    ("eyelid", eyelid),
    ("focus", focus),
    ("brightness", brightness),
    ("washed_out", washed_out),
    ("shadow", shadow),
    ("glare", glare),
    ("colour", colour),
]


def run_rules(p, cfg, lens, final=True):
    """Run every rule. Returns (passed, message, results, problems).

    final=False is for the live camera preview: it skips the resolution check,
    because the preview is lower resolution than the photo.
    The message is from the first failing rule (rules are in order of what to
    fix first); problems lists every failing rule as (rule, message), so the
    worker can see everything that is wrong at once; results holds every value
    measured, for tuning. If no eye is found, nothing else can be measured.
    """
    results, problems = {}, []
    for name, rule in RULES:
        if name == "resolution" and not final:
            continue
        ok, key, value = rule(p, cfg, lens) if name == "distance" else rule(p, cfg)
        results[name] = value
        if not ok:
            problems.append((name, cfg["messages"][key]))
            if name == "eye_found":
                break
    message = problems[0][1] if problems else "Photo OK."
    return not problems, message, results, problems
