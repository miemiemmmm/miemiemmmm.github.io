# Yang Zhang's homepage

Access my personal homepage: <https://miemiemmmm.github.io/>

## Changing the email address

The address is XOR-ed against `KEY` in `index.js`, so it appears nowhere in the
source as plain text — searching the repository for it will find nothing. To
change it, regenerate the cipher:

```bash
python3 -c 'k="h5md-trajectory-metadata"; e="new@address"; print([ord(c)^ord(k[i%len(k)]) for i,c in enumerate(e)])'
```

and paste the result into `CIPHER`.

## Previewing the opening animation

The homepage opens directly. Add `?intro` (e.g. `http://localhost:8000/?intro`) to play
the archive animation. Deep links and reduced-motion preferences skip it.

## Public CV

The one-page CV uses XeLaTeX and Lato. Build it from the repository root with

```bash
xelatex -halt-on-error -output-directory=/tmp CV/Yang_Zhang.tex
cp /tmp/Yang_Zhang.pdf CV/
```

## Fonts

- **Archivo** (headings, labels, navigation) — SIL Open Font License, served from
  `fonts/Archivo/` (the Google Fonts web subsets, unchanged; see `fonts/Archivo/NOTICE.txt`).
- **MiSans** by Xiaomi (body text) — served from `fonts/MiSans/` as character subsets of the
  official files, under Xiaomi's own licence (`fonts/MiSans/MiSans-license.pdf`). It is not
  covered by anything else in this repository. See `fonts/MiSans/NOTICE.txt` for what was done.

## Marching observer demo

Serve this directory over HTTP and open `/#structure`. The demo reads
`data/villin.json` locally. The voxel renderer uses WebGL2 instancing with a
Canvas fallback. No Python or GPU backend is required for visitors.

The bundled data come from a short illustrative OpenMM 8.6.1 simulation of
the villin N68H example in OpenMM's `app/data/test.pdb`. To regenerate the
coordinates, run `python scripts/villin.py` with OpenMM and NumPy installed.
The script strips solvent and ions, uses ff14SB with OBC2 implicit solvent,
minimises, runs 5 ps, then saves 100 frames 0.2 ps apart. It aligns the three
Phe backbones, centres the selection and exports 33 heavy atoms in Å.
Regeneration can give different coordinates across machines.

The [Nearl](https://doi.org/10.1093/bioinformatics/btaf321) example implements
unweighted atom counts at 4,913 points with an inclusive spherical cutoff.
Mean and population standard deviation use all 100 frames. Shuffle only changes
the playback order. At the default point (1, 0, 3) and radius 2.5 Å, the bundled
data give 3 atoms at frame 1, a mean of 4.46 and a standard deviation of 1.55.

With a preview running on port 8000 and Playwright's Chromium installed,
run `python scripts/check_observer.py`. Pass another preview URL as the first
argument to use a different port. The test compares selected grid points with
a direct distance calculation and checks shuffle, restore and slice controls.

Run `python scripts/check_navigation.py` against the same preview to check
first-visit links to Publications and Contact, mobile research expansion and
figure zoom. The optional URL argument works as above.
