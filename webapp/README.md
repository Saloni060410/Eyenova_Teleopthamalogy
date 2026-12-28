# Step 2 phone test page

A copy of the EyeNova prototype (`working copy/eyenova_prescription_printonlynotes.html`, left untouched)
with the new photo check in Patient Intake · Remote.

- **Anterior segment photo**: live back camera only (no gallery). Runs `results/eye_finder.onnx` and the
  rules from `pipeline/rules.py` (JavaScript copy in `step2/anterior.js`).
- **Left and right eye photos** ("Take left", "Take right"): one eye each, the whole eye with its eyelids
  (`pipeline/whole_eye.py`, JavaScript copy in `step2/wholeeye.js`). Live camera, iPhone Camera app or gallery.
- Lens picker (+10/+20/+25/+30/+40/+50), testing panel ("Show measurements") and a CSV record of every attempt.
- Thresholds come from `pipeline/rules_config.json`, the same file the Python check reads.

Front camera: the page asks for the back camera, checks which camera opened and shows an error if it is the front one.

## Build

    cd webapp && npm ci && sh build.sh      # output in webapp/dist

Vercel builds the same way (`vercel.json` at the repo root). The page needs HTTPS for the camera.
After the first visit the libraries and the model stay cached on the phone, so the check also works offline.

When the Python rules change, change the JavaScript copy too. A check that both give the same answers:
run both on the same photos and compare (done on 26 test photos, 26 of 26 matched).
