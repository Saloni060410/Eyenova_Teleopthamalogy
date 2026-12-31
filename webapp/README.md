# Step 2 phone test page

A copy of `working copy/eyenova_sir_made.html` (the original is left untouched) with the step 2
photo check in Patient Intake · Remote. It keeps that page's OpenCV Haar eye detector and guided camera.

Patient Intake · Remote keeps that page's own screens: on a phone 4 steps (Patient, Complaints, Photos, Send),
on a laptop one page. Added to its photo part:

- **Anterior photo only, one eye is enough** (saloni, 31 Dec): the macro-lens close-up of the right or the left eye.
  Guided camera or gallery (same check). The other eye is optional. Next (phone) and Submit (laptop) stay blocked
  until one eye has its photo (passed, or kept with Use It). The whole-eye photo is no longer asked for; the whole
  frame of each close-up is still saved for the specialist.
- **Macro lens**: the power of the clip-on lens, or **iPhone macro lens**, which opens the phone's own Ultra Wide
  camera instead of the main one (no clip-on lens; iPhones with macro only). Changing it clears the photos taken with the old one.
- **Camera start** (saloni, 31 Dec): the picture shows at once; the eye finder may still be loading behind it, and
  the search starts when it is ready. The camera is opened once, by the id remembered per lens kind (main 1x or
  Ultra Wide, `openBackCamera` in `step2/check.js`); the first time on a phone, or with a stale id, it is found by name.
- **Guided camera** (`eyeCamera` in the page): hold the phone still for two seconds inside the circle. The page
  measures the sharpness of the eye in every look (`eyeFocus` in `step2/check.js`, same measure as the "In focus"
  rule) and keeps only the sharpest picture; while nothing is sharp enough it waits up to six seconds, because a
  phone's autofocus keeps readjusting. Pictures are no longer joined (that mixed in blurred ones and took about 10 s).
  Back camera only (the front camera gives an error), no zoom.
  The model finds the cornea (the page's circle finder failed on close-ups), and the words ask to come closer until it has enough pixels. A blurred eye reads about
  15% too big, so the size is measured again in the sharpest picture before it is accepted.
- **The check** (`step2/check.js`), in this order (saloni, 31 Dec; this page only, the Python check looks at the photo
  as taken): the eye is found, the photo is cropped to it (3.3 cornea widths across, 2.2 down), the crop is sharpened
  around the cornea (`step2/enhance.js`), and every rule of `pipeline/rules_config.json` (`step2/anterior.js`) runs on
  that crop. A cut-off cornea is one cut by the edge of the photo itself. With no eye found there is no crop.
  Sharpening raises the focus score, so the page uses `min_sharpness_enhanced` (7.5) instead of `min_sharpness` (5).
  The eye detector of "Looks like a real eye" looks at the whole photo as taken. The photo kept and sent is the crop,
  unsharpened, at full size; the whole frame is saved beside it.
- **Every picture is shown before deciding**, passed or failed: cropped, cropped and sharpened, the enhanced view,
  the cornea close-up and the whole frame. On a failed photo the Use It button comes after them.
- **Use It**: the village doctor can keep a photo that failed (also an optional photo refused for light or blur).
  The main doctor sees on the case which checks failed; the test record gets `used_anyway`. Still refused with no
  button: a file that is not a JPG or PNG, too large or small, and (camera app) an old, front-camera or zoomed photo.
- **Distance** is measured and shown but never fails a photo (saloni, 30 Dec). A sharp eye with enough pixels is
  fine at any distance. The live camera says "Move a little closer" only until the eye has enough pixels.
  Too close is caught by "Whole cornea in the photo".
- **Looks like a real eye** (rule `real_eye`, this page only, not in the Python check): the Haar detector must
  also see an eye where the model found the cornea (`realEye` in the page, at least `min_haar_hits` hits),
  and the model must be at least `min_confidence` sure. Added after a laptop keyboard passed on a real iPhone.
- **Finding a small eye** (`findEye` in `step2/anterior.js`, `eyeSpots` in the page; not in the Python check):
  when the model's answer does not match where the Haar detector sees an eye, the model looks again there.
- **Extra pictures** (`step2/enhance.js`), saved beside the photo: eye crop, cornea close-up
  (sharpened) and the whole frame.
- **Enhancement** (`levelC` in `step2/enhance.js`), the checked copy, saved copies, preview and enhanced view: level C
  plus a little local contrast on the lids, lashes, iris, cornea and eye (an oval 2.6 cornea radii to each side and
  1.8 up and down); the skin outside gets a lighter sharpening (saloni, 31 Dec). The cornea's place is kept with the photo (`eye`, as
  shares of its width); a photo without it gets level C everywhere.
- **Phone's camera app**: off since 31 Dec (saloni: keep the live camera). `LIVE_CAMERA = false` in the page makes
  "Take photo" on a phone open it again. No live guidance then; the distance to hold is written under the button and
  every rule runs afterwards. Refused: a photo not taken in the last 5 minutes, front camera,
  digital zoom (`cameraAppProblem` in `step2/check.js`; the last two only if the phone writes them into the photo).
  The page cannot lock the camera app to 1x.
- **Large photos.** The rules run on a copy of at most 2 megapixels (`CHECK_PIXELS` in `step2/check.js`); sizes in
  pixels are still those of the full photo, and the saved and sharpened pictures are cut from the full photo. A view
  over 12.5 megapixels is shrunk to that (`VIEW_PIXELS` in `step2/enhance.js`). On 160 slit-lamp pictures (5 MP), 1
  verdict differed from the full-size check (a borderline focus). Not tried on a real cheap phone.
- **Early download.** The checker (about 15 MB) is downloaded and started when the remote doctor presses "Patient
  Intake" or "Create Patient".
- **Optional photos** per eye, basic photo check only.
- A CSV record of every attempt ("Download test record" under the photos).
- **Computer suggestion** on each close-up: sir's model `ai/eye-check-1.onnx` (ConvNeXt-Tiny, 34 MB, copied from
  https://eyenovahospital.netlify.app/ on 31 Dec 2026). Only the main doctor sees it, on the case; the remote
  doctor's screen has no suggestion. Training data, licence and accuracy are not recorded: ask sir.
- The `speech/` folder (voice typing) the original page loads is not in this repo, so voice typing is off here.

## Build

    cd webapp && npm ci && sh build.sh      # output in webapp/dist

Vercel builds the same way (`vercel.json` at the repo root). The page needs HTTPS for the camera.

When the Python rules change, change the JavaScript copy too.
