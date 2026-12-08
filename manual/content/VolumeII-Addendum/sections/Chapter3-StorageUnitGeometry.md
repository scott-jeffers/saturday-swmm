# Chapter 3: Storage Unit Geometry

SWMM's hydraulic modeling procedures require knowledge of how a storage
unit's surface area *A* and volume *V* vary with surface depth *Y* above
the bottom of the unit. It is sufficient to specify either an area or
volume relationship with respect to depth since one can be derived from
the other$\ \left( A = \frac{dV}{dY\ and\ V = \int_{}^{}{AdY}} \right)$.
SWMM uses surface area to describe a storage unit's shape. One can
select either from several standard shapes where *A* is a quadratic
function of *Y*, from a general power law relation between *A* and *Y*
or use a tabular listing of *Y* and *A* values.

## 3.1 Standard Storage Shapes

SWMM supports several common storage unit shapes, listed in Table 1,
whose top surface area A can be expressed as a quadratic function of
height Y:

$$A = a_{0} + a_{1}Y + a_{2}Y^{2}$$                         
(3)

The constants *a<sub>0</sub>, a<sub>1</sub>*, and *a<sub>2</sub>* depend on the shape's dimensions
as shown in Table 1.

Dynamic wave analysis needs to know how volume *V* varies with depth
*Y*. Integrating Equation 3 over depth yields:

$$V = a_{0}Y + {(a}_{1}/2)Y^{2} + (a_{2}/3)Y^{3}$$          
(4)

Kinematic wave analysis needs to know the depth associated with a given
volume. For a cylindrical shape: $Y = V/a_{0}$, while for paraboloid
shape: $Y = \sqrt{2V/a_{1}}$ . For the other shapes the cubic Equation 4
is solved numerically for *Y* given *V* using the
Newton-Raphson-Bisection method over the interval \[0, *Y<sub>full</sub>*\] with
initial estimate $Y = \frac{V}{a_{0}},$ convergence tolerance of 0.001
ft and derivative given by Equation 3.

**Table 1. Standard storage unit shapes.**

| Shape | Diagram | Coefficients | Dimensions |
|-------|---------|--------------|------------|
| Elliptical Cylinder | ![cylindrical.png](VolumeII-Addendum/media/media/image2.png) | $$a_{0} = \left( \frac{\pi}{4} \right)LW$$<br>$$a_{1} = a_{2} = 0$$ | *L* = major axis length<br>*W* = minor axis width |
| Elliptical Paraboloid | ![paraboloid.png](VolumeII-Addendum/media/media/image3.png) | $$a_{0} = a_{2} = 0$$<br>$$a_{1} = (\frac{\pi}{4})\frac{LW}{H}$$ | *L* = major axis length<br>*W* = minor axis width<br>*H* = paraboloid height |
| Elliptical Cone | ![ConicStorageShape.bmp](VolumeII-Addendum/media/media/image4.png) | $$a_{0} = \left( \frac{\pi}{4} \right)LW$$<br>$$a_{1} = \pi WZ$$<br>$$a_{2} = \pi(\frac{W}{L})Z^{2}$$ | *L* = bottom major axis length<br>*W* = bottom minor axis width<br>*Z* = side slope (run/rise) along major axis |
| Rectangular Pyramid | ![PrismaticStorageShape.bmp](VolumeII-Addendum/media/media/image5.png) | $$a_{0} = LW$$<br>$$a_{1} = 2(L + W)Z$$<br>$$a_{2} = 4Z^{2}$$ | L = bottom length<br>W = bottom width<br>Z = wall slope (run/rise) (same for each face) |


## 3.2 Functional Storage Shapes

SWMM's functional storage shape option uses a power law to relate
surface area to depth:

$$A = c_{0} + c_{1}Y^{c_{2}}$$                              
(5)

where *c<sub>0</sub>, c<sub>1</sub>*, and *c<sub>2</sub>* are user-supplied constants.

The surface area at a given depth is found directly from this equation.
The relation between volume *V* and depth *Y* (required for dynamic wave
analysis) is:

$$V = c_{0}Y + \left( \frac{c_{1}}{c_{2} + 1} \right)Y^{c_{2} + 1}$$   
(6)

To find the depth associated with a given volume (required for kinematic
wave analysis) one solves the following nonlinear equation for *Y* :

$$f(Y) = V - \left( c_{0}Y + \left( \frac{c_{1}}{c_{2} + 1} \right)Y^{c_{2} + 1} \right) = 0$$   
(7)

