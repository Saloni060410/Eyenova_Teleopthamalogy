# Step 2 pipeline: model + rules

`check_photo.py` runs the whole step 2 check on a photo:
photo -> eye-finding model (ONNX) -> cornea oval -> rules -> PASS, or the one message to show.

- `rules_config.json`: every threshold, per macro lens (+10, +20, +25, +30, +40, +50). Starting values from the step 2 table; tune on real photos.
- `rules.py`: the checks, in this order: eye found, distance, resolution (final photo only), position, looking straight, eyelid, focus, brightness, washed out, shadow, glare, colour.
- `check_photo.py`: loads the model, finds the masks, fits the cornea oval, runs the rules.
- `whole_eye.py`: the eye photo, one per eye (left, then right): the whole eye with its eyelids, zoomed out compared with the anterior close-up. Runs the same model and rules as the anterior photo, plus "whole eye in the photo" (the white is not cut off at the photo edge) and a gaze check. The app cannot tell left from right; the health worker picks the button. Thresholds: `whole_eye` in `rules_config.json`.

Run (photos as JPEG or PNG; iPhone HEIC needs converting first):

    python pipeline/check_photo.py --model results/eye_finder_small.onnx --lens 30 --csv results.csv photos/*.jpg
    python pipeline/check_photo.py --model results/eye_finder_small.onnx --photo eye both_eyes/*.jpg

Distance uses the photo's long side, so it does not matter whether the phone was held upright or sideways.

Not yet tested on photos. The eyelid and colour checks are first guesses to verify on real iPhone photos.
The phone version (`webapp/step2/`) is the same rules in JavaScript reading the same rules_config.json; on 26 test photos both gave the same answers.

## Focus, shadow and colour (changed 30 Dec)

- **Focus** compares fine detail with coarse detail on the iris and the cornea edge, after calming the grain. Light
  spots are left out, because the round spot in a blurred eye has a sharp edge. The old score counted grain as sharpness.
- **Shadow** fails only when the white of the eye is dark too. A dark brown iris alone is no shadow.
- **Colour** looks at the least red part of the white. More red than yellow passes: a red eye is a finding.
