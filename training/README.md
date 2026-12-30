# Step 2 eye finder: training

Model: U-Net with a MobileNetV2 encoder (segmentation_models_pytorch, ImageNet start).
It draws three masks per photo: conjunctiva, cornea, pupil. All other photo
checks (distance, position, light, glare, blur, looking straight) are rules on
top of the cornea mask.

Run in Google Colab (GPU) in this order:

1. `python training/slid_prep.py --slid datasets/SLID --out /content/slid_cache`
   cleans SLID: fills the black corner box, draws the masks, sets aside the 44
   photos with no cornea outline, letterboxes to 384 x 288.
2. `python training/train_cv.py --cache /content/slid_cache --out <results>`
   5-fold cross-validation: Dice per part, cornea centre and width error (as a
   share of cornea width), missed corneas, and a look at the 44 no-cornea photos.
3. `python training/train_cv.py --cache /content/slid_cache --out <results> --mode final`
   trains once on all photos.
4. `python training/export_onnx.py --weights <results>/eye_finder_final.pt --out eye_finder.onnx`
   exports for the phone (input 1x3x288x384 RGB 0-255, output 3 probability maps)
   and checks ONNX matches PyTorch.

For the phone page, make the smaller copy after every new export: `python training/shrink_model.py results/eye_finder.onnx results/eye_finder_small.onnx`.
