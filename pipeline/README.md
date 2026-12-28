# Step 2 pipeline: model + rules

`check_photo.py` runs the whole step 2 check on a photo:
photo -> eye-finding model (ONNX) -> cornea oval -> rules -> PASS, or the one message to show.

- `rules_config.json`: every threshold, per macro lens (+10, +20, +25, +30, +40, +50). Starting values from the step 2 table; tune on real photos.
- `rules.py`: the checks, in this order: eye found, distance, resolution (final photo only), position, looking straight, eyelid, focus, brightness, washed out, shadow, glare, colour.
- `check_photo.py`: loads the model, finds the masks, fits the cornea oval, runs the rules.
- `two_eyes.py`: the eye photo (a close-up of both eyes only). Splits the photo in two along its long side, finds one eye in each half with the same model, then runs the same rules on each eye plus distance, centring, level and gaze checks on the pair. A whole-face photo fails as "move closer". Thresholds: `whole_eye` in `rules_config.json`.

Run (photos as JPEG or PNG; iPhone HEIC needs converting first):

    python pipeline/check_photo.py --model eye_finder.onnx --lens 30 --csv results.csv photos/*.jpg
    python pipeline/check_photo.py --model eye_finder.onnx --photo eye both_eyes/*.jpg

Distance uses the photo's long side, so it does not matter whether the phone was held upright or sideways.

Not yet tested on photos. The eyelid and colour checks are first guesses to verify on real iPhone photos.
The phone version (`webapp/step2/`) is the same rules in JavaScript reading the same rules_config.json; on 26 test photos both gave the same answers.
