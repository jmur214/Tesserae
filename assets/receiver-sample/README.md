# Sample pass: a Meteor-M N2-3 picture received by someone else

This folder is a **sample**, not a pass from your receiver. The app shows it,
marked as a sample, until you point it at your own SatDump output folder
(`TESSERAE_RECEIVER_DIR`).

## What it is

One real pass of the Russian weather satellite Meteor-M N2-3 on 16 November
2023, received on 137 MHz (LRPT) in Bengaluru, India, and decoded with SatDump
by the GitHub user carbform, who published it in
[carbform/noaa_meteor_images](https://github.com/carbform/noaa_meteor_images)
("Satellite Images from Bengaluru, India").

The files are copied **unchanged** from that repository's `main` branch on
17 December 2026, from the folder
`2023-11-16_04-04_meteor_m2-x_lrpt_137Mhz`:

| File | SHA-256 |
|---|---|
| `dataset.json` | `f14ddb4407de4381068013bd30ea731fad6f06aa4c9444e82766b365cb3ee106` |
| `MSU-MR/product.cbor` | `e53ca190a99e306f3018c161d783397610e9e32658cd122dd31880c29e15f08f` |
| `MSU-MR/MSU-MR-1.png` | `3e891dd17477075e2a6b8cd7f58e1336c763c6acc3c362b9d75ecb84d390798f` |
| `MSU-MR/MSU-MR-2.png` | `23dceae2f0ead816c5009a677ff668c94b863548d75bdb95765a8e524a10e0a3` |
| `MSU-MR/MSU-MR-3.png` | `09e436a876e49e7c908db3aec21ceac06474fa0f35a7f83d2accd3a66f9ad6ac` |

Left out: the raw frames (`meteor_m2-x_lrpt.cadu`) and the composites SatDump
made from the channels, which Tesserae makes again itself.

## Terms

The repository is licensed under the GNU General Public License, version 3;
its text is in [LICENSE.GPL-3.0.txt](LICENSE.GPL-3.0.txt), copied from the
repository. These files are a separate work bundled beside Tesserae (which is
Apache-2.0), not part of its code. The source of the pictures is the files
themselves: the PNG images are the channels as decoded, and `product.cbor`
is SatDump's own description of them.

Meteor-M N2-3 is a satellite of Roshydromet, Russia's weather service; its
LRPT signal is broadcast openly, unencrypted, for anyone to receive.
