# Chapter 1: Preissmann Slot

Chapter 3 of the SWMM hydraulics reference manual (Rossman, 2017)
describes how the full dynamic wave solution for unsteady flow in a
conveyance network is computed. In that procedure, when a network node
becomes surcharged resulting in pressurized flow, the normal method of
updating the hydraulic head at the node is replaced by the so-called
surcharge algorithm. The assumptions of this algorithm have been
questioned (Yen, 2001) and it can experience numerical instability in
the transition between open-channel and pressurized flow.

As an alternative to the surcharge algorithm, SWMM can utilize the more
widely accepted Preissmann Slot Method (Cunge and Wegner, 1964) for
handling pressurized flow in closed conduits. In this case, the
conduit's cross-section is assumed to have a thin open slot at its top
which runs down its length. This permits the water level in the conduit
to exceed its full depth while only slightly increasing its flow area.
It thus becomes possible to compute a surface area contribution to the
conduit's end nodes once it reaches full depth. As a result, SWMM is
able to continue to use its regular procedure for updating nodal heads
under all flow conditions without having to resort to the surcharge
algorithm.

In theory, the width of the slot should be determined by having the
celerity of an open channel gravity wave equal the speed of a pressure
wave affected by the compressibility of the elastic pipe wall. This
would result in a slot width *w<sub>slot</sub>* equal to:

> $w_{slot} = gA/c^{2}$ (1)

where *g* is the acceleration of gravity, *A* is the conduit's
cross-sectional area when full and *c* is the speed of the pressure
wave. The latter quantity depends on the conduit's diameter, wall
thickness, and modulus of elasticity and typically ranges from a few
hundred to several thousand ft/sec (Yen, 2001).

Some care is needed in choosing a slot width since too large a value
will result in reduced accuracy while too small a value can cause
numerical instabilities. There is also the issue of maintaining a smooth
transition between almost full flow and slot flow. The choice used by
SWMM is a modified version of a formula proposed by Sjőberg (1982) and
is given by:

> $\frac{w_{slot}}{W_{\max}} = 0.5423\exp\left( - \left( \frac{Y}{Y_{full}} \right)^{2.4} \right)$
> (2)

where *W<sub>max</sub>* is the conduit's maximum width, *Y<sub>full</sub>* is its full
depth, and Y is depth of flow. This equation applies to
$\frac{Y}{Y_{full}}$ values between 0.985257 and 1.7. Below this range
the slot is not used, while above it the slot width relative to *W<sub>max</sub>*
is clamped at 0.01. The range's lower limit was chosen so that the width
computed from Equation 2 is the same as the width across a circular pipe
at that flow depth. This helps produce a smooth transition between open
channel and pressurized flow regimes.

When the slot method is employed, for computational purposes the flow
depth in a closed conduit is allowed to exceed its physical full depth.
When it reaches the limit at which the slot formula applies, the
resulting water surface width is used to compute the surface area that
the conduit contributes to SWMM's regular head updating formula at its
end nodes. It also contributes to the conduit's flow area when it rises
above the full depth. It is not used when computing the conduit's
hydraulic radius.
