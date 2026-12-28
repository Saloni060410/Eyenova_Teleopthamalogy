# SLID, cleaned for the eye finder

Made by `training/slid_prep.py` from `datasets/SLID` (same licence note as SLID/SOURCE.md: private, do not redistribute).

- `images/`: 2,617 photos letterboxed to 384 x 288 (black side bars), black corner box filled (2,615 photos).
- `masks/`: one 8-bit mask per photo. Bits: 1 conjunctiva, 2 cornea, 4 pupil.
- `index.csv`: per photo: original size, scale, padding, black box filled, has_cornea, cornea centre and width (in 384 x 288 pixels), has_pupil, has_conjunctiva. 44 photos have no cornea outline (has_cornea = 0) and are kept out of training.
- `masks_colour/`: the same masks in colour, for viewing only (green white of the eye, yellow cornea, cyan pupil). Training reads `masks/`.
