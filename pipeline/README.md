# Step 2 pipeline: model + rules

`check_photo.py` runs the whole step 2 check on a photo:
photo -> eye-finding model (ONNX) -> cornea oval -> rules -> PASS, or the one message to show.

- `rules_config.json`: every threshold, per macro lens (+25, +30, +40). Starting values from the step 2 table; tune on real photos.
- `rules.py`: the checks, in this order: eye found, distance, resolution (final photo only), position, looking straight, eyelid, focus, brightness, washed out, shadow, glare, colour.
- `check_photo.py`: loads the model, finds the masks, fits the cornea oval, runs the rules.

Run (photos as JPEG or PNG; iPhone HEIC needs converting first):

    python pipeline/check_photo.py --model eye_finder.onnx --lens 30 --csv results.csv photos/*.jpg

Not yet tested on photos. The eyelid and colour checks are first guesses to verify on real iPhone photos.
The phone version will be the same rules in JavaScript reading the same rules_config.json.
