# Chapter 5: Storm Drain Inlets

Storm drain inlets are structures that convey runoff from roadway
pavements into below ground storm sewers (see Figure 4). Inlet type,
sizing and spacing are normally chosen to meet limits on the spread and
depth of water across a roadway as set by local drainage agencies to
maintain public safety. The U.S. Department of Transportation Federal
Highway Administration's Urban Drainage Design Manual (HEC-22) (FHWA,
2009) contains experimentally derived equations for computing the amount
of flow captured by different types of inlets. These equations are
widely used throughout North America and have been incorporated into
SWMM's flow routing routines.

![Grate.png](VolumeII-Addendum/media/media/image14.png) ![CurbOpening.png](VolumeII-Addendum/media/media/image15.png)

**Figure 4. Examples of storm drain inlets.**

Figure 5 depicts the different types of street inlet structures whose
hydraulic performance is computed using the HEC-22 procedures. In
addition to these standard inlet types, a custom inlet can also be
deployed. Its performance is defined by a user-supplied rating curve of
captured flow as a function of flow depth or a diversion curve of
captured flow as a function of flow upstream of the inlet (see Figure
6). These curves are defined by a tabular listing of their data points.

> ![Fig2a.png](VolumeII-Addendum/media/media/image16.png)

**Figure 5. Standard types of curb and gutter inlets**

![](VolumeII-Addendum/media/media/image17.png)

**Figure 6. Performance curve for a custom inlet**

## 5.1 Model Setup

To add storm drain inlet modeling into SWMM a site is represented as a
dual drainage system consisting of both street conduits along the ground
surface and sewer conduits below it as shown in Figure 7. An inlet
structure will divert some portion of the street flow it sees into a
designated node of the sewer system with the rest being bypassed to
downstream streets. When an inlet's sewer node reaches its full depth
any excess flow that would cause it to flood is sent back through the
inlet and onto the street.

![DualDrainage.png](VolumeII-Addendum/media/media/image18.png)

**Figure 7. Representation of a dual drainage system**

The HEC-22 procedures assume that the curb and gutter inlets shown in
Figure 5 are placed in conduits that have a Street cross-section shape
as described in Section 2. Even if a street conduit does not contain
inlets, it should still be assigned a Street cross-section if the spread
and depth of surface water across it needs to be reported. The Street
cross-sections can be either single sided (have a single section that
slopes downward from the street crown) or dual sided (have mirror image
sloping sections on either side of the street crown) as required.

Streets can be assigned any number of a specific inlet design (grate,
curb opening, combination, or slotted drain). If the cross-section is
dual sided then each side receives the replicate number of inlets. If a
street needs to use a mix of inlet designs then it needs to be divided
into separate street conduits where each utilizes just a single type of
design.

As shown in Figure 7, inlets can be located either on a continuous
sloping section of roadway (on-grade) or at a low point where flow tends
to pool (on-sag). The HEC-22 procedures make flow capture for on-grade
inlets a function of the approach flow rate they see while flow capture
for on-sag inlets depends on the depth of water that pools above them.

Because there is no physical link in the model, such as a shared
manhole, weir or orifice, that connects the street and sewer system to
one another, there is no need to have the rim elevation of a sewer
manhole match the invert elevation of the street node that sends inlet
flow into it.

## 5.2 Computational Scheme

To account for the flow capture and diversion provided by inlets, at
each flow routing time step SWMM adjusts the lateral inflows seen at the
downstream nodes of street conduits with inlets and at the sewer nodes
designated to receive inlet flow. These lateral flows contribute to the
node flow continuity equation for dynamic wave routing and to the link
flow continuity equation for kinematic wave routing. The steps involved
can be summarized as follows:

1.  Compute the flow captured at each street inlet using the HEC-22
    procedures for standard inlets or table lookup for custom inlets,
    using current values of street flow rates and flow depths.

2.  Add each inlet's captured flow to the lateral inflow that enters the
    inlet's assigned sewer node and subtract that same flow from the
    lateral inflow seen by the downstream node of the inlet's street
    conduit.

3.  Add any current overflow (i.e., flooding) that an inlet's sewer node
    experiences onto the lateral inflow for the inlet's street node
    instead of having it leave the system as it normally would. This
    allows for a two-way flow exchange between the street and sewer once
    the water level in the sewer node reaches the ground elevation.

