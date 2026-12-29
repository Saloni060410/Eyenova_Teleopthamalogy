# Step 2 phone test page

A copy of the EyeNova prototype (`working copy/eyenova_prescription_printonlynotes.html`, left untouched)
with the new photo check in Patient Intake · Remote.

Patient Intake · Remote is a 6-step screen (a bar of connected circles at the top) with Back and Next at the end of each step:
1 patient, 2 complaints, 3 macro lens power, 4 eye photos, 5 optional photos, 6 summary and submit.

- **Step 4**: Left eye and Right eye buttons; each opens that eye's two photos (any order; both eyes must pass to go on):
  - **Eye photo**: the whole eye with its eyelids (`pipeline/whole_eye.py`, JavaScript copy in
    `step2/wholeeye.js`). Live camera, iPhone Camera app or gallery.
  - **Anterior photo**: the macro-lens close-up (`pipeline/rules.py`, JavaScript copy in `step2/anterior.js`).
    Live camera or iPhone Camera app, no gallery.
- **Live camera** (`step2/camera.js`): a guide frame (eye photo: eye outline and iris circle; anterior: circle with
  marks) that goes red, yellow, green, a bar that fills while the eye is held still, and messages that change only after
  the same reading twice. No zoom. The guide's iris circle is sized for the chosen lens.
- **Anterior burst** (`step2/burst.js`): after the photo passes, 10 more shots as the worker follows a dot round the
  circle, combined into one. The single shot is kept as the photo.
- **Extra pictures** (`step2/enhance.js`), saved beside the photo, which is never changed. Eye photo: sharpened copy
  (level C). Anterior: eye crop and cornea-and-iris close-up, cropped without resizing, then sharpened.
- **Second look**: the model makes a small cornea 2 to 3 times too big on one run, so it looks again at a box around
  what it found (`findEye` in `step2/anterior.js`, `EyeFinder` in `pipeline/check_photo.py`).
- **Step 5**: optional photos (lid pulled down, upper lid flipped, looking up/down/left/right, other), per eye,
  with the basic photo check only.
- Lens picker (+10/+20/+25/+30/+40/+50) in step 3, testing panel ("Show measurements") and a CSV record of every attempt.
- Thresholds come from `pipeline/rules_config.json`, the same file the Python check reads.

Front camera: the page asks for the back camera, checks which camera opened and shows an error if it is the front one.

## Build

    cd webapp && npm ci && sh build.sh      # output in webapp/dist

Vercel builds the same way (`vercel.json` at the repo root). The page needs HTTPS for the camera.
After the first visit the libraries and the model stay cached on the phone, so the check also works offline.

When the Python rules change, change the JavaScript copy too. A check that both give the same answers:
run both on the same photos and compare (6 photos, anterior and eye check: all 12 results matched).
