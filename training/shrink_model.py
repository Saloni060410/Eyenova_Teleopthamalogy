"""Makes the smaller copy of the eye finder that the phone page downloads (about 7 MB instead of 26 MB).

    python training/shrink_model.py results/eye_finder.onnx results/eye_finder_small.onnx

Only the stored weights change: each is kept as an 8-bit number with one scale per output channel, and the phone turns
them back into full numbers when it loads the model. So the download is about a quarter of the size; memory and speed
while running stay the same. Needs: onnx, numpy.
"""
import sys

import numpy as np
import onnx
from onnx import helper, numpy_helper


def shrink(src, out):
    model = onnx.load(src)
    g = model.graph
    init = {i.name: i for i in g.initializer}
    const = {n.output[0]: n for n in g.node if n.op_type == "Constant"}
    stored, unpack, layers = [], [], 0
    for node in g.node:
        if node.op_type not in ("Conv", "ConvTranspose", "Gemm", "MatMul"):
            continue
        name = node.input[1]
        if name in init:
            w = numpy_helper.to_array(init[name])
        elif name in const:
            w = numpy_helper.to_array(const[name].attribute[0].t)
        else:
            continue
        if w.dtype != np.float32 or w.size < 1024:      # small ones are not worth it
            continue
        axis = 1 if node.op_type == "ConvTranspose" else 0      # the output channel
        other = tuple(i for i in range(w.ndim) if i != axis)
        scale = np.abs(w).max(axis=other) / 127
        scale = np.where(scale == 0, 1, scale).astype(np.float32)
        shape = [-1 if i == axis else 1 for i in range(w.ndim)]
        q = np.clip(np.round(w / scale.reshape(shape)), -127, 127).astype(np.int8)
        stored += [numpy_helper.from_array(q, name + "_q"), numpy_helper.from_array(scale, name + "_s"),
                   numpy_helper.from_array(np.zeros_like(scale, dtype=np.int8), name + "_z")]
        unpack.append(helper.make_node("DequantizeLinear", [name + "_q", name + "_s", name + "_z"], [name + "_dq"],
                                       axis=axis, name=name + "_DQ"))
        node.input[1] = name + "_dq"
        layers += 1

    # drop the full-size weights that nothing reads any more
    used = {x for n in g.node for x in n.input} | {o.name for o in g.output}
    nodes = [n for n in g.node if not (n.op_type == "Constant" and n.output[0] not in used)]
    keep = [i for i in g.initializer if i.name in used] + stored
    del g.node[:]
    g.node.extend(unpack + nodes)
    del g.initializer[:]
    g.initializer.extend(keep)
    onnx.checker.check_model(model)
    onnx.save(model, out)
    return layers


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    print(shrink(sys.argv[1], sys.argv[2]), "layers shrunk ->", sys.argv[2])
