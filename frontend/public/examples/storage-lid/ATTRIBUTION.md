# Storage-node LID example: what it is

A demonstration of OpenSWMM 6's storage-node LIDs, not a model of a real site.

- **Site**: a synthetic 1.6-acre parking lot and 0.4-acre roof. The map position (near the
  sample model, in EPSG:2272) is only for display.
- **Bioretention cell BIO1**: a storage node with a 6,000 ft² footprint carrying the
  `Bioretention` NODE design: 12 in of ponding, 18 in of engineered media, 12 in of stone and a
  native-soil bottom seeping at 0.1 in/hr. Its maximum depth (3.5 ft) equals the layers' total, as
  OpenSWMM requires.
- **Outlets**: the underdrain `UD` is an ordinary orifice anchored to the bottom of layer 3 (the
  stone) in `[LID_NODE_OUTLETS]`; the overflow `OVF` is a weir 1 in below the rim. In the base
  scenario a control rule holds the underdrain at 5 % open for 30 hours, then 30 %.
- **Treatment**: `[LID_LAYER_TREATMENT]` removes 30 % of TSS leaving the ponding layer and 80 %
  leaving the media, with first-order decay of TSS held in the media.
- **Storm**: NOAA Atlas 14, Volume 2, Philadelphia 2-year 24-hour depth (3.26 in) on an NRCS
  Type II distribution, as in the Drexel campus example.

**Assumed, not real:** every parameter above, the soils, the pollutant buildup and wash-off, and
the control rule. The values are illustrative, not calibrated or a design.

Scenarios: **Smart valve** (base), **Passive underdrain** (no control rules) and **Plain detention
pond** (the same footprint and outlets with no LID layers). EPA SWMM 5 has no LIDs on nodes, so
the example is set to run with OpenSWMM 6.

Rebuild and re-run with `python scripts/build_storage_lid_example.py`.
