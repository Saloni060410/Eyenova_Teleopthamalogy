"""Export the trained eye finder to ONNX for the phone, and check it matches PyTorch.

The exported model takes one RGB photo, 288 x 384, values 0-255 (float32,
layout 1x3x288x384), and returns three probability maps (conjunctiva, cornea,
pupil), values 0-1. The ImageNet normalisation and the sigmoid are inside the
model, so the phone only has to letterbox the camera frame to 384 x 288.
"""
import argparse, os

import numpy as np
import torch
import torch.nn as nn
import segmentation_models_pytorch as smp

MEAN = (0.485, 0.456, 0.406)
STD = (0.229, 0.224, 0.225)


class PhoneModel(nn.Module):
    def __init__(self, net):
        super().__init__()
        self.net = net
        self.register_buffer("mean", torch.tensor(MEAN).view(1, 3, 1, 1) * 255.0)
        self.register_buffer("std", torch.tensor(STD).view(1, 3, 1, 1) * 255.0)

    def forward(self, rgb255):
        return torch.sigmoid(self.net((rgb255 - self.mean) / self.std))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--weights", required=True, help="eye_finder_final.pt or foldK.pt from train_cv.py")
    ap.add_argument("--out", required=True, help="output .onnx path")
    ap.add_argument("--width", type=int, default=384)
    ap.add_argument("--height", type=int, default=288)
    ap.add_argument("--opset", type=int, default=17)
    args = ap.parse_args()

    net = smp.Unet("mobilenet_v2", encoder_weights=None, in_channels=3, classes=3)
    net.load_state_dict(torch.load(args.weights, map_location="cpu"))
    model = PhoneModel(net).eval()
    x = torch.rand(1, 3, args.height, args.width) * 255.0
    torch.onnx.export(model, x, args.out, input_names=["rgb"], output_names=["masks"],
                      opset_version=args.opset, dynamo=False)

    import onnx, onnxruntime as ort
    onnx.checker.check_model(onnx.load(args.out))
    sess = ort.InferenceSession(args.out, providers=["CPUExecutionProvider"])
    with torch.no_grad():
        ref = model(x).numpy()
    got = sess.run(None, {"rgb": x.numpy()})[0]
    diff = float(np.abs(ref - got).max())
    size_mb = os.path.getsize(args.out) / 1e6
    print(f"saved {args.out} ({size_mb:.1f} MB); largest difference vs PyTorch {diff:.2e}")
    if diff > 1e-3:
        raise SystemExit("ONNX output does not match PyTorch")


if __name__ == "__main__":
    main()
