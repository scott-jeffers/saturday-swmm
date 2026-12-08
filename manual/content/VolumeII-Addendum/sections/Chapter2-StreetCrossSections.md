# Chapter 2: Street Cross-Sections

SWMM defines the geometry of a street or roadway cross-section as a
special case of the irregular channel discussed in Section 5.3 of the
SWMM hydraulics reference manual (Rossman, 2017). The shape of a
one-sided street cross-section is shown in Figure 1. In its most basic
form it consists of a road surface with downward slope *S<sub>x</sub>* extending
a distance of *T<sub>crown</sub>* to a vertical curb of height *H<sub>curb</sub>*. To this
can be added:

- an optional depressed gutter section of width *W* that extends to a
  depth "*a*" below the normal curb height

- an optional backing section extending beyond the curb a distance
  *T<sub>back</sub>* that rises at a slope of *S<sub>back</sub>* .

A two sided street cross-section adds a mirror image of the one-sided
street to the right of the street crown with the same roadway, gutter,
curb, and backing dimensions.

![Street.png](VolumeII-Addendum/media/media/image1.png)

**Figure 1. A one-sided street cross-section (not to scale)**

Street cross-sections use the same procedures as irregular channel
transects to compute tables of flow area, top width, and hydraulic
radius at 50 equally spaced increments of flow depth (for both one-sided
and two-sided streets). This requires that in addition to the dimensions
shown in Figure 1, a Manning roughness coefficient must be specified for
the road surface and for the backing surface if present.
