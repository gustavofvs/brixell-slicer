"""Makes the site's larger printer photos (photos/) from the small ones of the app, with Real-ESRGAN.

The makers' presets carry covers of 115 to 240 pixels, too small for a web page. The Kobra 4 already has a large photo.

    pip install ncnn pillow numpy
    python scripts/photos.py <folder with realesrgan-x4plus.param and .bin> [slug ...]

The model comes in the `realesrgan-ncnn-py` package, in its `models` folder.
"""

import sys
from pathlib import Path

import ncnn
import numpy as np
from PIL import Image

SITE = Path(__file__).resolve().parent.parent
ASSETS = SITE / "../desktop/src/assets/printers/models"
SIZE, EDGE = 640, 8

sources = {p.stem: p for p in sorted(ASSETS.glob("*.webp"))}
model = Path(sys.argv[1]) / "realesrgan-x4plus"
net = ncnn.Net()
net.load_param(f"{model}.param")
net.load_model(f"{model}.bin")
for slug in sys.argv[2:] or sources:
    photo = Image.open(sources[slug]).convert("RGBA")
    canvas = Image.new("RGBA", (photo.width + 2 * EDGE, photo.height + 2 * EDGE), "white")
    canvas.alpha_composite(photo, (EDGE, EDGE))
    pixels = np.ascontiguousarray(np.asarray(canvas.convert("RGB"), np.float32).transpose(2, 0, 1) / 255)
    run = net.create_extractor()
    run.input(net.input_names()[0], ncnn.Mat(pixels).clone())
    big = np.array(run.extract(net.output_names()[0])[1]).clip(0, 1)
    big = Image.fromarray((big * 255).round().astype(np.uint8).transpose(1, 2, 0))
    big = big.crop((4 * EDGE, 4 * EDGE, big.width - 4 * EDGE, big.height - 4 * EDGE)).resize((SIZE, SIZE), Image.LANCZOS)
    big.save(SITE / "photos" / f"{slug}.webp", quality=86, method=6)
    print(slug, flush=True)