4.  Apply the usual flow routing step normally taken by SWMM's routing
    methods.

In Step 1, because each side of a two-sided street has the same
cross-section geometry and number of inlets, flow capture is computed
for only one side using half the total street flow as the approach flow
seen by its inlets. The one-sided flow capture is then doubled to
determine the full flow capture for the entire street.

## 5.3 Flow Capture for On-Grade Inlets

The flow capture efficiency of an inlet placed on-grade is affected by:

- inlet type and dimensions

- approach flow rate, velocity, and spread of water on the street

- street cross slope and curb depression

- longitudinal street slope and surface roughness.

<u>Grate Inlets</u>

For a standard street grate located on-grade the HEC-22 equation for
flow capture is:

$$Q_{c} = Q\left\{ R_{f}E_{0} + R_{s}(1 - E_{0}) \right\}$$   
(12)

where:

*Q<sub>c</sub>* = captured flow (cfs)
*Q* = approach flow (cfs)
*E<sub>0</sub>* = ratio of flow over the grate's width to total flow
*R<sub>f</sub>* = frontal capture efficiency
*R<sub>s</sub>* = side capture efficiency

The frontal capture efficiency *R<sub>f</sub>* is:

$$R_{f} = 1 - 0.09\ max(0,\ V - V_{o})$$                    
(13)

while the side capture efficiency *R<sub>s</sub>* is:

$$R_{s} = 1/\left\{ 1 + 0.15V^{1.8}/(S_{x}L^{2.3}) \right\}$$   
(14)

with:

*V* = velocity of flow over the grate (ft/sec)
*V<sub>0</sub>* = velocity at which water begins to splash over the inlet (ft/sec)
*S<sub>x</sub>* = street cross slope (ft/ft)
*L* = grate length (ft)

FHWA (2009) contains curves showing how the splash-over velocity *V<sub>0</sub>*
increases with increasing grate length *L* for the common grate designs
listed in Table 3. Table 4 contains polynomial expressions that were fit
to these curves by UDFCD (2016) that are used by SWMM. For grates that
do not conform to one of the listed designs the splash-over velocity
must be supplied by the user.

**Table 3. Description of grate inlet types<sup>1</sup>**

| Grate Type | Layout | Description |
|------------|--------|-------------|
| P-50 | ![](VolumeII-Addendum/media/media/image19.png) | Parallel bar grate with 1-7/8" bar spacing on center |
| P-50x100 | ![](VolumeII-Addendum/media/media/image20.png) | Parallel bar grate with 1-7/8" bar spacing on center and 3/8" diameter lateral rods spaced at 4" on center |
| P-30 | ![](VolumeII-Addendum/media/media/image21.png) | Parallel bar grate with 1-1/8" bar spacing on center |
| Curved Vane | ![](VolumeII-Addendum/media/media/image22.png) | Curved vane grate with 3-1/4" longitudinal bar and 4-1/4" transverse bar spacing on center |
| 45° Tilt Bar | ![](VolumeII-Addendum/media/media/image23.png) | 45° tilt-bar grate with 3-1/4" longitudinal bar and 4" transverse bar spacing on center |
| 30° Tilt Bar | ![](VolumeII-Addendum/media/media/image24.png) | 30° tilt-bar grate with 3-1/4" longitudinal bar and 4" transverse bar spacing on center |
| Reticuline | ![](VolumeII-Addendum/media/media/image25.png) | Honeycomb pattern of lateral bars and longitudinal bearing bars |

<sup>1</sup>See FHWA (2009) for more detailed descriptions and pictures.

**Table 4. Splash-over velocity for different types of grate inlets<sup>1</sup>**

| Grate Type | Splash over velocity *V<sub>0</sub>* (ft/s) as a function of grate length *L* (ft) |
|------------|----------------------------------------------------------------------------|
| P-50 | $$V_{0} = 2.22 + 4.03L - 0.65L^{2} + 0.06L^{3}$$ |
| P-50x100 | $$V_{0} = 0.74 + 2.44L - 0.27L^{2} + 0.02L^{3}$$ |
| P-30 | $$V_{0} = 1.76 + 3.12L - 0.45L^{2} + 0.03L^{3}$$ |
| Curved Vane | $$V_{0} = 0.30 + 4.85L - 1.31L^{2} + 0.15L^{3}$$ |
| 45° Tilt Bar | $$V_{0} = 0.99 + 2.64L - 0.36L^{2} + 0.03L^{3}$$ |
| 30° Tilt Bar | $$V_{0} = 0.51 + 2.34L - 0.20L^{2} + 0.01L^{3}$$ |
| Reticuline | $$V_{0} = 0.28 + 2.28L - 0.18L^{2} + 0.01L^{3}$$ |