It is solved using the Newton-Raphson-Bisection method over the interval
\[0, *Y<sub>full</sub>*\] with initial estimate
$Y = \frac{V}{\left( c_{0} + c_{1} \right)},$ convergence tolerance of
0.001 ft and derivative $f'(Y)$ given by Equation 5-25.

Some shapes and their coefficients that can be represented with this
functional option include:


- Shapes with vertical sides and constant surface area no matter how
  irregular in outline, including cylinders and rectangular prisms:

*c<sub>0</sub>* = area of the base

*c<sub>1</sub> = c<sub>2</sub> = 0*.

- An open channel with a trapezoidal cross section and vertical ends:

$$c_{0} = WL$$

$$c_{1} = 2ZL$$

$$c_{2} = 1$$

> where *W* = bottom width of cross section, *L* = channel length, and
> *Z* = side slope.

- An open channel with a parabolic cross section and vertical ends:

$$c_{0} = 0$$

$$c_{1} = WLH^{0.5}$$

$$c_{2} = 1$$

> where *W* = top width, *L* = channel length and *H* = full height.

- An elliptical paraboloid:

$$c_{0} = 0$$

$$c_{1} = A/H$$

$$c_{2} = 1$$

where *A* is the surface area at height *H*.

## 3.3 Tabular Storage Shapes

The shape of a storage unit can also be defined by a Storage Curve which
is a series of user-supplied data pairs *Y<sub>i</sub>, A<sub>i</sub>* that represent the
points on a curve of surface area versus surface depth for the unit. An
example of this type of curve is shown in Figure 2. It can represent
natural depressions with irregular shaped contour intervals, spheroid
storage vessels or conventional shapes with different base sizes stacked
on top of one another. The first point supplied to the curve should be
the surface area of the unit\'s base at a depth of 0. Otherwise it will
be assumed that the unit has zero surface area at its base. The curve
will be extrapolated outwards to meet the unit\'s maximum depth if need
be.

![StorageCurve2.png](VolumeII-Addendum/media/media/image6.png)

<figure>
<img src="./VolumeII-Addendum/media/media/image7.png"
style="width:4.3131in;height:3.03167in" alt="StorageCurve1.png" />
<figcaption><p><strong>Figure 2. Example of a storage curve and its
section view</strong></p></figcaption>
</figure>

To find the area associated with a given storage depth one interpolates
between the data points that bracket the depth value on the storage
curve. Determining the storage volume *V* at a given depth *Y* is
equivalent to finding the area under the storage curve from depth 0 to
*Y*. This can be done by using the Trapezoidal Rule (Atkinson, 1989)
which results in:

$$V = \frac{1}{2}\left\{ \sum_{i = 1}^{n}{\left( Y_{i} - Y_{i - 1} \right)\left( A_{i} + A_{i - 1} \right)} \right\} + \ \frac{1}{2}\left( Y - Y_{n} \right)\left( A + A_{n} \right)$$   
(8)

where *n* is the largest data point index with $Y_{n} \leq Y$ and *A* is
the surface area associated with depth *Y* as found from the storage
curve itself. The shaded rectangles in Figure 3 illustrate how the
trapezoidal rule is applied to a storage curve to find the stored volume
at a particular depth. This procedure is the same as the widely used
Average-End-Area method except that the area at the desired depth is
first interpolated from the storage curve rather than converting the
original area curve to a volume curve and interpolating directly from
it.

<figure>
<img src="./VolumeII-Addendum/media/media/image8.png"
style="width:4.21934in;height:3.17753in" alt="StorageCurve3.png" />
<figcaption><p><strong>Figure 3. Finding the volume at a given depth for
a storage curve</strong></p></figcaption>
</figure>

The depth that corresponds to a particular volume for a storage curve
can be found as follows. Using the trapezoidal rule, sum the volumes
contributed by each curve segment starting from 0 until the accumulated
volume *V<sub>sum</sub>* exceeds the target volume *V*. Let the data point index
at the start of this segment be denoted by *i*. Then the depth *Y* that
results in volume *V* is:

$$Y = Y_{i} + \frac{\left\lbrack \sqrt{A_{i}^{2} + 2\alpha\left( V - V_{sum} \right)} - A_{i} \right\rbrack}{\alpha}$$   
(9)

where
$\alpha = \frac{\left( A_{i + 1} - A_{i} \right)}{\left( Y_{i + 1} - Y_{i} \right)}$.