<sup>1</sup> Source: UDFCD (2016).

<u>Curb Opening Inlets</u>

For a curb opening inlet located on-grade, the HEC-22 equation for flow
capture is:

$$Q_{c} = Q\left\{ 1 - {(1 - min(1,\ L/L_{T})\ )}^{1.8} \right\}$$   
(15)

*L* is now the length of the curb opening and *L<sub>T</sub>* is the length at
which complete flow capture occurs. The latter quantity is computed as:

$$L_{T} = 0.6Q^{0.42}S_{L}^{0.3}{(nS_{e})}^{- 0.6}$$        
(16)

where:

*S<sub>L</sub>* = longitudinal street slope (ft/ft)
*n* = Manning's roughness coefficient for the street surface
*S<sub>e</sub>* = $$S_{x} + (\frac{a}{W)E_{0}}$$
*a* = curb depression (ft)
*W* = depressed gutter width (ft)
*E<sub>0</sub>* = ratio of flow over depressed gutter width to total flow

If *L \> L<sub>T</sub>* then complete capture is obtained.

<u>Computing *E<sub>0</sub>*</u>

The on-grade flow capture formulas for grate and curb opening inlets
need to know *E<sub>o</sub>*, the fraction of total street flow *Q* within a
distance *W* from the curb or as depicted in Figure 8, the ratio of
*Q<sub>W</sub>* to *Q*. For grates this distance is the width of the grate. For
curb openings it is the width of the depressed gutter (if present).

![CompositeStreetSection2.png](VolumeII-Addendum/media/media/image26.png)

**Figure 8. Street cross-section divided into gutter and roadway flow**

HEC-22 bases its determination of *E<sub>0</sub>* on Izzard's form of the Manning
equation that relates flow spread *T* to flow rate *Q* for a triangular
cross-section. It is derived from the standard Manning equation by
integrating the hydraulic radius across successive increments of street
width. The result for US standard units is:

$$Q = (\frac{0.56}{n)S_{x}^{1.67}S_{L}^{0.5}T^{2.67}}$$     
(17)

(Note: the standard Manning equation has the same form except with the
constant being 0.47.)

Solving for T as a function of Q gives:

$$T = \left\lbrack \frac{Qn}{0.56S_{x}^{1.67}S_{L}^{0.5}} \right\rbrack^{0.375}$$   
(18)

If the street has a uniform cross slope ($a = 0$ in Figure 8) then
Equation 18 can be used to derive the following expression for*E<sub>0</sub>*:

$$E_{0} = 1 - {(1 - \frac{W}{T})}^{2.67}$$                  
(19)

where *T* is evaluated at a given flow rate *Q*.

For a compound street cross-section with depressed curb ($a > 0$ in
Figure 8), HEC-22 provides the following equation for *E<sub>0</sub>*:

$$E_{0} = \frac{1}{1 + \frac{\frac{S_{W}}{S_{X}}}{\left\lbrack 1 + \frac{\frac{S_{W}}{S_{X}}}{\left( \frac{T}{W} - 1 \right)} \right\rbrack^{2.67} - 1}}$$   
(20)

where $S_{W} = S_{X} + \frac{a}{W}$. It is not possible to solve
directly for *E<sub>0</sub>* since Equation 18 for *T(Q)* applies only to a
triangular section of uniform slope.

To solve Equation 20 let *Q<sub>X</sub>* and *T<sub>X</sub>* denote the flow and spread,
respectively, across the non-depressed triangular portion of the
street's cross section. Then the following relations apply:

$$Q_{X} = Q(1 - E_{0})$$                                      
(21)
$$T_{X} = T - W$$                                             
(22)
$$\frac{T}{W} - 1 = \frac{T_{X}}{W}$$                         
(23)

These can be used in the following iterative procedure to find *E<sub>0</sub>*
for a particular flow rate *Q*:

1.  Assume a value for *T<sub>X</sub>*.

2.  Use Equation 20 to compute *E<sub>0</sub>*, with *T<sub>X</sub>/W* substituted for
    *T/W -- 1*.

3.  Compute *Q<sub>X</sub>* from Equation 21.

4.  Compute a new value for *T<sub>X</sub>* using Equation 18 with *Q<sub>X</sub>* as the
    flow rate.

5.  If there is negligible change in *T<sub>X</sub>* then stop with the last
    value of *E<sub>0</sub>* as the solution. Otherwise return to Step 2.

In cases where the width of the grate is smaller than the width *W* of
the depressed gutter section, *E<sub>0</sub>* is adjusted by the ratio of the
flow area over the grate's width to the flow area over the depressed
gutter width.

<u>Combination Inlets</u>

A combination inlet consists of both a grate and curb opening placed
together at the same location. Its on-grade flow capture equals that of
the grate plus any flow captured by the portion of the curb opening that
extends upstream of the grate's length. The latter flow capture is
computed first and is subtracted from the approach flow used to
determine the grate's flow capture.

<u>Slotted Inlets</u>

The flow capture capability of a slotted inlet located on-grade is the
same as that of a curb opening inlet of equal length.

<u>Custom Inlets</u>

If an on-grade custom inlet is supplied with a flow diversion curve
(captured flow v. approach flow) then that curve will be used to
determine its flow capture. If it uses a flow rating curve (captured
flow v. water depth) then that curve will be used in conjunction with
the water surface depth at the downstream end of the conduit containing
the inlet.

## 5.4 On-Sag Inlet Flow Capture

HEC-22 has flow capture efficiency for an inlet in a sag location depend
on the size of the inlet's opening and the depth of water that collects
next to it at the street curb. At low flow depths the inlet acts as a
weir with

$$Q_{c} = C_{W}L_{W}d^{1.5}$$                               
(24)

while at higher depths it acts as an orifice with

$$Q_{c} = C_{O}A_{O}\sqrt{2gd}$$                            
(25)

In these equations:

*C<sub>W</sub>* = weir coefficient (ft^0.5^/sec)
*C<sub>O</sub>* = orifice coefficient
*g* = acceleration of gravity (ft/sec<sup>2</sup>)
*L<sub>W</sub>* = effective length of inlet (ft)
*A<sub>O</sub>* = open area of inlet (ft<sup>2</sup>)
*d* = effective depth of water seen by the inlet (ft).

<u>Grate Inlets</u>

For grate inlets the following values are used in Equations 24 and 25:

*C<sub>W</sub>* = 3.0
*C<sub>O</sub>* = 0.67
*Lw* = *L + 2W*
*A<sub>O</sub>* = $$LWf_{O}$$
*d* = $$d_{i} - (\frac{W}{2)S_{W}}$$

where *L* is the grate's length, *W* its width, *f<sub>O</sub>* the ratio of open
area to full area, and *d<sub>i</sub>* is the depth of water at the downstream
node of the conduit containing the inlet. Opening ratios for several
types of grate designs are listed in Table 5.

HEC-22 does not provide clear guidance on what depth causes a switch
from weir flow to orifice flow for grates. Therefore it is assumed the
switch occurs at a depth *d* where Equation 24 equals Equation 25. This
results in weir flow for depths below $1.79\frac{A_{O}}{L_{W}}$ and
orifice flow for depths above it.

**Table 5. Open area relative to full area for grate inlets<sup>1</sup>**

| Grate Type | Open Area Ratio |
|------------|-----------------|
| P-50 | 0.90 |
| P-50x100 | 0.80 |
| P-30 | 0.60 |
| Curved Vane | 0.35 |
| 45° Tilt Bar | 0.17 (assumed) |
| 30° Tilt Bar | 0.34 |
| Reticuline | 0.80 |

<sup>1</sup>Source: Chart 9B of FHWA(2009)

<u>Curb Opening Inlets</u>

For streets with uniform cross slope or for openings greater than 12
feet in length, the values used in Equation 7-66 for weir flow are
*C<sub>W</sub>* = 3.0 and *L<sub>W</sub>* = opening length. Otherwise, *C<sub>W</sub>* = 2.3 and
$L_{W} = L + 1.8W$ where *L* = opening length and *W* = width of the
depressed gutter. The values used in Equation 7-67 for orifice flow are
$C_{O} = 0.67$ and $A_{O} = hL$ where *h* is the height of the opening.
The effective depth *d* seen by the curb opening inlet under orifice
flow depends on the orientation of the opening's throat relative to the
street surface as shown in Table 6.

**Table 6. Effective depth for curb opening inlets under orifice flow**

| Throat Angle | Diagram | Effective Depth |
|--------------|---------|-----------------|
| Horizontal | ![HorizontalThroat.bmp](VolumeII-Addendum/media/media/image27.png) | $$d = d_{i} - \frac{h}{2}$$ |
| Inclined | ![InclinedThroat.bmp](VolumeII-Addendum/media/media/image28.png) | $$d = d_{i} - 0.7071(\frac{h}{2})$$ |
| Vertical | ![VerticalThroat.bmp](VolumeII-Addendum/media/media/image29.png) | $$d = d_{i}$$ |

HEC-22 states that weir flow for on-sag curb openings occurs at
effective depths below *h* while orifice flow occurs at depths greater
than *1.4h*. For depths in between these SWMM uses the following
interpolation formula:

$$Q_{c} = (1 - r)Q_{weir} + rQ_{orif}$$                     
(26)

where *Q<sub>weir</sub>* is weir flow capture at depth *h*, *Q<sub>orif</sub>* is orifice
flow capture at depth *1.4h* and $r = \frac{(d - h)}{(0.4h)}$.

<u>Slotted Inlets</u>

For slotted inlets the variables in the weir and orifice Equations 24
and 25 are as follows:

*C<sub>W</sub>* = 2.48
*C<sub>O</sub>* = 0.8
*Lw* = *L*
*A<sub>O</sub>* = $$LW$$
*d<sub>i</sub>* = $$d$$

where *L* = inlet length and *W* = inlet width. Weir flow holds for
$d \leq 0.2$ feet while orifice flow occurs for $d \geq 0.4$ feet. In
between these values flow capture is computed using Equation 26 with
*Q<sub>weir</sub>* as weir flow capture at depth 0.2, *Q<sub>orif</sub>* as orifice flow
capture at depth 0.4 and $r = \frac{(d - 0.2)}{0.2}$.

<u>Custom Inlets</u>

If an on-sag custom inlet is supplied with a flow rating curve (captured
flow v. water depth), then that curve is used to determine its flow
capture. The depth supplied to the curve's lookup table is the depth of
the downstream node of the conduit containing the inlet. If the inlet
was assigned a diversion curve (captured flow v. approach flow) then
that curve is used thus essentially treating the inlet as if it were
on-grade.

## 5.5 Drop Inlets

Drop inlets, pictured in Figure 9, are used to drain water from roadside
ditches, swales and flat bottom channels. SWMM allows these structures
to be placed in open channels that have either a rectangular or
trapezoidal cross-section. Model set-up for utilizing these inlets is
the same as described in Section 5.1 and the same computational scheme
applies. The methods used to compute their flow capture efficiencies are
described in the following paragraphs.

> ![Fig2b.png](VolumeII-Addendum/media/media/image30.png)

**Figure 9. Types of channel drop inlets**

<u>Drop Grate Inlets</u>

The flow capture equation for a drop grate inlet located on-grade is the
same as for a street grate (see Equation 12) except that the ratio
*E<sub>0</sub>* of flow over the grate to total cross-section flow *Q* is given
by:

$$E_{0} = \frac{1.486\sqrt{S_{L}}{(yW)}^{1.67}}{nQ{(W + 2y)}^{0.67}}$$   
(27)

where

*W* = side length of grate parallel to flow direction (ft)
*y* = flow depth in the channel (ft)
*n* = channel Manning's roughness coefficient
*S<sub>L</sub>* = channel longitudinal slope (ft/ft)

A cross slope *S<sub>X</sub>* of 1% is assumed unless the grate extends across
the entire bottom width of a trapezoidal channel. In that case *S<sub>X</sub>* is
taken as the slope of the channel's side wall.

Drop grates located on-sag use the same weir and orifice equations (24
and 25) as do street grates with the only difference being that for weir
flow the effective length of the inlet's sides (*L<sub>W</sub>* in Equation 24)
is the sum of the lengths of all four sides.

<u>Drop Curb Inlets</u>

Flow capture for drop curb inlets is computed the same as for curb
opening inlets located on sag. The only difference is that the effective
length of the opening is the total length of all four sides and the open
area is the height of the opening times the total length of all four
sides.
